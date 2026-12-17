/**
 * M8 후반부 동작(효과 컨트롤·프로그램 모니터·AI 메뉴 공용): E8 개체 마스크, E7 마스크 추적, E10 손떨림 보정, E11 배경 제거, L1 원탭 묶음.
 * 무거운 계산은 화면 워커(`ai/vision.worker.ts`)가 하고, 결과는 시퀀스 명령 하나로 남는다(되돌리기 한 번).
 */
import { create } from 'zustand';
import type { Asset, Clip, Command, Mask, Project, Sequence, Stabilization } from '@/model/types';
import { useEditor } from '@/model/store';
import { seqCmd } from '@/model/commands';
import * as tl from '@/model/timeline';
import * as tr from '@/model/transcript';
import * as cap from '@/model/captions';
import { masksAt, sourceSize } from '@/model/graphics';
import { applyTrack, clearTrack, packStab, putMask, setStab, setStabZoom, SHAPE_POINTS, trackToKeys } from '@/model/vision';
import { uid } from '@/model/uid';
import { useApp } from './appStore';
import { useTimeline } from './timelineStore';
import { activeSeq } from './editActions';
import { seqWordsOf, speakerName, transcribeAsset, useTranscribe } from './textActions';
import { rootId, useMedia } from '@/media/mediaStore';
import type { Affine, Pt } from '@/ai/vision';
import type { VisionMessage, VisionPoint, VisionRequest } from '@/ai/vision.worker';

const ed = () => useEditor.getState();
const fileOf = (a: Asset) => useMedia.getState().files[rootId(a)];

export interface VisionState {
  busy: string | null;
  stage: string;
  p: number;
  error: string | null;
  message: string | null;
  /** E8 개체 고르기: 이 클립에서 프로그램 모니터 누르기를 기다린다 */
  picking: { clipId: string; mode: 'whole' | 'part'; soft: boolean } | null;
  /** 같은 프레임에 더 누른 점(Shift = 더하기, Alt = 빼기)으로 마지막 개체 마스크를 다듬는다 */
  last: { clipId: string; maskId: string; srcFrame: number; points: VisionPoint[] } | null;
  /** 마지막 작업 시간(ms, 확인용) */
  lastMs: number | null;
}
export const useVision = create<VisionState>(() => ({ busy: null, stage: '', p: 0, error: null, message: null, picking: null, last: null, lastMs: null }));
const setV = (p: Partial<VisionState>) => useVision.setState(p);

// ---------- 워커 ----------
let worker: Worker | null = null;
let nextId = 1;
let currentId = 0;
const waiting = new Map<number, { resolve: (m: VisionMessage) => void; reject: (e: Error) => void; onP?: (m: Extract<VisionMessage, { type: 'progress' }>) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('../ai/vision.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<VisionMessage>) => {
    const m = e.data;
    const w = waiting.get(m.id);
    if (!w) return;
    if (m.type === 'progress') { w.onP?.(m); return; }
    waiting.delete(m.id);
    if (m.type === 'error') w.reject(new Error(m.message));
    else w.resolve(m);
  };
  worker.onerror = (e) => { for (const w of waiting.values()) w.reject(new Error(e.message || '화면 워커 오류')); waiting.clear(); worker = null; };
  return worker;
}

type ReqBody = VisionRequest extends infer R ? (R extends { op: 'cancel' } ? never : Omit<R, 'id'>) : never;
function call<T extends VisionMessage['type']>(req: ReqBody, onP?: (m: Extract<VisionMessage, { type: 'progress' }>) => void): Promise<Extract<VisionMessage, { type: T }>> {
  const id = nextId++;
  currentId = id;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (m: VisionMessage) => void, reject, onP });
    getWorker().postMessage({ ...req, id } as VisionRequest);
  });
}

/** 화면 워커를 닫아 분할 모델·화면 자료가 쥔 메모리를 돌려준다(다음 작업 때 다시 연다) */
export function closeVisionWorker() {
  if (!worker) return;
  worker.terminate();
  worker = null;
  for (const w of waiting.values()) w.reject(new Error('화면 워커를 닫았습니다.'));
  waiting.clear();
}

/** 진행 중인 화면 작업 취소 */
export function cancelVision() {
  if (currentId && worker) worker.postMessage({ op: 'cancel', id: currentId } as VisionRequest);
}

const STAGE: Record<string, string> = { load: '모델 여는 중', embed: '화면 읽는 중', scan: '프레임 훑는 중', refine: '모양 맞추는 중' };
const progress = (label: string) => (m: Extract<VisionMessage, { type: 'progress' }>) => setV({ stage: m.note ?? STAGE[m.stage] ?? '', p: m.p, busy: label });

// ---------- 클립 정보 ----------
interface ClipSrc { seq: Sequence; clip: Clip; asset: Asset; file: Blob; kind: 'video' | 'image'; src: { w: number; h: number }; base: Omit<VisionRequest & { op: 'segment' }, 'op' | 'id' | 'srcFrame' | 'points' | 'mode'> }

function clipSrc(clipId: string): ClipSrc | string {
  const p = ed().project;
  const seq = activeSeq();
  const clip = seq?.clips.find((c) => c.id === clipId);
  if (!p || !seq || !clip) return '타임라인에서 비디오 클립을 고르세요.';
  if (tl.trackOf(seq, clip)?.kind !== 'video' || clip.source.type !== 'asset') return '영상·그림 자산 클립을 고르세요.';
  const id = clip.source.assetId;
  const asset = p.assets.find((a) => a.id === id);
  if (!asset || (asset.kind !== 'video' && asset.kind !== 'image')) return '영상·그림 자산 클립을 고르세요.';
  const file = fileOf(asset);
  if (!file) return '원본 파일이 연결되어 있지 않습니다.';
  const kind = asset.kind;
  return {
    seq, clip, asset, file, kind, src: sourceSize(p, seq, clip),
    base: { file, kind, timebase: asset.info.timebase || seq.fps, key: rootId(asset), location: useApp.getState().prefs.models.location },
  };
}

/** 클립 안 프레임 off들 → 원본 프레임 */
function srcFramesOf(p: Project, s: Sequence, c: Clip, offs: number[]): number[] {
  const ctx = tl.makeCtx(p, s);
  return offs.map((o) => tl.srcFrameAt(c, c.start + o, ctx));
}

/** 키를 남길 클립 안 프레임(긴 클립은 건너뛰며, 끝 프레임은 늘 넣는다) */
function keyOffs(from: number, to: number): number[] {
  const n = to - from + 1;
  const step = Math.max(1, Math.ceil(n / 600));
  const out: number[] = [];
  for (let o = from; o <= to; o += step) out.push(o);
  if (out[out.length - 1] !== to) out.push(to);
  return out;
}

function playheadOff(seq: Sequence, c: Clip): number {
  const ph = useTimeline.getState().playheads[seq.id] ?? 0;
  return Math.max(0, Math.min(c.duration - 1, ph - c.start));
}

async function run<T>(label: string, f: () => Promise<T>): Promise<T | null> {
  if (useVision.getState().busy) return null;
  setV({ busy: label, stage: '준비', p: 0, error: null, message: null });
  try {
    const r = await f();
    setV({ busy: null, stage: '', p: 1 });
    return r;
  } catch (e) {
    setV({ busy: null, stage: '', error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

// ---------- E8 개체 마스크 ----------

export function startPicking(clipId: string, mode: 'whole' | 'part' = 'whole', soft = false) {
  setV({ picking: { clipId, mode, soft }, error: null, message: '프로그램 모니터에서 개체를 누르세요. Shift를 누른 채 더 누르면 넓히고, Alt를 누른 채 누르면 뺍니다.' });
}
export function stopPicking() { setV({ picking: null, message: null }); }

export const FEATHER = { sharp: 1, soft: 24 };

/**
 * E8: 프로그램 모니터에서 누른 원본 비율 좌표(u, v)의 개체를 펜 마스크로. add = Shift(같은 프레임 마지막 마스크에 점 더하기), sub = Alt(빼기)
 */
export async function segmentAt(clipId: string, u: number, v: number, mods: { add?: boolean; sub?: boolean } = {}): Promise<string | null> {
  const cs = clipSrc(clipId);
  if (typeof cs === 'string') { setV({ error: cs }); return null; }
  const p = ed().project!;
  const off = playheadOff(cs.seq, cs.clip);
  const srcFrame = cs.kind === 'image' ? 0 : srcFramesOf(p, cs.seq, cs.clip, [off])[0];
  const pick = useVision.getState().picking ?? { clipId, mode: 'whole' as const, soft: false };
  const last = useVision.getState().last;
  const refine = (mods.add || mods.sub) && last && last.clipId === clipId && last.srcFrame === srcFrame && cs.clip.masks?.some((m) => m.id === last.maskId);
  const points: VisionPoint[] = [...(refine ? last!.points : []), { x: u, y: v, label: mods.sub ? 0 : 1 }];
  const r = await run('개체 마스크', () => call<'segment'>({ op: 'segment', ...cs.base, srcFrame, points, mode: pick.mode }, progress('개체 마스크')));
  if (!r) return null;
  const n = (cs.clip.masks ?? []).filter((m) => m.origin === 'object').length + 1;
  const maskId = refine ? last!.maskId : uid();
  const old = cs.clip.masks?.find((m) => m.id === maskId);
  const m: Mask = {
    id: maskId, name: old?.name ?? `개체 ${n}`, shape: 'pen', cx: 0.5, cy: 0.5, w: 0.5, h: 0.5, points: r.polygon,
    feather: old?.feather ?? (pick.soft ? FEATHER.soft : FEATHER.sharp), expansion: old?.expansion ?? 0, opacity: 100, invert: false, mode: 'add', origin: 'object',
  };
  ed().exec(seqCmd(cs.seq.id, refine ? '개체 마스크 다듬기' : '개체 마스크', (s) => (refine
    ? tl.replaceClips(s, [{ ...s.clips.find((c) => c.id === clipId)!, masks: s.clips.find((c) => c.id === clipId)!.masks!.map((x) => (x.id === maskId ? m : x)) }])
    : putMask(s, clipId, m))));
  setV({ last: { clipId, maskId, srcFrame, points }, lastMs: r.ms, message: `개체 마스크: 점 ${r.polygon.length}개, 화면의 ${Math.round(r.area * 100)}% (${(r.ms / 1000).toFixed(1)}초)` });
  return maskId;
}

// ---------- E7 마스크 추적 ----------

function outlineOf(m: Mask): Pt[] {
  if (m.shape === 'pen') return m.points ?? [];
  const n = m.shape === 'rect' ? 4 : 48;
  return Array.from({ length: n }, (_, i) => {
    if (m.shape === 'rect') { const sx = i === 1 || i === 2 ? 1 : -1; const sy = i >= 2 ? 1 : -1; return { x: m.cx + (sx * m.w) / 2, y: m.cy + (sy * m.h) / 2 }; }
    const a = (i / n) * Math.PI * 2;
    return { x: m.cx + (Math.cos(a) * m.w) / 2, y: m.cy + (Math.sin(a) * m.h) / 2 };
  });
}

/** 워커 변환(가로 1 = 원본 너비) → 원본 화소 변환 */
const toPx = (t: Affine, w: number): Affine => [t[0], t[1], t[2] * w, t[3], t[4], t[5] * w];

/** E7: 재생 헤드부터 클립 끝까지 마스크를 따라간다(앞으로) */
export async function trackMask(clipId: string, maskId: string): Promise<string | null> {
  const cs = clipSrc(clipId);
  if (typeof cs === 'string') { setV({ error: cs }); return null; }
  if (cs.kind !== 'video') { setV({ error: '정지 화상은 따라갈 움직임이 없습니다.' }); return null; }
  if (cs.clip.reverse || cs.clip.remap?.length) { setV({ error: '역재생·시간 리매핑 클립은 아직 추적하지 못합니다.' }); return null; }
  const p = ed().project!;
  const from = playheadOff(cs.seq, cs.clip);
  const offs = keyOffs(from, cs.clip.duration - 1);
  if (offs.length < 2) { setV({ error: '재생 헤드 뒤에 따라갈 프레임이 없습니다.' }); return null; }
  const all = Array.from({ length: cs.clip.duration - from }, (_, i) => from + i);
  const srcAll = srcFramesOf(p, cs.seq, cs.clip, all);
  const m0 = masksAt(cs.clip.masks, cs.clip.keys, from).find((m) => m.id === maskId);
  if (!m0) return null;
  const poly = outlineOf(m0);
  if (poly.length < 3) { setV({ error: '펜 마스크에 점이 3개 이상 있어야 합니다.' }); return null; }
  const r = await run('마스크 추적', () => call<'track'>({ op: 'track', ...cs.base, frames: [...new Set(srcAll)], polygon: poly }, progress('마스크 추적')));
  if (!r) return null;
  const bySrc = new Map(r.frames.map((f, i) => [f, toPx(r.transforms[i], cs.src.w)]));
  const srcOf = new Map(all.map((o, i) => [o, srcAll[i]]));
  const okOffs = offs.filter((o) => bySrc.has(srcOf.get(o)!));
  const keys = trackToKeys({ ...m0, shapeKeys: undefined }, okOffs.map((o) => bySrc.get(srcOf.get(o)!)!), okOffs, cs.src);
  ed().exec(seqCmd(cs.seq.id, `마스크 추적: ${m0.name}`, (s) => applyTrack(s, clipId, maskId, keys, from)));
  setV({ lastMs: r.ms, message: `추적 완료: ${okOffs.length}프레임${r.lost ? `(놓친 프레임 ${r.lost})` : ''} (${(r.ms / 1000).toFixed(1)}초)` });
  return maskId;
}

export function clearMaskTrack(clipId: string, maskId: string) {
  const seq = activeSeq();
  if (seq) ed().exec(seqCmd(seq.id, '마스크 추적 지우기', (s) => clearTrack(s, clipId, maskId)));
}

// ---------- E10 손떨림 보정 ----------

export interface StabOpts { smooth: number; mode: 'smooth' | 'tripod'; maxZoom: number }
export const DEFAULT_STAB: StabOpts = { smooth: 15, mode: 'smooth', maxZoom: 1.2 };

async function analyzeStab(cs: ClipSrc, o: StabOpts): Promise<Stabilization | null> {
  const p = ed().project!;
  const [a, b] = srcFramesOf(p, cs.seq, cs.clip, [0, cs.clip.duration - 1]);
  const from = Math.min(a, b), to = Math.max(a, b);
  const r = await call<'stabilize'>({ op: 'stabilize', ...cs.base, from, to, smooth: o.smooth, mode: o.mode, maxZoom: o.maxZoom }, progress('손떨림 보정'));
  setV({ lastMs: r.ms });
  return packStab(r.from, r.corr, r.aw, r.ah, r.zoom, o);
}

/** E10: 고른 클립(원본 구간)을 분석해 보정 값을 넣는다 */
export async function stabilizeClip(clipId: string, o: StabOpts = DEFAULT_STAB): Promise<string | null> {
  const cs = clipSrc(clipId);
  if (typeof cs === 'string') { setV({ error: cs }); return null; }
  if (cs.kind !== 'video') { setV({ error: '영상 클립을 고르세요.' }); return null; }
  const st = await run('손떨림 보정', () => analyzeStab(cs, o));
  if (!st) return null;
  ed().exec(seqCmd(cs.seq.id, '손떨림 보정', (s) => setStab(s, clipId, st)));
  const msg = `손떨림 보정: ${st.dx.length}프레임, 확대 ${Math.round(st.zoom * 1000) / 10}%`;
  setV({ message: msg });
  return msg;
}

export function removeStab(clipId: string) {
  const seq = activeSeq();
  if (seq) ed().exec(seqCmd(seq.id, '손떨림 보정 끄기', (s) => setStab(s, clipId, null)));
}
export function changeStabZoom(clipId: string, zoom: number) {
  const seq = activeSeq();
  if (seq) ed().exec(seqCmd(seq.id, '보정 확대', (s) => setStabZoom(s, clipId, Math.max(1, Math.min(2, zoom)))));
}

// ---------- E11 배경 제거 ----------

export interface BgOpts { interval: number; feather: number }
export const DEFAULT_BG: BgOpts = { interval: 10, feather: 3 };

async function analyzeBg(cs: ClipSrc, o: BgOpts): Promise<Mask | null> {
  const p = ed().project!;
  const offs = Array.from({ length: cs.clip.duration }, (_, i) => i);
  const srcs = cs.kind === 'image' ? offs.map(() => 0) : srcFramesOf(p, cs.seq, cs.clip, offs);
  // 먼저 만든 개체 마스크가 있으면 그 모양에서 시작, 없으면 두드러진 개체(격자 점 후보 중 배경이 아닌 것)
  const obj = masksAt(cs.clip.masks, cs.clip.keys, 0).find((m) => m.origin === 'object' && (m.points?.length ?? 0) >= 3);
  if (cs.kind === 'image') {
    let points = obj?.points;
    if (!points) {
      const r = await call<'removeBg'>({ op: 'removeBg', ...cs.base, frames: [0], interval: 1 }, progress('배경 제거')).catch(() => null);
      points = r?.polygons[0];
      if (!points) throw new Error('그림에서 두드러진 개체를 찾지 못했습니다. 먼저 "✦ 개체"로 고르세요.');
    }
    return { id: uid(), name: '배경 제거', shape: 'pen', cx: 0.5, cy: 0.5, w: 0.5, h: 0.5, points, feather: o.feather, expansion: 0, opacity: 100, invert: false, mode: 'add', origin: 'background' };
  }
  if (cs.clip.reverse || cs.clip.remap?.length) throw new Error('역재생·시간 리매핑 클립은 아직 배경을 지우지 못합니다.');
  const r = await call<'removeBg'>({
    op: 'removeBg', ...cs.base, frames: [...new Set(srcs)], interval: Math.max(1, o.interval),
    ...(obj ? { polygon: obj.points! } : {}),
  }, progress('배경 제거'));
  setV({ lastMs: r.ms });
  const bySrc = new Map(r.frames.map((f, i) => [f, r.polygons[i]]));
  const ko = keyOffs(0, cs.clip.duration - 1).filter((k) => bySrc.has(srcs[k]));
  const shapeKeys = ko.map((k) => ({ t: k, points: bySrc.get(srcs[k])! }));
  return {
    id: uid(), name: '배경 제거', shape: 'pen', cx: 0.5, cy: 0.5, w: 0.5, h: 0.5, points: shapeKeys[0]?.points ?? [], shapeKeys,
    feather: o.feather, expansion: 0, opacity: 100, invert: false, mode: 'add', origin: 'background',
  };
}

/** E11: 두드러진 개체(또는 먼저 만든 개체 마스크)만 남기고 배경을 지운다(마스크 하나, 프레임마다 모양 키) */
export async function removeBackground(clipId: string, o: BgOpts = DEFAULT_BG): Promise<string | null> {
  const cs = clipSrc(clipId);
  if (typeof cs === 'string') { setV({ error: cs }); return null; }
  const m = await run('배경 제거', () => analyzeBg(cs, o));
  if (!m) return null;
  ed().exec(seqCmd(cs.seq.id, '배경 제거', (s) => putMask(s, clipId, m, true)));
  const msg = `배경 제거: 모양 키 ${m.shapeKeys?.length ?? 1}개 (점 ${SHAPE_POINTS}개)`;
  setV({ message: msg });
  return msg;
}

// ---------- L1 원탭 묶음 ----------

export interface OneTapOpts { stabilize: boolean; background: boolean; captions: boolean }

/** C4 자막을 시퀀스 전사문으로 만드는 명령(실행할 때의 프로젝트로 계산) */
function captionsCmd(seqId: string): Command {
  const lang = useApp.getState().prefs.transcription.language;
  return seqCmd(seqId, '자막 만들기', (s, _ctx, p) => {
    const words = seqWordsOf(p, s);
    if (!words.length) return null;
    const tOf = new Map(p.assets.map((a) => [a.id, tr.transcriptOf(p, a)]));
    const items = cap.captionsFromWords(words, s.fps, (n) => speakerName(tOf.get(words[0].assetId), n), cap.DEFAULT_CAPTION_OPTS);
    const tracks = s.captions ?? [];
    const old = tracks.find((t) => t.lang === lang);
    const track = cap.newCaptionTrack(`자막 (${cap.langName(lang)})`, lang, items, old?.style);
    return { ...s, captions: old ? tracks.map((t) => (t.id === old.id ? { ...track, id: old.id } : t)) : [...tracks.map((t) => ({ ...t, visible: false })), track] };
  });
}

/** 전사문이 없으면 전사한다. 이미 전사 중이면 끝날 때까지 기다린다. 실패하면 전사의 오류 글로 알린다 */
async function ensureTranscript(id: string): Promise<void> {
  const has = () => { const p = ed().project; const a = p?.assets.find((x) => x.id === id); return !!(p && a && tr.transcriptOf(p, a)); };
  const running = () => { const j = useTranscribe.getState().jobs[id]; return !!j && !j.error; };
  const stop = useTranscribe.subscribe((st) => { const j = st.jobs[id]; if (j && !j.error) setV({ stage: `전사 ${j.note ?? ''}`.trim(), p: j.p }); });
  try {
    if (running()) await new Promise<void>((res) => { const u = useTranscribe.subscribe(() => { if (!running()) { u(); res(); } }); });
    if (has()) return;
    // 모델 파일 받기가 한 번 끊기는 일이 있어(긴 작업 뒤 메모리가 빠듯할 때) 한 번 더 한다
    for (let attempt = 0; attempt < 2 && !has(); attempt++) {
      setV({ stage: attempt ? '전사 다시 시도' : '전사 중', p: 0 });
      await transcribeAsset(id);
    }
    if (!has()) {
      const err = useTranscribe.getState().jobs[id]?.error;
      throw new Error(`자막: 전사하지 못했습니다${err ? ` (${err})` : ''}.`);
    }
  } finally {
    stop();
  }
}

/**
 * L1: 고른 클립에 손떨림 보정·배경 제거·자막을 한 번에. 계산이 다 끝나면 명령 하나로 넣는다(되돌리기 한 번).
 * 자막은 원본 소리를 먼저 전사한다(전사문은 자산에 남는다).
 */
export async function oneTap(o: OneTapOpts): Promise<string | null> {
  const clipId = useTimeline.getState().selectedClipIds[0];
  if (!clipId) { setV({ error: '타임라인에서 비디오 클립을 고르세요.' }); return null; }
  const cs = clipSrc(clipId);
  if (typeof cs === 'string') { setV({ error: cs }); return null; }
  if (!o.stabilize && !o.background && !o.captions) { setV({ error: '할 일을 하나 이상 고르세요.' }); return null; }
  const done: string[] = [];
  const r = await run('원탭 묶음', async () => {
    let st: Stabilization | null = null;
    let mask: Mask | null = null;
    if (o.stabilize && cs.kind === 'video') { st = await analyzeStab(cs, DEFAULT_STAB); done.push('손떨림 보정'); }
    if (o.background) { mask = await analyzeBg(cs, DEFAULT_BG); done.push('배경 제거'); }
    if (o.captions) {
      // 화면 계산이 끝났으니 분할 모델 메모리를 돌려주고 전사 모델을 연다
      closeVisionWorker();
      const p = ed().project!;
      const root = p.assets.find((a) => a.id === rootId(cs.asset)) ?? cs.asset;
      const hasAudio = root.kind === 'audio' || (root.kind === 'video' && !!root.info.audioCodec);
      if (!hasAudio) throw new Error('자막: 이 클립에는 소리가 없습니다.');
      if (!tr.transcriptOf(p, root)) await ensureTranscript(root.id);
      done.push('자막');
    }
    const cmds: Command[] = [];
    if (st) cmds.push(seqCmd(cs.seq.id, '손떨림 보정', (s) => setStab(s, clipId, st)));
    if (mask) cmds.push(seqCmd(cs.seq.id, '배경 제거', (s) => putMask(s, clipId, mask!, true)));
    if (o.captions) cmds.push(captionsCmd(cs.seq.id));
    ed().exec({ label: `원탭: ${done.join('·')}`, run: (p) => cmds.reduce((acc, c) => c.run(acc), p) });
    return true;
  });
  if (!r) return null;
  const msg = `원탭 완료: ${done.join(', ')}`;
  setV({ message: msg });
  return msg;
}
