'use client';
import { useEffect, useRef } from 'react';
import { useApp } from './appStore';

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"]), summary';

export function Dialog({ title, children, width = 520 }: { title: string; children: React.ReactNode; width?: number }) {
  const close = () => useApp.getState().setDialog(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // K6 열면 첫 입력 칸(없으면 첫 버튼)으로 초점, 닫으면 연 자리로 돌려준다. Tab은 대화상자 안에서만 돈다
    const opener = document.activeElement as HTMLElement | null;
    const el = box.current;
    const list = () => [...(el?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((x) => x.offsetParent !== null);
    const first = list().find((x) => x.matches('input, select, textarea')) ?? list().find((x) => !x.matches('[data-testid="dialog-close"]')) ?? list()[0];
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useApp.getState().capturingKeys) close();
      if (e.key === 'Tab' && el) {
        const xs = list();
        if (!xs.length) return;
        const i = xs.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && (i <= 0)) { e.preventDefault(); xs[xs.length - 1].focus(); }
        else if (!e.shiftKey && i === xs.length - 1) { e.preventDefault(); xs[0].focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} style={{ width }} ref={box}>
        <header>
          <h2>{title}</h2>
          <button data-testid="dialog-close" className="icon" aria-label="닫기" onClick={close}>✕</button>
        </header>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );
}
