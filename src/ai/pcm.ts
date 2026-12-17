/** C1 전사용 소리 준비: 파일의 첫 오디오 트랙을 16 kHz 모노 Float32로 푼다(창·워커 공용, AudioBuffer 없이). */
import { ALL_FORMATS, AudioSampleSink, BlobSource, Input } from 'mediabunny';

export const PCM_RATE = 16000;

/** 낮은 대역 거르기(상자 평균) 후 선형 보간으로 16 kHz */
export function resampleMono(x: Float32Array, from: number, to = PCM_RATE): Float32Array {
  if (from === to) return x;
  const ratio = from / to;
  const n = Math.floor(x.length / ratio);
  const out = new Float32Array(n);
  const half = Math.max(0, Math.floor(ratio / 2));
  // 누적합으로 상자 평균
  const cs = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) cs[i + 1] = cs[i] + x[i];
  const avg = (c: number) => {
    const a = Math.max(0, c - half);
    const b = Math.min(x.length, c + half + 1);
    return (cs[b] - cs[a]) / (b - a);
  };
  for (let i = 0; i < n; i++) {
    const p = i * ratio;
    const k = Math.floor(p);
    const f = p - k;
    out[i] = avg(k) * (1 - f) + avg(Math.min(x.length - 1, k + 1)) * f;
  }
  return out;
}

export async function decodePcm16k(file: Blob, onProgress?: (sec: number, total: number) => void): Promise<Float32Array | null> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) return null;
    const total = await input.computeDuration();
    const sr = await track.getSampleRate();
    const parts: { t: number; x: Float32Array }[] = [];
    let len = 0;
    for await (const s of new AudioSampleSink(track).samples()) {
      const n = s.numberOfFrames;
      const mono = new Float32Array(n);
      const tmp = new Float32Array(n);
      for (let c = 0; c < s.numberOfChannels; c++) {
        s.copyTo(tmp, { planeIndex: c, format: 'f32-planar' });
        for (let i = 0; i < n; i++) mono[i] += tmp[i] / s.numberOfChannels;
      }
      parts.push({ t: s.timestamp, x: mono });
      len = Math.max(len, Math.round(Math.max(0, s.timestamp) * sr) + n);
      onProgress?.(s.timestamp, total);
      s.close();
    }
    const all = new Float32Array(len);
    for (const p of parts) all.set(p.x.subarray(0, Math.max(0, len - Math.round(Math.max(0, p.t) * sr))), Math.round(Math.max(0, p.t) * sr));
    return resampleMono(all, sr);
  } finally {
    input.dispose();
  }
}

/** 20 ms 창 RMS(dBFS) */
export function levelsDb(x: Float32Array, rate = PCM_RATE, winMs = 20): Float32Array {
  const w = Math.round((rate * winMs) / 1000);
  const n = Math.floor(x.length / w);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * w; j < (i + 1) * w; j++) s += x[j] * x[j];
    const r = Math.sqrt(s / w);
    out[i] = r <= 1e-6 ? -120 : 20 * Math.log10(r);
  }
  return out;
}

/**
 * 긴 소리를 maxSec 이하 조각으로 나눈다. 조각 끝은 [minSec, maxSec] 사이 가장 조용한 곳(말 중간을 자르지 않게).
 */
export function chunkAtQuiet(x: Float32Array, rate = PCM_RATE, minSec = 18, maxSec = 28): { a: number; b: number }[] {
  const lv = levelsDb(x, rate, 20);
  const per = rate / 50;
  const out: { a: number; b: number }[] = [];
  let a = 0;
  while (a < x.length) {
    if (x.length - a <= maxSec * rate) { out.push({ a, b: x.length }); break; }
    const lo = Math.floor((a + minSec * rate) / per);
    const hi = Math.floor((a + maxSec * rate) / per);
    // 200 ms 이동 평균이 가장 낮은 곳
    let best = lo;
    let bestV = Infinity;
    for (let i = lo; i <= hi && i + 10 < lv.length; i++) {
      let s = 0;
      for (let j = i - 5; j <= i + 5; j++) s += lv[Math.max(0, j)];
      if (s < bestV) { bestV = s; best = i; }
    }
    const b = Math.min(x.length, best * per);
    out.push({ a, b });
    a = b;
  }
  return out;
}
