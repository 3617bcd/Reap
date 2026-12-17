import { create } from 'zustand';
import type { Asset, Bin, Project } from '@/model/types';
import { useEditor } from '@/model/store';
import { importAssets } from '@/model/commands';
import { uid } from '@/model/uid';
import { kv } from '@/storage/db';
import { opfsRead, opfsWrite } from '@/storage/opfs';
import { probeFile } from './probe';
import { extOf, kindFromName } from './probe-utils';
import { needsRaster, rasterizeFile } from './rasterize';
import { makePeaks, makeProxy, makeThumbs, proxyPath } from './derive';

export type LinkStatus = 'online' | 'offline' | 'needs-permission';
export interface ProxyState { status: 'none' | 'making' | 'ready' | 'error'; progress?: number; error?: string; file?: File }
export interface Derived { thumbs?: string[]; peaks?: number[]; proxy?: ProxyState }

interface MediaState {
  files: Record<string, File>;
  status: Record<string, LinkStatus>;
  derived: Record<string, Derived>;
  importing: number;
  errors: { name: string; reason: string }[];
}

export const useMedia = create<MediaState>(() => ({ files: {}, status: {}, derived: {}, importing: 0, errors: [] }));

type FsHandle = FileSystemFileHandle & {
  queryPermission?: (o: { mode: 'read' }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: 'read' }) => Promise<PermissionState>;
};

export const rootId = (a: Asset) => a.subclip?.parentId ?? a.id;

const patchDerived = (id: string, d: Partial<Derived>) =>
  useMedia.setState((s) => ({ derived: { ...s.derived, [id]: { ...s.derived[id], ...d } } }));

function setOnline(id: string, file: File) {
  useMedia.setState((s) => ({ files: { ...s.files, [id]: file }, status: { ...s.status, [id]: 'online' } }));
}

async function persistDerived(id: string) {
  const d = useMedia.getState().derived[id];
  if (d) await kv.set(`derived:${id}`, { thumbs: d.thumbs, peaks: d.peaks });
}

// ---- 파생 자료(썸네일·파형): 한 번에 하나씩 처리해 화면이 버벅이지 않게 한다 ----
let queue: Promise<void> = Promise.resolve();
function deriveLater(a: Asset) {
  queue = queue.then(async () => {
    const file = useMedia.getState().files[a.id];
    if (!file) return;
    const cur = useMedia.getState().derived[a.id] ?? {};
    try {
      if (!cur.thumbs) patchDerived(a.id, { thumbs: await makeThumbs(file, a) });
    } catch (e) {
      console.warn('[media] 썸네일 실패', a.name, e);
      patchDerived(a.id, { thumbs: [] });
    }
    try {
      if (!cur.peaks) patchDerived(a.id, { peaks: await makePeaks(file, a) });
    } catch (e) {
      console.warn('[media] 파형 실패', a.name, e);
      patchDerived(a.id, { peaks: [] });
    }
    await persistDerived(a.id);
  });
}

export interface ImportEntry { file: File; handle?: FileSystemFileHandle; relPath?: string }

/** A2: 파일·폴더 가져오기. 폴더 경로는 빈으로 만든다. 원본 내용은 복사하지 않는다. */
export async function importMedia(entries: ImportEntry[], targetBinId: string | null) {
  const supported = entries.filter((e) => kindFromName(e.file.name, e.file.type));
  const skipped = entries.filter((e) => !supported.includes(e)).map((e) => ({ name: e.file.name, reason: '지원하지 않는 형식' }));
  useMedia.setState((s) => ({ importing: s.importing + 1, errors: skipped }));
  try {
    const project = useEditor.getState().project;
    if (!project) return;
    const newBins: Bin[] = [];
    const binFor = (relPath: string | undefined): string | null => {
      if (!relPath || !relPath.includes('/')) return targetBinId;
      const dirs = relPath.split('/').slice(0, -1);
      let parent = targetBinId;
      for (const name of dirs) {
        const found = [...project.bins, ...newBins].find((b) => b.parentId === parent && b.name === name);
        if (found) { parent = found.id; continue; }
        const b: Bin = { id: uid(), name, parentId: parent, label: 'none' };
        newBins.push(b);
        parent = b.id;
      }
      return parent;
    };
    const assets: Asset[] = [];
    const errors: { name: string; reason: string }[] = [];
    for (const e of supported) {
      try {
        // D6: SVG·PSD는 PNG로 굳혀 앱 저장소에 두고 그 PNG를 자산으로 쓴다(새로고침해도 다시 연결할 필요 없음)
        if (needsRaster(e.file.name, e.file.type)) {
          const id = uid();
          const png = await rasterizeFile(e.file);
          const path = `graphics/${id}.png`;
          await opfsWrite(path, png);
          const { kind, info } = await probeFile(png);
          assets.push({
            id, name: e.file.name, kind, binId: binFor(e.relPath), label: 'none', importedAt: Date.now(),
            fileName: png.name, relPath: e.relPath, fileRef: { type: 'opfs', path }, info,
            meta: { description: '', scene: '', shot: '', note: `${extOf(e.file.name).toUpperCase()}에서 PNG로 굳힘`, custom: {} }, markers: [],
          });
          setOnline(id, png);
          continue;
        }
        const { kind, info } = await probeFile(e.file);
        assets.push({
          id: uid(), name: e.file.name, kind, binId: binFor(e.relPath), label: 'none', importedAt: Date.now(),
          fileName: e.file.name, relPath: e.relPath, fileRef: e.handle ? { type: 'handle' } : { type: 'input' }, info,
          meta: { description: '', scene: '', shot: '', note: '', custom: {} }, markers: [],
        });
        if (e.handle) await kv.set(`handle:${assets[assets.length - 1].id}`, e.handle);
        setOnline(assets[assets.length - 1].id, e.file);
      } catch (err) {
        errors.push({ name: e.file.name, reason: e.file.size === 0 ? '빈 파일' : /unsupported|unrecognizable/i.test(String(err)) ? '읽을 수 없는 형식' : err instanceof Error ? err.message : '읽을 수 없음' });
        console.warn('[media] 가져오기 실패', e.file.name, err);
      }
    }
    if (assets.length) useEditor.getState().exec(importAssets(assets, newBins));
    useMedia.setState((s) => ({ errors: [...s.errors, ...errors] }));
    assets.forEach(deriveLater);
    return assets;
  } finally {
    useMedia.setState((s) => ({ importing: s.importing - 1 }));
  }
}

/** 앱이 만든 파일(자료 라이브러리)을 자산으로 넣는다. */
export async function importGenerated(file: File, opfsPathName: string, targetBinId: string | null, extra: Partial<Asset> = {}, newBins: Bin[] = []) {
  useMedia.setState((s) => ({ importing: s.importing + 1 }));
  try {
    const { kind, info } = await probeFile(file);
    const a: Asset = {
      id: uid(), name: file.name, kind, binId: targetBinId, label: 'none', importedAt: Date.now(), fileName: file.name,
      fileRef: { type: 'opfs', path: opfsPathName }, info, meta: { description: '', scene: '', shot: '', note: '', custom: {} }, markers: [], ...extra,
    };
    setOnline(a.id, file);
    useEditor.getState().exec(importAssets([a], newBins));
    deriveLater(a);
    return a;
  } finally {
    useMedia.setState((s) => ({ importing: s.importing - 1 }));
  }
}

/**
 * A1 묶음(.rea.zip)에서 꺼낸 파일. 프로젝트를 열 때 여기 있는 자산은 이 파일로 연결한다.
 * 브라우저 저장소로 복사하지 않으므로 새로고침하면 다시 연결해야 한다(파일 선택 창 가져오기와 같다).
 */
const pendingFiles = new Map<string, Map<string, File>>();
export function attachOnOpen(projectId: string, files: Map<string, File>) {
  pendingFiles.set(projectId, files);
}

/** 프로젝트를 열 때 파일 연결 상태와 저장된 파생 자료를 되살린다. */
export async function restoreForProject(p: Project) {
  useMedia.setState({ files: {}, status: {}, derived: {}, errors: [] });
  const attached = pendingFiles.get(p.id);
  pendingFiles.delete(p.id);
  for (const a of p.assets) {
    if (a.subclip) continue;
    const saved = await kv.get<Derived>(`derived:${a.id}`);
    const proxyFile = await opfsRead(proxyPath(a.id));
    patchDerived(a.id, { ...(saved ?? {}), proxy: proxyFile ? { status: 'ready', file: proxyFile } : { status: 'none' } });
    let status: LinkStatus = 'offline';
    const fromZip = attached?.get(a.id);
    if (fromZip) {
      setOnline(a.id, fromZip);
      status = 'online';
    } else if (a.fileRef.type === 'opfs') {
      const f = await opfsRead(a.fileRef.path);
      if (f) { setOnline(a.id, f); status = 'online'; }
    } else if (a.fileRef.type === 'handle') {
      const h = await kv.get<FsHandle>(`handle:${a.id}`);
      if (h) {
        const perm = (await h.queryPermission?.({ mode: 'read' })) ?? 'granted';
        if (perm === 'granted') {
          try { setOnline(a.id, await h.getFile()); status = 'online'; } catch { status = 'offline'; }
        } else status = 'needs-permission';
      }
    }
    if (status !== 'online') useMedia.setState((s) => ({ status: { ...s.status, [a.id]: status } }));
    else if (!saved?.thumbs || !saved?.peaks) deriveLater(a);
  }
}

/** 끊긴 자산을 같은 파일로 다시 연결한다. 이름이나 크기가 다르면 알려 준다. */
export async function relink(a: Asset, file: File): Promise<string | null> {
  if (file.size !== a.info.sizeBytes) return `크기가 다른 파일입니다(원래 ${a.info.sizeBytes} 바이트).`;
  setOnline(rootId(a), file);
  deriveLater({ ...a, id: rootId(a) });
  return null;
}

export async function regrantPermission(a: Asset) {
  const id = rootId(a);
  const h = await kv.get<FsHandle>(`handle:${id}`);
  if (!h) return;
  const perm = (await h.requestPermission?.({ mode: 'read' })) ?? 'granted';
  if (perm === 'granted') setOnline(id, await h.getFile());
}

const proxyJobs = new Map<string, AbortController>();

export async function createProxy(a: Asset) {
  const id = rootId(a);
  const file = useMedia.getState().files[id];
  if (!file || a.kind !== 'video' || proxyJobs.has(id)) return;
  const ac = new AbortController();
  proxyJobs.set(id, ac);
  patchDerived(id, { proxy: { status: 'making', progress: 0 } });
  try {
    const parent = useEditor.getState().project?.assets.find((x) => x.id === id) ?? a;
    await makeProxy(file, parent, (p) => patchDerived(id, { proxy: { status: 'making', progress: p } }), ac.signal);
    const f = await opfsRead(proxyPath(id));
    patchDerived(id, { proxy: f ? { status: 'ready', file: f } : { status: 'error', error: '저장 실패' } });
  } catch (e) {
    console.warn('[media] 프록시 실패', e);
    patchDerived(id, { proxy: { status: 'error', error: e instanceof Error ? e.message : '실패' } });
  } finally {
    proxyJobs.delete(id);
  }
}

export function useAssetLink(a: Asset | undefined) {
  const id = a ? rootId(a) : '';
  const status = useMedia((s) => (id ? s.status[id] : undefined));
  const file = useMedia((s) => (id ? s.files[id] : undefined));
  const derived = useMedia((s) => (id ? s.derived[id] : undefined));
  return { status: (status ?? (file ? 'online' : 'offline')) as LinkStatus, file, derived };
}
