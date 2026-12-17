'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DockviewReact, themeDark, themeLight,
  type DockviewApi, type DockviewReadyEvent, type IDockviewHeaderActionsProps, type SerializedDockview,
} from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';

import { useEditor } from '@/model/store';
import { createProject } from '@/model/project';
import { addBin } from '@/model/commands';
import { kv, loadProject, onPendingWrites, saveProject } from '@/storage/db';
import { mergePrefs, type Prefs } from '@/workspace/prefs';
import { ACTIONS, displayKey, effectiveBindings, findAction, keyFromEvent, type ActionId, type ShortcutSettings } from '@/workspace/shortcuts';
import { PANELS, PANEL_IDS, applyDefaultLayout, reopenPanel, type PanelId } from '@/workspace/layouts';
import { BUILTIN_WORKSPACES, withBuiltins, defaultProjectView, isTourDone, useApp, type ProjectView, type Workspace } from './appStore';
import { MenuBar, type MenuGroup } from './MenuBar';
import { Tour } from './Tour';
import { ShortcutsDialog } from './ShortcutsDialog';
import { PrefsDialog } from './PrefsDialog';
import { ColorClipsPanel, ColorPanel, ScopesPanel } from '@/panels/ColorPanels';
import { CaptionsPanel, TranscriptPanel } from '@/panels/TextPanels';
import { AssistantPanel, GeneratePanel, SearchPanel } from '@/panels/AiPanels';
import { enhanceSelected, sceneDetect } from './aiActions';
import { OneTapDialog } from './OneTapDialog';
import { MulticamDialog } from './MulticamDialog';
import { ProvenanceDialog } from './ProvenanceDialog';
import { flattenActive } from './multicamActions';
import { announce, nextPanel, useAnnounce } from './a11y';
import { closeOutput, isOutputOpen, openOutput, outputFullscreen, useOutput } from './outputWindow';
import * as va from './visionActions';
import { installAutoTranscribe } from './textActions';
import { ImportArchiveDialog, NewProjectDialog, OpenProjectDialog, SaveWorkspaceDialog, VersionsDialog } from './ProjectDialogs';
import { duplicateProject, exportArchive, saveVersionNow } from './projectActions';
import { AnimaticDialog, replaceSelectedShot } from './AnimaticDialog';
import { ImportReviewDialog, McpDialog, ProductionsDialog, ReviewLinkDialog, TeamDialog } from './ShareDialogs';
import { loadProductions, useProductions } from './productionActions';
import { productionOf } from '@/model/production';
import { attachTeamFor, loadTeamUser, useTeam } from './teamActions';
import { teamLabel } from '@/model/team';
import { loadMcp, notifyProject, useMcp } from '@/ai/mcpLink';
import { SharedLibPanel } from '@/panels/SharedLibPanel';
import { onRefused } from '@/model/store';
import { ProjectPanel } from '@/panels/ProjectPanel';
import { HistoryPanel } from '@/panels/HistoryPanel';
import { InfoPanel } from '@/panels/InfoPanel';
import { AudioMetersPanel, AudioMixerPanel } from '@/panels/AudioPanels';
import { applyAudioTransition, syncByAudio } from './audioActions';
import { installTestHooks } from './testHooks';
import { ProgramMonitor } from '@/panels/ProgramMonitor';
import { TimelinePanel } from '@/panels/TimelinePanel';
import { EffectControlsPanel, SequenceIndexPanel, SequenceSettingsDialog, ToolsPanel } from '@/panels/EditPanels';
import { programBus, useTimeline, TOOLS, type ToolId } from './timelineStore';
import { deleteSelected, jumpEdit, linkSelected, makeVerticalCopy, nestSelected, newSequence, nudgeSelected, razorAtPlayhead, selectAtPlayhead, sequenceFromSelection, sourceToTimeline, zoomBy } from './editActions';
import { SourceMonitor } from '@/panels/SourceMonitor';
import { LibraryPanel } from '@/panels/LibraryPanel';
import { pickAndImport } from '@/panels/ProjectPanel';
import { sourceBus } from '@/panels/sourceBus';
import { restoreForProject } from '@/media/mediaStore';
import { QueuePanel } from '@/panels/QueuePanel';
import { ExportDialog } from './ExportDialog';
import { CollectDialog, InterchangeDialog } from './OutputDialogs';
import { panelBus } from './panelBus';
import { clearSeqInOut, markSeqIn, markSeqOut, renderInOut } from './outputActions';
import { deletePreviews, pruneStalePreviews, restorePreviews } from '@/engine/preview';
import { EffectsPanel } from '@/panels/EffectsPanel';
import { PropertiesPanel, TemplatesPanel } from '@/panels/GraphicsPanels';
import { newGraphic, pickImageForNewGraphic } from './gfxActions';
import { applyTransition, copyAttributes, jumpKey, pasteAttributes, removeAllEffects, removeSelectedTransition, toggleKeyAtPlayhead } from './fxActions';

const COMPONENTS = {
  project: ProjectPanel,
  source: SourceMonitor,
  program: ProgramMonitor,
  timeline: TimelinePanel,
  effectControls: EffectControlsPanel,
  tools: ToolsPanel,
  seqIndex: SequenceIndexPanel,
  history: HistoryPanel,
  audioMeters: AudioMetersPanel,
  audioMixer: AudioMixerPanel,
  info: InfoPanel,
  library: LibraryPanel,
  sharedLib: SharedLibPanel,
  queue: QueuePanel,
  effects: EffectsPanel,
  properties: PropertiesPanel,
  templates: TemplatesPanel,
  colorClips: ColorClipsPanel,
  color: ColorPanel,
  scopes: ScopesPanel,
  transcript: TranscriptPanel,
  captions: CaptionsPanel,
  search: SearchPanel,
  assistant: AssistantPanel,
  generate: GeneratePanel,
};

/** K2 묶음 오른쪽 위 버튼: 분리(떠 있는 창), 최대화 */
function GroupActions(props: IDockviewHeaderActionsProps) {
  const id = props.activePanel?.id ?? 'none';
  const [maxed, setMaxed] = useState(props.api.isMaximized());
  useEffect(() => {
    const d = props.containerApi.onDidMaximizedGroupChange(() => setMaxed(props.api.isMaximized()));
    return () => d.dispose();
  }, [props.api, props.containerApi]);
  const floating = props.api.location.type === 'floating';
  return (
    <div className="group-actions">
      {!floating && (
        <button
          data-testid={`panel-float-${id}`}
          title="떠 있는 창으로 분리"
          aria-label="분리"
          onClick={() => props.activePanel && props.containerApi.addFloatingGroup(props.activePanel, { width: 420, height: 300 })}
        >⧉</button>
      )}
      <button
        data-testid={`panel-maximize-${id}`}
        title={maxed ? '원래 크기' : '최대화'}
        aria-label={maxed ? '원래 크기' : '최대화'}
        onClick={() => (maxed ? props.api.exitMaximized() : props.api.maximize())}
      >{maxed ? '🗗' : '🗖'}</button>
    </div>
  );
}

const isMac = () => typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

export default function Editor() {
  useEffect(() => { installTestHooks(); }, []);
  useEffect(() => installAutoTranscribe(), []);
  const app = useApp();
  const project = useEditor((s) => s.project);
  const dirty = useEditor((s) => s.dirty);
  const historyLen = useEditor((s) => s.history.past.length);
  const futureLen = useEditor((s) => s.history.future.length);
  const apiRef = useRef<DockviewApi | null>(null);
  const applyingRef = useRef(false);
  const [openPanels, setOpenPanels] = useState<string[]>([]);
  const [pendingWrites, setPendingWrites] = useState(0);
  useEffect(() => onPendingWrites(setPendingWrites), []);
  const saving = dirty || pendingWrites > 0;

  // ---- 시작: 설정·워크스페이스·마지막 프로젝트 불러오기 ----
  useEffect(() => {
    void (async () => {
      const prefs = mergePrefs(await kv.get<Partial<Prefs>>('prefs'));
      const shortcuts = (await kv.get<ShortcutSettings>('shortcuts')) ?? { preset: 'default', overrides: {} };
      const ws = await kv.get<{ list: Workspace[]; current: string }>('workspaces');
      const list = ws?.list?.length ? withBuiltins(ws.list) : BUILTIN_WORKSPACES;
      const current = list.some((w) => w.id === ws?.current) ? ws!.current : 'edit';
      const pv = await kv.get<Partial<ProjectView>>('projectView');
      const tourDone = isTourDone() || ((await kv.get<boolean>('tourDone')) ?? false);
      const lastId = await kv.get<string>('lastProjectId');
      let p = prefs.general.openLastProject && lastId ? await loadProject(lastId) : undefined;
      if (!p) {
        p = createProject('제목 없는 프로젝트');
        await saveProject(p);
      }
      useEditor.getState().load(p);
      useApp.getState().set({
        prefs, shortcuts, workspaces: list, currentWorkspace: current, projectView: { ...defaultProjectView(), ...(pv ?? {}) },
        tourOpen: !tourDone && prefs.general.showTourOnFirstRun, ready: true,
      });
    })();
  }, []);

  // ---- A2: 프로젝트를 열 때마다 파일 연결·파생 자료를 되살린다 ----
  const projectId = project?.id;
  useEffect(() => {
    if (!projectId) return;
    useApp.getState().set({ currentBinId: null, selectedAssetIds: [] });
    const p = useEditor.getState().project;
    if (p) void restoreForProject(p);
    void restorePreviews(projectId);
    // I1 이 프로젝트의 팀 폴더 연결을 되살린다(공유·열기 동작이 이미 붙였으면 그대로)
    if (useTeam.getState().link?.projectId !== projectId) void attachTeamFor(projectId);
    notifyProject();
  }, [projectId]);

  // ---- I4·I1·J6 시작: 프로덕션 목록·팀 이름·외부 에이전트 연결 ----
  useEffect(() => { void loadProductions(); void loadTeamUser(); void loadMcp(); }, []);
  useEffect(() => onRefused((why) => announce(why)), []);

  // ---- K5: 변경 즉시 저장(디바운스) ----
  useEffect(() => {
    if (!project || !dirty) return;
    const t = setTimeout(async () => {
      await saveProject(project);
      if (useEditor.getState().project === project) useEditor.getState().markSaved();
    }, 400);
    return () => clearTimeout(t);
  }, [project, dirty]);

  // ---- K5: 주기 버전 스냅샷 ----
  const { enabled, intervalMin } = app.prefs.autosave;
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => {
      if (useEditor.getState().changedSinceVersion) void saveVersionNow('자동 저장');
    }, intervalMin * 60_000);
    return () => clearInterval(t);
  }, [enabled, intervalMin]);

  // ---- K4: 모양 ----
  useEffect(() => {
    document.documentElement.dataset.theme = app.prefs.appearance.theme;
    document.documentElement.style.fontSize = `${(13 * app.prefs.appearance.uiScale) / 100}px`;
  }, [app.prefs.appearance]);

  // ---- K1: 워크스페이스 배치 ----
  const persistLayout = useCallback(() => {
    const api = apiRef.current;
    if (!api || applyingRef.current) return;
    const { workspaces, currentWorkspace, setWorkspaces } = useApp.getState();
    const layout = api.toJSON();
    setWorkspaces(workspaces.map((w) => (w.id === currentWorkspace ? { ...w, layout } : w)), currentWorkspace);
  }, []);

  const applyLayout = useCallback((ws: Workspace) => {
    const api = apiRef.current;
    if (!api) return;
    applyingRef.current = true;
    try {
      if (ws.layout) {
        try {
          api.fromJSON(ws.layout as SerializedDockview);
        } catch {
          applyDefaultLayout(api, ws.builtin ? ws.id : 'edit');
        }
      } else {
        applyDefaultLayout(api, ws.builtin ? ws.id : 'edit');
      }
    } finally {
      applyingRef.current = false;
    }
    setOpenPanels(api.panels.map((p) => p.id));
    useApp.getState().set({ maximized: api.hasMaximizedGroup() });
  }, []);

  const switchWorkspace = useCallback((id: string) => {
    const api = apiRef.current;
    const { workspaces, currentWorkspace, setWorkspaces } = useApp.getState();
    if (!api || id === currentWorkspace) return;
    if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
    const saved = workspaces.map((w) => (w.id === currentWorkspace ? { ...w, layout: api.toJSON() } : w));
    setWorkspaces(saved, id);
    applyLayout(saved.find((w) => w.id === id)!);
  }, [applyLayout]);

  const resetWorkspace = useCallback(() => {
    const { workspaces, currentWorkspace, setWorkspaces } = useApp.getState();
    const ws = workspaces.find((w) => w.id === currentWorkspace)!;
    const builtinId = ws.builtin ? ws.id : 'edit';
    const next = workspaces.map((w) => (w.id === currentWorkspace ? { ...w, layout: null } : w));
    setWorkspaces(next, currentWorkspace);
    applyLayout({ ...ws, id: builtinId, builtin: true, layout: null });
    persistLayout();
  }, [applyLayout, persistLayout]);

  const saveWorkspaceAs = useCallback((name: string) => {
    const api = apiRef.current;
    if (!api) return;
    const { workspaces, setWorkspaces } = useApp.getState();
    const id = `user-${Date.now()}`;
    setWorkspaces([...workspaces, { id, name, builtin: false, layout: api.toJSON() }], id);
  }, []);

  const onReady = useCallback((e: DockviewReadyEvent) => {
    apiRef.current = e.api;
    const { workspaces, currentWorkspace } = useApp.getState();
    applyLayout(workspaces.find((w) => w.id === currentWorkspace) ?? BUILTIN_WORKSPACES[0]);
    // 배치 변경은 같은 틱 안의 여러 이벤트만 묶어서 바로 저장한다(새로고침 직전 변경도 남도록).
    let queued = false;
    e.api.onDidLayoutChange(() => {
      if (applyingRef.current || queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        persistLayout();
      });
    });
    const syncPanels = () => setOpenPanels(e.api.panels.map((p) => p.id));
    e.api.onDidAddPanel(syncPanels);
    e.api.onDidRemovePanel(syncPanels);
    e.api.onDidMaximizedGroupChange(() => useApp.getState().set({ maximized: e.api.hasMaximizedGroup() }));
    panelBus.open = (id) => { if (PANEL_IDS.includes(id as PanelId)) reopenPanel(e.api, id as PanelId); };
  }, [applyLayout, persistLayout]);

  // ---- K6: 패널 사이 키보드 이동(F6). 패널을 앞으로 꺼내고 그 안의 첫 초점 자리로 ----
  const focusPanel = useCallback((dir: 1 | -1) => {
    const api = apiRef.current;
    if (!api) return;
    const cur = (document.activeElement as HTMLElement | null)?.closest('[data-panel]')?.getAttribute('data-panel') ?? null;
    const id = nextPanel(api.panels.map((p) => p.id), cur, dir);
    if (!id) return;
    api.getPanel(id)?.api.setActive();
    requestAnimationFrame(() => {
      const root = document.querySelector(`[data-panel="${id}"]`) as HTMLElement | null;
      const target = (root?.querySelector('[data-focus-target]') as HTMLElement | null) ?? root;
      if (target && !target.hasAttribute('tabindex') && target === root) target.tabIndex = -1;
      target?.focus();
      announce(`${PANELS[id as PanelId] ?? id} 패널`);
    });
  }, []);

  // ---- K3: 단축키 실행 ----
  const runAction = useCallback((id: ActionId) => {
    const ed = useEditor.getState();
    const st = useApp.getState();
    const p = ed.project;
    switch (id) {
      case 'undo': return ed.undo();
      case 'redo': return ed.redo();
      case 'newBin': return p && ed.exec(addBin(`빈 ${p.bins.length + 1}`));
      case 'newSequence': return p && newSequence();
      case 'saveVersion': return void saveVersionNow();
      case 'newProject': return st.setDialog('newProject');
      case 'openProject': return st.setDialog('openProject');
      case 'workspace1': case 'workspace2': case 'workspace3': case 'workspace4': case 'workspace5': {
        const ws = st.workspaces[Number(id.slice(-1)) - 1];
        return ws && switchWorkspace(ws.id);
      }
      case 'maximizePanel': {
        const g = apiRef.current?.activeGroup;
        if (!g) return;
        return g.api.isMaximized() ? g.api.exitMaximized() : g.api.maximize();
      }
      case 'openShortcuts': return st.setDialog('shortcuts');
      case 'openPrefs': return st.setDialog('prefs');
      case 'openTour': return st.setTour(true);
      case 'importMedia': return void pickAndImport(st.currentBinId);
      case 'playPause': case 'stepBack': case 'stepFwd':
        return useTimeline.getState().activeMonitor === 'program' ? programBus[id]?.() : sourceBus[id]?.();
      case 'goStart': case 'goEnd': return programBus[id]?.();
      case 'markIn': case 'markOut':
        if (useTimeline.getState().activeMonitor === 'program') return id === 'markIn' ? markSeqIn() : markSeqOut();
        return sourceBus[id]?.();
      case 'addMarker':
        return sourceBus[id]?.();
      case 'clearInOut': return clearSeqInOut();
      case 'renderPreview': return void renderInOut();
      case 'exportMedia': return st.setDialog('export');
      case 'insertClip': return sourceToTimeline('insert');
      case 'overwriteClip': return sourceToTimeline('overwrite');
      case 'razorPlayhead': return razorAtPlayhead();
      case 'deleteClip': return useTimeline.getState().selectedTransition ? removeSelectedTransition() : deleteSelected(false);
      case 'applyTransition': return applyTransition();
      case 'applyAudioTransition': return applyAudioTransition();
      case 'copyAttributes': return copyAttributes();
      case 'pasteAttributes': return pasteAttributes();
      case 'addKeyframe': return toggleKeyAtPlayhead();
      case 'prevKeyframe': return jumpKey(-1);
      case 'nextKeyframe': return jumpKey(1);
      case 'rippleDelete': return deleteSelected(true);
      case 'nest': return nestSelected();
      case 'zoomIn': return zoomBy(1.5);
      case 'zoomOut': return zoomBy(1 / 1.5);
      case 'toggleSnap': return useTimeline.getState().set({ snap: !useTimeline.getState().snap });
      case 'camera1': case 'camera2': case 'camera3': case 'camera4': case 'camera5': case 'camera6': case 'camera7': case 'camera8': case 'camera9':
        // 멀티캠 보기를 켰을 때만(숫자 키가 다른 곳에서 뜻밖의 일을 하지 않게)
        if (!useTimeline.getState().multicam) return;
        return programBus.camera?.(Number(id.slice(-1)) - 1);
      case 'toggleMulticam': {
        const on = !useTimeline.getState().multicam;
        useTimeline.getState().set({ multicam: on, activeMonitor: 'program' });
        if (on && apiRef.current) reopenPanel(apiRef.current, 'program');
        return announce(on ? '멀티캠 보기 켬' : '멀티캠 보기 끔');
      }
      case 'nextPanel': case 'prevPanel': return focusPanel(id === 'nextPanel' ? 1 : -1);
      case 'openMenu': return void (document.querySelector('[data-testid^="menu-"]') as HTMLElement | null)?.focus();
      case 'outputWindow': return isOutputOpen() ? closeOutput() : void openOutput();
      case 'outputFullscreen': return void outputFullscreen();
      case 'selectAtPlayhead': { const c = selectAtPlayhead(); return announce(c ? `고름: ${c.name}` : '재생 헤드 아래 클립 없음'); }
      case 'prevEdit': return jumpEdit(-1);
      case 'nextEdit': return jumpEdit(1);
      case 'nudgeLeft': return nudgeSelected(-1);
      case 'nudgeRight': return nudgeSelected(1);
      default:
        if (id.startsWith('tool')) {
          const tool = TOOLS.find((t) => t.id.toLowerCase() === id.slice(4).toLowerCase())?.id as ToolId | undefined;
          if (tool) useTimeline.getState().set({ tool });
        }
    }
  }, [switchWorkspace, focusPanel]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useApp.getState();
      if (!st.ready || st.capturingKeys || st.dialog || st.tourOpen) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      // 버튼에 포커스가 있을 때 Enter는 그 버튼을 누르는 키다
      if (e.key === 'Enter' && t?.tagName === 'BUTTON') return;
      const k = keyFromEvent(e);
      if (!k) return;
      const action = findAction(effectiveBindings(st.shortcuts), k);
      if (!action) return;
      e.preventDefault();
      runAction(action);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [runAction]);

  const outputOpen = useOutput((s) => s.open);
  const production = productionOf(useProductions((s) => s.list), project?.id);
  const team = useTeam();
  const mcp = useMcp();
  const said = useAnnounce();

  // ---- K6: 명령을 실행·되돌릴 때마다 화면 읽기 프로그램에 알린다 ----
  useEffect(() => useEditor.subscribe((st, prev) => {
    const a = st.history.past.length;
    const b = prev.history.past.length;
    if (a > b) announce(st.history.past[a - 1]?.label ?? '');
    else if (a < b && st.history.future.length > prev.history.future.length) announce(`되돌림: ${st.history.future[0]?.label ?? ''}`);
  }), []);

  // ---- 메뉴 ----
  const bindings = effectiveBindings(app.shortcuts);
  const hint = (id: ActionId) => (bindings[id]?.[0] ? displayKey(bindings[id]![0], isMac()) : undefined);
  const groups: MenuGroup[] = useMemo(() => [
    {
      id: 'file', label: '파일', items: [
        { id: 'newProject', label: '새 프로젝트…', hint: hint('newProject'), run: () => app.setDialog('newProject') },
        { id: 'openProject', label: '프로젝트 열기…', hint: hint('openProject'), run: () => app.setDialog('openProject') },
        { id: 'duplicateProject', label: '복사본 만들기', run: () => void duplicateProject() },
        'sep',
        { id: 'importMedia', label: '미디어 가져오기…', hint: hint('importMedia'), run: () => void pickAndImport(useApp.getState().currentBinId) },
        { id: 'importFolder', label: '폴더 가져오기…', run: () => void pickAndImport(useApp.getState().currentBinId, true) },
        'sep',
        { id: 'openVersions', label: '버전 기록…', hint: hint('saveVersion'), run: () => app.setDialog('versions') },
        'sep',
        { id: 'exportMedia', label: '미디어 내보내기…', hint: hint('exportMedia'), run: () => app.setDialog('export') },
        { id: 'exportEdl', label: 'EDL 내보내기…', run: () => app.setDialog('edl') },
        { id: 'exportXml', label: 'FCP XML 내보내기…', run: () => app.setDialog('xml') },
        { id: 'provenance', label: '출처 정보(C2PA) 설정·확인…', run: () => app.setDialog('provenance') },
        'sep',
        { id: 'collectMedia', label: '사용 미디어 모으기 (.rea.zip)…', run: () => app.setDialog('collect') },
        { id: 'exportArchive', label: '아카이브 내보내기 (.rea.json)', run: exportArchive },
        { id: 'importArchive', label: '아카이브 가져오기·이어 하기…', run: () => app.setDialog('importArchive') },
        'sep' as const,
        { id: 'productions', label: '프로덕션…', run: () => app.setDialog('productions') },
        { id: 'teamProject', label: '팀 프로젝트…', run: () => app.setDialog('team') },
        { id: 'reviewLink', label: '검토 링크 만들기…', run: () => app.setDialog('reviewLink') },
        { id: 'importReview', label: '검토 댓글 가져오기…', run: () => app.setDialog('importReview') },
      ],
    },
    {
      id: 'edit', label: '편집', items: [
        { id: 'undo', label: '되돌리기', hint: hint('undo'), disabled: !historyLen, run: () => useEditor.getState().undo() },
        { id: 'redo', label: '다시 하기', hint: hint('redo'), disabled: !futureLen, run: () => useEditor.getState().redo() },
        'sep',
        { id: 'openShortcuts', label: '단축키…', hint: hint('openShortcuts'), run: () => app.setDialog('shortcuts') },
        { id: 'openPrefs', label: '환경설정…', hint: hint('openPrefs'), run: () => app.setDialog('prefs') },
      ],
    },
    {
      id: 'clip', label: '클립', items: [
        { id: 'insertClip', label: '소스를 삽입', hint: hint('insertClip'), run: () => sourceToTimeline('insert') },
        { id: 'overwriteClip', label: '소스로 덮어쓰기', hint: hint('overwriteClip'), run: () => sourceToTimeline('overwrite') },
        'sep',
        { id: 'razor', label: '재생 헤드에서 자르기', hint: hint('razorPlayhead'), run: () => razorAtPlayhead() },
        { id: 'deleteClip', label: '지우기', hint: hint('deleteClip'), run: () => deleteSelected(false) },
        { id: 'rippleDelete', label: '잔물결 삭제', hint: hint('rippleDelete'), run: () => deleteSelected(true) },
        'sep',
        { id: 'nest', label: '중첩', hint: hint('nest'), run: nestSelected },
        { id: 'link', label: '링크', run: () => linkSelected(true) },
        { id: 'unlink', label: '링크 해제', run: () => linkSelected(false) },
        'sep' as const,
        { id: 'applyTransition', label: '기본 전환 적용', hint: hint('applyTransition'), run: () => applyTransition() },
        { id: 'copyAttributes', label: '효과·속성 복사', hint: hint('copyAttributes'), run: copyAttributes },
        { id: 'pasteAttributes', label: '효과·속성 붙여넣기', hint: hint('pasteAttributes'), run: () => pasteAttributes() },
        { id: 'removeEffects', label: '효과 모두 지우기', run: () => removeAllEffects() },
        'sep' as const,
        { id: 'applyAudioTransition', label: '기본 오디오 크로스페이드 적용', hint: hint('applyAudioTransition'), run: () => applyAudioTransition() },
        { id: 'syncByAudio', label: '고른 클립을 소리로 맞추기', run: () => void syncByAudio() },
        'sep' as const,
        { id: 'newTextGraphic', label: '새 텍스트 그래픽', run: () => newGraphic('text') },
        { id: 'newRectGraphic', label: '새 사각형 그래픽', run: () => newGraphic('rect') },
        { id: 'newEllipseGraphic', label: '새 타원 그래픽', run: () => newGraphic('ellipse') },
        { id: 'newPenGraphic', label: '새 펜 도형 그래픽', run: () => newGraphic('pen') },
        { id: 'newImageGraphic', label: '새 그림 그래픽…', run: () => pickImageForNewGraphic() },
      ],
    },
    {
      id: 'sequence', label: '시퀀스', items: [
        { id: 'newSequence', label: '새 시퀀스', hint: hint('newSequence'), run: newSequence },
        { id: 'sequenceFromSelection', label: '고른 순서로 시퀀스 만들기', run: sequenceFromSelection },
        { id: 'seqSettings', label: '시퀀스 설정…', run: () => app.setDialog('seqSettings') },
        { id: 'verticalCopy', label: '세로(9:16) 사본 만들기', run: makeVerticalCopy },
        'sep',
        { id: 'createMulticam', label: '고른 영상으로 멀티캠 만들기…', run: () => app.setDialog('multicam') },
        { id: 'toggleMulticam', label: '멀티캠 보기', hint: hint('toggleMulticam'), checked: useTimeline.getState().multicam, run: () => runAction('toggleMulticam') },
        { id: 'flattenMulticam', label: '멀티캠 펼치기(지금 앵글의 원본 클립으로)', run: flattenActive },
        'sep' as const,
        { id: 'createAnimatic', label: '고른 그림으로 애니메틱 만들기…', run: () => app.setDialog('animatic') },
        { id: 'replaceShot', label: '고른 샷을 고른 미디어로 바꾸기', run: () => void replaceSelectedShot() },
        'sep',
        { id: 'markSeqIn', label: '시퀀스 인 지정(재생 헤드)', run: markSeqIn },
        { id: 'markSeqOut', label: '시퀀스 아웃 지정(재생 헤드)', run: markSeqOut },
        { id: 'clearInOut', label: '시퀀스 인·아웃 지우기', hint: hint('clearInOut'), run: clearSeqInOut },
        'sep',
        { id: 'renderPreview', label: '인·아웃 미리 렌더', hint: hint('renderPreview'), run: () => void renderInOut() },
        { id: 'deletePreviews', label: '이 시퀀스 미리 렌더 파일 지우기', run: () => { const id = useTimeline.getState().activeSeqId; if (id) void deletePreviews(id); } },
        { id: 'prunePreviews', label: '쓰지 않는 미리 렌더 파일 정리', run: () => { const p = useEditor.getState().project; if (p) void pruneStalePreviews(p); } },
      ],
    },
    {
      id: 'ai', label: 'AI', items: [
        { id: 'openSearch', label: '자연어 검색', run: () => apiRef.current && reopenPanel(apiRef.current, 'search') },
        { id: 'openAssistant', label: '어시스턴트', run: () => apiRef.current && reopenPanel(apiRef.current, 'assistant') },
        { id: 'openGenerate', label: '생성(영상·이미지·소리)', run: () => apiRef.current && reopenPanel(apiRef.current, 'generate') },
        'sep' as const,
        { id: 'sceneCut', label: '장면 전환에서 고른 클립 자르기', run: () => void sceneDetect('cut') },
        { id: 'sceneSubclips', label: '고른 영상을 장면별 서브클립으로', run: () => void sceneDetect('subclips') },
        { id: 'sceneMarkers', label: '고른 영상의 장면 전환에 마커', run: () => void sceneDetect('markers') },
        'sep' as const,
        { id: 'enhanceSpeech', label: '고른 소리 음성 향상', run: () => void enhanceSelected() },
        'sep' as const,
        { id: 'pickObject', label: '고른 클립에서 개체 마스크(모니터에서 누르기)', run: () => { const id = useTimeline.getState().selectedClipIds[0]; if (id) va.startPicking(id); } },
        { id: 'removeBg', label: '고른 클립 배경 제거', run: () => { const id = useTimeline.getState().selectedClipIds[0]; if (id) void va.removeBackground(id); } },
        { id: 'stabilize', label: '고른 클립 손떨림 보정', run: () => { const id = useTimeline.getState().selectedClipIds[0]; if (id) void va.stabilizeClip(id); } },
        { id: 'oneTap', label: '원탭 묶음(보정·배경 제거·자막)…', run: () => app.setDialog('oneTap') },
        'sep' as const,
        { id: 'aiSettings', label: 'AI 모델·연결 설정…', run: () => { app.set({ prefsTab: 'ai' }); app.setDialog('prefs'); } },
        { id: 'mcp', label: '외부 에이전트 연결(MCP)…', run: () => app.setDialog('mcp') },
      ],
    },
    {
      id: 'window', label: '창', items: [
        ...app.workspaces.map((w, i) => ({
          id: `ws-${w.id}`, label: `워크스페이스: ${w.name}`, checked: w.id === app.currentWorkspace,
          hint: i < 4 ? hint(`workspace${i + 1}` as ActionId) : undefined, run: () => switchWorkspace(w.id),
        })),
        'sep' as const,
        { id: 'outputWindow', label: '프로그램 출력 창(두 번째 모니터)', hint: hint('outputWindow'), checked: outputOpen, run: () => runAction('outputWindow') },
        { id: 'outputFullscreen', label: '출력 창 전체 화면', hint: hint('outputFullscreen'), disabled: !outputOpen, run: () => runAction('outputFullscreen') },
        'sep' as const,
        { id: 'saveWorkspace', label: '새 워크스페이스로 저장…', run: () => app.setDialog('saveWorkspace') },
        { id: 'resetWorkspace', label: '이 워크스페이스 초기화', run: resetWorkspace },
        'sep' as const,
        ...PANEL_IDS.map((pid) => ({
          id: `panel-${pid}`, label: PANELS[pid], checked: openPanels.includes(pid),
          run: () => apiRef.current && reopenPanel(apiRef.current, pid as PanelId),
        })),
      ],
    },
    {
      id: 'help', label: '도움말', items: [
        { id: 'openTour', label: '둘러보기', hint: hint('openTour'), run: () => app.setTour(true) },
        { id: 'shortcutList', label: '단축키 목록', run: () => app.setDialog('shortcuts') },
      ],
    },
  ], [app, historyLen, futureLen, openPanels, switchWorkspace, resetWorkspace, outputOpen, runAction]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!app.ready || !project) return <div className="loading">불러오는 중…</div>;

  return (
    <div
      className="app"
      data-testid="app-ready"
      data-workspace={app.currentWorkspace}
      data-maximized={String(app.maximized)}
    >
      <MenuBar
        groups={groups}
        right={
          <div className="workspaces" data-tour="workspaces">
            {app.workspaces.map((w) => (
              <button key={w.id} data-testid={`ws-tab-${w.id}`} aria-pressed={w.id === app.currentWorkspace} onClick={() => switchWorkspace(w.id)}>
                {w.name}
              </button>
            ))}
            <button className="ghost" data-testid="ws-save-as" title="현재 배치를 새 워크스페이스로 저장" onClick={() => app.setDialog('saveWorkspace')}>＋</button>
            <button className="ghost" data-testid="ws-reset" title="이 워크스페이스를 기본 배치로 초기화" onClick={resetWorkspace}>초기화</button>
          </div>
        }
      />
      <div className="dock" data-tour="dock">
        <DockviewReact
          components={COMPONENTS}
          onReady={onReady}
          rightHeaderActionsComponent={GroupActions}
          defaultRenderer="always"
          theme={app.prefs.appearance.theme === 'light' ? themeLight : themeDark}
        />
      </div>
      <footer className="status" data-tour="status">
        <span data-testid="save-state" data-state={saving ? 'saving' : 'saved'}>{saving ? '저장 중…' : '저장됨'}</span>
        <span>{project.name}</span>
        {production && <span data-testid="status-production" title="프로덕션">▦ {production.name}</span>}
        {team.link && team.link.projectId === project.id && (
          <button className="ghost status-btn" data-testid="status-team" data-state={team.state ?? ''} onClick={() => app.setDialog('team')}>{teamLabel(team.state ?? 'free', team.lock, team.link.baseVersion)}</button>
        )}
        {mcp.settings.enabled && <button className="ghost status-btn" data-testid="status-mcp" data-state={mcp.state} onClick={() => app.setDialog('mcp')}>에이전트 {mcp.state === 'on' ? '연결됨' : '대기'}</button>}
        <span>작업 {historyLen}{futureLen ? ` (+${futureLen} 되돌림)` : ''}</span>
        <span className="muted">{ACTIONS.length}개 동작에 단축키 지정 가능</span>
      </footer>

      {app.dialog === 'shortcuts' && <ShortcutsDialog />}
      {app.dialog === 'prefs' && <PrefsDialog />}
      {app.dialog === 'versions' && <VersionsDialog />}
      {app.dialog === 'openProject' && <OpenProjectDialog />}
      {app.dialog === 'newProject' && <NewProjectDialog />}
      {app.dialog === 'importArchive' && <ImportArchiveDialog />}
      {app.dialog === 'saveWorkspace' && <SaveWorkspaceDialog onSave={saveWorkspaceAs} />}
      {app.dialog === 'seqSettings' && <SequenceSettingsDialog />}
      {app.dialog === 'export' && <ExportDialog />}
      {app.dialog === 'edl' && <InterchangeDialog initial="edl" />}
      {app.dialog === 'xml' && <InterchangeDialog initial="xml" />}
      {app.dialog === 'collect' && <CollectDialog />}
      {app.dialog === 'oneTap' && <OneTapDialog />}
      {app.dialog === 'multicam' && <MulticamDialog />}
      {app.dialog === 'provenance' && <ProvenanceDialog />}
      {app.dialog === 'productions' && <ProductionsDialog />}
      {app.dialog === 'team' && <TeamDialog />}
      {app.dialog === 'reviewLink' && <ReviewLinkDialog />}
      {app.dialog === 'importReview' && <ImportReviewDialog />}
      {app.dialog === 'mcp' && <McpDialog />}
      {app.dialog === 'animatic' && <AnimaticDialog />}
      <div className="sr-only" aria-live="polite" role="status" data-testid="a11y-live" data-n={said.n}>{said.text}</div>
      {app.tourOpen && <Tour />}
    </div>
  );
}
