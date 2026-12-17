/**
 * I1 팀 프로젝트(잠금 기반, OD-2 서버 없음). 공유 폴더(동기화 폴더·NAS 등) 하나에 프로젝트 파일과 잠금 파일을 둔다.
 * 잠금을 가진 한 사람만 고치고, 나머지는 읽기 전용으로 보면서 올라온 새 버전을 받는다. 실시간 동시 편집은 하지 않는다(brief △).
 * 순수 함수. 폴더 읽기·쓰기는 `storage/teamFolder.ts`, 화면 흐름은 `ui/teamActions.ts`.
 */
import type { Project } from './types';

export const TEAM_FILE = 'project.rea-team.json';
export const LOCK_FILE = 'edit.lock.json';
/** 잠금을 가진 쪽은 이 간격으로 잠금 파일을 다시 쓴다(살아 있음 표시) */
export const HEARTBEAT_MS = 20_000;
/** 이보다 오래 다시 쓰지 않은 잠금은 버려진 것으로 보고 가져올 수 있다 */
export const STALE_MS = 120_000;

export interface TeamLock { user: string; session: string; at: number; heartbeat: number }

export interface TeamFile {
  format: 'rea-team';
  version: number;
  savedBy: string;
  savedAt: number;
  project: Project;
}

export type LockState = 'free' | 'mine' | 'other' | 'stale';

export function lockState(lock: TeamLock | null, session: string, now = Date.now()): LockState {
  if (!lock) return 'free';
  if (lock.session === session) return 'mine';
  return now - lock.heartbeat > STALE_MS ? 'stale' : 'other';
}

export function parseTeamFile(raw: unknown): TeamFile | null {
  const t = raw as Partial<TeamFile>;
  if (t?.format !== 'rea-team' || !Number.isInteger(t.version) || !t.project || typeof t.project !== 'object') return null;
  return t as TeamFile;
}

export function parseLock(raw: unknown): TeamLock | null {
  const l = raw as Partial<TeamLock>;
  if (!l || typeof l.session !== 'string' || typeof l.user !== 'string' || !Number.isFinite(l.heartbeat)) return null;
  return l as TeamLock;
}

export const makeLock = (user: string, session: string, now = Date.now()): TeamLock => ({ user, session, at: now, heartbeat: now });

export const makeTeamFile = (project: Project, version: number, user: string, now = Date.now()): TeamFile =>
  ({ format: 'rea-team', version, savedBy: user, savedAt: now, project });

export type CheckIn = { ok: true; version: number } | { ok: false; reason: string };

/** 올리기 판정: 잠금이 내 것이고, 내가 받은 뒤로 폴더 버전이 그대로여야 한다 */
export function canCheckIn(lock: TeamLock | null, session: string, baseVersion: number, folderVersion: number, now = Date.now()): CheckIn {
  const st = lockState(lock, session, now);
  if (st !== 'mine') return { ok: false, reason: st === 'other' ? `${lock!.user} 님이 편집 중입니다.` : '편집 잠금이 없습니다. 먼저 편집을 시작하세요.' };
  if (folderVersion !== baseVersion) return { ok: false, reason: `폴더에 더 새 버전(${folderVersion})이 있습니다. 받은 버전은 ${baseVersion}입니다.` };
  return { ok: true, version: baseVersion + 1 };
}

/** 상태 표시줄 문구 */
export function teamLabel(st: LockState, lock: TeamLock | null, version: number): string {
  if (st === 'mine') return `팀 v${version} · 내가 편집 중`;
  if (st === 'other') return `팀 v${version} · 읽기 전용(${lock?.user} 님 편집 중)`;
  if (st === 'stale') return `팀 v${version} · 읽기 전용(버려진 잠금: ${lock?.user})`;
  return `팀 v${version} · 읽기 전용(편집 시작 가능)`;
}
