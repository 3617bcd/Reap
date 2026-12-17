'use client';
import { useEffect, useState } from 'react';
import { useEditor } from '@/model/store';
import { useApp } from '@/ui/appStore';
import { framesToTimecode } from '@/model/time';
import type { Clip, Sequence } from '@/model/types';
import * as tl from '@/model/timeline';
import { SEQUENCE_PRESETS, seqCmd, updateSequenceSettings, type SequencePresetId } from '@/model/commands';
import { TOOLS, useTimeline } from '@/ui/timelineStore';
import { activeSeq } from '@/ui/editActions';
import { Dialog } from '@/ui/Dialog';
import { FxSections, TransitionSection } from './EffectControls';
import { AudioSections } from './AudioPanels';

/** B4 도구 패널 */
export function ToolsPanel() {
  const tool = useTimeline((s) => s.tool);
  const set = useTimeline((s) => s.set);
  return (
    <div className="panel tools" data-panel="tools">
      {TOOLS.map((t) => (
        <button key={t.id} data-testid={`tool-${t.id}`} aria-pressed={tool === t.id} title={`${t.label} (${t.key})`} aria-label={t.label} onClick={() => set({ tool: t.id })}>
          {t.icon}
        </button>
      ))}
    </div>
  );
}

/** B11 시퀀스 인덱스: 클립 목록에서 찾아 재생 헤드를 옮긴다 */
export function SequenceIndexPanel() {
  const project = useEditor((s) => s.project);
  const seqId = useTimeline((s) => s.activeSeqId);
  const sel = useTimeline((s) => s.selectedClipIds);
  const seq = project?.sequences.find((s) => s.id === seqId);
  const [q, setQ] = useState('');
  if (!seq) return <div className="panel" data-panel="seqIndex"><p className="empty">열린 시퀀스가 없습니다.</p></div>;
  const trackName = (c: Clip) => seq.tracks.find((t) => t.id === c.trackId)?.name ?? '';
  const order = new Map(seq.tracks.map((t, i) => [t.id, i]));
  const rows = seq.clips
    .filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()) || trackName(c).toLowerCase() === q.toLowerCase())
    .sort((a, b) => a.start - b.start || (order.get(a.trackId)! - order.get(b.trackId)!));
  return (
    <div className="panel seq-index" data-panel="seqIndex">
      <input data-testid="seqindex-filter" placeholder="이름·트랙으로 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
      <table className="grid">
        <thead><tr><th>이름</th><th>트랙</th><th>시작</th><th>길이</th><th>속도</th></tr></thead>
        <tbody>
          {rows.map((c) => (
            <tr
              key={c.id} data-testid="seqindex-item" data-start={c.start} className={sel.includes(c.id) ? 'sel' : ''}
              onClick={() => { useTimeline.getState().setPlayhead(c.start); useTimeline.getState().set({ selectedClipIds: [c.id] }); }}
            >
              <td>{c.name}</td><td>{trackName(c)}</td><td className="mono">{framesToTimecode(c.start, seq.fps)}</td>
              <td className="mono">{framesToTimecode(c.duration, seq.fps)}</td><td>{c.reverse ? '역 ' : ''}{Math.round(c.speed * 100)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="empty">클립이 없습니다.</p>}
    </div>
  );
}

/** 숫자 칸: Enter나 포커스를 잃을 때 적용 */
function Num({ id, label, value, onCommit, step = 1, suffix }: { id: string; label: string; value: number; onCommit: (v: number) => void; step?: number; suffix?: string }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    const v = Number(text);
    if (Number.isFinite(v) && v !== value) onCommit(v);
    setText(null);
  };
  return (
    <label className="field inline"><span>{label}</span>
      <input data-testid={id} className="num" type="text" inputMode="decimal" value={text ?? String(Math.round(value * 1000) / 1000)} step={step}
        onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
      {suffix && <small className="muted">{suffix}</small>}
    </label>
  );
}

/** E2 효과 컨트롤: E12 변형 · E9 불투명도·혼합 · E1 효과 · E3 키프레임 그래프 + B6 속도·지속시간·시간 리매핑. 전환을 고르면 E4 전환 설정 */
export function EffectControlsPanel() {
  const project = useEditor((s) => s.project);
  const seqId = useTimeline((s) => s.activeSeqId);
  const sel = useTimeline((s) => s.selectedClipIds);
  const tr = useTimeline((s) => s.selectedTransition);
  const seq = project?.sequences.find((s) => s.id === seqId);
  const clip = seq?.clips.find((c) => c.id === sel[0]);
  if (seq && !clip && tr) return <div className="panel effect-controls" data-panel="effectControls"><TransitionSection seq={seq} /></div>;
  if (!seq || !clip) return <div className="panel" data-panel="effectControls"><p className="empty">타임라인에서 클립을 고르세요.</p></div>;
  const isVideo = tl.trackOf(seq, clip)?.kind === 'video';
  return (
    <div className="panel effect-controls" data-panel="effectControls">
      <h3>{clip.name} <small>{tl.trackOf(seq, clip)?.name}</small></h3>
      {isVideo && <FxSections seq={seq} clip={clip} />}
      {!isVideo && <AudioSections seq={seq} clip={clip} />}
      <SpeedSection key={clip.id} seq={seq} clip={clip} />
    </div>
  );
}

function SpeedSection({ seq, clip }: { seq: Sequence; clip: Clip }) {
  const exec = useEditor((s) => s.exec);
  const [speed, setSpeed] = useState(String(Math.round(clip.speed * 10000) / 100));
  const [reverse, setReverse] = useState(clip.reverse);
  const [ripple, setRipple] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setSpeed(String(Math.round(clip.speed * 10000) / 100)); setReverse(clip.reverse); }, [clip.speed, clip.reverse]);
  const apply = () => {
    const v = Number(speed) / 100;
    const before = useEditor.getState().project;
    exec(seqCmd(seq.id, `속도: ${speed}%${reverse ? ' 역재생' : ''}`, (s, ctx) => tl.setSpeed(s, clip.id, { speed: v, reverse, ripple }, ctx)));
    setMsg(useEditor.getState().project === before ? '적용할 수 없습니다(원본 길이나 이웃 클립을 확인하세요).' : null);
  };
  return (
    <section className="ec-section">
      <div className="section-head"><b>속도·지속시간</b></div>
      <div className="row gap wrap">
        <label className="field inline"><span>속도</span><input data-testid="speed-input" className="num" value={speed} onChange={(e) => setSpeed(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && apply()} /><small className="muted">%</small></label>
        <label className="check"><input data-testid="speed-reverse" type="checkbox" checked={reverse} onChange={(e) => setReverse(e.target.checked)} /> 역재생</label>
        <label className="check"><input data-testid="speed-ripple" type="checkbox" checked={ripple} onChange={(e) => setRipple(e.target.checked)} /> 뒤 클립 함께 밀기</label>
        <button data-testid="speed-apply" className="primary" onClick={apply}>적용</button>
      </div>
      <p className="muted">길이 {framesToTimecode(clip.duration, seq.fps)}</p>
      {msg && <p className="warn">{msg}</p>}
      <div className="section-head"><b>시간 리매핑</b><small className="muted">펜 도구로 클립을 누르면 속도 키가 생깁니다</small></div>
      {clip.remap?.map((k, i) => (
        <div key={`${k.t}-${i}`} data-testid="remap-key" className="row gap">
          <span className="mono">{framesToTimecode(k.t, seq.fps)}부터</span>
          <RemapSpeed value={k.speed} onCommit={(v) => exec(seqCmd(seq.id, '구간 속도', (s, ctx) => tl.setRemapSpeed(s, clip.id, i, v / 100, ctx)))} />
          {i > 0 && <button className="icon" aria-label="키 지우기" onClick={() => exec(seqCmd(seq.id, '속도 키 지우기', (s) => tl.removeRemapKey(s, clip.id, i)))}>✕</button>}
        </div>
      ))}
    </section>
  );
}

function RemapSpeed({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => { if (text !== null && Number(text) > 0) onCommit(Number(text)); setText(null); };
  return <><input data-testid="remap-speed" className="num" value={text ?? String(Math.round(value * 10000) / 100)} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} /><small className="muted">%</small></>;
}

/** B7 시퀀스 설정 */
export function SequenceSettingsDialog() {
  const seq = activeSeq();
  const exec = useEditor((s) => s.exec);
  const [name, setName] = useState(seq?.name ?? '');
  const [w, setW] = useState(String(seq?.width ?? 1920));
  const [h, setH] = useState(String(seq?.height ?? 1080));
  const [fps, setFps] = useState(String(seq?.fps ?? 30));
  if (!seq) return null;
  const hasClips = seq.clips.length > 0;
  const preset = (id: SequencePresetId) => { const p = SEQUENCE_PRESETS[id]; setW(String(p.width)); setH(String(p.height)); if (!hasClips) setFps(String(p.fps)); };
  const save = () => {
    exec(updateSequenceSettings(seq.id, { name: name.trim() || seq.name, width: Math.max(16, Number(w) || seq.width), height: Math.max(16, Number(h) || seq.height), fps: Number(fps) || seq.fps }));
    useApp.getState().setDialog(null);
  };
  return (
    <Dialog title="시퀀스 설정" width={420}>
      <label className="field"><span>이름</span><input data-testid="seqset-name" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="field"><span>프리셋</span>
        <select data-testid="seqset-preset" value="" onChange={(e) => e.target.value && preset(e.target.value as SequencePresetId)}>
          <option value="">고르기…</option>
          {Object.entries(SEQUENCE_PRESETS).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
        </select>
      </label>
      <div className="row gap">
        <label className="field"><span>가로</span><input data-testid="seqset-width" className="num" value={w} onChange={(e) => setW(e.target.value)} /></label>
        <label className="field"><span>세로</span><input data-testid="seqset-height" className="num" value={h} onChange={(e) => setH(e.target.value)} /></label>
        <label className="field"><span>프레임레이트</span>
          <select data-testid="seqset-fps" value={fps} disabled={hasClips} onChange={(e) => setFps(e.target.value)}>
            {[24, 25, 30, 50, 60].map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </label>
      </div>
      {hasClips && <p className="muted">클립이 있는 시퀀스는 프레임레이트를 바꿀 수 없습니다(클립 위치가 프레임 단위라서).</p>}
      <div className="actions"><button className="primary" data-testid="seqset-save" onClick={save}>저장</button></div>
    </Dialog>
  );
}
