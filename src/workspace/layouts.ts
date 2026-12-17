import type { DockviewApi } from 'dockview-react';

export const PANELS = {
  project: '프로젝트',
  source: '소스 모니터',
  program: '프로그램 모니터',
  timeline: '타임라인',
  effectControls: '효과 컨트롤',
  history: '작업 내역',
  audioMeters: '오디오 미터',
  audioMixer: '오디오 믹서',
  info: '정보',
  library: '자료',
  sharedLib: '공용 라이브러리',
  tools: '도구',
  seqIndex: '시퀀스 인덱스',
  queue: '내보내기 대기열',
  effects: '효과',
  properties: '속성',
  templates: '템플릿',
  colorClips: '클립 그리드',
  color: '색 보정',
  scopes: '스코프',
  transcript: '전사문',
  captions: '자막',
  search: '검색',
  assistant: '어시스턴트',
  generate: '생성',
} as const;
export type PanelId = keyof typeof PANELS;
export const PANEL_IDS = Object.keys(PANELS) as PanelId[];

type Pos = { referencePanel?: PanelId; direction: 'left' | 'right' | 'above' | 'below' | 'within' } | undefined;

function add(api: DockviewApi, id: PanelId, position?: Pos, size?: { w?: number; h?: number }, inactive = false) {
  api.addPanel({
    id,
    component: id,
    title: PANELS[id],
    position,
    inactive,
    ...(size?.w ? { initialWidth: size.w } : {}),
    ...(size?.h ? { initialHeight: size.h } : {}),
  });
}

/** K1 기본 배치 3종. 이름·배치는 범용 편집기 관례를 따르고 원본 문구는 쓰지 않는다. */
export function applyDefaultLayout(api: DockviewApi, workspaceId: string) {
  api.clear();
  const W = api.width || 1600;
  const H = api.height || 800;
  if (workspaceId === 'assembly') {
    add(api, 'project');
    add(api, 'info', { referencePanel: 'project', direction: 'within' }, undefined, true);
    add(api, 'library', { referencePanel: 'project', direction: 'within' }, undefined, true);
    add(api, 'program', { referencePanel: 'project', direction: 'right' }, { w: W * 0.45 });
    add(api, 'source', { referencePanel: 'program', direction: 'within' }, undefined, true);
    add(api, 'timeline', { referencePanel: 'project', direction: 'below' }, { h: H * 0.35 });
    add(api, 'history', { referencePanel: 'program', direction: 'below' });
    add(api, 'effectControls', { referencePanel: 'history', direction: 'within' }, undefined, true);
    add(api, 'audioMeters', { referencePanel: 'timeline', direction: 'right' }, { w: 180 });
    add(api, 'tools', { referencePanel: 'timeline', direction: 'left' }, { w: 48 });
    add(api, 'seqIndex', { referencePanel: 'project', direction: 'within' }, undefined, true);
    add(api, 'queue', { referencePanel: 'project', direction: 'within' }, undefined, true);
    add(api, 'effects', { referencePanel: 'project', direction: 'within' }, undefined, true);
    add(api, 'templates', { referencePanel: 'project', direction: 'within' }, undefined, true);
    add(api, 'properties', { referencePanel: 'history', direction: 'within' }, undefined, true);
    add(api, 'audioMixer', { referencePanel: 'history', direction: 'within' }, undefined, true);
    add(api, 'transcript', { referencePanel: 'project', direction: 'within' }, undefined, true);
    add(api, 'captions', { referencePanel: 'history', direction: 'within' }, undefined, true);
    for (const id of ['search', 'assistant', 'generate'] as const) add(api, id, { referencePanel: 'project', direction: 'within' }, undefined, true);
    api.getPanel('project')?.api.setActive();
    return;
  }
  if (workspaceId === 'captions') {
    // C 자막: 왼쪽 = 전사문 | 가운데 = 프로그램 모니터 | 오른쪽 = 자막, 아래 = 타임라인
    add(api, 'program');
    add(api, 'transcript', { referencePanel: 'program', direction: 'left' }, { w: W * 0.3 });
    add(api, 'project', { referencePanel: 'transcript', direction: 'within' }, undefined, true);
    add(api, 'source', { referencePanel: 'program', direction: 'within' }, undefined, true);
    add(api, 'captions', { referencePanel: 'program', direction: 'right' }, { w: W * 0.3 });
    add(api, 'effectControls', { referencePanel: 'captions', direction: 'within' }, undefined, true);
    add(api, 'history', { referencePanel: 'captions', direction: 'within' }, undefined, true);
    add(api, 'properties', { referencePanel: 'captions', direction: 'within' }, undefined, true);
    add(api, 'info', { referencePanel: 'captions', direction: 'within' }, undefined, true);
    add(api, 'timeline', { direction: 'below' }, { h: H * 0.34 });
    add(api, 'tools', { referencePanel: 'timeline', direction: 'left' }, { w: 48 });
    add(api, 'audioMeters', { referencePanel: 'timeline', direction: 'right' }, { w: 90 });
    for (const id of ['library', 'seqIndex', 'queue', 'effects', 'templates'] as const) add(api, id, { referencePanel: 'transcript', direction: 'within' }, undefined, true);
    add(api, 'audioMixer', { referencePanel: 'captions', direction: 'within' }, undefined, true);
    for (const id of ['search', 'assistant', 'generate'] as const) add(api, id, { referencePanel: 'transcript', direction: 'within' }, undefined, true);
    api.getPanel('captions')?.api.setActive();
    api.getPanel('transcript')?.api.setActive();
    api.getPanel('program')?.api.setActive();
    return;
  }
  if (workspaceId === 'color') {
    // G1 색: 위 = 클립 그리드 | 프로그램 모니터 | 색 보정, 아래 = 스코프 | 타임라인
    add(api, 'program');
    add(api, 'colorClips', { referencePanel: 'program', direction: 'left' }, { w: W * 0.24 });
    add(api, 'project', { referencePanel: 'colorClips', direction: 'within' }, undefined, true);
    add(api, 'library', { referencePanel: 'colorClips', direction: 'within' }, undefined, true);
    add(api, 'color', { referencePanel: 'program', direction: 'right' }, { w: W * 0.3 });
    add(api, 'effectControls', { referencePanel: 'color', direction: 'within' }, undefined, true);
    add(api, 'effects', { referencePanel: 'color', direction: 'within' }, undefined, true);
    add(api, 'history', { referencePanel: 'color', direction: 'within' }, undefined, true);
    add(api, 'info', { referencePanel: 'color', direction: 'within' }, undefined, true);
    add(api, 'properties', { referencePanel: 'color', direction: 'within' }, undefined, true);
    add(api, 'timeline', { direction: 'below' }, { h: H * 0.36 });
    add(api, 'scopes', { referencePanel: 'timeline', direction: 'left' }, { w: W * 0.34 });
    add(api, 'tools', { referencePanel: 'timeline', direction: 'left' }, { w: 48 });
    add(api, 'source', { referencePanel: 'program', direction: 'within' }, undefined, true);
    add(api, 'seqIndex', { referencePanel: 'colorClips', direction: 'within' }, undefined, true);
    add(api, 'queue', { referencePanel: 'colorClips', direction: 'within' }, undefined, true);
    add(api, 'templates', { referencePanel: 'colorClips', direction: 'within' }, undefined, true);
    add(api, 'audioMeters', { referencePanel: 'timeline', direction: 'right' }, { w: 90 });
    add(api, 'audioMixer', { referencePanel: 'color', direction: 'within' }, undefined, true);
    add(api, 'transcript', { referencePanel: 'colorClips', direction: 'within' }, undefined, true);
    add(api, 'captions', { referencePanel: 'color', direction: 'within' }, undefined, true);
    for (const id of ['search', 'assistant', 'generate'] as const) add(api, id, { referencePanel: 'colorClips', direction: 'within' }, undefined, true);
    api.getPanel('colorClips')?.api.setActive();
    api.getPanel('color')?.api.setActive();
    api.getPanel('program')?.api.setActive();
    return;
  }
  if (workspaceId === 'audio') {
    add(api, 'timeline');
    add(api, 'audioMeters', { referencePanel: 'timeline', direction: 'right' }, { w: W * 0.25 });
    add(api, 'program', { referencePanel: 'timeline', direction: 'above' }, { h: H * 0.4 });
    add(api, 'history', { referencePanel: 'program', direction: 'left' }, { w: W * 0.3 });
    add(api, 'project', { referencePanel: 'history', direction: 'within' });
    add(api, 'info', { referencePanel: 'history', direction: 'within' }, undefined, true);
    add(api, 'library', { referencePanel: 'history', direction: 'within' }, undefined, true);
    add(api, 'source', { referencePanel: 'program', direction: 'within' }, undefined, true);
    add(api, 'effectControls', { referencePanel: 'history', direction: 'within' }, undefined, true);
    add(api, 'seqIndex', { referencePanel: 'history', direction: 'within' }, undefined, true);
    add(api, 'queue', { referencePanel: 'history', direction: 'within' }, undefined, true);
    add(api, 'effects', { referencePanel: 'history', direction: 'within' }, undefined, true);
    add(api, 'properties', { referencePanel: 'history', direction: 'within' }, undefined, true);
    add(api, 'templates', { referencePanel: 'history', direction: 'within' }, undefined, true);
    add(api, 'tools', { referencePanel: 'timeline', direction: 'left' }, { w: 48 });
    add(api, 'audioMixer', { referencePanel: 'program', direction: 'right' }, { w: W * 0.3 });
    add(api, 'transcript', { referencePanel: 'history', direction: 'within' }, undefined, true);
    add(api, 'captions', { referencePanel: 'history', direction: 'within' }, undefined, true);
    for (const id of ['search', 'assistant', 'generate'] as const) add(api, id, { referencePanel: 'history', direction: 'within' }, undefined, true);
    api.getPanel('timeline')?.api.setActive();
    return;
  }
  // edit (기본): 위 = 소스(+효과 컨트롤·정보·작업 내역) | 프로그램, 아래 = 프로젝트(+자료·인덱스) | 도구 | 타임라인 | 미터
  add(api, 'source');
  add(api, 'effectControls', { referencePanel: 'source', direction: 'within' }, undefined, true);
  add(api, 'info', { referencePanel: 'source', direction: 'within' }, undefined, true);
  add(api, 'history', { referencePanel: 'source', direction: 'within' }, undefined, true);
  add(api, 'program', { referencePanel: 'source', direction: 'right' }, { w: W * 0.5 });
  // 아래 줄은 화면 전체 폭(기준 패널 없이 루트 아래에 붙인다)
  add(api, 'timeline', { direction: 'below' }, { h: H * 0.5 });
  add(api, 'project', { referencePanel: 'timeline', direction: 'left' }, { w: W * 0.26 });
  add(api, 'library', { referencePanel: 'project', direction: 'within' }, undefined, true);
  add(api, 'seqIndex', { referencePanel: 'project', direction: 'within' }, undefined, true);
  add(api, 'queue', { referencePanel: 'project', direction: 'within' }, undefined, true);
  add(api, 'effects', { referencePanel: 'project', direction: 'within' }, undefined, true);
  add(api, 'templates', { referencePanel: 'project', direction: 'within' }, undefined, true);
  add(api, 'properties', { referencePanel: 'source', direction: 'within' }, undefined, true);
  add(api, 'tools', { referencePanel: 'timeline', direction: 'left' }, { w: 48 });
  add(api, 'audioMeters', { referencePanel: 'timeline', direction: 'right' }, { w: 90 });
  add(api, 'audioMixer', { referencePanel: 'source', direction: 'within' }, undefined, true);
  add(api, 'transcript', { referencePanel: 'project', direction: 'within' }, undefined, true);
  add(api, 'captions', { referencePanel: 'source', direction: 'within' }, undefined, true);
  for (const id of ['search', 'assistant', 'generate'] as const) add(api, id, { referencePanel: 'project', direction: 'within' }, undefined, true);
  api.getPanel('project')?.api.setActive();
}

/** 창 메뉴에서 닫힌 패널을 다시 연다. */
export function reopenPanel(api: DockviewApi, id: PanelId) {
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return;
  }
  const anchor = api.activePanel ?? api.panels[0];
  add(api, id, anchor ? { referencePanel: anchor.id as PanelId, direction: 'within' } : undefined);
}
