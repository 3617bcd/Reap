/// <reference lib="webworker" />
/** F8 음성 향상 워커: 원본 소리를 원래 샘플레이트·채널 그대로 풀어 잡음을 줄이고 WAV로 돌려준다. */
import { ALL_FORMATS, AudioSampleSink, BlobSource, Input } from 'mediabunny';
import { enhanceSpeech, encodeWav, type EnhanceOpts } from './denoise';

export interface DenoiseRequest { file: Blob; opts: EnhanceOpts }
export type DenoiseMessage =
  | { type: 'progress'; stage: 'decode' | 'process'; p: number }
  | { type: 'done'; wav: Blob; sampleRate: number; channels: number; seconds: number }
  | { type: 'error'; message: string };

const post = (m: DenoiseMessage) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent<DenoiseRequest>) => {
  const input = new Input({ source: new BlobSource(e.data.file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) throw new Error('이 파일의 소리를 읽을 수 없습니다.');
    const total = await input.computeDuration();
    const sr = await track.getSampleRate();
    const chN = Math.min(2, await track.getNumberOfChannels());
    const parts: { at: number; x: Float32Array[] }[] = [];
    let len = 0;
    for await (const s of new AudioSampleSink(track).samples()) {
      const n = s.numberOfFrames;
      const x = Array.from({ length: chN }, (_, c) => {
        const a = new Float32Array(n);
        s.copyTo(a, { planeIndex: Math.min(c, s.numberOfChannels - 1), format: 'f32-planar' });
        return a;
      });
      // 원본 처음(0초)부터 같은 자리에(전사·재생과 같은 기준)
      const at = Math.round(Math.max(0, s.timestamp) * sr);
      parts.push({ at, x });
      len = Math.max(len, at + n);
      post({ type: 'progress', stage: 'decode', p: total ? Math.min(1, s.timestamp / total) : 0 });
      s.close();
    }
    const chans = Array.from({ length: chN }, () => new Float32Array(len));
    for (const p of parts) p.x.forEach((a, c) => chans[c].set(a.subarray(0, Math.max(0, len - p.at)), p.at));
    const out = enhanceSpeech(chans, sr, e.data.opts, (p) => post({ type: 'progress', stage: 'process', p }));
    post({ type: 'done', wav: encodeWav(out, sr), sampleRate: sr, channels: chN, seconds: len / sr });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  } finally {
    input.dispose();
  }
};
