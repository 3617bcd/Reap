'use client';
/**
 * E2 효과 컨트롤: 변형·불투명도·혼합·효과 매개변수를 한곳에서 바꾸고 키프레임(E3)을 단다.
 * 속성 줄: 스톱워치(키프레임 켜기·끄기) · 이름(누르면 그래프 대상) · 값(재생 헤드 시각) · 이전·키·다음.
 * 아래 그래프: 고른 속성의 값 그래프(베지어 손잡이 끌기) 또는 속도 그래프.
 */
import { useEffect, useRef, useState } from 'react';
import { useEditor } from '@/model/store';
import { seqCmd, transformClips } from '@/model/commands';
import * as fx from '@/model/clipfx';
import { propValueAt } from '@/model/animate';
import { BLEND_MODES, type BlendMode, type Clip, type Keyframe, type Sequence } from '@/model/types';
import { effectDef, fxPath, OPACITY_PATH, TRANSITIONS, transitionDef, defaultParams, tfPath, type ParamDef } from '@/model/effects';
import { bezierPoints, copyKeys, dragKeys, neighborKey, pasteKeys, removeKeys, setHandle, setInterp, setKey, speedAt, valueAt } from '@/model/keyframes';
import { playheadOf, useTimeline } from '@/ui/timelineStore';
import { useFx } from '@/ui/fxActions';
import { addMask, removeMask, updateMask, useGfx } from '@/ui/gfxActions';
import { maskPath } from '@/model/graphics';
import { curvesActive } from '@/model/color';
import { AUDIO_TRANSITIONS, audioTransitionDef, isAudioTransition } from '@/model/audio';
import type { Mask } from '@/model/types';
import * as va from '@/ui/visionActions';

const MASK_DEFS: { key: string; label: string; min: number; max: number; unit: string; factor?: number }[] = [
  { key: 'cx', label: '가운데 X', min: -100, max: 200, unit: '%', factor: 100 },
  { key: 'cy', label: '가운데 Y', min: -100, max: 200, unit: '%', factor: 100 },
  { key: 'w', label: '너비', min: 0, max: 300, unit: '%', factor: 100 },
  { key: 'h', label: '높이', min: 0, max: 300, unit: '%', factor: 100 },
  { key: 'feather', label: '깃털', min: 0, max: 1000, unit: 'px' },
  { key: 'expansion', label: '확장', min: -1000, max: 1000, unit: 'px' },
  { key: 'opacity', label: '마스크 불투명도', min: 0, max: 100, unit: '%' },
];

function maskRows(m: Mask, i: number): Row[] {
  return MASK_DEFS.filter((d) => m.shape !== 'pen' || !['cx', 'cy', 'w', 'h'].includes(d.key)).map((d) => ({
    path: maskPath(m.id, d.key), id: `mask${i}-${d.key}`, label: d.label, factor: d.factor, group: m.name,
    def: { key: d.key, label: d.label, min: d.min, max: d.max, step: 1, def: 0, unit: d.unit },
  }));
}

const BLEND_LABEL: Record<BlendMode, string> = {
  normal: '보통', multiply: '곱하기', screen: '스크린', overlay: '오버레이', darken: '어둡게', lighten: '밝게',
  'color-dodge': '색 닷지', 'color-burn': '색 번', 'hard-light': '하드 라이트', 'soft-light': '소프트 라이트',
  difference: '차이', exclusion: '제외', hue: '색조', saturation: '채도', color: '색상', luminosity: '광도',
};

export interface Row { path: string; id: string; label: string; def: ParamDef; factor?: number; testId?: string; group?: string }

const TF_ROWS: Row[] = [
  { path: tfPath('x'), id: 'tf-x', label: '위치 X', def: { key: 'x', label: '', min: -1e5, max: 1e5, step: 1, def: 0, unit: 'px' }, testId: 'ec-x' },
  { path: tfPath('y'), id: 'tf-y', label: '위치 Y', def: { key: 'y', label: '', min: -1e5, max: 1e5, step: 1, def: 0, unit: 'px' }, testId: 'ec-y' },
  { path: tfPath('scale'), id: 'tf-scale', label: '크기', def: { key: 'scale', label: '', min: 0, max: 1e4, step: 1, def: 100, unit: '%' }, testId: 'ec-scale' },
  { path: tfPath('rotation'), id: 'tf-rotation', label: '회전', def: { key: 'rotation', label: '', min: -1e5, max: 1e5, step: 1, def: 0, unit: '°' }, testId: 'ec-rotation' },
  { path: tfPath('anchorX'), id: 'tf-anchorX', label: '기준점 X', def: { key: 'anchorX', label: '', min: -1e3, max: 1e3, step: 1, def: 50, unit: '%' }, factor: 100, testId: 'ec-anchor-x' },
  { path: tfPath('anchorY'), id: 'tf-anchorY', label: '기준점 Y', def: { key: 'anchorY', label: '', min: -1e3, max: 1e3, step: 1, def: 50, unit: '%' }, factor: 100, testId: 'ec-anchor-y' },
  { path: tfPath('cropL'), id: 'tf-cropL', label: '자르기 왼쪽', def: { key: 'cropL', label: '', min: 0, max: 100, step: 1, def: 0, unit: '%' }, testId: 'ec-crop-l' },
  { path: tfPath('cropT'), id: 'tf-cropT', label: '자르기 위', def: { key: 'cropT', label: '', min: 0, max: 100, step: 1, def: 0, unit: '%' }, testId: 'ec-crop-t' },
  { path: tfPath('cropR'), id: 'tf-cropR', label: '자르기 오른쪽', def: { key: 'cropR', label: '', min: 0, max: 100, step: 1, def: 0, unit: '%' }, testId: 'ec-crop-r' },
  { path: tfPath('cropB'), id: 'tf-cropB', label: '자르기 아래', def: { key: 'cropB', label: '', min: 0, max: 100, step: 1, def: 0, unit: '%' }, testId: 'ec-crop-b' },
];
const OPACITY_ROW: Row = { path: OPACITY_PATH, id: 'opacity', label: '불투명도', def: { key: 'opacity', label: '', min: 0, max: 100, step: 1, def: 100, unit: '%' }, testId: 'ec-opacity' };

function exec(seq: Sequence, label: string, f: (s: Sequence) => Sequence | null) {
  useEditor.getState().exec(seqCmd(seq.id, label, (s) => f(s)));
}

/** 변형·불투명도·효과 묶음(효과 컨트롤 패널 안) */
export function FxSections({ seq, clip }: { seq: Sequence; clip: Clip }) {
  const playhead = useTimeline((s) => s.playheads[seq.id] ?? 0);
  const off = Math.max(0, Math.min(clip.duration - 1, playhead - clip.start));
  const path = useFx((s) => (s.owner === 'ec' ? s.path : null));
  const rows: Row[] = [...TF_ROWS, OPACITY_ROW];
  (clip.effects ?? []).forEach((e, i) => effectDef(e.kind)?.params.forEach((p) => rows.push({ path: fxPath(e.id, p.key), id: `fx${i}-${p.key}`, label: p.label, def: p, group: effectDef(e.kind)?.name })));
  (clip.masks ?? []).forEach((m, i) => rows.push(...maskRows(m, i)));
  const selRow = rows.find((r) => r.path === path);
  const pr = (r: Row) => <PropRow key={r.path} seq={seq} clip={clip} row={r} off={off} />;
  return (
    <>
      <section className="ec-section">
        <div className="section-head"><b>변형</b><button data-testid="ec-reset" onClick={() => useEditor.getState().exec(transformClips(seq.id, [clip.id], null))}>초기화</button></div>
        {TF_ROWS.map(pr)}
      </section>
      <section className="ec-section">
        <div className="section-head"><b>불투명도·혼합</b></div>
        {pr(OPACITY_ROW)}
        <label className="field inline"><span>혼합 모드</span>
          <select data-testid="ec-blend" value={clip.blend ?? 'normal'} onChange={(e) => exec(seq, '혼합 모드', (s) => fx.setBlend(s, [clip.id], e.target.value as BlendMode))}>
            {BLEND_MODES.map((b) => <option key={b} value={b}>{BLEND_LABEL[b]}</option>)}
          </select>
        </label>
      </section>
      <MaskSection seq={seq} clip={clip} rows={rows} pr={pr} />
      <StabSection clip={clip} />
      <VisionStatus />
      {(clip.effects ?? []).map((e, i) => {
        const def = effectDef(e.kind);
        if (!def) return null;
        return (
          <section key={e.id} className={`ec-section ec-effect ${e.on ? '' : 'off'}`} data-testid="ec-effect" data-kind={e.kind}>
            <div className="section-head">
              <label className="check"><input data-testid={`fx-on-${i}`} type="checkbox" checked={e.on} onChange={(ev) => exec(seq, ev.target.checked ? '효과 켜기' : '효과 끄기', (s) => fx.toggleEffect(s, clip.id, e.id, ev.target.checked))} /> <b>{def.name}</b></label>
              <span className="row gap">
                <button className="icon" aria-label="위로" data-testid={`fx-up-${i}`} disabled={i === 0} onClick={() => exec(seq, '효과 순서', (s) => fx.moveEffect(s, clip.id, e.id, -1))}>↑</button>
                <button className="icon" aria-label="아래로" disabled={i === clip.effects!.length - 1} onClick={() => exec(seq, '효과 순서', (s) => fx.moveEffect(s, clip.id, e.id, 1))}>↓</button>
                <button className="icon" aria-label="효과 지우기" data-testid={`fx-remove-${i}`} onClick={() => exec(seq, '효과 지우기', (s) => fx.removeEffect(s, clip.id, e.id))}>✕</button>
              </span>
            </div>
            {def.params.map((p) => pr(rows.find((r) => r.path === fxPath(e.id, p.key))!))}
            {e.kind === 'grade' && <p className="muted small" data-testid="ec-grade-data">커브 {curvesActive(e.data?.curves) ? '사용' : '없음'} · LUT {e.data?.lut ? `${e.data.lut.name} (${e.data.lut.size}³)` : '없음'} · 커브·색상환·LUT 편집은 색 보정 패널</p>}
          </section>
        );
      })}
      {selRow && <KeyGraph key={`${clip.id}:${selRow.path}`} seq={seq} clip={clip} row={selRow} off={playhead - clip.start} />}
    </>
  );
}

/** E6 도형 마스크 */
function MaskSection({ clip, rows, pr }: { seq: Sequence; clip: Clip; rows: Row[]; pr: (r: Row) => React.ReactNode }) {
  const drawing = useGfx((s) => s.drawingMask);
  const picking = va.useVision((s) => s.picking);
  const busy = va.useVision((s) => s.busy);
  const isAsset = clip.source.type === 'asset';
  const myPick = picking?.clipId === clip.id ? picking : null;
  return (
    <section className="ec-section" data-testid="ec-masks">
      <div className="section-head"><b>마스크</b>
        <span className="row gap">
          <button data-testid="mask-add-rect" onClick={() => addMask(clip.id, 'rect')}>▭ 사각</button>
          <button data-testid="mask-add-ellipse" onClick={() => addMask(clip.id, 'ellipse')}>◯ 타원</button>
          <button data-testid="mask-add-pen" onClick={() => addMask(clip.id, 'pen')}>✎ 펜</button>
          {isAsset && <button data-testid="mask-add-object" aria-pressed={!!myPick} disabled={!!busy && !myPick} title="프로그램 모니터에서 누른 개체를 마스크로(로컬 분할 모델)"
            onClick={() => (myPick ? va.stopPicking() : va.startPicking(clip.id))}>{myPick ? '개체 고르기 끝' : '✦ 개체'}</button>}
          {isAsset && <button data-testid="mask-remove-bg" disabled={!!busy} title="화면에서 두드러진 인물(또는 먼저 고른 개체)만 남기고 배경을 지웁니다"
            onClick={() => void va.removeBackground(clip.id)}>배경 제거</button>}
        </span>
      </div>
      {myPick && (
        <div className="row gap small" data-testid="object-pick-opts">
          <label>범위 <select data-testid="object-mode" value={myPick.mode} onChange={(e) => va.startPicking(clip.id, e.target.value as 'whole' | 'part', myPick.soft)}>
            <option value="whole">개체 전체</option><option value="part">누른 부분만</option>
          </select></label>
          <label>가장자리 <select data-testid="object-edge" value={myPick.soft ? 'soft' : 'sharp'} onChange={(e) => va.startPicking(clip.id, myPick.mode, e.target.value === 'soft')}>
            <option value="sharp">선명하게</option><option value="soft">부드럽게</option>
          </select></label>
        </div>
      )}
      {(clip.masks ?? []).map((m, i) => (
        <div key={m.id} className="ec-effect" data-testid="ec-mask" data-shape={m.shape}>
          <div className="section-head">
            <b>{m.name}</b>
            <span className="row gap">
              <select data-testid={`mask-mode-${i}`} value={m.mode} onChange={(e) => updateMask(clip.id, m.id, { mode: e.target.value as Mask['mode'] }, '마스크 방식')}>
                <option value="add">더하기</option><option value="subtract">빼기</option>
              </select>
              <label className="check"><input data-testid={`mask-invert-${i}`} type="checkbox" checked={m.invert} onChange={(e) => updateMask(clip.id, m.id, { invert: e.target.checked }, '마스크 반전')} /> 반전</label>
              {m.shape === 'pen' && (
                <button data-testid={`mask-draw-${i}`} aria-pressed={drawing === m.id} title="프로그램 모니터를 눌러 점을 찍습니다"
                  onClick={() => useGfx.getState().set({ drawingMask: drawing === m.id ? null : m.id })}>{drawing === m.id ? '점 찍기 끝' : '점 찍기'}</button>
              )}
              {isAsset && <button data-testid={`mask-track-${i}`} disabled={!!busy} title="재생 헤드부터 클립 끝까지 마스크가 대상을 따라가게 합니다"
                onClick={() => void va.trackMask(clip.id, m.id)}>추적 ▶</button>}
              {(m.shapeKeys?.length || clip.keys?.[maskPath(m.id, 'cx')]?.length) ? <button data-testid={`mask-track-clear-${i}`} onClick={() => va.clearMaskTrack(clip.id, m.id)}>추적 지우기</button> : null}
              <button className="icon" aria-label="마스크 지우기" data-testid={`mask-remove-${i}`} onClick={() => removeMask(clip.id, m.id)}>✕</button>
            </span>
          </div>
          {m.shapeKeys?.length ? <p className="muted small" data-testid={`mask-shapekeys-${i}`} data-count={m.shapeKeys.length}>모양 키 {m.shapeKeys.length}개({m.origin === 'background' ? '배경 제거' : '추적'})</p> : null}
          {m.shape === 'pen' && !m.shapeKeys?.length && <p className="muted" data-testid={`mask-points-${i}`} data-count={m.points?.length ?? 0}>점 {m.points?.length ?? 0}개{(m.points?.length ?? 0) < 3 ? ' (3개 이상이면 적용)' : ''}</p>}
          {rows.filter((r) => r.path.startsWith(`mask.${m.id}.`)).map(pr)}
        </div>
      ))}
    </section>
  );
}

/** M8 후반부 화면 작업 진행·결과 한 줄(취소 단추) */
export function VisionStatus() {
  const v = va.useVision();
  if (!v.busy && !v.error && !v.message) return null;
  return (
    <div className="vision-status small" data-testid="vision-status" data-busy={v.busy ? 'true' : 'false'}>
      {v.busy && <span>{v.busy}: {v.stage} {Math.round(v.p * 100)}% <button data-testid="vision-cancel" onClick={va.cancelVision}>취소</button></span>}
      {!v.busy && v.error && <span className="error" data-testid="vision-error">{v.error}</span>}
      {!v.busy && !v.error && v.message && <span className="muted" data-testid="vision-message">{v.message}</span>}
    </div>
  );
}

/** E10 손떨림 보정 */
function StabSection({ clip }: { clip: Clip }) {
  const project = useEditor((s) => s.project);
  const busy = va.useVision((s) => s.busy);
  const [o, setO] = useState<va.StabOpts>(clip.stab ? { smooth: clip.stab.smooth, mode: clip.stab.mode, maxZoom: clip.stab.maxZoom } : va.DEFAULT_STAB);
  const a = clip.source.type === 'asset' ? project?.assets.find((x) => x.id === (clip.source as { assetId: string }).assetId) : undefined;
  if (a?.kind !== 'video') return null;
  const st = clip.stab;
  return (
    <section className="ec-section" data-testid="ec-stab">
      <div className="section-head"><b>손떨림 보정</b>
        <span className="row gap">
          <button data-testid="stab-run" disabled={!!busy} onClick={() => void va.stabilizeClip(clip.id, o)}>{st ? '다시 분석' : '분석해 보정'}</button>
          {st && <button data-testid="stab-off" onClick={() => va.removeStab(clip.id)}>끄기</button>}
        </span>
      </div>
      <div className="row gap small">
        <label>방식 <select data-testid="stab-mode" value={o.mode} onChange={(e) => setO({ ...o, mode: e.target.value as va.StabOpts['mode'] })}>
          <option value="smooth">부드러운 움직임</option><option value="tripod">고정(삼각대)</option>
        </select></label>
        <label>부드러움 <input data-testid="stab-smooth" type="number" min={2} max={60} value={o.smooth} disabled={o.mode === 'tripod'} onChange={(e) => setO({ ...o, smooth: Math.max(2, Math.min(60, Number(e.target.value) || 15)) })} style={{ width: 52 }} />프레임</label>
        <label>최대 확대 <input data-testid="stab-maxzoom" type="number" min={100} max={150} value={Math.round(o.maxZoom * 100)} onChange={(e) => setO({ ...o, maxZoom: Math.max(1, Math.min(1.5, (Number(e.target.value) || 120) / 100)) })} style={{ width: 52 }} />%</label>
      </div>
      {st && (
        <p className="muted small" data-testid="stab-info" data-zoom={st.zoom} data-frames={st.dx.length}>
          보정 {st.dx.length}프레임 · 확대 <input data-testid="stab-zoom" type="number" min={100} max={200} step={0.5} value={Math.round(st.zoom * 1000) / 10}
            onChange={(e) => va.changeStabZoom(clip.id, (Number(e.target.value) || 100) / 100)} style={{ width: 64 }} />%
          {st.zoom >= st.maxZoom ? ' (최대 확대에 닿아 가장자리가 보일 수 있습니다)' : ''}
        </p>
      )}
    </section>
  );
}

const shown = (v: number, f = 1) => String(Math.round(v * f * 1000) / 1000);

export function PropRow({ seq, clip, row, off, owner = 'ec' }: { seq: Sequence; clip: Clip; row: Row; off: number; owner?: 'ec' | 'props' | 'color' }) {
  const f = row.factor ?? 1;
  const ks = clip.keys?.[row.path];
  const animated = !!ks?.length;
  const value = propValueAt(clip, row.path, off);
  const onKey = ks?.some((k) => k.t === off);
  const selPath = useFx((s) => s.path);
  const [text, setText] = useState<string | null>(null);
  const commit = (raw: string) => {
    const v = Number(raw);
    if (!Number.isFinite(v)) return;
    const clamped = Math.min(row.def.max, Math.max(row.def.min, v)) / f;
    if (clamped !== value || animated) exec(seq, `${row.label}${animated ? ' 키프레임' : ''}`, (s) => fx.setProp(s, clip.id, row.path, clamped, off));
  };
  const goto = (t: number | null) => t !== null && useTimeline.getState().setPlayhead(clip.start + t, seq.id);
  return (
    <div className={`prop-row ${selPath === row.path ? 'sel' : ''}`} data-testid="prop-row" data-path={row.id}>
      <button className="stopwatch" data-testid={`kf-toggle-${row.id}`} aria-pressed={animated} title={animated ? '키프레임 끄기(지금 값으로 고정)' : '키프레임 켜기'}
        onClick={() => { exec(seq, animated ? '키프레임 끄기' : '키프레임 켜기', (s) => fx.toggleAnimation(s, clip.id, row.path, off)); useFx.getState().set({ path: row.path, owner, keys: [] }); }}>⏱</button>
      <span data-testid={`prop-${row.id}`} style={{ cursor: 'pointer' }} onClick={() => useFx.getState().set({ path: row.path, owner, keys: [] })}>{row.label}</span>
      {row.def.choices ? (
        <select data-testid={row.testId ?? `prop-input-${row.id}`} value={Math.round(value)} onChange={(e) => commit(e.target.value)}>
          {row.def.choices.map((c, i) => <option key={c} value={i}>{c}</option>)}
        </select>
      ) : (
        <span className="row gap">
          <input data-testid={row.testId ?? `prop-input-${row.id}`} className="num" type="text" inputMode="decimal" value={text ?? shown(value, f)}
            onChange={(e) => setText(e.target.value)} onBlur={() => { if (text !== null) commit(text); setText(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && text !== null) { commit(text); setText(null); } }} />
          {row.def.unit && <small className="muted">{row.def.unit}</small>}
        </span>
      )}
      <span className="keynav">
        {animated && <>
          <button aria-label="이전 키프레임" data-testid={`kf-prev-${row.id}`} onClick={() => goto(neighborKey(ks, off, -1))}>◀</button>
          <button aria-label={onKey ? '키프레임 지우기' : '키프레임 추가'} data-testid={`kf-add-${row.id}`} aria-pressed={!!onKey}
            onClick={() => exec(seq, onKey ? '키프레임 지우기' : '키프레임 추가', (s) => fx.setKeys(s, clip.id, row.path, onKey ? removeKeys(ks, [off]) : setKey(ks, off, value)))}>◆</button>
          <button aria-label="다음 키프레임" data-testid={`kf-next-${row.id}`} onClick={() => goto(neighborKey(ks, off, 1))}>▶</button>
        </>}
      </span>
    </div>
  );
}

const GW = 600;
const GH = 160;
const PAD = 12;

/** E3 키프레임 그래프: 값 그래프(키·베지어 손잡이 끌기) / 속도 그래프(보기) */
export function KeyGraph({ seq, clip, row, off }: { seq: Sequence; clip: Clip; row: Row; off: number }) {
  const ks = clip.keys?.[row.path] ?? [];
  const selKeys = useFx((s) => s.keys);
  const keyClip = useFx((s) => s.keyClip);
  const [mode, setMode] = useState<'value' | 'speed'>('value');
  const [drag, setDrag] = useState<Keyframe[] | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const shownKeys = drag ?? ks;
  const f = row.factor ?? 1;
  useEffect(() => { useFx.getState().set({ keys: [] }); }, [row.path]);

  const n = Math.max(2, clip.duration);
  const sample = (fn: (t: number) => number) => Array.from({ length: Math.min(n, 300) + 1 }, (_, i) => (i * (n - 1)) / Math.min(n, 300)).map((t) => ({ t, v: fn(t) }));
  const curve = mode === 'value' ? sample((t) => valueAt(shownKeys, t, propValueAt(clip, row.path, t))) : sample((t) => speedAt(shownKeys, t));
  const ys = curve.map((p) => p.v);
  if (mode === 'value') for (let i = 0; i + 1 < shownKeys.length; i++) {
    if (shownKeys[i].interp !== 'bezier') continue;
    const b = bezierPoints(shownKeys[i], shownKeys[i + 1]);
    ys.push(b.p1.v, b.p2.v);
  }
  let lo = Math.min(...ys);
  let hi = Math.max(...ys);
  if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
  const padV = (hi - lo) * 0.1;
  lo -= padV; hi += padV;
  const X = (t: number) => PAD + (t / (n - 1)) * (GW - 2 * PAD);
  const Y = (v: number) => GH - PAD - ((v - lo) / (hi - lo)) * (GH - 2 * PAD);
  const toData = (clientX: number, clientY: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * GW;
    const y = ((clientY - r.top) / r.height) * GH;
    return { t: ((x - PAD) / (GW - 2 * PAD)) * (n - 1), v: lo + ((GH - PAD - y) / (GH - 2 * PAD)) * (hi - lo) };
  };
  const commit = (next: Keyframe[] | null, label: string) => { if (next) exec(seq, label, (s) => fx.setKeys(s, clip.id, row.path, next)); };

  /** 키 끌기: 가로 = 시각(정수, 재생 헤드에 붙음), 세로 = 값 */
  const beginKey = (e: React.PointerEvent, k: Keyframe) => {
    e.stopPropagation();
    const multi = e.shiftKey;
    const picked = multi ? (selKeys.includes(k.t) ? selKeys.filter((x) => x !== k.t) : [...selKeys, k.t]) : selKeys.includes(k.t) ? selKeys : [k.t];
    useFx.getState().set({ keys: picked });
    const start = toData(e.clientX, e.clientY);
    let last: { keys: Keyframe[]; times: number[] } | null = null;
    const move = (ev: PointerEvent) => {
      const p = toData(ev.clientX, ev.clientY);
      const next = dragKeys(ks, picked, p.t - start.t, ev.altKey ? 0 : p.v - start.v, [off], clampV);
      if (!next) return;
      const d = Math.round(next.filter((x) => !ks.includes(x))[0]?.t ?? 0) - Math.min(...picked);
      last = { keys: next, times: picked.map((t) => t + d) };
      setDrag(next);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrag(null);
      if (last) { commit(last.keys, '키프레임 옮기기'); useFx.getState().set({ keys: last.times }); }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const clampV = (v: number) => Math.min(row.def.max / f, Math.max(row.def.min / f, v));

  /** 베지어 손잡이 끌기 */
  const beginHandle = (e: React.PointerEvent, k: Keyframe, side: 'in' | 'out') => {
    e.stopPropagation();
    let last: Keyframe[] | null = null;
    const move = (ev: PointerEvent) => {
      const p = toData(ev.clientX, ev.clientY);
      last = setHandle(ks, k.t, side, { dt: p.t - k.t, dv: p.v - k.v });
      setDrag(last);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrag(null);
      commit(last, '베지어 손잡이');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const sorted = [...shownKeys].sort((a, b) => a.t - b.t);
  const handles: { k: Keyframe; side: 'in' | 'out'; t: number; v: number }[] = [];
  if (mode === 'value') sorted.forEach((k, i) => {
    if (!selKeys.includes(k.t)) return;
    if (k.interp === 'bezier' && sorted[i + 1]) { const b = bezierPoints(k, sorted[i + 1]); handles.push({ k, side: 'out', t: b.p1.t, v: b.p1.v }); }
    if (sorted[i - 1]?.interp === 'bezier') { const b = bezierPoints(sorted[i - 1], k); handles.push({ k, side: 'in', t: b.p2.t, v: b.p2.v }); }
  });

  return (
    <section className="ec-section" data-testid="kf-graph-section" data-path={row.id}>
      <div className="section-head"><b data-testid="kf-graph-title">{row.group ? `${row.group} · ` : ''}{row.label} 그래프</b>
        <span className="row gap">
          <button data-testid="kf-mode-value" aria-pressed={mode === 'value'} onClick={() => setMode('value')}>값</button>
          <button data-testid="kf-mode-speed" aria-pressed={mode === 'speed'} onClick={() => setMode('speed')}>속도</button>
        </span>
      </div>
      <div className="kf-tools">
        <button data-testid="kf-linear" disabled={!selKeys.length} onClick={() => commit(setInterp(ks, selKeys, 'linear'), '보간: 선형')}>선형</button>
        <button data-testid="kf-bezier" disabled={!selKeys.length} onClick={() => commit(setInterp(ks, selKeys, 'bezier'), '보간: 베지어')}>베지어(서서히)</button>
        <button data-testid="kf-hold" disabled={!selKeys.length} onClick={() => commit(setInterp(ks, selKeys, 'hold'), '보간: 멈춤')}>멈춤</button>
        <button data-testid="kf-select-all" disabled={!ks.length} onClick={() => useFx.getState().set({ keys: ks.map((k) => k.t) })}>모두 고르기</button>
        <button data-testid="kf-copy" disabled={!selKeys.length} onClick={() => useFx.getState().set({ keyClip: copyKeys(ks, selKeys) })}>복사</button>
        <button data-testid="kf-paste" disabled={!keyClip?.length || off < 0 || off >= clip.duration} onClick={() => commit(pasteKeys(ks, keyClip!, off), '키프레임 붙여넣기')}>재생 헤드에 붙여넣기</button>
        <button data-testid="kf-delete" disabled={!selKeys.length} onClick={() => { commit(removeKeys(ks, selKeys), '키프레임 지우기'); useFx.getState().set({ keys: [] }); }}>지우기</button>
      </div>
      <svg ref={svgRef} className="kf-graph" data-testid="kf-graph" data-mode={mode} viewBox={`0 0 ${GW} ${GH}`} preserveAspectRatio="none"
        onPointerDown={() => useFx.getState().set({ keys: [] })}>
        <polyline className={mode === 'value' ? 'curve' : 'speed'} points={curve.map((p) => `${X(p.t)},${Y(p.v)}`).join(' ')} vectorEffect="non-scaling-stroke" />
        {off >= 0 && off < clip.duration && <line className="now" x1={X(off)} x2={X(off)} y1={0} y2={GH} vectorEffect="non-scaling-stroke" />}
        {handles.map((h) => (
          <g key={`${h.k.t}-${h.side}`}>
            <line className="hline" x1={X(h.k.t)} y1={Y(h.k.v)} x2={X(h.t)} y2={Y(h.v)} vectorEffect="non-scaling-stroke" />
            <circle className="handle" data-testid={`kf-handle-${h.side}`} data-t={h.k.t} cx={X(h.t)} cy={Y(h.v)} r={5} onPointerDown={(e) => beginHandle(e, h.k, h.side)} />
          </g>
        ))}
        {mode === 'value' && sorted.map((k) => (
          <rect key={k.t} className={`key ${selKeys.includes(k.t) ? 'sel' : ''}`} data-testid="kf-key" data-t={k.t} data-v={k.v} data-interp={k.interp}
            x={X(k.t) - 5} y={Y(k.v) - 5} width={10} height={10} transform={`rotate(45 ${X(k.t)} ${Y(k.v)})`} onPointerDown={(e) => beginKey(e, k)} />
        ))}
      </svg>
      <p className="muted">키를 끌면 시각·값이 바뀝니다(재생 헤드에 붙음, Alt = 시각만). Shift로 여러 개 고르기.</p>
    </section>
  );
}

/** E4 고른 전환 설정 */
export function TransitionSection({ seq }: { seq: Sequence }) {
  const st = useTimeline((s) => s.selectedTransition);
  const clip = seq.clips.find((c) => c.id === st?.clipId);
  const spec = clip && st ? (st.side === 'in' ? clip.transIn : clip.transOut) : undefined;
  const [dur, setDur] = useState<string | null>(null);
  if (!clip || !st || !spec) return <p className="empty">타임라인에서 클립이나 전환을 고르세요.</p>;
  const audio = isAudioTransition(spec.kind);
  const def = audio ? audioTransitionDef(spec.kind) : transitionDef(spec.kind);
  const list = audio ? AUDIO_TRANSITIONS : TRANSITIONS;
  const defOf = (id: string) => (audio ? audioTransitionDef(id) : transitionDef(id));
  const put = (patch: Partial<typeof spec>, label: string) => exec(seq, label, (s) => fx.setTransition(s, clip.id, st.side, { ...spec, ...patch }));
  return (
    <section className="ec-section" data-testid="ec-transition">
      <div className="section-head"><b>전환: {def?.name ?? spec.kind}</b>
        <button data-testid="tr-remove" onClick={() => { exec(seq, '전환 지우기', (s) => fx.setTransition(s, clip.id, st.side, null)); useTimeline.getState().set({ selectedTransition: null }); }}>지우기</button>
      </div>
      <label className="field inline"><span>종류</span>
        <select data-testid="tr-kind" value={spec.kind} onChange={(e) => put({ kind: e.target.value, params: defaultParams(defOf(e.target.value)?.params ?? []) }, '전환 종류')}>
          {list.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <label className="field inline"><span>길이</span>
        <input data-testid="tr-duration" className="num" value={dur ?? String(spec.duration)} onChange={(e) => setDur(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && dur !== null) { const v = Math.round(Number(dur)); if (v > 0) put({ duration: v }, '전환 길이'); setDur(null); } }}
          onBlur={() => { if (dur !== null) { const v = Math.round(Number(dur)); if (v > 0) put({ duration: v }, '전환 길이'); setDur(null); } }} />
        <small className="muted">프레임</small>
      </label>
      {def?.params.map((p) => (
        <label key={p.key} className="field inline"><span>{p.label}</span>
          {p.choices
            ? <select data-testid={`tr-param-${p.key}`} value={spec.params?.[p.key] ?? p.def} onChange={(e) => put({ params: { ...(spec.params ?? {}), [p.key]: Number(e.target.value) } }, p.label)}>{p.choices.map((c, i) => <option key={c} value={i}>{c}</option>)}</select>
            : <input data-testid={`tr-param-${p.key}`} className="num" defaultValue={spec.params?.[p.key] ?? p.def} onKeyDown={(e) => { if (e.key === 'Enter') put({ params: { ...(spec.params ?? {}), [p.key]: Number((e.target as HTMLInputElement).value) } }, p.label); }} />}
        </label>
      ))}
    </section>
  );
}

export { playheadOf };
