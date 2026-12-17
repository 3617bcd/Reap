import { create } from 'zustand';

/** B4 도구 10종 */
export const TOOLS = [
  { id: 'select', label: '선택', key: 'V', icon: '↖' },
  { id: 'track', label: '앞쪽 트랙 선택', key: 'A', icon: '⇥' },
  { id: 'ripple', label: '리플 편집', key: 'B', icon: '⟺' },
  { id: 'roll', label: '롤 편집', key: 'N', icon: '⇹' },
  { id: 'slip', label: '슬립', key: 'Y', icon: '↔' },
  { id: 'slide', label: '슬라이드', key: 'U', icon: '⇄' },
  { id: 'razor', label: '자르기', key: 'C', icon: '✂' },
  { id: 'pen', label: '펜(속도 키)', key: 'P', icon: '✎' },
  { id: 'hand', label: '손', key: 'H', icon: '✋' },
  { id: 'text', label: '텍스트', key: 'T', icon: 'T' },
] as const;
export type ToolId = (typeof TOOLS)[number]['id'];

export type Quality = 1 | 2 | 4;

interface TimelineUi {
  /** 타임라인에 열린 시퀀스 탭과 지금 보는 시퀀스 */
  openSeqIds: string[];
  activeSeqId: string | null;
  /** 시퀀스별 재생 헤드(프레임) */
  playheads: Record<string, number>;
  tool: ToolId;
  selectedClipIds: string[];
  /** E4 고른 전환(클립 id + 어느 쪽). 클립을 고르면 풀린다 */
  selectedTransition: { clipId: string; side: 'in' | 'out' } | null;
  /** 1프레임당 픽셀 */
  zoom: number;
  scrollX: number;
  snap: boolean;
  /** 소스를 넣을 대상 트랙(종류 안에서 몇 번째) */
  targetVideo: number;
  targetAudio: number;
  /** 단축키(재생·프레임 이동)가 향할 모니터 */
  activeMonitor: 'source' | 'program';
  quality: Quality;
  safeArea: boolean;
  compare: boolean;
  /** B8 프로그램 모니터 멀티캠 보기(앵글 격자) */
  multicam: boolean;
  set: (p: Partial<TimelineUi>) => void;
  openSeq: (id: string) => void;
  closeSeq: (id: string) => void;
  setPlayhead: (frame: number, seqId?: string) => void;
}

export const useTimeline = create<TimelineUi>((setState, getState) => ({
  openSeqIds: [],
  activeSeqId: null,
  playheads: {},
  tool: 'select',
  selectedClipIds: [],
  selectedTransition: null,
  zoom: 4,
  scrollX: 0,
  snap: true,
  targetVideo: 0,
  targetAudio: 0,
  activeMonitor: 'source',
  quality: 1,
  safeArea: false,
  compare: false,
  multicam: false,
  set: (p) => setState('selectedClipIds' in p && !('selectedTransition' in p) ? { ...p, selectedTransition: null } : p),
  openSeq: (id) => {
    const { openSeqIds } = getState();
    setState({ openSeqIds: openSeqIds.includes(id) ? openSeqIds : [...openSeqIds, id], activeSeqId: id, selectedClipIds: [] });
  },
  closeSeq: (id) => {
    const { openSeqIds, activeSeqId } = getState();
    const rest = openSeqIds.filter((x) => x !== id);
    setState({ openSeqIds: rest, activeSeqId: activeSeqId === id ? rest[rest.length - 1] ?? null : activeSeqId });
  },
  setPlayhead: (frame, seqId) => {
    const id = seqId ?? getState().activeSeqId;
    if (!id) return;
    setState({ playheads: { ...getState().playheads, [id]: Math.max(0, Math.round(frame)) } });
  },
}));

export const playheadOf = (seqId: string | null) => (seqId ? useTimeline.getState().playheads[seqId] ?? 0 : 0);

/** 단축키가 프로그램 모니터 동작을 부르는 통로 */
export const programBus: Partial<Record<'playPause' | 'stepBack' | 'stepFwd' | 'goStart' | 'goEnd', () => void>> & { camera?: (angle: number) => void } = {};
