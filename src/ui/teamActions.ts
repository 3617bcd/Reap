/**
 * I1 팀 프로젝트 흐름: 공유하기 · 팀 폴더 열기 · 편집 시작(잠금) · 올리기 · 편집 끝내기 · 새 버전 받기.
 * 연결된 프로젝트는 몇 초마다 폴더를 보고, 내가 잠금을 갖지 않았으면 읽기 전용으로 두고 새 버전을 바로 받는다.
 */
import { create } from 'zustand';
import { useEditor } from '@/model/store';
import { kv, saveProject, saveVersion } from '@/storage/db';
import { migrateProject } from '@/model/project';
import * as tm from '@/model/team';
import { fromHandle, pickTeamDir, readJson, testDir, type TeamDir } from '@/storage/teamFolder';
import { uid } from '@/model/uid';
import { useApp } from './appStore';

interface Link { projectId: string; baseVersion: number; dirName: string }

interface TeamUi {
  user: string;
  link: Link | null;
  lock: tm.TeamLock | null;
  state: tm.LockState | null;
  folderVersion: number;
  busy: boolean;
  message: string | null;
  error: string | null;
}

export const useTeam = create<TeamUi>(() => ({ user: '', link: null, lock: null, state: null, folderVersion: 0, busy: false, message: null, error: null }));

/** 탭마다 다르다: 같은 사람이 탭 두 개를 열어도 잠금은 하나만 갖는다 */
const SESSION = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : uid();
let dir: TeamDir | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let lastBeat = 0;

const ed = () => useEditor.getState();
const set = (p: Partial<TeamUi>) => useTeam.setState(p);
export const POLL_MS = 2000;

export async function loadTeamUser() {
  set({ user: (await kv.get<string>('team:user')) ?? '' });
}
export async function setTeamUser(name: string) {
  set({ user: name });
  await kv.set('team:user', name.trim());
}
const me = () => useTeam.getState().user.trim() || '이름 없음';

async function storeLink(link: Link, handle?: FileSystemDirectoryHandle) {
  await kv.set(`team:link:${link.projectId}`, link);
  if (handle) await kv.set(`team:dir:${link.projectId}`, handle);
}

function applyReadOnly() {
  const { link, state, lock } = useTeam.getState();
  if (!link || ed().project?.id !== link.projectId) { ed().setReadOnly(null); return; }
  ed().setReadOnly(state === 'mine' ? null : state === 'other' ? `${lock?.user} 님이 편집 중이라 읽기 전용입니다.` : '팀 프로젝트입니다. 고치려면 "편집 시작"을 누르세요.');
}

async function loadFromFolder(f: tm.TeamFile, keepVersionOf?: string) {
  const p = migrateProject(f.project);
  if (!p) throw new Error('팀 파일의 프로젝트를 읽지 못했습니다.');
  // 받기 전 내 것을 버전으로 남긴다(되돌아갈 길)
  const cur = ed().project;
  if (keepVersionOf && cur?.id === keepVersionOf) await saveVersion(cur, `팀 v${f.version} 받기 전`, useApp.getState().prefs.autosave.maxVersions);
  await saveProject(p);
  ed().load(p);
}

/** 폴더를 한 번 읽어 잠금·버전을 갱신한다. 읽기 전용이면 새 버전을 바로 받는다 */
export async function poll() {
  const { link } = useTeam.getState();
  if (!link || !dir) return;
  const lock = tm.parseLock(await readJson(dir, tm.LOCK_FILE));
  const file = tm.parseTeamFile(await readJson(dir, tm.TEAM_FILE));
  const state = tm.lockState(lock, SESSION);
  set({ lock, state, folderVersion: file?.version ?? 0 });
  if (file && file.version > link.baseVersion && state !== 'mine') {
    await loadFromFolder(file);
    const next = { ...link, baseVersion: file.version };
    set({ link: next, message: `${file.savedBy} 님이 올린 v${file.version}을 받았습니다.` });
    await storeLink(next);
  }
  if (state === 'mine' && Date.now() - lastBeat > tm.HEARTBEAT_MS && lock) {
    lastBeat = Date.now();
    await dir.write(tm.LOCK_FILE, JSON.stringify({ ...lock, heartbeat: lastBeat }));
  }
  applyReadOnly();
}

function startPolling() {
  if (timer) clearInterval(timer);
  timer = setInterval(() => void poll().catch(() => {}), POLL_MS);
}

function stopPolling() {
  if (timer) clearInterval(timer);
  timer = null;
}

async function guard(fn: () => Promise<string | void>) {
  set({ busy: true, error: null, message: null });
  try {
    const msg = await fn();
    if (msg) set({ message: msg });
  } catch (e) {
    set({ error: e instanceof Error ? e.message : String(e) });
  } finally {
    set({ busy: false });
  }
}

/** 지금 프로젝트를 고른 팀 폴더에 올리고 잠금을 갖는다 */
export const shareToFolder = () => guard(async () => {
  const p = ed().project;
  if (!p) return;
  const picked = await pickTeamDir();
  if (!picked) throw new Error('폴더를 고르지 않았습니다(이 브라우저가 폴더 고르기를 지원해야 합니다).');
  const d = picked.dir;
  if (d.ensure && !(await d.ensure())) throw new Error('폴더에 쓸 권한이 없습니다.');
  const existing = tm.parseTeamFile(await readJson(d, tm.TEAM_FILE));
  if (existing) throw new Error(`이 폴더에는 이미 팀 프로젝트 "${existing.project.name}"가 있습니다. "팀 폴더 열기"를 쓰세요.`);
  await d.write(tm.TEAM_FILE, JSON.stringify(tm.makeTeamFile(p, 1, me())));
  lastBeat = Date.now();
  await d.write(tm.LOCK_FILE, JSON.stringify(tm.makeLock(me(), SESSION, lastBeat)));
  await storeLink({ projectId: p.id, baseVersion: 1, dirName: d.name }, picked.handle);
  await attachTeamFor(p.id, d);
  return `"${d.name}" 폴더에 v1으로 올렸습니다. 지금 편집 잠금을 갖고 있습니다.`;
});

/** 팀 폴더의 프로젝트를 이 컴퓨터로 가져와 연결한다(읽기 전용으로 시작) */
export const openFromFolder = () => guard(async () => {
  const picked = await pickTeamDir();
  if (!picked) throw new Error('폴더를 고르지 않았습니다.');
  const d = picked.dir;
  const file = tm.parseTeamFile(await readJson(d, tm.TEAM_FILE));
  if (!file) throw new Error('이 폴더에 팀 프로젝트 파일(project.rea-team.json)이 없습니다.');
  await flushSave();
  await storeLink({ projectId: file.project.id, baseVersion: file.version, dirName: d.name }, picked.handle);
  await loadFromFolder(file);
  await attachTeamFor(file.project.id, d);
  return `팀 프로젝트 "${file.project.name}" v${file.version}을 열었습니다.`;
});

async function flushSave() {
  const { project, dirty, markSaved } = ed();
  if (project && dirty) { await saveProject(project); markSaved(); }
}

/** 편집 시작: 잠금이 비었거나 버려졌으면 가져온다. 폴더가 더 새 버전이면 먼저 받는다 */
export const checkOut = () => guard(async () => {
  if (!dir) return;
  await poll();
  const { state, lock } = useTeam.getState();
  if (state === 'mine') return '이미 편집 중입니다.';
  if (state === 'other') throw new Error(`${lock?.user} 님이 편집 중입니다. 끝나면 다시 누르세요.`);
  lastBeat = Date.now();
  const mine = tm.makeLock(me(), SESSION, lastBeat);
  await dir.write(tm.LOCK_FILE, JSON.stringify(mine));
  // 같은 순간 다른 사람이 썼는지 다시 읽어 확인한다
  const back = tm.parseLock(await readJson(dir, tm.LOCK_FILE));
  if (back?.session !== SESSION) { await poll(); throw new Error(`${back?.user ?? '다른 사람'} 님이 먼저 편집을 시작했습니다.`); }
  await poll();
  return state === 'stale' ? `버려진 잠금(${lock?.user})을 넘겨받아 편집을 시작합니다.` : '편집을 시작합니다. 다른 사람은 읽기 전용으로 봅니다.';
});

/** 올리기: 폴더 파일을 다음 버전으로 쓴다. release면 잠금도 푼다 */
export const checkIn = (release: boolean) => guard(async () => {
  const p = ed().project;
  const { link } = useTeam.getState();
  if (!dir || !link || !p) return;
  const lock = tm.parseLock(await readJson(dir, tm.LOCK_FILE));
  const file = tm.parseTeamFile(await readJson(dir, tm.TEAM_FILE));
  const r = tm.canCheckIn(lock, SESSION, link.baseVersion, file?.version ?? 0);
  if (!r.ok) throw new Error(r.reason);
  await dir.write(tm.TEAM_FILE, JSON.stringify(tm.makeTeamFile(p, r.version, me())));
  const next = { ...link, baseVersion: r.version };
  set({ link: next });
  await storeLink(next);
  if (release) await dir.remove(tm.LOCK_FILE);
  await poll();
  return release ? `v${r.version}을 올리고 편집을 끝냈습니다.` : `v${r.version}을 올렸습니다. 편집은 계속합니다.`;
});

/** 연결 끊기: 이 컴퓨터의 프로젝트는 남고 폴더와의 연결만 푼다(잠금이 내 것이면 푼다) */
export const unlink = () => guard(async () => {
  const { link, state } = useTeam.getState();
  if (!link) return;
  if (dir && state === 'mine') await dir.remove(tm.LOCK_FILE);
  await kv.set(`team:link:${link.projectId}`, null);
  dir = null;
  stopPolling();
  set({ link: null, lock: null, state: null, folderVersion: 0 });
  ed().setReadOnly(null);
  return '팀 폴더와의 연결을 끊었습니다. 이 프로젝트는 이제 혼자 쓰는 프로젝트입니다.';
});

/** 프로젝트가 바뀔 때(열기·새로고침) 그 프로젝트의 팀 연결을 되살린다 */
let attachSeq = 0;
export async function attachTeamFor(projectId: string | undefined, picked?: TeamDir) {
  const my = ++attachSeq;
  stopPolling();
  dir = null;
  set({ link: null, lock: null, state: null, folderVersion: 0 });
  ed().setReadOnly(null);
  if (!projectId) return;
  const link = await kv.get<Link | null>(`team:link:${projectId}`);
  if (!link || my !== attachSeq) return;
  const t = picked ?? testDir();
  if (t) dir = t;
  else {
    const h = await kv.get<FileSystemDirectoryHandle>(`team:dir:${projectId}`);
    if (h) dir = fromHandle(h);
  }
  set({ link });
  if (!dir) { ed().setReadOnly('팀 폴더를 찾지 못했습니다. "팀 프로젝트" 창에서 다시 여세요.'); return; }
  if (my !== attachSeq) return;
  try { await poll(); } catch { ed().setReadOnly('팀 폴더를 읽지 못했습니다(권한이 필요할 수 있습니다).'); }
  if (my === attachSeq) startPolling();
}
