/** I4 프로덕션 목록 상태와 동작(목록은 IndexedDB `productions`) */
import { create } from 'zustand';
import * as pr from '@/model/production';
import { listProductions, listProjects, loadProject, saveProductions } from '@/storage/db';
import { useEditor } from '@/model/store';
import { openProject } from './projectActions';

export const useProductions = create<{ list: pr.Production[]; loaded: boolean }>(() => ({ list: [], loaded: false }));

let loading: Promise<void> | null = null;
/** 처음 한 번만 읽는다(여러 곳에서 불러도 같은 읽기를 기다린다. 읽는 사이 바뀐 목록을 덮지 않게) */
export function loadProductions(): Promise<void> {
  if (useProductions.getState().loaded) return Promise.resolve();
  loading ??= (async () => {
    const existing = new Set((await listProjects()).map((m) => m.id));
    const list = pr.pruneMissing(await listProductions(), existing);
    useProductions.setState({ list, loaded: true });
  })();
  return loading;
}

async function update(fn: (l: pr.Production[]) => pr.Production[]) {
  await loadProductions();
  const list = fn(useProductions.getState().list);
  useProductions.setState({ list });
  await saveProductions(list);
}

export const createProduction = (name: string) => update((l) => [...l, pr.createProduction(name)]);
export const addToProduction = (prodId: string, projectId: string) => update((l) => pr.addProject(l, prodId, projectId));
export const removeFromProduction = (prodId: string, projectId: string) => update((l) => pr.removeProject(l, prodId, projectId));
export const moveInProduction = (prodId: string, projectId: string, dir: -1 | 1) => update((l) => pr.moveProject(l, prodId, projectId, dir));
export const renameProduction = (prodId: string, name: string) => update((l) => pr.renameProduction(l, prodId, name));
/** 프로덕션만 지운다(안의 프로젝트는 그대로 남는다) */
export const dissolveProduction = (prodId: string) => update((l) => l.filter((p) => p.id !== prodId));

export const openFromProduction = (projectId: string) => openProject(projectId);

/** 같은 프로덕션 다른 프로젝트의 시퀀스를 지금 프로젝트로 가져온다 */
export async function importSequenceFrom(projectId: string, seqId: string): Promise<string> {
  const src = await loadProject(projectId);
  const cur = useEditor.getState().project;
  if (!src || !cur) return '프로젝트를 찾지 못했습니다.';
  if (src.id === cur.id) return '지금 연 프로젝트입니다.';
  const before = cur;
  useEditor.getState().exec(pr.importSequence(src, seqId));
  const after = useEditor.getState().project;
  if (after === before) return useEditor.getState().readOnly ?? '가져오지 못했습니다.';
  const added = after!.assets.length - before.assets.length;
  return `"${src.name}"에서 시퀀스를 가져왔습니다${added ? `(새 자산 ${added}개, 원본 연결은 같이 씀)` : ''}.`;
}
