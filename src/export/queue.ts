/**
 * H6 내보내기 대기열. 작업을 줄 세워 한 번에 하나씩 워커에서 인코딩한다.
 * 등록 시점의 프로젝트를 복사해 두므로, 등록한 뒤 편집해도 그 작업 결과는 바뀌지 않는다.
 */
import { create } from 'zustand';
import type { Project } from '@/model/types';
import { usedBy } from '@/model/usage';
import { uid } from '@/model/uid';
import { useMedia } from '@/media/mediaStore';
import { opfsFileHandle, opfsRead, opfsRemove } from '@/storage/opfs';
import { mixSequenceAudio } from './audioMix';
import { runEncodeWorker, type WorkerRun } from './runWorker';
import { extOf, safeFileName, type ExportSettings } from './settings';
import { provenanceFor, signExport } from './provenance';
import type { FrameRange } from './encode';

export type JobStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';

export interface ExportJob {
  id: string;
  fileName: string;
  seqId: string;
  seqName: string;
  settings: ExportSettings;
  range: FrameRange;
  status: JobStatus;
  done: number;
  total: number;
  error?: string;
  bytes?: number;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  /** 결과 위치: OPFS(브라우저 저장소, 끝나면 내려받기) 또는 사용자가 고른 파일 */
  saveTo: 'download' | 'picked';
  outPath?: string;
  /** 자동 내려받기를 했는가 */
  delivered?: boolean;
  /** H5 지금 단계(인코딩 뒤 출처 정보 넣기) */
  stage?: 'encode' | 'provenance';
  /** H5 출처 정보를 넣었는가(넣지 못했으면 그 까닭) */
  provenance?: { ok: boolean; bytes?: number; error?: string };
}

interface Payload { project: Project; files: Record<string, File>; handle?: FileSystemFileHandle }

interface QueueState {
  jobs: ExportJob[];
  /** 등록하면 바로 시작하는가 */
  autoStart: boolean;
  running: boolean;
  set: (p: Partial<QueueState>) => void;
}

export const useQueue = create<QueueState>((setState) => ({ jobs: [], autoStart: true, running: false, set: (p) => setState(p) }));

const payloads = new Map<string, Payload>();
let current: { id: string; run: WorkerRun | null } | null = null;

const patch = (id: string, p: Partial<ExportJob>) =>
  useQueue.setState((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...p } : j)) }));

/** 시퀀스 구간이 쓰는 원본 파일을 모은다. 연결 안 된 원본이 있으면 이름을 돌려준다. */
export function collectOriginals(p: Project, seqId: string, range: FrameRange): { files: Record<string, File>; missing: string[] } {
  const used = usedBy(p, [seqId], { seqId, ...range });
  const m = useMedia.getState();
  const files: Record<string, File> = {};
  const missing: string[] = [];
  for (const id of used.rootAssetIds) {
    const f = m.files[id];
    if (f) files[id] = f;
    else missing.push(p.assets.find((a) => a.id === id)?.name ?? id);
  }
  return { files, missing };
}

export interface EnqueueParams {
  project: Project;
  seqId: string;
  range: FrameRange;
  settings: ExportSettings;
  fileName: string;
  handle?: FileSystemFileHandle;
}

/** 대기열에 넣는다. 원본이 빠졌으면 넣지 않고 오류 문구를 돌려준다. */
export function enqueueExport(o: EnqueueParams): string | { error: string } {
  const seq = o.project.sequences.find((s) => s.id === o.seqId);
  if (!seq) return { error: '시퀀스를 찾지 못했습니다.' };
  if (o.range.to <= o.range.from) return { error: '내보낼 구간이 비어 있습니다.' };
  const { files, missing } = collectOriginals(o.project, o.seqId, o.range);
  if (missing.length) return { error: `원본이 연결되지 않은 미디어가 있습니다: ${missing.join(', ')}. 내보내기는 프록시가 아닌 원본을 씁니다.` };
  const id = uid();
  const base = safeFileName(o.fileName.replace(/\.(mp4|webm)$/i, ''));
  const job: ExportJob = {
    id, fileName: `${base}.${extOf(o.settings)}`, seqId: o.seqId, seqName: seq.name, settings: o.settings, range: o.range,
    status: 'waiting', done: 0, total: 0, createdAt: Date.now(), saveTo: o.handle ? 'picked' : 'download',
  };
  payloads.set(id, { project: o.project, files, handle: o.handle });
  useQueue.setState((s) => ({ jobs: [...s.jobs, job] }));
  if (useQueue.getState().autoStart) void pump();
  return id;
}

export function startQueue() {
  useQueue.setState({ autoStart: true });
  void pump();
}

/** 기다리는 작업을 하나씩 처리한다 */
async function pump() {
  if (current) return;
  const next = useQueue.getState().jobs.find((j) => j.status === 'waiting');
  if (!next) { useQueue.setState({ running: false }); return; }
  const pl = payloads.get(next.id);
  if (!pl) { patch(next.id, { status: 'failed', error: '작업 자료가 사라졌습니다(새로고침).' }); return void pump(); }
  current = { id: next.id, run: null };
  useQueue.setState({ running: true });
  const outPath = `exports/${next.id}/${next.fileName}`;
  patch(next.id, { status: 'running', startedAt: Date.now(), outPath: next.saveTo === 'download' ? outPath : undefined });
  try {
    const seq = pl.project.sequences.find((s) => s.id === next.seqId)!;
    const audio = next.settings.audio ? await mixSequenceAudio(pl.project, seq, next.range, pl.files) : null;
    if (current?.id !== next.id) throw Object.assign(new Error('취소했습니다.'), { cancelled: true });
    const run = runEncodeWorker(
      { project: pl.project, seqId: next.seqId, range: next.range, settings: next.settings, files: pl.files, audio, captions: next.settings.captions !== false },
      pl.handle ? { kind: 'handle', handle: pl.handle } : { kind: 'opfs', path: outPath },
      (done, total) => patch(next.id, { done, total }),
    );
    current.run = run;
    const r = await run.done;
    let bytes = r.bytes;
    let provenance: ExportJob['provenance'];
    if (next.settings.provenance && next.settings.container === 'mp4') {
      // H5 출처 정보: 끝난 파일을 읽어 C2PA 상자를 넣은 새 내용으로 같은 자리에 쓴다(못 넣어도 영상은 남긴다)
      patch(next.id, { stage: 'provenance' });
      try {
        const fh = pl.handle ?? (await opfsFileHandle(outPath));
        const file = await fh.getFile();
        const info = provenanceFor(pl.project, seq, next.range, { title: next.fileName, author: next.settings.author ?? '' });
        const signed = await signExport(file, info);
        const w = await fh.createWritable();
        await w.write(signed.blob);
        await w.close();
        bytes = signed.blob.size;
        provenance = { ok: true, bytes: signed.manifestBytes };
      } catch (e) {
        provenance = { ok: false, error: (e as Error).message };
      }
    }
    patch(next.id, { status: 'done', done: r.frames, total: r.frames, bytes, finishedAt: Date.now(), provenance, stage: undefined });
    if (next.saveTo === 'download') await downloadJob(next.id);
  } catch (e) {
    const cancelled = !!(e as { cancelled?: boolean }).cancelled;
    patch(next.id, { status: cancelled ? 'cancelled' : 'failed', error: cancelled ? undefined : (e as Error).message, finishedAt: Date.now() });
    if (next.saveTo === 'download') void opfsRemove(outPath);
  } finally {
    payloads.delete(next.id);
    current = null;
  }
  void pump();
}

export function cancelJob(id: string) {
  const j = useQueue.getState().jobs.find((x) => x.id === id);
  if (!j) return;
  if (j.status === 'waiting') { payloads.delete(id); patch(id, { status: 'cancelled' }); return; }
  if (j.status === 'running' && current?.id === id) {
    if (current.run) current.run.cancel();
    else current = { id: '', run: null }; // 소리 섞는 중이면 끝난 뒤 멈춘다
  }
}

/** 끝난 작업 결과를 내려받는다(브라우저 저장소에 둔 경우) */
export async function downloadJob(id: string) {
  const j = useQueue.getState().jobs.find((x) => x.id === id);
  if (!j?.outPath) return;
  const f = await opfsRead(j.outPath);
  if (!f) { patch(id, { error: '결과 파일을 찾지 못했습니다.' }); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(f);
  a.download = j.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  patch(id, { delivered: true });
}

/** 끝난·실패한·취소한 작업을 목록에서 지우고 결과 파일도 브라우저 저장소에서 지운다 */
export async function clearFinished() {
  const gone = useQueue.getState().jobs.filter((j) => j.status === 'done' || j.status === 'failed' || j.status === 'cancelled');
  useQueue.setState((s) => ({ jobs: s.jobs.filter((j) => !gone.includes(j)) }));
  await Promise.all(gone.map((j) => (j.outPath ? opfsRemove(j.outPath) : undefined)));
}
