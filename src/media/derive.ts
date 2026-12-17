import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Conversion, Input, Output, StreamTarget, WebMOutputFormat } from 'mediabunny';
import type { Asset } from '@/model/types';
import { opfsRemove, opfsWritable } from '@/storage/opfs';

export const THUMB_COUNT = 12;
export const PEAK_BUCKETS = 600;

async function canvasToDataUrl(c: HTMLCanvasElement | OffscreenCanvas): Promise<string> {
  if ('toDataURL' in c) return c.toDataURL('image/jpeg', 0.6);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.6 });
  return new Promise((res) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.readAsDataURL(blob);
  });
}

/** A5 썸네일 훑어보기용 프레임 12장(작은 JPEG). */
export async function makeThumbs(file: File, asset: Asset): Promise<string[]> {
  if (asset.kind === 'image') {
    const bmp = await createImageBitmap(file);
    const w = 160;
    const h = Math.max(1, Math.round((bmp.height / bmp.width) * w));
    const c = new OffscreenCanvas(w, h);
    c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    return [await canvasToDataUrl(c)];
  }
  if (asset.kind !== 'video') return [];
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return [];
    const w = 160;
    const dw = await track.getDisplayWidth();
    const dh = await track.getDisplayHeight();
    const sink = new CanvasSink(track, { width: w, height: Math.max(2, Math.round((dh / dw) * w / 2) * 2), fit: 'fill' });
    const start = await track.getFirstTimestamp();
    const dur = asset.info.durationSec;
    const times = Array.from({ length: THUMB_COUNT }, (_, i) => start + (dur * (i + 0.5)) / THUMB_COUNT);
    const out: string[] = [];
    for await (const wc of sink.canvasesAtTimestamps(times)) if (wc) out.push(await canvasToDataUrl(wc.canvas));
    return out;
  } finally {
    input.dispose();
  }
}

/** 파형: 구간마다 최대 진폭(0~1). */
export async function makePeaks(file: File, asset: Asset): Promise<number[]> {
  if (asset.kind === 'image') return [];
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) return [];
    const dur = Math.max(0.001, await input.computeDuration([track]));
    const peaks = new Array<number>(PEAK_BUCKETS).fill(0);
    const sink = new AudioBufferSink(track);
    for await (const { buffer, timestamp } of sink.buffers()) {
      const data = buffer.getChannelData(0);
      const step = Math.max(1, Math.floor(data.length / 256));
      for (let i = 0; i < data.length; i += step) {
        const t = timestamp + i / buffer.sampleRate;
        const b = Math.min(PEAK_BUCKETS - 1, Math.max(0, Math.floor((t / dur) * PEAK_BUCKETS)));
        const v = Math.abs(data[i]);
        if (v > peaks[b]) peaks[b] = v;
      }
    }
    return peaks.map((v) => Math.round(v * 1000) / 1000);
  } finally {
    input.dispose();
  }
}

export const proxyPath = (assetId: string) => `proxies/${assetId}.webm`;

/**
 * A7 프록시: 절반 크기(최대 가로 960) WebM(VP8 + Opus)을 OPFS에 스트리밍으로 쓴다.
 * 원본 전체를 메모리에 올리지 않는다.
 */
export async function makeProxy(file: File, asset: Asset, onProgress: (p: number) => void, signal?: AbortSignal) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const path = proxyPath(asset.id);
  const writable = await opfsWritable(path);
  const output = new Output({ format: new WebMOutputFormat(), target: new StreamTarget(writable) });
  const srcW = asset.info.width ?? 1280;
  const width = Math.min(960, Math.max(2, Math.round(srcW / 2 / 2) * 2));
  try {
    const conv = await Conversion.init({
      input,
      output,
      video: { width, fit: 'contain', codec: 'vp8', bitrate: 1_500_000, forceTranscode: true },
      audio: { codec: 'opus', bitrate: 96_000 },
      showWarnings: false,
    });
    if (!conv.isValid) throw new Error(conv.discardedTracks.map((t) => t.reason).join(', ') || '변환할 수 없음');
    conv.onProgress = (p) => onProgress(p);
    signal?.addEventListener('abort', () => void conv.cancel());
    await conv.execute();
    return { width, height: Math.round(((asset.info.height ?? 720) / srcW) * width / 2) * 2 };
  } catch (e) {
    await opfsRemove(path);
    throw e;
  } finally {
    input.dispose();
  }
}
