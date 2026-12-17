/** 오디오 버퍼 풀기·컨텍스트. 소리 섞기(믹서·효과·크로스페이드)는 `engine/mix.ts` 한 곳에 있다. */
import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny';

let ctx: AudioContext | null = null;
export function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    try { ctx = new AudioContext({ latencyHint: 'interactive' }); } catch { ctx = null; }
  }
  return ctx;
}

const buffers = new Map<string, Promise<AudioBuffer | null>>();

/** 파일 전체 소리를 버퍼 하나로 푼다(긴 원본은 M5에서 구간 스트리밍으로 바꾼다). */
export function loadBuffer(key: string, file: File): Promise<AudioBuffer | null> {
  let p = buffers.get(key);
  if (!p) {
    p = (async () => {
      const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
      try {
        const track = await input.getPrimaryAudioTrack();
        if (!track || !(await track.canDecode())) return null;
        const chunks: { b: AudioBuffer; t: number }[] = [];
        for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) chunks.push({ b: buffer, t: timestamp });
        if (!chunks.length) return null;
        const sr = chunks[0].b.sampleRate;
        const ch = Math.max(...chunks.map((c) => c.b.numberOfChannels));
        const first = Math.min(0, chunks[0].t);
        const len = Math.max(...chunks.map((c) => Math.round((c.t - first) * sr) + c.b.length));
        const out = new AudioBuffer({ length: len, numberOfChannels: ch, sampleRate: sr });
        for (const c of chunks) {
          const off = Math.round((c.t - first) * sr);
          for (let i = 0; i < ch; i++) out.copyToChannel(c.b.getChannelData(Math.min(i, c.b.numberOfChannels - 1)), i, off);
        }
        return out;
      } catch (e) {
        console.warn('[audio] 풀기 실패', e);
        return null;
      } finally {
        input.dispose();
      }
    })();
    buffers.set(key, p);
  }
  return p;
}
