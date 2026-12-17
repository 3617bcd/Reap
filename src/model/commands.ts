import type { Asset, AssetMeta, Bin, Clip, Command, LabelColor, Marker, Project, Sequence, Transform } from './types';
import { uid } from './uid';
import { makeTracks } from './project';
import * as tl from './timeline';

const touch = (p: Project): Project => ({ ...p, updatedAt: Date.now() });
const mapAssets = (p: Project, ids: string[], fn: (a: Asset) => Asset): Project => {
  const set = new Set(ids);
  return touch({ ...p, assets: p.assets.map((a) => (set.has(a.id) ? fn(a) : a)) });
};

export function renameProject(name: string): Command {
  return { label: `프로젝트 이름: ${name}`, run: (p) => touch({ ...p, name }) };
}

// ---- 빈 (A4) ----
export function addBin(name: string, parentId: string | null = null): Command {
  const id = uid();
  return { label: `빈 추가: ${name}`, run: (p) => touch({ ...p, bins: [...p.bins, { id, name, parentId, label: 'none' }] }) };
}

export function renameBin(id: string, name: string): Command {
  return { label: `빈 이름 바꾸기: ${name}`, run: (p) => touch({ ...p, bins: p.bins.map((b) => (b.id === id ? { ...b, name } : b)) }) };
}

/** 하위 빈까지 지우고, 그 안의 자산은 지운 빈의 부모로 올린다(미디어를 잃지 않게). */
export function removeBin(id: string, name: string): Command {
  return {
    label: `빈 지우기: ${name}`,
    run: (p) => {
      const target = p.bins.find((b) => b.id === id);
      if (!target) return p;
      const doomed = new Set<string>([id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const b of p.bins) if (b.parentId && doomed.has(b.parentId) && !doomed.has(b.id)) { doomed.add(b.id); grew = true; }
      }
      return touch({
        ...p,
        bins: p.bins.filter((b) => !doomed.has(b.id)),
        assets: p.assets.map((a) => (a.binId && doomed.has(a.binId) ? { ...a, binId: target.parentId } : a)),
      });
    },
  };
}

export function setLabel(target: { assets?: string[]; bins?: string[] }, label: LabelColor): Command {
  const bins = new Set(target.bins ?? []);
  return {
    label: `레이블: ${label}`,
    run: (p) => {
      const q = mapAssets(p, target.assets ?? [], (a) => ({ ...a, label }));
      return { ...q, bins: q.bins.map((b): Bin => (bins.has(b.id) ? { ...b, label } : b)) };
    },
  };
}

// ---- 자산 (A2·A6·A9) ----
export function importAssets(assets: Asset[], newBins: Bin[] = []): Command {
  return {
    label: `미디어 가져오기: ${assets.length}개`,
    run: (p) => touch({ ...p, bins: [...p.bins, ...newBins], assets: [...p.assets, ...assets] }),
  };
}

export function removeAssets(ids: string[]): Command {
  const set = new Set(ids);
  return {
    label: `미디어 지우기: ${ids.length}개`,
    run: (p) => touch({ ...p, assets: p.assets.filter((a) => !set.has(a.id) && !(a.subclip && set.has(a.subclip.parentId))) }),
  };
}

export function moveAssets(ids: string[], binId: string | null, binName: string): Command {
  return { label: `빈으로 옮기기: ${binName}`, run: (p) => mapAssets(p, ids, (a) => ({ ...a, binId })) };
}

export function renameAsset(id: string, name: string): Command {
  return { label: `이름 바꾸기: ${name}`, run: (p) => mapAssets(p, [id], (a) => ({ ...a, name })) };
}

export function updateAssetMeta(id: string, patch: Partial<AssetMeta>, what: string): Command {
  return { label: `메타데이터: ${what}`, run: (p) => mapAssets(p, [id], (a) => ({ ...a, meta: { ...a.meta, ...patch } })) };
}

export function setFreePos(id: string, pos: { x: number; y: number }): Command {
  return { label: '자유형 배치 옮기기', run: (p) => mapAssets(p, [id], (a) => ({ ...a, freePos: pos })) };
}

export function setInOut(id: string, inFrame: number | undefined, outFrame: number | undefined): Command {
  return { label: '인·아웃 지정', run: (p) => mapAssets(p, [id], (a) => ({ ...a, inFrame, outFrame })) };
}

export function createSubclip(parent: Asset, inFrame: number, outFrame: number, name: string): Command {
  const id = uid();
  const root = parent.subclip ? parent.subclip.parentId : parent.id;
  return {
    label: `서브클립 만들기: ${name}`,
    run: (p) => touch({
      ...p,
      assets: [...p.assets, {
        ...structuredClone(parent), id, name, importedAt: Date.now(), markers: [], inFrame: undefined, outFrame: undefined, freePos: undefined,
        subclip: { parentId: root, inFrame, outFrame },
      }],
    }),
  };
}

export function updateSubclip(id: string, inFrame: number, outFrame: number): Command {
  return {
    label: '서브클립 구간 조정',
    run: (p) => mapAssets(p, [id], (a) => (a.subclip ? { ...a, subclip: { ...a.subclip, inFrame, outFrame } } : a)),
  };
}

// ---- 마커 (A8) ----
export type MarkerTarget = { kind: 'asset' | 'sequence'; id: string };

function withMarkers(p: Project, t: MarkerTarget, fn: (m: Marker[]) => Marker[]): Project {
  if (t.kind === 'asset') return mapAssets(p, [t.id], (a) => ({ ...a, markers: fn(a.markers) }));
  return touch({ ...p, sequences: p.sequences.map((s): Sequence => (s.id === t.id ? { ...s, markers: fn(s.markers ?? []) } : s)) });
}

export function addMarker(t: MarkerTarget, frame: number, color: Marker['color'] = 'green'): Command {
  const m: Marker = { id: uid(), frame, durationFrames: 0, color, label: '', note: '' };
  return { label: '마커 추가', run: (p) => withMarkers(p, t, (ms) => [...ms, m].sort((a, b) => a.frame - b.frame)) };
}

export function updateMarker(t: MarkerTarget, id: string, patch: Partial<Marker>): Command {
  return { label: '마커 고치기', run: (p) => withMarkers(p, t, (ms) => ms.map((m) => (m.id === id ? { ...m, ...patch } : m))) };
}

export function removeMarker(t: MarkerTarget, id: string): Command {
  return { label: '마커 지우기', run: (p) => withMarkers(p, t, (ms) => ms.filter((m) => m.id !== id)) };
}

// ---- 시퀀스 ----
export const SEQUENCE_PRESETS = {
  '1080p30': { label: '가로 1080p 30fps', fps: 30, width: 1920, height: 1080 },
  '1080p24': { label: '가로 1080p 24fps', fps: 24, width: 1920, height: 1080 },
  vertical: { label: '세로 9:16 30fps', fps: 30, width: 1080, height: 1920 },
} as const;
export type SequencePresetId = keyof typeof SEQUENCE_PRESETS;

export function addSequence(name: string, preset: SequencePresetId, sampleRate = 48000): Command {
  const id = uid();
  const pr = SEQUENCE_PRESETS[preset];
  const seq: Sequence = {
    id, name, fps: pr.fps, width: pr.width, height: pr.height, sampleRate, tracks: makeTracks(3, 3), clips: [], markers: [],
  };
  return { label: `시퀀스 추가: ${name}`, run: (p) => touch({ ...p, sequences: [...p.sequences, seq] }) };
}

/** 시퀀스를 지우면 다른 시퀀스에 중첩된 그 시퀀스 클립도 함께 지운다. */
export function removeSequence(id: string, name: string): Command {
  return {
    label: `시퀀스 지우기: ${name}`,
    run: (p) => touch({
      ...p,
      sequences: p.sequences.filter((s) => s.id !== id).map((s) => ({ ...s, clips: s.clips.filter((c) => !(c.source.type === 'sequence' && c.source.sequenceId === id)) })),
    }),
  };
}

// ---- 타임라인 (M2) ----
const mapSeq = (p: Project, id: string, s: Sequence): Project => touch({ ...p, sequences: p.sequences.map((x) => (x.id === id ? s : x)) });

/** 시퀀스 하나를 바꾸는 명령. fn이 null을 돌려주면 아무것도 바뀌지 않는다(작업 내역에도 안 남는다). */
export function seqCmd(seqId: string, label: string, fn: (s: Sequence, ctx: tl.EditCtx, p: Project) => Sequence | null): Command {
  return {
    label,
    run: (p) => {
      const s = p.sequences.find((x) => x.id === seqId);
      if (!s) return p;
      const n = fn(s, tl.makeCtx(p, s), p);
      return n && n !== s ? mapSeq(p, seqId, n) : p;
    },
  };
}

/** 시퀀스 인·아웃 지정(undefined = 지우기). 아웃이 인보다 앞이면 반대쪽을 지운다 */
export function setSeqInOut(seqId: string, patch: { inFrame?: number | null; outFrame?: number | null }): Command {
  const what = patch.inFrame === null && patch.outFrame === null ? '시퀀스 인·아웃 지우기' : patch.inFrame !== undefined ? '시퀀스 인 지정' : '시퀀스 아웃 지정';
  return seqCmd(seqId, what, (s) => {
    let inF = patch.inFrame === null ? undefined : patch.inFrame ?? s.inFrame;
    let outF = patch.outFrame === null ? undefined : patch.outFrame ?? s.outFrame;
    if (inF !== undefined && outF !== undefined && outF < inF) {
      if (patch.inFrame !== undefined) outF = undefined; else inF = undefined;
    }
    if (inF === s.inFrame && outF === s.outFrame) return null;
    return { ...s, inFrame: inF, outFrame: outF };
  });
}

/** 시퀀스에서 렌더·내보낼 구간 [from, to): 인·아웃이 있으면 그 구간, 없으면 처음부터 끝까지 */
export function seqWorkRange(s: Sequence, useInOut = true): { from: number; to: number } {
  const end = tl.seqDuration(s);
  if (!useInOut) return { from: 0, to: end };
  const from = Math.max(0, s.inFrame ?? 0);
  const to = s.outFrame !== undefined ? s.outFrame + 1 : end;
  return { from, to: Math.max(from, to) };
}

export interface PlaceTarget { videoIndex: number; audioIndex: number; autoCreate: boolean }

/** B1·B12: 자산 여러 개를 at부터 차례로 넣는다(삽입 또는 덮어쓰기). 소리가 있는 영상은 비디오·오디오를 링크한다. */
export function placeAssets(seqId: string, assetIds: string[], at: number, mode: 'insert' | 'overwrite', target: PlaceTarget, useInOut = true): Command {
  return seqCmd(seqId, `${mode === 'insert' ? '삽입' : '덮어쓰기'}: ${assetIds.length}개`, (s, _ctx, p) => {
    let q = s;
    let t = at;
    for (const id of assetIds) {
      const a = p.assets.find((x) => x.id === id);
      if (!a) continue;
      const v = tl.ensureTrack(q, 'video', target.videoIndex, target.autoCreate);
      const au = tl.ensureTrack(v.seq, 'audio', target.audioIndex, target.autoCreate);
      q = au.seq;
      const cs = tl.clipsFromAsset(a, q, t, { video: v.trackId, audio: au.trackId }, useInOut);
      if (!cs.length) continue;
      const ctx = tl.makeCtx(p, q);
      const r = mode === 'insert' ? tl.insert(q, cs, ctx) : tl.overwrite(q, cs, ctx);
      if (!r) return null;
      q = r;
      t += Math.max(...cs.map((c) => c.duration));
    }
    return q;
  });
}

/** B7 중첩: 고른 클립(과 링크)을 새 시퀀스로 옮기고 그 자리에 중첩 시퀀스 클립을 둔다. */
export function nestClips(seqId: string, clipIds: string[], name: string): Command {
  const newId = uid();
  return {
    label: `중첩: ${name}`,
    run: (p) => {
      const s = p.sequences.find((x) => x.id === seqId);
      if (!s) return p;
      const ids = tl.linkedIds(s, clipIds);
      const picked = s.clips.filter((c) => ids.includes(c.id) && !tl.trackOf(s, c)?.locked);
      if (!picked.length) return p;
      const from = Math.min(...picked.map((c) => c.start));
      const to = Math.max(...picked.map(tl.clipEnd));
      const inner: Sequence = { ...s, id: newId, name, markers: [], clips: picked.map((c) => ({ ...c, start: c.start - from })) };
      const kinds = (k: 'video' | 'audio') => picked.filter((c) => tl.trackOf(s, c)?.kind === k);
      const lowest = (k: 'video' | 'audio') => {
        const order = tl.tracksOf(s, k).map((t) => t.id);
        return kinds(k).map((c) => c.trackId).sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
      };
      const linkId = kinds('video').length && kinds('audio').length ? uid() : undefined;
      const base = { name, source: { type: 'sequence' as const, sequenceId: newId }, start: from, duration: to - from, srcIn: 0, speed: 1, reverse: false, linkId };
      const added: Clip[] = [];
      if (kinds('video').length) added.push({ ...base, id: uid(), trackId: lowest('video') });
      if (kinds('audio').length) added.push({ ...base, id: uid(), trackId: lowest('audio') });
      const outer: Sequence = { ...s, clips: [...s.clips.filter((c) => !ids.includes(c.id)), ...added] };
      return touch({ ...p, sequences: [...p.sequences.map((x) => (x.id === seqId ? outer : x)), inner] });
    },
  };
}

/** B14: 고른 순서대로 자산을 이어 붙인 새 시퀀스. 설정은 첫 영상에 맞춘다. */
export function sequenceFromAssets(name: string, assets: Asset[], fallback: SequencePresetId, sampleRate: number): Command {
  const id = uid();
  return {
    label: `선택 순서로 시퀀스 만들기: ${assets.length}개`,
    run: (p) => {
      if (!assets.length) return p;
      const v = assets.find((a) => a.kind === 'video' && a.info.width && a.info.height);
      const pr = SEQUENCE_PRESETS[fallback];
      let s: Sequence = {
        id, name, fps: v?.info.timebase ?? pr.fps, width: v?.info.width ?? pr.width, height: v?.info.height ?? pr.height,
        sampleRate, tracks: makeTracks(3, 3), clips: [], markers: [],
      };
      const q = touch({ ...p, sequences: [...p.sequences, s] });
      let t = 0;
      for (const a of assets) {
        const cs = tl.clipsFromAsset(a, s, t, { video: tl.tracksOf(s, 'video')[0].id, audio: tl.tracksOf(s, 'audio')[0].id });
        const r = tl.overwrite(s, cs, tl.makeCtx(q, s));
        if (!r) continue;
        s = r;
        t += Math.max(...cs.map((c) => c.duration));
      }
      return { ...q, sequences: q.sequences.map((x) => (x.id === id ? s : x)) };
    },
  };
}

/** B7 시퀀스 설정. 클립이 있으면 프레임레이트는 바꾸지 않는다(프레임 위치가 달라지므로). */
export function updateSequenceSettings(seqId: string, patch: Partial<Pick<Sequence, 'name' | 'width' | 'height' | 'fps'>>): Command {
  return seqCmd(seqId, `시퀀스 설정: ${patch.name ?? ''}`.trim(), (s) => {
    const next = { ...s, ...patch };
    if (s.clips.length && patch.fps !== undefined && patch.fps !== s.fps) next.fps = s.fps;
    return next;
  });
}

/** L2: 세로 9:16 사본. 비디오 클립은 화면을 꽉 채우도록 키운다. */
export function verticalCopy(seqId: string): Command {
  const id = uid();
  return {
    label: '세로 사본 만들기',
    run: (p) => {
      const s = p.sequences.find((x) => x.id === seqId);
      if (!s) return p;
      const W = 1080;
      const H = 1920;
      const assets = new Map(p.assets.map((a) => [a.id, a]));
      const sizeOf = (c: Clip): [number, number] => {
        if (c.source.type === 'asset') {
          const a = assets.get(c.source.assetId);
          return [a?.info.width ?? s.width, a?.info.height ?? s.height];
        }
        if (c.source.type === 'sequence') {
          const n = p.sequences.find((x) => x.id === (c.source as { sequenceId: string }).sequenceId);
          return [n?.width ?? s.width, n?.height ?? s.height];
        }
        return [W, H];
      };
      const video = new Set(tl.tracksOf(s, 'video').map((t) => t.id));
      const clips = s.clips.map((c): Clip => {
        if (!video.has(c.trackId) || c.source.type === 'text' || c.source.type === 'graphic') return { ...c, id: uid() };
        const [w, h] = sizeOf(c);
        const fit = Math.min(W / w, H / h);
        const cover = Math.max(W / w, H / h);
        return { ...c, id: uid(), transform: { ...(c.transform ?? tl.defaultTransform()), scale: Math.round((cover / fit) * 1000) / 10 } };
      });
      const links = new Map<string, string>();
      for (const c of clips) if (c.linkId) c.linkId = links.get(c.linkId) ?? (links.set(c.linkId, uid()), links.get(c.linkId));
      const copy: Sequence = { ...s, id, name: `${s.name} 세로`, width: W, height: H, clips };
      return touch({ ...p, sequences: [...p.sequences, copy] });
    },
  };
}

export function addTextClip(seqId: string, trackId: string, at: number, text: string, fps: number): Command {
  return seqCmd(seqId, `텍스트 추가: ${text}`, (s, ctx) => tl.overwrite(s, [{
    id: uid(), trackId, name: text, source: { type: 'text', text, size: 96, color: '#ffffff' }, start: at, duration: fps * 5, srcIn: 0, speed: 1, reverse: false,
  }], ctx));
}

export function transformClips(seqId: string, clipIds: string[], patch: Partial<Transform> | null): Command {
  return seqCmd(seqId, patch ? '변형' : '변형 초기화', (s) => tl.setTransform(s, clipIds, patch));
}

/** K5: 저장된 버전으로 되돌린다. 이것도 명령이라 다시 되돌릴 수 있다. */
export function restoreVersion(snapshot: Project, label: string): Command {
  return { label: `버전 복원: ${label}`, run: (p) => ({ ...snapshot, id: p.id, updatedAt: Date.now() }) };
}
