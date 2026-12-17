'use client';
/** H6 내보내기 대기열 패널 */
import { cancelJob, clearFinished, downloadJob, startQueue, useQueue, type ExportJob } from '@/export/queue';
import { CODEC_LABEL } from '@/export/settings';
import { usePreviews, cancelPreviewRender } from '@/engine/preview';

const STATUS: Record<ExportJob['status'], string> = { waiting: '대기', running: '인코딩 중', done: '완료', failed: '실패', cancelled: '취소됨' };
const mb = (n?: number) => (n ? `${(n / 1e6).toFixed(1)}MB` : '');

export function QueuePanel() {
  const { jobs, running, autoStart } = useQueue();
  const preview = usePreviews((s) => s.job);
  const waiting = jobs.filter((j) => j.status === 'waiting').length;
  return (
    <div className="panel queue" data-panel="queue" data-testid="queue-panel">
      <div className="source-head">
        <b className="grow">내보내기 대기열</b>
        <button data-testid="queue-start" disabled={running || !waiting} onClick={startQueue}>{autoStart || running ? '시작' : `시작 (${waiting})`}</button>
        <button data-testid="queue-clear" onClick={() => void clearFinished()}>끝난 작업 지우기</button>
      </div>
      {preview && (
        <div className="row" data-testid="preview-job">
          <span className="grow">미리 렌더 {Math.round((preview.done / Math.max(1, preview.total)) * 100)}%</span>
          <button onClick={cancelPreviewRender}>취소</button>
        </div>
      )}
      {!jobs.length && <p className="muted">파일 &gt; 미디어 내보내기로 작업을 넣으면 여기서 차례로 인코딩합니다.</p>}
      <ul className="queue-list">
        {jobs.map((j) => {
          const pct = j.total ? Math.round((j.done / j.total) * 100) : 0;
          const secs = j.startedAt && j.finishedAt ? ((j.finishedAt - j.startedAt) / 1000).toFixed(1) : null;
          return (
            <li key={j.id} data-testid="queue-job" data-status={j.status} data-name={j.fileName} data-done={j.done} data-total={j.total} data-bytes={j.bytes ?? 0} data-provenance={j.provenance ? String(j.provenance.ok) : ''}>
              <div className="row">
                <b className="grow" title={j.fileName}>{j.fileName}</b>
                <span className={`chip st-${j.status}`}>{STATUS[j.status]}{j.status === 'running' && j.total ? ` ${pct}%` : ''}</span>
              </div>
              <div className="muted small">
                {j.seqName} · {j.settings.width}×{j.settings.height} · {CODEC_LABEL[j.settings.videoCodec]}{j.settings.audio ? ` + ${CODEC_LABEL[j.settings.audioCodec]}` : ''}
                {j.status === 'done' && ` · ${mb(j.bytes)}${secs ? ` · ${secs}초` : ''}`}
                {j.stage === 'provenance' && ' · 출처 정보 넣는 중'}
                {j.provenance?.ok && <span className="chip ok" data-testid="queue-provenance" title="서명한 출처 정보(C2PA)가 들어 있습니다"> 출처 정보</span>}
                {j.provenance && !j.provenance.ok && <span className="warn small" data-testid="queue-provenance-error"> 출처 정보를 넣지 못함: {j.provenance.error}</span>}
                {j.saveTo === 'picked' && ' · 고른 위치에 저장'}
              </div>
              {j.status === 'running' && <progress value={j.done} max={Math.max(1, j.total)} />}
              {j.error && <div className="warn small">{j.error}</div>}
              <div className="row">
                {(j.status === 'waiting' || j.status === 'running') && <button data-testid="queue-cancel" onClick={() => cancelJob(j.id)}>취소</button>}
                {j.status === 'done' && j.outPath && <button data-testid="queue-download" onClick={() => void downloadJob(j.id)}>{j.delivered ? '다시 내려받기' : '내려받기'}</button>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
