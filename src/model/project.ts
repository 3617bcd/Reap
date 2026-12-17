import type { Project, Sequence, Track } from './types';
import { uid } from './uid';

export function createProject(name: string): Project {
  const now = Date.now();
  return { schema: 3, id: uid(), name, createdAt: now, updatedAt: now, bins: [], sequences: [], assets: [] };
}

/** 새 id로 복사한다. 빈·시퀀스·자산 구조는 그대로 둔다(파일 연결은 자산 id 기준이라 다시 연결이 필요할 수 있다). */
export function cloneProject(p: Project, name: string): Project {
  const now = Date.now();
  return { ...structuredClone(p), id: uid(), name, createdAt: now, updatedAt: now };
}

export function makeTracks(video: number, audio: number): Track[] {
  return [
    ...Array.from({ length: video }, (_, i): Track => ({ id: uid(), kind: 'video', name: `V${i + 1}`, locked: false, hidden: false })),
    ...Array.from({ length: audio }, (_, i): Track => ({ id: uid(), kind: 'audio', name: `A${i + 1}`, locked: false, hidden: false })),
  ];
}

/** schema 2 시퀀스는 트랙 개수만 있었다. 같은 개수의 빈 트랙으로 바꾼다. */
function migrateSequence(s: Record<string, unknown>): Sequence {
  if (Array.isArray(s.tracks) && Array.isArray(s.clips)) return s as unknown as Sequence;
  const { videoTracks, audioTracks, durationFrames: _d, ...rest } = s as Record<string, unknown> & { videoTracks?: number; audioTracks?: number; durationFrames?: number };
  void _d;
  return { ...(rest as unknown as Sequence), tracks: makeTracks(videoTracks ?? 3, audioTracks ?? 3), clips: [] };
}

/** 저장본을 현재 스키마로 맞춘다. schema 1(M0)에는 자산이, schema 2(M1)에는 트랙·클립이 없었다. */
export function migrateProject(raw: unknown): Project | null {
  const p = raw as Record<string, unknown>;
  if (!p || typeof p.id !== 'string' || typeof p.name !== 'string' || !Array.isArray(p.bins) || !Array.isArray(p.sequences)) return null;
  let q = p;
  if (q.schema === 1) {
    const { mediaIds: _drop, ...rest } = q as Record<string, unknown> & { mediaIds?: unknown };
    void _drop;
    q = { ...rest, schema: 2, assets: [] };
  }
  if (q.schema === 2 && Array.isArray(q.assets)) {
    q = { ...q, schema: 3, sequences: (q.sequences as Record<string, unknown>[]).map(migrateSequence) };
  }
  if (q.schema === 3 && Array.isArray(q.assets)) return q as unknown as Project;
  return null;
}

export const isProject = (x: unknown): boolean => migrateProject(x) !== null;
