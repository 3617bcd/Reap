/**
 * C1 화자 구분(로컬, 모델 없음): 문장마다 소리 특징(멜 대역 로그 에너지 평균·표준편차 + 기본 주파수)을 뽑아
 * k-평균으로 묶는다. 화자 수를 주지 않으면 1~4개 중 실루엣 점수가 가장 좋은 수를 고른다.
 * 녹음 조건이 같은 두세 사람 대화에 맞춘 단순한 방법이다(겹쳐 말하기·같은 목소리 결은 못 가린다).
 */
import { fft } from '@/engine/analysis';

const SR = 16000;
const WIN = 512;
const HOP = 160;
const BANDS = 24;

let melBank: { lo: number; mid: number; hi: number }[] | null = null;
function bank() {
  if (melBank) return melBank;
  const mel = (f: number) => 2595 * Math.log10(1 + f / 700);
  const inv = (m: number) => 700 * (10 ** (m / 2595) - 1);
  const lo = mel(80);
  const hi = mel(7600);
  const pts = Array.from({ length: BANDS + 2 }, (_, i) => Math.round((inv(lo + ((hi - lo) * i) / (BANDS + 1)) / SR) * WIN));
  melBank = Array.from({ length: BANDS }, (_, i) => ({ lo: pts[i], mid: pts[i + 1], hi: pts[i + 2] }));
  return melBank;
}

const hann = Float64Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WIN - 1)));

/** 기본 주파수(Hz) 추정: 자기상관 최댓값(70~400 Hz). 무성이면 0 */
function pitch(x: Float32Array, a: number): number {
  const n = 640;
  if (a + n > x.length) return 0;
  let e = 0;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[a + i];
  mean /= n;
  for (let i = 0; i < n; i++) e += (x[a + i] - mean) ** 2;
  if (e < 1e-4) return 0;
  let best = 0;
  let bestK = 0;
  // 겹친 길이로 나눈 자기상관(짧은 지연이 유리해지는 치우침을 없앤다)
  for (let k = Math.floor(SR / 400); k <= Math.floor(SR / 70); k++) {
    let c = 0;
    for (let i = 0; i + k < n; i++) c += (x[a + i] - mean) * (x[a + i + k] - mean);
    c /= n - k;
    if (c > best) { best = c; bestK = k; }
  }
  return bestK && best > (0.3 * e) / n ? SR / bestK : 0;
}

/** 구간 [t0, t1) 샘플의 특징 벡터. 소리가 너무 적으면 null */
export function segmentFeatures(x: Float32Array, t0: number, t1: number): number[] | null {
  const b = bank();
  const frames: number[][] = [];
  const energies: number[] = [];
  const re = new Float64Array(WIN);
  const im = new Float64Array(WIN);
  for (let a = Math.max(0, t0); a + WIN <= Math.min(x.length, t1); a += HOP) {
    let e = 0;
    for (let i = 0; i < WIN; i++) { re[i] = x[a + i] * hann[i]; im[i] = 0; e += x[a + i] * x[a + i]; }
    energies.push(e);
    fft(re, im);
    const pow = (k: number) => re[k] * re[k] + im[k] * im[k];
    frames.push(b.map((f) => {
      let s = 0;
      for (let k = f.lo; k < f.hi; k++) s += pow(k) * (k < f.mid ? (k - f.lo) / Math.max(1, f.mid - f.lo) : (f.hi - k) / Math.max(1, f.hi - f.mid));
      return Math.log(s + 1e-9);
    }));
  }
  if (frames.length < 10) return null;
  // 큰 소리 쪽 절반(말소리)만 쓴다
  const order = energies.map((e, i) => [e, i] as const).sort((p, q) => q[0] - p[0]);
  const keep = order.slice(0, Math.max(5, Math.floor(order.length / 2))).map(([, i]) => frames[i]);
  const mean = Array.from({ length: BANDS }, (_, k) => keep.reduce((s, f) => s + f[k], 0) / keep.length);
  // 전체 크기(마이크 거리)에 덜 휘둘리게 평균을 뺀 모양만 쓴다
  const avg = mean.reduce((s, v) => s + v, 0) / BANDS;
  const shape = mean.map((v) => v - avg);
  const sd = Array.from({ length: BANDS }, (_, k) => Math.sqrt(keep.reduce((s, f) => s + (f[k] - mean[k]) ** 2, 0) / keep.length));
  const f0s: number[] = [];
  for (let a = Math.max(0, t0); a + 640 <= Math.min(x.length, t1); a += 1600) { const p = pitch(x, a); if (p) f0s.push(p); }
  f0s.sort((p, q) => p - q);
  const f0 = f0s.length ? Math.log(f0s[f0s.length >> 1]) : 0;
  return [...shape, ...sd.map((v) => v * 0.5), f0 * 6];
}

const dist = (a: number[], b: number[]) => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s); };

/** k-평균(k-means++ 시작점, 결정적 난수) */
export function kmeans(xs: number[][], k: number, iters = 50, seed = 7): number[] {
  if (k <= 1 || xs.length <= k) return xs.map((_, i) => (k <= 1 ? 0 : i));
  let r = seed;
  const rnd = () => { r = (Math.imul(r, 1103515245) + 12345) >>> 0; return r / 2 ** 32; };
  const cs: number[][] = [xs[Math.floor(rnd() * xs.length)]];
  while (cs.length < k) {
    const d = xs.map((x) => Math.min(...cs.map((c) => dist(x, c))) ** 2);
    const tot = d.reduce((s, v) => s + v, 0);
    let t = rnd() * tot;
    let pick = 0;
    for (; pick < d.length - 1 && t > d[pick]; pick++) t -= d[pick];
    cs.push(xs[pick]);
  }
  let lab = xs.map(() => 0);
  for (let it = 0; it < iters; it++) {
    const next = xs.map((x) => { let bi = 0; let bd = Infinity; cs.forEach((c, i) => { const dd = dist(x, c); if (dd < bd) { bd = dd; bi = i; } }); return bi; });
    const same = next.every((v, i) => v === lab[i]);
    lab = next;
    for (let c = 0; c < k; c++) {
      const m = xs.filter((_, i) => lab[i] === c);
      if (m.length) cs[c] = m[0].map((_, d) => m.reduce((s, v) => s + v[d], 0) / m.length);
    }
    if (same && it > 0) break;
  }
  return lab;
}

export function silhouette(xs: number[][], lab: number[]): number {
  const k = Math.max(...lab) + 1;
  if (k < 2) return 0;
  let tot = 0;
  for (let i = 0; i < xs.length; i++) {
    const per = Array.from({ length: k }, () => ({ s: 0, n: 0 }));
    for (let j = 0; j < xs.length; j++) if (j !== i) { per[lab[j]].s += dist(xs[i], xs[j]); per[lab[j]].n++; }
    const a = per[lab[i]].n ? per[lab[i]].s / per[lab[i]].n : 0;
    const b = Math.min(...per.filter((_, c) => c !== lab[i] && per[c].n).map((p) => p.s / p.n));
    tot += Number.isFinite(b) ? (b - a) / Math.max(a, b, 1e-9) : 0;
  }
  return tot / xs.length;
}

/** 특징을 차원마다 표준화 */
function zscore(xs: number[][]): number[][] {
  const d = xs[0].length;
  const mu = Array.from({ length: d }, (_, k) => xs.reduce((s, x) => s + x[k], 0) / xs.length);
  const sd = Array.from({ length: d }, (_, k) => Math.sqrt(xs.reduce((s, x) => s + (x[k] - mu[k]) ** 2, 0) / xs.length) || 1);
  return xs.map((x) => x.map((v, k) => (v - mu[k]) / sd[k]));
}

/**
 * 구간마다 화자 번호. speakers = 0이면 자동(1~4). 특징을 못 뽑은 짧은 구간은 앞(없으면 뒤) 구간 화자를 따른다.
 * 번호는 처음 말한 순서대로 0, 1, 2…
 */
export function diarize(x: Float32Array, spans: { t0: number; t1: number }[], speakers = 0): number[] {
  const feats = spans.map((s) => segmentFeatures(x, s.t0, s.t1));
  const idx = feats.map((f, i) => (f ? i : -1)).filter((i) => i >= 0);
  const out = spans.map(() => -1);
  if (idx.length) {
    const xs = zscore(idx.map((i) => feats[i]!));
    let lab: number[];
    if (speakers > 0) lab = kmeans(xs, Math.min(speakers, xs.length));
    else {
      lab = xs.map(() => 0);
      let best = 0.12; // 이보다 덜 갈리면 한 사람
      for (let k = 2; k <= Math.min(4, xs.length - 1); k++) {
        const l = kmeans(xs, k);
        const s = silhouette(xs, l) - (k - 2) * 0.1;
        if (s > best) { best = s; lab = l; }
      }
    }
    idx.forEach((i, j) => { out[i] = lab[j]; });
  }
  for (let i = 0; i < out.length; i++) if (out[i] < 0) out[i] = i > 0 ? out[i - 1] : -1;
  for (let i = out.length - 1; i >= 0; i--) if (out[i] < 0) out[i] = i + 1 < out.length ? out[i + 1] : 0;
  // 처음 나온 순서대로 번호를 다시 붙인다
  const map = new Map<number, number>();
  return out.map((v) => { if (!map.has(v)) map.set(v, map.size); return map.get(v)!; });
}
