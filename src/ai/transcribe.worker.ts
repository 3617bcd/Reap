/// <reference lib="webworker" />
/**
 * C1 로컬 전사 워커: 파일 소리를 16 kHz 모노로 풀고, 조용한 곳에서 28초 이하로 나눠 Whisper(ONNX, WebAssembly)로
 * 단어 시각까지 받아쓴 뒤 문장으로 나누고 화자를 구분한다. 모델·실행기 파일은 같은 컴퓨터(`/models`·`/ort`)에서 읽는다.
 */
import { env, pipeline } from '@huggingface/transformers';
import { chunkAtQuiet, decodePcm16k, levelsDb } from './pcm';
import { diarize } from './diarize';
import { segmentWords } from '@/model/transcript';
import type { Transcript, TranscriptWord } from '@/model/types';

export type TranscribeRequest = { file: Blob; repo: string; model: string; lang: string; language: string; speakers: number; location?: 'app' | 'browser' };
export type TranscribeMessage =
  | { type: 'progress'; stage: 'decode' | 'load' | 'asr' | 'speakers'; p: number; note?: string }
  | { type: 'done'; transcript: Transcript; stats: { audioSec: number; ms: number; chunks: number; threads: number } }
  | { type: 'error'; message: string };

env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = '/models/';
// 모델은 같은 컴퓨터 서버에서 바로 읽는다. 브라우저 캐시에 넣는 과정이 큰 파일 받기를 멈추게 하는 일이 있어 끈다
env.useBrowserCache = false;
const wasm = env.backends.onnx.wasm!;
wasm.wasmPaths = '/ort/';
const threads = (self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
wasm.numThreads = threads;

const post = (m: TranscribeMessage) => (self as unknown as Worker).postMessage(m);

type Asr = (x: Float32Array, o: Record<string, unknown>) => Promise<{ text: string; chunks?: { text: string; timestamp: [number, number | null] }[] }>;
const loaded = new Map<string, Promise<Asr>>();

self.onmessage = async (e: MessageEvent<TranscribeRequest>) => {
  const req = e.data;
  const t0 = performance.now();
  // J5 모델 파일 위치: 앱 폴더(/models, 인터넷 안 씀) 또는 브라우저 저장소(처음에 인터넷에서 받아 둠)
  const remote = req.location === 'browser';
  env.allowLocalModels = !remote;
  env.allowRemoteModels = remote;
  env.useBrowserCache = remote;
  try {
    post({ type: 'progress', stage: 'decode', p: 0 });
    const pcm = await decodePcm16k(req.file, (s, tot) => post({ type: 'progress', stage: 'decode', p: tot ? Math.min(1, s / tot) : 0 }));
    if (!pcm || !pcm.length) throw new Error('소리 트랙을 읽지 못했습니다.');
    post({ type: 'progress', stage: 'load', p: 0 });
    let asrP = loaded.get(req.repo);
    let lastMb = -1;
    let filesDone = 0;
    if (!asrP) {
      asrP = pipeline('automatic-speech-recognition', req.repo, {
        dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
        device: 'wasm',
        progress_callback: (x: { status: string; loaded?: number; total?: number; file?: string }) => {
          // 전체 받기(바이트)는 1 MB마다, 파일 하나 끝·준비 완료는 바로 알린다
          if (x.status === 'progress_total' && x.total) {
            const mb = Math.floor((x.loaded ?? 0) / 1e6);
            if (mb !== lastMb) { lastMb = mb; post({ type: 'progress', stage: 'load', p: (x.loaded ?? 0) / x.total, note: `${mb}/${Math.round(x.total / 1e6)} MB` }); }
          } else if (x.status === 'done' && x.file) {
            filesDone++;
            post({ type: 'progress', stage: 'load', p: 1, note: `파일 ${filesDone}개 받음(${x.file.split('/').pop()})` });
          } else if (x.status === 'ready') {
            post({ type: 'progress', stage: 'load', p: 1, note: '모델 준비 끝' });
          }
        },
      }) as unknown as Promise<Asr>;
      asrP.catch(() => loaded.delete(req.repo));
      loaded.set(req.repo, asrP);
    }
    let asr: Asr;
    try { asr = await asrP; } catch (err) {
      throw new Error(`전사 모델을 열지 못했습니다. 프로젝트 폴더에서 \`npm run models\`로 모델을 받으세요. (${(err as Error).message})`);
    }
    const chunks = chunkAtQuiet(pcm);
    const words: TranscriptWord[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const { a, b } = chunks[i];
      post({ type: 'progress', stage: 'asr', p: i / chunks.length, note: `${i + 1}/${chunks.length}` });
      const r = await asr(pcm.subarray(a, b), { language: req.language, task: 'transcribe', return_timestamps: 'word' });
      for (const c of r.chunks ?? []) {
        const s = c.timestamp[0];
        const z = c.timestamp[1] ?? s;
        if (!c.text.trim()) continue;
        // 조각 끝을 넘는 시각(모델이 밀어낸 것)은 조각 안으로
        const lim = (b - a) / 16000;
        words.push({ text: c.text.trim(), t0: a + Math.round(Math.min(s, lim) * 16000), t1: a + Math.round(Math.min(z, lim) * 16000) });
      }
    }
    post({ type: 'progress', stage: 'speakers', p: 0 });
    const segments = segmentWords(dropSilentWords(words, pcm));
    const who = diarize(pcm, segments.map((s) => ({ t0: s.t0, t1: s.t1 })), req.speakers);
    segments.forEach((s, i) => { s.speaker = who[i]; });
    const n = Math.max(1, ...who.map((w) => w + 1));
    const transcript: Transcript = {
      rate: 16000, lang: req.lang, model: req.model, createdAt: Date.now(),
      speakers: Array.from({ length: segments.length ? n : 0 }, (_, i) => `화자 ${i + 1}`),
      segments,
    };
    post({ type: 'done', transcript, stats: { audioSec: pcm.length / 16000, ms: Math.round(performance.now() - t0), chunks: chunks.length, threads } });
  } catch (err) {
    post({ type: 'error', message: (err as Error).message || String(err) });
  }
};

/**
 * 소리가 없는 곳에 붙은 단어를 뺀다(Whisper가 침묵·끝부분에 지어내는 말). 기준 = 큰 소리(상위 10%)보다 35 dB 낮은 곳,
 * 단 -60 dBFS 아래로는 내리지 않는다. 시각이 0 길이면 앞뒤 0.1초를 본다.
 */
export function dropSilentWords(words: TranscriptWord[], pcm: Float32Array): TranscriptWord[] {
  const lv = levelsDb(pcm, 16000, 20);
  if (!lv.length) return words;
  const sorted = Float32Array.from(lv).sort();
  const loud = sorted[Math.floor(sorted.length * 0.9)];
  const floor = Math.max(-60, loud - 35);
  return words.filter((w) => {
    const a = Math.max(0, Math.floor((w.t1 > w.t0 ? w.t0 : w.t0 - 1600) / 320));
    const b = Math.min(lv.length, Math.ceil((w.t1 > w.t0 ? w.t1 : w.t0 + 1600) / 320));
    for (let i = a; i < b; i++) if (lv[i] > floor) return true;
    return false;
  });
}
