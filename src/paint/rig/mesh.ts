/**
 * 부위 그림을 그물(삼각형)로 쪼개고 꼭짓점마다 뼈 가중치를 자동으로 준다(뼈 선분까지 거리 기반 + 이웃 고르기).
 * 스키닝은 꼭짓점 = Σ 가중치 × 뼈 행렬 × 쉬는 자리. 순수 계산이라 시험할 수 있다.
 */
import { mapply, type BoneDef, type M, type V } from './skeleton';

export interface MeshSpec {
  /** 부위 그림의 그림 좌표 범위 */
  x: number; y: number; w: number; h: number;
  /** 그림 좌표 1당 화소 */
  k: number;
  /** 알파(가로 Math.round(w*k) × 세로) */
  alpha: Uint8Array | Uint8ClampedArray; aw: number; ah: number;
  /** 격자 간격(그림 좌표) */
  step: number;
  bones: string[];
  /** 뼈별 영향 배율(기본 1) */
  bias?: Record<string, number>;
  /** 직접 정한 가중치(있으면 거리 계산 대신) */
  weightFn?: (p: V) => Record<string, number> | null;
  /** 이웃 고르기 횟수(기본 3) */
  smooth?: number;
}
export interface Mesh {
  rest: Float32Array; // x,y 그림 좌표
  uv: Float32Array; // 0~1
  tri: Uint32Array;
  /** 꼭짓점마다 뼈 4개 [번호, 가중치] */
  bi: Uint8Array; bw: Float32Array;
  bones: string[];
}

export function segDist(p: V, a: V, b: V): number {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const L = vx * vx + vy * vy || 1e-9;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L));
  return Math.hypot(p[0] - a[0] - vx * t, p[1] - a[1] - vy * t);
}

export function buildMesh(spec: MeshSpec, defs: Map<string, BoneDef>): Mesh {
  const { x, y, w, h, step, k } = spec;
  const nx = Math.max(1, Math.ceil(w / step)), ny = Math.max(1, Math.ceil(h / step));
  const sx = w / nx, sy = h / ny;
  // 칸에 그림이 있는지(1칸 넓힘)
  const filled = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const px0 = Math.floor(i * sx * k), px1 = Math.min(spec.aw, Math.ceil((i + 1) * sx * k));
    const py0 = Math.floor(j * sy * k), py1 = Math.min(spec.ah, Math.ceil((j + 1) * sy * k));
    let any = 0;
    for (let py = py0; py < py1 && !any; py += 2) for (let px = px0; px < px1; px += 2) if (spec.alpha[py * spec.aw + px] > 4) { any = 1; break; }
    filled[j * nx + i] = any;
  }
  const grown = filled.slice();
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (filled[j * nx + i]) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    const a = i + di, b = j + dj;
    if (a >= 0 && b >= 0 && a < nx && b < ny) grown[b * nx + a] = 1;
  }
  const vid = new Int32Array((nx + 1) * (ny + 1)).fill(-1);
  const pts: number[] = [];
  const tris: number[] = [];
  const v = (i: number, j: number) => {
    const key = j * (nx + 1) + i;
    if (vid[key] < 0) { vid[key] = pts.length / 2; pts.push(x + i * sx, y + j * sy); }
    return vid[key];
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!grown[j * nx + i]) continue;
    const a = v(i, j), b = v(i + 1, j), c = v(i + 1, j + 1), d = v(i, j + 1);
    if ((i + j) % 2) tris.push(a, b, c, a, c, d); else tris.push(a, b, d, b, c, d);
  }
  const n = pts.length / 2;
  const bones = spec.bones;
  const W = new Float32Array(n * bones.length);
  for (let q = 0; q < n; q++) {
    const p: V = [pts[q * 2], pts[q * 2 + 1]];
    const fixed = spec.weightFn?.(p);
    if (fixed) { for (const [bn, wv] of Object.entries(fixed)) { const bi = bones.indexOf(bn); if (bi >= 0) W[q * bones.length + bi] = wv; } continue; }
    for (let b = 0; b < bones.length; b++) {
      const d = defs.get(bones[b])!;
      const dd = segDist(p, d.head, d.tail);
      W[q * bones.length + b] = (spec.bias?.[bones[b]] ?? 1) / Math.pow(dd + step * 0.35, 3);
    }
    normRow(W, q, bones.length);
  }
  // 이웃 고르기: 격자 이웃 평균 → 관절에서 부드럽게 휨
  const nb: number[][] = Array.from({ length: n }, () => []);
  for (let t = 0; t < tris.length; t += 3) for (let e = 0; e < 3; e++) { const a = tris[t + e], b = tris[t + (e + 1) % 3]; nb[a].push(b); nb[b].push(a); }
  const rounds = spec.smooth ?? 3;
  for (let r = 0; r < rounds; r++) {
    const nw = W.slice();
    for (let q = 0; q < n; q++) {
      if (spec.weightFn && spec.weightFn([pts[q * 2], pts[q * 2 + 1]])) continue;
      const list = nb[q];
      if (!list.length) continue;
      for (let b = 0; b < bones.length; b++) {
        let s = 0;
        for (const o of list) s += W[o * bones.length + b];
        nw[q * bones.length + b] = W[q * bones.length + b] * 0.5 + (s / list.length) * 0.5;
      }
      normRow(nw, q, bones.length);
    }
    W.set(nw);
  }
  const bi = new Uint8Array(n * 4), bw = new Float32Array(n * 4);
  for (let q = 0; q < n; q++) {
    const row = Array.from({ length: bones.length }, (_, b) => [b, W[q * bones.length + b]] as [number, number]).sort((a, c) => c[1] - a[1]).slice(0, 4);
    const s = row.reduce((t, r) => t + r[1], 0) || 1;
    row.forEach(([b, wv], i) => { bi[q * 4 + i] = b; bw[q * 4 + i] = wv / s; });
  }
  const uv = new Float32Array(n * 2);
  for (let q = 0; q < n; q++) { uv[q * 2] = (pts[q * 2] - x) / w; uv[q * 2 + 1] = (pts[q * 2 + 1] - y) / h; }
  return { rest: new Float32Array(pts), uv, tri: new Uint32Array(tris), bi, bw, bones };
}

function normRow(W: Float32Array, q: number, nb: number) {
  let s = 0;
  for (let b = 0; b < nb; b++) s += W[q * nb + b];
  if (s <= 0) { W[q * nb] = 1; return; }
  for (let b = 0; b < nb; b++) W[q * nb + b] /= s;
}

/** 스키닝: 뼈 행렬(쉬는 → 지금)로 꼭짓점 옮김 */
export function deform(mesh: Mesh, mats: Map<string, M>, out?: Float32Array): Float32Array {
  const n = mesh.rest.length / 2;
  const o = out ?? new Float32Array(n * 2);
  const ms = mesh.bones.map((b) => mats.get(b) ?? ([1, 0, 0, 1, 0, 0] as M));
  for (let q = 0; q < n; q++) {
    const p: V = [mesh.rest[q * 2], mesh.rest[q * 2 + 1]];
    let X = 0, Y = 0;
    for (let i = 0; i < 4; i++) {
      const wv = mesh.bw[q * 4 + i];
      if (!wv) continue;
      const r = mapply(ms[mesh.bi[q * 4 + i]], p);
      X += r[0] * wv; Y += r[1] * wv;
    }
    o[q * 2] = X; o[q * 2 + 1] = Y;
  }
  return o;
}
