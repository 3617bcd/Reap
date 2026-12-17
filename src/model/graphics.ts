/**
 * D1·D2·D3·D5·D6 그래픽 레이어와 E6 마스크의 모델 연산(순수 함수).
 * 키프레임 경로: 그래픽 레이어 `gfx.<레이어 id>.<값>`, 마스크 `mask.<마스크 id>.<값>`.
 */
import type { Asset, Clip, GfxLayer, ImageLayer, Keyframe, Mask, Project, Sequence, ShapeLayer, TextLayer, Transform } from './types';
import { uid } from './uid';
import { valueAt } from './keyframes';
import { defaultTransform, isLocked, replaceClips, trackOf } from './timeline';

// ---------- 기본값 ----------

export function newTextLayer(patch: Partial<TextLayer> = {}): TextLayer {
  return {
    id: uid(), kind: 'text', name: '텍스트', text: '제목', font: 'system-ui', size: 96, color: '#ffffff', bold: true, italic: false, align: 'center',
    x: 0, y: 0, rotation: 0, scale: 100, opacity: 100, ...patch,
  };
}

export function newShapeLayer(shape: ShapeLayer['shape'] = 'rect', patch: Partial<ShapeLayer> = {}): ShapeLayer {
  return {
    id: uid(), kind: 'shape', name: shape === 'rect' ? '사각형' : shape === 'ellipse' ? '타원' : '펜 도형', shape, w: 400, h: 200, radius: 0,
    points: shape === 'pen' ? [{ x: -150, y: 100 }, { x: 0, y: -120 }, { x: 150, y: 100 }] : undefined,
    fill: '#3d6fd6', fillOn: true, stroke: '#ffffff', strokeWidth: 0, x: 0, y: 0, rotation: 0, scale: 100, opacity: 100, ...patch,
  };
}

/** D6 그림 레이어: 원본 크기(100%)로 가운데에. 화면보다 크면 화면에 맞는 배율로 줄인다 */
export function newImageLayer(a: Pick<Asset, 'id' | 'name' | 'info'>, screen: { width: number; height: number }, patch: Partial<ImageLayer> = {}): ImageLayer {
  const w = Math.max(1, a.info.width ?? screen.width);
  const h = Math.max(1, a.info.height ?? screen.height);
  const fit = Math.min(screen.width / w, screen.height / h);
  return {
    id: uid(), kind: 'image', name: a.name.replace(/\.[^.]+$/, '') || '그림', assetId: a.id, w, h,
    x: 0, y: 0, rotation: 0, scale: fit < 1 ? Math.floor(fit * 100) : 100, opacity: 100, ...patch,
  };
}

export function newMask(shape: Mask['shape'], patch: Partial<Mask> = {}): Mask {
  return {
    id: uid(), name: shape === 'rect' ? '사각 마스크' : shape === 'ellipse' ? '타원 마스크' : '펜 마스크', shape,
    cx: 0.5, cy: 0.5, w: 0.5, h: 0.5, points: shape === 'pen' ? [] : undefined, feather: 10, expansion: 0, opacity: 100, invert: false, mode: 'add', ...patch,
  };
}

/** 키프레임으로 움직일 수 있는 숫자 값 */
export const GFX_NUM: Record<GfxLayer['kind'], string[]> = {
  text: ['x', 'y', 'rotation', 'scale', 'opacity', 'size'],
  shape: ['x', 'y', 'rotation', 'scale', 'opacity', 'w', 'h', 'radius', 'strokeWidth'],
  image: ['x', 'y', 'rotation', 'scale', 'opacity'],
};
export const MASK_NUM = ['cx', 'cy', 'w', 'h', 'feather', 'expansion', 'opacity'] as const;

export const gfxPath = (layerId: string, key: string) => `gfx.${layerId}.${key}`;
export const maskPath = (maskId: string, key: string) => `mask.${maskId}.${key}`;

/** 시각 off의 그래픽 레이어들(키프레임 반영) */
export function gfxAt(layers: GfxLayer[], keys: Record<string, Keyframe[]> | undefined, off: number): GfxLayer[] {
  if (!keys) return layers;
  return layers.map((l) => {
    const o = { ...l } as Record<string, unknown>;
    for (const k of GFX_NUM[l.kind]) o[k] = valueAt(keys[gfxPath(l.id, k)], off, (l as unknown as Record<string, number>)[k]);
    return o as unknown as GfxLayer;
  });
}

/** E7 모양 키 보간(앞뒤 키 사이 직선, 범위 밖은 끝 키) */
export function shapeAt(keys: { t: number; points: { x: number; y: number }[] }[], off: number): { x: number; y: number }[] {
  if (off <= keys[0].t) return keys[0].points;
  const last = keys[keys.length - 1];
  if (off >= last.t) return last.points;
  let i = 0;
  while (i + 1 < keys.length && keys[i + 1].t <= off) i++;
  const a = keys[i], b = keys[i + 1];
  const t = (off - a.t) / (b.t - a.t || 1);
  if (a.points.length !== b.points.length) return t < 0.5 ? a.points : b.points;
  return a.points.map((p, k) => ({ x: p.x + (b.points[k].x - p.x) * t, y: p.y + (b.points[k].y - p.y) * t }));
}

export function masksAt(masks: Mask[] | undefined, keys: Record<string, Keyframe[]> | undefined, off: number): Mask[] {
  if (!masks?.length) return [];
  return masks.map((m) => {
    const o = { ...m } as Record<string, unknown>;
    for (const k of MASK_NUM) o[k] = valueAt(keys?.[maskPath(m.id, k)], off, m[k]);
    if (m.shapeKeys?.length) o.points = shapeAt(m.shapeKeys, off);
    return o as unknown as Mask;
  });
}

// ---------- 클립 편집 ----------
function editVideo(s: Sequence, ids: string[], fn: (c: Clip) => Clip | null): Sequence | null {
  const cs = s.clips.filter((c) => ids.includes(c.id) && trackOf(s, c)?.kind === 'video' && !isLocked(s, c));
  const changed = cs.map(fn).filter((c): c is Clip => !!c);
  return changed.length ? replaceClips(s, changed) : null;
}

const dropKeys = (c: Clip, prefix: string) => {
  if (!c.keys) return undefined;
  const k = Object.fromEntries(Object.entries(c.keys).filter(([p]) => !p.startsWith(prefix)));
  return Object.keys(k).length ? k : undefined;
};

/** 그래픽 클립 만들기(텍스트 하나 또는 도형 하나로 시작) */
export function graphicClip(trackId: string, at: number, duration: number, layers: GfxLayer[], name = '그래픽'): Clip {
  return { id: uid(), trackId, name, source: { type: 'graphic', layers }, start: at, duration, srcIn: 0, speed: 1, reverse: false };
}

const gfxOf = (c: Clip) => (c.source.type === 'graphic' ? c.source : null);

export function addLayer(s: Sequence, clipId: string, layer: GfxLayer): Sequence | null {
  return editVideo(s, [clipId], (c) => { const g = gfxOf(c); return g ? { ...c, source: { ...g, layers: [...g.layers, layer] } } : null; });
}

export function updateLayer(s: Sequence, clipId: string, layerId: string, patch: Partial<TextLayer> | Partial<ShapeLayer> | Partial<ImageLayer>): Sequence | null {
  return editVideo(s, [clipId], (c) => {
    const g = gfxOf(c);
    if (!g?.layers.some((l) => l.id === layerId)) return null;
    return { ...c, source: { ...g, layers: g.layers.map((l) => (l.id === layerId ? ({ ...l, ...patch } as GfxLayer) : l)) } };
  });
}

export function removeLayer(s: Sequence, clipId: string, layerId: string): Sequence | null {
  return editVideo(s, [clipId], (c) => {
    const g = gfxOf(c);
    if (!g || g.layers.length < 2) return null;
    return { ...c, source: { ...g, layers: g.layers.filter((l) => l.id !== layerId) }, keys: dropKeys(c, `gfx.${layerId}.`) };
  });
}

/** 레이어 순서(앞 = 아래). dir = +1 위로 */
export function moveLayer(s: Sequence, clipId: string, layerId: string, dir: -1 | 1): Sequence | null {
  return editVideo(s, [clipId], (c) => {
    const g = gfxOf(c);
    if (!g) return null;
    const ls = [...g.layers];
    const i = ls.findIndex((l) => l.id === layerId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ls.length) return null;
    [ls[i], ls[j]] = [ls[j], ls[i]];
    return { ...c, source: { ...g, layers: ls } };
  });
}

/** 레이어의 대략적인 크기(정렬용). 텍스트는 글자 수 × 크기로 어림한다(그리는 쪽이 실제 폭을 재서 넘겨 줄 수 있다) */
export function layerBox(l: GfxLayer, measure?: (l: TextLayer) => { w: number; h: number }): { w: number; h: number } {
  const k = l.scale / 100;
  if (l.kind === 'image') return { w: l.w * k, h: l.h * k };
  if (l.kind === 'shape') {
    if (l.shape === 'pen' && l.points?.length) {
      const xs = l.points.map((p) => p.x);
      const ys = l.points.map((p) => p.y);
      return { w: (Math.max(...xs) - Math.min(...xs)) * k, h: (Math.max(...ys) - Math.min(...ys)) * k };
    }
    return { w: l.w * k, h: l.h * k };
  }
  const m = measure ? measure(l) : { w: l.text.length * l.size * 0.6, h: l.size * 1.2 };
  return { w: m.w * k, h: m.h * k };
}

export type AlignHow = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

/**
 * D3 정렬: 레이어 하나면 화면(W×H)에, 여럿이면 고른 레이어들의 테두리에 맞춘다.
 * 분배(distribute): 3개 이상을 가로·세로로 가운데 간격이 같게.
 */
export function alignLayers(s: Sequence, clipId: string, ids: string[], how: AlignHow, measure?: (l: TextLayer) => { w: number; h: number }): Sequence | null {
  const c = s.clips.find((x) => x.id === clipId);
  const g = c && gfxOf(c);
  if (!g) return null;
  const sel = g.layers.filter((l) => ids.includes(l.id));
  if (!sel.length) return null;
  const box = (l: GfxLayer) => { const b = layerBox(l, measure); return { l: l.x - b.w / 2, r: l.x + b.w / 2, t: l.y - b.h / 2, b: l.y + b.h / 2, w: b.w, h: b.h }; };
  const frame = sel.length === 1
    ? { l: -s.width / 2, r: s.width / 2, t: -s.height / 2, b: s.height / 2 }
    : sel.map(box).reduce((a, x) => ({ l: Math.min(a.l, x.l), r: Math.max(a.r, x.r), t: Math.min(a.t, x.t), b: Math.max(a.b, x.b) }), { l: Infinity, r: -Infinity, t: Infinity, b: -Infinity });
  const put = (l: GfxLayer): Partial<GfxLayer> => {
    const b = box(l);
    switch (how) {
      case 'left': return { x: frame.l + b.w / 2 };
      case 'right': return { x: frame.r - b.w / 2 };
      case 'hcenter': return { x: (frame.l + frame.r) / 2 };
      case 'top': return { y: frame.t + b.h / 2 };
      case 'bottom': return { y: frame.b - b.h / 2 };
      case 'vcenter': return { y: (frame.t + frame.b) / 2 };
    }
  };
  return editVideo(s, [clipId], (cc) => ({ ...cc, source: { ...g, layers: g.layers.map((l) => (ids.includes(l.id) ? ({ ...l, ...put(l) } as GfxLayer) : l)) }, keys: dropAlignedKeys(cc, ids, how) }));
}

/** 정렬한 축의 위치 키프레임은 지운다(정렬 결과가 바로 보이게) */
function dropAlignedKeys(c: Clip, ids: string[], how: AlignHow) {
  const axis = how === 'left' || how === 'right' || how === 'hcenter' ? 'x' : 'y';
  if (!c.keys) return undefined;
  const k = Object.fromEntries(Object.entries(c.keys).filter(([p]) => !ids.some((id) => p === gfxPath(id, axis))));
  return Object.keys(k).length ? k : undefined;
}

export function distributeLayers(s: Sequence, clipId: string, ids: string[], axis: 'x' | 'y'): Sequence | null {
  const c = s.clips.find((x) => x.id === clipId);
  const g = c && gfxOf(c);
  if (!g) return null;
  const sel = g.layers.filter((l) => ids.includes(l.id)).sort((a, b) => a[axis] - b[axis]);
  if (sel.length < 3) return null;
  const a = sel[0][axis];
  const step = (sel[sel.length - 1][axis] - a) / (sel.length - 1);
  const pos = new Map(sel.map((l, i) => [l.id, a + step * i]));
  return editVideo(s, [clipId], (cc) => ({ ...cc, source: { ...g, layers: g.layers.map((l) => (pos.has(l.id) ? ({ ...l, [axis]: pos.get(l.id)! } as GfxLayer) : l)) } }));
}

// ---------- E6 마스크 ----------
export function addMask(s: Sequence, clipId: string, m: Mask): Sequence | null {
  return editVideo(s, [clipId], (c) => ({ ...c, masks: [...(c.masks ?? []), m] }));
}

export function updateMask(s: Sequence, clipId: string, maskId: string, patch: Partial<Mask>): Sequence | null {
  return editVideo(s, [clipId], (c) => (c.masks?.some((m) => m.id === maskId) ? { ...c, masks: c.masks.map((m) => (m.id === maskId ? { ...m, ...patch } : m)) } : null));
}

export function removeMask(s: Sequence, clipId: string, maskId: string): Sequence | null {
  return editVideo(s, [clipId], (c) => {
    const masks = c.masks?.filter((m) => m.id !== maskId);
    return { ...c, masks: masks?.length ? masks : undefined, keys: dropKeys(c, `mask.${maskId}.`) };
  });
}

// ---------- D5 템플릿 ----------
/** 템플릿: 그래픽 레이어·키프레임·길이를 담은 독자 JSON 형식(.rea-template.json) */
export interface GfxTemplate {
  format: 'rea-template';
  version: 1;
  id: string;
  name: string;
  createdAt: number;
  duration: number;
  layers: GfxLayer[];
  keys?: Record<string, Keyframe[]>;
  /** D6 그림 레이어가 쓰는 그림(자산 id → PNG data URL). 다른 프로젝트에서도 놓을 수 있게 템플릿에 담는다 */
  images?: Record<string, TemplateImage>;
  /** 만들 때의 화면 크기·fps(놓을 시퀀스가 다르면 위치·크기·시간을 비례로 맞춘다). 없으면 그대로 */
  base?: { width: number; height: number; fps: number };
  /** 기본 제공 템플릿(지울 수 없음) */
  builtin?: boolean;
}

export interface TemplateImage { name: string; w: number; h: number; data: string }

/** 레이어들이 쓰는 그림 자산 id(중복 없이) */
export const gfxImageIds = (layers: GfxLayer[]) => [...new Set(layers.flatMap((l) => (l.kind === 'image' ? [l.assetId] : [])))];
export const templateImageIds = (t: GfxTemplate) => gfxImageIds(t.layers);

export function makeTemplate(c: Clip, name: string, base?: GfxTemplate['base']): GfxTemplate | null {
  const g = gfxOf(c);
  if (!g) return null;
  const keys = c.keys ? Object.fromEntries(Object.entries(c.keys).filter(([p]) => p.startsWith('gfx.'))) : undefined;
  return { format: 'rea-template', version: 1, id: uid(), name, createdAt: Date.now(), duration: c.duration, layers: g.layers, keys: keys && Object.keys(keys).length ? keys : undefined, base };
}

/** 템플릿 파일 검사(설치할 때). 형식이 다르면 null */
export function parseTemplate(json: unknown): GfxTemplate | null {
  const t = json as GfxTemplate;
  if (!t || t.format !== 'rea-template' || t.version !== 1 || !Array.isArray(t.layers) || !t.layers.length) return null;
  const okLayer = (l: GfxLayer) => l && typeof l.id === 'string' && (l.kind === 'text' || l.kind === 'shape' || (l.kind === 'image' && typeof l.assetId === 'string' && l.w > 0 && l.h > 0));
  if (!t.layers.every(okLayer)) return null;
  return { ...t, id: t.id || uid(), duration: Math.max(1, Math.round(t.duration || 150)) };
}

/**
 * 템플릿으로 클립 만들기: 레이어 id를 새로 매기고 키프레임 경로도 따라 바꾼다.
 * assets = 템플릿 그림 자산 id → 이 프로젝트에 넣은 자산 id(D6)
 */
export function clipFromTemplate(t: GfxTemplate, trackId: string, at: number, assets: Record<string, string> = {}, seq?: { width: number; height: number; fps: number }): Clip {
  const map = new Map(t.layers.map((l) => [l.id, uid()]));
  // 만든 화면과 놓을 화면이 다르면 비례로 맞춘다(위치·크기 = 짧은 쪽 비율, 시간 = fps 비율)
  const ks = t.base && seq ? Math.min(seq.width / t.base.width, seq.height / t.base.height) : 1;
  const kt = t.base && seq ? seq.fps / t.base.fps : 1;
  const scaleLayer = (l: GfxLayer): GfxLayer => {
    if (ks === 1) return l;
    if (l.kind === 'text') return { ...l, x: l.x * ks, y: l.y * ks, size: l.size * ks, stroke: l.stroke ? { ...l.stroke, width: l.stroke.width * ks } : l.stroke };
    if (l.kind === 'image') return { ...l, x: l.x * ks, y: l.y * ks, scale: l.scale * ks };
    return { ...l, x: l.x * ks, y: l.y * ks, w: l.w * ks, h: l.h * ks, radius: l.radius * ks, strokeWidth: l.strokeWidth * ks, points: l.points?.map((q) => ({ x: q.x * ks, y: q.y * ks })) };
  };
  const layers = t.layers.map((l0) => { const l = scaleLayer(l0); return l.kind === 'image' ? { ...l, id: map.get(l.id)!, assetId: assets[l.assetId] ?? l.assetId } : { ...l, id: map.get(l.id)! }; });
  const keys = t.keys ? Object.fromEntries(Object.entries(t.keys).map(([p, v]) => {
    const [, id, k] = p.split('.');
    const pxKey = k === 'x' || k === 'y' || k === 'w' || k === 'h' || k === 'size';
    return [gfxPath(map.get(id) ?? id, k), v.map((x) => ({ ...x, t: Math.round(x.t * kt), v: pxKey ? x.v * ks : x.v }))];
  })) : undefined;
  return { id: uid(), trackId, name: t.name, source: { type: 'graphic', layers, template: { id: t.id, name: t.name } }, start: at, duration: Math.max(1, Math.round(t.duration * kt)), srcIn: 0, speed: 1, reverse: false, keys };
}


// ---------- D5 기본 템플릿 3종(직접 만든 디자인, 1920×1080·30fps 기준) ----------
const bk = (t: number, v: number, interp: Keyframe['interp'] = 'bezier'): Keyframe => ({ t, v, interp });
const BASE = { width: 1920, height: 1080, fps: 30 };
export const BUILTIN_TEMPLATES: GfxTemplate[] = [
  {
    format: 'rea-template', version: 1, id: 'builtin-lower-third', name: '하단 자막', createdAt: 0, duration: 150, base: BASE, builtin: true,
    layers: [
      newShapeLayer('rect', { id: 'bar', name: '띠', w: 760, h: 150, radius: 12, fill: '#111827', x: -420, y: 340, opacity: 90 }),
      newTextLayer({ id: 'name', name: '이름', text: '이름', size: 64, align: 'left', x: -420, y: 312, variable: '이름' }),
      newTextLayer({ id: 'role', name: '직함', text: '직함', size: 40, bold: false, color: '#fbbf24', align: 'left', x: -420, y: 372, variable: '직함' }),
    ],
    keys: { 'gfx.bar.x': [bk(0, -1400), bk(12, -420)], 'gfx.name.opacity': [bk(4, 0, 'linear'), bk(14, 100, 'linear')], 'gfx.role.opacity': [bk(8, 0, 'linear'), bk(18, 100, 'linear')] },
  },
  {
    format: 'rea-template', version: 1, id: 'builtin-title-card', name: '제목 카드', createdAt: 0, duration: 120, base: BASE, builtin: true,
    layers: [newTextLayer({ id: 'title', name: '제목', text: '제목을 입력하세요', size: 120, shadow: { color: '#000000', blur: 24, dx: 0, dy: 6 }, variable: '제목' })],
    keys: { 'gfx.title.scale': [bk(0, 80), bk(18, 100)], 'gfx.title.opacity': [bk(0, 0, 'linear'), bk(12, 100, 'linear'), bk(108, 100, 'linear'), bk(119, 0, 'linear')] },
  },
  {
    format: 'rea-template', version: 1, id: 'builtin-badge', name: '알림 배지', createdAt: 0, duration: 90, base: BASE, builtin: true,
    layers: [
      newShapeLayer('rect', { id: 'pill', name: '배지', w: 360, h: 96, radius: 48, fill: '#dc2626', stroke: '#ffffff', strokeWidth: 4, x: 700, y: -400, variable: '배지 색' }),
      newTextLayer({ id: 'label', name: '배지 글자', text: '새 영상', size: 48, x: 700, y: -400, variable: '배지 글자' }),
    ],
    keys: { 'gfx.pill.scale': [bk(0, 0), bk(10, 110), bk(16, 100)], 'gfx.label.scale': [bk(0, 0), bk(10, 110), bk(16, 100)] },
  },
];

/** 템플릿 변수(편집할 수 있게 내보인 값): 텍스트 = 글, 도형 = 채움 색. 그림은 변수로 내보이지 않는다 */
export function templateVars(layers: GfxLayer[]): { layerId: string; name: string; kind: 'text' | 'color'; value: string }[] {
  return layers.filter((l): l is TextLayer | ShapeLayer => !!l.variable && l.kind !== 'image').map((l) => (l.kind === 'text'
    ? { layerId: l.id, name: l.variable!, kind: 'text' as const, value: l.text }
    : { layerId: l.id, name: l.variable!, kind: 'color' as const, value: l.fill }));
}

// ---------- 화면 좌표 ↔ 클립 원본 좌표(E12 변형과 같은 식) ----------

/** 클립 원본의 논리 크기(변형 기준). 자산은 원본 크기, 그 밖(텍스트·그래픽·중첩)은 시퀀스 크기 */
export function sourceSize(p: Project, seq: Sequence, c: Clip): { w: number; h: number } {
  if (c.source.type === 'asset') {
    const a = p.assets.find((x) => x.id === (c.source as { assetId: string }).assetId);
    return { w: a?.info.width ?? seq.width, h: a?.info.height ?? seq.height };
  }
  if (c.source.type === 'sequence') {
    const n = p.sequences.find((x) => x.id === (c.source as { sequenceId: string }).sequenceId);
    return { w: n?.width ?? seq.width, h: n?.height ?? seq.height };
  }
  return { w: seq.width, h: seq.height };
}

/** 원본 비율 좌표(u, v) → 시퀀스 픽셀, 그 반대 */
export function clipMapper(src: { w: number; h: number }, seq: { width: number; height: number }, t: Transform = defaultTransform()) {
  const s = (Math.min(seq.width / src.w, seq.height / src.h) * t.scale) / 100;
  const r = (t.rotation * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const ox = seq.width / 2 + t.x;
  const oy = seq.height / 2 + t.y;
  const ax = src.w * t.anchorX;
  const ay = src.h * t.anchorY;
  return {
    toSeq: (u: number, v: number) => {
      const x = (u * src.w - ax) * s;
      const y = (v * src.h - ay) * s;
      return { x: ox + x * cos - y * sin, y: oy + x * sin + y * cos };
    },
    toSrc: (X: number, Y: number) => {
      const dx = (X - ox) / (s || 1e-9);
      const dy = (Y - oy) / (s || 1e-9);
      return { u: (ax + dx * cos + dy * sin) / src.w, v: (ay - dx * sin + dy * cos) / src.h };
    },
  };
}
