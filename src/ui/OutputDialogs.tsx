'use client';
/** H3 교환 형식 내보내기, A1 사용 미디어 모으기 */
import { useMemo, useState } from 'react';
import { useEditor } from '@/model/store';
import { tracksOf } from '@/model/timeline';
import { toEdl, toFcpXml } from '@/export/interchange';
import { safeFileName } from '@/export/settings';
import { activeSeq } from './editActions';
import { Dialog } from './Dialog';
import { useApp } from './appStore';
import { collectProject, planCollect } from './projectActions';

function download(text: string, name: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export function InterchangeDialog({ initial }: { initial: 'edl' | 'xml' }) {
  const project = useEditor((s) => s.project);
  const seq = activeSeq();
  const [fmt, setFmt] = useState<'edl' | 'xml'>(initial);
  const [vt, setVt] = useState(0);
  const [audio, setAudio] = useState(true);
  if (!project || !seq) return <Dialog title="교환 형식 내보내기"><p className="muted">내보낼 시퀀스를 타임라인에서 여세요.</p></Dialog>;
  const videoTracks = tracksOf(seq, 'video');
  const run = () => {
    const base = safeFileName(seq.name);
    if (fmt === 'edl') download(toEdl(project, seq, { videoTrack: vt, audio }), `${base}${videoTracks.length > 1 ? `-${videoTracks[vt].name}` : ''}.edl`, 'text/plain');
    else download(toFcpXml(project, seq), `${base}.xml`, 'application/xml');
    useApp.getState().setDialog(null);
  };
  return (
    <Dialog title="교환 형식 내보내기" width={460}>
      <label className="field"><span>형식</span>
        <select data-testid="xchg-format" value={fmt} onChange={(e) => setFmt(e.target.value as 'edl' | 'xml')}>
          <option value="edl">EDL (CMX3600)</option>
          <option value="xml">FCP XML</option>
        </select>
      </label>
      {fmt === 'edl' ? (
        <>
          <label className="field"><span>비디오 트랙(EDL은 영상 트랙 하나만 담습니다)</span>
            <select data-testid="xchg-track" value={vt} onChange={(e) => setVt(Number(e.target.value))}>
              {videoTracks.map((t, i) => <option key={t.id} value={i}>{t.name}</option>)}
            </select>
          </label>
          <label className="field inline"><input data-testid="xchg-audio" type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} /><span>오디오 A1~A4 함께</span></label>
        </>
      ) : (
        <p className="muted">모든 트랙·중첩 시퀀스·속도 변경을 담습니다. 효과·변형은 담지 않습니다.</p>
      )}
      <p className="muted">원본 경로는 브라우저가 알 수 없어 파일 이름만 적습니다. 받는 편집기에서 미디어를 다시 연결하세요.</p>
      <div className="actions"><button className="primary" data-testid="xchg-export" onClick={run}>내보내기</button></div>
    </Dialog>
  );
}

const fmtMB = (n: number) => `${(n / 1e6).toFixed(1)}MB`;

export function CollectDialog() {
  const project = useEditor((s) => s.project);
  const seq = activeSeq();
  const [picked, setPicked] = useState<string[]>(() => (seq ? [seq.id] : project?.sequences.map((s) => s.id) ?? []));
  const [unused, setUnused] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const plan = useMemo(() => (project ? planCollect(project, { seqIds: picked, includeUnused: unused }) : null), [project, picked, unused]);
  if (!project || !plan) return null;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const run = async () => {
    setErr(null);
    setBusy(0);
    const msg = await collectProject({ seqIds: picked, includeUnused: unused }, (d, t) => setBusy(t ? d / t : 1));
    setBusy(null);
    if (msg) setErr(msg);
    else useApp.getState().setDialog(null);
  };
  return (
    <Dialog title="사용 미디어 모으기" width={480}>
      <p className="muted">고른 시퀀스가 쓰는 미디어만 프로젝트와 함께 묶음 파일(.rea.zip) 하나로 내려받습니다. 다른 컴퓨터에서는 아카이브 가져오기로 엽니다.</p>
      <div className="field"><span>시퀀스</span>
        {project.sequences.map((s) => (
          <label key={s.id} className="field inline">
            <input type="checkbox" data-testid="collect-seq" data-seq-id={s.id} checked={picked.includes(s.id)} onChange={() => toggle(s.id)} />
            <span>{s.name}</span>
          </label>
        ))}
      </div>
      <label className="field inline"><input data-testid="collect-unused" type="checkbox" checked={unused} onChange={(e) => setUnused(e.target.checked)} /><span>쓰지 않는 자산·시퀀스도 넣기</span></label>
      <p data-testid="collect-summary" className="muted" data-files={plan.files.length} data-assets={plan.project.assets.length} data-missing={plan.missing.length}>
        미디어 {plan.files.length}개 · {fmtMB(plan.bytes)} · 자산 {plan.project.assets.length}개 · 시퀀스 {plan.project.sequences.length}개
      </p>
      {plan.missing.length > 0 && <p className="warn">원본이 연결되지 않은 미디어: {plan.missing.join(', ')}</p>}
      {err && <p className="warn" data-testid="collect-error">{err}</p>}
      <div className="actions">
        {busy !== null && <span className="muted">묶는 중 {Math.round(busy * 100)}%</span>}
        <button className="primary" data-testid="collect-run" disabled={busy !== null || !picked.length || plan.missing.length > 0} onClick={() => void run()}>모아서 내려받기</button>
      </div>
    </Dialog>
  );
}
