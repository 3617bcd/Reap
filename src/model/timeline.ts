/**
 * M2 편집 핵심: 타임라인 편집 연산(순수 함수).
 * 모든 연산은 Sequence를 받아 새 Sequence를 돌려주고, 할 수 없으면 null을 돌려준다.
 * 시간은 시퀀스 프레임 정수(OD-4). 원본 위치(srcIn)만 속도 때문에 소수가 될 수 있다.
 */
import type { Asset, Clip, Frames, Project, RemapKey, Sequence, Track, TrackKind, Transform, TransitionSpec } from './types';
import { uid } from './uid';
import { shiftAllKeys } from './keyframes';

const EPS = 1e-6;

export interface EditCtx {
  /** 시퀀스 fps */
  fps: number;
  /** 클립 원본의 프레임 단위(원본 fps). 텍스트는 시퀀스 fps */
  rate(c: Clip): number;
  /** 클립 원본에서 쓸 수 있는 구간 [min, max). 정지 화상·텍스트는 무한 */
  bounds(c: Clip): { min: number; max: number };
}

// ---------- 기본 계산 ----------
export const clipEnd = (c: Clip): Frames => c.start + c.duration;
export const seqDuration = (s: Sequence): Frames => s.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
export const trackOf = (s: Sequence, c: Clip): Track | undefined => s.tracks.find((t) => t.id === c.trackId);
export const tracksOf = (s: Sequence, kind: TrackKind): Track[] => s.tracks.filter((t) => t.kind === kind);
export const clipsOnTrack = (s: Sequence, trackId: string): Clip[] =>
  s.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);

/** 원본 프레임 / 시퀀스 프레임 비율 */
export const ratio = (c: Clip, ctx: EditCtx): number => (c.speed * ctx.rate(c)) / ctx.fps;

/** 클립 안 off 프레임까지 원본이 몇 프레임 나아갔는가(리매핑 반영, 시퀀스 프레임 → 원본 프레임). */
function remapAdvance(keys: RemapKey[], off: number, base: number): number {
  let acc = 0;
  for (let i = 0; i < keys.length; i++) {
    const a = keys[i].t;
    const b = i + 1 < keys.length ? keys[i + 1].t : Infinity;
    if (off <= a) break;
    acc += (Math.min(off, b) - a) * keys[i].speed * base;
  }
  return acc;
}

/** 원본에서 쓰는 길이(원본 프레임) */
export function srcSpan(c: Clip, ctx: EditCtx): number {
  if (c.remap?.length) return remapAdvance(c.remap, c.duration, ctx.rate(c) / ctx.fps);
  return c.duration * ratio(c, ctx);
}

/** 원본 위치(소수) at 시퀀스 프레임 t */
export function srcPosAt(c: Clip, t: Frames, ctx: EditCtx): number {
  const off = t - c.start;
  if (c.remap?.length) return c.srcIn + remapAdvance(c.remap, off, ctx.rate(c) / ctx.fps);
  const r = ratio(c, ctx);
  return c.reverse ? c.srcIn + (c.duration - 1 - off) * r : c.srcIn + off * r;
}

/** 시퀀스 프레임 t에서 보여 줄 원본 프레임(정수). 원본 범위를 넘으면 끝 프레임을 붙든다. */
export function srcFrameAt(c: Clip, t: Frames, ctx: EditCtx): Frames {
  const b = ctx.bounds(c);
  const f = Math.floor(srcPosAt(c, t, ctx) + EPS);
  return Math.max(b.min, Math.min(Number.isFinite(b.max) ? b.max - 1 : f, f));
}

function inBounds(c: Clip, ctx: EditCtx): boolean {
  if (c.duration < 1) return false;
  const b = ctx.bounds(c);
  return c.srcIn >= b.min - EPS && c.srcIn + srcSpan(c, ctx) <= b.max + EPS;
}

const norm = (x: number) => (Math.abs(x - Math.round(x)) < EPS ? Math.round(x) : x);

// ---------- 가장자리 바꾸기 (모든 트림의 바탕) ----------
/** 왼쪽 가장자리를 newStart로 옮긴다(오른쪽 끝은 그대로). */
export function setLeftEdge(c: Clip, newStart: Frames, ctx: EditCtx): Clip {
  const k = newStart - c.start;
  let srcIn = c.srcIn;
  let remap = c.remap;
  if (remap?.length) {
    srcIn = c.srcIn + remapAdvance(remap, k, ctx.rate(c) / ctx.fps);
    remap = rebaseRemap(remap, k);
  } else if (!c.reverse) srcIn = c.srcIn + k * ratio(c, ctx);
  return { ...c, start: newStart, duration: c.duration - k, srcIn: norm(srcIn), remap, keys: shiftAllKeys(c.keys, k) };
}

/** 오른쪽 가장자리를 newEnd로 옮긴다(왼쪽 끝은 그대로). */
export function setRightEdge(c: Clip, newEnd: Frames, ctx: EditCtx): Clip {
  const k = newEnd - clipEnd(c);
  let srcIn = c.srcIn;
  let remap = c.remap;
  if (remap?.length) remap = remap.filter((r) => r.t < c.duration + k);
  else if (c.reverse) srcIn = c.srcIn - k * ratio(c, ctx);
  return { ...c, duration: c.duration + k, srcIn: norm(srcIn), remap };
}

function rebaseRemap(keys: RemapKey[], k: number): RemapKey[] {
  let speedAtK = keys[0].speed;
  for (const r of keys) if (r.t <= k) speedAtK = r.speed;
  return [{ t: 0, speed: speedAtK }, ...keys.filter((r) => r.t > k).map((r) => ({ ...r, t: r.t - k }))];
}

/** 클립을 시퀀스 프레임 at에서 둘로 나눈다. */
export function splitClip(c: Clip, at: Frames, ctx: EditCtx): [Clip, Clip] | null {
  if (at <= c.start || at >= clipEnd(c)) return null;
  const left = setRightEdge(c, at, ctx);
  const right = setLeftEdge({ ...c, id: uid() }, at, ctx);
  return [left, right];
}

// ---------- 링크 ----------
export function linkedIds(s: Sequence, ids: string[]): string[] {
  const out = new Set(ids);
  const links = new Set(s.clips.filter((c) => ids.includes(c.id) && c.linkId).map((c) => c.linkId));
  for (const c of s.clips) if (c.linkId && links.has(c.linkId)) out.add(c.id);
  return [...out];
}

const unlockedTrackIds = (s: Sequence) => new Set(s.tracks.filter((t) => !t.locked).map((t) => t.id));
export const isLocked = (s: Sequence, c: Clip) => trackOf(s, c)?.locked ?? true;
export const replaceClips = (s: Sequence, changed: Clip[], removed: string[] = [], added: Clip[] = []): Sequence => {
  const map = new Map(changed.map((c) => [c.id, c]));
  const rm = new Set(removed);
  return { ...s, clips: [...s.clips.filter((c) => !rm.has(c.id)).map((c) => map.get(c.id) ?? c), ...added] };
};

// ---------- 덮어쓰기·삽입 (B1) ----------
/** 트랙의 [from, to) 구간을 비운다(겹친 클립은 잘라 내거나 나눈다). */
function clearRange(s: Sequence, trackId: string, from: Frames, to: Frames, ctx: EditCtx, keep: Set<string> = new Set()): Sequence {
  const out: Clip[] = [];
  for (const c of s.clips) {
    if (c.trackId !== trackId || keep.has(c.id) || clipEnd(c) <= from || c.start >= to) { out.push(c); continue; }
    if (c.start >= from && clipEnd(c) <= to) continue; // 통째로 덮임
    if (c.start < from && clipEnd(c) > to) {
      out.push(setRightEdge(c, from, ctx));
      out.push(setLeftEdge({ ...c, id: uid() }, to, ctx));
      continue;
    }
    out.push(c.start < from ? setRightEdge(c, from, ctx) : setLeftEdge(c, to, ctx));
  }
  return { ...s, clips: out };
}

export function overwrite(s: Sequence, clips: Clip[], ctx: EditCtx): Sequence | null {
  if (!clips.length || clips.some((c) => isLocked(s, c) || !inBounds(c, ctx))) return null;
  let q = s;
  for (const c of clips) q = clearRange(q, c.trackId, c.start, clipEnd(c), ctx);
  return { ...q, clips: [...q.clips, ...clips] };
}

/** 모든 잠기지 않은 트랙에서 at 뒤를 len만큼 민다(at을 가로지르는 클립은 나눈다). */
function shiftAfter(s: Sequence, at: Frames, len: Frames, ctx: EditCtx, exclude: Set<string> = new Set()): Sequence {
  const unlocked = unlockedTrackIds(s);
  const out: Clip[] = [];
  for (const c of s.clips) {
    if (!unlocked.has(c.trackId) || exclude.has(c.id)) { out.push(c); continue; }
    if (c.start >= at) out.push({ ...c, start: c.start + len });
    else if (clipEnd(c) > at && len > 0) {
      const parts = splitClip(c, at, ctx)!;
      out.push(parts[0], { ...parts[1], start: parts[1].start + len });
    } else out.push(c);
  }
  return { ...s, clips: out };
}

export function insert(s: Sequence, clips: Clip[], ctx: EditCtx): Sequence | null {
  if (!clips.length || clips.some((c) => isLocked(s, c) || !inBounds(c, ctx))) return null;
  const at = Math.min(...clips.map((c) => c.start));
  const len = Math.max(...clips.map(clipEnd)) - at;
  const q = shiftAfter(s, at, len, ctx);
  return { ...q, clips: [...q.clips, ...clips] };
}

// ---------- 자르기 도구 (B4) ----------
/** trackIds가 없으면 잠기지 않은 모든 트랙. clipId를 주면 그 클립(과 링크)만. */
export function razor(s: Sequence, at: Frames, ctx: EditCtx, opts: { trackIds?: string[]; clipId?: string } = {}): Sequence | null {
  const unlocked = unlockedTrackIds(s);
  const only = opts.clipId ? new Set(linkedIds(s, [opts.clipId])) : null;
  const targets = s.clips.filter((c) =>
    unlocked.has(c.trackId) && c.start < at && clipEnd(c) > at &&
    (only ? only.has(c.id) : !opts.trackIds || opts.trackIds.includes(c.trackId)));
  if (!targets.length) return null;
  const changed: Clip[] = [];
  const added: Clip[] = [];
  const newLink = new Map<string, string>();
  for (const c of targets) {
    const [l, r] = splitClip(c, at, ctx)!;
    changed.push(l);
    if (r.linkId) {
      if (!newLink.has(r.linkId)) newLink.set(r.linkId, uid());
      added.push({ ...r, linkId: newLink.get(r.linkId) });
    } else added.push(r);
  }
  return replaceClips(s, changed, [], added);
}

// ---------- 지우기 ----------
/** 잔물결 이동이 가능한 최대 거리: 각 트랙에서 at 뒤 첫 클립과 그 앞 클립 끝 사이 간격 */
function maxLeftShift(s: Sequence, at: Frames, want: number, exclude: Set<string>): number {
  let shift = want;
  for (const t of s.tracks) {
    if (t.locked) continue;
    const cs = s.clips.filter((c) => c.trackId === t.id && !exclude.has(c.id));
    const after = cs.filter((c) => c.start >= at);
    if (!after.length) continue;
    const firstAfter = Math.min(...after.map((c) => c.start));
    const prevEnd = Math.max(0, ...cs.filter((c) => c.start < at).map(clipEnd));
    shift = Math.min(shift, firstAfter - prevEnd);
  }
  return Math.max(0, shift);
}

export function removeClips(s: Sequence, ids: string[], ripple: boolean): Sequence | null {
  const all = linkedIds(s, ids).filter((id) => {
    const c = s.clips.find((x) => x.id === id);
    return c && !isLocked(s, c);
  });
  if (!all.length) return null;
  const removed = s.clips.filter((c) => all.includes(c.id));
  let q: Sequence = { ...s, clips: s.clips.filter((c) => !all.includes(c.id)) };
  if (ripple) {
    const from = Math.min(...removed.map((c) => c.start));
    const to = Math.max(...removed.map(clipEnd));
    const shift = maxLeftShift(q, from, to - from, new Set());
    if (shift > 0) q = { ...q, clips: q.clips.map((c) => (!isLocked(q, c) && c.start >= from ? { ...c, start: c.start - shift } : c)) };
  }
  return q;
}

// ---------- 트림 (B5) ----------
export type Edge = 'in' | 'out';

/** 선택 도구 트림: 이웃과 겹치지 않는 범위에서 가장자리만 옮긴다. */
export function trimEdge(s: Sequence, clipId: string, edge: Edge, delta: Frames, ctx: EditCtx): Sequence | null {
  if (!delta) return null;
  const ids = linkedIds(s, [clipId]);
  const changed: Clip[] = [];
  for (const id of ids) {
    const c = s.clips.find((x) => x.id === id)!;
    if (isLocked(s, c)) return null;
    const n = edge === 'in' ? setLeftEdge(c, c.start + delta, ctx) : setRightEdge(c, clipEnd(c) + delta, ctx);
    if (!inBounds(n, ctx) || n.start < 0) return null;
    const others = s.clips.filter((o) => o.trackId === c.trackId && !ids.includes(o.id));
    if (others.some((o) => o.start < clipEnd(n) && clipEnd(o) > n.start)) return null;
    changed.push(n);
  }
  return replaceClips(s, changed);
}

/** 리플 트림: 가장자리를 옮기고 그 뒤 클립을 모든 잠기지 않은 트랙에서 함께 민다. 클립 시작 위치는 그대로. */
export function rippleTrim(s: Sequence, clipId: string, edge: Edge, delta: Frames, ctx: EditCtx): Sequence | null {
  if (!delta) return null;
  const ids = linkedIds(s, [clipId]);
  const base = s.clips.find((x) => x.id === clipId)!;
  const oldEnd = clipEnd(base);
  // 줄일 때 다른 트랙의 걸친 클립과 부딪히지 않게 한다
  const lenChange = edge === 'out' ? delta : -delta;
  if (lenChange < 0) {
    const room = maxLeftShift({ ...s, clips: s.clips.filter((c) => !ids.includes(c.id)) }, oldEnd, -lenChange, new Set());
    if (room < -lenChange) return null;
  }
  const changed: Clip[] = [];
  for (const id of ids) {
    const c = s.clips.find((x) => x.id === id)!;
    if (isLocked(s, c)) return null;
    const n = edge === 'out'
      ? setRightEdge(c, clipEnd(c) + delta, ctx)
      : { ...setLeftEdge(c, c.start + delta, ctx), start: c.start };
    if (!inBounds(n, ctx)) return null;
    changed.push(n);
  }
  const moved = shiftAfter({ ...s, clips: s.clips.filter((c) => !ids.includes(c.id)) }, oldEnd, lenChange, ctx);
  return { ...moved, clips: [...moved.clips, ...changed] };
}

/** 롤 트림: 붙어 있는 두 클립의 경계를 옮긴다. clipId는 경계 왼쪽(edge 'out') 또는 오른쪽(edge 'in') 클립. */
export function rollTrim(s: Sequence, clipId: string, edge: Edge, delta: Frames, ctx: EditCtx): Sequence | null {
  if (!delta) return null;
  const c0 = s.clips.find((x) => x.id === clipId);
  if (!c0) return null;
  const point = edge === 'out' ? clipEnd(c0) : c0.start;
  const ids = linkedIds(s, [clipId]);
  const changed: Clip[] = [];
  for (const id of ids) {
    const c = s.clips.find((x) => x.id === id)!;
    if (isLocked(s, c)) return null;
    const cPoint = edge === 'out' ? clipEnd(c) : c.start;
    if (cPoint !== point) continue;
    const left = edge === 'out' ? c : s.clips.find((o) => o.trackId === c.trackId && clipEnd(o) === point);
    const right = edge === 'in' ? c : s.clips.find((o) => o.trackId === c.trackId && o.start === point);
    if (!left || !right) {
      if (id === clipId) return null; // 기준 클립은 이웃이 꼭 있어야 한다
      continue;
    }
    const l = setRightEdge(left, point + delta, ctx);
    const r = setLeftEdge(right, point + delta, ctx);
    if (!inBounds(l, ctx) || !inBounds(r, ctx)) return null;
    changed.push(l, r);
  }
  return changed.length ? replaceClips(s, changed) : null;
}

/** 슬립: 길이와 위치는 그대로, 보여 주는 원본 구간만 delta(시퀀스 프레임)만큼 옮긴다. (L3 제스처도 이 연산) */
export function slip(s: Sequence, clipId: string, delta: Frames, ctx: EditCtx): Sequence | null {
  if (!delta) return null;
  const changed: Clip[] = [];
  for (const id of linkedIds(s, [clipId])) {
    const c = s.clips.find((x) => x.id === id)!;
    if (isLocked(s, c)) return null;
    const step = c.remap?.length ? (c.remap[0].speed * ctx.rate(c)) / ctx.fps : ratio(c, ctx);
    const n = { ...c, srcIn: norm(c.srcIn + delta * step) };
    if (!inBounds(n, ctx)) return null;
    changed.push(n);
  }
  return replaceClips(s, changed);
}

/** 슬라이드: 내용은 그대로 두고 위치를 옮기며, 왼쪽 이웃 끝과 오른쪽 이웃 시작을 함께 맞춘다. */
export function slide(s: Sequence, clipId: string, delta: Frames, ctx: EditCtx): Sequence | null {
  if (!delta) return null;
  const ids = linkedIds(s, [clipId]);
  const changed: Clip[] = [];
  for (const id of ids) {
    const c = s.clips.find((x) => x.id === id)!;
    if (isLocked(s, c)) return null;
    const moved = { ...c, start: c.start + delta };
    if (moved.start < 0) return null;
    const others = s.clips.filter((o) => o.trackId === c.trackId && !ids.includes(o.id));
    const left = others.find((o) => clipEnd(o) === c.start);
    const right = others.find((o) => o.start === clipEnd(c));
    if (left) {
      const l = setRightEdge(left, moved.start, ctx);
      if (!inBounds(l, ctx)) return null;
      changed.push(l);
    }
    if (right) {
      const r = setLeftEdge(right, clipEnd(moved), ctx);
      if (!inBounds(r, ctx)) return null;
      changed.push(r);
    }
    const rest = others.filter((o) => o !== left && o !== right);
    if (rest.some((o) => o.start < clipEnd(moved) && clipEnd(o) > moved.start)) return null;
    changed.push(moved);
  }
  return replaceClips(s, changed);
}

// ---------- 옮기기 ----------
/** 선택 도구 끌기: 덮어쓰기 방식으로 옮긴다. trackDelta는 주 클립과 같은 종류 트랙 안에서 몇 칸 옮길지. */
export function moveClips(s: Sequence, ids: string[], delta: Frames, trackDelta: number, ctx: EditCtx): Sequence | null {
  const all = linkedIds(s, ids);
  const moving = s.clips.filter((c) => all.includes(c.id));
  if (!moving.length || moving.some((c) => isLocked(s, c))) return null;
  const primaryKinds = new Set(ids.map((id) => trackOf(s, s.clips.find((c) => c.id === id)!)?.kind));
  const moved: Clip[] = [];
  for (const c of moving) {
    const t = trackOf(s, c)!;
    let trackId = c.trackId;
    if (trackDelta && primaryKinds.has(t.kind)) {
      const list = tracksOf(s, t.kind);
      const idx = list.findIndex((x) => x.id === t.id) + trackDelta;
      if (idx < 0 || idx >= list.length || list[idx].locked) return null;
      trackId = list[idx].id;
    }
    const n = { ...c, start: c.start + delta, trackId };
    if (n.start < 0) return null;
    moved.push(n);
  }
  if (!delta && !trackDelta) return null;
  let q: Sequence = { ...s, clips: s.clips.filter((c) => !all.includes(c.id)) };
  for (const c of moved) q = clearRange(q, c.trackId, c.start, clipEnd(c), ctx);
  return { ...q, clips: [...q.clips, ...moved] };
}

// ---------- 속도·지속시간 (B6) ----------
export function setSpeed(s: Sequence, clipId: string, o: { speed: number; reverse: boolean; ripple: boolean }, ctx: EditCtx): Sequence | null {
  if (!(o.speed > 0)) return null;
  const ids = linkedIds(s, [clipId]);
  const base = s.clips.find((c) => c.id === clipId)!;
  const newDur = Math.max(1, Math.round((base.duration * base.speed) / o.speed));
  let dur = newDur;
  if (!o.ripple && newDur > base.duration) {
    // 리플이 아니면 같은 트랙 다음 클립 앞까지만 늘린다
    for (const id of ids) {
      const c = s.clips.find((x) => x.id === id)!;
      const next = s.clips.filter((x) => x.trackId === c.trackId && !ids.includes(x.id) && x.start >= clipEnd(c)).sort((a, b) => a.start - b.start)[0];
      if (next) dur = Math.min(dur, next.start - c.start);
    }
  }
  const changed: Clip[] = [];
  for (const id of ids) {
    const c = s.clips.find((x) => x.id === id)!;
    if (isLocked(s, c)) return null;
    const n: Clip = { ...c, speed: o.speed, reverse: o.reverse, duration: dur, remap: undefined };
    if (!inBounds(n, ctx)) return null;
    changed.push(n);
  }
  const change = dur - base.duration;
  if (o.ripple && change) {
    if (change < 0 && maxLeftShift({ ...s, clips: s.clips.filter((c) => !ids.includes(c.id)) }, clipEnd(base), -change, new Set()) < -change) return null;
    const moved = shiftAfter({ ...s, clips: s.clips.filter((c) => !ids.includes(c.id)) }, clipEnd(base), change, ctx);
    return { ...moved, clips: [...moved.clips, ...changed] };
  }
  return replaceClips(s, changed);
}

/** B6 시간 리매핑 키 추가(펜 도구). off는 클립 안 프레임. */
export function addRemapKey(s: Sequence, clipId: string, off: Frames): Sequence | null {
  const c = s.clips.find((x) => x.id === clipId);
  if (!c || isLocked(s, c) || off <= 0 || off >= c.duration) return null;
  const keys = c.remap?.length ? c.remap : [{ t: 0, speed: c.reverse ? 1 : c.speed }];
  if (keys.some((k) => k.t === off)) return null;
  let sp = keys[0].speed;
  for (const k of keys) if (k.t < off) sp = k.speed;
  const remap = [...keys, { t: off, speed: sp }].sort((a, b) => a.t - b.t);
  return replaceClips(s, [{ ...c, remap, reverse: false }]);
}

export function setRemapSpeed(s: Sequence, clipId: string, index: number, speed: number, ctx: EditCtx): Sequence | null {
  const c = s.clips.find((x) => x.id === clipId);
  if (!c?.remap?.[index] || !(speed > 0)) return null;
  const n = { ...c, remap: c.remap.map((k, i) => (i === index ? { ...k, speed } : k)) };
  if (!inBounds(n, ctx)) return null;
  return replaceClips(s, [n]);
}

export function removeRemapKey(s: Sequence, clipId: string, index: number): Sequence | null {
  const c = s.clips.find((x) => x.id === clipId);
  if (!c?.remap || index <= 0) return null;
  const remap = c.remap.filter((_, i) => i !== index);
  return replaceClips(s, [{ ...c, remap: remap.length > 1 ? remap : undefined, speed: remap.length > 1 ? c.speed : remap[0].speed }]);
}

// ---------- 링크 ----------
export function setLinked(s: Sequence, ids: string[], linked: boolean): Sequence | null {
  const all = linked ? ids : linkedIds(s, ids);
  if (all.length < (linked ? 2 : 1)) return null;
  const linkId = linked ? uid() : undefined;
  return replaceClips(s, s.clips.filter((c) => all.includes(c.id)).map((c) => ({ ...c, linkId })));
}

// ---------- 변형 (E12) ----------
export const defaultTransform = (): Transform => ({ x: 0, y: 0, scale: 100, rotation: 0, anchorX: 0.5, anchorY: 0.5, cropL: 0, cropT: 0, cropR: 0, cropB: 0 });

export function setTransform(s: Sequence, clipIds: string[], patch: Partial<Transform> | null): Sequence | null {
  const cs = s.clips.filter((c) => clipIds.includes(c.id) && trackOf(s, c)?.kind === 'video' && !isLocked(s, c));
  if (!cs.length) return null;
  return replaceClips(s, cs.map((c) => ({ ...c, transform: patch ? { ...(c.transform ?? defaultTransform()), ...patch } : undefined })));
}

// ---------- 트랙 (B3·B12) ----------
export function addTrack(s: Sequence, kind: TrackKind): Sequence {
  const n = tracksOf(s, kind).length + 1;
  const t: Track = { id: uid(), kind, name: `${kind === 'video' ? 'V' : 'A'}${n}`, locked: false, hidden: false };
  const lastIdx = s.tracks.map((x) => x.kind).lastIndexOf(kind);
  const tracks = [...s.tracks];
  tracks.splice(lastIdx + 1, 0, t);
  return { ...s, tracks };
}

/** 빈 트랙만 지운다(맨 위 비디오·맨 아래 오디오부터 권장) */
export function removeTrack(s: Sequence, trackId: string): Sequence | null {
  const t = s.tracks.find((x) => x.id === trackId);
  if (!t || s.clips.some((c) => c.trackId === trackId) || tracksOf(s, t.kind).length <= 1) return null;
  const rest = s.tracks.filter((x) => x.id !== trackId);
  let vi = 0;
  let ai = 0;
  return { ...s, tracks: rest.map((x) => ({ ...x, name: x.kind === 'video' ? `V${++vi}` : `A${++ai}` })) };
}

export function setTrackFlag(s: Sequence, trackId: string, flag: 'locked' | 'hidden', value: boolean): Sequence | null {
  const t = s.tracks.find((x) => x.id === trackId);
  if (!t || t[flag] === value) return null;
  return { ...s, tracks: s.tracks.map((x) => (x.id === trackId ? { ...x, [flag]: value } : x)) };
}

/** B12: index번째 트랙이 없으면 만든다(autoCreate가 꺼져 있으면 맨 위 트랙에 둔다). 결과 트랙 id */
export function ensureTrack(s: Sequence, kind: TrackKind, index: number, autoCreate: boolean): { seq: Sequence; trackId: string } {
  let q = s;
  if (autoCreate) while (tracksOf(q, kind).length <= index) q = addTrack(q, kind);
  const list = tracksOf(q, kind);
  return { seq: q, trackId: list[Math.min(index, list.length - 1)].id };
}

// ---------- 프로젝트 맥락 ----------
export function assetBounds(a: Asset): { min: number; max: number } {
  if (a.kind === 'image') return { min: -Infinity, max: Infinity };
  if (a.subclip) return { min: a.subclip.inFrame, max: a.subclip.outFrame + 1 };
  return { min: 0, max: a.info.durationFrames };
}

export function makeCtx(p: Project, seq: Sequence): EditCtx {
  const assets = new Map(p.assets.map((a) => [a.id, a]));
  const seqs = new Map(p.sequences.map((x) => [x.id, x]));
  return {
    fps: seq.fps,
    rate: (c) => {
      if (c.source.type === 'asset') return assets.get(c.source.assetId)?.info.timebase ?? seq.fps;
      if (c.source.type === 'sequence') return seqs.get(c.source.sequenceId)?.fps ?? seq.fps;
      return seq.fps;
    },
    bounds: (c) => {
      if (c.source.type === 'asset') {
        const a = assets.get(c.source.assetId);
        return a ? assetBounds(a) : { min: 0, max: 0 };
      }
      if (c.source.type === 'sequence') {
        const n = seqs.get(c.source.sequenceId);
        return { min: 0, max: n ? seqDuration(n) : 0 };
      }
      return { min: -Infinity, max: Infinity };
    },
  };
}

/** 시퀀스 a가 b를 (중첩으로) 품고 있는가. 자기 자신을 넣는 순환을 막는다. */
export function containsSequence(p: Project, outerId: string, innerId: string, seen = new Set<string>()): boolean {
  if (outerId === innerId) return true;
  if (seen.has(outerId)) return false;
  seen.add(outerId);
  const s = p.sequences.find((x) => x.id === outerId);
  return !!s?.clips.some((c) => c.source.type === 'sequence' && containsSequence(p, c.source.sequenceId, innerId, seen));
}

/** 자산(또는 그 인·아웃)으로 클립을 만든다. 영상에 소리가 있으면 비디오·오디오 두 개를 링크해서 만든다. */
export function clipsFromAsset(
  a: Asset, seq: Sequence, at: Frames, target: { video?: string; audio?: string }, useInOut = true,
): Clip[] {
  const tb = a.info.timebase;
  const b = assetBounds(a);
  const lo = useInOut && a.inFrame !== undefined ? a.inFrame : Number.isFinite(b.min) ? b.min : 0;
  const hiIncl = useInOut && a.outFrame !== undefined ? a.outFrame : (Number.isFinite(b.max) ? b.max : a.info.durationFrames) - 1;
  const srcLen = Math.max(1, hiIncl - lo + 1);
  const duration = a.kind === 'image' ? srcLen : Math.max(1, Math.round((srcLen * seq.fps) / tb));
  // 원본과 시퀀스 fps가 다르면 원본 끝을 넘지 않게 한 프레임 줄인다
  const fits = (duration * tb) / seq.fps <= srcLen + EPS ? duration : duration - 1;
  const base = { name: a.name, source: { type: 'asset' as const, assetId: a.id }, start: at, duration: Math.max(1, fits), srcIn: lo, speed: 1, reverse: false };
  const hasVideo = a.kind === 'video' || a.kind === 'image';
  const hasAudio = a.kind === 'audio' || (a.kind === 'video' && !!a.info.audioCodec);
  const out: Clip[] = [];
  const linkId = hasVideo && hasAudio && target.video && target.audio ? uid() : undefined;
  if (hasVideo && target.video) out.push({ ...base, id: uid(), trackId: target.video, linkId });
  if (hasAudio && target.audio) out.push({ ...base, id: uid(), trackId: target.audio, linkId });
  return out;
}

// ---------- 렌더 해석 (재생 엔진·테스트 공용) ----------
export interface Layer {
  clip: Clip;
  track: Track;
  srcFrame: Frames;
  /** 클립 안 시각(t - start). 전환 손잡이 구간에서는 0보다 작거나 길이보다 클 수 있다 */
  off: Frames;
  /** 중첩 시퀀스면 그 안의 레이어 */
  nested?: { sequence: Sequence; layers: Layer[] };
  /** E4 전환 중이면 나가는(from)·들어오는(to) 레이어와 진행률(0~1). 한쪽 전환은 다른 쪽이 없다 */
  trans?: { spec: TransitionSpec; p: number; from?: Layer; to?: Layer };
}

/** E4 전환 구간 [from, to). a = 나가는 클립, b = 들어오는 클립 */
export interface TransitionWindow { from: Frames; to: Frames; a?: Clip; b?: Clip; spec: TransitionSpec; owner: Clip; side: 'in' | 'out' }

/**
 * 트랙 하나의 전환 구간들.
 * transIn: 앞 클립이 맞닿아 있으면 편집점 가운데(양쪽), 아니면 클립 앞쪽(투명에서 들어옴).
 * transOut: 뒤에 맞닿은 클립이 transIn을 갖지 않을 때만, 클립 끝쪽(투명으로 나감).
 * 길이는 양쪽 클립 안에 들어가도록 줄인다.
 */
export function transitionWindows(s: Sequence, trackId: string): TransitionWindow[] {
  const cs = clipsOnTrack(s, trackId);
  const out: TransitionWindow[] = [];
  cs.forEach((c, i) => {
    const prev = i > 0 && clipEnd(cs[i - 1]) === c.start ? cs[i - 1] : undefined;
    const next = i + 1 < cs.length && cs[i + 1].start === clipEnd(c) ? cs[i + 1] : undefined;
    if (c.transIn && c.transIn.duration > 0) {
      if (prev) {
        const d = Math.min(c.transIn.duration, 2 * c.duration, 2 * prev.duration);
        const from = c.start - Math.floor(d / 2);
        out.push({ from, to: from + d, a: prev, b: c, spec: c.transIn, owner: c, side: 'in' });
      } else {
        const d = Math.min(c.transIn.duration, c.duration);
        out.push({ from: c.start, to: c.start + d, b: c, spec: c.transIn, owner: c, side: 'in' });
      }
    }
    if (c.transOut && c.transOut.duration > 0 && !(next?.transIn && next.transIn.duration > 0)) {
      const d = Math.min(c.transOut.duration, c.duration);
      out.push({ from: clipEnd(c) - d, to: clipEnd(c), a: c, spec: c.transOut, owner: c, side: 'out' });
    }
  });
  return out;
}

function makeLayer(p: Project, c: Clip, track: Track, t: Frames, ctx: EditCtx, depth: number): Layer {
  const layer: Layer = { clip: c, track, srcFrame: srcFrameAt(c, t, ctx), off: t - c.start };
  if (c.source.type === 'sequence') {
    const inner = p.sequences.find((x) => x.id === (c.source as { sequenceId: string }).sequenceId);
    if (inner) layer.nested = { sequence: inner, layers: nestedLayers(p, c, inner, layer.srcFrame, depth + 1) };
  }
  return layer;
}

/** 중첩 시퀀스 안 레이어. B8 멀티캠 클립이면 고른 앵글 트랙만(숨김 여부와 상관없이) */
export function nestedLayers(p: Project, c: Clip, inner: Sequence, frame: Frames, depth: number): Layer[] {
  if (inner.multicam && c.source.type === 'sequence') {
    const tr = inner.multicam.angles[c.source.angle ?? 0]?.video;
    return tr ? videoLayersAt(p, inner, frame, depth, tr) : [];
  }
  return videoLayersAt(p, inner, frame, depth);
}

/** 시퀀스 프레임 t에 보이는 비디오 레이어(아래 트랙부터). 숨긴 트랙은 뺀다. onlyTrack = 그 트랙만(B8 앵글) */
export function videoLayersAt(p: Project, seq: Sequence, t: Frames, depth = 0, onlyTrack?: string): Layer[] {
  if (depth > 8) return [];
  const ctx = makeCtx(p, seq);
  const out: Layer[] = [];
  for (const track of tracksOf(seq, 'video')) {
    if (onlyTrack ? track.id !== onlyTrack : track.hidden) continue;
    const w = seq.clips.some((c) => c.trackId === track.id && (c.transIn || c.transOut))
      ? transitionWindows(seq, track.id).find((x) => x.from <= t && x.to > t)
      : undefined;
    if (w) {
      const from = w.a ? makeLayer(p, w.a, track, t, ctx, depth) : undefined;
      const to = w.b ? makeLayer(p, w.b, track, t, ctx, depth) : undefined;
      const main = (t >= (w.b?.start ?? Infinity) ? to : from) ?? to ?? from!;
      out.push({ ...main, trans: { spec: w.spec, p: (t - w.from + 0.5) / (w.to - w.from), from, to } });
      continue;
    }
    const clip = seq.clips.find((c) => c.trackId === track.id && c.start <= t && clipEnd(c) > t);
    if (!clip) continue;
    out.push(makeLayer(p, clip, track, t, ctx, depth));
  }
  return out;
}

export interface AudioSegment {
  assetId: string;
  /** 시퀀스(맨 바깥) 기준 시작 시각·길이(초) */
  at: number;
  dur: number;
  /** 원본에서 읽기 시작할 위치(초), 정방향 기준 구간 시작 */
  srcStart: number;
  srcDur: number;
  speed: number;
  reverse: boolean;
  /** M5 믹서용: 이 소리를 낸 클립, 맨 바깥 트랙, 클립 시작 시각(초, 키프레임 기준), 클립이 놓인 시퀀스 fps, 중첩에서 더해진 볼륨(dB) */
  clip?: Clip;
  trackId?: string;
  clipAt?: number;
  fps?: number;
  extraDb?: number;
  /** 클립이 놓인 시퀀스와 그 트랙(크로스페이드 이웃 찾기) */
  seq?: Sequence;
}

/** 솔로가 하나라도 켜져 있으면 솔로 트랙만, 아니면 음소거 아닌 트랙(F5) */
function audibleIds(seq: Sequence): Set<string> {
  const au = tracksOf(seq, 'audio');
  const solo = au.some((t) => t.solo);
  return new Set(au.filter((t) => !t.hidden && (!solo || t.solo)).map((t) => t.id));
}

/**
 * 오디오 재생 일정(중첩 시퀀스는 펼친다). 리매핑 클립은 첫 구간 속도로 근사한다.
 * 맨 바깥 시퀀스는 음소거·솔로와 상관없이 모든 트랙을 내고(믹서가 트랙 이득으로 끈다, 재생 중 바로 반영),
 * 중첩 시퀀스 안은 들리는 트랙만 내고 그 트랙 볼륨을 extraDb로 더한다.
 */
export function audioSegments(p: Project, seq: Sequence, offsetSec = 0, depth = 0, window?: { from: number; to: number }): AudioSegment[] {
  if (depth > 8) return [];
  const ctx = makeCtx(p, seq);
  const audible = audibleIds(seq);
  const out: AudioSegment[] = [];
  for (const track of tracksOf(seq, 'audio')) {
    if (depth > 0 && !audible.has(track.id)) continue;
    for (const c of seq.clips.filter((x) => x.trackId === track.id)) {
      const rate = ctx.rate(c);
      const at = offsetSec + c.start / seq.fps;
      const dur = c.duration / seq.fps;
      if (c.source.type === 'asset') {
        out.push({
          assetId: c.source.assetId, at, dur, srcStart: c.srcIn / rate, srcDur: srcSpan(c, ctx) / rate, speed: c.remap?.[0]?.speed ?? c.speed, reverse: c.reverse,
          clip: c, trackId: track.id, clipAt: at, fps: seq.fps, extraDb: depth > 0 ? (track.volume ?? 0) : 0, seq,
        });
      } else if (c.source.type === 'sequence') {
        const inner = p.sequences.find((x) => x.id === (c.source as { sequenceId: string }).sequenceId);
        if (!inner || c.speed !== 1 || c.reverse) continue;
        const shift = at - c.srcIn / inner.fps;
        const outerDb = (c.gain ?? 0) + (depth > 0 ? (track.volume ?? 0) : 0);
        for (const sgm of audioSegments(p, inner, shift, depth + 1)) {
          // 클립 구간 밖은 잘라 낸다
          const s0 = Math.max(sgm.at, at);
          const s1 = Math.min(sgm.at + sgm.dur, at + dur);
          if (s1 <= s0) continue;
          const cut = (s0 - sgm.at) * sgm.speed;
          out.push({
            ...sgm, at: s0, dur: s1 - s0, srcStart: sgm.reverse ? sgm.srcStart + sgm.srcDur - cut - (s1 - s0) * sgm.speed : sgm.srcStart + cut, srcDur: (s1 - s0) * sgm.speed,
            trackId: track.id, extraDb: (sgm.extraDb ?? 0) + outerDb,
          });
        }
      }
    }
  }
  return window ? out.filter((x) => x.at + x.dur > window.from && x.at < window.to) : out;
}
