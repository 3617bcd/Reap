/** C1 전사 실행(창 쪽). 워커 하나를 두고 요청을 차례로 처리한다. */
import type { Transcript } from '@/model/types';
import type { TranscribeMessage, TranscribeRequest } from './transcribe.worker';
import { ASR_LANGS, asrModel } from './models';

export interface TranscribeOpts { model: string; lang: string; speakers: number; location?: 'app' | 'browser' }
export type Progress = { stage: 'decode' | 'load' | 'asr' | 'speakers'; p: number; note?: string };

let worker: Worker | null = null;
let chain: Promise<unknown> = Promise.resolve();

function getWorker() {
  if (!worker) worker = new Worker(new URL('./transcribe.worker.ts', import.meta.url), { type: 'module' });
  return worker;
}

export const STAGE_LABEL: Record<Progress['stage'], string> = { decode: '소리 읽는 중', load: '모델 여는 중', asr: '받아쓰는 중', speakers: '화자 나누는 중' };

type Result = { transcript: Transcript; stats: { audioSec: number; ms: number; chunks: number; threads: number } };

/**
 * 단계별로 이만큼 아무 소식이 없으면 멈춘 것으로 보고 워커를 새로 띄워 한 번 더 한다.
 * 받아쓰기는 조각(28초 이하) 하나 동안 소식이 없으므로 넉넉히 둔다.
 */
const STALL_MS: Record<Progress['stage'], number> = { decode: 90_000, load: 30_000, asr: 240_000, speakers: 120_000 };

function runOnce(req: TranscribeRequest, onProgress: (p: Progress) => void): Promise<Result | { stalled: Progress['stage'] }> {
  return new Promise((resolve, reject) => {
    const w = getWorker();
    let stage: Progress['stage'] = 'decode';
    let last = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - last > STALL_MS[stage]) {
        clearInterval(timer);
        w.terminate();
        worker = null;
        resolve({ stalled: stage });
      }
    }, 2000);
    let lastKey = '';
    w.onmessage = (e: MessageEvent<TranscribeMessage>) => {
      const d = e.data;
      if (d.type === 'progress') {
        // 같은 내용만 되풀이되는 소식은 진전으로 보지 않는다
        const key = `${d.stage}|${d.p.toFixed(3)}|${d.note ?? ''}`;
        if (key !== lastKey) { lastKey = key; last = Date.now(); }
        stage = d.stage;
        onProgress(d);
        return;
      }
      clearInterval(timer);
      if (d.type === 'done') resolve({ transcript: d.transcript, stats: d.stats });
      else reject(new Error(d.message));
    };
    w.onerror = (e) => { clearInterval(timer); worker = null; reject(new Error(e.message || '전사 워커 오류')); };
    w.postMessage(req);
  });
}

export function transcribeFile(file: Blob, o: TranscribeOpts, onProgress: (p: Progress) => void): Promise<Result> {
  const m = asrModel(o.model);
  const req: TranscribeRequest = { file, repo: m.repo, model: `whisper-${m.id}`, lang: o.lang, language: ASR_LANGS[o.lang] ?? 'korean', speakers: o.speakers, location: o.location ?? 'app' };
  const job = chain.then(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await runOnce(req, onProgress);
      if (!('stalled' in r)) return r;
      console.warn(`[transcribe] '${STAGE_LABEL[r.stalled]}' 단계에서 멈춰 다시 시도합니다`);
    }
    throw new Error('전사가 멈췄습니다. 앱을 다시 열고 한 번 더 해 보세요.');
  });
  chain = job.catch(() => undefined);
  return job;
}
