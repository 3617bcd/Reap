/**
 * 합성기: 시퀀스 한 프레임을 캔버스에 그린다(아래 트랙부터).
 * 레이어마다 E1·E5 효과(GPU, `gl.ts`) → E12 변형 → E9 불투명도·혼합 순서로 그리고,
 * E4 전환 구간은 나가는·들어오는 레이어를 따로 그려 전환 셰이더로 섞는다.
 * 효과·키프레임·전환이 없는 레이어는 M2와 같은 Canvas 2D 경로 그대로다.
 */
import type { Asset, BlendMode, Clip, Project, Sequence, Transform } from '@/model/types';
import { defaultTransform, nestedLayers, videoLayersAt, type Layer } from '@/model/timeline';
import { clipStateAt } from '@/model/animate';
import { bitmapFor, readerFor, type FrameImage } from './frames';
import { gpu } from './gl';
import { applyMasks, applyStab, renderGraphic, type GfxImages } from './draw2d';
import { stabCanvasTransform } from '@/model/vision';
import { fontsPending } from './fonts';
import { gfxImageIds } from '@/model/graphics';
import { captionFontsPending, drawCaptions } from './captions';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Img = FrameImage | ImageBitmap;

/** 자산을 읽을 파일. 편집은 `editFile`(프록시 규칙), 내보내기는 원본만 넘긴다(A7, `resolveSource`). */
export type FileFor = (a: Asset) => { file: File; kind: 'proxy' | 'original' } | null;

export interface RenderOpts {
  /** 1 = 원래 크기, 2 = 1/2, 4 = 1/4 */
  quality: number;
  /** true면 디코딩을 기다린다. false면 캐시에 있는 것만 그린다 */
  wait: boolean;
  fileFor: FileFor;
  /** C4 보이는 자막 트랙을 맨 위에 그린다(재생·내보내기. 미리 렌더 파일에는 넣지 않는다) */
  captions?: boolean;
}

export interface RenderResult { layers: number; complete: boolean }

const assetMap = new WeakMap<Project, Map<string, Asset>>();
function assetsOf(p: Project) {
  let m = assetMap.get(p);
  if (!m) { m = new Map(p.assets.map((a) => [a.id, a])); assetMap.set(p, m); }
  return m;
}

/** 레이어 하나의 원본 그림과 그 원래 크기 */
async function sourceImage(p: Project, layer: Layer, seq: Sequence, o: RenderOpts, depth: number): Promise<{ img: Img; w: number; h: number } | null> {
  const c = layer.clip;
  if (c.source.type === 'asset') {
    const a = assetsOf(p).get(c.source.assetId);
    if (!a) return null;
    const f = o.fileFor(a);
    if (!f) return null;
    if (a.kind === 'image') {
      const b = bitmapFor(a.id, f.file);
      const img = b.ready ?? (o.wait ? await b.promise : null);
      return img ? { img, w: img.width, h: img.height } : null;
    }
    const w = a.info.width ?? seq.width;
    const h = a.info.height ?? seq.height;
    const reader = readerFor(a.id, f.file, f.kind, a.info.timebase, Math.ceil(Math.max(seq.width, seq.height) / o.quality));
    const img = reader.peek(layer.srcFrame) ?? (o.wait ? await reader.get(layer.srcFrame) : (void reader.get(layer.srcFrame), null));
    return img ? { img, w, h } : null;
  }
  if (c.source.type === 'sequence' && layer.nested) {
    const n = layer.nested.sequence;
    const cv = new OffscreenCanvas(Math.max(1, Math.round(n.width / o.quality)), Math.max(1, Math.round(n.height / o.quality)));
    const r = await drawLayers(cv.getContext('2d')!, p, n, layer.nested.layers, o, depth + 1);
    return r.complete || !o.wait ? { img: cv, w: n.width, h: n.height } : null;
  }
  if (c.source.type === 'graphic') {
    const st = clipStateAt(c, layer.off);
    const layers = st.gfx ?? c.source.layers;
    // D6 그림 레이어의 그림, D7 웹 글꼴: 기다리지 않는 그리기면 준비를 걸어 두고 이번엔 건너뛴다
    let ready = true;
    const images: GfxImages = new Map();
    for (const id of gfxImageIds(layers)) {
      const a = assetsOf(p).get(id);
      const f = a && o.fileFor(a);
      if (!f) continue; // 연결 안 된 그림은 빼고 그린다(내보내기는 원본 확인에서 먼저 알린다)
      const b = bitmapFor(id, f.file);
      const img = b.ready ?? (o.wait ? await b.promise : null);
      if (img) images.set(id, img);
      else if (!o.wait) ready = false;
    }
    const fonts = fontsPending(layers);
    if (fonts) { if (o.wait) await fonts; else ready = false; }
    if (!ready) return null;
    return { img: renderGraphic(layers, seq.width, seq.height, o.quality, images), w: seq.width, h: seq.height };
  }
  if (c.source.type === 'text') {
    const cv = new OffscreenCanvas(Math.max(1, Math.round(seq.width / o.quality)), Math.max(1, Math.round(seq.height / o.quality)));
    const g = cv.getContext('2d')!;
    g.scale(1 / o.quality, 1 / o.quality);
    g.fillStyle = c.source.color;
    g.font = `600 ${c.source.size}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(c.source.text, seq.width / 2, seq.height / 2);
    return { img: cv, w: seq.width, h: seq.height };
  }
  return null;
}

/** E12: 원래 크기 w×h 그림을 W×H 화면에 변형해서 그린다. 크기 100 = 화면에 맞춤. */
export function drawTransformed(g: Ctx2D, img: Img, w: number, h: number, W: number, H: number, t: Transform = defaultTransform()) {
  const fit = Math.min(W / w, H / h);
  const s = (fit * t.scale) / 100;
  const kx = img.width / w;
  const ky = img.height / h;
  const sx = (w * t.cropL) / 100;
  const sy = (h * t.cropT) / 100;
  const sw = w * (1 - (t.cropL + t.cropR) / 100);
  const sh = h * (1 - (t.cropT + t.cropB) / 100);
  if (sw <= 0 || sh <= 0 || s <= 0) return;
  g.save();
  g.translate(W / 2 + t.x, H / 2 + t.y);
  g.rotate((t.rotation * Math.PI) / 180);
  g.scale(s, s);
  g.translate(-w * t.anchorX, -h * t.anchorY);
  g.drawImage(img, sx * kx, sy * ky, sw * kx, sh * ky, sx, sy, sw, sh);
  g.restore();
}

const blendOp = (b: BlendMode): GlobalCompositeOperation => (b === 'normal' ? 'source-over' : b);

/** 레이어 하나를 그린다: 효과(GPU) → 변형 → 불투명도·혼합. blend = false면 혼합 없이(전환 안쪽) */
function drawClip(g: Ctx2D, l: Layer, im: { img: Img; w: number; h: number }, seq: Sequence, blend: boolean) {
  const st = clipStateAt(l.clip, l.off);
  let img: Img = im.img;
  const fit = Math.min(seq.width / im.w, seq.height / im.h);
  const px = img.width / im.w / fit;
  if (st.effects.length) {
    const fx = gpu();
    if (fx) img = fx.apply(img, img.width, img.height, st.effects, { scale: px, frame: l.off, fps: seq.fps });
  }
  if (st.masks.length) img = applyMasks(img, img.width, img.height, st.masks, px);
  if (l.clip.stab) img = applyStab(img, img.width, img.height, stabCanvasTransform(l.clip.stab, l.srcFrame, img.width, img.height));
  g.save();
  g.globalAlpha = Math.max(0, Math.min(1, st.opacity / 100));
  if (blend) g.globalCompositeOperation = blendOp(st.blend);
  drawTransformed(g, img, im.w, im.h, seq.width, seq.height, st.transform);
  g.restore();
}

/** 전환 안쪽 레이어용 캔버스 두 장(크기가 같으면 다시 쓴다) */
const pool: OffscreenCanvas[] = [];
function layerCanvas(i: number, w: number, h: number) {
  let c = pool[i];
  if (!c || c.width !== w || c.height !== h) { c = new OffscreenCanvas(w, h); pool[i] = c; }
  const g = c.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, w, h);
  return { c, g };
}

async function drawLayers(g: Ctx2D, p: Project, seq: Sequence, layers: Layer[], o: RenderOpts, depth: number): Promise<RenderResult> {
  // 모든 레이어(전환이면 양쪽)의 그림을 함께 기다린 뒤 한 번에 그린다(트랙끼리 디코딩이 겹치게)
  const need: Layer[] = [];
  for (const l of layers) {
    if (!l.trans) { need.push(l); continue; }
    if (l.trans.from) need.push(l.trans.from);
    if (l.trans.to) need.push(l.trans.to);
  }
  const got = await Promise.all(need.map((l) => sourceImage(p, l, seq, o, depth)));
  const imgs = new Map(need.map((l, i) => [l, got[i]]));
  const W = g.canvas.width;
  const H = g.canvas.height;
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  g.scale(W / seq.width, H / seq.height);
  let complete = true;
  for (const l of layers) {
    if (!l.trans) {
      const im = imgs.get(l);
      if (!im) { complete = false; continue; }
      drawClip(g, l, im, seq, true);
      continue;
    }
    const { from, to, spec, p: prog } = l.trans;
    const ia = from ? imgs.get(from) : undefined;
    const ib = to ? imgs.get(to) : undefined;
    if ((from && !ia) || (to && !ib)) { complete = false; continue; }
    const side = (i: number, x?: Layer, im?: { img: Img; w: number; h: number } | null) => {
      if (!x || !im) return null;
      const { c, g: lg } = layerCanvas(i, W, H);
      lg.scale(W / seq.width, H / seq.height);
      drawClip(lg, x, im, seq, false);
      return c;
    };
    const a = side(0, from, ia);
    const b = side(1, to, ib);
    const fx = gpu();
    const blend = clipStateAt((to ?? from)!.clip, (to ?? from)!.off).blend;
    g.save();
    g.globalCompositeOperation = blendOp(blend);
    if (fx) {
      g.drawImage(fx.transition(a, b, spec.kind, prog, spec.params ?? {}, W, H, W / seq.width), 0, 0, seq.width, seq.height);
    } else {
      if (a) { g.globalAlpha = 1 - prog; g.drawImage(a, 0, 0, seq.width, seq.height); }
      if (b) { g.globalAlpha = prog; g.drawImage(b, 0, 0, seq.width, seq.height); }
    }
    g.restore();
  }
  g.restore();
  return { layers: layers.length, complete };
}

export async function renderSequenceFrame(g: Ctx2D, p: Project, seq: Sequence, frame: number, o: RenderOpts): Promise<RenderResult> {
  const r = await drawLayers(g, p, seq, videoLayersAt(p, seq, frame), o, 0);
  if (o.captions && !(await overlayCaptions(g, seq, frame, o.wait))) return { ...r, complete: false };
  if (seq.legalize) legalize(g);
  return r;
}

/**
 * C4 자막을 그린다. 웹 글꼴이 아직이면 기다리는 그리기는 기다리고, 아니면 받기만 걸고 false(다음 그리기에서 그린다).
 */
export async function overlayCaptions(g: Ctx2D, seq: Sequence, frame: number, wait: boolean): Promise<boolean> {
  const fonts = captionFontsPending(seq, frame);
  if (fonts) { if (wait) await fonts; else return false; }
  drawCaptions(g, seq, frame);
  return true;
}

/** 미리 렌더 화면 위에 자막을 얹은 뒤 방송 안전 범위를 다시 맞춘다 */
export async function captionsOverPreview(g: Ctx2D, seq: Sequence, frame: number, wait: boolean): Promise<boolean> {
  const ok = await overlayCaptions(g, seq, frame, wait);
  if (ok && seq.legalize && seq.captions?.some((t) => t.visible)) legalize(g);
  return ok;
}

/** G7 방송 안전 범위: 다 그린 화면 전체에 마지막 단계로(재생·미리 렌더·내보내기 공통) */
function legalize(g: Ctx2D) {
  const fx = gpu();
  if (!fx) return;
  const W = g.canvas.width;
  const H = g.canvas.height;
  const out = fx.apply(g.canvas as TexImageSource, W, H, [{ kind: 'legalize', params: {} }], { scale: 1, frame: 0, fps: 30 });
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'copy';
  g.drawImage(out, 0, 0);
  g.restore();
}

const fxKeysOnly = (k: Clip['keys']) => {
  if (!k) return undefined;
  const o = Object.fromEntries(Object.entries(k).filter(([x]) => x.startsWith('fx.')));
  return Object.keys(o).length ? o : undefined;
};

/**
 * G1 클립 그리드 그림: 클립 하나를 그 효과(색 보정 포함)까지 넣어 시퀀스 off 시각으로 그린다.
 * 다른 트랙·변형·전환은 빼고 화면에 맞춘다.
 */
export async function renderClipLook(g: Ctx2D, p: Project, seq: Sequence, clip: Clip, off: number, quality: number, fileFor: FileFor): Promise<boolean> {
  const at = clip.start + Math.max(0, Math.min(clip.duration - 1, off));
  const hit = videoLayersAt(p, seq, at).flatMap((l) => (l.trans ? [l.trans.from, l.trans.to] : [l])).find((l) => l?.clip.id === clip.id);
  if (!hit) return false;
  const layer: Layer = { ...hit, trans: undefined, clip: { ...hit.clip, transform: undefined, opacity: undefined, blend: undefined, transIn: undefined, transOut: undefined, keys: fxKeysOnly(hit.clip.keys) } };
  const r = await drawLayers(g, p, seq, [layer], { quality, wait: true, fileFor }, 0);
  if (seq.legalize) legalize(g);
  return r.complete;
}

/** 다음 프레임들에 쓸 원본 프레임을 미리 요청한다(리더별 오름차순으로 묶어서). */
export function prefetch(p: Project, seq: Sequence, from: number, count: number, quality: number, fileFor: FileFor) {
  const want = new Map<ReturnType<typeof readerFor>, Set<number>>();
  const visit = (s: Sequence, top: Layer[]) => {
    const layers = top.flatMap((l) => (l.trans ? [l.trans.from, l.trans.to].filter((x): x is Layer => !!x) : [l]));
    for (const l of layers) {
      if (l.nested) { visit(l.nested.sequence, l.nested.layers); continue; }
      if (l.clip.source.type !== 'asset') continue;
      const a = assetsOf(p).get(l.clip.source.assetId);
      if (!a || a.kind !== 'video') continue;
      const f = fileFor(a);
      if (!f) continue;
      const r = readerFor(a.id, f.file, f.kind, a.info.timebase, Math.ceil(Math.max(s.width, s.height, seq.width, seq.height) / quality));
      if (!want.has(r)) want.set(r, new Set());
      want.get(r)!.add(l.srcFrame);
    }
  };
  for (let t = from; t < from + count; t++) visit(seq, videoLayersAt(p, seq, t));
  for (const [r, frames] of want) for (const f of [...frames].sort((a, b) => a - b)) if (!r.peek(f)) void r.get(f);
}

/** B13 원본 비교: 클립의 원본 프레임을 변형 없이 그린다. */
export async function renderClipSource(g: Ctx2D, p: Project, seq: Sequence, clip: Clip, srcFrame: number, quality: number, fileFor: FileFor) {
  const layer: Layer = { clip: { ...clip, transform: undefined, effects: undefined, keys: undefined, opacity: undefined, blend: undefined, masks: undefined, stab: undefined }, track: seq.tracks.find((t) => t.id === clip.trackId)!, srcFrame, off: 0 };
  if (clip.source.type === 'sequence') {
    const n = p.sequences.find((x) => x.id === (clip.source as { sequenceId: string }).sequenceId);
    if (n) layer.nested = { sequence: n, layers: nestedLayers(p, clip, n, srcFrame, 1) };
  }
  return drawLayers(g, p, seq, [layer], { quality, wait: true, fileFor }, 0);
}
