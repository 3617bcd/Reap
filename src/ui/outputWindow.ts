/**
 * K8 두 번째 모니터: 프로그램 화면을 따로 띄운 창에 그대로 비춘다(같은 출처 팝업, 화면 공유 없이 그림만 복사).
 * 다른 화면이 있으면(창 관리 API 허락 시) 그 화면 위치에 창을 연다. 전체 화면은 출력 창의 버튼·두 번 누르기·F 키로
 * (브라우저는 사용자가 그 창에서 누른 동작으로만 전체 화면을 허락한다).
 */
import { create } from 'zustand';
import { announce } from './a11y';

interface OutputState {
  open: boolean;
  /** 출력 창이 놓인 화면 이름(알 수 있을 때) */
  screen: string;
  /** 비춘 프레임 수(확인용) */
  frames: number;
  /** 화면 아래 타임코드 보이기 */
  showTc: boolean;
}
export const useOutput = create<OutputState>(() => ({ open: false, screen: '', frames: 0, showTc: false }));

let win: Window | null = null;
let last: HTMLCanvasElement | null = null;
let lastTc = '';
let lastFrame = -1;
let watch = 0;

export const isOutputOpen = () => !!win && !win.closed;



let version = 0;

/** 출력 창이 읽어 가는 지금 화면(출력 창 쪽이 그림이 바뀔 때마다 자기 캔버스에 옮겨 그린다) */
function exposeSource() {
  if (typeof window === 'undefined') return;
  (window as unknown as { __reaOutputSource?: () => unknown }).__reaOutputSource = () => ({
    canvas: last, frame: lastFrame, tc: lastTc, showTc: useOutput.getState().showTc, v: version,
  });
}
exposeSource();
if (typeof window !== 'undefined') (window as unknown as { __reaOutputPainted?: () => void }).__reaOutputPainted = () => outputPainted();

/** 출력 창이 한 장 옮겨 그렸다고 알린다(확인용 수) */
export function outputPainted() { useOutput.setState((s) => ({ frames: s.frames + 1 })); }

/** 프로그램 모니터가 프레임을 다 그릴 때마다 부른다 */
export function mirrorProgramFrame(canvas: HTMLCanvasElement | null, frame: number, tc = '') {
  if (!canvas) return;
  last = canvas;
  lastTc = tc;
  lastFrame = frame;
  version++;
}

/** 다른 화면 위치(창 관리 API). 허락되지 않거나 화면이 하나면 null */
async function otherScreen(): Promise<{ left: number; top: number; width: number; height: number; label: string } | null> {
  const w = window as unknown as { getScreenDetails?: () => Promise<{ screens: { availLeft: number; availTop: number; availWidth: number; availHeight: number; label?: string; isPrimary?: boolean }[]; currentScreen: unknown }> };
  if (!w.getScreenDetails) return null;
  try {
    const d = await w.getScreenDetails();
    const other = d.screens.find((s) => s !== d.currentScreen);
    return other ? { left: other.availLeft, top: other.availTop, width: other.availWidth, height: other.availHeight, label: other.label ?? '다른 화면' } : null;
  } catch {
    return null;
  }
}

export async function openOutput(): Promise<boolean> {
  if (isOutputOpen()) { win!.focus(); return true; }
  // 창은 누른 동작 안에서 바로 열어야 막히지 않는다. 다른 화면 위치는 연 뒤에 옮긴다
  const w = window.open('/output', 'rea-program-output', 'popup,width=960,height=540');
  if (!w) {
    announce('출력 창이 막혔습니다. 브라우저에서 이 사이트의 팝업을 허용하세요.');
    return false;
  }
  win = w;
  useOutput.setState({ open: true, screen: '', frames: 0 });
  clearInterval(watch);
  watch = window.setInterval(() => { if (!isOutputOpen()) closeOutput(); }, 500);
  const sc = await otherScreen();
  if (sc && isOutputOpen()) {
    try { w.moveTo(sc.left, sc.top); w.resizeTo(sc.width, sc.height); } catch { /* 옮기지 못하면 그대로 */ }
    useOutput.setState({ screen: sc.label });
  }
  announce(`프로그램 출력 창을 열었습니다${sc ? `: ${sc.label}` : ''}`);
  return true;
}

export function closeOutput() {
  clearInterval(watch);
  if (win && !win.closed) win.close();
  win = null;
  if (useOutput.getState().open) announce('프로그램 출력 창을 닫았습니다');
  useOutput.setState({ open: false, screen: '' });
}

/** 출력 창 전체 화면(출력 창에서 누른 동작이 아니면 브라우저가 거절할 수 있다. 그때는 창 안 버튼을 안내) */
export async function outputFullscreen(): Promise<boolean> {
  if (!isOutputOpen()) return false;
  try {
    if (win!.document.fullscreenElement) return true;
    await win!.document.documentElement.requestFullscreen();
    return true;
  } catch {
    win!.focus();
    announce('출력 창에서 전체 화면 버튼을 누르거나 F 키를 누르세요');
    return false;
  }
}
