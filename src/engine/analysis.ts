/**
 * M5 소리 분석(순수 함수, 창·워커·테스트 공용).
 * F6 파형 맞추기: 두 소리의 세기 변화(포락선)를 FFT 상호상관[두 신호를 밀어 가며 겹치는 정도를 한 번에 계산]으로 비교해 어긋난 시간을 찾는다.
 * F7 음악 길이 맞추기: 박자를 찾아 앞부분과 뒷부분을 박자 위치에서 이어 원하는 길이로 만든다.
 */

/** 채널 평균(모노) */
export function mono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const n = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) out[i] += c[i] / channels.length;
  return out;
}

/** 세기 포락선: hop 표본마다 절댓값 평균(rate = sampleRate / hop 개/초) */
export function envelope(x: Float32Array, sampleRate: number, rate = 1000): { env: Float32Array; rate: number } {
  const hop = Math.max(1, Math.round(sampleRate / rate));
  const n = Math.floor(x.length / hop);
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) s += Math.abs(x[j]);
    env[i] = s / hop;
  }
  return { env, rate: sampleRate / hop };
}

/** 시작점 강조(세기가 오르는 정도, 내려가는 쪽은 0). 녹음 장비 차이(이득·EQ)에 덜 흔들린다 */
export function onsetCurve(env: Float32Array, smooth = 1): Float32Array {
  const out = new Float32Array(env.length);
  const sm = smooth > 1 ? env.map((_, i) => { let s = 0; let k = 0; for (let j = Math.max(0, i - smooth + 1); j <= i; j++) { s += env[j]; k++; } return s / k; }) : env;
  const lg = sm.map((v) => Math.log(1e-4 + v));
  for (let i = 1; i < env.length; i++) out[i] = Math.max(0, lg[i] - lg[i - 1]);
  return out;
}

/** 제자리 FFT(길이 2의 거듭제곱) */
export function fft(re: Float64Array, im: Float64Array, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang); const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1; let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar; im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar; im[i + k] += ai;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

const normalize = (x: Float32Array) => {
  let m = 0;
  for (const v of x) m += v;
  m /= x.length || 1;
  let e = 0;
  const out = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) { out[i] = x[i] - m; e += out[i] ** 2; }
  const s = Math.sqrt(e) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= s;
  return out;
};

/**
 * 상호상관 r[lag] = Σ a[i]·b[i + lag]. 가장 큰 lag(b가 a보다 lag만큼 늦게 같은 소리를 냄)와 신뢰도(0~1)를 돌려준다.
 * maxLag(표본)를 넘는 어긋남은 보지 않는다.
 */
export function bestLag(a: Float32Array, b: Float32Array, maxLag: number): { lag: number; score: number; z: number } {
  const A = normalize(a); const B = normalize(b);
  let n = 1;
  while (n < A.length + B.length) n <<= 1;
  const ar = new Float64Array(n); const ai = new Float64Array(n);
  const br = new Float64Array(n); const bi = new Float64Array(n);
  ar.set(A); br.set(B);
  fft(ar, ai); fft(br, bi);
  // conj(A)·B → 역변환 = Σ a[i] b[i + lag]
  for (let i = 0; i < n; i++) {
    const r = ar[i] * br[i] + ai[i] * bi[i];
    const im = ar[i] * bi[i] - ai[i] * br[i];
    ar[i] = r; ai[i] = im;
  }
  fft(ar, ai, true);
  let best = -Infinity; let lag = 0;
  let sum = 0; let sq = 0; let cnt = 0;
  // 순환 상관이라 n/2를 넘는 어긋남은 반대쪽 어긋남과 같은 칸을 다시 읽는다(짧은 소리에서 가짜 봉우리).
  // 봉우리는 실제로 있을 수 있는 범위(a 길이 - 1 ~ b 길이 - 1, n/2 안)에서만 고르고, 신뢰도 통계는 예전처럼 넓게 본다
  const lo = -Math.min(maxLag, A.length - 1, (n >> 1) - 1);
  const hi = Math.min(maxLag, B.length - 1, (n >> 1) - 1);
  for (let l = -maxLag; l <= maxLag; l++) {
    const v = ar[(l + n) % n];
    sum += v; sq += v * v; cnt++;
    if (l >= lo && l <= hi && v > best) { best = v; lag = l; }
  }
  // 신뢰도 = 봉우리가 나머지 값들보다 얼마나 두드러지는가(표준편차 배수 z를 0~1로)
  const mean = sum / cnt;
  const sd = Math.sqrt(Math.max(1e-12, sq / cnt - mean * mean));
  const z = (best - mean) / sd;
  // 이웃 세 점 포물선으로 표본 사이 위치를 다듬는다
  const at = (l: number) => ar[(l + n) % n];
  const y0 = at(lag - 1); const y1 = at(lag); const y2 = at(lag + 1);
  const den = y0 - 2 * y1 + y2;
  const frac = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0;
  return { lag: lag + frac, score: Math.max(0, Math.min(1, (z - 6) / 14)), z };
}

/**
 * F6 두 소리의 어긋남(초). 결과 offset > 0이면 b의 같은 소리가 b 안에서 offset초 늦게 나온다
 * (= a 시작에 맞추려면 b 클립을 offset초 앞당긴다).
 */
export function findOffset(a: { channels: Float32Array[]; sampleRate: number }, b: { channels: Float32Array[]; sampleRate: number }, maxSec = 30): { offset: number; score: number; z: number } {
  const ea = envelope(mono(a.channels), a.sampleRate, 1000);
  const eb = envelope(mono(b.channels), b.sampleRate, 1000);
  const oa = onsetCurve(ea.env); const ob = onsetCurve(eb.env);
  const { lag, score, z } = bestLag(oa, ob, Math.min(Math.round(maxSec * ea.rate), oa.length + ob.length));
  return { offset: lag / ea.rate, score, z };
}

// ---------------- F7 박자·길이 맞추기 ----------------

/** 박자 길이(초): 시작점 곡선의 자기상관이 가장 큰 간격(분당 60~180박) */
export function beatPeriod(onset: Float32Array, rate: number): number {
  const lo = Math.round((60 / 180) * rate); const hi = Math.round((60 / 60) * rate);
  const x = normalize(onset);
  const ac = (l: number) => { let s = 0; for (let i = 0; i + l < x.length; i++) s += x[i] * x[i + l]; return s; };
  let best = -Infinity; let per = lo;
  for (let l = lo; l <= hi; l++) {
    // 두 배 간격도 같이 맞으면 더 믿는다
    const s = ac(l) + 0.5 * ac(2 * l);
    if (s > best) { best = s; per = l; }
  }
  // 절반 간격도 거의 같은 만큼 맞으면 빠른 쪽(마디 강세를 박자로 잘못 잡지 않게)
  while (Math.round(per / 2) >= lo && ac(Math.round(per / 2)) >= 0.4 * ac(per)) per = Math.round(per / 2);
  return per / rate;
}

/** 박자 위치(초): 주기 per로 위상을 맞춘 격자 */
export function beatGrid(onset: Float32Array, rate: number, per: number): number[] {
  const p = per * rate;
  let bestPh = 0; let best = -Infinity;
  for (let ph = 0; ph < p; ph++) {
    let s = 0;
    for (let t = ph; t < onset.length; t += p) s += onset[Math.round(t)] ?? 0;
    if (s > best) { best = s; bestPh = ph; }
  }
  const out: number[] = [];
  for (let t = bestPh; t < onset.length; t += p) out.push(t / rate);
  return out;
}

export interface RemixPlan {
  /** 원본에서 쓸 두 구간(초): [0, a)와 [b, 끝). 이으면 target초 */
  a: number;
  b: number;
  bpm: number;
  beats: number[];
}

/**
 * F7 음악을 target초로: 앞 [0, a) + 뒤 [b, 끝). b = a + (끝 − target)이라 길이는 정확히 target이다.
 * a는 박자 위치 중에서 b도 박자에 가깝고(위상 일치) 두 지점 소리 세기가 비슷한 곳을 고른다.
 * 줄이기(b > a)와 늘이기(b < a, 일부 반복) 모두 된다. 늘이기는 원본 길이의 두 배까지.
 */
export function planRemix(channels: Float32Array[], sampleRate: number, target: number, minEdge = 1): RemixPlan | null {
  const x = mono(channels);
  const total = x.length / sampleRate;
  if (target <= 0 || target > total * 2 - minEdge * 2 || Math.abs(target - total) < 1e-3) return null;
  const { env, rate } = envelope(x, sampleRate, 100);
  const on = onsetCurve(env, 4);
  const per = beatPeriod(on, rate);
  const beats = beatGrid(on, rate, per);
  const shift = total - target;
  const loud = (t: number) => {
    const i0 = Math.max(0, Math.floor((t - per) * rate)); const i1 = Math.min(env.length, Math.ceil((t + per) * rate));
    let s = 0;
    for (let i = i0; i < i1; i++) s += env[i];
    return s / Math.max(1, i1 - i0);
  };
  const mean = env.reduce((s, v) => s + v, 0) / (env.length || 1) || 1;
  let best: { a: number; b: number; cost: number } | null = null;
  for (const a of beats) {
    const b = a + shift;
    if (a < minEdge || b < minEdge || a > total - minEdge || b > total - minEdge) continue;
    const ph = Math.abs(shift / per - Math.round(shift / per)); // 0 = b도 박자 위
    const cost = ph * 4 + Math.abs(loud(a) - loud(b)) / mean + Math.abs(a / total - 0.5) * 0.2;
    if (!best || cost < best.cost) best = { a, b, cost };
  }
  if (!best) return null;
  return { a: best.a, b: best.b, bpm: 60 / per, beats };
}
