/**
 * H1 미리 렌더 구간. 비디오 클립 경계마다 시퀀스를 자르고, 구간마다 "그 구간 화면을 결정하는 모든 것"의 지문(hash)을 낸다.
 * 미리 렌더 파일은 구간 지문을 함께 저장하고, 지문이 지금과 같은 구간만 재생에 쓴다(편집하면 그 구간만 무효).
 * 순수 함수.
 */
import type { Asset, Clip, Project, Sequence } from './types';
import { clipEnd, tracksOf, transitionWindows } from './timeline';

export interface RenderSegment {
  from: number;
  to: number;
  hash: string;
  /** 보이는 비디오 레이어 수 */
  layers: number;
  /** 무거운 구간(레이어 2개 이상, 중첩, 속도·변형, 효과·키프레임·전환·혼합): 미리 렌더 권장 */
  heavy: boolean;
}

/** FNV-1a 32비트 두 번(시드 다르게) → 16자리 */
export function hashText(s: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

const assetSig = (a: Asset | undefined) => (a ? [a.id, a.info.sizeBytes, a.info.lastModified, a.info.timebase, a.subclip ?? null] : null);

/** 시퀀스 화면 내용 전체의 지문(중첩 시퀀스용). 클립 id·이름처럼 화면과 무관한 값은 뺀다 */
function seqSig(p: Project, s: Sequence, depth: number, memo: Map<string, string>): string {
  const hit = memo.get(s.id);
  if (hit) return hit;
  if (depth > 8) return 'deep';
  const vt = tracksOf(s, 'video');
  const parts = s.clips
    .filter((c) => vt.some((t) => t.id === c.trackId && !t.hidden))
    .map((c) => clipSig(p, c, vt.findIndex((t) => t.id === c.trackId), depth, memo));
  const h = hashText(JSON.stringify([s.width, s.height, s.fps, parts.sort()]));
  memo.set(s.id, h);
  return h;
}

function clipSig(p: Project, c: Clip, trackIndex: number, depth: number, memo: Map<string, string>): string {
  const src = c.source.type === 'asset'
    ? assetSig(p.assets.find((a) => a.id === (c.source as { assetId: string }).assetId))
    : c.source.type === 'sequence'
      ? (() => { const n = p.sequences.find((x) => x.id === (c.source as { sequenceId: string }).sequenceId); return n ? seqSig(p, n, depth + 1, memo) : null; })()
      : c.source;
  // M4: 효과·키프레임·불투명도·혼합·전환도 화면을 정한다(값이 바뀌면 그 구간만 무효)
  const fx = [c.effects ?? null, c.keys ?? null, c.opacity ?? null, c.blend ?? null, c.transIn ?? null, c.transOut ?? null, c.masks ?? null, c.stab ?? null];
  return JSON.stringify([trackIndex, c.start, c.duration, c.srcIn, c.speed, c.reverse, c.remap ?? null, c.transform ?? null, src, fx]);
}

const isPlain = (c: Clip) => c.source.type === 'asset' && c.speed === 1 && !c.reverse && !c.remap && !c.transform
  && !c.effects?.length && !c.keys && c.opacity === undefined && !c.blend && !c.transIn && !c.transOut && !c.masks?.length && !c.stab;

const cache = new WeakMap<Sequence, { assets: Asset[]; seqs: Sequence[]; segs: RenderSegment[] }>();

/** 시퀀스 전체 구간 목록(빈 곳 포함). 같은 시퀀스·자산 객체면 다시 계산하지 않는다 */
export function renderSegments(p: Project, seq: Sequence): RenderSegment[] {
  const c = cache.get(seq);
  if (c && c.assets === p.assets && c.seqs === p.sequences) return c.segs;
  const vt = tracksOf(seq, 'video').filter((t) => !t.hidden);
  const clips = seq.clips.filter((x) => vt.some((t) => t.id === x.trackId));
  const cuts = new Set<number>([0]);
  for (const x of clips) { cuts.add(x.start); cuts.add(clipEnd(x)); }
  // E4 전환 구간 경계도 자른다. 전환 구간은 맞은편 클립도 화면에 들어간다
  const wins = vt.flatMap((t) => transitionWindows(seq, t.id));
  for (const w of wins) { cuts.add(Math.max(0, w.from)); cuts.add(w.to); }
  const pts = [...cuts].sort((a, b) => a - b);
  const memo = new Map<string, string>();
  const segs: RenderSegment[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const from = pts[i];
    const to = pts[i + 1];
    const here = vt.map((t, ti) => ({ ti, clip: clips.find((x) => x.trackId === t.id && x.start <= from && clipEnd(x) > from) })).filter((x) => x.clip);
    const sig = here.map((x) => clipSig(p, x.clip!, x.ti, 0, memo));
    const inWin = wins.filter((w) => w.from <= from && w.to > from);
    for (const w of inWin) for (const c of [w.a, w.b]) if (c) sig.push(clipSig(p, c, vt.findIndex((t) => t.id === c.trackId), 0, memo));
    segs.push({
      from, to, layers: here.length,
      heavy: here.length >= 2 || inWin.length > 0 || here.some((x) => !isPlain(x.clip!)),
      hash: hashText(JSON.stringify([seq.width, seq.height, seq.fps, seq.legalize ?? false, from, sig])),
    });
  }
  cache.set(seq, { assets: p.assets, seqs: p.sequences, segs });
  return segs;
}

/** 구간 [from, to)에 걸치는 구간들(양 끝은 잘라서) */
export function segmentsIn(p: Project, seq: Sequence, from: number, to: number): RenderSegment[] {
  return renderSegments(p, seq)
    .filter((s) => s.to > from && s.from < to)
    .map((s) => ({ ...s, from: Math.max(s.from, from), to: Math.min(s.to, to) }));
}
