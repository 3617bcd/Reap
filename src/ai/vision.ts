/**
 * M8 후반부 화면 계산(모델 없는 부분, 창·워커·단위 시험 공용).
 * - 특징점(최소 고유값 모서리)과 피라미드 Lucas-Kanade 점 추적, 닮음 변환(이동·회전·크기) 맞추기(RANSAC)
 * - E8: 분할 결과(0/1 그림) → 클릭한 덩어리의 바깥 윤곽 → 줄인 다각형(펜 마스크 점)
 * - E7·E11: 다각형 고르게 다시 찍기(모양 키 보간용), 다각형 칠하기·겹침 비율
 * - E10: 프레임 사이 움직임 → 카메라 경로 → 평활 → 보정 변환·확대 비율
 * 좌표는 따로 적지 않으면 분석 그림의 화소(왼쪽 위 0, 오른쪽·아래로 커짐)다.
 */

export interface Gray { w: number; h: number; d: Float32Array }
export interface Pt { x: number; y: number }
/** 2×3 변환 [a, b, c, d, e, f]: x' = a x + b y + c, y' = d x + e y + f */
export type Affine = [number, number, number, number, number, number];

export const IDENTITY: Affine = [1, 0, 0, 0, 1, 0];

/** RGBA → 밝기(0~255 실수) */
export function grayFromRgba(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Gray {
  const d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = rgba[i * 4] * 0.299 + rgba[i * 4 + 1] * 0.587 + rgba[i * 4 + 2] * 0.114;
  return { w, h, d };
}

/** 가로세로 절반(2×2 평균) */
export function halve(g: Gray): Gray {
  const w = Math.max(1, g.w >> 1), h = Math.max(1, g.h >> 1);
  const d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.min(g.h - 1, y * 2), y1 = Math.min(g.h - 1, y * 2 + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.min(g.w - 1, x * 2), x1 = Math.min(g.w - 1, x * 2 + 1);
      d[y * w + x] = (g.d[y0 * g.w + x0] + g.d[y0 * g.w + x1] + g.d[y1 * g.w + x0] + g.d[y1 * g.w + x1]) / 4;
    }
  }
  return { w, h, d };
}

/** 3×3 고르게 흐리기(잡음 줄이기) */
export function blur3(g: Gray): Gray {
  const { w, h } = g;
  const t = new Float32Array(w * h), d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = g.d[y * w + Math.max(0, x - 1)], b = g.d[y * w + x], c = g.d[y * w + Math.min(w - 1, x + 1)];
    t[y * w + x] = (a + 2 * b + c) / 4;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = t[Math.max(0, y - 1) * w + x], b = t[y * w + x], c = t[Math.min(h - 1, y + 1) * w + x];
    d[y * w + x] = (a + 2 * b + c) / 4;
  }
  return { w, h, d };
}

export interface Level { g: Gray; ix: Float32Array; iy: Float32Array }
export type Pyramid = Level[];

function grads(g: Gray): { ix: Float32Array; iy: Float32Array } {
  const { w, h, d } = g;
  const ix = new Float32Array(w * h), iy = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const xl = Math.max(0, x - 1), xr = Math.min(w - 1, x + 1), yu = Math.max(0, y - 1), yd = Math.min(h - 1, y + 1);
    ix[y * w + x] = (d[y * w + xr] - d[y * w + xl]) / 2;
    iy[y * w + x] = (d[yd * w + x] - d[yu * w + x]) / 2;
  }
  return { ix, iy };
}

/** 추적용 피라미드(맨 아래 = 원래 크기를 살짝 흐린 것) */
export function pyramid(g: Gray, levels = 3): Pyramid {
  const out: Pyramid = [];
  let cur = blur3(g);
  for (let l = 0; l < levels; l++) {
    out.push({ g: cur, ...grads(cur) });
    if (cur.w < 40 || cur.h < 40) break;
    cur = halve(cur);
  }
  return out;
}

function sample(a: Float32Array, w: number, h: number, x: number, y: number): number {
  if (x < 0) x = 0; else if (x > w - 1.001) x = w - 1.001;
  if (y < 0) y = 0; else if (y > h - 1.001) y = h - 1.001;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
  return (a[i] * (1 - fx) + a[i + 1] * fx) * (1 - fy) + (a[i + w] * (1 - fx) + a[i + w + 1] * fx) * fy;
}

/**
 * 모서리 점 찾기(Shi-Tomasi). region이 있으면 그 칸(1)만. 최소 고유값이 가장 큰 값의 quality배 이상,
 * 서로 minDist 이상 떨어진 점을 강한 순서로 최대 maxN개.
 */
export function goodFeatures(g: Gray, maxN: number, opts: { quality?: number; minDist?: number; region?: Uint8Array; border?: number } = {}): Pt[] {
  const { w, h } = g;
  const quality = opts.quality ?? 0.02, minDist = opts.minDist ?? 6, border = opts.border ?? 8;
  const { ix, iy } = grads(blur3(g));
  // 구조 텐서를 5×5로 모은다(누적 합)
  const W = w + 1;
  const sxx = new Float64Array(W * (h + 1)), syy = new Float64Array(W * (h + 1)), sxy = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let a = 0, b = 0, c = 0;
    for (let x = 0; x < w; x++) {
      const gx = ix[y * w + x], gy = iy[y * w + x];
      a += gx * gx; b += gy * gy; c += gx * gy;
      const k = (y + 1) * W + x + 1;
      sxx[k] = sxx[k - W] + a; syy[k] = syy[k - W] + b; sxy[k] = sxy[k - W] + c;
    }
  }
  const box = (s: Float64Array, x0: number, y0: number, x1: number, y1: number) => s[y1 * W + x1] - s[y0 * W + x1] - s[y1 * W + x0] + s[y0 * W + x0];
  const lam = new Float32Array(w * h);
  let mx = 0;
  for (let y = border; y < h - border; y++) for (let x = border; x < w - border; x++) {
    if (opts.region && !opts.region[y * w + x]) continue;
    const a = box(sxx, x - 2, y - 2, x + 3, y + 3), b = box(syy, x - 2, y - 2, x + 3, y + 3), c = box(sxy, x - 2, y - 2, x + 3, y + 3);
    const v = (a + b) / 2 - Math.sqrt(((a - b) / 2) ** 2 + c * c);
    lam[y * w + x] = v;
    if (v > mx) mx = v;
  }
  if (mx <= 0) return [];
  const thr = mx * quality;
  const cand: { x: number; y: number; v: number }[] = [];
  for (let y = border; y < h - border; y++) for (let x = border; x < w - border; x++) {
    const v = lam[y * w + x];
    if (v < thr) continue;
    let isMax = true;
    for (let dy = -1; dy <= 1 && isMax; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && lam[(y + dy) * w + x + dx] > v) { isMax = false; break; }
    if (isMax) cand.push({ x, y, v });
  }
  cand.sort((p, q) => q.v - p.v);
  const cell = Math.max(1, minDist);
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  const grid: Pt[][] = Array.from({ length: gw * gh }, () => []);
  const out: Pt[] = [];
  for (const c of cand) {
    const gx = Math.floor(c.x / cell), gy = Math.floor(c.y / cell);
    let ok = true;
    for (let yy = Math.max(0, gy - 1); yy <= Math.min(gh - 1, gy + 1) && ok; yy++) for (let xx = Math.max(0, gx - 1); xx <= Math.min(gw - 1, gx + 1); xx++) {
      for (const p of grid[yy * gw + xx]) if ((p.x - c.x) ** 2 + (p.y - c.y) ** 2 < minDist * minDist) { ok = false; break; }
      if (!ok) break;
    }
    if (!ok) continue;
    const p = { x: c.x, y: c.y };
    grid[gy * gw + gx].push(p);
    out.push(p);
    if (out.length >= maxN) break;
  }
  return out;
}

/** 피라미드 Lucas-Kanade: A의 점 p가 B에서 어디로 갔는지. 못 찾으면 null */
export function lkPoint(A: Pyramid, B: Pyramid, p: Pt, radius = 7, iters = 20): Pt | null {
  let gx = 0, gy = 0;
  for (let L = A.length - 1; L >= 0; L--) {
    const a = A[L], b = B[L];
    const { w, h } = a.g;
    const s = 1 / (1 << L);
    const px = p.x * s, py = p.y * s;
    let G11 = 0, G12 = 0, G22 = 0;
    const n = (2 * radius + 1) ** 2;
    const IX = new Float32Array(n), IY = new Float32Array(n), IV = new Float32Array(n);
    let k = 0;
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++, k++) {
      const x = px + dx, y = py + dy;
      const ixv = sample(a.ix, w, h, x, y), iyv = sample(a.iy, w, h, x, y);
      IX[k] = ixv; IY[k] = iyv; IV[k] = sample(a.g.d, w, h, x, y);
      G11 += ixv * ixv; G12 += ixv * iyv; G22 += iyv * iyv;
    }
    const det = G11 * G22 - G12 * G12;
    const minEig = (G11 + G22) / 2 - Math.sqrt(((G11 - G22) / 2) ** 2 + G12 * G12);
    if (det < 1e-6 || minEig / n < 1e-3) return null;
    let vx = 0, vy = 0;
    for (let it = 0; it < iters; it++) {
      let b1 = 0, b2 = 0;
      k = 0;
      for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++, k++) {
        const diff = IV[k] - sample(b.g.d, w, h, px + dx + gx + vx, py + dy + gy + vy);
        b1 += diff * IX[k]; b2 += diff * IY[k];
      }
      const ex = (G22 * b1 - G12 * b2) / det, ey = (G11 * b2 - G12 * b1) / det;
      vx += ex; vy += ey;
      if (ex * ex + ey * ey < 1e-4) break;
    }
    if (L > 0) { gx = 2 * (gx + vx); gy = 2 * (gy + vy); } else { gx += vx; gy += vy; }
  }
  const q = { x: p.x + gx, y: p.y + gy };
  const { w, h } = A[0].g;
  if (!(q.x >= 0 && q.y >= 0 && q.x < w && q.y < h)) return null;
  return q;
}

/** 점들을 앞으로 추적하고 거꾸로 되돌려 1화소 넘게 어긋나는 점은 버린다 */
export function trackPoints(A: Pyramid, B: Pyramid, pts: Pt[], fbMax = 1): { from: Pt[]; to: Pt[] } {
  const from: Pt[] = [], to: Pt[] = [];
  for (const p of pts) {
    const q = lkPoint(A, B, p);
    if (!q) continue;
    const r = lkPoint(B, A, q);
    if (!r || (r.x - p.x) ** 2 + (r.y - p.y) ** 2 > fbMax * fbMax) continue;
    from.push(p); to.push(q);
  }
  return { from, to };
}

// ---------- 닮음 변환 ----------

/** 최소제곱 닮음 변환: x' = a x - b y + tx, y' = b x + a y + ty */
export function fitSimilarity(from: Pt[], to: Pt[]): Affine | null {
  const n = from.length;
  if (n < 2) return null;
  let mx = 0, my = 0, nx = 0, ny = 0;
  for (let i = 0; i < n; i++) { mx += from[i].x; my += from[i].y; nx += to[i].x; ny += to[i].y; }
  mx /= n; my /= n; nx /= n; ny /= n;
  let sxx = 0, sab = 0, sba = 0;
  for (let i = 0; i < n; i++) {
    const x = from[i].x - mx, y = from[i].y - my, u = to[i].x - nx, v = to[i].y - ny;
    sxx += x * x + y * y; sab += x * u + y * v; sba += x * v - y * u;
  }
  if (sxx < 1e-9) return [1, 0, nx - mx, 0, 1, ny - my];
  const a = sab / sxx, b = sba / sxx;
  return [a, -b, nx - (a * mx - b * my), b, a, ny - (b * mx + a * my)];
}

export const applyAffine = (m: Affine, p: Pt): Pt => ({ x: m[0] * p.x + m[1] * p.y + m[2], y: m[3] * p.x + m[4] * p.y + m[5] });

/** A 다음 B: 결과(p) = B(A(p)) */
export const compose = (B: Affine, A: Affine): Affine => [
  B[0] * A[0] + B[1] * A[3], B[0] * A[1] + B[1] * A[4], B[0] * A[2] + B[1] * A[5] + B[2],
  B[3] * A[0] + B[4] * A[3], B[3] * A[1] + B[4] * A[4], B[3] * A[2] + B[4] * A[5] + B[5],
];

export function invert(m: Affine): Affine {
  const det = m[0] * m[4] - m[1] * m[3] || 1e-12;
  const a = m[4] / det, b = -m[1] / det, d = -m[3] / det, e = m[0] / det;
  return [a, b, -(a * m[2] + b * m[5]), d, e, -(d * m[2] + e * m[5])];
}

/** 잘 어긋나는 점을 버리며 닮음 변환을 맞춘다. 점이 적으면 이동만(가운데값) */
export function robustSimilarity(from: Pt[], to: Pt[], thr = 1.5, iters = 150): { m: Affine; inliers: number } | null {
  const n = from.length;
  if (n === 0) return null;
  if (n < 4) {
    const dx = median(from.map((p, i) => to[i].x - p.x)), dy = median(from.map((p, i) => to[i].y - p.y));
    return { m: [1, 0, dx, 0, 1, dy], inliers: n };
  }
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  let best: number[] = [];
  for (let it = 0; it < iters; it++) {
    const i = Math.floor(rnd() * n), j = Math.floor(rnd() * n);
    if (i === j) continue;
    const m = fitSimilarity([from[i], from[j]], [to[i], to[j]]);
    if (!m) continue;
    const s = Math.hypot(m[0], m[3]);
    if (s < 0.5 || s > 2) continue;
    const inl: number[] = [];
    for (let k = 0; k < n; k++) { const q = applyAffine(m, from[k]); if ((q.x - to[k].x) ** 2 + (q.y - to[k].y) ** 2 < thr * thr) inl.push(k); }
    if (inl.length > best.length) best = inl;
  }
  if (best.length < 3) return null;
  let m = fitSimilarity(best.map((k) => from[k]), best.map((k) => to[k]))!;
  // 한 번 더: 맞춘 변환으로 안쪽 점을 다시 고른다
  const inl = [];
  for (let k = 0; k < n; k++) { const q = applyAffine(m, from[k]); if ((q.x - to[k].x) ** 2 + (q.y - to[k].y) ** 2 < thr * thr) inl.push(k); }
  if (inl.length >= 3) m = fitSimilarity(inl.map((k) => from[k]), inl.map((k) => to[k]))!;
  return { m, inliers: inl.length };
}

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
}

/**
 * 한 프레임에서 다음 프레임으로의 움직임(닮음). region이 있으면 그 칸 안의 점만 쓴다(마스크 추적),
 * 없으면 화면 전체(손떨림 분석).
 */
export function frameMotion(A: Pyramid, B: Pyramid, opts: { region?: Uint8Array; maxN?: number } = {}): { m: Affine; inliers: number; tracked: number } | null {
  const pts = goodFeatures(A[0].g, opts.maxN ?? 160, { region: opts.region, minDist: opts.region ? 4 : 10, quality: opts.region ? 0.01 : 0.02 });
  const { from, to } = trackPoints(A, B, pts);
  const r = robustSimilarity(from, to);
  return r ? { ...r, tracked: from.length } : null;
}

// ---------- 다각형 ----------

/** 다각형을 w×h 칸에 칠한다(짝홀 규칙). 점은 화소 좌표 */
export function rasterPolygon(pts: Pt[], w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  if (pts.length < 3) return out;
  const xs: number[] = [];
  for (let y = 0; y < h; y++) {
    const yc = y + 0.5;
    xs.length = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a.y > yc) !== (b.y > yc)) xs.push(a.x + ((yc - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(xs[k] - 0.5)), x1 = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = x0; x <= x1; x++) out[y * w + x] = 1;
    }
  }
  return out;
}

/** 두 0/1 칸의 겹침 비율(교집합 / 합집합) */
export function iou(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let i = 0, u = 0;
  for (let k = 0; k < a.length; k++) { const x = a[k] ? 1 : 0, y = b[k] ? 1 : 0; i += x & y; u += x | y; }
  return u ? i / u : 0;
}

export function polygonArea(pts: Pt[]): number {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += (pts[j].x * pts[i].y - pts[i].x * pts[j].y);
  return s / 2;
}

/** 점을 줄인다(Douglas-Peucker, 닫힌 다각형) */
export function simplify(pts: Pt[], eps: number): Pt[] {
  if (pts.length <= 4) return pts;
  // 서로 가장 먼 두 점으로 나눠 열린 선 두 개로 줄인다
  let far = 0, fd = -1;
  for (let i = 1; i < pts.length; i++) { const d = (pts[i].x - pts[0].x) ** 2 + (pts[i].y - pts[0].y) ** 2; if (d > fd) { fd = d; far = i; } }
  const dp = (seg: Pt[]): Pt[] => {
    const keep = new Uint8Array(seg.length);
    keep[0] = keep[seg.length - 1] = 1;
    const stack: [number, number][] = [[0, seg.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop()!;
      const A = seg[a], B = seg[b];
      const L = Math.hypot(B.x - A.x, B.y - A.y) || 1e-9;
      let mi = -1, md = eps;
      for (let i = a + 1; i < b; i++) {
        const d = Math.abs((B.x - A.x) * (A.y - seg[i].y) - (A.x - seg[i].x) * (B.y - A.y)) / L;
        if (d > md) { md = d; mi = i; }
      }
      if (mi >= 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
    }
    return seg.filter((_, i) => keep[i]);
  };
  const s1 = dp(pts.slice(0, far + 1));
  const s2 = dp([...pts.slice(far), pts[0]]);
  return [...s1.slice(0, -1), ...s2.slice(0, -1)];
}

/**
 * 0/1 칸에서 seed 칸을 품은 덩어리(4방향 이웃)의 바깥 윤곽을 따라 화소 경계 점을 돌려준다.
 * seed가 덩어리 밖이면 가장 큰 덩어리. 덩어리가 없으면 [].
 */
export function outerContour(mask: ArrayLike<number>, w: number, h: number, seed?: Pt): Pt[] {
  const lab = new Int32Array(w * h);
  let next = 0, bestLab = 0, bestSize = 0;
  const queue = new Int32Array(w * h);
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || lab[s]) continue;
    next++;
    let qh = 0, qt = 0, size = 0;
    queue[qt++] = s; lab[s] = next;
    while (qh < qt) {
      const k = queue[qh++]; size++;
      const x = k % w, y = (k / w) | 0;
      if (x > 0 && mask[k - 1] && !lab[k - 1]) { lab[k - 1] = next; queue[qt++] = k - 1; }
      if (x < w - 1 && mask[k + 1] && !lab[k + 1]) { lab[k + 1] = next; queue[qt++] = k + 1; }
      if (y > 0 && mask[k - w] && !lab[k - w]) { lab[k - w] = next; queue[qt++] = k - w; }
      if (y < h - 1 && mask[k + w] && !lab[k + w]) { lab[k + w] = next; queue[qt++] = k + w; }
    }
    if (size > bestSize) { bestSize = size; bestLab = next; }
  }
  if (!next) return [];
  let target = bestLab;
  if (seed) {
    const sx = Math.max(0, Math.min(w - 1, Math.floor(seed.x))), sy = Math.max(0, Math.min(h - 1, Math.floor(seed.y)));
    if (lab[sy * w + sx]) target = lab[sy * w + sx];
  }
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && lab[y * w + x] === target;
  // 시작: 위에서부터 첫 칸의 왼쪽 위 모서리. 칸 경계를 따라 걷는다(왼손 법칙, 시계 방향)
  let start = -1;
  for (let k = 0; k < w * h; k++) if (lab[k] === target) { start = k; break; }
  const x0 = start % w, y0 = (start / w) | 0;
  const pts: Pt[] = [];
  // 방향: 0 오른쪽, 1 아래, 2 왼쪽, 3 위. 모서리 좌표(x, y)는 칸 (x, y)의 왼쪽 위
  let x = x0, y = y0, dir = 0;
  const maxSteps = 4 * w * h + 8;
  for (let step = 0; step < maxSteps; step++) {
    pts.push({ x, y });
    // 진행 방향 기준 앞쪽 왼칸·오른칸(바깥 = 왼쪽, 안 = 오른쪽)
    const cells = [
      [[x, y - 1], [x, y]], // 오른쪽으로: 왼(위) 칸 (x, y-1), 오른(아래) 칸 (x, y)
      [[x, y], [x - 1, y]], // 아래로: 왼 = (x, y), 오른 = (x-1, y)
      [[x - 1, y], [x - 1, y - 1]], // 왼쪽으로
      [[x - 1, y - 1], [x, y - 1]], // 위로
    ];
    // 오른쪽으로 꺾기 → 곧장 → 왼쪽으로 꺾기 순서로 시험(안을 오른손에 둔다)
    const tryDirs = [(dir + 1) % 4, dir, (dir + 3) % 4, (dir + 2) % 4];
    let moved = false;
    for (const nd of tryDirs) {
      const [[lx, ly], [rx, ry]] = cells[nd];
      if (!inside(lx, ly) && inside(rx, ry)) {
        dir = nd;
        if (dir === 0) x++; else if (dir === 1) y++; else if (dir === 2) x--; else y--;
        moved = true;
        break;
      }
    }
    if (!moved || (x === x0 && y === y0)) break;
  }
  return pts;
}

/** 0/1 분할 결과 → 줄인 다각형(원본 비율 0~1). 점이 3개 못 되면 [] */
export function maskToPolygon(mask: ArrayLike<number>, w: number, h: number, seed?: Pt, eps = 1.2): Pt[] {
  const c = outerContour(mask, w, h, seed);
  if (c.length < 3) return [];
  const s = simplify(c, eps);
  return s.length >= 3 ? s.map((p) => ({ x: Math.round((p.x / w) * 10000) / 10000, y: Math.round((p.y / h) * 10000) / 10000 })) : [];
}

/**
 * 다각형을 둘레를 따라 n개로 고르게 다시 찍는다. 시작 = 가장 위(같으면 가장 왼쪽)에 가까운 곳, 방향 = 시계(화면 좌표).
 * 모양이 다른 두 다각형도 같은 수·같은 순서가 되어 사이를 보간할 수 있다.
 */
export function resamplePolygon(pts: Pt[], n: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  let p = pts.slice();
  if (polygonArea(p) < 0) p.reverse(); // 화면 좌표(아래로 +y)에서 양수 면적 = 시계 방향
  let top = 0;
  for (let i = 1; i < p.length; i++) if (p[i].y < p[top].y - 1e-9 || (Math.abs(p[i].y - p[top].y) <= 1e-9 && p[i].x < p[top].x)) top = i;
  p = [...p.slice(top), ...p.slice(0, top)];
  const seg: number[] = [];
  let total = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; const l = Math.hypot(b.x - a.x, b.y - a.y); seg.push(l); total += l; }
  if (total <= 0) return Array.from({ length: n }, () => ({ ...p[0] }));
  const out: Pt[] = [];
  let i = 0, acc = 0;
  for (let k = 0; k < n; k++) {
    const target = (k / n) * total;
    while (i < p.length - 1 && acc + seg[i] < target) { acc += seg[i]; i++; }
    const a = p[i], b = p[(i + 1) % p.length];
    const t = seg[i] > 0 ? (target - acc) / seg[i] : 0;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

/** 같은 수의 두 점 목록 사이 보간 */
export function lerpPoints(a: Pt[], b: Pt[], t: number): Pt[] {
  if (a.length !== b.length) return t < 0.5 ? a : b;
  return a.map((p, i) => ({ x: p.x + (b[i].x - p.x) * t, y: p.y + (b[i].y - p.y) * t }));
}

/** 다각형 안의 점 몇 개(분할 다시 맞추기 프롬프트): 무게중심 근처 + 세로 1/4·3/4 높이의 가로 구간 가운데 */
export function interiorPoints(pts: Pt[], w: number, h: number): Pt[] {
  const r = rasterPolygon(pts, w, h);
  let sx = 0, sy = 0, n = 0, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (r[y * w + x]) { sx += x; sy += y; n++; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (!n) return [];
  const out: Pt[] = [];
  const near = (tx: number, ty: number): Pt | null => {
    // (tx, ty)에서 가장 가까운 안쪽 칸(가로 구간의 가운데)
    const yy = Math.round(ty);
    for (let d = 0; d < h; d++) for (const y of [yy - d, yy + d]) {
      if (y < 0 || y >= h) continue;
      let best: Pt | null = null, bd = Infinity;
      let x = 0;
      while (x < w) {
        if (!r[y * w + x]) { x++; continue; }
        const a = x;
        while (x < w && r[y * w + x]) x++;
        const mid = (a + x - 1) / 2;
        if (Math.abs(mid - tx) < bd) { bd = Math.abs(mid - tx); best = { x: mid + 0.5, y: y + 0.5 }; }
      }
      if (best) return best;
    }
    return null;
  };
  const cx = sx / n, cy = sy / n;
  for (const ty of [cy, y0 + (y1 - y0) * 0.25, y0 + (y1 - y0) * 0.75]) { const q = near(cx, ty); if (q) out.push(q); }
  return out;
}

// ---------- E8 분할 후보 고르기 ----------

/**
 * SAM 후보 3개(0 = 개체 전체 쪽, 1·2 = 더 작은 부분) 중 하나를 고른다.
 * whole: 0을 쓰되, 조금 작은 1이 훨씬 확실하고(점수 0.1 넘게 높음) 면적이 0의 절반 이상이면 1. 화면 60% 넘는 후보는 배경으로 보고 뺀다.
 * part: 점수가 가장 높은 후보.
 */
export function chooseCandidate(scores: number[], areas: number[], total: number, mode: 'whole' | 'part' = 'whole'): number {
  const ok = scores.map((_, i) => areas[i] > 0 && areas[i] <= total * 0.6);
  const idx = scores.map((_, i) => i).filter((i) => ok[i]);
  if (!idx.length) return scores.indexOf(Math.max(...scores));
  if (mode === 'part') return idx.reduce((b, i) => (scores[i] > scores[b] ? i : b), idx[0]);
  const first = idx[0];
  const second = idx[1];
  if (second !== undefined && scores[second] - scores[first] > 0.1 && areas[second] >= areas[first] * 0.5) return second;
  return first;
}

// ---------- E11 두드러진 개체 고르기 ----------

/** 격자 점마다 받은 분할 후보 중 "두드러진 개체" 쪽을 고를 때 쓰는 한 후보 */
export interface SalientCand { mask: Uint8Array; w: number; h: number; score: number }

/**
 * 후보 하나의 점수. 배경은 화면 여러 변에 닿고 크다: 두 변 이상에 (그 변 길이의 10% 넘게) 닿거나
 * 면적이 화면의 1% 미만·50% 초과면 0. 나머지는 모델 점수 × 가운데 가까움(가운데 1 ~ 귀퉁이 0.5) × 세로로 긴 정도
 * (서 있는 사람처럼 높이가 너비의 2배 이상이면 1, 정사각이면 0.75, 납작하면 더 낮게).
 */
export function salience(c: SalientCand): number {
  const { mask, w, h } = c;
  let area = 0, sx = 0, sy = 0, x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) {
    area++; sx += x; sy += y;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const frac = area / (w * h);
  if (frac < 0.01 || frac > 0.5) return 0;
  let top = 0, bottom = 0, left = 0, right = 0;
  for (let x = 0; x < w; x++) { top += mask[x]; bottom += mask[(h - 1) * w + x]; }
  for (let y = 0; y < h; y++) { left += mask[y * w]; right += mask[y * w + w - 1]; }
  const sides = [top / w, bottom / w, left / h, right / h].filter((v) => v > 0.1).length;
  if (sides >= 2) return 0;
  const dx = sx / area / w - 0.5, dy = sy / area / h - 0.5;
  const tall = Math.min(1, 0.5 + 0.25 * ((y1 - y0 + 1) / (x1 - x0 + 1)));
  return c.score * (1 - 0.5 * Math.min(1, Math.hypot(dx, dy) / 0.7071)) * tall;
}

/**
 * 다음 탐색 점: 이미 본 곳(seen = 1)과 화면 가장자리에서 가장 먼 "아직 안 본" 점(거친 칸 cell 화소 단위로 계산).
 * 배경 후보를 받아 본 곳으로 칠하면 남는 덩어리의 한가운데를 누르게 된다. 남은 덩어리가 minCells 칸보다 얕으면 null.
 */
export function nextProbe(seen: Uint8Array, w: number, h: number, cell = 16, minCells = 1.5): Pt | null {
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  const INF = 1e9;
  const d = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    let n = 0, t = 0;
    for (let y = gy * cell; y < Math.min(h, (gy + 1) * cell); y++) for (let x = gx * cell; x < Math.min(w, (gx + 1) * cell); x++) { t++; n += seen[y * w + x]; }
    d[gy * gw + gx] = n * 2 > t ? 0 : INF;
  }
  // 두 번 훑는 거리 변환(가장자리 밖은 0으로 본다)
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= gw || y >= gh ? 0 : d[y * gw + x]);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x;
    if (!d[i]) continue;
    d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.414, at(x + 1, y - 1) + 1.414);
  }
  for (let y = gh - 1; y >= 0; y--) for (let x = gw - 1; x >= 0; x--) {
    const i = y * gw + x;
    if (!d[i]) continue;
    d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.414, at(x - 1, y + 1) + 1.414);
  }
  let bi = -1, bv = 0;
  for (let i = 0; i < d.length; i++) if (d[i] > bv) { bv = d[i]; bi = i; }
  if (bi < 0 || bv < minCells) return null;
  return { x: Math.min(w - 1, ((bi % gw) + 0.5) * cell), y: Math.min(h - 1, (Math.floor(bi / gw) + 0.5) * cell) };
}

// ---------- E10 손떨림 보정 ----------

export interface StabParams { a: number; s: number; x: number; y: number }

/** 가운데 기준 좌표(화소)에서 닮음 변환을 매개변수로 */
export function toParams(m: Affine): StabParams { return { a: Math.atan2(m[3], m[0]), s: Math.hypot(m[0], m[3]), x: m[2], y: m[5] }; }
export function fromParams(p: StabParams): Affine {
  const c = Math.cos(p.a) * p.s, s = Math.sin(p.a) * p.s;
  return [c, -s, p.x, s, c, p.y];
}

/** 가우스로 고르게 한다. 가장자리 밖은 끝점 기준 점대칭으로 이어 붙여(기울기 유지) 천천히 훑는 경로가 끝에서 휘지 않게 */
export function gaussianSmooth(xs: number[], sigma: number): number[] {
  if (sigma <= 0 || xs.length < 3) return xs.slice();
  const r = Math.ceil(sigma * 3);
  const k: number[] = [];
  let ks = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); ks += v; }
  const n = xs.length;
  const at = (i: number): number => {
    if (i < 0) return 2 * xs[0] - at(Math.min(n - 1, -i));
    if (i >= n) return 2 * xs[n - 1] - at(Math.max(0, 2 * (n - 1) - i));
    return xs[i];
  };
  return xs.map((_, i) => { let s = 0; for (let j = -r; j <= r; j++) s += k[j + r] * at(i + j); return s / ks; });
}

export interface StabResult {
  /** 프레임마다 보정 변환(가운데 기준, 화소): 그림을 이 변환으로 옮겨 그린다 */
  corr: StabParams[];
  zoom: number;
}

/**
 * motions[i] = 프레임 i-1 → i 움직임(가운데 기준 좌표, motions[0] = 단위). 경로 T_i를 쌓고, smooth = 고르게 할 폭(프레임, 가우스 시그마),
 * mode tripod = 경로를 평균 한 점에 고정. 보정 C_i = S_i · T_i⁻¹. zoom = 모든 프레임에서 빈 가장자리가 보이지 않을 최소 확대(maxZoom까지).
 */
export function stabilize(motions: Affine[], w: number, h: number, o: { smooth: number; mode: 'smooth' | 'tripod'; maxZoom: number }): StabResult {
  const T: Affine[] = [];
  let cur: Affine = IDENTITY;
  motions.forEach((m, i) => { cur = i === 0 ? IDENTITY : compose(m, cur); T.push(cur); });
  const P = T.map(toParams);
  // 각도는 이어지게 펴고 고르게 한다
  for (let i = 1; i < P.length; i++) { while (P[i].a - P[i - 1].a > Math.PI) P[i].a -= 2 * Math.PI; while (P[i].a - P[i - 1].a < -Math.PI) P[i].a += 2 * Math.PI; }
  const keys: (keyof StabParams)[] = ['a', 's', 'x', 'y'];
  const S: StabParams[] = P.map(() => ({ a: 0, s: 1, x: 0, y: 0 }));
  for (const k of keys) {
    const xs = P.map((p) => (k === 's' ? Math.log(p.s) : p[k]));
    const sm = o.mode === 'tripod' ? xs.map(() => xs.reduce((a, b) => a + b, 0) / xs.length) : gaussianSmooth(xs, o.smooth);
    sm.forEach((v, i) => { S[i][k] = k === 's' ? Math.exp(v) : v; });
  }
  const corr = T.map((t, i) => toParams(compose(fromParams(S[i]), invert(t))));
  return { corr, zoom: neededZoom(corr, w, h, o.maxZoom) };
}

/** 보정한 그림을 z배 키웠을 때 화면 네 귀퉁이가 모두 원래 그림 안에 들어오는 최소 z */
export function neededZoom(corr: StabParams[], w: number, h: number, maxZoom: number): number {
  const fits = (z: number) => corr.every((c) => {
    const inv = invert(fromParams(c));
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([sx, sy]) => {
      const q = applyAffine(inv, { x: (sx * w) / 2 / z, y: (sy * h) / 2 / z });
      return Math.abs(q.x) <= w / 2 + 1e-6 && Math.abs(q.y) <= h / 2 + 1e-6;
    });
  });
  if (fits(1)) return 1;
  if (!fits(maxZoom)) return maxZoom;
  let lo = 1, hi = maxZoom;
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (fits(m)) hi = m; else lo = m; }
  return Math.ceil(hi * 1000) / 1000;
}

/** 화소 좌표 움직임(왼쪽 위 원점) → 가운데 기준 좌표 움직임 */
export function centerAffine(m: Affine, w: number, h: number): Affine {
  const C: Affine = [1, 0, -w / 2, 0, 1, -h / 2], Ci: Affine = [1, 0, w / 2, 0, 1, h / 2];
  return compose(C, compose(m, Ci));
}
