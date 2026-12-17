'use client';
import { useEditor } from '@/model/store';

/** B10 작업 내역: 항목을 누르면 그 시점으로 이동한다. */
export function HistoryPanel() {
  const history = useEditor((s) => s.history);
  const jump = useEditor((s) => s.jumpTo);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const entries = [...history.past, ...history.future];
  const cursor = history.past.length - 1;
  return (
    <div className="panel" data-panel="history">
      <div className="section-head">
        <h3>작업 내역 <small>{history.past.length}/{entries.length}</small></h3>
        <span>
          <button onClick={undo} disabled={!history.past.length}>되돌리기</button>{' '}
          <button onClick={redo} disabled={!history.future.length}>다시 하기</button>
        </span>
      </div>
      <ol className="list history">
        <li className={`row ${cursor === -1 ? 'current' : ''}`} onClick={() => jump(-1)}>처음 상태</li>
        {entries.map((e, i) => (
          <li
            key={i}
            data-testid="history-entry"
            className={`row ${i === cursor ? 'current' : ''} ${i > cursor ? 'undone' : ''}`}
            onClick={() => jump(i)}
          >
            {e.label}
          </li>
        ))}
      </ol>
    </div>
  );
}
