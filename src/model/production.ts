/**
 * I4 프로덕션: 여러 프로젝트(에피소드·장편의 릴)를 한 묶음으로 관리한다. 프로젝트 하나는 프로덕션 하나에만 든다.
 * 같은 프로덕션 안에서는 다른 프로젝트의 시퀀스를 가져올 수 있고, 자산은 같은 id로 들어와 원본 연결(파일 핸들)을 함께 쓴다
 * (미디어를 다시 가져오거나 복사하지 않는다). 순수 함수, 저장은 `storage/db.ts`.
 */
import type { Asset, Bin, Clip, Command, Project, Sequence } from './types';
import { uid } from './uid';
import { usedBy } from './usage';

export interface Production {
  id: string;
  name: string;
  projectIds: string[];
  createdAt: number;
  updatedAt: number;
}

export function createProduction(name: string): Production {
  const now = Date.now();
  return { id: uid(), name: name.trim() || '새 프로덕션', projectIds: [], createdAt: now, updatedAt: now };
}

const edit = (list: Production[], id: string, fn: (p: Production) => Production) =>
  list.map((p) => (p.id === id ? { ...fn(p), updatedAt: Date.now() } : p));

/** 프로젝트를 프로덕션 끝에 넣는다. 다른 프로덕션에 있었으면 거기서 뺀다 */
export function addProject(list: Production[], prodId: string, projectId: string): Production[] {
  const out = list.map((p) => (p.id !== prodId && p.projectIds.includes(projectId) ? { ...p, projectIds: p.projectIds.filter((x) => x !== projectId), updatedAt: Date.now() } : p));
  return edit(out, prodId, (p) => (p.projectIds.includes(projectId) ? p : { ...p, projectIds: [...p.projectIds, projectId] }));
}

export const removeProject = (list: Production[], prodId: string, projectId: string) =>
  edit(list, prodId, (p) => ({ ...p, projectIds: p.projectIds.filter((x) => x !== projectId) }));

export function moveProject(list: Production[], prodId: string, projectId: string, dir: -1 | 1): Production[] {
  return edit(list, prodId, (p) => {
    const i = p.projectIds.indexOf(projectId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= p.projectIds.length) return p;
    const ids = [...p.projectIds];
    [ids[i], ids[j]] = [ids[j], ids[i]];
    return { ...p, projectIds: ids };
  });
}

export const renameProduction = (list: Production[], prodId: string, name: string) => edit(list, prodId, (p) => ({ ...p, name: name.trim() || p.name }));

export const productionOf = (list: Production[], projectId: string | undefined) =>
  projectId ? list.find((p) => p.projectIds.includes(projectId)) ?? null : null;

/** 지운 프로젝트 id를 모든 프로덕션에서 뺀다 */
export const pruneMissing = (list: Production[], existing: Set<string>) =>
  list.map((p) => (p.projectIds.every((x) => existing.has(x)) ? p : { ...p, projectIds: p.projectIds.filter((x) => existing.has(x)) }));

/**
 * 다른 프로젝트의 시퀀스(와 그 안에 중첩된 시퀀스)를 이 프로젝트로 가져온다.
 * 시퀀스·클립·트랙은 새 id(중첩 참조도 바꾼다), 자산은 같은 id로 넣되 이미 있으면 그대로 쓴다.
 * 새로 들어온 자산은 "<원래 프로젝트> 에서" 빈에 모은다. 되돌리기 한 번으로 전부 돌아간다.
 */
export function importSequence(source: Project, seqId: string): Command {
  const root = source.sequences.find((s) => s.id === seqId);
  return {
    label: `시퀀스 가져오기: ${source.name} / ${root?.name ?? ''}`,
    run: (target) => {
      if (!root) return target;
      const used = usedBy(source, [seqId]);
      const assetIds = new Set([...used.assetIds, ...used.rootAssetIds]);
      const seqMap = new Map(used.sequenceIds.map((id) => [id, uid()]));
      const have = new Set(target.assets.map((a) => a.id));
      const newAssets: Asset[] = source.assets.filter((a) => assetIds.has(a.id) && !have.has(a.id)).map((a) => structuredClone(a));
      let bins: Bin[] = target.bins;
      if (newAssets.length) {
        const bin: Bin = { id: uid(), name: `${source.name} 에서`, parentId: null };
        bins = [...target.bins, bin];
        newAssets.forEach((a) => { a.binId = bin.id; });
      }
      const cloneSeq = (s: Sequence): Sequence => {
        const trackMap = new Map(s.tracks.map((t) => [t.id, uid()]));
        const linkMap = new Map<string, string>();
        const clip = (c: Clip): Clip => {
          const n: Clip = { ...structuredClone(c), id: uid(), trackId: trackMap.get(c.trackId) ?? c.trackId };
          if (c.linkId) { if (!linkMap.has(c.linkId)) linkMap.set(c.linkId, uid()); n.linkId = linkMap.get(c.linkId); }
          if (n.source.type === 'sequence') n.source = { ...n.source, sequenceId: seqMap.get(n.source.sequenceId) ?? n.source.sequenceId };
          return n;
        };
        return {
          ...structuredClone(s),
          id: seqMap.get(s.id)!,
          name: s.id === seqId && target.sequences.some((x) => x.name === s.name) ? `${s.name} (${source.name})` : s.name,
          tracks: s.tracks.map((t) => ({ ...t, id: trackMap.get(t.id)! })),
          clips: s.clips.map(clip),
          markers: (s.markers ?? []).map((m) => ({ ...m, id: uid() })),
          multicam: s.multicam && { ...s.multicam, angles: s.multicam.angles.map((a) => ({ ...a, video: trackMap.get(a.video) ?? a.video, audio: a.audio && (trackMap.get(a.audio) ?? a.audio) })) },
        };
      };
      // 중첩된 것 먼저, 가져온 시퀀스는 맨 끝(목록에서 찾기 쉽게)
      const seqs = used.sequenceIds.filter((id) => id !== seqId).concat(seqId).map((id) => cloneSeq(source.sequences.find((s) => s.id === id)!));
      return { ...target, updatedAt: Date.now(), bins, assets: [...target.assets, ...newAssets], sequences: [...target.sequences, ...seqs] };
    },
  };
}
