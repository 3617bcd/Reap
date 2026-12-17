'use client';
import { useEffect, useLayoutEffect, useState } from 'react';
import { useApp } from './appStore';

/** K10 앱 안 둘러보기. 문구는 이 앱용으로 새로 썼다. */
const STEPS = [
  { target: '[data-tour="menubar"]', title: '메뉴', body: '파일·편집·창·도움말 메뉴에서 프로젝트 관리, 되돌리기, 단축키, 환경설정을 엽니다.' },
  { target: '[data-tour="workspaces"]', title: '워크스페이스', body: '편집·조립·오디오 배치를 오갑니다. 바꾼 배치는 워크스페이스마다 저장되고, 초기화로 기본 배치로 돌아갑니다.' },
  { target: '[data-tour="dock"]', title: '패널', body: '탭을 끌어 다른 묶음이나 가장자리에 놓으면 옮겨집니다. 묶음 오른쪽 위 버튼으로 떠 있는 창으로 빼거나 최대화합니다.' },
  { target: '[data-panel="project"]', title: '프로젝트 패널', body: '프로젝트 이름, 빈(폴더), 시퀀스를 관리합니다. 빈 이름은 두 번 눌러 바꿉니다.' },
  { target: '[data-tour="status"]', title: '저장과 되돌리기', body: '모든 변경은 바로 저장됩니다. Ctrl(Cmd)+Z로 몇 번이든 되돌리고, 작업 내역 패널에서 원하는 시점으로 갑니다.' },
];

export function Tour() {
  const setTour = useApp((s) => s.setTour);
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = STEPS[i];

  useLayoutEffect(() => {
    const el = document.querySelector(step.target);
    setRect(el ? el.getBoundingClientRect() : null);
  }, [step.target]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setTour(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setTour]);

  const cardStyle: React.CSSProperties = rect
    ? { left: Math.min(window.innerWidth - 380, Math.max(12, rect.left)), top: rect.bottom + 12 > window.innerHeight - 200 ? Math.max(12, rect.top - 190) : rect.bottom + 12 }
    : { left: '50%', top: '40%', transform: 'translate(-50%, -50%)' };

  return (
    <div className="tour" data-testid="tour">
      {rect && <div className="tour-hole" style={{ left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8 }} />}
      <div className="tour-card" style={cardStyle} role="dialog" aria-label="둘러보기">
        <small data-testid="tour-step" className="muted">{i + 1} / {STEPS.length}</small>
        <h3>{step.title}</h3>
        <p>{step.body}</p>
        <div className="actions">
          <button data-testid="tour-skip" onClick={() => setTour(false)}>{i === STEPS.length - 1 ? '닫기' : '건너뛰기'}</button>
          {i > 0 && <button onClick={() => setI(i - 1)}>이전</button>}
          {i < STEPS.length - 1 && <button className="primary" data-testid="tour-next" onClick={() => setI(i + 1)}>다음</button>}
        </div>
      </div>
    </div>
  );
}
