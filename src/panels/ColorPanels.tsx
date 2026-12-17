'use client';
/**
 * M6 색 패널 3종.
 * - 클립 그리드(G1): 시퀀스의 비디오 클립을 보정 결과 그림으로 한눈에, 누르면 그 클립으로 간다.
 * - 색 보정(G1·G2·G3·G4·G6·G7·G8): 기본 보정·색상환·커브·LUT·참조와 룩·색 맞춤·다른 색 효과·색 관리.
 * - 스코프(G5): 프로그램 모니터가 그린 화면을 줄여 읽어 파형·RGB 파형·벡터스코프·히스토그램을 실시간으로.
 * 값은 모두 색 보정 효과(`grade`)에 들어가므로 효과 컨트롤에서도 같은 값을 고치고 키프레임을 단다(G8).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '@/model/store';
import type { Clip, Sequence } from '@/model/types';
import { effectDef, fxPath } from '@/model/effects';
import { curveTable, curvesActive, gradeOf, gridClips, identityCurve, normalizeCurve, type CurveCh, type CurvePt } from '@/model/color';
import { propValueAt } from '@/model/animate';
import { analyze, VEC, WF_COLS } from '@/engine/scopes';
import { renderClipLook, renderSequenceFrame } from '@/engine/render';
import { editFile } from '@/engine/sources';
import { useMedia } from '@/media/mediaStore';
import { useTimeline } from '@/ui/timelineStore';
import {
  copyLook, importLut, matchToReference, onProgramFrame, pasteLook, removeLut, resetCurves, setCurve, setGradeParams, setLegalize,
  setReference, startGrade, useColor,
} from '@/ui/colorActions';
import { PropRow, type Row } from './EffectControls';

const BASIC = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temp', 'tint', 'saturation', 'vibrance'];
const WHEELS: { key: 'sh' | 'md' | 'hi'; label: string }[] = [
  { key: 'sh', label: '어두운 곳' }, { key: 'md', label: '중간' }, { key: 'hi', label: '밝은 곳' },
];
const CH_LABEL: Record<CurveCh, string> = { m: '전체', r: '빨강', g: '초록', b: '파랑' };
const CH_COLOR: Record<CurveCh, string> = { m: '#ddd', r: '#f55', g: '#4d4', b: '#59f' };

function useSeqClip() {
  const project = useEditor((s) => s.project);
  const seqId = useTimeline((s) => s.activeSeqId);
  const sel = useTimeline((s) => s.selectedClipIds);
  const playhead = useTimeline((s) => (seqId ? s.playheads[seqId] ?? 0 : 0));
  const seq = project?.sequences.find((s) => s.id === seqId);
  const c = seq?.clips.find((x) => x.id === sel[0]);
  const clip = c && seq?.tracks.find((t) => t.id === c.trackId)?.kind === 'video' ? c : undefined;
  return { project, seq, clip, playhead };
}

// ---------- G1 클립 그리드 ----------

const THUMB_W = 160;
const THUMB_H = 90;

export function ColorClipsPanel() {
  const { project, seq, clip: selClip } = useSeqClip();
  const files = useMedia((s) => s.files);
  const derived = useMedia((s) => s.derived);
  const clips = useMemo(() => (seq ? gridClips(seq) : []), [seq]);
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  useEffect(() => {
    if (!project || !seq) return;
    let alive = true;
    const t = setTimeout(async () => {
      const q = seq.width / THUMB_W;
      for (const c of clips) {
        if (!alive) return;
        const el = canvases.current.get(c.id);
        if (!el) continue;
        const off = new OffscreenCanvas(THUMB_W, THUMB_H);
        const g = off.getContext('2d', { willReadFrequently: true })!;
        const ok = await renderClipLook(g, project, seq, c, Math.floor(c.duration / 2), q, editFile).catch(() => false);
        if (!alive) return;
        el.getContext('2d')!.drawImage(off, 0, 0);
        const d = g.getImageData(0, 0, THUMB_W, THUMB_H).data;
        let r = 0; let gg = 0; let b = 0;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
        const n = d.length / 4;
        el.dataset.mean = [r / n, gg / n, b / n].map((v) => Math.round(v)).join(',');
        el.dataset.drawn = ok ? 'true' : 'partial';
      }
    }, 150);
    return () => { alive = false; clearTimeout(t); };
  }, [project, seq, clips, files, derived]);

  if (!seq) return <div className="panel color-grid-panel" data-panel="colorClips"><p className="empty">시퀀스를 열면 클립이 여기에 모입니다.</p></div>;
  const pick = (c: Clip) => {
    useTimeline.getState().set({ selectedClipIds: [c.id] });
    useTimeline.getState().setPlayhead(c.start + Math.floor(c.duration / 2), seq.id);
  };
  return (
    <div className="panel color-grid-panel" data-panel="colorClips">
      <div className="muted small" data-testid="color-grid-count" data-count={clips.length}>비디오 클립 {clips.length}개 · 누르면 그 클립으로 갑니다</div>
      <div className="color-grid">
        {clips.map((c, i) => (
          <button key={c.id} className={`color-grid-item ${selClip?.id === c.id ? 'sel' : ''}`} data-testid="color-grid-item" data-clip={c.id}
            data-selected={String(selClip?.id === c.id)} data-graded={String(!!gradeOf(c))} onClick={() => pick(c)} title={c.name}>
            <canvas width={THUMB_W} height={THUMB_H} data-testid="color-grid-thumb" ref={(el) => { if (el) canvases.current.set(c.id, el); else canvases.current.delete(c.id); }} />
            <span className="small">{i + 1}. {c.name}{gradeOf(c) ? ' ●' : ''}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- G2 색상환 ----------

const WHEEL = 110;

function hsv(h: number, s: number, v: number): [number, number, number] {
  const f = (n: number) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
}

function Wheel({ seq, clip, which, label, off }: { seq: Sequence; clip: Clip; which: 'sh' | 'md' | 'hi'; label: string; off: number }) {
  const e = gradeOf(clip)!;
  const hue = propValueAt(clip, fxPath(e.id, `${which}Hue`), off);
  const amt = propValueAt(clip, fxPath(e.id, `${which}Amt`), off);
  const [drag, setDrag] = useState<{ hue: number; amt: number } | null>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = cv.current?.getContext('2d');
    if (!g) return;
    const img = g.createImageData(WHEEL, WHEEL);
    const R = WHEEL / 2;
    for (let y = 0; y < WHEEL; y++) for (let x = 0; x < WHEEL; x++) {
      const dx = x - R + 0.5; const dy = y - R + 0.5;
      const d = Math.hypot(dx, dy) / R;
      const i = (y * WHEEL + x) * 4;
      if (d > 1) continue;
      const h = ((Math.atan2(-dy, dx) * 180) / Math.PI + 360) % 360;
      const [r, gg, b] = hsv(h, d * 0.8, 0.75);
      img.data[i] = r * 255; img.data[i + 1] = gg * 255; img.data[i + 2] = b * 255; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, []);
  const show = drag ?? { hue, amt };
  const R = WHEEL / 2;
  const px = R + Math.cos((show.hue * Math.PI) / 180) * (show.amt / 100) * R;
  const py = R - Math.sin((show.hue * Math.PI) / 180) * (show.amt / 100) * R;
  const at = (ev: { clientX: number; clientY: number }, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const dx = ev.clientX - r.left - r.width / 2;
    const dy = ev.clientY - r.top - r.height / 2;
    return { hue: Math.round(((Math.atan2(-dy, dx) * 180) / Math.PI + 360) % 360), amt: Math.round(Math.min(1, Math.hypot(dx, dy) / (r.width / 2)) * 100) };
  };
  const down = (ev: React.PointerEvent<HTMLDivElement>) => {
    ev.preventDefault();
    const el = ev.currentTarget;
    let cur = at(ev, el);
    setDrag(cur);
    const mv = (m: PointerEvent) => { cur = at(m, el); setDrag(cur); };
    const up = () => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      setDrag(null);
      setGradeParams(clip, { [`${which}Hue`]: cur.hue, [`${which}Amt`]: cur.amt }, off);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  void seq;
  return (
    <div className="color-wheel-box">
      <div className="color-wheel" data-testid={`color-wheel-${which}`} data-hue={show.hue} data-amt={show.amt} style={{ width: WHEEL, height: WHEEL }}
        onPointerDown={down} onDoubleClick={() => setGradeParams(clip, { [`${which}Hue`]: 0, [`${which}Amt`]: 0 }, off)} title="끌어서 색을 더합니다. 두 번 누르면 초기화">
        <canvas ref={cv} width={WHEEL} height={WHEEL} />
        <span className="color-puck" style={{ left: px - 5, top: py - 5 }} />
      </div>
      <small className="muted">{label}</small>
    </div>
  );
}

// ---------- G2 커브 ----------

const CV = 200;

function CurveEditor({ clip, ch }: { clip: Clip; ch: CurveCh }) {
  const e = gradeOf(clip)!;
  const base = e.data?.curves?.[ch] ?? identityCurve();
  const [local, setLocal] = useState<CurvePt[] | null>(null);
  const pts = local ?? base;
  const path = useMemo(() => {
    const t = curveTable(pts, 65);
    return Array.from(t, (y, i) => `${i ? 'L' : 'M'}${((i / 64) * CV).toFixed(1)},${((1 - y) * CV).toFixed(1)}`).join(' ');
  }, [pts]);
  const toPt = (ev: { clientX: number; clientY: number }, svg: SVGSVGElement): CurvePt => {
    const r = svg.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, 1 - (ev.clientY - r.top) / r.height))];
  };
  const startDrag = (svg: SVGSVGElement, list: CurvePt[], i: number) => {
    let cur = list;
    const mv = (m: PointerEvent) => {
      const [x, y] = toPt(m, svg);
      const next = cur.map((p) => [...p] as CurvePt);
      const end = i === 0 || i === next.length - 1;
      const lo = i > 0 ? next[i - 1][0] + 0.01 : 0;
      const hi = i < next.length - 1 ? next[i + 1][0] - 0.01 : 1;
      next[i] = [end ? next[i][0] : Math.min(hi, Math.max(lo, x)), y];
      cur = next;
      setLocal(next);
    };
    const up = () => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      setLocal(null);
      setCurve(clip, ch, normalizeCurve(cur.map((p) => [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000])));
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  const onBg = (ev: React.PointerEvent<SVGSVGElement>) => {
    if ((ev.target as Element).getAttribute('data-testid') === 'curve-point') return;
    ev.preventDefault();
    const svg = ev.currentTarget;
    const [x] = toPt(ev, svg);
    const y = curveTable(pts, 1001)[Math.round(x * 1000)];
    const list = normalizeCurve([...pts, [x, y]]);
    const i = list.findIndex((p) => Math.abs(p[0] - x) < 1e-4);
    setLocal(list);
    startDrag(svg, list, i);
  };
  return (
    <svg className="color-curve" data-testid="color-curve" data-ch={ch} data-points={pts.length} width={CV} height={CV} viewBox={`0 0 ${CV} ${CV}`} onPointerDown={onBg}>
      {[0.25, 0.5, 0.75].map((g) => <g key={g}><line x1={g * CV} y1={0} x2={g * CV} y2={CV} className="grid" /><line x1={0} y1={g * CV} x2={CV} y2={g * CV} className="grid" /></g>)}
      <line x1={0} y1={CV} x2={CV} y2={0} className="diag" />
      <path d={path} fill="none" stroke={CH_COLOR[ch]} strokeWidth={2} />
      {pts.map((p, i) => (
        <circle key={i} data-testid="curve-point" data-i={i} data-x={p[0]} data-y={p[1]} cx={p[0] * CV} cy={(1 - p[1]) * CV} r={6} className="curve-pt"
          onPointerDown={(ev) => { ev.preventDefault(); ev.stopPropagation(); startDrag(ev.currentTarget.ownerSVGElement!, pts, i); }}
          onDoubleClick={(ev) => { ev.stopPropagation(); if (i > 0 && i < pts.length - 1) setCurve(clip, ch, pts.filter((_, j) => j !== i)); }} />
      ))}
    </svg>
  );
}

// ---------- G3 참조 프레임 ----------

function RefView({ seq }: { seq: Sequence }) {
  const project = useEditor((s) => s.project);
  const ref = useColor((s) => s.refFrame);
  const cv = useRef<HTMLCanvasElement>(null);
  const W = 192;
  const H = Math.round((W * seq.height) / seq.width);
  useEffect(() => {
    if (!project || ref === null || !cv.current) return;
    let alive = true;
    void (async () => {
      const off = new OffscreenCanvas(W, H);
      const r = await renderSequenceFrame(off.getContext('2d')!, project, seq, ref, { quality: seq.width / W, wait: true, fileFor: editFile });
      if (!alive || !cv.current) return;
      cv.current.getContext('2d')!.drawImage(off, 0, 0);
      cv.current.dataset.drawn = r.complete ? 'true' : 'partial';
    })();
    return () => { alive = false; };
  }, [project, seq, ref, W, H]);
  if (ref === null) return <p className="muted small">참조 프레임이 없습니다. 재생 헤드를 맞추고 지정하세요.</p>;
  return <canvas ref={cv} width={W} height={H} className="color-ref" data-testid="color-ref-canvas" data-frame={ref} />;
}

// ---------- 색 보정 패널 ----------

const gradeRow = (id: string, key: string, i: number): Row => {
  const p = effectDef('grade')!.params.find((x) => x.key === key)!;
  void i;
  return { path: fxPath(id, key), id: `cl-${key}`, label: p.label, def: p, group: '색 보정' };
};

export function ColorPanel() {
  const { seq, clip, playhead } = useSeqClip();
  const ch = useColor((s) => s.curveCh);
  const msg = useColor((s) => s.message);
  const look = useColor((s) => s.look);
  const refFrame = useColor((s) => s.refFrame);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  if (!seq) return <div className="panel color-panel" data-panel="color"><p className="empty">시퀀스를 여세요.</p></div>;
  const legal = (
    <section className="ec-section" data-testid="color-manage">
      <div className="section-head"><b>색 관리</b></div>
      <p className="muted small">작업 색 공간: Rec.709(sRGB 화면 기준, 8비트). HDR 보기·출력은 아직 지원하지 않습니다.</p>
      <label className="check"><input type="checkbox" data-testid="color-legalize" checked={!!seq.legalize} onChange={(ev) => setLegalize(ev.target.checked)} /> 방송 안전 범위로 맞추기(루마 16~235)</label>
    </section>
  );
  if (!clip) {
    return <div className="panel color-panel" data-panel="color"><p className="empty">클립 그리드나 타임라인에서 비디오 클립을 고르세요.</p>{legal}</div>;
  }
  const e = gradeOf(clip);
  const off = Math.max(0, Math.min(clip.duration - 1, playhead - clip.start));
  const others = (clip.effects ?? []).map((x, i) => ({ x, i })).filter(({ x }) => x.kind !== 'grade' && effectDef(x.kind)?.group === '색');
  return (
    <div className="panel color-panel" data-panel="color" data-clip={clip.id}>
      <div className="section-head"><b data-testid="color-clip-name">{clip.name}</b>
        {!e && <button className="primary" data-testid="color-start" onClick={() => startGrade([clip.id])}>색 보정 시작</button>}
      </div>
      {msg && <p className={`small ${msg.kind === 'error' ? 'warn' : 'muted'}`} data-testid="color-message" data-kind={msg.kind}>{msg.text}</p>}
      {e && <>
        <section className="ec-section">
          <div className="section-head"><b>기본 보정</b></div>
          {BASIC.map((k, i) => <PropRow key={k} seq={seq} clip={clip} row={gradeRow(e.id, k, i)} off={off} owner="color" />)}
        </section>
        <section className="ec-section">
          <div className="section-head"><b>색상환</b></div>
          <div className="row gap wrap">
            {WHEELS.map((w) => <Wheel key={w.key} seq={seq} clip={clip} which={w.key} label={w.label} off={off} />)}
          </div>
          {WHEELS.map((w) => <PropRow key={w.key} seq={seq} clip={clip} row={gradeRow(e.id, `${w.key}Lum`, 0)} off={off} owner="color" />)}
        </section>
        <section className="ec-section">
          <div className="section-head"><b>커브</b>
            <span className="row gap">
              {(['m', 'r', 'g', 'b'] as CurveCh[]).map((c) => (
                <button key={c} data-testid={`curve-ch-${c}`} aria-pressed={ch === c} onClick={() => useColor.getState().set({ curveCh: c })}>{CH_LABEL[c]}</button>
              ))}
              <button data-testid="color-curve-reset" disabled={!curvesActive(e.data?.curves)} onClick={() => resetCurves(clip)}>초기화</button>
            </span>
          </div>
          <CurveEditor key={`${clip.id}:${ch}`} clip={clip} ch={ch} />
          <p className="muted small">빈 곳을 눌러 점을 더하고 끌어 옮깁니다. 점을 두 번 누르면 지웁니다.</p>
        </section>
        <section className="ec-section">
          <div className="section-head"><b>LUT</b>
            <span className="row gap">
              <button data-testid="color-lut-open" onClick={() => fileRef.current?.click()}>.cube 불러오기…</button>
              {e.data?.lut && <button data-testid="color-lut-remove" onClick={() => removeLut(clip)}>빼기</button>}
            </span>
          </div>
          <input ref={fileRef} type="file" accept=".cube" hidden data-testid="color-lut-input" onChange={(ev) => { const f = ev.target.files?.[0]; ev.target.value = ''; if (f) void importLut(clip, f); }} />
          <p className="small" data-testid="color-lut-name" data-size={e.data?.lut?.size ?? 0}>{e.data?.lut ? `${e.data.lut.name} (${e.data.lut.size}³)` : '적용한 LUT 없음'}</p>
          {e.data?.lut && <PropRow seq={seq} clip={clip} row={gradeRow(e.id, 'lutMix', 0)} off={off} owner="color" />}
        </section>
      </>}
      <section className="ec-section">
        <div className="section-head"><b>참조·룩</b></div>
        <div className="row gap wrap">
          <button data-testid="color-ref-set" onClick={() => setReference()} title="지금 재생 헤드 화면을 참조로">참조 프레임 지정</button>
          <button data-testid="color-match" disabled={refFrame === null || busy} onClick={async () => { setBusy(true); try { await matchToReference(); } finally { setBusy(false); } }}>참조에 색 맞추기</button>
          <button data-testid="color-look-copy" disabled={!e} onClick={() => copyLook(clip)}>룩 복사</button>
          <button data-testid="color-look-paste" disabled={!look} onClick={() => pasteLook()}>룩 붙여넣기</button>
        </div>
        <div className="row gap" data-testid="color-ref-box" data-busy={String(busy)}><RefView seq={seq} /></div>
      </section>
      {others.length > 0 && (
        <section className="ec-section" data-testid="color-other-fx">
          <div className="section-head"><b>다른 색 효과</b></div>
          {others.map(({ x, i }) => (
            <div key={x.id}><small className="muted">{effectDef(x.kind)!.name}</small>
              {effectDef(x.kind)!.params.map((p) => <PropRow key={p.key} seq={seq} clip={clip} owner="color" off={off}
                row={{ path: fxPath(x.id, p.key), id: `clx${i}-${p.key}`, label: p.label, def: p, group: effectDef(x.kind)!.name }} />)}
            </div>
          ))}
        </section>
      )}
      {legal}
    </div>
  );
}

// ---------- G5 스코프 ----------

const SW = 256;

export function ScopesPanel() {
  const root = useRef<HTMLDivElement>(null);
  const wave = useRef<HTMLCanvasElement>(null);
  const parade = useRef<HTMLCanvasElement>(null);
  const vec = useRef<HTMLCanvasElement>(null);
  const hist = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let pending: HTMLCanvasElement | null = null;
    let raf = 0;
    let updates = 0;
    const small = new OffscreenCanvas(SW, 144);
    const sg = small.getContext('2d', { willReadFrequently: true })!;
    const draw = () => {
      raf = 0;
      const src = pending;
      pending = null;
      if (!src || !src.width) return;
      const h = Math.max(1, Math.round((SW * src.height) / src.width));
      if (small.height !== h) small.height = h;
      sg.drawImage(src, 0, 0, SW, h);
      const d = analyze(sg.getImageData(0, 0, SW, h).data, SW, h);
      updates++;
      paintWave(wave.current, [d.wave], ['#9f9']);
      paintWave(parade.current, d.parade, ['#f66', '#5d5', '#69f']);
      paintVector(vec.current, d.vector);
      paintHist(hist.current, d.hist);
      const el = root.current;
      if (el) {
        const s = d.stats;
        Object.assign(el.dataset, {
          updates: String(updates), lumaLo: String(s.lumaLo), lumaHi: String(s.lumaHi), mean: s.mean.map((v) => v.toFixed(1)).join(','),
          hue: s.hue.toFixed(1), chroma: s.chroma.toFixed(3), out: s.outOfRange.toFixed(2),
        });
        const label = el.querySelector('[data-testid="scope-readout"]');
        if (label) label.textContent = `루마 ${s.lumaLo}~${s.lumaHi} · 범위 밖 ${s.outOfRange.toFixed(1)}%`;
      }
    };
    const off = onProgramFrame((c) => { pending = c; if (!raf) raf = requestAnimationFrame(draw); });
    return () => { off(); if (raf) cancelAnimationFrame(raf); };
  }, []);
  return (
    <div className="panel scopes-panel" data-panel="scopes" data-testid="scopes" ref={root} data-updates="0">
      <div className="scope-grid">
        <figure><canvas ref={wave} data-testid="scope-waveform" width={WF_COLS * 2} height={128} /><figcaption>루마 파형</figcaption></figure>
        <figure><canvas ref={parade} data-testid="scope-parade" width={WF_COLS * 3} height={128} /><figcaption>RGB 파형</figcaption></figure>
        <figure><canvas ref={vec} data-testid="scope-vector" width={VEC} height={VEC} /><figcaption>벡터스코프</figcaption></figure>
        <figure><canvas ref={hist} data-testid="scope-hist" width={256} height={100} /><figcaption>히스토그램</figcaption></figure>
      </div>
      <p className="muted small" data-testid="scope-readout">프로그램 모니터 화면을 기다립니다.</p>
    </div>
  );
}

function paintWave(c: HTMLCanvasElement | null, chans: Uint32Array[], colors: string[]) {
  const g = c?.getContext('2d');
  if (!c || !g) return;
  const H = c.height;
  const cw = c.width / chans.length;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, H);
  const img = g.getImageData(0, 0, c.width, H);
  chans.forEach((ch, k) => {
    const rgb = colors[k].match(/[0-9a-f]/gi)!.map((x) => parseInt(x + x, 16));
    for (let col = 0; col < WF_COLS; col++) {
      for (let v = 0; v < 256; v++) {
        const n = ch[col * 256 + v];
        if (!n) continue;
        const a = Math.min(1, 0.25 + n / 12);
        const y = H - 1 - Math.floor((v * H) / 256);
        const x0 = Math.floor(k * cw + (col * cw) / WF_COLS);
        const x1 = Math.floor(k * cw + ((col + 1) * cw) / WF_COLS);
        for (let x = x0; x < x1; x++) {
          const i = (y * c.width + x) * 4;
          img.data[i] = Math.min(255, img.data[i] + rgb[0] * a); img.data[i + 1] = Math.min(255, img.data[i + 1] + rgb[1] * a); img.data[i + 2] = Math.min(255, img.data[i + 2] + rgb[2] * a); img.data[i + 3] = 255;
        }
      }
    }
  });
  g.putImageData(img, 0, 0);
  g.strokeStyle = 'rgba(255,255,255,0.15)';
  for (const v of [16, 128, 235]) { const y = H - (v * H) / 256; g.beginPath(); g.moveTo(0, y); g.lineTo(c.width, y); g.stroke(); }
}

function paintVector(c: HTMLCanvasElement | null, v: Uint32Array) {
  const g = c?.getContext('2d');
  if (!c || !g) return;
  const img = g.createImageData(VEC, VEC);
  for (let i = 0; i < v.length; i++) {
    const a = v[i] ? Math.min(255, 60 + v[i] * 20) : 0;
    img.data[i * 4] = a * 0.6; img.data[i * 4 + 1] = a; img.data[i * 4 + 2] = a * 0.6; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  g.strokeStyle = 'rgba(255,255,255,0.25)';
  g.beginPath(); g.arc(VEC / 2, VEC / 2, VEC / 2 - 1, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.moveTo(VEC / 2, 0); g.lineTo(VEC / 2, VEC); g.moveTo(0, VEC / 2); g.lineTo(VEC, VEC / 2); g.stroke();
}

function paintHist(c: HTMLCanvasElement | null, h: Uint32Array[]) {
  const g = c?.getContext('2d');
  if (!c || !g) return;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  const max = Math.max(1, ...h.slice(0, 3).flatMap((x) => Array.from(x)));
  g.globalCompositeOperation = 'lighter';
  ['rgba(255,80,80,0.7)', 'rgba(80,220,80,0.7)', 'rgba(90,140,255,0.7)'].forEach((col, k) => {
    g.fillStyle = col;
    for (let i = 0; i < 256; i++) {
      const y = Math.sqrt(h[k][i] / max) * c.height;
      g.fillRect(i, c.height - y, 1, y);
    }
  });
  g.globalCompositeOperation = 'source-over';
}
