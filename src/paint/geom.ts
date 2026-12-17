/**
 * 그리기 도구의 순수 계산: 씨앗 난수, 붓 경로 다듬기·고르게 나누기, 영역 안 점 뽑기.
 * 화면 없이 돌아서 단위 시험으로 확인한다.
 */

/** 씨앗 하나로 늘 같은 순서를 내는 난수(0~1) */
export function rng(seed: number): () => number {
  let a = (seed >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const between = (r: () => number, range: [number, number] | number | undefined, d: number) =>
  Array.isArray(range) ? lerp(range[0], range[1], r()) : typeof range === 'number' ? range : d;

/** 붓 점 하나: x, y, 누름(0~1, 없으면 1) */
export interface BrushPt { x: number; y: number; p: number }

export function toPts(points: number[][]): BrushPt[] {
  return points.filter((q) => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1])).map((q) => ({ x: q[0], y: q[1], p: Number.isFinite(q[2]) ? clamp(q[2], 0, 1) : 1 }));
}

/** Catmull-Rom으로 꺾인 점들을 부드러운 곡선 점들로(점 사이 seg개) */
export function smoothPts(pts: BrushPt[], seg = 8): BrushPt[] {
  if (pts.length < 3) return pts.slice();
  const out: BrushPt[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let k = 0; k < seg; k++) {
      const t = k / seg, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y), p: lerp(p1.p, p2.p, t) });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** 경로를 step 간격으로 고르게 다시 나눈다. 각 점에 진행률 t(0~1)와 진행 방향(라디안)을 붙인다 */
export function resample(pts: BrushPt[], step: number): (BrushPt & { t: number; dir: number })[] {
  if (!pts.length) return [];
  if (pts.length === 1) return [{ ...pts[0], t: 0, dir: 0 }];
  const segLen: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); segLen.push(d); total += d; }
  if (total === 0) return [{ ...pts[0], t: 0, dir: 0 }];
  const n = Math.max(1, Math.ceil(total / Math.max(0.25, step)));
  const out: (BrushPt & { t: number; dir: number })[] = [];
  let i = 0, acc = 0;
  for (let k = 0; k <= n; k++) {
    const want = (total * k) / n;
    while (i < segLen.length - 1 && acc + segLen[i] < want) { acc += segLen[i]; i++; }
    const a = pts[i], b = pts[i + 1];
    const u = segLen[i] ? clamp((want - acc) / segLen[i], 0, 1) : 0;
    out.push({ x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), p: lerp(a.p, b.p, u), t: want / total, dir: Math.atan2(b.y - a.y, b.x - a.x) });
  }
  return out;
}

/** 끝을 가늘게: 처음·끝 taper 비율 구간에서 0 → 1 */
export const taperAt = (t: number, taper: number) => (taper <= 0 ? 1 : clamp(Math.min(t, 1 - t) / taper, 0.08, 1));

/** 흩뿌리기 영역 */
export type Area =
  | { rect: [number, number, number, number] }
  | { ellipse: [number, number, number, number] }
  | { path: string }
  | { line: number[][]; width: number };

/** 영역 안 점 하나(path는 inside 판정 함수가 있어야 한다). 실패하면 null */
export function pickInArea(area: Area, r: () => number, inside?: (x: number, y: number) => boolean, bounds?: [number, number, number, number]): { x: number; y: number } | null {
  if ('rect' in area) { const [x, y, w, h] = area.rect; return { x: x + r() * w, y: y + r() * h }; }
  if ('ellipse' in area) {
    const [cx, cy, rx, ry] = area.ellipse;
    const a = r() * Math.PI * 2, d = Math.sqrt(r());
    return { x: cx + Math.cos(a) * rx * d, y: cy + Math.sin(a) * ry * d };
  }
  if ('line' in area) {
    const pts = toPts(area.line);
    if (pts.length < 2) return pts[0] ? { x: pts[0].x, y: pts[0].y } : null;
    const s = resample(pts, 4);
    const q = s[Math.floor(r() * s.length) % s.length];
    const off = (r() - 0.5) * area.width;
    return { x: q.x - Math.sin(q.dir) * off, y: q.y + Math.cos(q.dir) * off };
  }
  if (!inside || !bounds) return null;
  const [bx, by, bw, bh] = bounds;
  for (let k = 0; k < 40; k++) { const x = bx + r() * bw, y = by + r() * bh; if (inside(x, y)) return { x, y }; }
  return null;
}

/** SVG path d의 숫자들로 대략 경계 상자(곡선 제어점까지 넣어 넉넉히) */
export function pathBounds(d: string): [number, number, number, number] {
  const nums = (d.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number);
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) { xs.push(nums[i]); ys.push(nums[i + 1]); }
  if (!xs.length) return [0, 0, 0, 0];
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  return [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0];
}
