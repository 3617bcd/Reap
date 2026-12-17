/**
 * 그림 문서: 화면 크기 + (애니메이션) fps·길이·카메라 + 레이어(이름·투명도·혼합·보임·명령·움직임·셀).
 * 프로젝트마다 브라우저 저장소(kv `paint:{프로젝트 id}`)에 둔다.
 * 레이어 그림은 캔버스로 기억해 새 명령만 덧그리고, 움직임(변환)은 합성할 때 행렬로만 바꾼다(프레임마다 다시 그리지 않음).
 * flicker 명령이 있는 레이어·셀만 프레임마다 다시 그린다. 되돌리기 = 바꾸기 전 상태(레이어·카메라·시간)로.
 */
import { kv } from '@/storage/db';
import { uid } from '@/model/uid';
import { drawOp, makeCanvas, type Blend, type Op, type RenderEnv } from './engine';
import { apply, localMat, localState, mul, viewMat, I, type CamKey, type Mat, type Motion } from './motion';
import { robeOps, sleeveOps, type Skin } from './skin';
import { Actor, type ActorSpec } from './rig/actor';

export interface Cel { at: number; ops: Op[] }
export interface PaintLayer { id: string; name: string; opacity: number; blend: Blend; visible: boolean; ops: Op[]; motion?: Motion; cels?: Cel[]; /** 이어진 팔: 뼈 레이어 관절 위치로 매 프레임 다시 그림 */ skin?: Skin; /** 메시 리그 배우(원화 질감 + 뼈 스키닝 + 동작 타임라인) */ actor?: ActorSpec }
export interface PaintDoc {
  id: string; name: string; width: number; height: number; layers: PaintLayer[]; updatedAt: number; assets?: string[];
  /** 애니메이션: 초당 프레임·전체 프레임 수(없으면 정지 그림) */
  fps?: number; frames?: number;
  /** 화면 밖 여백(카메라 이동·시차용) */
  margin?: number;
  camera?: CamKey[];
}
type Snap = Pick<PaintDoc, 'layers' | 'camera' | 'fps' | 'frames'>;

const MAX_HISTORY = 80;
interface Live { doc: PaintDoc; past: Snap[]; canvases: Map<string, { ops: Op[]; canvas: HTMLCanvasElement; frame?: number; sig?: string }> }
let projectId: string | null = null;
const live = new Map<string, Live>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export async function openProject(pid: string) {
  if (projectId === pid) return;
  await flush();
  projectId = pid;
  live.clear();
  const saved = (await kv.get<PaintDoc[]>(`paint:${pid}`)) ?? [];
  for (const d of saved) live.set(d.id, { doc: d, past: [], canvases: new Map() });
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flush(), 300);
}
export async function flush() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!projectId) return;
  await kv.set(`paint:${projectId}`, [...live.values()].map((l) => l.doc));
}

export const listDocs = () => [...live.values()].map((l) => l.doc);
export function findDoc(key: unknown): PaintDoc | undefined {
  const all = listDocs();
  return all.find((d) => d.id === key) ?? all.find((d) => d.name === key) ?? (key === undefined && all.length ? all.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a)) : undefined);
}

export function newDoc(name: string, width: number, height: number, extra: Partial<PaintDoc> = {}): PaintDoc {
  const doc: PaintDoc = { id: uid(), name, width, height, layers: [], updatedAt: Date.now(), ...extra };
  live.set(doc.id, { doc, past: [], canvases: new Map() });
  scheduleSave();
  return doc;
}

const snap = (d: PaintDoc): Snap => ({ layers: d.layers, camera: d.camera, fps: d.fps, frames: d.frames });

/** 문서를 바꾼다(바꾸기 전 상태는 되돌리기에). 레이어·명령 목록은 늘 새 배열로 넘긴다 */
export function change(doc: PaintDoc, patch: Partial<Snap>) {
  const l = live.get(doc.id)!;
  l.past.push(snap(doc));
  if (l.past.length > MAX_HISTORY) l.past.shift();
  Object.assign(doc, patch);
  doc.updatedAt = Date.now();
  scheduleSave();
}
export const setLayers = (doc: PaintDoc, layers: PaintLayer[]) => change(doc, { layers });

export function undo(doc: PaintDoc, steps = 1): number {
  const l = live.get(doc.id)!;
  let n = 0;
  while (n < steps && l.past.length) { Object.assign(doc, l.past.pop()!); n++; }
  if (n) { doc.updatedAt = Date.now(); scheduleSave(); }
  return n;
}
export const canUndo = (doc: PaintDoc) => live.get(doc.id)?.past.length ?? 0;

export function layerByName(doc: PaintDoc, key: string | undefined): PaintLayer | undefined {
  return doc.layers.find((x) => x.id === key || x.name === key);
}
export const newLayer = (name: string, patch: Partial<PaintLayer> = {}): PaintLayer => ({ id: uid(), name, opacity: 1, blend: 'normal', visible: true, ops: [], ...patch });

export const isAnimated = (d: PaintDoc) => (d.frames ?? 0) > 1;
export const fpsOf = (d: PaintDoc) => d.fps ?? 24;
/** 프레임마다 다시 그려야 하는 명령: flicker, 애니메이션 그림 문서를 놓은 image(심볼) */
const hasFlicker = (ops: Op[]): boolean => ops.some((o) => o.flicker || (o.type === 'group' && hasFlicker(o.ops ?? [])) || (o.type === 'image' && o.asset.startsWith('paint:') && isAnimatedName(o.asset.slice(6))));
const isAnimatedName = (name: string) => { const d = findDoc(name); return !!d && isAnimated(d); };

/** 프레임 f에 보이는 셀(그 프레임 이전의 가장 늦은 셀) */
export function celAt(layer: PaintLayer, f: number): Cel | undefined {
  let best: Cel | undefined;
  for (const c of layer.cels ?? []) if (c.at <= f && (!best || c.at > best.at)) best = c;
  return best;
}

function baseEnv(doc: PaintDoc, env: RenderEnv, frame: number): RenderEnv {
  return { ...env, frame, margin: doc.margin ?? 0, fw: doc.width, fh: doc.height };
}

/** 명령 목록 그림(여백 포함 캔버스). 기억한 것의 연장이면 새 명령만 덧그림, flicker가 있으면 프레임마다 */
async function opsCanvas(doc: PaintDoc, key: string, ops: Op[], env: RenderEnv, frame: number): Promise<HTMLCanvasElement> {
  const l = live.get(doc.id)!;
  const m = doc.margin ?? 0;
  const W = doc.width + 2 * m, H = doc.height + 2 * m;
  const flick = hasFlicker(ops);
  const hit = l.canvases.get(key);
  let start = 0;
  let canvas: HTMLCanvasElement;
  if (hit && hit.canvas.width === W && hit.canvas.height === H && (!flick || hit.frame === frame) && hit.ops.length <= ops.length && hit.ops.every((o, i) => o === ops[i])) {
    canvas = hit.canvas;
    start = hit.ops.length;
  } else {
    canvas = makeCanvas(W, H);
  }
  const e = baseEnv(doc, env, frame);
  for (let i = start; i < ops.length; i++) await drawOp(canvas, ops[i], i, e);
  l.canvases.set(key, { ops, canvas, frame: flick ? frame : undefined });
  return canvas;
}

/** 소매 그림: 관절 위치가 같으면(0.25화소 단위) 기억한 그림을 쓴다 */
async function skinCanvas(doc: PaintDoc, layer: PaintLayer, sig0: string, make: () => Op[], env: RenderEnv, frame: number): Promise<HTMLCanvasElement> {
  const l = live.get(doc.id)!;
  const sig = sig0 + JSON.stringify(layer.skin!.style);
  const key = `${layer.id}~skin`;
  const hit = l.canvases.get(key);
  const m = doc.margin ?? 0;
  if (hit && hit.sig === sig && hit.canvas.width === doc.width + 2 * m) return hit.canvas;
  const canvas = makeCanvas(doc.width + 2 * m, doc.height + 2 * m);
  const ops = make();
  const e = baseEnv(doc, env, frame);
  for (let i = 0; i < ops.length; i++) await drawOp(canvas, ops[i], i, e);
  l.canvases.set(key, { ops, canvas, sig });
  return canvas;
}

/** 레이어의 세계 행렬(부모 연결 포함)과 투명도 */
function worldOf(doc: PaintDoc, layer: PaintLayer, f: number, memo: Map<string, { m: Mat; a: number }>, depth = 0): { m: Mat; a: number } {
  const hit = memo.get(layer.id);
  if (hit) return hit;
  const s = localState(layer.motion, f, fpsOf(doc));
  const parent = layer.motion?.parent ? doc.layers.find((x) => x.id === layer.motion!.parent) : undefined;
  // 따라 움직이기: 부모(세계) 회전이 lag 프레임 동안 바뀐 만큼 거꾸로 조금 = 늦게 따라옴
  if (parent && layer.motion?.follow && depth < 8 && f > 0) {
    const lag = Math.max(1, Math.round(layer.motion.lag ?? 3));
    const now = angleOf(worldOf(doc, parent, f, memo, depth + 1).m);
    const was = angleOf(worldOf(doc, parent, Math.max(0, f - lag), new Map(), depth + 1).m);
    let dA = now - was;
    while (dA > 180) dA -= 360;
    while (dA < -180) dA += 360;
    s.rotation -= Math.max(0, Math.min(1, layer.motion.follow)) * dA;
  }
  let m = layer.motion ? localMat(layer.motion, s) : I;
  let a = s.opacity;
  if (parent && parent !== layer && depth < 16) { const p = worldOf(doc, parent, f, memo, depth + 1); m = mul(p.m, m); a *= p.a; }
  const out = { m, a };
  memo.set(layer.id, out);
  return out;
}

const angleOf = (m: Mat) => (Math.atan2(m[1], m[0]) * 180) / Math.PI;

/** 시차(depth)는 부모에서 물려받는다 */
function depthOf(doc: PaintDoc, layer: PaintLayer, n = 0): number {
  if (layer.motion?.depth !== undefined) return layer.motion.depth;
  const p = layer.motion?.parent ? doc.layers.find((x) => x.id === layer.motion!.parent) : undefined;
  return p && n < 16 ? depthOf(doc, p, n + 1) : 1;
}

/** 배우는 설명이 같으면 다시 만들지 않는다(질감·그물·2차 움직임 기억) */
const actors = new Map<string, { key: string; actor: Actor }>();
export function actorOf(doc: PaintDoc, layer: PaintLayer): Actor {
  const spec = { ...layer.actor!, fps: fpsOf(doc) };
  const key = JSON.stringify(spec);
  const hit = actors.get(layer.id);
  if (hit && hit.key === key) return hit.actor;
  const actor = new Actor(spec);
  actors.set(layer.id, { key, actor });
  if (actors.size > 24) actors.delete(actors.keys().next().value!);
  return actor;
}

export interface RenderOpts { maxWidth?: number; only?: string; frame?: number; noCamera?: boolean }

/** 프레임 하나를 합성(화면 크기 × 배율) */
export async function render(doc: PaintDoc, env: RenderEnv, o: RenderOpts = {}): Promise<HTMLCanvasElement> {
  const k = Math.min(1, (o.maxWidth ?? doc.width) / doc.width);
  const out = makeCanvas(Math.max(1, Math.round(doc.width * k)), Math.max(1, Math.round(doc.height * k)));
  const ctx = out.getContext('2d')!;
  const f = Math.max(0, Math.round(o.frame ?? 0));
  const m = doc.margin ?? 0;
  const memo = new Map<string, { m: Mat; a: number }>();
  for (const layer of doc.layers) {
    if (o.only ? layer.id !== o.only : !layer.visible) continue;
    const cel = celAt(layer, f);
    if (!layer.ops.length && !cel && !layer.skin && !layer.actor) continue;
    if (layer.actor) {
      const w = worldOf(doc, layer, f, memo);
      const view = o.noCamera ? I : viewMat(doc.camera, f, doc.width, doc.height, depthOf(doc, layer));
      ctx.save();
      ctx.setTransform(...mul(mul(sc(k), view), w.m));
      ctx.globalAlpha = (o.only ? 1 : layer.opacity) * w.a;
      actorOf(doc, layer).draw(ctx, f);
      ctx.restore();
      continue;
    }
    if (layer.skin) {
      // 이어진 팔: 뼈 관절의 세계 위치(문서 좌표)로 소매를 그림. 시차는 첫 뼈를 따름
      const bones = layer.skin.bones.map((id) => doc.layers.find((x) => x.id === id));
      if (bones.some((b) => !b)) continue;
      const view = o.noCamera ? I : viewMat(doc.camera, f, doc.width, doc.height, depthOf(doc, bones[0]!));
      const r4 = (v: number) => Math.round(v * 4);
      let sig: string, make: () => Op[];
      const sk = layer.skin;
      if (sk.kind === 'robe') {
        // 옷자락: 몸 행렬 + 두 발목이 쉬는 자리에서 벗어난 만큼
        const mt = worldOf(doc, bones[0]!, f, memo).m;
        const d = [bones[1]!, bones[2]!].map((b, i) => { const a = apply(worldOf(doc, b, f, memo).m, ...sk.rest.ankles[i]); const n = apply(mt, ...sk.rest.ankles[i]); return [a[0] - n[0], a[1] - n[1]] as [number, number]; });
        sig = JSON.stringify([mt.map((v) => Math.round(v * 1000)), d.map((p) => p.map(r4))]);
        make = () => robeOps(sk.rest, sk.style, mt, d[0], d[1]);
      } else {
        const pts = bones.map((b) => apply(worldOf(doc, b!, f, memo).m, ...(b!.motion?.anchor ?? [0, 0]))) as [number, number][];
        sig = JSON.stringify(pts.map((p) => p.map(r4)));
        make = () => sleeveOps(pts[0], pts[1], pts[2], sk.style);
      }
      const c = await skinCanvas(doc, layer, sig, make, env, f);
      ctx.save();
      ctx.setTransform(...mul(mul(sc(k), view), [1, 0, 0, 1, -m, -m]));
      ctx.globalAlpha = (o.only ? 1 : layer.opacity) * worldOf(doc, bones[0]!, f, memo).a;
      ctx.drawImage(c, 0, 0);
      ctx.restore();
      continue;
    }
    const w = worldOf(doc, layer, f, memo);
    const view = o.noCamera ? I : viewMat(doc.camera, f, doc.width, doc.height, depthOf(doc, layer));
    const mat = mul(mul(mul(sc(k), view), w.m), [1, 0, 0, 1, -m, -m]);
    ctx.save();
    ctx.setTransform(...mat);
    ctx.globalAlpha = (o.only ? 1 : layer.opacity) * w.a;
    ctx.globalCompositeOperation = (o.only || layer.blend === 'normal' ? 'source-over' : layer.blend === 'erase' ? 'destination-out' : layer.blend) as GlobalCompositeOperation;
    if (layer.ops.length) ctx.drawImage(await opsCanvas(doc, layer.id, layer.ops, env, f), 0, 0);
    if (cel) ctx.drawImage(await opsCanvas(doc, `${layer.id}@${cel.at}`, cel.ops, env, f), 0, 0);
    ctx.restore();
  }
  const l = live.get(doc.id)!;
  for (const key of [...l.canvases.keys()]) {
    const [id, at] = key.replace(/~skin$/, '').split('@');
    const layer = doc.layers.find((x) => x.id === id);
    if (!layer || (at !== undefined && !(layer.cels ?? []).some((c) => String(c.at) === at))) l.canvases.delete(key);
  }
  return out;
}
const sc = (k: number): Mat => [k, 0, 0, k, 0, 0];

export const pngOf = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG로 바꾸지 못했습니다.'))), 'image/png'));
export const b64Of = async (b: Blob) => {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
};
