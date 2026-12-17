/**
 * M8 명령(모두 명령 버스를 지난다): 화면 분석 저장, 장면 전환으로 자르기·서브클립·마커(B9),
 * 빈 정리·마커 일괄·러프컷(J3 어시스턴트 도구), 클립 원본 바꾸기(F8 음성 향상).
 */
import type { Asset, AssetAnalysis, Bin, Clip, Command, LabelColor, Marker, Project, Sequence } from './types';
import { uid } from './uid';
import { makeTracks } from './project';
import * as tl from './timeline';
import { SEQUENCE_PRESETS, type SequencePresetId } from './commands';

const touch = (p: Project): Project => ({ ...p, updatedAt: Date.now() });
const mapSeq = (p: Project, id: string, fn: (s: Sequence) => Sequence | null): Project => {
  const s = p.sequences.find((x) => x.id === id);
  const n = s && fn(s);
  return n ? touch({ ...p, sequences: p.sequences.map((x) => (x.id === id ? n : x)) }) : p;
};

export function setAnalysis(assetId: string, a: AssetAnalysis | undefined): Command {
  return { label: '화면 분석', run: (p) => touch({ ...p, assets: p.assets.map((x) => (x.id === assetId ? { ...x, analysis: a } : x)) }) };
}

/** 컷(자산 프레임)을 클립 안 시퀀스 프레임으로. 클립에 보이는 컷만, 클립 시작 프레임은 뺀다 */
export function cutsInClip(c: Clip, cuts: number[], ctx: tl.EditCtx): number[] {
  const out: number[] = [];
  let prev = tl.srcFrameAt(c, c.start, ctx);
  for (let t = c.start + 1; t < c.start + c.duration; t++) {
    const f = tl.srcFrameAt(c, t, ctx);
    // 이 프레임에서 원본이 컷을 넘어갔으면(앞뒤 어느 방향이든) 여기서 자른다
    if (cuts.some((k) => (prev < k && f >= k) || (prev >= k && f < k))) out.push(t);
    prev = f;
  }
  return out;
}

/** B9: 고른 클립(링크 짝 포함)을 그 원본의 장면 전환에서 자른다 */
export function splitClipsAtCuts(seqId: string, clipIds: string[], cutsOf: (assetId: string) => number[] | undefined): Command {
  return {
    label: '장면 전환에서 자르기',
    run: (p) => mapSeq(p, seqId, (s0) => {
      const ctx = tl.makeCtx(p, s0);
      let s = s0;
      let changed = false;
      for (const id of clipIds) {
        const c = s0.clips.find((x) => x.id === id);
        if (!c || c.source.type !== 'asset') continue;
        const cuts = cutsOf(c.source.assetId);
        if (!cuts?.length) continue;
        const at = cutsInClip(c, cuts, ctx);
        for (const t of at) {
          // 앞서 자른 뒤에는 클립 id가 바뀌므로, 같은 트랙에서 그 시각을 덮는 클립을 찾아 자른다
          const target = s.clips.find((x) => x.trackId === c.trackId && x.start < t && tl.clipEnd(x) > t);
          if (!target) continue;
          const r = tl.razor(s, t, ctx, { clipId: target.id });
          if (r) { s = r; changed = true; }
        }
      }
      return changed ? s : null;
    }),
  };
}

/** B9: 장면마다 서브클립(같은 빈) */
export function subclipsFromCuts(a: Asset, cuts: number[]): Command {
  const scenes = [0, ...cuts.filter((c) => c > 0 && c < a.info.durationFrames), a.info.durationFrames];
  const made: Asset[] = [];
  for (let i = 0; i + 1 < scenes.length; i++) {
    made.push({
      ...a, id: uid(), name: `${a.name} 장면 ${i + 1}`, importedAt: Date.now() + i, markers: [], inFrame: undefined, outFrame: undefined, freePos: undefined,
      transcript: undefined, analysis: undefined, subclip: { parentId: a.id, inFrame: scenes[i], outFrame: scenes[i + 1] - 1 },
    });
  }
  return { label: `장면별 서브클립: ${made.length}개`, run: (p) => touch({ ...p, assets: [...p.assets, ...made] }) };
}

/** B9: 장면이 시작하는 곳마다 자산 마커(이미 같은 프레임에 있으면 건너뜀) */
export function markersFromCuts(assetId: string, cuts: number[]): Command {
  return {
    label: `장면 마커: ${cuts.length}개`,
    run: (p) => touch({
      ...p,
      assets: p.assets.map((a) => {
        if (a.id !== assetId) return a;
        const have = new Set(a.markers.map((m) => m.frame));
        const add: Marker[] = cuts.filter((f) => !have.has(f)).map((f, i) => ({ id: uid(), frame: f, durationFrames: 0, color: 'yellow' as LabelColor, label: `장면 ${i + 2}`, note: '장면 전환' }));
        return { ...a, markers: [...a.markers, ...add].sort((x, y) => x.frame - y.frame) };
      }),
    }),
  };
}

// ---------- J3 어시스턴트 도구가 쓰는 명령 ----------

export type BinKey = 'scene' | 'shot' | 'kind' | 'label';
const KIND_KO = { video: '영상', audio: '소리', image: '그림' } as const;
const LABEL_KO: Record<string, string> = { red: '빨강', orange: '주황', yellow: '노랑', green: '초록', cyan: '청록', blue: '파랑', violet: '보라', pink: '분홍' };

/** 이름에서 장면 번호(S01·sc2·scene_3·씬4·장면5) */
export function sceneFromName(name: string): number | null {
  const m = name.match(/(?:^|[^a-z0-9])(?:scene|sc|s|씬|장면)[\s_-]*0*(\d{1,3})(?![0-9])/i);
  return m ? Number(m[1]) : null;
}
const SHOTS: [RegExp, string][] = [[/(wide|와이드|ws|풀샷|full)/i, '와이드'], [/(close|클로즈|cu|접사)/i, '클로즈업'], [/(medium|미디엄|ms|바스트)/i, '미디엄']];

export function binKeyOf(a: Asset, by: BinKey): string | null {
  switch (by) {
    case 'scene': {
      if (a.meta.scene.trim()) return `장면 ${a.meta.scene.trim().replace(/^장면\s*/, '')}`;
      const n = sceneFromName(a.name);
      return n !== null ? `장면 ${n}` : null;
    }
    case 'shot': {
      if (a.meta.shot.trim()) return a.meta.shot.trim();
      const s = SHOTS.find(([re]) => re.test(a.name));
      return s ? s[1] : null;
    }
    case 'kind': return KIND_KO[a.kind];
    case 'label': return a.label !== 'none' ? LABEL_KO[a.label] ?? a.label : null;
  }
}

/** 기준별로 빈을 만들고(같은 이름 빈이 있으면 그대로 씀) 자산을 옮긴다. 기준 값이 없는 자산은 그대로 */
export function organizeBins(by: BinKey, parentId: string | null = null): { cmd: Command; preview: (p: Project) => { bins: Record<string, number>; skipped: number } } {
  const plan = (p: Project) => {
    const groups = new Map<string, string[]>();
    let skipped = 0;
    for (const a of p.assets) {
      const k = binKeyOf(a, by);
      if (!k) { skipped++; continue; }
      groups.set(k, [...(groups.get(k) ?? []), a.id]);
    }
    return { groups, skipped };
  };
  const ids = new Map<string, string>();
  return {
    preview: (p) => {
      const { groups, skipped } = plan(p);
      return { bins: Object.fromEntries([...groups].map(([k, v]) => [k, v.length])), skipped };
    },
    cmd: {
      label: `빈 정리(${by === 'scene' ? '장면' : by === 'shot' ? '샷' : by === 'kind' ? '종류' : '레이블'}별)`,
      run: (p) => {
        const { groups } = plan(p);
        if (!groups.size) return p;
        const bins: Bin[] = [...p.bins];
        const where = new Map<string, string>();
        const sorted = [...groups.keys()].sort((x, y) => x.localeCompare(y, 'ko', { numeric: true }));
        for (const k of sorted) {
          let b = bins.find((x) => x.name === k && x.parentId === parentId);
          if (!b) {
            if (!ids.has(k)) ids.set(k, uid());
            b = { id: ids.get(k)!, name: k, parentId, label: 'none' };
            bins.push(b);
          }
          for (const id of groups.get(k)!) where.set(id, b.id);
        }
        return touch({ ...p, bins, assets: p.assets.map((a) => (where.has(a.id) ? { ...a, binId: where.get(a.id)! } : a)) });
      },
    },
  };
}

export type MarkerMode = 'playhead' | 'interval' | 'scene_cuts' | 'clip_starts';

/** 시퀀스 마커 일괄(같은 프레임에 이미 있으면 건너뜀) */
export function addSeqMarkers(seqId: string, frames: number[], label: string, color: LabelColor): Command {
  return {
    label: `마커 ${frames.length}개 추가`,
    run: (p) => mapSeq(p, seqId, (s) => {
      const have = new Set((s.markers ?? []).map((m) => m.frame));
      const add = [...new Set(frames)].filter((f) => f >= 0 && !have.has(f)).map((f, i): Marker => ({ id: uid(), frame: f, durationFrames: 0, color, label: label.replace('{n}', String(i + 1)), note: '' }));
      if (!add.length) return null;
      return { ...s, markers: [...(s.markers ?? []), ...add].sort((a, b) => a.frame - b.frame) };
    }),
  };
}

/** 마커를 놓을 프레임 계산 */
export function markerFrames(p: Project, s: Sequence, mode: MarkerMode, o: { playhead: number; seconds?: number }): number[] {
  const dur = tl.seqDuration(s);
  if (mode === 'playhead') return [o.playhead];
  if (mode === 'interval') {
    const step = Math.max(1, Math.round((o.seconds ?? 10) * s.fps));
    const out: number[] = [];
    for (let f = 0; f < Math.max(dur, 1); f += step) out.push(f);
    return out;
  }
  const vids = s.clips.filter((c) => tl.trackOf(s, c)?.kind === 'video');
  if (mode === 'clip_starts') return [...new Set(vids.map((c) => c.start))].sort((a, b) => a - b);
  // scene_cuts: 분석이 있는 클립의 장면 전환
  const ctx = tl.makeCtx(p, s);
  const out: number[] = [];
  for (const c of vids) {
    if (c.source.type !== 'asset') continue;
    const id = c.source.assetId;
    const a = p.assets.find((x) => x.id === id);
    const an = a?.analysis ?? p.assets.find((x) => x.id === a?.subclip?.parentId)?.analysis;
    if (an) out.push(...cutsInClip(c, an.cuts, ctx));
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/** 자산 구간들을 차례로 이어 붙인 새 시퀀스(J3 스트링아웃·러프컷). 구간 = 자산 프레임 [from, to) */
export function sequenceFromRanges(name: string, parts: { asset: Asset; from: number; to: number }[], fallback: SequencePresetId, sampleRate: number, id = uid()): Command {
  return {
    label: `새 시퀀스: ${name}`,
    run: (p) => {
      if (!parts.length) return p;
      const v = parts.map((x) => x.asset).find((a) => a.kind === 'video' && a.info.width && a.info.height);
      const pr = SEQUENCE_PRESETS[fallback];
      let s: Sequence = { id, name, fps: v?.info.timebase ?? pr.fps, width: v?.info.width ?? pr.width, height: v?.info.height ?? pr.height, sampleRate, tracks: makeTracks(3, 3), clips: [], markers: [] };
      const q = touch({ ...p, sequences: [...p.sequences, s] });
      let t = 0;
      for (const part of parts) {
        const a = { ...part.asset, inFrame: part.from, outFrame: part.to - 1 };
        const cs = tl.clipsFromAsset(a, s, t, { video: tl.tracksOf(s, 'video')[0].id, audio: tl.tracksOf(s, 'audio')[0].id });
        if (!cs.length) continue;
        const r = tl.overwrite(s, cs, tl.makeCtx(q, s));
        if (!r) continue;
        s = r;
        t += Math.max(...cs.map((c) => c.duration));
      }
      return { ...q, sequences: q.sequences.map((x) => (x.id === id ? s : x)) };
    },
  };
}

/** 소리 있는 구간(자산 프레임)을 러프컷 구간으로: 짧은 틈은 잇고, 앞뒤 여유를 둔다 */
export function roughRanges(sounding: { from: number; to: number }[], dur: number, minGap: number, pad: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (const r of [...sounding].sort((a, b) => a.from - b.from)) {
    const from = Math.max(0, r.from - pad);
    const to = Math.min(dur, r.to + pad);
    const last = out[out.length - 1];
    if (last && from - last.to < minGap) last.to = Math.max(last.to, to);
    else out.push({ from, to });
  }
  return out.filter((r) => r.to > r.from);
}

/** F8: 고른 오디오 클립의 원본을 새 자산으로(위치·길이 그대로, 원본 프레임 단위만 맞춘다) */
export function replaceClipSource(seqId: string, clipIds: string[], from: Asset, to: Asset, label: string): Command {
  const k = to.info.timebase / from.info.timebase;
  return {
    label,
    run: (p) => mapSeq(p, seqId, (s) => {
      let n = 0;
      const clips = s.clips.map((c) => {
        if (!clipIds.includes(c.id) || c.source.type !== 'asset' || c.source.assetId !== from.id) return c;
        n++;
        return { ...c, source: { type: 'asset' as const, assetId: to.id }, srcIn: c.srcIn * k, name: to.name, remap: c.remap };
      });
      return n ? { ...s, clips } : null;
    }),
  };
}
