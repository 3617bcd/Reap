/**
 * 셀 애니메이션 원화용 붓: SVG 경로(d) 채우기, 모양 안에만 그림자·빛 칠하기(단단한 2단 명암),
 * 굵기가 변하는 잉크 선(점마다 굵기, 양끝 가늘게), 그러데이션 살짝(공기·반사광).
 */
type Ctx = CanvasRenderingContext2D;
export type Pt = [number, number] | [number, number, number];

export const path = (d: string) => new Path2D(d);

export function fill(ctx: Ctx, d: string | Path2D, color: string | CanvasGradient, alpha = 1) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = color;
  ctx.fill(typeof d === 'string' ? path(d) : d);
  ctx.restore();
}

/** 모양 안에서만 그리기 */
export function within(ctx: Ctx, d: string | Path2D, fn: () => void) {
  ctx.save();
  ctx.clip(typeof d === 'string' ? path(d) : d);
  fn();
  ctx.restore();
}

/** 가는 바깥선(고른 굵기) */
export function outline(ctx: Ctx, d: string | Path2D, w: number, color: string) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = w;
  ctx.strokeStyle = color;
  ctx.stroke(typeof d === 'string' ? path(d) : d);
  ctx.restore();
}

function catmull(pts: Pt[], seg = 6): [number, number, number][] {
  const P = pts.map((p) => [p[0], p[1], p[2] ?? 1] as [number, number, number]);
  if (P.length < 3) return P;
  const out: [number, number, number][] = [];
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
    for (let k = 0; k < seg; k++) {
      const t = k / seg, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1]), p1[2] + (p2[2] - p1[2]) * t]);
    }
  }
  out.push(P[P.length - 1]);
  return out;
}

/**
 * 잉크 선: 점 [x, y, 굵기배율] 을 지나는 부드러운 선. w = 기준 굵기. 양끝은 taper 비율만큼 가늘어짐.
 */
export function ink(ctx: Ctx, pts: Pt[], w: number, color: string, taper = 0.35) {
  const P = catmull(pts);
  if (P.length < 2) return;
  const L: number[] = [0];
  for (let i = 1; i < P.length; i++) L.push(L[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const total = L[L.length - 1] || 1;
  const left: [number, number][] = [], right: [number, number][] = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
    let nx = -(b[1] - a[1]), ny = b[0] - a[0];
    const nl = Math.hypot(nx, ny) || 1;
    nx /= nl; ny /= nl;
    const t = L[i] / total;
    const tp = taper > 0 ? Math.min(1, Math.min(t, 1 - t) / taper) : 1;
    const ww = (w * P[i][2] * (0.15 + 0.85 * Math.sin((tp * Math.PI) / 2))) / 2;
    left.push([P[i][0] + nx * ww, P[i][1] + ny * ww]);
    right.push([P[i][0] - nx * ww, P[i][1] - ny * ww]);
  }
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(left[0][0], left[0][1]);
  for (const p of left) ctx.lineTo(p[0], p[1]);
  for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** 부드러운 덩어리(점들을 지나는 닫힌 곡선) */
export function blob(pts: [number, number][]): Path2D {
  const p = new Path2D();
  const n = pts.length;
  const at = (i: number) => pts[((i % n) + n) % n];
  p.moveTo((at(0)[0] + at(1)[0]) / 2, (at(0)[1] + at(1)[1]) / 2);
  for (let i = 1; i <= n; i++) {
    const c = at(i), nx = at(i + 1);
    p.quadraticCurveTo(c[0], c[1], (c[0] + nx[0]) / 2, (c[1] + nx[1]) / 2);
  }
  p.closePath();
  return p;
}

export function lin(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, stops: [number, string][]) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}
export function rad(ctx: Ctx, cx: number, cy: number, r: number, stops: [number, string][]) {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}

/** 머리카락·수염 결: 기준선 둘레로 가는 잉크 결 여러 개 */
export function strands(ctx: Ctx, lines: Pt[][], w: number, color: string, alpha = 1) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  for (const l of lines) ink(ctx, l, w, color, 0.45);
  ctx.restore();
}
