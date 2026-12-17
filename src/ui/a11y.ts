/**
 * K6 접근성 공용: 화면 읽기 프로그램에 알리는 말(aria-live), 패널 사이 키보드 이동 순서.
 */
import { create } from 'zustand';

/** 알림 한 줄. n이 바뀌면 같은 글이라도 다시 읽힌다 */
export const useAnnounce = create<{ text: string; n: number }>(() => ({ text: '', n: 0 }));

export function announce(text: string) {
  useAnnounce.setState((s) => ({ text, n: s.n + 1 }));
}

/** F6으로 돌아다니는 패널 순서(열려 있는 것만) */
export const PANEL_CYCLE = ['project', 'source', 'timeline', 'program', 'effectControls', 'effects', 'audioMixer', 'history'] as const;

/** 지금 패널 다음(또는 앞) 패널. 목록에 없으면 첫 패널 */
export function nextPanel(open: string[], current: string | null, dir: 1 | -1): string | null {
  const order = [...PANEL_CYCLE.filter((id) => open.includes(id)), ...open.filter((id) => !(PANEL_CYCLE as readonly string[]).includes(id))];
  if (!order.length) return null;
  const i = current ? order.indexOf(current) : -1;
  if (i < 0) return order[dir === 1 ? 0 : order.length - 1];
  return order[(i + dir + order.length) % order.length];
}
