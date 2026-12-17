import { useEditor } from '@/model/store';
import { cloneProject, createProject, migrateProject } from '@/model/project';
import { listProjects, loadProject, saveProject, saveVersion } from '@/storage/db';
import { useApp } from './appStore';
import type { Project } from '@/model/types';
import { usedBy } from '@/model/usage';
import { attachOnOpen, restoreForProject, useMedia } from '@/media/mediaStore';
import { makeZip, readZip, type ZipInput } from '@/storage/zip';

const fileSafe = (n: string) => n.replace(/[^\p{L}\p{N} _.-]/gu, '').trim() || 'project';

function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** 프로젝트를 바꾸기 전에 지금 것을 먼저 저장한다. */
async function flush() {
  const { project, dirty, markSaved } = useEditor.getState();
  if (project && dirty) {
    await saveProject(project);
    markSaved();
  }
}

async function switchTo(p: Parameters<typeof saveProject>[0]) {
  await flush();
  await saveProject(p);
  useEditor.getState().load(p);
}

export async function newProject(name: string) {
  await switchTo(createProject(name.trim() || '제목 없는 프로젝트'));
}

export async function openProject(id: string) {
  const p = await loadProject(id);
  if (!p) return;
  await flush();
  await saveProject(p);
  useEditor.getState().load(p);
}

export async function duplicateProject() {
  const cur = useEditor.getState().project;
  if (!cur) return;
  await switchTo(cloneProject(cur, `${cur.name} 사본`));
}

/** A1 아카이브: 프로젝트를 파일 하나(.rea.json)로 내보낸다. 미디어까지 모으려면 collectProject. */
export function exportArchive() {
  const p = useEditor.getState().project;
  if (!p) return;
  const blob = new Blob([JSON.stringify({ format: 'rea-editor-archive', version: 1, project: p }, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `${fileSafe(p.name)}.rea.json`);
}

export interface CollectOptions {
  /** 모을 시퀀스. 중첩 시퀀스는 따라간다 */
  seqIds: string[];
  /** 쓰지 않는 자산·시퀀스도 넣는가 */
  includeUnused: boolean;
}

export interface CollectPlan {
  project: Project;
  /** 자산 id → 묶음 안 경로 */
  media: Record<string, string>;
  files: ZipInput[];
  missing: string[];
  bytes: number;
}

/** A1 사용 미디어 모으기 계획: 고른 시퀀스가 쓰는 자산만 남긴 프로젝트와 함께 넣을 원본 파일 목록 */
export function planCollect(p: Project, o: CollectOptions): CollectPlan {
  const used = usedBy(p, o.seqIds);
  const keepSeq = new Set(o.includeUnused ? p.sequences.map((s) => s.id) : used.sequenceIds);
  const keepAsset = new Set(o.includeUnused ? p.assets.map((a) => a.id) : [...used.assetIds, ...used.rootAssetIds]);
  const assets = p.assets.filter((a) => keepAsset.has(a.id));
  // 남은 자산이 든 빈과 그 위 빈만 남긴다
  const keepBin = new Set<string>();
  const up = (id: string | null) => {
    while (id && !keepBin.has(id)) { keepBin.add(id); id = p.bins.find((b) => b.id === id)?.parentId ?? null; }
  };
  if (o.includeUnused) p.bins.forEach((b) => keepBin.add(b.id)); else assets.forEach((a) => up(a.binId));
  const m = useMedia.getState();
  const files: ZipInput[] = [];
  const media: Record<string, string> = {};
  const missing: string[] = [];
  const names = new Set<string>();
  for (const a of assets) {
    if (a.subclip) continue;
    const f = m.files[a.id];
    if (!f) { missing.push(a.name); continue; }
    const base = (a.relPath ?? a.fileName).replace(/^\/+/, '');
    let name = `media/${base}`;
    for (let i = 2; names.has(name); i++) name = `media/${base.replace(/(\.[^./]+)?$/, ` (${i})$1`)}`;
    names.add(name);
    media[a.id] = name;
    files.push({ name, data: f });
  }
  const project: Project = {
    ...structuredClone(p),
    sequences: structuredClone(p.sequences.filter((s) => keepSeq.has(s.id))),
    assets: structuredClone(assets).map((a) => (a.fileRef.type === 'handle' ? { ...a, fileRef: { type: 'input' as const } } : a)),
    bins: p.bins.filter((b) => keepBin.has(b.id)),
  };
  return { project, media, files, missing, bytes: files.reduce((n, f) => n + f.data.size, 0) };
}

/** 계획대로 묶어 내려받는다(.rea.zip). 빠진 원본이 있으면 묶지 않는다. */
export async function collectProject(o: CollectOptions, onProgress?: (done: number, total: number) => void): Promise<string | null> {
  const p = useEditor.getState().project;
  if (!p) return '열린 프로젝트가 없습니다.';
  const plan = planCollect(p, o);
  if (plan.missing.length) return `원본이 연결되지 않은 미디어가 있어 모으지 못했습니다: ${plan.missing.join(', ')}`;
  const json = JSON.stringify({ format: 'rea-editor-archive', version: 2, project: plan.project, media: plan.media }, null, 2);
  try {
    const zip = await makeZip([{ name: 'project.rea.json', data: new Blob([json], { type: 'application/json' }) }, ...plan.files], onProgress);
    downloadBlob(zip, `${fileSafe(p.name)}.rea.zip`);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : '묶지 못했습니다.';
  }
}

async function readArchive(file: File): Promise<{ project: unknown; files: Map<string, File> } | string> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const entries = await readZip(file);
    const meta = entries.get('project.rea.json');
    if (!meta) return '묶음 안에 project.rea.json이 없습니다.';
    const data = JSON.parse(await meta.text());
    if (data?.format !== 'rea-editor-archive') return '이 편집기에서 만든 묶음이 아닙니다.';
    const files = new Map<string, File>();
    for (const [assetId, path] of Object.entries((data.media ?? {}) as Record<string, string>)) {
      const b = entries.get(path);
      const a = (data.project?.assets as { id: string; fileName: string; info: { lastModified: number } }[] | undefined)?.find((x) => x.id === assetId);
      if (b && a) files.set(assetId, new File([b], a.fileName, { lastModified: a.info.lastModified }));
    }
    return { project: data.project, files };
  }
  const data = JSON.parse(await file.text());
  if (data?.format !== 'rea-editor-archive') return '이 편집기에서 내보낸 아카이브 파일이 아닙니다.';
  return { project: data.project, files: new Map() };
}

/** I5 이어 하기: 묶음 안 프로젝트가 이 컴퓨터에도 있는가, 어느 쪽이 더 최근인가 */
export interface ArchivePeek { name: string; id: string; updatedAt: number; local: { name: string; updatedAt: number } | null; mediaCount: number }

export async function peekArchive(file: File): Promise<ArchivePeek | string> {
  try {
    const r = await readArchive(file);
    if (typeof r === 'string') return r;
    const p = migrateProject(r.project);
    if (!p) return '이 편집기에서 내보낸 아카이브 파일이 아닙니다.';
    const local = (await listProjects()).find((m) => m.id === p.id) ?? null;
    return { name: p.name, id: p.id, updatedAt: p.updatedAt, local: local && { name: local.name, updatedAt: local.updatedAt }, mediaCount: r.files.size };
  } catch {
    return '파일을 읽지 못했습니다.';
  }
}

/**
 * 아카이브(.rea.json) 또는 미디어 묶음(.rea.zip)을 연다. 묶음의 미디어는 바로 연결한다.
 * mode = copy: 새 프로젝트(새 id)로 · continue(I5 이어 하기): 같은 id로 열어 다른 기기(휴대폰 등)에서 하던 작업을 잇는다.
 * 이 컴퓨터에 같은 프로젝트가 있으면 지금 것을 버전 기록에 남기고 바꾼다.
 */
export async function importArchive(file: File, mode: 'copy' | 'continue' = 'copy'): Promise<string | null> {
  try {
    const r = await readArchive(file);
    if (typeof r === 'string') return r;
    const p = migrateProject(r.project);
    if (!p) return '이 편집기에서 내보낸 아카이브 파일이 아닙니다.';
    if (mode === 'continue') {
      const local = await loadProject(p.id);
      if (local) await saveVersion(local, '이어 하기 전', useApp.getState().prefs.autosave.maxVersions);
      const next = { ...p, updatedAt: Date.now() };
      if (r.files.size) attachOnOpen(next.id, r.files);
      await flush();
      const sameOpen = useEditor.getState().project?.id === next.id;
      await saveProject(next);
      useEditor.getState().load(next);
      // 같은 프로젝트가 열려 있었으면 열기 효과가 다시 돌지 않으니 파일 연결을 직접 되살린다
      if (sameOpen) void restoreForProject(next);
      return null;
    }
    const copy = cloneProject(p, `${p.name} (가져옴)`);
    if (r.files.size) attachOnOpen(copy.id, r.files);
    await switchTo(copy);
    return null;
  } catch {
    return '파일을 읽지 못했습니다.';
  }
}

export async function saveVersionNow(label = '직접 저장') {
  const { project, markVersioned } = useEditor.getState();
  if (!project) return;
  await saveVersion(project, label, useApp.getState().prefs.autosave.maxVersions);
  markVersioned();
}
