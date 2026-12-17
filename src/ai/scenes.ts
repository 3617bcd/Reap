/**
 * B9 장면 전환 감지 + A10 검색용 화면 특징(로컬, 모델 없음).
 * 모든 프레임을 64×36으로 줄여 앞 프레임과의 밝기 차이를 재고, 주변보다 갑자기 크게 튀는 곳을 컷으로 본다.
 * 같은 훑기에서 반초마다 평균 밝기·움직임·넓게 차지한 색을 남긴다(자연어 검색 재료).
 */
import type { AnalysisSample, AssetAnalysis } from '@/model/types';

export const SCAN_W = 64;
export const SCAN_H = 36;

/** RGBA 화소 → 밝기(Rec.601 정수 근사) */
export function toLuma(rgba: Uint8ClampedArray | Uint8Array): Uint8Array {
  const n = rgba.length >> 2;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 150 + rgba[i * 4 + 2] * 29) >> 8;
  return out;
}

/** 두 밝기 그림의 평균 절대 차이(0~255) */
export function frameDiff(a: Uint8Array, b: Uint8Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / Math.max(1, a.length);
}

/** 색 이름(검색 낱말과 맞춘다) */
export const COLOR_NAMES = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink', 'white', 'black', 'gray'] as const;
export type ColorName = (typeof COLOR_NAMES)[number];

function colorOf(r: number, g: number, b: number): ColorName {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const v = mx / 255;
  const s = mx === 0 ? 0 : (mx - mn) / mx;
  if (v < 0.16) return 'black';
  if (s < 0.2) return v > 0.82 ? 'white' : 'gray';
  let h: number;
  if (mx === r) h = ((g - b) / (mx - mn)) % 6;
  else if (mx === g) h = (b - r) / (mx - mn) + 2;
  else h = (r - g) / (mx - mn) + 4;
  h = (h * 60 + 360) % 360;
  if (h < 14 || h >= 345) return 'red';
  if (h < 40) return 'orange';
  if (h < 70) return 'yellow';
  if (h < 165) return 'green';
  if (h < 200) return 'cyan';
  if (h < 258) return 'blue';
  if (h < 300) return 'purple';
  return 'pink';
}

/** 한 화면의 특징: 평균 밝기, 화면의 12% 이상을 차지한 색(비율, 소수 둘째 자리) */
export function frameFeatures(rgba: Uint8ClampedArray | Uint8Array): { b: number; c: Record<string, number> } {
  const n = rgba.length >> 2;
  const count: Record<string, number> = {};
  let lum = 0;
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    lum += (r * 77 + g * 150 + b * 29) >> 8;
    const k = colorOf(r, g, b);
    count[k] = (count[k] ?? 0) + 1;
  }
  const c: Record<string, number> = {};
  for (const [k, v] of Object.entries(count)) if (v / n >= 0.12) c[k] = Math.round((v / n) * 100) / 100;
  return { b: Math.round(lum / Math.max(1, n)), c };
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface CutOpts {
  /** 민감도 0~100(높을수록 작은 변화도 컷으로 본다) */
  sensitivity: number;
  /** 장면 최소 길이(프레임) */
  minFrames: number;
}
export const DEFAULT_CUT_OPTS: CutOpts = { sensitivity: 50, minFrames: 8 };

/**
 * 컷 찾기. d[i] = 프레임 i와 i-1의 차이(d[0] = 0). 프레임 i가 새 장면의 첫 프레임이면 i를 돌려준다.
 * 기준: 차이가 절대 하한을 넘고, 앞뒤 15프레임(자기 둘레 ±1 제외)의 가운데값보다 k배 이상 크며, ±2 안에서 가장 크다.
 * 카메라가 빠르게 움직이는 구간은 가운데값이 함께 커서 컷으로 잡히지 않는다.
 */
export function detectCuts(d: ArrayLike<number>, o: CutOpts = DEFAULT_CUT_OPTS): number[] {
  const s = Math.max(0, Math.min(100, o.sensitivity)) / 100;
  const k = 7 - 4.5 * s; // 7 ~ 2.5배
  const floor = 30 - 22 * s; // 30 ~ 8
  const W = 15;
  const cand: { i: number; v: number }[] = [];
  for (let i = 1; i < d.length; i++) {
    const v = d[i];
    if (v < floor) continue;
    let isMax = true;
    for (let j = Math.max(1, i - 2); j <= Math.min(d.length - 1, i + 2); j++) if (j !== i && d[j] > v) isMax = false;
    if (!isMax) continue;
    const around: number[] = [];
    for (let j = Math.max(1, i - W); j <= Math.min(d.length - 1, i + W); j++) if (Math.abs(j - i) > 1) around.push(d[j]);
    const m = median(around);
    if (v >= k * m + 2) cand.push({ i, v });
  }
  // 너무 가까운 컷은 큰 쪽만 남긴다
  const out: { i: number; v: number }[] = [];
  for (const c of cand) {
    const last = out[out.length - 1];
    if (last && c.i - last.i < o.minFrames) {
      if (c.v > last.v) out[out.length - 1] = c;
    } else out.push(c);
  }
  return out.map((c) => c.i).filter((i) => i >= o.minFrames || i === 0);
}

/** 컷 → 장면 구간 [시작, 끝) */
export function scenesOf(cuts: number[], frames: number): { from: number; to: number }[] {
  const pts = [0, ...cuts.filter((c) => c > 0 && c < frames), frames];
  const out: { from: number; to: number }[] = [];
  for (let i = 0; i + 1 < pts.length; i++) if (pts[i + 1] > pts[i]) out.push({ from: pts[i], to: pts[i + 1] });
  return out;
}

/**
 * 훑기 결과를 분석 자료로. diffs[i] = 프레임 i 차이, feats = 반초마다 특징(프레임 번호 포함).
 * 움직임 m = 그 표본이 맡는 반초 동안 차이의 평균(컷 프레임은 뺀다)
 */
export function buildAnalysis(timebase: number, diffs: number[], feats: { f: number; b: number; c: Record<string, number> }[], o: CutOpts = DEFAULT_CUT_OPTS): AssetAnalysis {
  const cuts = detectCuts(diffs, o);
  const cutSet = new Set(cuts);
  const half = Math.max(1, Math.round(timebase / 2));
  const samples: AnalysisSample[] = feats.map((ft) => {
    let s = 0, n = 0;
    for (let i = ft.f; i < Math.min(diffs.length, ft.f + half); i++) {
      if (i === 0 || cutSet.has(i)) continue;
      s += diffs[i]; n++;
    }
    return { f: ft.f, b: ft.b, m: n ? Math.round((s / n) * 10) / 10 : 0, c: ft.c };
  });
  return { v: 1, timebase, frames: diffs.length, d: diffs.map((x) => Math.round(x * 10)), cuts, sensitivity: o.sensitivity, samples };
}

/** 저장된 분석에서 민감도만 바꿔 컷을 다시 찾는다 */
export function recut(a: AssetAnalysis, o: CutOpts): number[] {
  return detectCuts(a.d.map((x) => x / 10), o);
}

export type ScanProgress = (done: number, total: number) => void;

/**
 * 브라우저: 영상의 모든 프레임(또는 그림 한 장)을 훑는다. 원본 파일을 읽고 바꾸지 않는다.
 * 프레임 번호 = 첫 타임스탬프 기준 시각 × timebase(반올림)
 */
export async function scanMedia(file: Blob, kind: 'video' | 'image', timebase: number, onProgress?: ScanProgress, signal?: AbortSignal): Promise<{ diffs: number[]; feats: { f: number; b: number; c: Record<string, number> }[] }> {
  const can = new OffscreenCanvas(SCAN_W, SCAN_H);
  const ctx = can.getContext('2d', { willReadFrequently: true })!;
  if (kind === 'image') {
    const bmp = await createImageBitmap(file);
    ctx.drawImage(bmp, 0, 0, SCAN_W, SCAN_H);
    bmp.close();
    const px = ctx.getImageData(0, 0, SCAN_W, SCAN_H).data;
    return { diffs: [0], feats: [{ f: 0, ...frameFeatures(px) }] };
  }
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error('이 영상은 읽을 수 없습니다.');
    const total = await input.computeDuration([track]);
    const t0 = await track.getFirstTimestamp();
    const sink = new CanvasSink(track, { width: SCAN_W, height: SCAN_H, fit: 'fill', poolSize: 2 });
    const diffs: number[] = [];
    const feats: { f: number; b: number; c: Record<string, number> }[] = [];
    const half = Math.max(1, Math.round(timebase / 2));
    let prev: Uint8Array | null = null;
    let nextSample = 0;
    for await (const wc of sink.canvases()) {
      if (signal?.aborted) throw new Error('취소했습니다.');
      const f = Math.max(0, Math.round((wc.timestamp - t0) * timebase));
      ctx.drawImage(wc.canvas, 0, 0);
      const px = ctx.getImageData(0, 0, SCAN_W, SCAN_H).data;
      const lum = toLuma(px);
      const d = prev ? frameDiff(prev, lum) : 0;
      // 프레임이 빠졌으면 같은 값으로 메운다(가변 프레임 영상)
      while (diffs.length < f) diffs.push(diffs.length ? 0 : 0);
      if (diffs.length === f) diffs.push(d);
      else diffs[f] = Math.max(diffs[f] ?? 0, d);
      if (f >= nextSample) {
        feats.push({ f, ...frameFeatures(px) });
        nextSample = f + half;
      }
      prev = lum;
      if (f % 30 === 0) onProgress?.(wc.timestamp - t0, total);
    }
    onProgress?.(total, total);
    return { diffs, feats };
  } finally {
    input.dispose();
  }
}
