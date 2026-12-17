/**
 * F8 음성 향상(로컬, 모델 없음): 스펙트럼 잡음 줄이기 + 낮은 웅웅거림 거르기 + 말소리 대역 살리기 + 크기 맞추기.
 * 잡음 모양은 가장 조용한 15% 구간에서 잰다(말이 없는 틈에 잡음만 있다고 본다).
 * 결과는 새 오디오 파일(원본은 그대로)로 만든다.
 */

/** 제자리 FFT(기수 2). re·im 길이 = 2의 거듭제곱 */
export function fft(re: Float32Array, im: Float32Array, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

export interface EnhanceOpts {
  /** 잡음을 얼마나 줄이는가(dB, 6~30) */
  reduceDb: number;
  /** 80 Hz 아래 거르기 */
  highpass: boolean;
  /** 말소리 대역(약 3 kHz) 살짝 올리기 */
  presence: boolean;
  /** 말소리 크기를 -20 dBFS(RMS)로, 꼭대기는 -1 dBFS 아래로 */
  normalize: boolean;
}
export const DEFAULT_ENHANCE: EnhanceOpts = { reduceDb: 20, highpass: true, presence: true, normalize: true };

const N = 2048;
const HOP = N / 4;

function hannSqrt(n: number) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  return w;
}

/** 2차 필터(RBJ 쿡북) */
function biquad(x: Float32Array, b0: number, b1: number, b2: number, a1: number, a2: number) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = y;
    x[i] = y;
  }
}
export function highpass(x: Float32Array, rate: number, f0 = 80, q = Math.SQRT1_2) {
  const w = (2 * Math.PI * f0) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
  biquad(x, (1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, (-2 * c) / a0, (1 - al) / a0);
}
function peaking(x: Float32Array, rate: number, f0: number, gainDb: number, q: number) {
  const A = 10 ** (gainDb / 40), w = (2 * Math.PI * f0) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al / A;
  biquad(x, (1 + al * A) / a0, (-2 * c) / a0, (1 - al * A) / a0, (-2 * c) / a0, (1 - al / A) / a0);
}

/**
 * 채널들을 함께 분석(잡음 모양·이득은 채널 평균 파워로)해 같은 이득을 각 채널에 건다(좌우 상이 흔들리지 않게).
 * onProgress(0~1)
 */
export function enhanceSpeech(chans: Float32Array[], rate: number, o: EnhanceOpts = DEFAULT_ENHANCE, onProgress?: (p: number) => void): Float32Array[] {
  const len = chans[0]?.length ?? 0;
  if (!len) return chans.map((c) => c.slice());
  const work = chans.map((c) => c.slice());
  if (o.highpass) for (const c of work) highpass(c, rate);
  const win = hannSqrt(N);
  const nFrames = Math.max(1, Math.ceil((len + N) / HOP));
  const bins = N / 2 + 1;
  // 1단계: 프레임별 파워 스펙트럼(채널 평균)
  const power: Float32Array[] = [];
  const energy = new Float32Array(nFrames);
  const re = new Float32Array(N), im = new Float32Array(N);
  const frameAt = (c: Float32Array, f: number) => {
    const off = f * HOP - N;
    for (let i = 0; i < N; i++) {
      const k = off + i;
      re[i] = k >= 0 && k < len ? c[k] * win[i] : 0;
      im[i] = 0;
    }
  };
  for (let f = 0; f < nFrames; f++) {
    const p = new Float32Array(bins);
    for (const c of work) {
      frameAt(c, f);
      fft(re, im);
      for (let b = 0; b < bins; b++) p[b] += (re[b] * re[b] + im[b] * im[b]) / work.length;
    }
    power.push(p);
    let e = 0;
    for (let b = 0; b < bins; b++) e += p[b];
    energy[f] = e;
    if (f % 200 === 0) onProgress?.((0.45 * f) / nFrames);
  }
  // 잡음 모양: 에너지 하위 15%(최소 8프레임) 평균
  const order = Array.from(energy.keys()).filter((f) => energy[f] > 0).sort((a, b) => energy[a] - energy[b]);
  const quiet = order.slice(0, Math.max(8, Math.floor(order.length * 0.15)));
  const noise = new Float32Array(bins);
  for (const f of quiet) for (let b = 0; b < bins; b++) noise[b] += power[f][b] / quiet.length;
  // 2단계: 이득(위너 꼴, 시간 평활 파워·하한·주파수 평활·놓을 때 천천히)
  const floor = 10 ** (-Math.max(3, o.reduceDb) / 20);
  const smooth = new Float32Array(bins);
  const prevG = new Float32Array(bins).fill(1);
  const gains: Float32Array[] = [];
  for (let f = 0; f < nFrames; f++) {
    const p = power[f];
    const g = new Float32Array(bins);
    for (let b = 0; b < bins; b++) {
      smooth[b] = f === 0 ? p[b] : 0.7 * smooth[b] + 0.3 * p[b];
      const snr = smooth[b] / (noise[b] + 1e-12);
      let v = 1 - 2.2 / Math.max(snr, 1e-6);
      v = Math.max(floor, Math.min(1, v));
      g[b] = v;
    }
    // 주파수 평활(3칸)
    const gs = new Float32Array(bins);
    for (let b = 0; b < bins; b++) gs[b] = (g[Math.max(0, b - 1)] + 2 * g[b] + g[Math.min(bins - 1, b + 1)]) / 4;
    // 올라갈 때는 바로, 내려갈 때는 천천히(말끝이 잘려 들리지 않게)
    for (let b = 0; b < bins; b++) {
      const v = gs[b] >= prevG[b] ? gs[b] : 0.6 * prevG[b] + 0.4 * gs[b];
      prevG[b] = v;
      gs[b] = v;
    }
    gains.push(gs);
  }
  // 3단계: 각 채널에 이득을 걸어 되돌린다(겹쳐 더하기, √한 창 두 번 = 한 창, 75% 겹침 합 = 2)
  const out = work.map(() => new Float32Array(len));
  work.forEach((c, ci) => {
    const y = out[ci];
    for (let f = 0; f < nFrames; f++) {
      frameAt(c, f);
      fft(re, im);
      const g = gains[f];
      for (let b = 0; b < bins; b++) {
        re[b] *= g[b]; im[b] *= g[b];
        if (b > 0 && b < N / 2) { re[N - b] = re[b]; im[N - b] = -im[b]; }
      }
      fft(re, im, true);
      const off = f * HOP - N;
      for (let i = 0; i < N; i++) {
        const k = off + i;
        if (k >= 0 && k < len) y[k] += (re[i] * win[i]) / 2;
      }
      if (f % 200 === 0) onProgress?.(0.45 + (0.5 * (ci * nFrames + f)) / (nFrames * work.length));
    }
  });
  if (o.presence) for (const c of out) peaking(c, rate, 3000, 3, 1);
  if (o.normalize) normalizeSpeech(out, rate);
  onProgress?.(1);
  return out;
}

/** 말이 있는 곳(20 ms 창 중 큰 쪽 40%)의 RMS를 -20 dBFS로, 꼭대기는 -1 dBFS 아래로 */
export function normalizeSpeech(chans: Float32Array[], rate: number) {
  const win = Math.max(1, Math.round(rate * 0.02));
  const n = Math.floor(chans[0].length / win);
  const rms: number[] = [];
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const c of chans) for (let k = i * win; k < (i + 1) * win; k++) s += c[k] * c[k];
    rms.push(s / (win * chans.length));
  }
  const loud = [...rms].sort((a, b) => b - a).slice(0, Math.max(1, Math.floor(n * 0.4)));
  const level = Math.sqrt(loud.reduce((a, b) => a + b, 0) / loud.length);
  if (level <= 1e-6) return;
  let g = 10 ** (-20 / 20) / level;
  let peak = 0;
  for (const c of chans) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  const maxPeak = 10 ** (-1 / 20);
  if (peak * g > maxPeak) g = maxPeak / peak;
  for (const c of chans) for (let i = 0; i < c.length; i++) c[i] *= g;
}

/** 16비트 PCM WAV */
export function encodeWav(chans: Float32Array[], rate: number): Blob {
  const ch = chans.length, n = chans[0]?.length ?? 0;
  const buf = new ArrayBuffer(44 + n * ch * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * ch * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { v.setInt16(o, Math.max(-1, Math.min(1, chans[c][i])) * 32767, true); o += 2; }
  return new Blob([buf], { type: 'audio/wav' });
}

/** 깨끗한 기준이 있을 때 신호 대 잡음비(dB): 결과 = a·기준 + 나머지로 보고 a·기준과 나머지의 파워 비 */
export function snrAgainst(clean: Float32Array, x: Float32Array): number {
  let cx = 0, cc = 0;
  const n = Math.min(clean.length, x.length);
  for (let i = 0; i < n; i++) { cx += clean[i] * x[i]; cc += clean[i] * clean[i]; }
  const a = cc ? cx / cc : 0;
  let ps = 0, pn = 0;
  for (let i = 0; i < n; i++) { const s = a * clean[i]; ps += s * s; const r = x[i] - s; pn += r * r; }
  return 10 * Math.log10((ps + 1e-12) / (pn + 1e-12));
}
