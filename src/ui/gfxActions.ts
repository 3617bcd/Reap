/** M4 후반부 동작: 그래픽 클립·레이어(D1·D2·D3·D4), 그림 삽입(D6), 마스크(E6), 템플릿(D5). 모든 변경은 명령 버스를 지난다. */
import { create } from 'zustand';
import { useEditor } from '@/model/store';
import { seqCmd } from '@/model/commands';
import * as gx from '@/model/graphics';
import { overwrite } from '@/model/timeline';
import type { Asset, GfxLayer, Mask } from '@/model/types';
import { importGenerated, importMedia, useMedia } from '@/media/mediaStore';
import { useApp } from './appStore';
import { kv } from '@/storage/db';
import { opfsWrite } from '@/storage/opfs';
import { playheadOf, useTimeline } from './timelineStore';
import { activeSeq } from './editActions';
import { measureText } from '@/engine/draw2d';

interface GfxUi {
  /** 속성 패널에서 고른 레이어들 */
  layerIds: string[];
  /** 펜 마스크 점 찍기 중인 마스크 */
  drawingMask: string | null;
  templates: gx.GfxTemplate[];
  loaded: boolean;
  set: (p: Partial<GfxUi>) => void;
}

export const useGfx = create<GfxUi>((set) => ({ layerIds: [], drawingMask: null, templates: [], loaded: false, set: (p) => set(p) }));

const sel = () => useTimeline.getState().selectedClipIds;

function run(label: string, f: Parameters<typeof seqCmd>[2]) {
  const seq = activeSeq();
  if (!seq) return false;
  const before = useEditor.getState().project;
  useEditor.getState().exec(seqCmd(seq.id, label, f));
  return useEditor.getState().project !== before;
}

function targetTrack() {
  const seq = activeSeq();
  if (!seq) return null;
  const vt = seq.tracks.filter((t) => t.kind === 'video');
  return vt[useTimeline.getState().targetVideo] ?? vt[0] ?? null;
}

/** 재생 헤드·대상 비디오 트랙에 새 그래픽 클립(5초)을 덮어쓴다 */
export function newGraphic(kind: 'text' | 'rect' | 'ellipse' | 'pen') {
  const seq = activeSeq();
  const t = targetTrack();
  if (!seq || !t) return;
  const layer: GfxLayer = kind === 'text' ? gx.newTextLayer() : gx.newShapeLayer(kind);
  const clip = gx.graphicClip(t.id, playheadOf(seq.id), seq.fps * 5, [layer], kind === 'text' ? '텍스트 그래픽' : '도형 그래픽');
  if (run('그래픽 추가', (s, ctx) => overwrite(s, [clip], ctx))) {
    useTimeline.getState().set({ selectedClipIds: [clip.id] });
    useGfx.getState().set({ layerIds: [layer.id] });
  }
}

export function addLayer(clipId: string, kind: 'text' | 'rect' | 'ellipse' | 'pen') {
  const layer = kind === 'text' ? gx.newTextLayer() : gx.newShapeLayer(kind);
  if (run('레이어 추가', (s) => gx.addLayer(s, clipId, layer))) useGfx.getState().set({ layerIds: [layer.id] });
}

export const updateLayer = (clipId: string, layerId: string, patch: Partial<GfxLayer>, label = '그래픽 속성') =>
  run(label, (s) => gx.updateLayer(s, clipId, layerId, patch as never));

export const removeLayer = (clipId: string, layerId: string) => run('레이어 지우기', (s) => gx.removeLayer(s, clipId, layerId));
export const moveLayer = (clipId: string, layerId: string, dir: -1 | 1) => run('레이어 순서', (s) => gx.moveLayer(s, clipId, layerId, dir));
export const alignLayers = (clipId: string, how: gx.AlignHow) => run('정렬', (s) => gx.alignLayers(s, clipId, useGfx.getState().layerIds, how, measureText));
export const distributeLayers = (clipId: string, axis: 'x' | 'y') => run('분배', (s) => gx.distributeLayers(s, clipId, useGfx.getState().layerIds, axis));

// ---------- D6 그림 삽입 ----------
/** 그래픽에 넣을 수 있는 그림 파일 */
export const IMAGE_ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.bmp,.svg,.psd';

/** 프로젝트의 정지 화상 자산으로 그림 레이어를 더한다. clipId가 없으면 새 그래픽 클립(5초)을 만든다 */
export function addImageLayer(clipId: string | null, a: Asset) {
  const seq = activeSeq();
  if (!seq || a.kind !== 'image') return false;
  const layer = gx.newImageLayer(a, seq);
  if (clipId) {
    if (!run('그림 넣기', (s) => gx.addLayer(s, clipId, layer))) return false;
  } else {
    const t = targetTrack();
    if (!t) return false;
    const clip = gx.graphicClip(t.id, playheadOf(seq.id), seq.fps * 5, [layer], `그림 그래픽: ${layer.name}`);
    if (!run('그림 그래픽 추가', (s, ctx) => overwrite(s, [clip], ctx))) return false;
    useTimeline.getState().set({ selectedClipIds: [clip.id] });
  }
  useGfx.getState().set({ layerIds: [layer.id] });
  return true;
}

/**
 * 파일(PNG·JPG·SVG·PSD 등)을 프로젝트에 가져와 그림 레이어로 넣는다. SVG·PSD는 가져올 때 PNG로 굳는다.
 * 실패하면 이유를 돌려준다
 */
export async function addImageFromFile(clipId: string | null, file: File): Promise<string | null> {
  const before = useMedia.getState().errors.length;
  const assets = await importMedia([{ file }], useApp.getState().currentBinId);
  const a = assets?.find((x) => x.kind === 'image');
  if (!a) return useMedia.getState().errors.slice(before).map((e) => `${e.name}: ${e.reason}`).join(', ') || '그림을 읽지 못했습니다.';
  return addImageLayer(clipId, a) ? null : '그림을 넣지 못했습니다(잠긴 트랙인지 확인하세요).';
}

/** 클립 메뉴 "새 그림 그래픽": 파일을 골라 재생 헤드·대상 트랙에 그림 그래픽 클립을 만든다 */
export function pickImageForNewGraphic() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = IMAGE_ACCEPT;
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    const err = await addImageFromFile(null, f);
    if (err) console.warn('[gfx] 그림 그래픽', err);
  };
  input.click();
}

/** 그림 자산 파일 → PNG data URL(템플릿에 담기). PNG가 아니면 PNG로 다시 그린다 */
async function pngDataUrl(file: File): Promise<string> {
  let blob: Blob = file;
  if (file.type !== 'image/png') {
    const bmp = await createImageBitmap(file);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    bmp.close();
    blob = await c.convertToBlob({ type: 'image/png' });
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(bin)}`;
}

// ---------- E6 마스크 ----------
export function addMask(clipId: string, shape: Mask['shape']) {
  const m = gx.newMask(shape);
  if (run('마스크 추가', (s) => gx.addMask(s, clipId, m)) && shape === 'pen') useGfx.getState().set({ drawingMask: m.id });
}
export const updateMask = (clipId: string, maskId: string, patch: Partial<Mask>, label = '마스크') => run(label, (s) => gx.updateMask(s, clipId, maskId, patch));
export const removeMask = (clipId: string, maskId: string) => run('마스크 지우기', (s) => gx.removeMask(s, clipId, maskId));

/** 펜 마스크에 점 하나(클립 원본 비율 좌표) */
export function addMaskPoint(clipId: string, maskId: string, pt: { x: number; y: number }) {
  const seq = activeSeq();
  const m = seq?.clips.find((c) => c.id === clipId)?.masks?.find((x) => x.id === maskId);
  if (!m) return;
  run('마스크 점', (s) => gx.updateMask(s, clipId, maskId, { points: [...(m.points ?? []), pt] }));
}

// ---------- D5 템플릿 ----------
export async function loadTemplates() {
  if (useGfx.getState().loaded) return;
  const list = (await kv.get<gx.GfxTemplate[]>('templates')) ?? [];
  useGfx.getState().set({ templates: list, loaded: true });
}

async function saveTemplates(list: gx.GfxTemplate[]) {
  useGfx.getState().set({ templates: list });
  await kv.set('templates', list);
}

/** 고른 그래픽 클립을 템플릿으로 저장(모든 프로젝트에서 쓴다). 그림 레이어의 그림은 PNG로 템플릿에 담는다(D6) */
export async function saveAsTemplate(name: string) {
  const seq = activeSeq();
  const c = seq?.clips.find((x) => x.id === sel()[0]);
  const t = c && seq && gx.makeTemplate(c, name.trim() || c.name, { width: seq.width, height: seq.height, fps: seq.fps });
  if (!t) return null;
  const ids = gx.templateImageIds(t);
  if (ids.length) {
    const p = useEditor.getState().project!;
    const images: Record<string, gx.TemplateImage> = {};
    for (const id of ids) {
      const a = p.assets.find((x) => x.id === id);
      const f = useMedia.getState().files[id];
      if (!a || !f) continue; // 연결 안 된 그림은 담지 못한다(놓으면 그 레이어만 비어 보인다)
      images[id] = { name: a.name, w: a.info.width ?? 0, h: a.info.height ?? 0, data: await pngDataUrl(f) };
    }
    t.images = images;
  }
  await loadTemplates();
  await saveTemplates([...useGfx.getState().templates, t]);
  return t;
}

export async function installTemplate(json: unknown): Promise<string | null> {
  const t = gx.parseTemplate(json);
  if (!t) return '템플릿 파일 형식이 아닙니다(.rea-template.json).';
  await loadTemplates();
  const list = useGfx.getState().templates.filter((x) => x.id !== t.id);
  await saveTemplates([...list, t]);
  return null;
}

export async function deleteTemplate(id: string) {
  await saveTemplates(useGfx.getState().templates.filter((x) => x.id !== id));
}

/**
 * 템플릿 그림을 이 프로젝트 자산으로 만든다(앱 저장소 `graphics/`에 PNG). 같은 템플릿 그림을 이미 넣었으면 다시 쓴다
 */
async function templateAssets(t: gx.GfxTemplate): Promise<Record<string, string>> {
  const map: Record<string, string> = {};
  const p = useEditor.getState().project;
  for (const [id, im] of Object.entries(t.images ?? {})) {
    if (p?.assets.some((a) => a.id === id)) { map[id] = id; continue; }
    const path = `graphics/tpl-${t.id}-${id}.png`;
    const old = p?.assets.find((a) => a.fileRef.type === 'opfs' && a.fileRef.path === path);
    if (old) { map[id] = old.id; continue; }
    const blob = await (await fetch(im.data)).blob();
    const file = new File([blob], `${im.name.replace(/\.[^.]+$/, '')}.png`, { type: 'image/png', lastModified: Date.now() });
    await opfsWrite(path, file);
    const a = await importGenerated(file, path, useApp.getState().currentBinId);
    map[id] = a.id;
  }
  return map;
}

/** 템플릿을 재생 헤드·대상 트랙에 놓는다 */
export async function placeTemplate(t: gx.GfxTemplate) {
  const seq = activeSeq();
  const tr = targetTrack();
  if (!seq || !tr) return;
  const assets = t.images ? await templateAssets(t) : {};
  const clip = gx.clipFromTemplate(t, tr.id, playheadOf(seq.id), assets, seq);
  if (run(`템플릿: ${t.name}`, (s, ctx) => overwrite(s, [clip], ctx))) useTimeline.getState().set({ selectedClipIds: [clip.id] });
}

export function exportTemplateFile(t: gx.GfxTemplate) {
  const blob = new Blob([JSON.stringify(t, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${t.name.replace(/[^\p{L}\p{N} ._-]/gu, '') || 'template'}.rea-template.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
