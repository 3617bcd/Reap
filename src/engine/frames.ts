/**
 * 디코더 풀과 프레임 캐시.
 * 원본(또는 프록시) 파일마다 리더 하나를 두고, 오름차순 요청은 하나의 디코딩 흐름으로 이어서 처리한다
 * (같은 패킷을 두 번 풀지 않음). 순서가 거꾸로 가거나 멀리 뛰면 흐름을 새로 연다.
 */
import { ALL_FORMATS, BlobSource, CanvasSink, Input, type InputVideoTrack } from 'mediabunny';

export type FrameImage = HTMLCanvasElement | OffscreenCanvas;

// ---------- 프레임 캐시(LRU, 바이트 한도) ----------
const CACHE_BYTES = 512 * 1024 * 1024;
const cache = new Map<string, { img: FrameImage; bytes: number }>();
let cacheBytes = 0;

function cacheGet(key: string) {
  const e = cache.get(key);
  if (!e) return undefined;
  cache.delete(key);
  cache.set(key, e);
  return e.img;
}
function cachePut(key: string, img: FrameImage) {
  const bytes = img.width * img.height * 4;
  const old = cache.get(key);
  if (old) { cacheBytes -= old.bytes; cache.delete(key); }
  cache.set(key, { img, bytes });
  cacheBytes += bytes;
  for (const [k, v] of cache) {
    if (cacheBytes <= CACHE_BYTES) break;
    cache.delete(k);
    cacheBytes -= v.bytes;
  }
}
export const cacheStats = () => ({ entries: cache.size, bytes: cacheBytes });

/** 타임스탬프를 밀어 넣는 비동기 반복자 */
class Feed implements AsyncIterable<number> {
  private q: number[] = [];
  private wake: (() => void) | null = null;
  closed = false;
  push(t: number) { this.q.push(t); this.wake?.(); }
  close() { this.closed = true; this.wake?.(); }
  async *[Symbol.asyncIterator]() {
    while (true) {
      if (this.q.length) { yield this.q.shift()!; continue; }
      if (this.closed) return;
      await new Promise<void>((r) => { this.wake = r; });
      this.wake = null;
    }
  }
}

interface Stream { feed: Feed; last: number; pending: { frame: number; resolve: (img: FrameImage | null) => void }[] }

/**
 * 파일 하나를 읽는 리더. width는 디코딩 크기(표시 품질에 맞춰 줄인다).
 * 디코더는 다음 프레임이 풀려야 앞 프레임을 내주므로, 요청할 때 한 프레임 뒤를 함께 넣고
 * 잠시(IDLE_MS) 새 요청이 없으면 흐름을 비워(flush) 남은 프레임을 받는다.
 */
const IDLE_MS = 120;
class Reader {
  private ready: Promise<{ sink: CanvasSink; first: number } | null>;
  private stream: Stream | null = null;
  private inflight = new Map<number, Promise<FrameImage | null>>();
  private idle: ReturnType<typeof setTimeout> | null = null;
  constructor(private key: string, file: File, private rate: number, width: number) {
    this.ready = (async () => {
      const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
      const track: InputVideoTrack | null = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) return null;
      const dw = await track.getDisplayWidth();
      const dh = await track.getDisplayHeight();
      const w = Math.min(dw, width);
      const h = Math.max(2, Math.round((dh / dw) * w / 2) * 2);
      return { sink: new CanvasSink(track, { width: w, height: h, fit: 'fill' }), first: await track.getFirstTimestamp() };
    })().catch((e) => { console.warn('[engine] 리더 실패', e); return null; });
  }

  peek(frame: number): FrameImage | undefined {
    return cacheGet(`${this.key}|${frame}`);
  }

  get(frame: number): Promise<FrameImage | null> {
    const hit = this.peek(frame);
    if (hit) return Promise.resolve(hit);
    const p = this.inflight.get(frame) ?? this.enqueue(frame);
    // 한 프레임 뒤를 넣어 두면 이 프레임이 바로 나온다(다음 요청에도 쓰인다)
    if (!this.inflight.has(frame + 1) && !this.peek(frame + 1)) void this.enqueue(frame + 1);
    return p;
  }

  private enqueue(frame: number): Promise<FrameImage | null> {
    const p = this.request(frame).then((img) => {
      this.inflight.delete(frame);
      if (img) cachePut(`${this.key}|${frame}`, img);
      return img;
    });
    this.inflight.set(frame, p);
    return p;
  }

  private async request(frame: number): Promise<FrameImage | null> {
    const r = await this.ready;
    if (!r) return null;
    const ts = r.first + (frame + 0.5) / this.rate;
    // 오름차순이고 2초 안쪽이면 지금 흐름에 붙인다
    if (!this.stream || this.stream.feed.closed || ts <= this.stream.last || ts - this.stream.last > 2) this.open(r.sink);
    const s = this.stream!;
    s.last = ts;
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => { if (this.stream === s && s.pending.length) s.feed.close(); }, IDLE_MS);
    return new Promise((resolve) => {
      s.pending.push({ frame, resolve });
      s.feed.push(ts);
    });
  }

  private open(sink: CanvasSink) {
    this.stream?.feed.close();
    const s: Stream = { feed: new Feed(), last: -Infinity, pending: [] };
    this.stream = s;
    void (async () => {
      try {
        for await (const wc of sink.canvasesAtTimestamps(s.feed)) {
          const p = s.pending.shift();
          p?.resolve(wc ? (wc.canvas as FrameImage) : null);
        }
      } catch (e) {
        console.warn('[engine] 디코딩 실패', e);
      } finally {
        for (const p of s.pending.splice(0)) p.resolve(null);
      }
    })();
  }
}

const readers = new Map<string, Reader>();

/** 리더를 하나만 만들어 나눠 쓴다. key = 자산·파일 종류·디코딩 폭 */
export function readerFor(assetId: string, file: File, kind: 'proxy' | 'original', rate: number, width: number): Reader {
  const key = `${assetId}|${kind}|${file.size}|${file.lastModified}|${width}`;
  let r = readers.get(key);
  if (!r) {
    r = new Reader(key, file, rate, width);
    readers.set(key, r);
  }
  return r;
}

// ---------- 정지 화상 ----------
const bitmaps = new Map<string, Promise<ImageBitmap | null>>();
const bitmapReady = new Map<string, ImageBitmap>();
export function bitmapFor(assetId: string, file: File): { ready?: ImageBitmap; promise: Promise<ImageBitmap | null> } {
  const key = `${assetId}|${file.size}|${file.lastModified}`;
  let p = bitmaps.get(key);
  if (!p) {
    p = createImageBitmap(file).then((b) => { bitmapReady.set(key, b); return b; }).catch(() => null);
    bitmaps.set(key, p);
  }
  return { ready: bitmapReady.get(key), promise: p };
}
