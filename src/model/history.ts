import type { Project } from './types';

export interface HistoryEntry {
  label: string;
  before: Project;
  after: Project;
}

/** B10: 개수 제한 없는 되돌리기. 스냅샷은 불변 객체라 바뀌지 않은 부분은 공유된다. */
export interface HistoryState {
  past: HistoryEntry[];
  future: HistoryEntry[];
}

export const emptyHistory = (): HistoryState => ({ past: [], future: [] });

export function push(h: HistoryState, e: HistoryEntry): HistoryState {
  return { past: [...h.past, e], future: [] };
}

type Step = { history: HistoryState; project: Project };

export function undo(h: HistoryState, current: Project): Step {
  const e = h.past[h.past.length - 1];
  if (!e) return { history: h, project: current };
  return { history: { past: h.past.slice(0, -1), future: [e, ...h.future] }, project: e.before };
}

export function redo(h: HistoryState, current: Project): Step {
  const e = h.future[0];
  if (!e) return { history: h, project: current };
  return { history: { past: [...h.past, e], future: h.future.slice(1) }, project: e.after };
}

/** 작업 내역의 index번째 항목(0부터)을 적용한 직후 상태로 이동한다. -1이면 처음 상태. */
export function jumpTo(h: HistoryState, current: Project, index: number): Step {
  let s: Step = { history: h, project: current };
  while (s.history.past.length - 1 > index) s = undo(s.history, s.project);
  while (s.history.past.length - 1 < index && s.history.future.length) s = redo(s.history, s.project);
  return s;
}
