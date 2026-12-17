'use client';
/**
 * M5 오디오 화면: 트랙 믹서(F5), 마스터 미터(F1), 효과 컨트롤의 오디오 묶음(F1·F2·F3·F4·F6·F7).
 */
import { useState } from 'react';
import { useEditor } from '@/model/store';
import * as tl from '@/model/timeline';
import { AUDIO_EFFECTS, afxPath, audioEffectDef, masterOf, PAN_PATH, ROLE_LABEL, VOL_PATH } from '@/model/audio';
import { AUDIO_ROLES, type Clip, type Sequence, type Track } from '@/model/types';
import { meterFill, useMeters } from '@/engine/meters';
import { useTimeline } from '@/ui/timelineStore';
import { useFx } from '@/ui/fxActions';
import * as aa from '@/ui/audioActions';
import { KeyGraph, PropRow, type Row } from './EffectControls';

const VOL_ROW: Row = { path: VOL_PATH, id: 'au-vol', label: '볼륨', def: { key: 'vol', label: '', min: -60, max: 12, step: 0.5, def: 0, unit: 'dB' }, testId: 'ec-volume' };
const PAN_ROW: Row = { path: PAN_PATH, id: 'au-pan', label: '패닝', def: { key: 'pan', label: '', min: -100, max: 100, step: 1, def: 0, unit: 'L·R' }, factor: 100, testId: 'ec-pan' };

const fmtDb = (db: number) => (db <= -90 ? '-∞' : db.toFixed(1));

function Meter({ db, testId }: { db: number; testId: string }) {
  return (
    <div className="meter" data-testid={testId} data-level={db.toFixed(1)} title={`${fmtDb(db)} dB`}>
      <div className="meter-fill" style={{ height: `${meterFill(db) * 100}%` }} />
    </div>
  );
}

function useActiveSeq(): Sequence | undefined {
  const project = useEditor((s) => s.project);
  const seqId = useTimeline((s) => s.activeSeqId);
  return project?.sequences.find((s) => s.id === seqId);
}

/** 숫자 칸: Enter·포커스 잃을 때 반영 */
function NumIn({ value, onCommit, testId, min, max, factor = 1 }: { value: number; onCommit: (v: number) => void; testId: string; min: number; max: number; factor?: number }) {
  const [t, setT] = useState<string | null>(null);
  const commit = () => {
    if (t === null) return;
    const v = Number(t);
    setT(null);
    if (Number.isFinite(v)) onCommit(Math.min(max, Math.max(min, v)) / factor);
  };
  return <input className="num" data-testid={testId} value={t ?? String(Math.round(value * factor * 10) / 10)} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />;
}

/** F1 오디오 미터: 마스터 왼쪽·오른쪽 피크와 마스터 음소거 */
export function AudioMetersPanel() {
  const levels = useMeters((s) => s.master);
  const seq = useActiveSeq();
  const m = seq ? masterOf(seq) : null;
  return (
    <div className="panel meters-panel" data-panel="audioMeters">
      <div className="meters">
        <Meter db={levels[0]} testId="meter-master-l" />
        <Meter db={levels[1]} testId="meter-master-r" />
      </div>
      {m && <button className="icon" data-testid="meters-master-mute" aria-pressed={m.mute} title={m.mute ? '전체 소리 켜기' : '전체 음소거'}
        onClick={() => aa.setMaster({ mute: !m.mute }, m.mute ? '전체 소리 켜기' : '전체 음소거')}>{m.mute ? '🔇' : '🔈'}</button>}
    </div>
  );
}

/** 세로 페이더: 끄는 동안은 화면에서만 움직이고 놓을 때 한 번 반영(작업 내역 1줄) */
function Fader({ t }: { t: Track }) {
  const [v, setV] = useState<number | null>(null);
  const commit = () => { if (v !== null) aa.setTrackMix(t.id, { volume: v || undefined }, `${t.name} 볼륨`); setV(null); };
  return <input type="range" className="fader" min={-60} max={12} step={0.5} value={v ?? t.volume ?? 0} aria-label={`${t.name} 볼륨`}
    onChange={(e) => setV(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />;
}

function Strip({ t }: { t: Track }) {
  const db = useMeters((s) => s.tracks[t.id] ?? -90);
  return (
    <div className={`mix-strip ${t.hidden ? 'muted' : ''}`} data-testid="mix-strip" data-track={t.name}>
      <b>{t.name}</b>
      <div className="row gap">
        <Meter db={db} testId={`mix-meter-${t.name}`} />
        <Fader t={t} />
      </div>
      <label className="field"><span>볼륨 dB</span><NumIn testId={`mix-vol-${t.name}`} value={t.volume ?? 0} min={-60} max={12} onCommit={(v) => aa.setTrackMix(t.id, { volume: v || undefined }, `${t.name} 볼륨`)} /></label>
      <label className="field"><span>패닝</span><NumIn testId={`mix-pan-${t.name}`} value={t.pan ?? 0} factor={100} min={-100} max={100} onCommit={(v) => aa.setTrackMix(t.id, { pan: v || undefined }, `${t.name} 패닝`)} /></label>
      <div className="row gap">
        <button data-testid={`mix-mute-${t.name}`} aria-pressed={t.hidden} title="음소거" onClick={() => aa.setTrackMix(t.id, { hidden: !t.hidden }, t.hidden ? `${t.name} 소리 켜기` : `${t.name} 음소거`)}>M</button>
        <button data-testid={`mix-solo-${t.name}`} aria-pressed={!!t.solo} title="솔로(이 트랙만 듣기)" onClick={() => aa.setTrackMix(t.id, { solo: !t.solo || undefined }, t.solo ? `${t.name} 솔로 끄기` : `${t.name} 솔로`)}>S</button>
      </div>
    </div>
  );
}

/** F5 트랙 믹서: 트랙마다 미터·볼륨·패닝·음소거·솔로, 오른쪽 끝에 마스터 */
export function AudioMixerPanel() {
  const seq = useActiveSeq();
  const levels = useMeters((s) => s.master);
  if (!seq) return <div className="panel" data-panel="audioMixer"><p className="empty">시퀀스를 여세요.</p></div>;
  const m = masterOf(seq);
  return (
    <div className="panel mixer" data-panel="audioMixer">
      {tl.tracksOf(seq, 'audio').map((t) => <Strip key={t.id} t={t} />)}
      <div className={`mix-strip master ${m.mute ? 'muted' : ''}`} data-testid="mix-strip" data-track="master">
        <b>마스터</b>
        <div className="row gap">
          <Meter db={levels[0]} testId="mix-meter-master-l" />
          <Meter db={levels[1]} testId="mix-meter-master-r" />
        </div>
        <label className="field"><span>볼륨 dB</span><NumIn testId="mix-master-vol" value={m.volume} min={-60} max={12} onCommit={(v) => aa.setMaster({ volume: v }, '마스터 볼륨')} /></label>
        <button data-testid="mix-master-mute" aria-pressed={m.mute} title="전체 음소거" onClick={() => aa.setMaster({ mute: !m.mute }, m.mute ? '전체 소리 켜기' : '전체 음소거')}>M</button>
      </div>
    </div>
  );
}

/** 효과 컨트롤의 오디오 클립 묶음 */
export function AudioSections({ seq, clip }: { seq: Sequence; clip: Clip }) {
  const playhead = useTimeline((s) => s.playheads[seq.id] ?? 0);
  const selCount = useTimeline((s) => s.selectedClipIds.length);
  const off = Math.max(0, Math.min(clip.duration - 1, playhead - clip.start));
  const path = useFx((s) => (s.owner === 'ec' ? s.path : null));
  const [preset, setPreset] = useState(true);
  const [duck, setDuck] = useState({ amount: '15', fade: '10' });
  const [target, setTarget] = useState('');
  const [msg, setMsg] = useState<{ id: string; text: string; ok: boolean; data?: string } | null>(null);
  const rows: Row[] = [VOL_ROW, PAN_ROW];
  (clip.audioFx ?? []).forEach((e, i) => audioEffectDef(e.kind)?.params.forEach((p) => rows.push({ path: afxPath(e.id, p.key), id: `afx${i}-${p.key}`, label: p.label, def: p, group: audioEffectDef(e.kind)?.name })));
  const selRow = rows.find((r) => r.path === path);
  const pr = (r: Row) => <PropRow key={r.path} seq={seq} clip={clip} row={r} off={off} />;
  return (
    <>
      <section className="ec-section" data-testid="ec-audio">
        <div className="section-head"><b>볼륨·패닝</b></div>
        {pr(VOL_ROW)}
        {pr(PAN_ROW)}
      </section>
      <section className="ec-section" data-testid="ec-role">
        <div className="section-head"><b>용도</b><span className="muted">{clip.role ? ROLE_LABEL[clip.role] : '없음'}</span></div>
        <div className="row gap wrap">
          {AUDIO_ROLES.map((r) => (
            <button key={r} data-testid={`role-${r}`} aria-pressed={clip.role === r} onClick={() => aa.setRole(r, preset)}>{ROLE_LABEL[r]}</button>
          ))}
          <button data-testid="role-clear" disabled={!clip.role} onClick={() => aa.setRole(null, false)}>지우기</button>
        </div>
        <label className="check"><input type="checkbox" data-testid="role-preset" checked={preset} onChange={(e) => setPreset(e.target.checked)} /> 용도 기본 설정(볼륨·효과)도 적용</label>
        {clip.role !== 'dialogue' && (
          <div className="row gap wrap" data-testid="duck">
            <span>대화가 나오면 낮추기</span>
            <label className="field inline"><span>양</span><input className="num" data-testid="duck-amount" value={duck.amount} onChange={(e) => setDuck({ ...duck, amount: e.target.value })} /><small className="muted">dB</small></label>
            <label className="field inline"><span>페이드</span><input className="num" data-testid="duck-fade" value={duck.fade} onChange={(e) => setDuck({ ...duck, fade: e.target.value })} /><small className="muted">프레임</small></label>
            <button data-testid="duck-apply" onClick={() => {
              const ok = aa.autoDuck(Number(duck.amount) || 15, Number(duck.fade) || 10);
              setMsg({ id: 'duck', ok, text: ok ? '볼륨 키프레임을 달았습니다.' : '대화 용도로 표시한 클립이 겹치지 않습니다.' });
            }}>적용</button>
          </div>
        )}
      </section>
      <section className="ec-section" data-testid="ec-afx-list">
        <div className="section-head"><b>오디오 효과</b>
          <select data-testid="afx-add" value="" onChange={(e) => { if (e.target.value) aa.addAudioFx(e.target.value, [clip.id]); }}>
            <option value="">+ 효과 추가</option>
            {AUDIO_EFFECTS.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </div>
        {(clip.audioFx ?? []).map((e, i) => {
          const def = audioEffectDef(e.kind);
          if (!def) return null;
          return (
            <div key={e.id} className={`ec-effect ${e.on ? '' : 'off'}`} data-testid="ec-afx" data-kind={e.kind}>
              <div className="section-head">
                <label className="check"><input data-testid={`afx-on-${i}`} type="checkbox" checked={e.on} onChange={(ev) => aa.toggleAudioFx(clip.id, e.id, ev.target.checked)} /> <b>{def.name}</b></label>
                <span className="row gap">
                  <button className="icon" aria-label="위로" disabled={i === 0} onClick={() => aa.moveAudioFx(clip.id, e.id, -1)}>↑</button>
                  <button className="icon" aria-label="아래로" disabled={i === clip.audioFx!.length - 1} onClick={() => aa.moveAudioFx(clip.id, e.id, 1)}>↓</button>
                  <button className="icon" aria-label="오디오 효과 지우기" data-testid={`afx-remove-${i}`} onClick={() => aa.removeAudioFx(clip.id, e.id)}>✕</button>
                </span>
              </div>
              {def.params.map((p) => pr(rows.find((r) => r.path === afxPath(e.id, p.key))!))}
            </div>
          );
        })}
      </section>
      <section className="ec-section" data-testid="ec-remix">
        <div className="section-head"><b>음악 길이 맞추기</b></div>
        <div className="row gap">
          <label className="field inline"><span>목표 길이</span><input className="num" data-testid="remix-target" placeholder={(clip.duration / seq.fps).toFixed(2)} value={target} onChange={(e) => setTarget(e.target.value)} /><small className="muted">초</small></label>
          <button data-testid="remix-apply" disabled={!target} onClick={async () => {
            const r = await aa.remixToLength(clip.id, Math.round(Number(target) * seq.fps));
            setMsg({ id: 'remix', ok: r.ok, text: r.message, data: r.bpm?.toFixed(1) });
          }}>맞추기</button>
        </div>
      </section>
      <section className="ec-section" data-testid="ec-sync">
        <div className="section-head"><b>소리로 맞추기</b></div>
        <p className="muted">카메라 소리와 따로 녹음한 소리 클립을 함께 고른 뒤 누르세요(가장 위 오디오 트랙이 기준).</p>
        <button data-testid="sync-apply" disabled={selCount < 2} onClick={async () => {
          const r = await aa.syncByAudio();
          setMsg({ id: 'sync', ok: r.ok, text: r.message, data: r.results.map((x) => x.offsetSec.toFixed(3)).join(',') });
        }}>파형으로 맞추기</button>
      </section>
      {msg && <p className={msg.ok ? 'muted' : 'error'} data-testid={`${msg.id}-msg`} data-ok={msg.ok} data-value={msg.data ?? ''}>{msg.text}</p>}
      {selRow && <KeyGraph key={`${clip.id}:${selRow.path}`} seq={seq} clip={clip} row={selRow} off={playhead - clip.start} />}
    </>
  );
}
