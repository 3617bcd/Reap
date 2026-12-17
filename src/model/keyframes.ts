/**
 * E3 키프레임 계산(순수 함수). 시간은 클립 안 프레임(정수), 값은 속성 단위.
 * 보간: 선형 · 멈춤(다음 키까지 값 유지) · 베지어(값 그래프의 3차 곡선, 손잡이 = 상대 좌표).
 */
import type { Keyframe } from './types';

/** 값 그래프 곡선: P0 = (t0, v0), P1 = P0 + outH, P2 = P3 + inH, P3 = (t1, v1). 손잡이 시간은 구간 안으로 묶는다. */
export function bezierPoints(a: Keyframe, b: Keyframe) {
  const span = b.t - a.t;
  const o = a.outH ?? { dt: span / 3, dv: 0 };
  const i = b.inH ?? { dt: -span / 3, dv: 0 };
  return {
    p0: { t: a.t, v: a.v },
    p1: { t: a.t + clamp(o.dt, 0, span), v: a.v + o.dv },
    p2: { t: b.t + clamp(i.dt, -span, 0), v: b.v + i.dv },
    p3: { t: b.t, v: b.v },
  };
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const cubic = (a: number, b: number, c: number, d: number, u: number) => {
  const m = 1 - u;
  return m * m * m * a + 3 * m * m * u * b + 3 * m * u * u * c + u * u * u * d;
};

/** 곡선의 시간 좌표가 t가 되는 매개변수 u(시간 좌표는 단조 증가라 이분법으로 찾는다) */
function solveU(t0: number, t1: number, t2: number, t3: number, t: number): number {
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (cubic(t0, t1, t2, t3, mid) < t) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** 두 키 사이 시각 t의 값 */
export function segmentValue(a: Keyframe, b: Keyframe, t: number): number {
  if (t <= a.t) return a.v;
  if (t >= b.t) return b.v;
  if (a.interp === 'hold') return a.v;
  if (a.interp === 'linear') return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
  const { p0, p1, p2, p3 } = bezierPoints(a, b);
  const u = solveU(p0.t, p1.t, p2.t, p3.t, t);
  return cubic(p0.v, p1.v, p2.v, p3.v, u);
}

/** 키 목록에서 시각 t(클립 안 프레임, 소수 가능)의 값. 키가 없으면 fallback */
export function valueAt(keys: Keyframe[] | undefined, t: number, fallback: number): number {
  if (!keys?.length) return fallback;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1].t <= t) i++;
  return segmentValue(keys[i], keys[i + 1], t);
}

/** 속도 그래프: 값의 변화율(단위/프레임). 양쪽 반 프레임 차분 */
export function speedAt(keys: Keyframe[] | undefined, t: number): number {
  if (!keys || keys.length < 2) return 0;
  return valueAt(keys, t + 0.5, 0) - valueAt(keys, t - 0.5, 0);
}

const sorted = (ks: Keyframe[]) => [...ks].sort((a, b) => a.t - b.t);

/** 키를 놓는다(같은 시각이면 값만 바꾼다). 새 키의 보간은 앞 키를 따른다 */
export function setKey(keys: Keyframe[] | undefined, t: number, v: number): Keyframe[] {
  const ks = keys ?? [];
  const hit = ks.find((k) => k.t === t);
  if (hit) return ks.map((k) => (k === hit ? { ...k, v } : k));
  const prev = sorted(ks).filter((k) => k.t < t).pop();
  return sorted([...ks, { t, v, interp: prev?.interp ?? 'linear' }]);
}

export function removeKeys(keys: Keyframe[] | undefined, times: number[]): Keyframe[] {
  return (keys ?? []).filter((k) => !times.includes(k.t));
}

/**
 * 키 끌기: 고른 키들을 시각 dt(정수로 반올림)·값 dv만큼. 다른 키와 겹치거나 0보다 앞으로 가면 null.
 * snap = 붙을 시각들(재생 헤드 등). 첫 고른 키가 snap 2프레임 안이면 그쪽으로 맞춘다.
 */
export function dragKeys(keys: Keyframe[], times: number[], dt: number, dv = 0, snap: number[] = [], clampV: (v: number) => number = (v) => v): Keyframe[] | null {
  const moving = keys.filter((k) => times.includes(k.t));
  if (!moving.length) return null;
  let d = Math.round(dt);
  const first = Math.min(...moving.map((k) => k.t));
  const near = snap.map((s) => s - first).filter((x) => Math.abs(x - dt) <= 2).sort((a, b) => Math.abs(a - dt) - Math.abs(b - dt))[0];
  if (near !== undefined) d = near;
  const stay = keys.filter((k) => !times.includes(k.t));
  const moved = moving.map((k) => ({ ...k, t: k.t + d, v: clampV(k.v + dv) }));
  if (moved.some((k) => k.t < 0 || stay.some((s) => s.t === k.t))) return null;
  return sorted([...stay, ...moved]);
}

export const moveKeys = (keys: Keyframe[], times: number[], dt: number, snap: number[] = []) => dragKeys(keys, times, dt, 0, snap);

/** 보간 바꾸기. 베지어로 바꿀 때 손잡이가 없으면 부드럽게 서고 서는(ease) 손잡이를 만든다 */
export function setInterp(keys: Keyframe[], times: number[], interp: Keyframe['interp']): Keyframe[] {
  const ks = sorted(keys);
  return ks.map((k, i) => {
    if (!times.includes(k.t)) return k;
    if (interp !== 'bezier') return { ...k, interp, inH: undefined, outH: undefined };
    const prev = ks[i - 1];
    const next = ks[i + 1];
    return {
      ...k, interp,
      outH: k.outH ?? (next ? { dt: (next.t - k.t) / 3, dv: 0 } : undefined),
      inH: k.inH ?? (prev ? { dt: -(k.t - prev.t) / 3, dv: 0 } : undefined),
    };
  });
}

/** 베지어 손잡이 하나 바꾸기 */
export function setHandle(keys: Keyframe[], t: number, side: 'in' | 'out', h: { dt: number; dv: number }): Keyframe[] {
  return keys.map((k) => {
    if (k.t !== t) return k;
    const fixed = side === 'out' ? { dt: Math.max(0, h.dt), dv: h.dv } : { dt: Math.min(0, h.dt), dv: h.dv };
    return side === 'out' ? { ...k, interp: 'bezier' as const, outH: fixed } : { ...k, inH: fixed };
  });
}

/** 복사: 첫 키 기준 상대 시각으로 */
export function copyKeys(keys: Keyframe[], times: number[]): Keyframe[] {
  const ks = sorted(keys).filter((k) => times.includes(k.t));
  if (!ks.length) return [];
  const t0 = ks[0].t;
  return ks.map((k) => ({ ...k, t: k.t - t0 }));
}

/** 붙여넣기: at부터(같은 시각 키는 덮어쓴다) */
export function pasteKeys(keys: Keyframe[] | undefined, clip: Keyframe[], at: number): Keyframe[] {
  const put = clip.map((k) => ({ ...k, t: k.t + at }));
  return sorted([...(keys ?? []).filter((k) => !put.some((p) => p.t === k.t)), ...put]);
}

/** 클립 왼쪽 가장자리가 k 프레임 옮겨질 때(내용은 그대로) 키 시각을 맞춘다 */
export function shiftAllKeys(all: Record<string, Keyframe[]> | undefined, k: number): Record<string, Keyframe[]> | undefined {
  if (!all || !k) return all;
  const out: Record<string, Keyframe[]> = {};
  for (const [path, ks] of Object.entries(all)) out[path] = ks.map((x) => ({ ...x, t: x.t - k }));
  return out;
}

/** 이전·다음 키 시각(키 이동 버튼) */
export function neighborKey(keys: Keyframe[] | undefined, t: number, dir: -1 | 1): number | null {
  const ts = (keys ?? []).map((k) => k.t).sort((a, b) => a - b);
  const c = dir < 0 ? ts.filter((x) => x < t).pop() : ts.find((x) => x > t);
  return c ?? null;
}
