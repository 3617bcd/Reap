/**
 * M8 전반부 동작(메뉴·패널·어시스턴트 공용): 화면 분석·장면 전환(B9), 자연어 검색 준비(A10), 음성 향상(F8),
 * 어시스턴트(J3), 생성(J1·J2·J4·F9). 프로젝트 변경은 모두 명령 버스를 지난다.
 */
import { create } from 'zustand';
import type { Asset, AssetAnalysis, Bin, Clip } from '@/model/types';
import { useEditor } from '@/model/store';
import { seqCmd } from '@/model/commands';
import * as tl from '@/model/timeline';
import * as tr from '@/model/transcript';
import { replaceClipSource, setAnalysis } from '@/model/ai';
import { uid } from '@/model/uid';
import { useApp } from './appStore';
import { playheadOf, useTimeline } from './timelineStore';
import { activeSeq } from './editActions';
import { assetLevels } from './textActions';
import { importGenerated, rootId, useMedia } from '@/media/mediaStore';
import { opfsWrite } from '@/storage/opfs';
import { buildAnalysis, scanMedia } from '@/ai/scenes';
import { needsAnalysis } from '@/ai/search';
import { DEFAULT_ENHANCE, type EnhanceOpts } from '@/ai/denoise';
import type { DenoiseMessage, DenoiseRequest } from '@/ai/denoise.worker';
import { LOCAL_EXAMPLES, planLocal, planWithClaude, prepare, type AsstCtx, type ToolCall, type ToolOutcome } from '@/ai/assistant';
import { GEN_KIND_LABEL, cutBackground, estimateCost, runGeneration, type GenConfig, type GenKind, type GenRequest } from '@/ai/providers/generate';
import type { Prefs } from '@/workspace/prefs';

const ed = () => useEditor.getState();
const fileOf = (a: Asset) => useMedia.getState().files[rootId(a)];

// ---------- 화면 분석(B9·A10) ----------

export const useAnalysis = create<{ jobs: Record<string, { p: number; error?: string }>; sensitivity: number }>(() => ({ jobs: {}, sensitivity: 50 }));

/** 자산 하나를 훑어 분석 자료를 만든다(프로젝트는 바꾸지 않는다). 서브클립은 부모를 훑는다 */
export async function analyzeAsset(a: Asset): Promise<AssetAnalysis | null> {
  const root = a.subclip ? ed().project?.assets.find((x) => x.id === a.subclip!.parentId) ?? a : a;
  if (root.analysis) return root.analysis;
  if (root.kind !== 'video' && root.kind !== 'image') return null;
  const f = fileOf(root);
  const set = (v: { p: number; error?: string } | null) => useAnalysis.setState((s) => {
    const jobs = { ...s.jobs };
    if (v) jobs[root.id] = v; else delete jobs[root.id];
    return { jobs };
  });
  if (!f) { set({ p: 0, error: '원본 파일이 연결되어 있지 않습니다.' }); return null; }
  set({ p: 0 });
  try {
    const r = await scanMedia(f, root.kind, root.info.timebase, (d, t) => set({ p: t ? d / t : 0 }));
    const an = buildAnalysis(root.info.timebase, r.diffs, r.feats, { sensitivity: useAnalysis.getState().sensitivity, minFrames: 8 });
    set(null);
    return an;
  } catch (e) {
    set({ p: 0, error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** A10: 분석이 없는 영상·그림을 모두 분석해 저장(작업 내역 하나: "화면 분석 N개") */
export async function analyzeMissing(): Promise<number> {
  const p = ed().project;
  if (!p) return 0;
  const done: { id: string; an: AssetAnalysis }[] = [];
  for (const a of needsAnalysis(p)) {
    const an = await analyzeAsset(a);
    if (an) done.push({ id: a.id, an });
  }
  if (done.length) ed().exec({ label: `화면 분석 ${done.length}개`, run: (q) => done.reduce((acc, d) => setAnalysis(d.id, d.an).run(acc), q) });
  return done.length;
}

// ---------- 어시스턴트 도구 실행(메뉴 동작도 같은 길) ----------

/** 소리 나는 구간(자산 프레임): 10 ms 크기에서 -42 dBFS보다 조용한 0.3초 이상 구간을 뺀 나머지 */
async function soundingOf(a: Asset): Promise<{ from: number; to: number }[] | null> {
  if (a.kind === 'image' || (a.kind === 'video' && !a.info.audioCodec)) return null;
  const lv = await assetLevels(a);
  if (!lv) return null;
  const tb = a.info.timebase;
  const quiet = tr.quietSpans(lv.levels, lv.winMs, -42, 300);
  const out: { from: number; to: number }[] = [];
  let t = 0;
  const end = a.info.durationFrames;
  for (const q of quiet) {
    const qa = Math.floor((q.t0 / 1000) * tb), qb = Math.ceil((q.t1 / 1000) * tb);
    if (qa > t) out.push({ from: t, to: Math.min(end, qa) });
    t = Math.max(t, qb);
  }
  if (t < end) out.push({ from: t, to: end });
  return out;
}

export function asstCtx(): AsstCtx | null {
  const p = ed().project;
  if (!p) return null;
  const app = useApp.getState();
  const tlS = useTimeline.getState();
  return {
    project: p, selectedAssetIds: app.selectedAssetIds, selectedClipIds: tlS.selectedClipIds, activeSeqId: tlS.activeSeqId,
    playhead: playheadOf(tlS.activeSeqId), currentBinId: app.currentBinId, preset: app.prefs.timeline.defaultPreset, sampleRate: app.prefs.audio.sampleRate,
    soundingOf, analysisOf: analyzeAsset,
  };
}

/** 도구 호출들을 한 명령(작업 내역 하나)으로 실행. 새 시퀀스가 생기면 타임라인에 연다 */
export async function runCalls(calls: ToolCall[], label: string): Promise<{ outcomes: (ToolOutcome & { tool: string })[]; executed: boolean }> {
  const ctx = asstCtx();
  if (!ctx) return { outcomes: [], executed: false };
  const before = new Set(ctx.project.sequences.map((s) => s.id));
  const { cmd, outcomes } = await prepare(calls, ctx, label);
  if (!cmd) return { outcomes, executed: false };
  const prev = ed().project;
  ed().exec(cmd);
  const executed = ed().project !== prev;
  if (executed && outcomes.some((o) => o.openNewSeq)) {
    for (const s of ed().project!.sequences) if (!before.has(s.id)) useTimeline.getState().openSeq(s.id);
  }
  return { outcomes, executed };
}

/** B9 메뉴: 장면 전환 찾기(자르기·서브클립·마커) */
export async function sceneDetect(mode: 'cut' | 'subclips' | 'markers'): Promise<string> {
  const r = await runCalls([{ name: 'split_scenes', input: { mode } }], `장면 전환 ${mode === 'cut' ? '자르기' : mode === 'subclips' ? '서브클립' : '마커'}`);
  return r.outcomes.map((o) => o.summary).join(' ');
}

export interface AsstEntry {
  id: string;
  text: string;
  engine: 'local' | 'claude';
  reply?: string;
  outcomes: { tool: string; summary: string; hits?: ToolOutcome['hits'] }[];
  executed: boolean;
  /** 실행 직후 작업 내역 길이(맨 위가 이 항목이면 되돌리기 버튼) */
  historyLen?: number;
  error?: string;
}

export const useAssistant = create<{ busy: boolean; log: AsstEntry[] }>(() => ({ busy: false, log: [] }));

export async function runAssistant(text: string): Promise<AsstEntry | null> {
  const t = text.trim();
  if (!t || useAssistant.getState().busy) return null;
  const prefs = useApp.getState().prefs;
  const engine: 'local' | 'claude' = prefs.ai.assistant === 'claude' && prefs.ai.apiKey ? 'claude' : 'local';
  const entry: AsstEntry = { id: uid(), text: t, engine, outcomes: [], executed: false };
  const push = (e: AsstEntry) => useAssistant.setState((s) => ({ log: [...s.log.filter((x) => x.id !== e.id), e] }));
  useAssistant.setState({ busy: true });
  push(entry);
  try {
    let calls: ToolCall[];
    if (engine === 'claude') {
      const ctx = asstCtx();
      if (!ctx) throw new Error('프로젝트가 없습니다.');
      const r = await planWithClaude(t, ctx, { apiKey: prefs.ai.apiKey, model: prefs.ai.model });
      calls = r.calls;
      entry.reply = r.reply;
    } else calls = planLocal(t);
    if (!calls.length) {
      entry.reply = entry.reply || `알아듣지 못했습니다. 이렇게 말해 보세요: ${LOCAL_EXAMPLES.slice(0, 4).join(' / ')}`;
    } else {
      const r = await runCalls(calls, t);
      entry.outcomes = r.outcomes.map(({ tool, summary, hits }) => ({ tool, summary, hits }));
      entry.executed = r.executed;
      if (r.executed) entry.historyLen = ed().history.past.length;
    }
  } catch (e) {
    entry.error = e instanceof Error ? e.message : String(e);
  } finally {
    push({ ...entry });
    useAssistant.setState({ busy: false });
  }
  return entry;
}

// ---------- 음성 향상(F8) ----------

export const useEnhance = create<{ busy: boolean; stage: string; p: number; error: string | null; message: string | null }>(() => ({ busy: false, stage: '', p: 0, error: null, message: null }));

function denoiseFile(file: Blob, opts: EnhanceOpts, onProgress: (stage: string, p: number) => void): Promise<{ wav: Blob; seconds: number }> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../ai/denoise.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<DenoiseMessage>) => {
      const d = e.data;
      if (d.type === 'progress') { onProgress(d.stage === 'decode' ? '소리 읽는 중' : '잡음 줄이는 중', d.p); return; }
      w.terminate();
      if (d.type === 'done') resolve({ wav: d.wav, seconds: d.seconds });
      else reject(new Error(d.message));
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || '음성 향상 워커 오류')); };
    w.postMessage({ file, opts } satisfies DenoiseRequest);
  });
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|#&']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || '이름 없음';

/**
 * 고른 타임라인 오디오 클립(없으면 프로젝트에서 고른 자산)의 소리를 향상한 새 WAV 자산을 만들고,
 * 고른 클립의 원본을 새 자산으로 바꾼다(위치·길이 그대로, 되돌리기 한 번이면 원래 소리).
 */
export async function enhanceSelected(opts: EnhanceOpts = DEFAULT_ENHANCE): Promise<string | null> {
  const p = ed().project;
  if (!p || useEnhance.getState().busy) return null;
  const seq = activeSeq();
  const selClips = seq ? seq.clips.filter((c) => useTimeline.getState().selectedClipIds.includes(c.id)) : [];
  const audioClips = seq ? selClips.flatMap((c) => tl.linkedIds(seq, [c.id])).map((id) => seq.clips.find((c) => c.id === id)!)
    .filter((c, i, arr) => arr.indexOf(c) === i && tl.trackOf(seq, c)?.kind === 'audio' && c.source.type === 'asset') : [];
  const assets: Asset[] = audioClips.length
    ? [...new Set(audioClips.map((c) => (c.source as { assetId: string }).assetId))].map((id) => p.assets.find((a) => a.id === id)!).filter(Boolean)
    : useApp.getState().selectedAssetIds.map((id) => p.assets.find((a) => a.id === id)!).filter((a) => a && (a.kind === 'audio' || (a.kind === 'video' && !!a.info.audioCodec)));
  if (!assets.length) { useEnhance.setState({ error: '소리가 있는 클립이나 자산을 고르세요.', message: null }); return null; }
  useEnhance.setState({ busy: true, error: null, message: null, stage: '준비', p: 0 });
  try {
    let made = 0;
    for (const a of assets) {
      const f = fileOf(a);
      if (!f) throw new Error(`${a.name}: 원본 파일이 연결되어 있지 않습니다.`);
      const r = await denoiseFile(f, opts, (stage, pp) => useEnhance.setState({ stage, p: pp }));
      const base = safeName(a.name.replace(/\.[^.]+$/, ''));
      const name = `${base} (음성 향상).wav`;
      const path = `generated/${uid()}.wav`;
      const file = new File([r.wav], name, { type: 'audio/wav', lastModified: Date.now() });
      await opfsWrite(path, file);
      const na = await importGenerated(file, path, a.binId, { enhancedFrom: a.id });
      if (seq) {
        const ids = audioClips.filter((c) => (c.source as { assetId: string }).assetId === a.id).map((c) => c.id);
        if (ids.length) ed().exec(replaceClipSource(seq.id, ids, a, na, `음성 향상: ${a.name}`));
      }
      made++;
    }
    const msg = audioClips.length ? `음성 향상 완료: 클립 ${audioClips.length}개의 소리를 새 파일로 바꿨습니다.` : `음성 향상 완료: 새 자산 ${made}개`;
    useEnhance.setState({ busy: false, message: msg, stage: '', p: 1 });
    return msg;
  } catch (e) {
    useEnhance.setState({ busy: false, error: e instanceof Error ? e.message : String(e), stage: '' });
    return null;
  }
}

// ---------- 생성(J1·J2·J4·F9) ----------

export function genConfig(prefs: Prefs, pollMs?: number): GenConfig {
  const g = prefs.gen;
  return {
    keys: { google: g.googleKey, elevenlabs: g.elevenKey },
    models: { video: g.videoModel, image: g.imageModel, sfx: g.sfxModel, music: g.musicModel },
    prices: { videoPerSec: g.videoPerSec, imageEach: g.imageEach, sfxPerSec: g.sfxPerSec, musicPerSec: g.musicPerSec },
    capUsd: g.capUsd,
    providers: { video: 'google', image: 'google', sfx: 'elevenlabs', music: 'elevenlabs' },
    pollMs,
  };
}

export type GenPlace = 'none' | 'playhead' | { afterClipId: string; frames: number };

export interface GenJob {
  id: string;
  req: Omit<GenRequest, 'firstFrame'> & { sticker?: boolean; hasFirstFrame?: boolean };
  place: GenPlace;
  status: 'running' | 'done' | 'error' | 'canceled';
  note: string;
  usd: number;
  assetId?: string;
  error?: string;
  startedAt: number;
}

export const useGen = create<{ jobs: GenJob[]; pollMs: number | undefined }>(() => ({ jobs: [], pollMs: undefined }));
const aborts = new Map<string, AbortController>();
const updJob = (id: string, patch: Partial<GenJob>) => useGen.setState((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) }));

/** 시험·손 확인용: 상태 확인 간격(ms). window.__reaGenPollMs로도 바꿀 수 있다 */
const pollMs = () => (typeof window !== 'undefined' ? (window as unknown as { __reaGenPollMs?: number }).__reaGenPollMs : undefined) ?? useGen.getState().pollMs;

async function stickerize(blob: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  const img = g.getImageData(0, 0, c.width, c.height);
  cutBackground(img.data, c.width, c.height);
  g.putImageData(img, 0, 0);
  return c.convertToBlob({ type: 'image/png' });
}

/** "생성" 빈(없으면 같은 명령에서 만든다) */
function genBin(): { binId: string; newBins: Bin[] } {
  const p = ed().project!;
  const b = p.bins.find((x) => x.name === '생성' && x.parentId === null);
  if (b) return { binId: b.id, newBins: [] };
  const nb: Bin = { id: uid(), name: '생성', parentId: null, label: 'none' };
  return { binId: nb.id, newBins: [nb] };
}

/** 비어 있는 트랙 번호(종류 안에서): [at, at+len) 동안 클립이 없는 가장 낮은 트랙, 없으면 새 트랙 번호 */
function freeTrackIndex(kind: 'video' | 'audio', at: number, len: number, from = 0): number {
  const seq = activeSeq();
  if (!seq) return from;
  const tracks = tl.tracksOf(seq, kind);
  for (let i = from; i < tracks.length; i++) {
    if (!seq.clips.some((c) => c.trackId === tracks[i].id && c.start < at + len && tl.clipEnd(c) > at)) return i;
  }
  return tracks.length;
}

function placeResult(a: Asset, job: GenJob) {
  const seq = activeSeq();
  if (!seq || job.place === 'none') return;
  if (job.place === 'playhead') {
    const at = playheadOf(seq.id);
    const len = Math.max(1, Math.round((a.info.durationFrames * seq.fps) / a.info.timebase));
    const vIdx = a.kind === 'image' && job.req.sticker ? freeTrackIndex('video', at, len, 1) : freeTrackIndex('video', at, len);
    const aIdx = freeTrackIndex('audio', at, len);
    ed().exec(seqCmd(seq.id, `생성 결과 넣기: ${a.name}`, (s, ctx) => {
      let s2 = s;
      const hasV = a.kind !== 'audio';
      const hasA = a.kind === 'audio' || !!a.info.audioCodec;
      let vt: string | undefined, at2: string | undefined;
      if (hasV) { const v = tl.ensureTrack(s2, 'video', vIdx, true); s2 = v.seq; vt = v.trackId; }
      if (hasA) { const au = tl.ensureTrack(s2, 'audio', aIdx, true); s2 = au.seq; at2 = au.trackId; }
      let cs = tl.clipsFromAsset(a, s2, at, { video: vt, audio: at2 });
      if (a.kind === 'image' && job.req.sticker) cs = cs.map((c) => ({ ...c, transform: { ...tl.defaultTransform(), scale: 45 } }));
      return tl.overwrite(s2, cs, ctx);
    }));
    return;
  }
  // J1 늘리기: 원래 클립 바로 뒤에 끼워 넣는다(뒤 클립은 민다). 길이는 요청한 만큼
  const { afterClipId, frames } = job.place;
  ed().exec(seqCmd(seq.id, `생성으로 늘리기: ${frames}프레임`, (s, ctx) => {
    const c = s.clips.find((x) => x.id === afterClipId);
    if (!c) return null;
    const linked = tl.linkedIds(s, [c.id]).map((id) => s.clips.find((x) => x.id === id)!).filter(Boolean);
    const vt = linked.find((x) => tl.trackOf(s, x)?.kind === 'video')?.trackId;
    const at = linked.find((x) => tl.trackOf(s, x)?.kind === 'audio')?.trackId;
    const end = tl.clipEnd(c);
    const cs = tl.clipsFromAsset(a, s, end, { video: vt, audio: a.kind === 'audio' || a.info.audioCodec ? at : undefined }).map((x): Clip => ({ ...x, duration: Math.min(x.duration, frames) }));
    if (!cs.length) return null;
    return tl.insert(s, cs, ctx);
  }));
}

/** J1: 클립의 마지막 프레임(원본 해상도 PNG) */
async function lastFramePng(seqId: string, c: Clip): Promise<Blob | null> {
  const p = ed().project!;
  const s = p.sequences.find((x) => x.id === seqId)!;
  if (c.source.type !== 'asset') return null;
  const id = c.source.assetId;
  const a = p.assets.find((x) => x.id === id);
  if (!a || a.kind !== 'video') return null;
  const f = fileOf(a);
  if (!f) return null;
  const src = tl.srcFrameAt(c, tl.clipEnd(c) - 1, tl.makeCtx(p, s));
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(f), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    const t0 = await track.getFirstTimestamp();
    const sink = new CanvasSink(track, { poolSize: 1 });
    for await (const wc of sink.canvasesAtTimestamps([t0 + (src + 0.5) / a.info.timebase])) {
      if (!wc) continue;
      const cv = wc.canvas;
      if ('convertToBlob' in cv) return await cv.convertToBlob({ type: 'image/png' });
      return await new Promise<Blob | null>((res) => (cv as HTMLCanvasElement).toBlob((b) => res(b), 'image/png'));
    }
    return null;
  } finally {
    input.dispose();
  }
}

/** 생성 시작(비동기 작업). 결과는 "생성" 빈에 자산으로 들어오고, place에 따라 타임라인에 놓인다 */
export function startGeneration(req: GenRequest & { sticker?: boolean }, place: GenPlace = 'none'): GenJob | { error: string } {
  const prefs = useApp.getState().prefs;
  const cfg = genConfig(prefs, pollMs());
  const est = estimateCost(cfg, req);
  const { firstFrame, ...rest } = req;
  const job: GenJob = { id: uid(), req: { ...rest, hasFirstFrame: !!firstFrame }, place, status: 'running', note: '보내는 중', usd: est.usd, startedAt: Date.now() };
  const ac = new AbortController();
  aborts.set(job.id, ac);
  useGen.setState((s) => ({ jobs: [job, ...s.jobs] }));
  void (async () => {
    try {
      const r = await runGeneration(cfg, req, (note) => updJob(job.id, { note }), ac.signal);
      let blob = r.blob;
      let ext = r.ext;
      if (req.kind === 'image' && req.sticker) { blob = await stickerize(blob); ext = 'png'; }
      updJob(job.id, { note: '프로젝트에 넣는 중' });
      const name = `${GEN_KIND_LABEL[req.kind]} ${safeName(req.prompt).slice(0, 24)}.${ext}`;
      const path = `generated/${uid()}.${ext}`;
      const file = new File([blob], name, { type: blob.type || (ext === 'mp4' ? 'video/mp4' : ext === 'mp3' ? 'audio/mpeg' : 'image/png'), lastModified: Date.now() });
      await opfsWrite(path, file);
      const { binId, newBins } = genBin();
      const a = await importGenerated(file, path, binId, { generated: { provider: r.provider, model: r.model, prompt: req.prompt, kind: req.kind, createdAt: Date.now() } }, newBins);
      placeResult(a, job);
      updJob(job.id, { status: 'done', note: '완료', assetId: a.id });
    } catch (e) {
      const canceled = ac.signal.aborted;
      updJob(job.id, { status: canceled ? 'canceled' : 'error', note: canceled ? '취소함' : '실패', error: canceled ? undefined : e instanceof Error ? e.message : String(e) });
    } finally {
      aborts.delete(job.id);
    }
  })();
  return job;
}

export function cancelGeneration(id: string) {
  aborts.get(id)?.abort();
}

/** J1: 고른 클립 끝에서 이어지는 영상(마지막 프레임을 첫 프레임으로)·주변음을 만들어 뒤에 붙인다 */
export async function extendSelectedClip(seconds: number, prompt: string): Promise<GenJob | { error: string }> {
  const seq = activeSeq();
  const p = ed().project;
  const id = useTimeline.getState().selectedClipIds[0];
  const c = seq?.clips.find((x) => x.id === id);
  if (!seq || !p || !c) return { error: '타임라인에서 늘릴 클립을 고르세요.' };
  const kind: GenKind = tl.trackOf(seq, c)?.kind === 'audio' ? 'sfx' : 'video';
  const frames = Math.max(1, Math.round(seconds * seq.fps));
  const text = prompt.trim() || (kind === 'video' ? '앞 장면이 자연스럽게 이어지는 같은 장면, 같은 카메라 움직임' : '앞 소리와 이어지는 같은 주변음');
  let firstFrame: Blob | undefined;
  if (kind === 'video') {
    firstFrame = (await lastFramePng(seq.id, c)) ?? undefined;
    if (!firstFrame) return { error: '클립의 마지막 프레임을 읽지 못했습니다.' };
  }
  return startGeneration({ kind, prompt: text, seconds, firstFrame, aspect: seq.height > seq.width ? '9:16' : '16:9' }, { afterClipId: c.id, frames });
}
