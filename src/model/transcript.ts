/**
 * M7 전사문·텍스트 기반 편집·침묵 정리(순수 함수).
 * 전사문 시각은 원본 기준 오디오 샘플(16 kHz), 시퀀스 쪽은 프레임이다(OD-4).
 */
import type { Asset, CaptionTrack, Clip, Frames, Marker, Project, Sequence, Transcript, TranscriptSegment, TranscriptWord } from './types';
import { clipEnd, isLocked, razor, tracksOf, type EditCtx } from './timeline';
import { uid } from './uid';

export const TR_RATE = 16000;

/** 시퀀스 위에 놓인 전사 단어(시퀀스 프레임, 소수 허용) */
export interface SeqWord {
  key: string;
  text: string;
  start: number;
  end: number;
  clipId: string;
  assetId: string;
  segId: string;
  speaker: number;
  /** 같은 문장 안 단어 순서 */
  wi: number;
}

// ---------- 문장 나누기 ----------
const SENTENCE_END = /[.?!。？！…]["'”’)]*$/;

/**
 * 단어 목록을 문장(segment)으로 나눈다. 문장 끝 부호 또는 gap초 이상 쉼에서 끊고, 한 문장은 maxSec초를 넘지 않는다.
 * 화자는 아직 0(나중에 화자 구분이 정한다).
 */
export function segmentWords(words: TranscriptWord[], gapSec = 0.6, maxSec = 20): TranscriptSegment[] {
  const out: TranscriptSegment[] = [];
  let cur: TranscriptWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    out.push({ id: uid(), speaker: 0, t0: cur[0].t0, t1: cur[cur.length - 1].t1, words: cur });
    cur = [];
  };
  for (const w of words) {
    const text = w.text.trim();
    if (!text) continue;
    const prev = cur[cur.length - 1];
    if (prev && (w.t0 - prev.t1 >= gapSec * TR_RATE || w.t1 - cur[0].t0 > maxSec * TR_RATE)) flush();
    cur.push({ text, t0: w.t0, t1: Math.max(w.t0, w.t1) });
    if (SENTENCE_END.test(text)) flush();
  }
  flush();
  return out;
}

export const segmentText = (s: TranscriptSegment) => s.words.map((w) => w.text).join(' ');
export const transcriptText = (t: Transcript) => t.segments.map(segmentText).join('\n');

/** 전사문이 붙은 자산(서브클립은 부모) */
export function transcriptOf(p: Project, a: Asset | undefined): Transcript | undefined {
  if (!a) return undefined;
  if (a.transcript) return a.transcript;
  if (a.subclip) return p.assets.find((x) => x.id === a.subclip!.parentId)?.transcript;
  return undefined;
}

/** 전사문 JSON(내보내기·가져오기). 형식이 맞지 않으면 null */
export function parseTranscriptJson(text: string): Transcript | null {
  try {
    const t = JSON.parse(text) as Transcript;
    if (t?.rate !== TR_RATE || !Array.isArray(t.segments) || !Array.isArray(t.speakers)) return null;
    for (const s of t.segments) {
      if (!Array.isArray(s.words) || typeof s.t0 !== 'number' || typeof s.speaker !== 'number') return null;
      if (!s.id) s.id = uid();
    }
    return t;
  } catch {
    return null;
  }
}

// ---------- 시퀀스 전사문 ----------
/**
 * 시퀀스에 놓인 클립(오디오 트랙 클립, 소리 짝이 없는 비디오 클립)의 전사 단어를 시퀀스 시각으로 펼친다.
 * 단어 시작이 클립이 쓰는 원본 구간 안에 있을 때만 넣는다. 역재생·속도 키 클립은 뺀다.
 */
export function seqWords(p: Project, seq: Sequence, ctx: EditCtx): SeqWord[] {
  const assets = new Map(p.assets.map((a) => [a.id, a]));
  const audioTracks = new Set(tracksOf(seq, 'audio').map((t) => t.id));
  const linkedWithAudio = new Set(seq.clips.filter((c) => audioTracks.has(c.trackId) && c.linkId).map((c) => c.linkId!));
  const picked = seq.clips.filter((c) => c.source.type === 'asset' && !c.reverse && !c.remap
    && (audioTracks.has(c.trackId) || !c.linkId || !linkedWithAudio.has(c.linkId)));
  const out: SeqWord[] = [];
  const seen = new Set<string>();
  for (const c of picked) {
    const a = assets.get((c.source as { assetId: string }).assetId);
    const t = transcriptOf(p, a);
    if (!a || !t) continue;
    const tb = ctx.rate(c);
    const r = (c.speed * tb) / seq.fps; // 원본 프레임 / 시퀀스 프레임
    const srcFrom = c.srcIn;
    const srcTo = c.srcIn + c.duration * r;
    for (const s of t.segments) {
      if ((s.t1 / TR_RATE) * tb < srcFrom || (s.t0 / TR_RATE) * tb > srcTo) continue;
      s.words.forEach((w, wi) => {
        const f0 = (w.t0 / TR_RATE) * tb;
        const f1 = (w.t1 / TR_RATE) * tb;
        // 단어 시작이 클립 구간 안이면 넣는다(끝 시각은 모델이 쉼까지 늘려 잡는 일이 잦아 기준으로 쓰지 않는다)
        if (f0 < srcFrom - 0.5 || f0 >= srcTo) return;
        const start = Math.max(c.start, c.start + (f0 - srcFrom) / r);
        const end = Math.min(clipEnd(c), c.start + (f1 - srcFrom) / r);
        const dedupe = `${a.id}:${s.id}:${wi}:${Math.round(start)}`;
        if (seen.has(dedupe)) return;
        seen.add(dedupe);
        out.push({ key: `${c.id}:${s.id}:${wi}`, text: w.text, start, end: Math.max(start, end), clipId: c.id, assetId: a.id, segId: s.id, speaker: s.speaker, wi });
      });
    }
  }
  return out.sort((x, y) => x.start - y.start || x.wi - y.wi);
}

/** 시퀀스 단어를 문단(같은 문장 id 연속)으로 묶는다 */
export function seqParagraphs(words: SeqWord[]): { segId: string; speaker: number; from: number; to: number }[] {
  const out: { segId: string; speaker: number; from: number; to: number }[] = [];
  words.forEach((w, i) => {
    const last = out[out.length - 1];
    if (last && last.segId === w.segId && last.to === i - 1) last.to = i;
    else out.push({ segId: w.segId, speaker: w.speaker, from: i, to: i });
  });
  return out;
}

/**
 * C2 단어 i..j(포함)를 지울 시퀀스 구간. 앞은 단어 시작보다 pre초 앞(앞 단어 끝을 넘지 않게),
 * 뒤는 단어 끝보다 post초 뒤(다음 단어 시작을 넘지 않게). 프레임 정수.
 */
export function wordsRange(words: SeqWord[], i: number, j: number, fps: number, pre = 0.06, post = 0.25): { from: Frames; to: Frames } {
  const a = words[i];
  const b = words[j];
  const prevEnd = i > 0 ? words[i - 1].end : 0;
  const nextStart = j + 1 < words.length ? words[j + 1].start : Infinity;
  // 모델 시각은 앞 단어 끝이 이 단어 시작을 넘는 일이 있다. 그때는 이 단어 시작에서 자른다(단어 시작은 반드시 지운다)
  const from = Math.max(0, Math.max(Math.min(Math.ceil(prevEnd), Math.floor(a.start)), Math.floor(a.start - pre * fps)));
  const to = Math.min(Math.floor(nextStart), Math.ceil(b.end + post * fps));
  return { from, to: Math.max(from + 1, Math.floor(b.start) + 1, to) };
}

/** 겹치거나 맞닿은 구간을 합치고 오름차순으로 */
export function mergeRanges(rs: { from: number; to: number }[]): { from: number; to: number }[] {
  const s = rs.filter((r) => r.to > r.from).map((r) => ({ ...r })).sort((a, b) => a.from - b.from);
  const out: { from: number; to: number }[] = [];
  for (const r of s) {
    const last = out[out.length - 1];
    if (last && r.from <= last.to) last.to = Math.max(last.to, r.to);
    else out.push(r);
  }
  return out;
}

// ---------- 구간 잘라 내기(리플) ----------
/** 자막·마커·인아웃을 [from, to) 삭제에 맞춰 옮긴다 */
function shiftTimed(s: Sequence, from: Frames, to: Frames): Sequence {
  const len = to - from;
  const mapT = (t: number) => (t >= to ? t - len : t > from ? from : t);
  const markers: Marker[] | undefined = s.markers
    ?.filter((m) => m.frame < from || m.frame >= to)
    .map((m) => (m.frame >= to ? { ...m, frame: m.frame - len } : m));
  const captions: CaptionTrack[] | undefined = s.captions?.map((ct) => ({
    ...ct,
    items: ct.items.flatMap((it) => {
      if (it.end <= from) return [it];
      if (it.start >= to) return [{ ...it, start: it.start - len, end: it.end - len, words: it.words?.map((w) => ({ ...w, start: w.start - len, end: w.end - len })) }];
      // 걸친 자막: 지운 구간 안 단어를 빼고 나머지를 붙인다
      const words = it.words?.filter((w) => (w.start + w.end) / 2 < from || (w.start + w.end) / 2 >= to)
        .map((w) => ({ ...w, start: mapT(w.start), end: mapT(w.end) }));
      const start = mapT(it.start);
      const end = mapT(it.end);
      if (end - start < 1 || (it.words && !words?.length)) return [];
      return [{ ...it, start, end, words, text: words ? words.map((w) => w.text).join(' ') : it.text }];
    }),
  }));
  return {
    ...s,
    ...(markers ? { markers } : {}),
    ...(captions ? { captions } : {}),
    ...(s.inFrame !== undefined ? { inFrame: mapT(s.inFrame) } : {}),
    ...(s.outFrame !== undefined ? { outFrame: Math.max(0, mapT(s.outFrame + 1) - 1) } : {}),
  };
}

/**
 * C2·C3 시퀀스 구간들을 모든 잠기지 않은 트랙에서 잘라 내고 뒤를 당긴다(리플). 뒤 구간부터 처리.
 * 자막·마커도 함께 옮긴다. 바뀐 것이 없으면 null.
 */
export function rippleDeleteRanges(s: Sequence, ranges: { from: number; to: number }[], ctx: EditCtx): Sequence | null {
  const rs = mergeRanges(ranges.map((r) => ({ from: Math.max(0, Math.round(r.from)), to: Math.round(r.to) })));
  if (!rs.length) return null;
  let q = s;
  for (const r of [...rs].reverse()) {
    q = razor(q, r.from, ctx) ?? q;
    q = razor(q, r.to, ctx) ?? q;
    const len = r.to - r.from;
    const clips: Clip[] = [];
    for (const c of q.clips) {
      if (isLocked(q, c)) { clips.push(c); continue; }
      if (c.start >= r.from && clipEnd(c) <= r.to) continue;
      clips.push(c.start >= r.to ? { ...c, start: c.start - len } : c);
    }
    q = shiftTimed({ ...q, clips }, r.from, r.to);
  }
  return q;
}

// ---------- C3 침묵·군말 ----------
/** 기본 군말(말 사이를 채우는 소리). 사용자가 고칠 수 있다 */
export const DEFAULT_FILLERS = ['음', '어', '으음', '아', '에', '흠', '엄', 'um', 'uh', 'erm', 'hmm'];

const bare = (t: string) => t.replace(/[.,!?…~"'“”‘’()]/g, '').trim().toLowerCase();

/** 군말 단어인가(같은 글자를 늘인 것도: 음음, 어어어) */
export function isFiller(text: string, fillers: string[] = DEFAULT_FILLERS): boolean {
  const b = bare(text);
  if (!b) return false;
  return fillers.some((f) => {
    const x = bare(f);
    if (!x) return false;
    if (b === x) return true;
    const last = x[x.length - 1];
    return b.startsWith(x) && [...b.slice(x.length)].every((ch) => ch === last);
  });
}

/** 군말 단어들의 지울 구간 */
export function fillerRanges(words: SeqWord[], fps: number, fillers: string[] = DEFAULT_FILLERS): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  words.forEach((w, i) => { if (isFiller(w.text, fillers)) out.push(wordsRange(words, i, i, fps, 0.02, 0.1)); });
  return mergeRanges(out);
}

/**
 * 10 ms 창 RMS(dBFS) 목록에서 thresholdDb보다 조용한 구간(ms). minMs보다 짧은 쉼은 뺀다.
 */
export function quietSpans(levels: ArrayLike<number>, winMs: number, thresholdDb: number, minMs: number): { t0: number; t1: number }[] {
  const out: { t0: number; t1: number }[] = [];
  let start = -1;
  for (let i = 0; i <= levels.length; i++) {
    const quiet = i < levels.length && levels[i] < thresholdDb;
    if (quiet && start < 0) start = i;
    if (!quiet && start >= 0) {
      if ((i - start) * winMs >= minMs) out.push({ t0: start * winMs, t1: i * winMs });
      start = -1;
    }
  }
  return out;
}

/**
 * 시퀀스 침묵 구간: 오디오 클립마다 소리가 나는 구간(시퀀스 프레임)을 받아, 전체 [0, dur)에서 어느 클립도 소리 내지 않는
 * 구간 중 minFrames 이상인 것. 양쪽에 padFrames씩 남긴다(말 앞뒤가 잘리지 않게).
 */
export function silentRanges(sounding: { from: number; to: number }[], dur: number, minFrames: number, padFrames: number): { from: number; to: number }[] {
  const speech = mergeRanges(sounding);
  const out: { from: number; to: number }[] = [];
  let t = 0;
  for (const s of [...speech, { from: dur, to: dur }]) {
    const from = Math.ceil(t === 0 ? 0 : t + padFrames);
    const to = Math.floor(s.from >= dur ? dur : s.from - padFrames);
    if (s.from - t >= minFrames && to > from) out.push({ from, to });
    t = Math.max(t, s.to);
  }
  return out;
}

/** 클립 하나가 소리 내는 시퀀스 구간: 원본 조용한 구간(ms)을 클립 구간에서 빼고 시퀀스 프레임으로 */
export function clipSounding(c: Clip, quietMs: { t0: number; t1: number }[], tb: number, fps: number): { from: number; to: number }[] {
  const r = (c.speed * tb) / fps;
  const toSeq = (ms: number) => c.start + ((ms / 1000) * tb - c.srcIn) / r;
  const out: { from: number; to: number }[] = [];
  let t = c.start;
  for (const q of quietMs) {
    const a = Math.max(c.start, toSeq(q.t0));
    const b = Math.min(clipEnd(c), toSeq(q.t1));
    if (b <= a) continue;
    if (a > t) out.push({ from: t, to: a });
    t = Math.max(t, b);
  }
  if (t < clipEnd(c)) out.push({ from: t, to: clipEnd(c) });
  return out;
}
