import { create } from 'zustand';
import type { SerializedDockview } from 'dockview-react';
import { defaultPrefs, type Prefs } from '@/workspace/prefs';
import { defaultShortcutSettings, type ShortcutSettings } from '@/workspace/shortcuts';
import { kv } from '@/storage/db';

export interface Workspace {
  id: string;
  name: string;
  builtin: boolean;
  /** null이면 기본 배치를 쓴다 */
  layout: SerializedDockview | null;
}

export const BUILTIN_WORKSPACES: Workspace[] = [
  { id: 'edit', name: '편집', builtin: true, layout: null },
  { id: 'assembly', name: '조립', builtin: true, layout: null },
  { id: 'audio', name: '오디오', builtin: true, layout: null },
  { id: 'color', name: '색', builtin: true, layout: null },
  { id: 'captions', name: '자막', builtin: true, layout: null },
];

/** 저장된 목록에 새로 생긴 기본 워크스페이스(M6 색·M7 자막)가 없으면 기본 것들 뒤에 넣는다 */
export function withBuiltins(list: Workspace[]): Workspace[] {
  const out = [...list];
  BUILTIN_WORKSPACES.forEach((b) => {
    if (out.some((w) => w.id === b.id)) return;
    const last = out.reduce((k, w, i) => (w.builtin ? i : k), -1);
    out.splice(last + 1, 0, b);
  });
  return out;
}

export type ViewMode = 'list' | 'icon' | 'free';
export type SortKey = 'name' | 'kind' | 'duration' | 'imported';
export interface ProjectView {
  view: ViewMode;
  sort: SortKey;
  filterText: string;
  filterLabel: string;
}
export const defaultProjectView = (): ProjectView => ({ view: 'list', sort: 'imported', filterText: '', filterLabel: 'all' });

export type DialogId = null | 'shortcuts' | 'prefs' | 'versions' | 'openProject' | 'newProject' | 'importArchive' | 'saveWorkspace' | 'seqSettings' | 'export' | 'edl' | 'xml' | 'collect' | 'oneTap' | 'multicam' | 'provenance' | 'productions' | 'team' | 'reviewLink' | 'importReview' | 'mcp' | 'animatic';

interface AppState {
  ready: boolean;
  prefs: Prefs;
  shortcuts: ShortcutSettings;
  workspaces: Workspace[];
  currentWorkspace: string;
  dialog: DialogId;
  /** 환경설정을 열 때 처음 보일 탭(한 번 쓰고 비운다) */
  prefsTab: string | null;
  tourOpen: boolean;
  maximized: boolean;
  /** 단축키 입력 칸이 키를 받는 중이면 전역 단축키를 멈춘다 */
  capturingKeys: boolean;
  /** 프로젝트 패널: 지금 보고 있는 빈, 선택한 자산, 보기 설정 */
  currentBinId: string | null;
  selectedAssetIds: string[];
  projectView: ProjectView;
  setProjectView: (v: Partial<ProjectView>) => void;
  select: (ids: string[]) => void;
  setPrefs: (p: Prefs) => void;
  setShortcuts: (s: ShortcutSettings) => void;
  setWorkspaces: (list: Workspace[], current: string) => void;
  setDialog: (d: DialogId) => void;
  setTour: (open: boolean) => void;
  set: (patch: Partial<AppState>) => void;
}

export const useApp = create<AppState>((setState, getState) => ({
  ready: false,
  prefs: defaultPrefs(),
  shortcuts: defaultShortcutSettings(),
  workspaces: BUILTIN_WORKSPACES,
  currentWorkspace: 'edit',
  dialog: null,
  prefsTab: null,
  tourOpen: false,
  maximized: false,
  capturingKeys: false,
  currentBinId: null,
  selectedAssetIds: [],
  projectView: defaultProjectView(),
  setProjectView: (v) => {
    const projectView = { ...getState().projectView, ...v };
    setState({ projectView });
    void kv.set('projectView', { view: projectView.view, sort: projectView.sort });
  },
  select: (selectedAssetIds) => setState({ selectedAssetIds }),
  setPrefs: (prefs) => {
    setState({ prefs });
    void kv.set('prefs', prefs);
  },
  setShortcuts: (shortcuts) => {
    setState({ shortcuts });
    void kv.set('shortcuts', shortcuts);
  },
  setWorkspaces: (workspaces, currentWorkspace) => {
    setState({ workspaces, currentWorkspace });
    void kv.set('workspaces', { list: workspaces, current: currentWorkspace });
  },
  setDialog: (dialog) => setState({ dialog }),
  setTour: (tourOpen) => {
    setState({ tourOpen });
    if (!tourOpen) markTourDone();
  },
  set: (patch) => setState(patch),
}));

/** 둘러보기 완료 표시는 닫고 바로 새로고침해도 남도록 동기 저장소에 둔다. */
export function markTourDone() {
  try {
    localStorage.setItem('rea-editor:tourDone', '1');
  } catch {
    /* 저장소를 못 쓰는 환경이면 다음 실행 때 다시 보인다 */
  }
  void kv.set('tourDone', true);
}
export function isTourDone(): boolean {
  try {
    return localStorage.getItem('rea-editor:tourDone') === '1';
  } catch {
    return false;
  }
}
