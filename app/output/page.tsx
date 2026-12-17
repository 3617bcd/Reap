'use client';
/**
 * K8 프로그램 출력 창(두 번째 모니터). 편집기 창이 이 창의 캔버스에 프로그램 화면을 그려 넣는다(src/ui/outputWindow.ts).
 * 전체 화면은 이 창에서 누른 동작으로만 켜진다: 버튼, 두 번 누르기, F 키.
 */
import { useEffect } from 'react';

export default function OutputPage() {
  useEffect(() => {
    document.title = '프로그램 출력';
    const fs = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
    const onKey = (e: KeyboardEvent) => { if (e.key === 'f' || e.key === 'F') void fs(); };
    window.addEventListener('keydown', onKey);
    (window as unknown as { __reaToggleFullscreen: () => void }).__reaToggleFullscreen = () => void fs();
    // 편집기 창(opener)의 프로그램 화면이 바뀔 때마다 옮겨 그린다
    type Src = { canvas: HTMLCanvasElement | null; frame: number; tc: string; showTc: boolean; v: number };
    let seen = -1;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      let src: Src | undefined;
      try { src = (window.opener as { __reaOutputSource?: () => Src } | null)?.__reaOutputSource?.(); } catch { src = undefined; }
      const c = document.getElementById('out') as HTMLCanvasElement | null;
      const tc = document.getElementById('tc');
      if (!src?.canvas || !c || src.v === seen) return;
      seen = src.v;
      if (c.width !== src.canvas.width || c.height !== src.canvas.height) { c.width = src.canvas.width; c.height = src.canvas.height; }
      c.getContext('2d')!.drawImage(src.canvas, 0, 0);
      c.dataset.frame = String(src.frame);
      if (tc) { tc.textContent = src.tc; tc.style.display = src.showTc ? 'block' : 'none'; }
      try { (window.opener as { __reaOutputPainted?: () => void } | null)?.__reaOutputPainted?.(); } catch { /* 편집기 창이 닫힘 */ }
    };
    raf = requestAnimationFrame(tick);
    return () => { window.removeEventListener('keydown', onKey); cancelAnimationFrame(raf); };
  }, []);
  const toggle = () => (window as unknown as { __reaToggleFullscreen?: () => void }).__reaToggleFullscreen?.();
  return (
    <div className="output-page">
      <canvas id="out" data-testid="output-canvas" width={16} height={9} aria-label="프로그램 출력" onDoubleClick={toggle} />
      <div id="tc" data-testid="output-tc" className="output-tc" />
      <div className="output-bar">
        <button data-testid="output-fullscreen" title="전체 화면 (F, 두 번 누르기)" onClick={toggle}>전체 화면</button>
        <button title="창 닫기" onClick={() => window.close()}>닫기</button>
      </div>
    </div>
  );
}
