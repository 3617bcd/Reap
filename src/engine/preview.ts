/**
 * H1 미리 렌더. 무거운 구간을 내보내기와 같은 워커·합성기로 미리 그려 OPFS에 H.264 파일로 둔다.
 * 재생·정지 화면은 지문이 맞는 구간이면 그 파일에서 읽고(디코딩 한 번), 아니면 실시간 합성한다.
 */
import { create } from 'zustand';
import type { Project, Sequence } from '@/model/types';
import { renderSegments, segmentsIn } from '@/model/renderSegments';
import { uid } from '@/model/uid';
import { kv } from '@/storage/db';
import { opfsRead, opfsRemove } from '@/storage/opfs';
import { collectOriginals } from '@/export/queue';
import { runEncodeWorker, type WorkerRun } from '@/export/runWorker';
import { autoBitrate, even, type ExportSettings } from '@/export/settings';
import { readerFor } from './frames';
import { captionsOverPreview, prefetch, renderSequenceFrame, type FileFor, type RenderOpts, type RenderResult } from './render';

export interface PreviewFile {
  id: string;
  seqId: string;
  from: number;
  to: number;
  path: string;
  width: number;
  height: number;
  fps: number;
  /** 렌더할 때의 구간 지문 */
  segs: { from: number; to: number; hash: string }[];
}

interface PreviewState {
  projectId: string | null;
  files: PreviewFile[];
  /** 렌더 중인 작업 */
  job: { seqId: string; done: number; total: number } | null;
  error: string | null;
}

export const usePreviews = create<PreviewState>(() => ({ projectId: null, files: [], job: null, error: null }));

const fileCache = new Map<string, File>();
let running: WorkerRun | null = null;
let cancelled = false;

const key = (projectId: string) => `previews:${projectId}`;
const save = () => {
  const { projectId, files } = usePreviews.getState();
  if (projectId) void kv.set(key(projectId), files);
};

/** 프로젝트를 열 때 저장된 미리 렌더 목록을 되살리고 파일을 미리 읽어 둔다 */
export async function restorePreviews(projectId: string) {
  const files = (await kv.get<PreviewFile[]>(key(projectId))) ?? [];
  usePreviews.setState({ projectId, files, job: null, error: null });
  await Promise.all(files.map(async (f) => {
    const file = await opfsRead(f.path);
    if (file) fileCache.set(f.path, file);
  }));
  usePreviews.setState({ files: usePreviews.getState().files.filter((f) => fileCache.has(f.path)) });
}

/** 프레임 f를 보여 줄 수 있는 미리 렌더 파일 */
export function previewAt(p: Project, seq: Sequence, f: number): { pf: PreviewFile; file: File; frame: number } | null {
  const files = usePreviews.getState().files;
  if (!files.length) return null;
  const seg = renderSegments(p, seq).find((s) => s.from <= f && s.to > f);
  if (!seg || seg.layers === 0) return null;
  for (const pf of files) {
    if (pf.seqId !== seq.id || pf.width !== seq.width || pf.height !== seq.height || pf.fps !== seq.fps) continue;
    if (!pf.segs.some((s) => s.hash === seg.hash && s.from <= f && s.to > f)) continue;
    const file = fileCache.get(pf.path);
    if (file) return { pf, file, frame: f - pf.from };
  }
  return null;
}

/** 구간별 상태(타임라인 렌더 막대): rendered | heavy | light | empty */
export function segmentStates(p: Project, seq: Sequence) {
  return renderSegments(p, seq).map((s) => ({
    from: s.from, to: s.to,
    state: s.layers === 0 ? 'empty' as const : previewAt(p, seq, s.from) && previewAt(p, seq, s.to - 1) ? 'rendered' as const : s.heavy ? 'heavy' as const : 'light' as const,
  }));
}

/** 재생 엔진이 부르는 한 프레임 그리기: 미리 렌더가 있으면 그것을, 없으면 실시간 합성 */
export async function drawSequenceFrame(
  g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, p: Project, seq: Sequence, f: number, o: RenderOpts,
): Promise<RenderResult & { preview: boolean }> {
  const hit = previewAt(p, seq, f);
  if (hit) {
    const r = previewReader(hit, seq, o.quality);
    const img = r.peek(hit.frame) ?? (o.wait ? await r.get(hit.frame) : null);
    if (img) {
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(img, 0, 0, g.canvas.width, g.canvas.height);
      g.restore();
      const capOk = await captionsOverPreview(g, seq, f, o.wait);
      return { layers: renderSegments(p, seq).find((s) => s.from <= f && s.to > f)?.layers ?? 0, complete: capOk, preview: true };
    }
  }
  return { ...(await renderSequenceFrame(g, p, seq, f, { ...o, captions: true })), preview: false };
}

const previewReader = (hit: NonNullable<ReturnType<typeof previewAt>>, seq: Sequence, quality: number) =>
  readerFor(`preview:${hit.pf.id}`, hit.file, 'original', hit.pf.fps, Math.ceil(Math.max(seq.width, seq.height) / quality));

/**
 * 다음 count 프레임을 미리 푼다. 미리 렌더 구간은 그 파일에서(오름차순 한 흐름), 나머지는 실시간 합성용 원본에서.
 */
export function prefetchAhead(p: Project, seq: Sequence, from: number, count: number, quality: number, fileFor: FileFor) {
  let liveFrom = -1;
  let liveCount = 0;
  for (let t = from; t < from + count; t++) {
    const hit = previewAt(p, seq, t);
    if (hit) {
      const r = previewReader(hit, seq, quality);
      if (!r.peek(hit.frame)) void r.get(hit.frame);
    } else {
      if (liveFrom < 0) liveFrom = t;
      liveCount = t - liveFrom + 1;
    }
  }
  if (liveFrom >= 0) prefetch(p, seq, liveFrom, liveCount, quality, fileFor);
}

/**
 * 구간 [from, to)의 아직 렌더 안 된 구간을 이어 붙인 덩어리마다 파일 하나씩 만든다.
 * 빈 구간은 건너뛴다. 원본이 없으면 오류.
 */
export async function renderPreviews(p: Project, seq: Sequence, from: number, to: number): Promise<string | null> {
  if (usePreviews.getState().job) return '이미 렌더 중입니다.';
  const projectId = usePreviews.getState().projectId ?? p.id;
  const todo = segmentsIn(p, seq, from, to).filter((s) => s.layers > 0 && !(previewAt(p, seq, s.from) && previewAt(p, seq, s.to - 1)));
  const runs: (typeof todo)[] = [];
  for (const s of todo) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1].to === s.from) last.push(s);
    else runs.push([s]);
  }
  if (!runs.length) return null;
  const total = todo.reduce((n, s) => n + s.to - s.from, 0);
  const settings: ExportSettings = {
    container: 'mp4', videoCodec: 'avc', audioCodec: 'aac', width: even(seq.width), height: even(seq.height),
    videoBitrate: autoBitrate(seq.width, seq.height, seq.fps) * 2, audioBitrate: 0, audio: false, fit: 'fit', maxFps: 0,
  };
  cancelled = false;
  let base = 0;
  usePreviews.setState({ job: { seqId: seq.id, done: 0, total }, error: null });
  try {
    for (const run of runs) {
      if (cancelled) break;
      const range = { from: run[0].from, to: run[run.length - 1].to };
      const { files, missing } = collectOriginals(p, seq.id, range);
      if (missing.length) throw new Error(`원본이 연결되지 않은 미디어: ${missing.join(', ')}`);
      const id = uid();
      const path = `previews/${projectId}/${id}.mp4`;
      running = runEncodeWorker({ project: p, seqId: seq.id, range, settings, files, audio: null }, { kind: 'opfs', path }, (done) => {
        usePreviews.setState({ job: { seqId: seq.id, done: base + done, total } });
      });
      await running.done;
      const file = await opfsRead(path);
      if (!file) throw new Error('미리 렌더 파일을 읽지 못했습니다.');
      fileCache.set(path, file);
      usePreviews.setState((s) => ({
        files: [...s.files, { id, seqId: seq.id, from: range.from, to: range.to, path, width: settings.width, height: settings.height, fps: seq.fps, segs: run.map(({ from: a, to: b, hash }) => ({ from: a, to: b, hash })) }],
      }));
      save();
      base += range.to - range.from;
    }
    return null;
  } catch (e) {
    const msg = (e as { cancelled?: boolean }).cancelled ? null : (e as Error).message;
    usePreviews.setState({ error: msg });
    return msg;
  } finally {
    running = null;
    usePreviews.setState({ job: null });
  }
}

export function cancelPreviewRender() {
  cancelled = true;
  running?.cancel();
}

/** 시퀀스의 미리 렌더 파일을 모두 지운다(seqId 없으면 프로젝트 전체) */
export async function deletePreviews(seqId?: string) {
  const all = usePreviews.getState().files;
  const gone = all.filter((f) => !seqId || f.seqId === seqId);
  usePreviews.setState({ files: all.filter((f) => !gone.includes(f)) });
  save();
  await Promise.all(gone.map(async (f) => { fileCache.delete(f.path); await opfsRemove(f.path); }));
}

/** 지금 어느 구간과도 맞지 않는 파일(편집으로 전부 무효)을 정리한다 */
export async function pruneStalePreviews(p: Project) {
  const all = usePreviews.getState().files;
  const live = (pf: PreviewFile) => {
    const seq = p.sequences.find((s) => s.id === pf.seqId);
    if (!seq) return false;
    const segs = renderSegments(p, seq);
    return pf.segs.some((e) => segs.some((s) => s.hash === e.hash));
  };
  const gone = all.filter((f) => !live(f));
  if (!gone.length) return;
  usePreviews.setState({ files: all.filter((f) => !gone.includes(f)) });
  save();
  await Promise.all(gone.map(async (f) => { fileCache.delete(f.path); await opfsRemove(f.path); }));
}
