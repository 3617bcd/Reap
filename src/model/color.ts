/**
 * M6 색: 색 보정 효과(`grade`)의 숫자가 아닌 자료(커브·LUT)와 계산(순수 함수).
 * 커브 = 0~1 좌표의 점 목록(양 끝 포함), 단조 3차 보간으로 256칸 표를 만든다.
 * LUT = .cube 3D 표. 8비트 RGB로 줄여 base64 문자열로 효과 자료에 품는다(프로젝트 JSON 하나로 저장·내보내기 워커 전달).
 * 처리 순서(셰이더와 같다): 노출 → 화이트 밸런스 → 대비 → 밝은·어두운 영역 → 흰색·검정 끝 → 색상환 → 채도 → LUT → 커브.
 */
import type { Clip, Effect, Keyframe, Sequence } from './types';

export type CurvePt = [number, number];
export type CurveCh = 'm' | 'r' | 'g' | 'b';
export type Curves = Record<CurveCh, CurvePt[]>;

export interface LutData {
  name: string;
  size: number;
  /** 8비트 RGB, R이 가장 빨리 바뀌는 .cube 순서, base64 */
  b64: string;
  min: [number, number, number];
  max: [number, number, number];
}

export interface GradeData {
  curves?: Curves;
  lut?: LutData;
}

export const GRADE = 'grade';
export const CURVE_CHS: CurveCh[] = ['m', 'r', 'g', 'b'];
export const identityCurve = (): CurvePt[] => [[0, 0], [1, 1]];
export const identityCurves = (): Curves => ({ m: identityCurve(), r: identityCurve(), g: identityCurve(), b: identityCurve() });

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export const isIdentityCurve = (pts: CurvePt[] | undefined) => !pts || pts.every(([x, y]) => Math.abs(x - y) < 1e-6);
export const curvesActive = (c: Curves | undefined) => !!c && CURVE_CHS.some((k) => !isIdentityCurve(c[k]));

/** 점 정리: x 순서, 범위 0~1, 같은 x는 뒤의 것, 양 끝이 없으면 붙인다 */
export function normalizeCurve(pts: CurvePt[]): CurvePt[] {
  const s = pts.map(([x, y]) => [clamp01(x), clamp01(y)] as CurvePt).sort((a, b) => a[0] - b[0]);
  const out: CurvePt[] = [];
  for (const p of s) {
    if (out.length && Math.abs(out[out.length - 1][0] - p[0]) < 1e-4) out[out.length - 1] = p;
    else out.push(p);
  }
  if (!out.length || out[0][0] > 0) out.unshift([0, 0]);
  if (out[out.length - 1][0] < 1) out.push([1, 1]);
  return out;
}

/** 단조 3차 보간(Fritsch-Carlson): 점을 지나고 점 사이에서 넘치지 않는다. n칸 표(0~1) */
export function curveTable(pts: CurvePt[], n = 256): Float32Array {
  const p = normalizeCurve(pts);
  const out = new Float32Array(n);
  const k = p.length;
  if (k < 2) { for (let i = 0; i < n; i++) out[i] = i / (n - 1); return out; }
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < k - 1; i++) { dx.push(p[i + 1][0] - p[i][0]); m.push((p[i + 1][1] - p[i][1]) / dx[i]); }
  const t: number[] = new Array(k);
  t[0] = m[0];
  t[k - 1] = m[k - 2];
  for (let i = 1; i < k - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  for (let i = 0; i < k - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i];
    const b = t[i + 1] / m[i];
    const h = a * a + b * b;
    if (h > 9) { const s = 3 / Math.sqrt(h); t[i] = s * a * m[i]; t[i + 1] = s * b * m[i]; }
  }
  let seg = 0;
  for (let j = 0; j < n; j++) {
    const x = j / (n - 1);
    while (seg < k - 2 && x > p[seg + 1][0]) seg++;
    const h = dx[seg];
    const u = h > 0 ? (x - p[seg][0]) / h : 0;
    const u2 = u * u;
    const u3 = u2 * u;
    const y = (2 * u3 - 3 * u2 + 1) * p[seg][1] + (u3 - 2 * u2 + u) * h * t[seg] + (-2 * u3 + 3 * u2) * p[seg + 1][1] + (u3 - u2) * h * t[seg + 1];
    out[j] = clamp01(y);
  }
  return out;
}

/** 셰이더용 256×1 RGBA8 표: 채널 = 채널 커브(전체 커브(x)) */
export function curveTexData(c: Curves | undefined): Uint8Array {
  const cc = c ?? identityCurves();
  const m = curveTable(cc.m);
  const ch = [curveTable(cc.r), curveTable(cc.g), curveTable(cc.b)];
  const out = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const x = m[i];
    const j = x * 255;
    const lo = Math.floor(j);
    const hi = Math.min(255, lo + 1);
    const f = j - lo;
    for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round((ch[k][lo] * (1 - f) + ch[k][hi] * f) * 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}

// ---------- LUT(.cube) ----------

export class CubeError extends Error {}

/** .cube 글을 읽는다. 3D만 받는다(1D·크기 2 미만·개수 불일치는 오류) */
export function parseCube(text: string, name = 'LUT'): LutData {
  let size = 0;
  let min: [number, number, number] = [0, 0, 0];
  let max: [number, number, number] = [1, 1, 1];
  const vals: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const key = parts[0].toUpperCase();
    if (key === 'TITLE') continue;
    if (key === 'LUT_1D_SIZE') throw new CubeError('1D LUT는 지원하지 않습니다(3D .cube만)');
    if (key === 'LUT_3D_SIZE') { size = Number(parts[1]); continue; }
    if (key === 'DOMAIN_MIN') { min = parts.slice(1, 4).map(Number) as [number, number, number]; continue; }
    if (key === 'DOMAIN_MAX') { max = parts.slice(1, 4).map(Number) as [number, number, number]; continue; }
    if (key === 'LUT_3D_INPUT_RANGE') { const a = Number(parts[1]); const b = Number(parts[2]); min = [a, a, a]; max = [b, b, b]; continue; }
    if (/^[A-Z_]+$/.test(key)) continue; // 모르는 머리글은 건너뛴다
    if (parts.length < 3) throw new CubeError(`값 줄이 잘못됐습니다: "${line}"`);
    for (let i = 0; i < 3; i++) {
      const v = Number(parts[i]);
      if (!Number.isFinite(v)) throw new CubeError(`숫자가 아닙니다: "${line}"`);
      vals.push(v);
    }
  }
  if (!Number.isInteger(size) || size < 2 || size > 128) throw new CubeError('LUT_3D_SIZE가 없거나 범위(2~128) 밖입니다');
  if (vals.length !== size ** 3 * 3) throw new CubeError(`값 개수가 맞지 않습니다(${vals.length / 3}줄, 필요 ${size ** 3}줄)`);
  if (min.some((v, i) => !(max[i] > v))) throw new CubeError('DOMAIN_MIN·MAX가 잘못됐습니다');
  const bytes = new Uint8Array(vals.length);
  for (let i = 0; i < vals.length; i++) bytes[i] = Math.round(clamp01(vals[i]) * 255);
  return { name, size, b64: toB64(bytes), min, max };
}

export function lutBytes(l: LutData): Uint8Array {
  return fromB64(l.b64);
}

/** LUT를 한 색에 적용(삼선형 보간). 시험·스코프 예상값용, 셰이더와 같은 계산 */
export function applyLut(l: LutData, rgb: [number, number, number], bytes = lutBytes(l)): [number, number, number] {
  const n = l.size;
  const c = rgb.map((v, i) => clamp01((v - l.min[i]) / (l.max[i] - l.min[i])) * (n - 1));
  const i0 = c.map(Math.floor);
  const i1 = i0.map((v) => Math.min(n - 1, v + 1));
  const f = c.map((v, i) => v - i0[i]);
  const at = (r: number, g: number, b: number, k: number) => bytes[((b * n + g) * n + r) * 3 + k] / 255;
  const out: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    let v = 0;
    for (let dr = 0; dr < 2; dr++) for (let dg = 0; dg < 2; dg++) for (let db = 0; db < 2; db++) {
      const w = (dr ? f[0] : 1 - f[0]) * (dg ? f[1] : 1 - f[1]) * (db ? f[2] : 1 - f[2]);
      v += w * at(dr ? i1[0] : i0[0], dg ? i1[1] : i0[1], db ? i1[2] : i0[2], k);
    }
    out[k] = v;
  }
  return out;
}

function toB64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------- G4 색 맞춤(히스토그램 맞추기) ----------

/** RGBA 화소에서 채널별 누적 분포(256칸, 0~1). 투명 화소는 뺀다 */
export function channelCdfs(px: Uint8ClampedArray | Uint8Array): Float64Array[] {
  const h = [new Float64Array(256), new Float64Array(256), new Float64Array(256)];
  let n = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 8) continue;
    h[0][px[i]]++; h[1][px[i + 1]]++; h[2][px[i + 2]]++;
    n++;
  }
  for (const c of h) {
    let acc = 0;
    for (let i = 0; i < 256; i++) { acc += c[i]; c[i] = n ? acc / n : (i + 1) / 256; }
  }
  return h;
}

/** 분포가 실제로 있는 범위(누적 0.2% ~ 99.8%) */
function support(c: Float64Array): [number, number] {
  let lo = 0;
  while (lo < 255 && c[lo] < 0.002) lo++;
  let hi = 255;
  while (hi > lo && c[hi - 1] >= 0.998) hi--;
  return [lo, hi];
}

/**
 * 분포 a를 b에 맞추는 256칸 표(0~255 → 0~255). a의 분포 밖은 기울기 1로 이어
 * (분포 밖에서 0이나 255로 붙어 커브가 계단이 되지 않게) 단조를 지킨다.
 */
export function matchTable(a: Float64Array, b: Float64Array): Float32Array {
  const out = new Float32Array(256);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    while (j < 255 && b[j] < a[i]) j++;
    const lo = j > 0 ? b[j - 1] : 0;
    const f = b[j] > lo ? (a[i] - lo) / (b[j] - lo) : 1;
    out[i] = Math.min(255, Math.max(0, j - 1 + Math.min(1, Math.max(0, f))));
  }
  const [s0, s1] = support(a);
  for (let i = s0 - 1; i >= 0; i--) out[i] = Math.max(0, out[i + 1] - 1);
  for (let i = s1 + 1; i < 256; i++) out[i] = Math.min(255, out[i - 1] + 1);
  for (let i = 1; i < 256; i++) if (out[i] < out[i - 1]) out[i] = out[i - 1];
  return out;
}

/** 표를 커브 점으로 줄인다: 양 끝 + 분포 범위 [lo, hi] 안에 고르게 n점(분포가 좁아도 그 안에서 잘 맞게) */
export function tableToCurve(t: Float32Array, lo = 0, hi = 255, n = 15): CurvePt[] {
  const xs = new Set<number>([0, 255]);
  for (let i = 0; i < n; i++) xs.add(Math.round(lo + ((hi - lo) * i) / Math.max(1, n - 1)));
  const out: CurvePt[] = [...xs].sort((a, b) => a - b).map((x) => [Math.round((x / 255) * 1000) / 1000, Math.round(clamp01(t[x] / 255) * 1000) / 1000]);
  for (let i = 1; i < out.length; i++) if (out[i][1] < out[i - 1][1]) out[i][1] = out[i - 1][1];
  return out;
}

/**
 * src 화소(커브를 뺀 지금 보정 결과)를 ref 화소(참조 화면)에 맞추는 채널 커브.
 * 전체 커브는 직선으로 둔다(채널 커브가 색과 밝기를 함께 맞춘다).
 */
export function matchCurves(src: Uint8ClampedArray | Uint8Array, ref: Uint8ClampedArray | Uint8Array): Curves {
  const a = channelCdfs(src);
  const b = channelCdfs(ref);
  const ch = (k: number) => { const [lo, hi] = support(a[k]); return tableToCurve(matchTable(a[k], b[k]), lo, hi); };
  return { m: identityCurve(), r: ch(0), g: ch(1), b: ch(2) };
}

/** 채널 평균(0~255) */
export function channelMeans(px: Uint8ClampedArray | Uint8Array): [number, number, number] {
  let r = 0; let g = 0; let b = 0; let n = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 8) continue;
    r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
  }
  return n ? [r / n, g / n, b / n] : [0, 0, 0];
}

// ---------- 클립의 색 보정 효과 ----------

export const gradeOf = (c: Clip | undefined): Effect | undefined => c?.effects?.find((e) => e.kind === GRADE);

/** G3 룩: 색 보정 효과 하나와 그 키프레임(상대 경로 `<매개변수>`) */
export interface Look { effect: Effect; keys: Record<string, Keyframe[]> }

export function lookOf(c: Clip): Look | null {
  const e = gradeOf(c);
  if (!e) return null;
  const keys: Record<string, Keyframe[]> = {};
  for (const [k, v] of Object.entries(c.keys ?? {})) if (k.startsWith(`fx.${e.id}.`)) keys[k.slice(`fx.${e.id}.`.length)] = v;
  return { effect: e, keys };
}

/** 시퀀스의 비디오 클립을 시작 순서로(클립 그리드) */
export function gridClips(s: Sequence): Clip[] {
  const vt = new Map(s.tracks.filter((t) => t.kind === 'video').map((t, i) => [t.id, i]));
  return s.clips.filter((c) => vt.has(c.trackId)).sort((a, b) => a.start - b.start || vt.get(a.trackId)! - vt.get(b.trackId)!);
}
