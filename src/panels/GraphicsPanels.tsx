'use client';
/**
 * D4 속성 패널: 고른 클립(그래픽이면 레이어)의 자주 쓰는 속성을 한곳에서 바꾸고 키프레임을 단다.
 * D1 텍스트 · D2 도형 · D3 정렬·분배 · D5 템플릿 저장과 변수 편집 · D6 그림 넣기 · D7 글꼴 목록. 템플릿 목록은 TemplatesPanel.
 */
import { useEffect, useRef, useState } from 'react';
import { useEditor } from '@/model/store';
import type { Clip, GfxLayer, ImageLayer, Sequence, ShapeLayer, TextLayer } from '@/model/types';
import { BUILTIN_TEMPLATES, GFX_NUM, gfxPath, templateVars } from '@/model/graphics';
import { SYSTEM_FONTS, WEB_FONTS, webFont } from '@/engine/fontList';
import { OPACITY_PATH, tfPath } from '@/model/effects';
import { useTimeline } from '@/ui/timelineStore';
import { useFx } from '@/ui/fxActions';
import {
  IMAGE_ACCEPT, addImageFromFile, addImageLayer, addLayer, alignLayers, deleteTemplate, distributeLayers, exportTemplateFile, installTemplate,
  loadTemplates, moveLayer, placeTemplate, removeLayer, saveAsTemplate, updateLayer, useGfx,
} from '@/ui/gfxActions';
import { KeyGraph, PropRow, type Row } from './EffectControls';

const NUM_LABEL: Record<string, { label: string; unit?: string; min?: number; max?: number }> = {
  x: { label: '위치 X', unit: 'px' }, y: { label: '위치 Y', unit: 'px' }, rotation: { label: '회전', unit: '°' },
  scale: { label: '크기', unit: '%', min: 0 }, opacity: { label: '불투명도', unit: '%', min: 0, max: 100 }, size: { label: '글자 크기', unit: 'px', min: 1 },
  w: { label: '너비', unit: 'px', min: 0 }, h: { label: '높이', unit: 'px', min: 0 }, radius: { label: '모서리 둥글기', unit: 'px', min: 0 }, strokeWidth: { label: '선 두께', unit: 'px', min: 0 },
};

const rowFor = (l: GfxLayer, key: string): Row => {
  const d = NUM_LABEL[key];
  return { path: gfxPath(l.id, key), id: `gfx-${key}`, label: d.label, group: l.name, def: { key, label: d.label, min: d.min ?? -1e5, max: d.max ?? 1e5, step: 1, def: 0, unit: d.unit } };
};

const CLIP_ROWS: Row[] = [
  { path: tfPath('x'), id: 'clip-x', label: '위치 X', def: { key: 'x', label: '', min: -1e5, max: 1e5, step: 1, def: 0, unit: 'px' } },
  { path: tfPath('y'), id: 'clip-y', label: '위치 Y', def: { key: 'y', label: '', min: -1e5, max: 1e5, step: 1, def: 0, unit: 'px' } },
  { path: tfPath('scale'), id: 'clip-scale', label: '크기', def: { key: 'scale', label: '', min: 0, max: 1e4, step: 1, def: 100, unit: '%' } },
  { path: tfPath('rotation'), id: 'clip-rotation', label: '회전', def: { key: 'rotation', label: '', min: -1e5, max: 1e5, step: 1, def: 0, unit: '°' } },
  { path: OPACITY_PATH, id: 'clip-opacity', label: '불투명도', def: { key: 'opacity', label: '', min: 0, max: 100, step: 1, def: 100, unit: '%' } },
];

/** 글·색처럼 키프레임 없는 값: 바뀔 때 바로(색) 또는 Enter·포커스 잃을 때(글) 적용 */
function TextField({ id, value, onCommit, multiline }: { id: string; value: string; onCommit: (v: string) => void; multiline?: boolean }) {
  const [t, setT] = useState<string | null>(null);
  const commit = () => { if (t !== null && t !== value) onCommit(t); setT(null); };
  return multiline
    ? <textarea data-testid={id} rows={2} value={t ?? value} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit(); } }} />
    : <input data-testid={id} value={t ?? value} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />;
}

export function PropertiesPanel() {
  const project = useEditor((s) => s.project);
  const seqId = useTimeline((s) => s.activeSeqId);
  const sel = useTimeline((s) => s.selectedClipIds);
  const playhead = useTimeline((s) => (seqId ? s.playheads[seqId] ?? 0 : 0));
  const seq = project?.sequences.find((s) => s.id === seqId);
  const clip = seq?.clips.find((c) => c.id === sel[0]);
  const path = useFx((s) => (s.owner === 'props' ? s.path : null));
  if (!seq || !clip || seq.tracks.find((t) => t.id === clip.trackId)?.kind !== 'video') {
    return <div className="panel props-panel" data-panel="properties"><p className="empty">타임라인에서 비디오 클립을 고르세요. 새 그래픽은 클립 메뉴에서 만듭니다.</p></div>;
  }
  const off = playhead - clip.start;
  const offC = Math.max(0, Math.min(clip.duration - 1, off));
  const graphRow = (rows: Row[]) => { const r = rows.find((x) => x.path === path); return r ? <KeyGraph key={`${clip.id}:${r.path}`} seq={seq} clip={clip} row={r} off={off} /> : null; };
  if (clip.source.type !== 'graphic') {
    return (
      <div className="panel props-panel" data-panel="properties">
        <h3>{clip.name}</h3>
        <section className="ec-section"><div className="section-head"><b>자주 쓰는 속성</b></div>
          {CLIP_ROWS.map((r) => <PropRow key={r.path} seq={seq} clip={clip} row={r} off={offC} owner="props" />)}
        </section>
        {graphRow(CLIP_ROWS)}
      </div>
    );
  }
  return <GraphicProps seq={seq} clip={clip} off={offC} graph={graphRow} />;
}

function GraphicProps({ seq, clip, off, graph }: { seq: Sequence; clip: Clip; off: number; graph: (rows: Row[]) => React.ReactNode }) {
  const layers = clip.source.type === 'graphic' ? clip.source.layers : [];
  const tpl = clip.source.type === 'graphic' ? clip.source.template : undefined;
  const ids = useGfx((s) => s.layerIds);
  const picked = layers.filter((l) => ids.includes(l.id));
  const layer = picked[0] ?? layers[layers.length - 1];
  useEffect(() => { if (!picked.length && layers.length) useGfx.getState().set({ layerIds: [layers[layers.length - 1].id] }); }, [clip.id, picked.length, layers]);
  const [tplName, setTplName] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const rows = layer ? GFX_NUM[layer.kind].map((k) => rowFor(layer, k)) : [];
  const up = (patch: Partial<TextLayer> | Partial<ShapeLayer> | Partial<ImageLayer>, label?: string) => layer && updateLayer(clip.id, layer.id, patch as Partial<GfxLayer>, label);
  const vars = templateVars(layers);
  const assets = useEditor((s) => s.project?.assets);
  const images = (assets ?? []).filter((a) => a.kind === 'image');
  const imgFile = useRef<HTMLInputElement>(null);
  const [imgErr, setImgErr] = useState<string | null>(null);
  const [imgBusy, setImgBusy] = useState(false);
  return (
    <div className="panel props-panel" data-panel="properties">
      <h3>{clip.name} {tpl && <small className="muted" data-testid="gfx-template-of">템플릿: {tpl.name}</small>}</h3>
      {vars.length > 0 && (
        <section className="ec-section" data-testid="tpl-vars"><div className="section-head"><b>템플릿 변수</b></div>
          {vars.map((v) => (
            <label key={v.layerId} className="field inline" data-testid="tpl-var" data-name={v.name}><span>{v.name}</span>
              {v.kind === 'text'
                ? <TextField id={`tpl-var-${v.name}`} value={v.value} onCommit={(t) => updateLayer(clip.id, v.layerId, { text: t, name: t.split('\n')[0].slice(0, 20) || '텍스트' } as Partial<GfxLayer>, '템플릿 변수')} />
                : <input data-testid={`tpl-var-${v.name}`} type="color" value={v.value} onChange={(e) => updateLayer(clip.id, v.layerId, { fill: e.target.value } as Partial<GfxLayer>, '템플릿 변수')} />}
            </label>
          ))}
        </section>
      )}
      <section className="ec-section">
        <div className="section-head"><b>레이어</b>
          <span className="row gap">
            <button data-testid="gfx-add-text" onClick={() => addLayer(clip.id, 'text')}>T 텍스트</button>
            <button data-testid="gfx-add-rect" onClick={() => addLayer(clip.id, 'rect')}>▭</button>
            <button data-testid="gfx-add-ellipse" onClick={() => addLayer(clip.id, 'ellipse')}>◯</button>
            <button data-testid="gfx-add-pen" onClick={() => addLayer(clip.id, 'pen')}>✎</button>
            <button data-testid="gfx-add-image" title="PNG·JPG·SVG·PSD 파일에서 그림 넣기" disabled={imgBusy} onClick={() => imgFile.current?.click()}>🖼 그림…</button>
          </span>
        </div>
        <input ref={imgFile} data-testid="gfx-image-input" type="file" accept={IMAGE_ACCEPT} hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setImgBusy(true);
            setImgErr(await addImageFromFile(clip.id, f));
            setImgBusy(false);
          }} />
        {images.length > 0 && (
          <label className="field inline"><span>프로젝트 그림</span>
            <select data-testid="gfx-image-asset" value="" onChange={(e) => { const a = images.find((x) => x.id === e.target.value); if (a) addImageLayer(clip.id, a); }}>
              <option value="">넣을 그림 고르기…</option>
              {images.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        )}
        {imgBusy && <p className="muted" data-testid="gfx-image-busy">그림을 가져오는 중…</p>}
        {imgErr && <p className="warn" data-testid="gfx-image-error">{imgErr}</p>}
        <ul className="gfx-layers">
          {[...layers].reverse().map((l) => (
            <li key={l.id} data-testid="gfx-layer" data-kind={l.kind} data-name={l.name} className={ids.includes(l.id) ? 'sel' : ''}
              onClick={(e) => useGfx.getState().set({ layerIds: e.shiftKey ? (ids.includes(l.id) ? ids.filter((x) => x !== l.id) : [...ids, l.id]) : [l.id] })}>
              <span className="grow">{l.kind === 'text' ? 'T' : l.kind === 'image' ? '🖼' : l.shape === 'rect' ? '▭' : l.shape === 'ellipse' ? '◯' : '✎'} {l.kind === 'text' ? l.text.split('\n')[0] : l.name}</span>
              <button className="icon" aria-label="위로" onClick={(e) => { e.stopPropagation(); moveLayer(clip.id, l.id, 1); }}>↑</button>
              <button className="icon" aria-label="아래로" onClick={(e) => { e.stopPropagation(); moveLayer(clip.id, l.id, -1); }}>↓</button>
              <button className="icon" aria-label="레이어 지우기" data-testid="gfx-layer-remove" disabled={layers.length < 2} onClick={(e) => { e.stopPropagation(); removeLayer(clip.id, l.id); }}>✕</button>
            </li>
          ))}
        </ul>
        <div className="kf-tools" title={picked.length > 1 ? '고른 레이어끼리' : '화면에'}>
          {([['left', '⇤ 왼쪽'], ['hcenter', '↔ 가운데'], ['right', '⇥ 오른쪽'], ['top', '⤒ 위'], ['vcenter', '↕ 가운데'], ['bottom', '⤓ 아래']] as const).map(([h, t]) => (
            <button key={h} data-testid={`align-${h}`} disabled={!picked.length} onClick={() => alignLayers(clip.id, h)}>{t}</button>
          ))}
          <button data-testid="dist-x" disabled={picked.length < 3} onClick={() => distributeLayers(clip.id, 'x')}>가로 분배</button>
          <button data-testid="dist-y" disabled={picked.length < 3} onClick={() => distributeLayers(clip.id, 'y')}>세로 분배</button>
        </div>
      </section>
      {layer && (
        <section className="ec-section" data-testid="gfx-props" data-kind={layer.kind}>
          <div className="section-head"><b>{layer.name}</b>
            <label className="field inline"><span>변수 이름</span><TextField id="gfx-variable" value={layer.variable ?? ''} onCommit={(v) => up({ variable: v.trim() || undefined }, '템플릿 변수 지정')} /></label>
          </div>
          {layer.kind === 'text' ? <TextProps l={layer} up={up} /> : layer.kind === 'image' ? <ImageProps l={layer} seq={seq} up={up} /> : <ShapeProps l={layer} up={up} />}
          {rows.map((r) => <PropRow key={r.path} seq={seq} clip={clip} row={r} off={off} owner="props" />)}
        </section>
      )}
      {graph(rows)}
      <section className="ec-section">
        <div className="section-head"><b>템플릿으로 저장</b></div>
        <div className="row gap">
          <input data-testid="tpl-name" placeholder="템플릿 이름" value={tplName} onChange={(e) => setTplName(e.target.value)} />
          <button data-testid="tpl-save" className="primary" onClick={async () => { const t = await saveAsTemplate(tplName); setMsg(t ? `저장했습니다: ${t.name}` : null); setTplName(''); }}>저장</button>
        </div>
        {msg && <p className="muted" data-testid="tpl-saved">{msg}</p>}
      </section>
    </div>
  );
}

function TextProps({ l, up }: { l: TextLayer; up: (p: Partial<TextLayer>, label?: string) => void }) {
  return (
    <div className="gfx-grid">
      <label className="field"><span>글</span><TextField id="gfx-text" value={l.text} multiline onCommit={(text) => up({ text, name: text.split('\n')[0].slice(0, 20) || '텍스트' }, '글 바꾸기')} /></label>
      <FontPicker value={l.font} onPick={(font) => up({ font }, '글꼴')} />
      <label className="field inline"><span>색</span><input data-testid="gfx-color" type="color" value={l.color} onChange={(e) => up({ color: e.target.value }, '글자 색')} /></label>
      <label className="check"><input data-testid="gfx-bold" type="checkbox" checked={l.bold} onChange={(e) => up({ bold: e.target.checked }, '굵게')} /> 굵게</label>
      <label className="check"><input data-testid="gfx-italic" type="checkbox" checked={l.italic} onChange={(e) => up({ italic: e.target.checked }, '기울임')} /> 기울임</label>
      <label className="field inline"><span>정렬</span>
        <select data-testid="gfx-align" value={l.align} onChange={(e) => up({ align: e.target.value as TextLayer['align'] }, '문단 정렬')}>
          <option value="left">왼쪽</option><option value="center">가운데</option><option value="right">오른쪽</option>
        </select>
      </label>
      <label className="check"><input data-testid="gfx-stroke-on" type="checkbox" checked={!!l.stroke} onChange={(e) => up({ stroke: e.target.checked ? { color: '#000000', width: 4 } : undefined }, '외곽선')} /> 외곽선</label>
      {l.stroke && <>
        <input data-testid="gfx-stroke-color" type="color" value={l.stroke.color} onChange={(e) => up({ stroke: { ...l.stroke!, color: e.target.value } }, '외곽선 색')} />
        <NumIn id="gfx-stroke-width" value={l.stroke.width} onCommit={(width) => up({ stroke: { ...l.stroke!, width: Math.max(0, width) } }, '외곽선 두께')} />
      </>}
      <label className="check"><input data-testid="gfx-shadow-on" type="checkbox" checked={!!l.shadow} onChange={(e) => up({ shadow: e.target.checked ? { color: '#000000', blur: 8, dx: 4, dy: 4 } : undefined }, '그림자')} /> 그림자</label>
      {l.shadow && <>
        <input data-testid="gfx-shadow-color" type="color" value={l.shadow.color} onChange={(e) => up({ shadow: { ...l.shadow!, color: e.target.value } }, '그림자 색')} />
        <NumIn id="gfx-shadow-blur" value={l.shadow.blur} onCommit={(blur) => up({ shadow: { ...l.shadow!, blur: Math.max(0, blur) } }, '그림자 흐림')} />
        <NumIn id="gfx-shadow-dx" value={l.shadow.dx} onCommit={(dx) => up({ shadow: { ...l.shadow!, dx } }, '그림자 거리')} />
        <NumIn id="gfx-shadow-dy" value={l.shadow.dy} onCommit={(dy) => up({ shadow: { ...l.shadow!, dy } }, '그림자 거리')} />
      </>}
      <label className="check"><input data-testid="gfx-bg-on" type="checkbox" checked={!!l.background} onChange={(e) => up({ background: e.target.checked ? { color: '#000000', opacity: 70, pad: 16 } : undefined }, '배경')} /> 배경</label>
      {l.background && <>
        <input data-testid="gfx-bg-color" type="color" value={l.background.color} onChange={(e) => up({ background: { ...l.background!, color: e.target.value } }, '배경 색')} />
        <NumIn id="gfx-bg-opacity" value={l.background.opacity} onCommit={(opacity) => up({ background: { ...l.background!, opacity: Math.max(0, Math.min(100, opacity)) } }, '배경 불투명도')} />
        <NumIn id="gfx-bg-pad" value={l.background.pad} onCommit={(pad) => up({ background: { ...l.background!, pad: Math.max(0, pad) } }, '배경 여백')} />
      </>}
    </div>
  );
}

/**
 * D7 글꼴 고르기: 시스템 글꼴 + 웹 글꼴(한글·영문). 찾기 칸은 이름·설명으로 거르고, 지금 글꼴은 늘 남긴다.
 * 웹 글꼴은 고를 때 쓰인 글자의 조각만 받는다(`engine/fonts.ts`)
 */
function FontPicker({ value, onPick }: { value: string; onPick: (f: string) => void }) {
  const [q, setQ] = useState('');
  const m = (s: string) => !q || s.toLowerCase().includes(q.trim().toLowerCase());
  const sys = SYSTEM_FONTS.filter((f) => f === value || m(f));
  const web = (g: '한글' | '영문') => WEB_FONTS.filter((f) => f.group === g && (f.family === value || m(f.family) || m(f.note)));
  const groups = [
    { id: 'system', label: '시스템 글꼴', items: sys.map((f) => ({ v: f, t: f })) },
    { id: 'ko', label: '웹 글꼴 · 한글', items: web('한글').map((f) => ({ v: f.family, t: `${f.family} · ${f.note}` })) },
    { id: 'en', label: '웹 글꼴 · 영문', items: web('영문').map((f) => ({ v: f.family, t: `${f.family} · ${f.note}` })) },
  ];
  const known = SYSTEM_FONTS.includes(value) || !!webFont(value);
  return (
    <div className="field font-picker">
      <span>글꼴</span>
      <input data-testid="gfx-font-search" placeholder="글꼴 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
      <select data-testid="gfx-font" value={value} onChange={(e) => onPick(e.target.value)}>
        {!known && <option value={value}>{value} (없는 글꼴)</option>}
        {groups.map((g) => g.items.length > 0 && (
          <optgroup key={g.id} label={g.label} data-group={g.id}>{g.items.map((x) => <option key={x.v} value={x.v}>{x.t}</option>)}</optgroup>
        ))}
      </select>
    </div>
  );
}

/** D6 그림 레이어: 원본 크기 표시, 원래 크기·화면에 맞춤·화면 채우기 */
function ImageProps({ l, seq, up }: { l: ImageLayer; seq: Sequence; up: (p: Partial<ImageLayer>, label?: string) => void }) {
  const src = useEditor((s) => s.project?.assets.find((a) => a.id === l.assetId));
  const fit = Math.min(seq.width / l.w, seq.height / l.h) * 100;
  const fill = Math.max(seq.width / l.w, seq.height / l.h) * 100;
  return (
    <div className="gfx-grid">
      <p className="muted" data-testid="gfx-image-src">{src ? src.name : '그림 자산이 없습니다(지웠거나 다른 프로젝트의 그림)'}</p>
      <span className="muted">원본 <b data-testid="gfx-image-size">{l.w} × {l.h}</b></span>
      <button data-testid="gfx-image-actual" onClick={() => up({ scale: 100, x: l.x, y: l.y }, '그림 원래 크기')}>원래 크기</button>
      <button data-testid="gfx-image-fit" onClick={() => up({ scale: Math.round(fit * 100) / 100, x: 0, y: 0 }, '그림 화면에 맞춤')}>화면에 맞춤</button>
      <button data-testid="gfx-image-fill" onClick={() => up({ scale: Math.round(fill * 100) / 100, x: 0, y: 0 }, '그림 화면 채우기')}>화면 채우기</button>
    </div>
  );
}

function ShapeProps({ l, up }: { l: ShapeLayer; up: (p: Partial<ShapeLayer>, label?: string) => void }) {
  return (
    <div className="gfx-grid">
      <label className="check"><input data-testid="gfx-fill-on" type="checkbox" checked={l.fillOn} onChange={(e) => up({ fillOn: e.target.checked }, '채우기')} /> 채우기</label>
      <input data-testid="gfx-fill" type="color" value={l.fill} onChange={(e) => up({ fill: e.target.value }, '채우기 색')} />
      <label className="field inline"><span>선 색</span><input data-testid="gfx-stroke" type="color" value={l.stroke} onChange={(e) => up({ stroke: e.target.value }, '선 색')} /></label>
      {l.shape === 'pen' && <p className="muted">점 {l.points?.length ?? 0}개(가운데 기준)</p>}
    </div>
  );
}

function NumIn({ id, value, onCommit }: { id: string; value: number; onCommit: (v: number) => void }) {
  const [t, setT] = useState<string | null>(null);
  const commit = () => { if (t !== null && Number.isFinite(Number(t))) onCommit(Number(t)); setT(null); };
  return <input data-testid={id} className="num" value={t ?? String(value)} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />;
}

/** D5 템플릿 목록: 찾기·놓기(재생 헤드·대상 트랙)·파일로 내보내기·파일에서 설치·지우기 */
export function TemplatesPanel() {
  const list = useGfx((s) => s.templates);
  const [q, setQ] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { void loadTemplates(); }, []);
  const shown = list.filter((t) => !q || t.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="panel fx-browser" data-panel="templates">
      <div className="row gap">
        <input data-testid="tpl-search" className="grow" placeholder="템플릿 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
        <button data-testid="tpl-install-open" onClick={() => fileRef.current?.click()}>파일에서 설치…</button>
        <input ref={fileRef} data-testid="tpl-install" type="file" accept=".json,application/json" hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try { setErr(await installTemplate(JSON.parse(await f.text()))); } catch { setErr('파일을 읽을 수 없습니다.'); }
          }} />
      </div>
      {err && <p className="warn" data-testid="tpl-error">{err}</p>}
      <div className="muted">기본 템플릿</div>
      {BUILTIN_TEMPLATES.filter((t) => !q || t.name.toLowerCase().includes(q.toLowerCase())).map((t) => (
        <div key={t.id} className="fx-item" data-testid="tpl-builtin" data-name={t.name}>
          <span className="nm">{t.name} <small className="muted">레이어 {t.layers.length} · {Math.round(t.duration / 30 * 10) / 10}초</small></span>
          <button data-testid="tpl-builtin-apply" onClick={() => placeTemplate(t)}>놓기</button>
          <button data-testid="tpl-builtin-export" onClick={() => exportTemplateFile(t)}>파일로</button>
        </div>
      ))}
      <div className="muted">저장한 템플릿</div>
      {!shown.length && <p className="empty">템플릿이 없습니다. 그래픽 클립을 고르고 속성 패널에서 저장하세요.</p>}
      {shown.map((t) => (
        <div key={t.id} className="fx-item" data-testid="tpl-item" data-name={t.name}>
          <span className="nm">{t.name} <small className="muted">레이어 {t.layers.length} · {Math.round(t.duration / 30 * 10) / 10}초</small></span>
          <button data-testid="tpl-apply" onClick={() => placeTemplate(t)}>놓기</button>
          <button data-testid="tpl-export" onClick={() => exportTemplateFile(t)}>파일로</button>
          <button className="icon" aria-label="템플릿 지우기" data-testid="tpl-delete" onClick={() => void deleteTemplate(t.id)}>✕</button>
        </div>
      ))}
    </div>
  );
}
