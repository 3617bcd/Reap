import { createStore, get, set } from 'idb-keyval';
import type { Project, ProjectMeta } from '@/model/types';
import { migrateProject } from '@/model/project';

/** 프로젝트·설정은 IndexedDB에 둔다(OD-2 로컬 실행). 큰 미디어 캐시는 M1에서 OPFS를 붙인다. */
export const store = typeof indexedDB !== 'undefined' ? createStore('rea-editor', 'kv') : undefined;

/** 진행 중인 쓰기 수. 상태 표시줄의 "저장 중"이 설정·배치 쓰기까지 반영하도록 구독한다. */
let pending = 0;
const listeners = new Set<(n: number) => void>();
export function onPendingWrites(fn: (n: number) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const bump = (d: number) => {
  pending += d;
  listeners.forEach((fn) => fn(pending));
};

export const kv = {
  get: <T>(key: string) => get<T>(key, store),
  set: async (key: string, value: unknown) => {
    bump(1);
    try {
      await set(key, value, store);
    } finally {
      bump(-1);
    }
  },
};

export async function listProjects(): Promise<ProjectMeta[]> {
  return ((await kv.get<ProjectMeta[]>('projects')) ?? []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveProject(p: Project): Promise<void> {
  await kv.set(`project:${p.id}`, p);
  const list = (await kv.get<ProjectMeta[]>('projects')) ?? [];
  const meta: ProjectMeta = { id: p.id, name: p.name, updatedAt: p.updatedAt };
  const i = list.findIndex((m) => m.id === p.id);
  if (i >= 0) list[i] = meta;
  else list.push(meta);
  await kv.set('projects', list);
  await kv.set('lastProjectId', p.id);
}

export async function loadProject(id: string): Promise<Project | undefined> {
  return migrateProject(await kv.get(`project:${id}`)) ?? undefined;
}

export interface Version {
  id: string;
  at: number;
  label: string;
  project: Project;
}

export async function listVersions(projectId: string): Promise<Version[]> {
  return ((await kv.get<Version[]>(`versions:${projectId}`)) ?? []).sort((a, b) => b.at - a.at);
}

/** K5: 버전 스냅샷. maxVersions를 넘으면 가장 오래된 것부터 밀어낸다. */
export async function saveVersion(p: Project, label: string, maxVersions: number): Promise<Version> {
  const v: Version = { id: `${p.id}:${Date.now()}`, at: Date.now(), label, project: p };
  const list = [v, ...(await listVersions(p.id))].slice(0, Math.max(1, maxVersions));
  await kv.set(`versions:${p.id}`, list);
  return v;
}

/** I4 프로덕션 목록(프로젝트 묶음). 프로젝트 본문은 그대로 각자 `project:<id>`에 있다 */
export async function listProductions(): Promise<import('@/model/production').Production[]> {
  return (await kv.get<import('@/model/production').Production[]>('productions')) ?? [];
}

export async function saveProductions(list: import('@/model/production').Production[]): Promise<void> {
  await kv.set('productions', list);
}

/** I3 공용 라이브러리 항목(모든 프로젝트 공용) */
export async function listSharedLib(): Promise<import('@/model/sharedLib').LibItem[]> {
  return (await kv.get<import('@/model/sharedLib').LibItem[]>('sharedLib')) ?? [];
}

export async function saveSharedLib(list: import('@/model/sharedLib').LibItem[]): Promise<void> {
  await kv.set('sharedLib', list);
}
