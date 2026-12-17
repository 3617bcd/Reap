/** 워커 하나로 인코딩 작업 하나를 돌린다. 취소는 cancel(). */
import type { EncodeJob } from './encode';
import type { FromWorker, ToWorker, WorkerOut } from './export.worker';

export interface WorkerRun {
  done: Promise<Extract<FromWorker, { type: 'done' }>>;
  cancel: () => void;
}

export function runEncodeWorker(job: EncodeJob, out: WorkerOut, onProgress: (done: number, total: number) => void): WorkerRun {
  const w = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
  let cancel = () => {};
  const done = new Promise<Extract<FromWorker, { type: 'done' }>>((resolve, reject) => {
    w.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === 'progress') onProgress(m.done, m.total);
      else if (m.type === 'done') { w.terminate(); resolve(m); }
      else { w.terminate(); reject(Object.assign(new Error(m.message), { cancelled: m.cancelled })); }
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || '워커 오류')); };
    cancel = () => w.postMessage({ type: 'cancel' } satisfies ToWorker);
  });
  w.postMessage({ type: 'start', job, out } satisfies ToWorker);
  return { done, cancel };
}
