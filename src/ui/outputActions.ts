/** 시퀀스 인·아웃(H1·H2 구간)과 미리 렌더 동작 */
import { useEditor } from '@/model/store';
import { seqWorkRange, setSeqInOut } from '@/model/commands';
import { renderPreviews } from '@/engine/preview';
import { activeSeq } from './editActions';
import { playheadOf, useTimeline } from './timelineStore';

export function markSeqIn() {
  const s = activeSeq();
  if (s) useEditor.getState().exec(setSeqInOut(s.id, { inFrame: playheadOf(s.id) }));
}

export function markSeqOut() {
  const s = activeSeq();
  if (s) useEditor.getState().exec(setSeqInOut(s.id, { outFrame: playheadOf(s.id) }));
}

export function clearSeqInOut() {
  const s = activeSeq();
  if (s) useEditor.getState().exec(setSeqInOut(s.id, { inFrame: null, outFrame: null }));
}

/** H1: 인·아웃(없으면 시퀀스 전체)의 무거운 구간을 미리 렌더한다 */
export async function renderInOut(): Promise<string | null> {
  const p = useEditor.getState().project;
  const s = activeSeq();
  if (!p || !s) return null;
  const r = seqWorkRange(s);
  if (r.to <= r.from) return null;
  useTimeline.getState().set({ activeMonitor: 'program' });
  return renderPreviews(p, s, r.from, r.to);
}
