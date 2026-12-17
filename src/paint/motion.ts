/**
 * 애니메이션 계산(화면 없이): 키프레임 보간·감속 곡선·흔들림 잡음·레이어 변환(부모 연결)·카메라·시차.
 * 변환은 2D 행렬 [a, b, c, d, e, f] (캔버스 setTransform 순서).
 */
import { clamp, lerp, rng } from './geom';

export type Ease = 'linear' | 'in' | 'out' | 'inout' | 'hold' | 'overshoot' | 'bounce';
export const EASES: Ease[] = ['linear', 'in', 'out', 'inout', 'hold', 'overshoot', 'bounce'];

/** 키: f = 프레임. 값이 없는 속성은 그 키에서 건드리지 않음. ease = 이 키에서 다음 키로 가는 곡선 */
export interface Key { f: number; x?: number; y?: number; scale?: number; sx?: number; sy?: number; rotation?: number; opacity?: number; ease?: Ease }
export interface CamKey { f: number; x?: number; y?: number; zoom?: number; rotation?: number; ease?: Ease }
export interface Wiggle { pos?: number; rot?: number; scale?: number; freq?: number; seed?: number }
export interface Motion {
  /** 회전·크기의 중심(문서 좌표). 기본 = 0,0 */
  anchor?: [number, number];
  keys?: Key[];
  /** 부모 레이어 id: 부모가 움직이면 같이 움직임(팔 → 몸) */
  parent?: string;
  /** 카메라 따라 움직이는 정도: 1 = 같이(기본), 0 = 화면에 고정, 0.3 = 먼 배경(느리게), 1.5 = 가까운 앞 */
  depth?: number;
  wiggle?: Wiggle;
  /** 따라 움직이기(오버랩): 부모가 돌면 이만큼(0~1) 늦게 따라 돈다. lag = 몇 프레임 늦게(기본 3) */
  follow?: number;
  lag?: number;
}

export function ease(e: Ease | undefined, t: number): number {
  t = clamp(t, 0, 1);
  switch (e ?? 'inout') {
    case 'linear': return t;
    case 'in': return t * t * t;
    case 'out': return 1 - (1 - t) ** 3;
    case 'inout': return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
    case 'hold': return t < 1 ? 0 : 1;
    case 'overshoot': { const c = 1.70158, c3 = c + 1; return 1 + c3 * (t - 1) ** 3 + c * (t - 1) ** 2; }
    case 'bounce': {
      const n = 7.5625, d = 2.75;
      if (t < 1 / d) return n * t * t;
      if (t < 2 / d) { const u = t - 1.5 / d; return n * u * u + 0.75; }
      if (t < 2.5 / d) { const u = t - 2.25 / d; return n * u * u + 0.9375; }
      const u = t - 2.625 / d; return n * u * u + 0.984375;
    }
  }
}

/** 속성 하나를 프레임 f에서: 그 속성을 가진 키들 사이를 보간. 키가 없으면 기본값 */
export function sample<K extends { f: number; ease?: Ease }>(keys: K[] | undefined, prop: keyof K, f: number, d: number): number {
  const ks = (keys ?? []).filter((k) => Number.isFinite(k[prop] as unknown as number)).sort((a, b) => a.f - b.f);
  if (!ks.length) return d;
  if (f <= ks[0].f) return ks[0][prop] as unknown as number;
  const last = ks[ks.length - 1];
  if (f >= last.f) return last[prop] as unknown as number;
  for (let i = 0; i < ks.length - 1; i++) {
    const a = ks[i], b = ks[i + 1];
    if (f >= a.f && f <= b.f) {
      const t = b.f === a.f ? 1 : (f - a.f) / (b.f - a.f);
      return lerp(a[prop] as unknown as number, b[prop] as unknown as number, ease(a.ease, t));
    }
  }
  return d;
}

/** 부드러운 1차원 잡음(-1~1): 정수 칸마다 난수, 사이는 코사인 보간 */
export function noise1(seed: number, x: number): number {
  const i = Math.floor(x), t = x - i;
  const v = (n: number) => rng(seed * 1013 + n * 7919 + 1)() * 2 - 1;
  const u = (1 - Math.cos(t * Math.PI)) / 2;
  return lerp(v(i), v(i + 1), u);
}

export type Mat = [number, number, number, number, number, number];
export const I: Mat = [1, 0, 0, 1, 0, 0];
export function mul(m: Mat, n: Mat): Mat {
  return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
}
export const tr = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];
export const sc = (x: number, y: number): Mat => [x, 0, 0, y, 0, 0];
export const rot = (deg: number): Mat => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [c, s, -s, c, 0, 0]; };
export const apply = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

export interface LocalState { x: number; y: number; sx: number; sy: number; rotation: number; opacity: number }

/** 레이어 자기 변환(부모 빼고): 위치(x,y) = 중심점이 갈 곳. 키가 없으면 제자리 */
export function localState(mo: Motion | undefined, f: number, fps: number): LocalState {
  const [ax, ay] = mo?.anchor ?? [0, 0];
  const k = mo?.keys;
  const scale = sample(k, 'scale', f, 1);
  const st: LocalState = {
    x: sample(k, 'x', f, ax), y: sample(k, 'y', f, ay),
    sx: sample(k, 'sx', f, 1) * scale, sy: sample(k, 'sy', f, 1) * scale,
    rotation: sample(k, 'rotation', f, 0), opacity: clamp(sample(k, 'opacity', f, 1), 0, 1),
  };
  const w = mo?.wiggle;
  if (w) {
    const t = (f / fps) * (w.freq ?? 1.5), sd = w.seed ?? 1;
    st.x += noise1(sd, t) * (w.pos ?? 0);
    st.y += noise1(sd + 17, t) * (w.pos ?? 0);
    st.rotation += noise1(sd + 31, t) * (w.rot ?? 0);
    const ds = 1 + noise1(sd + 47, t) * (w.scale ?? 0);
    st.sx *= ds; st.sy *= ds;
  }
  return st;
}

export function localMat(mo: Motion | undefined, s: LocalState): Mat {
  const [ax, ay] = mo?.anchor ?? [0, 0];
  return mul(mul(mul(tr(s.x, s.y), rot(s.rotation)), sc(s.sx, s.sy)), tr(-ax, -ay));
}

/** 카메라 → 화면 행렬. 카메라 x,y = 화면 가운데에 올 문서 좌표(기본 화면 가운데), depth = 시차 */
export function viewMat(cam: CamKey[] | undefined, f: number, fw: number, fh: number, depth = 1): Mat {
  const cx = sample(cam, 'x', f, fw / 2), cy = sample(cam, 'y', f, fh / 2);
  const zoom = sample(cam, 'zoom', f, 1), r = sample(cam, 'rotation', f, 0);
  const p = depth;
  const z = 1 + (zoom - 1) * p;
  const px = fw / 2 + (cx - fw / 2) * p, py = fh / 2 + (cy - fh / 2) * p;
  return mul(mul(mul(tr(fw / 2, fh / 2), sc(z, z)), rot(-r * p)), tr(-px, -py));
}

/** 초 또는 프레임 → 프레임 */
export const toFrame = (o: { t?: unknown; f?: unknown; frame?: unknown }, fps: number): number | null => {
  const f = Number(o.f ?? o.frame);
  if (Number.isFinite(f)) return Math.round(f);
  const t = Number(o.t);
  return Number.isFinite(t) ? Math.round(t * fps) : null;
};
