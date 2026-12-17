'use client';
/**
 * M8 전반부 패널: 검색(A10 자연어 검색·B9 장면 전환), 어시스턴트(J3), 생성(J1·J2·J4·F9 + F8 음성 향상 바로가기).
 */
import { useMemo, useState } from 'react';
import { useEditor } from '@/model/store';
import { useApp } from '@/ui/appStore';
import { useTimeline } from '@/ui/timelineStore';
import * as aa from '@/ui/aiActions';
import { needsAnalysis, searchProject, type SearchHit } from '@/ai/search';
import { LOCAL_EXAMPLES } from '@/ai/assistant';
import { GEN_KIND_LABEL, estimateCost, genReady, providerFor, type GenKind } from '@/ai/providers/generate';
import { framesToTimecode } from '@/model/time';
import { sourceSeek } from './sourceBus';
import { panelBus } from '@/ui/panelBus';

function openHit(h: SearchHit) {
  sourceSeek.assetId = h.assetId;
  sourceSeek.frame = h.from;
  const app = useApp.getState();
  const p = useEditor.getState().project;
  const a = p?.assets.find((x) => x.id === h.assetId);
  if (a && a.binId !== app.currentBinId) app.set({ currentBinId: a.binId });
  app.select([h.assetId]);
  panelBus.open?.('source');
}

export function SearchPanel() {
  const project = useEditor((s) => s.project);
  const jobs = aa.useAnalysis((s) => s.jobs);
  const [q, setQ] = useState('');
  const [ran, setRan] = useState('');
  const [busy, setBusy] = useState(false);
  const missing = project ? needsAnalysis(project) : [];
  const hits = useMemo(() => (project && ran ? searchProject(project, ran) : []), [project, ran]);
  const run = async () => {
    if (!q.trim()) return;
    setBusy(true);
    try { await aa.analyzeMissing(); } finally { setBusy(false); }
    setRan(q.trim());
  };
  if (!project) return null;
  const job = Object.entries(jobs)[0];
  return (
    <div className="panel search-panel">
      <form className="toolbar" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <input data-testid="search-input" className="grow" placeholder="예: 파란 화면, 움직이는 영상, 바다 이야기, &quot;고맙습니다&quot;" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="primary" data-testid="search-run" type="submit" disabled={busy}>찾기</button>
      </form>
      <p className="muted small">이름·정보·대사(전사문)·화면 색·밝기·움직임으로 찾습니다. 사물·장소는 아직 알아보지 못합니다.
        {missing.length > 0 && <> 화면 분석이 없는 자산 {missing.length}개는 찾기 전에 이 컴퓨터에서 분석합니다.</>}
      </p>
      {busy && (
        <div data-testid="search-analyzing">
          <progress className="full" max={1} value={job ? job[1].p : 0} />
          <span className="muted small">화면 분석 중 {job ? `${project.assets.find((a) => a.id === job[0])?.name ?? ''} ${Math.round(job[1].p * 100)}%` : ''}</span>
        </div>
      )}
      {Object.entries(jobs).filter(([, j]) => j.error).map(([id, j]) => <p key={id} className="warn">{project.assets.find((a) => a.id === id)?.name}: {j.error}</p>)}
      {ran && !busy && (
        <div data-testid="search-results" data-count={hits.length}>
          <p className="muted small">"{ran}" {hits.length ? `${hits.length}곳` : '맞는 곳이 없습니다'}</p>
          <ul className="search-hits">
            {hits.map((h, i) => {
              const a = project.assets.find((x) => x.id === h.assetId);
              if (!a) return null;
              const tb = a.info.timebase;
              return (
                <li key={`${h.assetId}-${h.from}-${i}`} data-testid="search-hit" data-asset={a.name} data-from={h.from} data-to={h.to} data-score={h.score}>
                  <button className="link" onClick={() => openHit(h)}>
                    <b>{a.name}</b> <span className="mono small">{framesToTimecode(h.from, tb)} ~ {framesToTimecode(Math.max(h.from, h.to - 1), tb)}</span>
                  </button>
                  <div className="muted small">{h.why.join(' · ')}</div>
                  {h.quote && <div className="small quote">“{h.quote}”</div>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <SceneBox />
    </div>
  );
}

/** B9 장면 전환: 민감도와 세 가지 쓰임 */
function SceneBox() {
  const sens = aa.useAnalysis((s) => s.sensitivity);
  const sel = useApp((s) => s.selectedAssetIds.length);
  const clips = useTimeline((s) => s.selectedClipIds.length);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async (mode: 'cut' | 'subclips' | 'markers') => {
    setBusy(true); setMsg(null);
    try { setMsg(await aa.sceneDetect(mode)); } finally { setBusy(false); }
  };
  return (
    <fieldset className="scene-box">
      <legend>장면 전환 찾기</legend>
      <label className="field inline"><span>민감도</span>
        <input data-testid="scene-sensitivity" type="range" min={0} max={100} value={sens} onChange={(e) => aa.useAnalysis.setState({ sensitivity: Number(e.target.value) })} />
        <span className="num">{sens}</span>
      </label>
      <div className="row gap wrap">
        <button data-testid="scene-cut" disabled={busy || !clips} onClick={() => void go('cut')} title="타임라인에서 고른 클립을 장면이 바뀌는 곳마다 자른다">고른 클립 자르기</button>
        <button data-testid="scene-subclips" disabled={busy || !sel} onClick={() => void go('subclips')} title="프로젝트에서 고른 영상을 장면별 서브클립으로">서브클립 만들기</button>
        <button data-testid="scene-markers" disabled={busy || !sel} onClick={() => void go('markers')} title="프로젝트에서 고른 영상의 장면 시작마다 마커">마커 달기</button>
      </div>
      <p className="muted small">민감도는 처음 분석할 때 쓰입니다(이미 분석한 자산은 그대로).</p>
      {msg && <p data-testid="scene-msg" className="small">{msg}</p>}
    </fieldset>
  );
}

export function AssistantPanel() {
  const log = aa.useAssistant((s) => s.log);
  const busy = aa.useAssistant((s) => s.busy);
  const historyLen = useEditor((s) => s.history.past.length);
  const prefs = useApp((s) => s.prefs);
  const [text, setText] = useState('');
  const engine = prefs.ai.assistant === 'claude' && prefs.ai.apiKey ? 'Claude' : '이 컴퓨터(규칙)';
  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    await aa.runAssistant(t);
  };
  return (
    <div className="panel assistant-panel">
      <ol className="asst-log" data-testid="asst-log">
        {!log.length && (
          <li className="muted small">
            할 일을 말로 적으면 앱 명령으로 바꿔 실행합니다. 한 번의 요청은 작업 내역 하나라서 되돌리기 한 번이면 돌아갑니다.
            <ul>{LOCAL_EXAMPLES.map((x) => <li key={x}><button className="link" onClick={() => setText(x)}>{x}</button></li>)}</ul>
          </li>
        )}
        {log.map((e) => (
          <li key={e.id} data-testid="asst-entry" data-executed={String(e.executed)} data-engine={e.engine}>
            <div className="asst-user">{e.text}</div>
            {e.reply && <div className="asst-reply" data-testid="asst-reply">{e.reply}</div>}
            {e.outcomes.map((o, i) => (
              <div key={i} className="asst-outcome" data-testid="asst-outcome" data-tool={o.tool}>
                {o.summary}
                {o.hits && o.hits.length > 0 && (
                  <ul className="search-hits">{o.hits.slice(0, 5).map((h, j) => <HitLine key={j} h={h} />)}</ul>
                )}
              </div>
            ))}
            {e.error && <p className="warn" data-testid="asst-error">{e.error}</p>}
            {e.executed && e.historyLen === historyLen && (
              <button data-testid="asst-undo" onClick={() => useEditor.getState().undo()}>되돌리기</button>
            )}
          </li>
        ))}
      </ol>
      <form className="toolbar" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <input data-testid="asst-input" className="grow" placeholder="예: 장면별로 빈 정리해줘" value={text} onChange={(e) => setText(e.target.value)} disabled={busy} />
        <button className="primary" data-testid="asst-send" type="submit" disabled={busy || !text.trim()}>{busy ? '하는 중…' : '보내기'}</button>
      </form>
      <p className="muted small" data-testid="asst-engine">계획: {engine}. 바꾸려면 환경설정 &gt; AI 연결.</p>
    </div>
  );
}

function HitLine({ h }: { h: SearchHit }) {
  const a = useEditor((s) => s.project?.assets.find((x) => x.id === h.assetId));
  if (!a) return null;
  return <li><button className="link" data-testid="asst-hit" onClick={() => openHit(h)}>{a.name} {framesToTimecode(h.from, a.info.timebase)}</button> <span className="muted small">{h.why.join(' · ')}</span></li>;
}

const KINDS: GenKind[] = ['video', 'image', 'sfx', 'music'];

export function GeneratePanel() {
  const prefs = useApp((s) => s.prefs);
  const jobs = aa.useGen((s) => s.jobs);
  const project = useEditor((s) => s.project);
  const clipSel = useTimeline((s) => s.selectedClipIds.length);
  const enh = aa.useEnhance();
  const [kind, setKind] = useState<GenKind>('image');
  const [prompt, setPrompt] = useState('');
  const [seconds, setSeconds] = useState(4);
  const [aspect, setAspect] = useState<'16:9' | '9:16' | '1:1'>('16:9');
  const [sticker, setSticker] = useState(false);
  const [place, setPlace] = useState(true);
  const [extendSec, setExtendSec] = useState(2);
  const [err, setErr] = useState<string | null>(null);
  const cfg = aa.genConfig(prefs);
  const ready = genReady(cfg, kind);
  const est = estimateCost(cfg, { kind, prompt, seconds, aspect });
  const extReady = genReady(cfg, 'video');
  const start = () => {
    setErr(null);
    const r = aa.startGeneration({ kind, prompt, seconds, aspect: kind === 'video' && aspect === '1:1' ? '16:9' : aspect, sticker: kind === 'image' && sticker }, place ? 'playhead' : 'none');
    if (!('req' in r)) setErr(r.error);
  };
  const extend = async () => {
    setErr(null);
    const r = await aa.extendSelectedClip(extendSec, prompt);
    if (!('req' in r)) setErr(r.error);
  };
  return (
    <div className="panel generate-panel">
      <div className="row gap wrap">
        {KINDS.map((k) => <button key={k} data-testid={`gen-kind-${k}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{GEN_KIND_LABEL[k]}</button>)}
      </div>
      {!ready.ok && (
        <div className="notice" data-testid="gen-need-key">
          <p className="small">{ready.why}</p>
          <button data-testid="gen-open-prefs" onClick={() => useApp.getState().setDialog('prefs')}>환경설정 열기</button>
        </div>
      )}
      <textarea data-testid="gen-prompt" rows={3} placeholder={kind === 'video' ? '예: 해 질 녘 바닷가를 천천히 따라가는 장면' : kind === 'image' ? '예: 웃는 고양이 스티커, 흰 바탕' : '예: 나무 문이 삐걱 열리는 소리'} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      <div className="row gap wrap">
        {kind !== 'image' && (
          <label className="field inline"><span>길이(초)</span>
            <input data-testid="gen-seconds" type="number" min={kind === 'sfx' ? 0.5 : kind === 'music' ? 10 : 1} max={kind === 'music' ? 300 : kind === 'sfx' ? 30 : 8} step={kind === 'sfx' ? 0.5 : 1} value={seconds} onChange={(e) => setSeconds(Number(e.target.value) || 1)} />
          </label>
        )}
        {(kind === 'video' || kind === 'image') && (
          <label className="field inline"><span>화면비</span>
            <select data-testid="gen-aspect" value={aspect} onChange={(e) => setAspect(e.target.value as typeof aspect)}>
              <option value="16:9">16:9</option><option value="9:16">9:16</option>{kind === 'image' && <option value="1:1">1:1</option>}
            </select>
          </label>
        )}
        {kind === 'image' && <label className="check"><input data-testid="gen-sticker" type="checkbox" checked={sticker} onChange={(e) => setSticker(e.target.checked)} /> 스티커(바탕 지우기)</label>}
        <label className="check"><input data-testid="gen-place" type="checkbox" checked={place} onChange={(e) => setPlace(e.target.checked)} /> 재생 헤드에 넣기</label>
      </div>
      <div className="toolbar">
        <span className="muted small" data-testid="gen-estimate" data-usd={est.usd} data-over={String(est.over)}>
          {providerFor(cfg, kind).label} · {est.seconds ? `${est.seconds}초 · ` : ''}예상 ${est.usd.toFixed(2)} (1회 상한 ${cfg.capUsd.toFixed(2)}){est.over ? ' · 상한을 넘어 보내지 않습니다' : ''}
        </span>
        <button className="primary" data-testid="gen-start" disabled={!ready.ok || !prompt.trim() || est.over} onClick={start}>만들기</button>
      </div>
      <fieldset>
        <legend>클립 늘리기</legend>
        <div className="row gap wrap">
          <label className="field inline"><span>늘릴 길이(초)</span><input data-testid="gen-extend-sec" type="number" min={0.5} max={8} step={0.5} value={extendSec} onChange={(e) => setExtendSec(Number(e.target.value) || 1)} /></label>
          <button data-testid="gen-extend" disabled={!clipSel || !extReady.ok} onClick={() => void extend()} title="고른 클립 끝 프레임에서 이어지는 영상(오디오 클립이면 주변음)을 만들어 바로 뒤에 붙입니다">고른 클립 끝 늘리기</button>
        </div>
        {!extReady.ok && <p className="muted small">영상 생성 키가 있어야 켜집니다.</p>}
      </fieldset>
      <fieldset>
        <legend>음성 향상</legend>
        <div className="row gap wrap">
          <button data-testid="enhance-run" disabled={enh.busy} onClick={() => void aa.enhanceSelected()}>고른 소리 향상</button>
          <span className="muted small">이 컴퓨터에서 잡음을 줄이고 말소리를 또렷하게(새 파일, 원본 그대로)</span>
        </div>
        {enh.busy && <div data-testid="enhance-progress"><progress className="full" max={1} value={enh.p} /><span className="muted small">{enh.stage} {Math.round(enh.p * 100)}%</span></div>}
        {enh.error && <p className="warn" data-testid="enhance-error">{enh.error}</p>}
        {enh.message && <p className="small" data-testid="enhance-msg">{enh.message}</p>}
      </fieldset>
      {err && <p className="warn" data-testid="gen-error">{err}</p>}
      <ul className="gen-jobs" data-testid="gen-jobs">
        {jobs.map((j) => {
          const a = project?.assets.find((x) => x.id === j.assetId);
          return (
            <li key={j.id} data-testid="gen-job" data-status={j.status} data-kind={j.req.kind}>
              <b>{GEN_KIND_LABEL[j.req.kind]}</b> {j.req.prompt.slice(0, 40)} <span className="muted small">${j.usd.toFixed(2)}</span>
              <div className="small">{j.status === 'running' ? j.note : j.status === 'done' ? `완료: ${a?.name ?? ''}` : j.status === 'canceled' ? '취소함' : `실패: ${j.error}`}</div>
              {j.status === 'running' && <button className="link" data-testid="gen-cancel" onClick={() => aa.cancelGeneration(j.id)}>취소</button>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
