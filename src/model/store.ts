import { create } from 'zustand';
import type { Command, Project } from './types';
import { emptyHistory, jumpTo, push, redo, undo, type HistoryState } from './history';

/** 읽기 전용이라 명령을 거절했을 때 알릴 곳(화면 읽기 알림·안내) */
const refusedListeners = new Set<(why: string) => void>();
export const onRefused = (fn: (why: string) => void) => { refusedListeners.add(fn); return () => void refusedListeners.delete(fn); };
const refused = (why: string) => refusedListeners.forEach((fn) => fn(why));

interface EditorState {
  project: Project | null;
  history: HistoryState;
  /** 저장 대기 중인 변경이 있는가 */
  dirty: boolean;
  /** 마지막 버전 스냅샷 뒤로 바뀐 것이 있는가 */
  changedSinceVersion: boolean;
  /** I1 팀 프로젝트에서 다른 사람이 편집 중이면 그 까닭. 있으면 명령·되돌리기를 받지 않는다 */
  readOnly: string | null;
  setReadOnly: (why: string | null) => void;
  /** 프로젝트를 통째로 바꾼다(열기·새로 만들기). 작업 내역은 비운다. */
  load: (p: Project) => void;
  /** 모든 변경은 이 명령 버스를 지난다(되돌리기·자동 저장·AI 어시스턴트 공용 경로). */
  exec: (cmd: Command) => void;
  undo: () => void;
  redo: () => void;
  jumpTo: (index: number) => void;
  markSaved: () => void;
  markVersioned: () => void;
}

export const useEditor = create<EditorState>((setState, getState) => ({
  project: null,
  history: emptyHistory(),
  dirty: false,
  changedSinceVersion: false,
  readOnly: null,
  setReadOnly: (why) => { if (getState().readOnly !== why) setState({ readOnly: why }); },
  load: (p) => setState({ project: p, history: emptyHistory(), dirty: false, changedSinceVersion: false }),
  exec: (cmd) => {
    const { project, history, readOnly } = getState();
    if (!project) return;
    if (readOnly) { refused(readOnly); return; }
    const next = cmd.run(project);
    if (next === project) return;
    setState({ project: next, history: push(history, { label: cmd.label, before: project, after: next }), dirty: true, changedSinceVersion: true });
  },
  undo: () => {
    const { project, history, readOnly } = getState();
    if (readOnly) { refused(readOnly); return; }
    if (!project || !history.past.length) return;
    const s = undo(history, project);
    setState({ project: s.project, history: s.history, dirty: true, changedSinceVersion: true });
  },
  redo: () => {
    const { project, history, readOnly } = getState();
    if (readOnly) { refused(readOnly); return; }
    if (!project || !history.future.length) return;
    const s = redo(history, project);
    setState({ project: s.project, history: s.history, dirty: true, changedSinceVersion: true });
  },
  jumpTo: (index) => {
    const { project, history, readOnly } = getState();
    if (readOnly) { refused(readOnly); return; }
    if (!project) return;
    const s = jumpTo(history, project, index);
    setState({ project: s.project, history: s.history, dirty: true, changedSinceVersion: true });
  },
  markSaved: () => setState({ dirty: false }),
  markVersioned: () => setState({ changedSinceVersion: false }),
}));
