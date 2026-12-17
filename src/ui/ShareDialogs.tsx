'use client';
/** M9 후반부 대화상자: I4 프로덕션 · I2 검토 링크·검토 댓글 가져오기 · I1 팀 프로젝트 */
import { useEffect, useMemo, useState } from 'react';
import { Dialog } from './Dialog';
import { useApp } from './appStore';
import { useEditor } from '@/model/store';
import { listProjects, loadProject } from '@/storage/db';
import type { Project, ProjectMeta } from '@/model/types';
import * as rv from '@/model/review';
import { framesToTimecode } from '@/model/time';
import { useTimeline } from './timelineStore';
import {
  addToProduction, createProduction, dissolveProduction, importSequenceFrom, loadProductions, moveInProduction,
  openFromProduction, removeFromProduction, renameProduction, useProductions,
} from './productionActions';
import { checkIn, checkOut, openFromFolder, setTeamUser, shareToFolder, unlink, useTeam } from './teamActions';
import { teamLabel } from '@/model/team';
import { mcpTools, setMcp, useMcp } from '@/ai/mcpLink';

const close = () => useApp.getState().setDialog(null);

function download(text: string, name: string, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
const fileSafe = (n: string) => n.replace(/[^\p{L}\p{N} _.-]/gu, '').trim() || 'review';

// ---------- I4 프로덕션 ----------
export function ProductionsDialog() {
  const list = useProductions((s) => s.list);
  const current = useEditor((s) => s.project);
  const [metas, setMetas] = useState<ProjectMeta[]>([]);
  const [name, setName] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [seqs, setSeqs] = useState<Record<string, Project>>({});
  useEffect(() => { void loadProductions(); void listProjects().then(setMetas); }, []);
  const ids = list.flatMap((p) => p.projectIds).join(',');
  useEffect(() => {
    // 프로덕션 안 프로젝트들의 시퀀스 목록(가져오기 고르기용)
    void (async () => {
      const out: Record<string, Project> = {};
      for (const id of ids.split(',').filter(Boolean)) { const p = await loadProject(id); if (p) out[id] = p; }
      setSeqs(out);
    })();
  }, [ids, current?.updatedAt]);
  const nameOf = (id: string) => (id === current?.id ? current.name : metas.find((m) => m.id === id)?.name ?? '(지워진 프로젝트)');
  const inAny = new Set(list.flatMap((p) => p.projectIds));
  return (
    <Dialog title="프로덕션" width={620}>
      <p className="muted">여러 프로젝트(에피소드·릴)를 묶어 순서대로 관리합니다. 같은 프로덕션 안에서는 다른 프로젝트의 시퀀스를 가져올 수 있고, 미디어 원본 연결은 함께 씁니다.</p>
      <div className="row gap">
        <input data-testid="production-name" className="grow" placeholder="새 프로덕션 이름 (예: 시즌 1)" value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) { void createProduction(name); setName(''); } }} />
        <button data-testid="production-create" className="primary" disabled={!name.trim()} onClick={() => { void createProduction(name); setName(''); }}>만들기</button>
      </div>
      {note && <p data-testid="production-note" className="note mt" role="status">{note}</p>}
      {list.length === 0 && <p className="empty mt">아직 프로덕션이 없습니다.</p>}
      {list.map((prod) => {
        const candidates = metas.filter((m) => !prod.projectIds.includes(m.id));
        const importable = prod.projectIds.filter((id) => id !== current?.id && current && prod.projectIds.includes(current.id))
          .flatMap((id) => (seqs[id]?.sequences ?? []).filter((s) => !s.multicam).map((s) => ({ key: `${id}|${s.id}`, label: `${nameOf(id)} / ${s.name}` })));
        return (
          <section key={prod.id} data-testid="production-card" className="card mt" aria-label={`프로덕션 ${prod.name}`}>
            <header className="row gap">
              <RenameTitle name={prod.name} onRename={(n) => void renameProduction(prod.id, n)} />
              <small className="muted">프로젝트 {prod.projectIds.length}개</small>
              <button className="ghost" title="프로덕션 묶음만 풀고 프로젝트는 남깁니다" onClick={() => void dissolveProduction(prod.id)}>묶음 풀기</button>
            </header>
            <ol className="list">
              {prod.projectIds.map((id, i) => (
                <li key={id} data-testid="production-project" className="row gap">
                  <span className="grow">{i + 1}. {nameOf(id)}{id === current?.id && <small className="muted"> (열려 있음)</small>}</span>
                  <button data-testid="production-move-up" aria-label={`${nameOf(id)} 위로`} disabled={i === 0} onClick={() => void moveInProduction(prod.id, id, -1)}>▲</button>
                  <button data-testid="production-move-down" aria-label={`${nameOf(id)} 아래로`} disabled={i === prod.projectIds.length - 1} onClick={() => void moveInProduction(prod.id, id, 1)}>▼</button>
                  <button data-testid="production-open" disabled={id === current?.id} onClick={async () => { await openFromProduction(id); close(); }}>열기</button>
                  <button className="ghost" data-testid="production-remove" onClick={() => void removeFromProduction(prod.id, id)}>빼기</button>
                </li>
              ))}
            </ol>
            <AddRow prodId={prod.id} options={candidates.map((m) => ({ id: m.id, label: m.name + (inAny.has(m.id) ? ' (다른 프로덕션에서 옮김)' : '') }))} />
            {current && prod.projectIds.includes(current.id) && (
              <ImportRow options={importable} onImport={async (key) => {
                const [pid, sid] = key.split('|');
                setNote(await importSequenceFrom(pid, sid));
              }} />
            )}
          </section>
        );
      })}
    </Dialog>
  );
}

function RenameTitle({ name, onRename }: { name: string; onRename: (n: string) => void }) {
  const [edit, setEdit] = useState(false);
  if (!edit) return (<><h3 className="grow" data-testid="production-title">{name}</h3><button className="ghost" onClick={() => setEdit(true)}>이름 바꾸기</button></>);
  return (
    <input aria-label="프로덕션 이름" className="grow" autoFocus defaultValue={name}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.stopPropagation(); setEdit(false); } }}
      onBlur={(e) => { if (e.target.value.trim() && e.target.value !== name) onRename(e.target.value); setEdit(false); }} />
  );
}

function AddRow({ prodId, options }: { prodId: string; options: { id: string; label: string }[] }) {
  const [pick, setPick] = useState('');
  const value = options.some((o) => o.id === pick) ? pick : options[0]?.id ?? '';
  return (
    <div className="row gap mt">
      <select data-testid="production-add-select" aria-label="넣을 프로젝트" className="grow" value={value} onChange={(e) => setPick(e.target.value)} disabled={!options.length}>
        {options.map((o) => <option key={o.id} value={o.id} label={o.label.replace(/ \(다른 프로덕션에서 옮김\)$/, '')}>{o.label}</option>)}
      </select>
      <button data-testid="production-add" disabled={!value} onClick={() => void addToProduction(prodId, value)}>프로젝트 넣기</button>
    </div>
  );
}

function ImportRow({ options, onImport }: { options: { key: string; label: string }[]; onImport: (key: string) => void }) {
  const [pick, setPick] = useState('');
  const value = options.some((o) => o.key === pick) ? pick : options[0]?.key ?? '';
  return (
    <div className="row gap mt">
      <select data-testid="production-seq-select" aria-label="가져올 시퀀스" className="grow" value={value} onChange={(e) => setPick(e.target.value)} disabled={!options.length}>
        {options.length === 0 && <option value="">가져올 시퀀스가 없습니다</option>}
        {options.map((o) => <option key={o.key} value={o.key} label={o.label}>{o.label}</option>)}
      </select>
      <button data-testid="production-seq-import" disabled={!value} onClick={() => onImport(value)}>이 프로젝트로 시퀀스 가져오기</button>
    </div>
  );
}

// ---------- I2 검토 링크 ----------
function useTargetSeq() {
  const project = useEditor((s) => s.project);
  const active = useTimeline((s) => s.activeSeqId);
  const seqs = (project?.sequences ?? []).filter((s) => !s.multicam);
  return { project, seqs, initial: seqs.find((s) => s.id === active)?.id ?? seqs[0]?.id ?? '' };
}

export function ReviewLinkDialog() {
  const { project, seqs, initial } = useTargetSeq();
  const [seqId, setSeqId] = useState(initial);
  const seq = seqs.find((s) => s.id === seqId);
  const href = typeof location !== 'undefined' ? `${location.origin}/review` : '/review';
  return (
    <Dialog title="검토 링크 만들기" width={560}>
      {!seq || !project ? <p className="empty">시퀀스가 없습니다.</p> : (<>
        <label className="field"><span>시퀀스</span>
          <select data-testid="review-seq" value={seqId} onChange={(e) => setSeqId(e.target.value)}>{seqs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </label>
        <ol className="steps">
          <li>이 시퀀스를 영상으로 내보냅니다(파일 &gt; 미디어 내보내기). 인·아웃이 있으면 그 구간입니다: 시작 {framesToTimecode(seq.inFrame ?? 0, seq.fps)}.</li>
          <li>검토 묶음을 내려받아 영상과 함께 검토자에게 보냅니다(메일·메신저·공유 폴더).</li>
          <li>검토자는 같은 편집기의 검토 페이지에서 두 파일을 열고 댓글을 단 뒤 댓글 파일을 돌려줍니다.</li>
          <li>파일 &gt; 검토 댓글 가져오기로 시퀀스 마커에 넣습니다.</li>
        </ol>
        <div className="row gap">
          <button data-testid="review-package-download" className="primary" onClick={() => download(JSON.stringify(rv.makePackage(project, seq), null, 2), `${fileSafe(seq.name)}.rea-review.json`)}>검토 묶음 내려받기</button>
          <a data-testid="review-link" href={href} target="_blank" rel="noreferrer">검토 페이지 열기</a>
          <button className="ghost" onClick={() => void navigator.clipboard?.writeText(href)}>링크 복사</button>
        </div>
        <p className="muted small mt">서버 없이 쓰므로(로컬 실행) 링크는 이 편집기를 띄운 컴퓨터에서 열립니다. 다른 컴퓨터의 검토자는 같은 편집기를 실행하거나 묶음을 받은 사람이 엽니다.</p>
      </>)}
    </Dialog>
  );
}

export function ImportReviewDialog() {
  const { seqs, initial } = useTargetSeq();
  const exec = useEditor((s) => s.exec);
  const [seqId, setSeqId] = useState(initial);
  const [parsed, setParsed] = useState<rv.ParsedReview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [offsetText, setOffsetText] = useState<string | null>(null);
  const seq = seqs.find((s) => s.id === seqId);
  const offset = offsetText === null ? undefined : Math.max(0, Math.round(Number(offsetText) || 0));
  const plan = useMemo(() => (seq && parsed ? rv.planMarkers(seq, parsed, { offset }) : []), [seq, parsed, offset]);
  const dup = plan.filter((x) => x.duplicate).length;
  return (
    <Dialog title="검토 댓글 가져오기" width={620}>
      <p className="muted">검토 페이지에서 받은 댓글 파일(.rea-review.json), 또는 한 줄에 "타임코드 이름: 댓글"이 적힌 글 파일·CSV를 고르세요.</p>
      <input data-testid="review-file-input" type="file" accept=".json,.txt,.csv,text/plain,application/json"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const r = rv.parseReview(await f.text(), seq?.fps ?? 30);
          if (typeof r === 'string') { setErr(r); setParsed(null); return; }
          setErr(null);
          setParsed(r);
          setOffsetText(null);
          if (r.pkg?.sequenceId && seqs.some((s) => s.id === r.pkg!.sequenceId)) setSeqId(r.pkg.sequenceId);
        }} />
      {err && <p className="warn">{err}</p>}
      {parsed && seq && (<>
        <div className="row gap mt">
          <label className="field grow"><span>넣을 시퀀스</span>
            <select data-testid="review-target-seq" value={seqId} onChange={(e) => setSeqId(e.target.value)}>{seqs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          </label>
          <label className="field"><span>영상 0초 = 시퀀스 프레임</span>
            <input data-testid="review-offset" type="number" min={0} value={offsetText ?? String(parsed.pkg?.startFrame ?? 0)} onChange={(e) => setOffsetText(e.target.value)} />
          </label>
        </div>
        <p data-testid="review-preview-note" className="muted small">
          댓글 {plan.length}개{parsed.pkg ? ` · ${parsed.pkg.title} (${parsed.pkg.fps}fps)` : ''}{dup ? ` · 이미 있는 댓글 ${dup}개는 넣지 않음` : ''}{parsed.skipped ? ` · 읽지 못한 줄 ${parsed.skipped}개` : ''}
        </p>
        <ul className="list" style={{ maxHeight: 220, overflow: 'auto' }}>
          {plan.map((x) => (
            <li key={x.marker.id} data-testid="review-preview-row" className="row gap" data-duplicate={x.duplicate}>
              <code>{framesToTimecode(x.frame, seq.fps)}</code>
              <span className="grow">{x.marker.label && <b>{x.marker.label}: </b>}{x.marker.note}</span>
              {x.duplicate && <small className="muted">이미 있음</small>}
            </li>
          ))}
        </ul>
        <div className="actions">
          <button data-testid="review-import-ok" className="primary" disabled={plan.length === dup} onClick={() => { exec(rv.importMarkers(seq.id, plan)); close(); }}>
            마커 {plan.length - dup}개 넣기
          </button>
        </div>
      </>)}
    </Dialog>
  );
}

// ---------- I1 팀 프로젝트 ----------
export function TeamDialog() {
  const t = useTeam();
  const project = useEditor((s) => s.project);
  const linked = t.link && t.link.projectId === project?.id;
  return (
    <Dialog title="팀 프로젝트" width={560}>
      <p className="muted">공유 폴더(동기화 폴더·NAS)에 프로젝트를 두고 한 번에 한 사람만 고칩니다. 편집을 시작한 사람이 잠금을 갖고, 다른 사람은 읽기 전용으로 보다가 올라온 버전을 자동으로 받습니다. 미디어 원본은 각자 다시 연결합니다.</p>
      <label className="field"><span>내 이름(잠금·올린 사람 표시)</span>
        <input data-testid="team-user" value={t.user} onChange={(e) => void setTeamUser(e.target.value)} placeholder="예: 김편집" />
      </label>
      {!linked ? (
        <div className="row gap mt">
          <button data-testid="team-share" className="primary" disabled={t.busy || !t.user.trim()} onClick={() => void shareToFolder()}>지금 프로젝트를 팀 폴더로 공유…</button>
          <button data-testid="team-open" disabled={t.busy || !t.user.trim()} onClick={() => void openFromFolder()}>팀 폴더 열기…</button>
        </div>
      ) : (<>
        <p data-testid="team-state" data-state={t.state ?? ''} className="mt">폴더 "{t.link!.dirName}" · {teamLabel(t.state ?? 'free', t.lock, t.link!.baseVersion)}</p>
        <div className="row gap wrap">
          <button data-testid="team-checkout" className="primary" disabled={t.busy || t.state === 'mine' || t.state === 'other'} onClick={() => void checkOut()}>편집 시작</button>
          <button data-testid="team-checkin" disabled={t.busy || t.state !== 'mine'} onClick={() => void checkIn(false)}>올리기</button>
          <button data-testid="team-release" disabled={t.busy || t.state !== 'mine'} onClick={() => void checkIn(true)}>올리고 편집 끝내기</button>
          <button className="ghost" data-testid="team-unlink" disabled={t.busy} onClick={() => void unlink()}>연결 끊기</button>
        </div>
      </>)}
      {t.message && <p data-testid="team-message" className="note mt" role="status">{t.message}</p>}
      {t.error && <p data-testid="team-error" className="warn mt" role="alert">{t.error}</p>}
    </Dialog>
  );
}

// ---------- J6 외부 에이전트 연결(MCP) ----------
export function McpDialog() {
  const m = useMcp();
  const [port, setPort] = useState(String(m.settings.port));
  const cfg = JSON.stringify({ mcpServers: { rea: { command: 'node', args: ['<이 프로젝트 폴더>/scripts/mcp-bridge.mjs'], env: { REA_MCP_PORT: String(m.settings.port) } } } }, null, 2);
  const label = { off: '꺼짐', connecting: '다리를 찾는 중', on: '연결됨', error: '다리를 찾지 못함(2초마다 다시 시도)' }[m.state];
  return (
    <Dialog title="외부 에이전트 연결(MCP)" width={600}>
      <p className="muted">Claude 같은 외부 에이전트가 이 편집기를 도구로 씁니다. 에이전트의 MCP 설정에 다리 프로그램(scripts/mcp-bridge.mjs)을 등록하고 여기서 연결을 켜세요. 다리는 이 컴퓨터 안(127.0.0.1)에서만 받으며, 에이전트가 한 일은 작업 내역에 남아 되돌릴 수 있습니다.</p>
      <div className="row gap">
        <label className="row"><input data-testid="mcp-enabled" type="checkbox" checked={m.settings.enabled} onChange={(e) => void setMcp({ enabled: e.target.checked, port: Number(port) || 3199 })} /> 연결 켜기</label>
        <label className="row">포트 <input data-testid="mcp-port" type="number" min={1024} max={65535} value={port} style={{ width: 90 }}
          onChange={(e) => setPort(e.target.value)} onBlur={() => Number(port) !== m.settings.port && void setMcp({ port: Number(port) || 3199 })} /></label>
        <span data-testid="mcp-state" data-state={m.state} className="grow">{label}{m.calls ? ` · 호출 ${m.calls}번(마지막 ${m.last})` : ''}</span>
      </div>
      <p className="mt">에이전트 설정 예(Claude Desktop의 claude_desktop_config.json, Claude Code의 .mcp.json):</p>
      <pre className="code" data-testid="mcp-config">{cfg}</pre>
      <p className="muted small">도구: {mcpTools().map((t) => t.name).join(', ')}</p>
    </Dialog>
  );
}
