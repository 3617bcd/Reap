export type ActionId =
  | 'undo' | 'redo' | 'newBin' | 'newSequence' | 'saveVersion'
  | 'newProject' | 'openProject' | 'workspace1' | 'workspace2' | 'workspace3' | 'workspace4' | 'workspace5'
  | 'maximizePanel' | 'openShortcuts' | 'openPrefs' | 'openTour'
  | 'importMedia' | 'playPause' | 'markIn' | 'markOut' | 'addMarker' | 'stepBack' | 'stepFwd'
  | 'insertClip' | 'overwriteClip' | 'razorPlayhead' | 'deleteClip' | 'rippleDelete' | 'nest'
  | 'toolSelect' | 'toolTrack' | 'toolRipple' | 'toolRoll' | 'toolSlip' | 'toolSlide' | 'toolRazor' | 'toolPen' | 'toolHand' | 'toolText'
  | 'zoomIn' | 'zoomOut' | 'toggleSnap' | 'goStart' | 'goEnd'
  | 'exportMedia' | 'renderPreview' | 'clearInOut'
  | 'applyTransition' | 'applyAudioTransition' | 'copyAttributes' | 'pasteAttributes' | 'addKeyframe' | 'prevKeyframe' | 'nextKeyframe'
  | 'camera1' | 'camera2' | 'camera3' | 'camera4' | 'camera5' | 'camera6' | 'camera7' | 'camera8' | 'camera9' | 'toggleMulticam'
  | 'nextPanel' | 'prevPanel' | 'openMenu' | 'outputWindow' | 'outputFullscreen'
  | 'selectAtPlayhead' | 'prevEdit' | 'nextEdit' | 'nudgeLeft' | 'nudgeRight';

export const ACTIONS: { id: ActionId; label: string; group: string }[] = [
  { id: 'undo', label: '되돌리기', group: '편집' },
  { id: 'redo', label: '다시 하기', group: '편집' },
  { id: 'newBin', label: '새 빈', group: '프로젝트' },
  { id: 'newSequence', label: '새 시퀀스', group: '프로젝트' },
  { id: 'newProject', label: '새 프로젝트', group: '파일' },
  { id: 'openProject', label: '프로젝트 열기', group: '파일' },
  { id: 'saveVersion', label: '지금 버전 저장', group: '파일' },
  { id: 'workspace1', label: '워크스페이스 1', group: '창' },
  { id: 'workspace2', label: '워크스페이스 2', group: '창' },
  { id: 'workspace3', label: '워크스페이스 3', group: '창' },
  { id: 'workspace4', label: '워크스페이스 4', group: '창' },
  { id: 'workspace5', label: '워크스페이스 5', group: '창' },
  { id: 'maximizePanel', label: '활성 패널 최대화 전환', group: '창' },
  { id: 'openShortcuts', label: '단축키 설정', group: '편집' },
  { id: 'openPrefs', label: '환경설정', group: '편집' },
  { id: 'openTour', label: '둘러보기', group: '도움말' },
  { id: 'importMedia', label: '미디어 가져오기', group: '파일' },
  { id: 'playPause', label: '재생·멈춤(마지막으로 쓴 모니터)', group: '모니터' },
  { id: 'markIn', label: '인 지정(마지막으로 쓴 모니터)', group: '모니터' },
  { id: 'markOut', label: '아웃 지정(마지막으로 쓴 모니터)', group: '모니터' },
  { id: 'clearInOut', label: '시퀀스 인·아웃 지우기', group: '시퀀스' },
  { id: 'renderPreview', label: '인·아웃 미리 렌더', group: '시퀀스' },
  { id: 'exportMedia', label: '미디어 내보내기', group: '파일' },
  { id: 'addMarker', label: '마커 추가', group: '소스 모니터' },
  { id: 'stepBack', label: '한 프레임 뒤로', group: '모니터' },
  { id: 'stepFwd', label: '한 프레임 앞으로', group: '모니터' },
  { id: 'goStart', label: '처음으로', group: '모니터' },
  { id: 'goEnd', label: '끝으로', group: '모니터' },
  { id: 'insertClip', label: '소스를 삽입', group: '타임라인' },
  { id: 'overwriteClip', label: '소스로 덮어쓰기', group: '타임라인' },
  { id: 'razorPlayhead', label: '재생 헤드에서 자르기', group: '타임라인' },
  { id: 'deleteClip', label: '클립 지우기', group: '타임라인' },
  { id: 'rippleDelete', label: '잔물결 삭제', group: '타임라인' },
  { id: 'nest', label: '중첩', group: '타임라인' },
  { id: 'zoomIn', label: '확대', group: '타임라인' },
  { id: 'zoomOut', label: '축소', group: '타임라인' },
  { id: 'toggleSnap', label: '스냅 켜기·끄기', group: '타임라인' },
  { id: 'toolSelect', label: '선택 도구', group: '도구' },
  { id: 'toolTrack', label: '앞쪽 트랙 선택 도구', group: '도구' },
  { id: 'toolRipple', label: '리플 편집 도구', group: '도구' },
  { id: 'toolRoll', label: '롤 편집 도구', group: '도구' },
  { id: 'toolSlip', label: '슬립 도구', group: '도구' },
  { id: 'toolSlide', label: '슬라이드 도구', group: '도구' },
  { id: 'toolRazor', label: '자르기 도구', group: '도구' },
  { id: 'toolPen', label: '펜 도구', group: '도구' },
  { id: 'toolHand', label: '손 도구', group: '도구' },
  { id: 'toolText', label: '텍스트 도구', group: '도구' },
  { id: 'applyTransition', label: '기본 전환 적용(고른 클립)', group: '효과' },
  { id: 'applyAudioTransition', label: '기본 오디오 크로스페이드 적용(고른 클립)', group: '효과' },
  { id: 'copyAttributes', label: '효과·속성 복사', group: '효과' },
  { id: 'pasteAttributes', label: '효과·속성 붙여넣기', group: '효과' },
  { id: 'addKeyframe', label: '고른 속성에 키프레임 추가·삭제', group: '효과' },
  { id: 'prevKeyframe', label: '이전 키프레임으로', group: '효과' },
  { id: 'nextKeyframe', label: '다음 키프레임으로', group: '효과' },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ id: `camera${n}` as ActionId, label: `멀티캠 앵글 ${n}로 전환`, group: '멀티캠' })),
  { id: 'toggleMulticam', label: '멀티캠 보기 켜기·끄기', group: '멀티캠' },
  { id: 'nextPanel', label: '다음 패널로 포커스', group: '접근성' },
  { id: 'prevPanel', label: '앞 패널로 포커스', group: '접근성' },
  { id: 'openMenu', label: '메뉴 막대로 포커스', group: '접근성' },
  { id: 'selectAtPlayhead', label: '재생 헤드 아래 클립 고르기', group: '타임라인' },
  { id: 'prevEdit', label: '앞 편집점으로', group: '타임라인' },
  { id: 'nextEdit', label: '다음 편집점으로', group: '타임라인' },
  { id: 'nudgeLeft', label: '고른 클립 한 프레임 왼쪽으로', group: '타임라인' },
  { id: 'nudgeRight', label: '고른 클립 한 프레임 오른쪽으로', group: '타임라인' },
  { id: 'outputWindow', label: '프로그램 출력 창 열기·닫기(두 번째 모니터)', group: '창' },
  { id: 'outputFullscreen', label: '출력 창 전체 화면', group: '창' },
];

const M2_KEYS: Bindings = {
  insertClip: [','], overwriteClip: ['.'], razorPlayhead: ['Mod+K'], deleteClip: ['Delete', 'Backspace'], rippleDelete: ['Shift+Delete'],
  zoomIn: ['='], zoomOut: ['-'], toggleSnap: ['S'], goStart: ['Home'], goEnd: ['End'],
  toolSelect: ['V'], toolTrack: ['A'], toolRipple: ['B'], toolRoll: ['N'], toolSlip: ['Y'], toolSlide: ['U'],
  toolRazor: ['C'], toolPen: ['P'], toolHand: ['H'], toolText: ['T'],
  exportMedia: ['Mod+M'], renderPreview: ['Enter'], clearInOut: ['Mod+Shift+X'],
  applyTransition: ['Mod+D'], applyAudioTransition: ['Mod+Shift+D'], copyAttributes: ['Mod+Alt+C'], pasteAttributes: ['Mod+Alt+V'],
  addKeyframe: ['Alt+K'], prevKeyframe: ['Shift+J'], nextKeyframe: ['Shift+L'],
  camera1: ['1'], camera2: ['2'], camera3: ['3'], camera4: ['4'], camera5: ['5'], camera6: ['6'], camera7: ['7'], camera8: ['8'], camera9: ['9'],
  toggleMulticam: ['Shift+0'],
  nextPanel: ['F6'], prevPanel: ['Shift+F6'], openMenu: ['F10'],
  outputWindow: ['Mod+Shift+F'], outputFullscreen: ['Mod+Alt+F'],
  selectAtPlayhead: ['D'], prevEdit: ['ArrowUp'], nextEdit: ['ArrowDown'], nudgeLeft: ['Alt+ArrowLeft'], nudgeRight: ['Alt+ArrowRight'],
};

export type Bindings = Partial<Record<ActionId, string[]>>;

export const PRESETS: Record<string, { label: string; bindings: Bindings }> = {
  default: {
    label: '기본',
    bindings: {
      undo: ['Mod+Z'], redo: ['Mod+Shift+Z', 'Mod+Y'], newBin: ['Mod+B'], newSequence: ['Mod+N'],
      newProject: ['Mod+Alt+N'], openProject: ['Mod+O'], saveVersion: ['Mod+S'],
      workspace1: ['Alt+Shift+1'], workspace2: ['Alt+Shift+2'], workspace3: ['Alt+Shift+3'], workspace4: ['Alt+Shift+4'], workspace5: ['Alt+Shift+5'],
      maximizePanel: ['`'], openShortcuts: ['Mod+Alt+K'], openPrefs: ['Mod+,'], openTour: ['F1'],
      importMedia: ['Mod+I'], playPause: ['Space'], markIn: ['I'], markOut: ['O'], addMarker: ['M'], stepBack: ['ArrowLeft'], stepFwd: ['ArrowRight'],
      ...M2_KEYS,
    },
  },
  alt: {
    label: '대체 배치',
    bindings: {
      undo: ['Mod+Z'], redo: ['Mod+Shift+Z'], newBin: ['Mod+/'], newSequence: ['Mod+Shift+N'],
      newProject: ['Mod+Alt+N'], openProject: ['Mod+O'], saveVersion: ['Mod+S'],
      workspace1: ['Shift+F1'], workspace2: ['Shift+F2'], workspace3: ['Shift+F3'], workspace4: ['Shift+F4'], workspace5: ['Shift+F5'],
      maximizePanel: ['Shift+`'], openShortcuts: ['Mod+Alt+K'], openPrefs: ['Mod+,'], openTour: ['F1'],
      importMedia: ['Mod+Shift+I'], playPause: ['K'], markIn: ['I'], markOut: ['O'], addMarker: ['M'], stepBack: ['J'], stepFwd: ['L'],
      ...M2_KEYS,
    },
  },
};

export interface ShortcutSettings {
  preset: string;
  overrides: Bindings;
}
export const defaultShortcutSettings = (): ShortcutSettings => ({ preset: 'default', overrides: {} });

export function effectiveBindings(s: ShortcutSettings): Bindings {
  return { ...(PRESETS[s.preset] ?? PRESETS.default).bindings, ...s.overrides };
}

type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);

/** 키 이벤트 → "Mod+Shift+Z" 형식. Ctrl과 Cmd는 Mod로 합친다. Alt 조합 문자 문제를 피하려고 code를 쓴다. */
export function keyFromEvent(e: KeyLike): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  let k: string;
  if (/^Key[A-Z]$/.test(e.code)) k = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) k = e.code.slice(5);
  else if (e.code === 'Backquote') k = '`';
  else if (e.code === 'Comma') k = ',';
  else if (e.code === 'Slash') k = '/';
  else if (e.code === 'Space') k = 'Space';
  else if (e.code === 'Period') k = '.';
  else if (e.code === 'Equal') k = '=';
  else if (e.code === 'Minus') k = '-';
  else if (e.key.length === 1) k = e.key.toUpperCase();
  else k = e.key;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Mod');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(k);
  return parts.join('+');
}

export function findAction(b: Bindings, key: string): ActionId | null {
  for (const [id, keys] of Object.entries(b)) if (keys?.includes(key)) return id as ActionId;
  return null;
}

export function displayKey(k: string, isMac: boolean): string {
  return k.replace('Mod', isMac ? 'Cmd' : 'Ctrl');
}
