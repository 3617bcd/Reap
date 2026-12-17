/// <reference lib="webworker" />
/**
 * H6 내보내기 워커. 작업 하나를 받아 인코딩하고 OPFS 파일(또는 사용자가 고른 파일)에 바로 쓴다.
 * 작업마다 새 워커를 띄우고 끝나면 닫는다(디코더·캐시 메모리를 한 번에 놓는다).
 */
import { StreamTarget } from 'mediabunny';
import { encodeSequence, type EncodeJob } from './encode';

export type WorkerOut =
  | { kind: 'opfs'; path: string }
  | { kind: 'handle'; handle: FileSystemFileHandle };

export type ToWorker = { type: 'start'; job: EncodeJob; out: WorkerOut } | { type: 'cancel' };
export type FromWorker =
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; frames: number; seconds: number; bytes: number; videoCodec: string; audioCodec: string | null }
  | { type: 'error'; message: string; cancelled: boolean };

const ctrl = new AbortController();

async function opfsHandle(path: string) {
  const parts = path.split('/');
  const name = parts.pop()!;
  let dir = await navigator.storage.getDirectory();
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
  return dir.getFileHandle(name, { create: true });
}

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === 'cancel') { ctrl.abort(); return; }
  try {
    const handle = msg.out.kind === 'opfs' ? await opfsHandle(msg.out.path) : msg.out.handle;
    const writable = await handle.createWritable();
    let bytes = 0;
    const counting = new WritableStream<{ type: 'write'; data: Uint8Array; position: number }>({
      async write(chunk) {
        bytes = Math.max(bytes, chunk.position + chunk.data.byteLength);
        await writable.write({ type: 'write', data: chunk.data as Uint8Array<ArrayBuffer>, position: chunk.position });
      },
      async close() { await writable.close(); },
      async abort() { await writable.abort(); },
    });
    const r = await encodeSequence(msg.job, new StreamTarget(counting as WritableStream, { chunked: true }), (done, total) => post({ type: 'progress', done, total }), ctrl.signal);
    post({ type: 'done', ...r, bytes });
  } catch (err) {
    const cancelled = ctrl.signal.aborted;
    post({ type: 'error', message: cancelled ? '취소했습니다.' : err instanceof Error ? err.message : String(err), cancelled });
  }
};
