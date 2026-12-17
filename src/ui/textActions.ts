/**
 * M7 텍스트·자막 동작: 전사(C1), 글 지우기 → 컷(C2), 침묵·군말 정리(C3), 자막 만들기·모양(C4·C5), 번역(C6), SRT·VTT(C7).
 * 프로젝트 변경은 모두 명령 버스를 지난다(되돌리기 한 번 = 동작 한 번).
 */
import { create } from 'zustand';
import { useEditor } from '@/model/store';
import { useApp } from './appStore';
import { activeSeq } from './editActions';
import { seqCmd } from '@/model/commands';
import * as tl from '@/model/timeline';
import * as tr from '@/model/transcript';
import * as cap from '@/model/captions';
import type { Asset, CaptionItem, CaptionStyle, CaptionTrack, Command, Project, Sequence, Transcript } from '@/model/types';
import { transcribeFile, type Progress } from '@/ai/transcribe';
import { translateLines, translateReady } from '@/ai/providers/translate';
import { rootId, useMedia } from '@/media/mediaStore';
import { loadBuffer } from '@/engine/audio';

// ---------- C1 전사 ----------
export interface TrJob { stage: Progress['stage'] | 'wait'; p: number; note?: string; error?: string }
export type TrStats = { audioSec: number; ms: number; chunks: number; threads: number };
export const useTranscribe = create<{ jobs: Record<string, TrJob>; stats: Record<string, TrStats> }>(() => ({ jobs: {}, stats: {} }));
const setJob = (id: string, j: TrJob | null) => useTranscribe.setState((s) => {
  const jobs = { ...s.jobs };
  if (j) jobs[id] = j; else delete jobs[id];
  return { jobs };
});

export function setTranscript(assetId: string, t: Transcript | undefined, label = '전사'): Command {
  return {
    label,
    run: (p) => ({ ...p, assets: p.assets.map((a) => (a.id === assetId ? { ...a, transcript: t } : a)) }),
  };
}

/** 자산(서브클립이면 부모)을 전사한다. 이미 하는 중이면 그대로 둔다 */
export async function transcribeAsset(assetId: string): Promise<boolean> {
  const p = useEditor.getState().project;
  const a0 = p?.assets.find((x) => x.id === assetId);
  if (!p || !a0) return false;
  const id = rootId(a0);
  const a = p.assets.find((x) => x.id === id);
  if (!a || (a.kind !== 'video' && a.kind !== 'audio')) return false;
  if (useTranscribe.getState().jobs[id] && !useTranscribe.getState().jobs[id].error) return false;
  const file = useMedia.getState().files[id];
  if (!file) { setJob(id, { stage: 'wait', p: 0, error: '원본 파일이 연결되어 있지 않습니다.' }); return false; }
  const prefs = useApp.getState().prefs.transcription;
  setJob(id, { stage: 'wait', p: 0 });
  try {
    const r = await transcribeFile(file, { model: prefs.model, lang: prefs.language, speakers: prefs.speakers, location: useApp.getState().prefs.models.location }, (pr) => setJob(id, { ...pr }));
    useEditor.getState().exec(setTranscript(id, r.transcript, `전사: ${a.name}`));
    setJob(id, null);
    useTranscribe.setState((st) => ({ stats: { ...st.stats, [id]: r.stats } }));
    return true;
  } catch (e) {
    setJob(id, { stage: 'wait', p: 0, error: (e as Error).message });
    return false;
  }
}

/** C1 가져올 때 자동 전사: 새로 들어온 영상·소리 자산을 차례로 전사한다(설정이 켜져 있을 때) */
let seen: { projectId: string; ids: Set<string> } | null = null;
export function installAutoTranscribe() {
  return useEditor.subscribe((s) => {
    const p = s.project;
    if (!p) return;
    if (!seen || seen.projectId !== p.id) { seen = { projectId: p.id, ids: new Set(p.assets.map((a) => a.id)) }; return; }
    const fresh = p.assets.filter((a) => !seen!.ids.has(a.id));
    for (const a of fresh) seen.ids.add(a.id);
    if (!useApp.getState().prefs.transcription.autoOnImport) return;
    for (const a of fresh) {
      if ((a.kind === 'video' || a.kind === 'audio') && !a.subclip && !a.transcript) {
        // 파일 연결이 끝난 뒤 시작한다
        setTimeout(() => void transcribeAsset(a.id), 50);
      }
    }
  });
}

export function speakerName(t: Transcript | undefined, n: number) {
  return t?.speakers[n] ?? `화자 ${n + 1}`;
}

export function renameSpeaker(assetId: string, n: number, name: string): Command {
  return {
    label: '화자 이름 바꾸기',
    run: (p) => ({
      ...p,
      assets: p.assets.map((a) => (a.id === assetId && a.transcript
        ? { ...a, transcript: { ...a.transcript, speakers: a.transcript.speakers.map((x, i) => (i === n ? name : x)) } }
        : a)),
    }),
  };
}

/** 전사문 글 고치기(문장 하나의 단어 글만, 시각은 그대로) */
export function editSegmentText(assetId: string, segId: string, text: string): Command {
  return {
    label: '전사문 고치기',
    run: (p) => ({
      ...p,
      assets: p.assets.map((a) => {
        if (a.id !== assetId || !a.transcript) return a;
        return {
          ...a,
          transcript: {
            ...a.transcript,
            segments: a.transcript.segments.map((s) => {
              if (s.id !== segId) return s;
              const ws = text.split(/\s+/).filter(Boolean);
              if (!ws.length) return s;
              // 단어 수가 같으면 글만 바꾸고, 다르면 문장 시간을 단어 수로 고르게 나눈다
              if (ws.length === s.words.length) return { ...s, words: s.words.map((w, i) => ({ ...w, text: ws[i] })) };
              const step = (s.t1 - s.t0) / ws.length;
              return { ...s, words: ws.map((w, i) => ({ text: w, t0: Math.round(s.t0 + i * step), t1: Math.round(s.t0 + (i + 1) * step) })) };
            }),
          },
        };
      }),
    }),
  };
}

// ---------- C2 글 지우기 → 컷 ----------
export function seqWordsOf(p: Project, seq: Sequence) {
  return tr.seqWords(p, seq, tl.makeCtx(p, seq));
}

/** 시퀀스 구간들을 리플 삭제(모든 잠기지 않은 트랙 + 자막·마커) */
export function removeRanges(ranges: { from: number; to: number }[], label: string): boolean {
  const seq = activeSeq();
  if (!seq || !ranges.length) return false;
  const before = useEditor.getState().project;
  useEditor.getState().exec(seqCmd(seq.id, label, (s, ctx) => tr.rippleDeleteRanges(s, ranges, ctx)));
  return useEditor.getState().project !== before;
}

/** 시퀀스 단어 i..j(포함)를 지운다 */
export function deleteWords(i: number, j: number): boolean {
  const p = useEditor.getState().project;
  const seq = activeSeq();
  if (!p || !seq) return false;
  const words = seqWordsOf(p, seq);
  if (!words.length) return false;
  const a = Math.max(0, Math.min(i, j));
  const b = Math.min(words.length - 1, Math.max(i, j));
  const n = b - a + 1;
  return removeRanges([tr.wordsRange(words, a, b, seq.fps)], n === 1 ? `글 지우기: ${words[a].text}` : `글 지우기: 단어 ${n}개`);
}

/** C2 소스 전사문에서 고른 단어 구간을 자산 인·아웃으로 */
export function wordsToInOut(a: Asset, t0: number, t1: number): Command {
  const tb = a.info.timebase;
  const inF = Math.max(0, Math.floor((t0 / tr.TR_RATE) * tb));
  const outF = Math.max(inF, Math.min(a.info.durationFrames - 1, Math.ceil((t1 / tr.TR_RATE) * tb)));
  return { label: '전사문으로 인·아웃', run: (p) => ({ ...p, assets: p.assets.map((x) => (x.id === a.id ? { ...x, inFrame: inF, outFrame: outF } : x)) }) };
}

// ---------- C3 침묵·군말 ----------
export interface PauseOpts { thresholdDb: number; minSec: number; padSec: number; fillers: boolean; fillerWords: string[] }
export const DEFAULT_PAUSE_OPTS: PauseOpts = { thresholdDb: -42, minSec: 1.5, padSec: 0.2, fillers: true, fillerWords: tr.DEFAULT_FILLERS };

const levelCache = new Map<string, { levels: Float32Array; winMs: number }>();
export async function assetLevels(a: Asset): Promise<{ levels: Float32Array; winMs: number } | null> {
  const id = rootId(a);
  const hit = levelCache.get(id);
  if (hit) return hit;
  const file = useMedia.getState().files[id];
  if (!file) return null;
  const buf = await loadBuffer(`${id}|original|${file.size}|${file.lastModified}`, file);
  if (!buf) return null;
  const winMs = 10;
  const w = Math.round((buf.sampleRate * winMs) / 1000);
  const n = Math.floor(buf.length / w);
  const levels = new Float32Array(n);
  const chs = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (const ch of chs) for (let i = k * w; i < (k + 1) * w; i++) s += ch[i] * ch[i];
    const r = Math.sqrt(s / (w * chs.length));
    levels[k] = r <= 1e-6 ? -120 : 20 * Math.log10(r);
  }
  const out = { levels, winMs };
  levelCache.set(id, out);
  return out;
}

export interface PauseFind { silences: { from: number; to: number }[]; fillers: { from: number; to: number }[]; error?: string }

/** C3 지금 시퀀스에서 지울 침묵·군말 구간을 찾는다(아직 지우지 않는다) */
export async function findPauses(o: PauseOpts): Promise<PauseFind> {
  const p = useEditor.getState().project;
  const seq = activeSeq();
  if (!p || !seq) return { silences: [], fillers: [], error: '시퀀스가 없습니다.' };
  const ctx = tl.makeCtx(p, seq);
  const audioTracks = tl.tracksOf(seq, 'audio').filter((t) => !t.hidden).map((t) => t.id);
  const clips = seq.clips.filter((c) => audioTracks.includes(c.trackId) && c.source.type === 'asset' && !c.reverse && !c.remap);
  if (!clips.length) return { silences: [], fillers: [], error: '소리 클립이 없습니다.' };
  const sounding: { from: number; to: number }[] = [];
  for (const c of clips) {
    const a = p.assets.find((x) => x.id === (c.source as { assetId: string }).assetId);
    const lv = a && await assetLevels(a);
    if (!lv) { sounding.push({ from: c.start, to: tl.clipEnd(c) }); continue; }
    const quiet = tr.quietSpans(lv.levels, lv.winMs, o.thresholdDb, Math.min(300, o.minSec * 1000));
    sounding.push(...tr.clipSounding(c, quiet, ctx.rate(c), seq.fps));
  }
  const silences = tr.silentRanges(sounding, tl.seqDuration(seq), Math.round(o.minSec * seq.fps), Math.round(o.padSec * seq.fps));
  const fillers = o.fillers ? tr.fillerRanges(seqWordsOf(p, seq), seq.fps, o.fillerWords) : [];
  return { silences, fillers };
}

// ---------- C4~C7 자막 ----------
export function captionCmd(seqId: string, label: string, fn: (tracks: CaptionTrack[], s: Sequence) => CaptionTrack[] | null): Command {
  return seqCmd(seqId, label, (s) => {
    const next = fn(s.captions ?? [], s);
    return next ? { ...s, captions: next } : null;
  });
}

/** C4 시퀀스 전사문으로 자막 트랙을 만든다(같은 언어 트랙이 있으면 바꿔 끼운다) */
export function makeCaptions(o: cap.CaptionOpts = cap.DEFAULT_CAPTION_OPTS): string | null {
  const p = useEditor.getState().project;
  const seq = activeSeq();
  if (!p || !seq) return '시퀀스가 없습니다.';
  const words = seqWordsOf(p, seq);
  if (!words.length) return '시퀀스에 전사문이 있는 클립이 없습니다. 먼저 전사하세요.';
  const tOf = new Map(p.assets.map((a) => [a.id, tr.transcriptOf(p, a)]));
  const lang = useApp.getState().prefs.transcription.language;
  const items = cap.captionsFromWords(words, seq.fps, (n) => speakerName(tOf.get(words[0].assetId), n), o);
  useEditor.getState().exec(captionCmd(seq.id, '자막 만들기', (tracks) => {
    const old = tracks.find((t) => t.lang === lang);
    const track = cap.newCaptionTrack(`자막 (${cap.langName(lang)})`, lang, items, old?.style);
    return old ? tracks.map((t) => (t.id === old.id ? { ...track, id: old.id } : t)) : [...tracks.map((t) => ({ ...t, visible: false })), track];
  }));
  return null;
}

export function setCaptionStyle(trackId: string, patch: Partial<CaptionStyle>, label = '자막 모양') {
  const seq = activeSeq();
  if (!seq) return;
  useEditor.getState().exec(captionCmd(seq.id, label, (ts) => ts.map((t) => (t.id === trackId ? { ...t, style: { ...t.style, ...patch } } : t))));
}

/** 자막 트랙 보이기: 한 번에 한 트랙만 보이게 한다(언어 바꾸기) */
export function showCaptionTrack(trackId: string, visible: boolean) {
  const seq = activeSeq();
  if (!seq) return;
  useEditor.getState().exec(captionCmd(seq.id, visible ? '자막 트랙 보이기' : '자막 트랙 숨기기', (ts) => ts.map((t) => ({ ...t, visible: t.id === trackId ? visible : visible ? false : t.visible }))));
}

export function removeCaptionTrack(trackId: string) {
  const seq = activeSeq();
  if (!seq) return;
  useEditor.getState().exec(captionCmd(seq.id, '자막 트랙 지우기', (ts) => ts.filter((t) => t.id !== trackId)));
}

export function updateCaption(trackId: string, itemId: string, patch: Partial<CaptionItem>, label = '자막 고치기') {
  const seq = activeSeq();
  if (!seq) return;
  useEditor.getState().exec(captionCmd(seq.id, label, (ts) => ts.map((t) => (t.id !== trackId ? t : {
    ...t,
    items: cap.sortItems(t.items.map((it) => {
      if (it.id !== itemId) return it;
      const next = { ...it, ...patch };
      // 글을 고치면 단어 시각은 버린다(단어 수가 같으면 남긴다)
      if (patch.text !== undefined && it.words) {
        const ws = patch.text.split(/\s+/).filter(Boolean);
        next.words = ws.length === it.words.length ? it.words.map((w, i) => ({ ...w, text: ws[i] })) : undefined;
      }
      if (next.end <= next.start) next.end = next.start + 1;
      return next;
    })),
  }))));
}

export function removeCaption(trackId: string, itemId: string) {
  const seq = activeSeq();
  if (!seq) return;
  useEditor.getState().exec(captionCmd(seq.id, '자막 지우기', (ts) => ts.map((t) => (t.id === trackId ? { ...t, items: t.items.filter((i) => i.id !== itemId) } : t))));
}

// ---------- C7 ----------
export function importSubtitles(text: string, fileName: string): string | null {
  const seq = activeSeq();
  if (!seq) return '시퀀스가 없습니다.';
  const items = cap.parseSubtitles(text, seq.fps);
  if (!items.length) return '읽을 자막이 없습니다(SRT·VTT 형식인지 확인하세요).';
  const m = /\.([a-z]{2}(?:-[A-Z]{2})?)\.(srt|vtt)$/i.exec(fileName);
  const lang = m?.[1] ?? useApp.getState().prefs.transcription.language;
  useEditor.getState().exec(captionCmd(seq.id, `자막 가져오기: ${fileName}`, (ts) => [
    ...ts.map((t) => ({ ...t, visible: false })),
    cap.newCaptionTrack(fileName.replace(/\.(srt|vtt)$/i, ''), lang, items),
  ]));
  return null;
}

export function subtitleFile(track: CaptionTrack, fps: number, kind: 'srt' | 'vtt'): Blob {
  return new Blob([kind === 'srt' ? cap.formatSrt(track.items, fps) : cap.formatVtt(track.items, fps)], { type: kind === 'srt' ? 'application/x-subrip' : 'text/vtt' });
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ---------- C6 ----------
export const useTranslate = create<{ busy: boolean; done: number; total: number; error: string | null }>(() => ({ busy: false, done: 0, total: 0, error: null }));

export async function translateTrack(trackId: string, to: string): Promise<boolean> {
  const seq = activeSeq();
  const src = seq?.captions?.find((t) => t.id === trackId);
  const cfg = useApp.getState().prefs.ai;
  if (!seq || !src) return false;
  if (!translateReady(cfg)) { useTranslate.setState({ error: '번역 API 키가 없습니다. 환경설정 > AI 연결에서 넣으세요.' }); return false; }
  useTranslate.setState({ busy: true, done: 0, total: src.items.length, error: null });
  try {
    const texts = await translateLines(src.items.map((i) => i.text), src.lang, to, cfg, (done, total) => useTranslate.setState({ done, total }));
    const track = cap.translatedTrack(src, to, texts, `자막 (${cap.langName(to)})`);
    useEditor.getState().exec(captionCmd(seq.id, `자막 번역: ${cap.langName(to)}`, (ts) => [...ts.filter((t) => t.lang !== to).map((t) => ({ ...t, visible: false })), track]));
    useTranslate.setState({ busy: false });
    return true;
  } catch (e) {
    useTranslate.setState({ busy: false, error: (e as Error).message });
    return false;
  }
}
