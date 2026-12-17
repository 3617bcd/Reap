'use client';
import { useEffect, useState } from 'react';
import { Dialog } from './Dialog';
import { useApp } from './appStore';
import { useEditor } from '@/model/store';
import { listProjects, listVersions, type Version } from '@/storage/db';
import type { ProjectMeta } from '@/model/types';
import { restoreVersion } from '@/model/commands';
import { importArchive, newProject, openProject, peekArchive, saveVersionNow, type ArchivePeek } from './projectActions';

const fmt = (t: number) => new Date(t).toLocaleString('ko-KR');

export function NewProjectDialog() {
  const [name, setName] = useState('새 프로젝트');
  const ok = async () => {
    await newProject(name);
    useApp.getState().setDialog(null);
  };
  return (
    <Dialog title="새 프로젝트" width={420}>
      <label className="field"><span>이름</span>
        <input data-testid="new-project-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ok()} />
      </label>
      <div className="actions"><button className="primary" data-testid="new-project-ok" onClick={ok}>만들기</button></div>
    </Dialog>
  );
}

export function OpenProjectDialog() {
  const [list, setList] = useState<ProjectMeta[] | null>(null);
  const currentId = useEditor((s) => s.project?.id);
  useEffect(() => { void listProjects().then(setList); }, []);
  return (
    <Dialog title="프로젝트 열기">
      {!list ? <p className="muted">불러오는 중…</p> : (
        <ul className="list">
          {list.map((m) => (
            <li key={m.id} data-testid="project-list-item" className="row">
              <span className="grow">{m.name}{m.id === currentId && <small className="muted"> (열려 있음)</small>}</span>
              <small className="muted">{fmt(m.updatedAt)}</small>
              <button onClick={async () => { await openProject(m.id); useApp.getState().setDialog(null); }}>열기</button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

export function ImportArchiveDialog() {
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState<'copy' | 'continue'>('copy');
  const [peek, setPeek] = useState<{ file: File; info: ArchivePeek } | null>(null);
  const done = (msg: string | null) => (msg ? setErr(msg) : useApp.getState().setDialog(null));
  return (
    <Dialog title="아카이브 가져오기" width={480}>
      <p className="muted">내보낸 아카이브(.rea.json) 또는 미디어 묶음(.rea.zip)을 고르세요. 묶음의 미디어는 바로 연결되고, 새로고침한 뒤에는 다시 연결해야 합니다.</p>
      <fieldset className="row gap" aria-label="가져오는 방법">
        <label className="row"><input type="radio" name="archive-mode" data-testid="archive-mode-copy" checked={mode === 'copy'} onChange={() => { setMode('copy'); setPeek(null); }} /> 새 프로젝트로(사본)</label>
        <label className="row"><input type="radio" name="archive-mode" data-testid="archive-mode-continue" checked={mode === 'continue'} onChange={() => setMode('continue')} /> 같은 프로젝트로 이어 하기</label>
      </fieldset>
      {mode === 'continue' && <p className="muted small">다른 기기(휴대폰·태블릿·다른 컴퓨터)에서 하던 프로젝트를 같은 프로젝트로 엽니다. 이 컴퓨터에 같은 프로젝트가 있으면 지금 것을 버전 기록에 남기고 바꿉니다.</p>}
      <input
        data-testid="archive-input"
        type="file"
        accept=".json,.zip,application/json,application/zip"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          if (mode === 'copy') return done(await importArchive(f));
          const info = await peekArchive(f);
          if (typeof info === 'string') return setErr(info);
          setErr(null);
          setPeek({ file: f, info });
        }}
      />
      {peek && (
        <div data-testid="archive-peek" className="mt">
          <p>"{peek.info.name}" · {fmt(peek.info.updatedAt)} 저장{peek.info.mediaCount ? ` · 미디어 ${peek.info.mediaCount}개 포함` : ''}</p>
          {peek.info.local ? (
            <p data-testid="archive-peek-local" className={peek.info.local.updatedAt > peek.info.updatedAt ? 'warn' : 'muted'}>
              이 컴퓨터의 "{peek.info.local.name}"({fmt(peek.info.local.updatedAt)})를 바꿉니다{peek.info.local.updatedAt > peek.info.updatedAt ? '. 이 컴퓨터 것이 더 최근입니다' : ''}. 지금 것은 버전 기록에 남습니다.
            </p>
          ) : <p data-testid="archive-peek-local" className="muted">이 컴퓨터에는 없는 프로젝트입니다. 같은 프로젝트로 새로 엽니다.</p>}
          <div className="actions"><button className="primary" data-testid="archive-continue-ok" onClick={async () => done(await importArchive(peek.file, 'continue'))}>이어 하기</button></div>
        </div>
      )}
      {err && <p className="warn">{err}</p>}
    </Dialog>
  );
}

/** K5 버전 복원. 복원도 명령이라 되돌리기가 된다. */
export function VersionsDialog() {
  const project = useEditor((s) => s.project);
  const exec = useEditor((s) => s.exec);
  const [list, setList] = useState<Version[] | null>(null);
  const reload = () => {
    if (project) void listVersions(project.id).then(setList);
  };
  useEffect(reload, [project?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog title="버전 기록">
      <div className="row gap">
        <button data-testid="version-save-now" onClick={async () => { await saveVersionNow(); reload(); }}>지금 버전 저장</button>
        <small className="muted">자동 저장이 주기마다 버전을 남깁니다(환경설정 &gt; 자동 저장).</small>
      </div>
      {list && list.length === 0 && <p className="empty">저장된 버전이 없습니다.</p>}
      <ul className="list">
        {list?.map((v) => (
          <li key={v.id} data-testid="version-item" className="row">
            <span className="grow">{fmt(v.at)} <small className="muted">{v.label} · 빈 {v.project.bins.length} · 시퀀스 {v.project.sequences.length}</small></span>
            <button onClick={() => { exec(restoreVersion(v.project, fmt(v.at))); useApp.getState().setDialog(null); }}>복원</button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

export function SaveWorkspaceDialog({ onSave }: { onSave: (name: string) => void }) {
  const [name, setName] = useState('');
  const ok = () => { if (name.trim()) { onSave(name.trim()); useApp.getState().setDialog(null); } };
  return (
    <Dialog title="새 워크스페이스로 저장" width={400}>
      <label className="field"><span>이름</span>
        <input data-testid="ws-name-input" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ok()} />
      </label>
      <div className="actions"><button className="primary" data-testid="ws-name-ok" onClick={ok} disabled={!name.trim()}>저장</button></div>
    </Dialog>
  );
}
