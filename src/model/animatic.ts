/**
 * P4 (d) 애니메틱(영상 제작 파이프라인 ③ → ④ 다리). 컨셉아트·스토리보드 그림을 컷 길이만큼 그림 레이어(D6)로 깔아
 * 타이밍을 먼저 보고, 샷마다 생성·촬영 클립이 나오면 그 자리(같은 시작·같은 컷 길이)에 바꿔 넣는다.
 * 샷은 클립의 `shot`(같은 id = 한 컷)으로 따라간다. 순수 함수.
 */
import type { Asset, Clip, Command, Project, Sequence, Shot } from './types';
import { uid } from './uid';
import { makeTracks } from './project';
import * as gx from './graphics';
import * as tl from './timeline';

export interface ShotSpec {
  assetId: string;
  /** 컷 길이(초). frames가 있으면 그것 */
  seconds?: number;
  frames?: number;
  name?: string;
  /** 화면 아래 글(장면 설명·대사). 없으면 글 레이어를 넣지 않는다 */
  caption?: string;
  /** 생성에 쓸 글(마커 메모에도 남는다) */
  prompt?: string;
}

export interface AnimaticOptions {
  name: string;
  fps: number;
  width: number;
  height: number;
  sampleRate: number;
  defaultSeconds: number;
}

/** 샷 목록으로 새 시퀀스를 만든다(V1에 샷마다 그래픽 클립 하나, 샷 시작마다 마커). 만든 시퀀스 id를 함께 준다 */
export function makeAnimatic(specs: ShotSpec[], o: AnimaticOptions): { cmd: Command; seqId: string } {
  const seqId = uid();
  const cmd: Command = {
    label: `애니메틱: ${o.name} (${specs.length}샷)`,
    run: (p: Project) => {
      const tracks = makeTracks(3, 3);
      const v1 = tracks[0].id;
      const clips: Clip[] = [];
      const markers: NonNullable<Sequence['markers']> = [];
      let t = 0;
      specs.forEach((sp, i) => {
        const a = p.assets.find((x) => x.id === sp.assetId);
        if (!a || a.kind !== 'image') return;
        const frames = Math.max(1, Math.round(sp.frames ?? (sp.seconds ?? o.defaultSeconds) * o.fps));
        const name = sp.name?.trim() || `샷 ${i + 1}`;
        const layers: import('./types').GfxLayer[] = [gx.newImageLayer(a, o, { scale: Math.floor(Math.min(o.width / (a.info.width ?? o.width), o.height / (a.info.height ?? o.height)) * 100) })];
        if (sp.caption?.trim()) {
          layers.push(gx.newTextLayer({
            name: '설명', text: sp.caption.trim(), size: Math.round(o.height * 0.045), bold: false, y: Math.round(o.height * 0.38),
            background: { color: '#000000', opacity: 60, pad: Math.round(o.height * 0.012) },
          }));
        }
        const shot: Shot = { id: uid(), name, prompt: sp.prompt?.trim() || undefined, status: 'board', boardAssetId: a.id };
        clips.push({ ...gx.graphicClip(v1, t, frames, layers, `${name}: ${a.name.replace(/\.[^.]+$/, '')}`), shot });
        markers.push({ id: uid(), frame: t, durationFrames: frames, color: 'cyan', label: name, note: shot.prompt ?? '' });
        t += frames;
      });
      if (!clips.length) return p;
      const seq: Sequence = { id: seqId, name: o.name, fps: o.fps, width: o.width, height: o.height, sampleRate: o.sampleRate, tracks, clips, markers };
      return { ...p, updatedAt: Date.now(), sequences: [...p.sequences, seq] };
    },
  };
  return { cmd, seqId };
}

export interface ShotRow {
  id: string;
  name: string;
  prompt?: string;
  status: Shot['status'];
  start: number;
  duration: number;
  /** 지금 이 샷 자리를 채운 자산들(보드 그림·생성 클립) */
  assetIds: string[];
}

/** 시퀀스의 샷 목록(시작 순서). 보드 나머지와 생성 클립이 한 샷에 함께 있으면 하나로 묶는다 */
export function listShots(s: Sequence): ShotRow[] {
  const by = new Map<string, ShotRow>();
  for (const c of s.clips) {
    if (!c.shot) continue;
    const r = by.get(c.shot.id);
    const ids = c.source.type === 'asset' ? [c.source.assetId] : c.source.type === 'graphic' ? c.source.layers.flatMap((l) => (l.kind === 'image' ? [l.assetId] : [])) : [];
    if (!r) {
      by.set(c.shot.id, { id: c.shot.id, name: c.shot.name, prompt: c.shot.prompt, status: c.shot.status, start: c.start, duration: c.duration, assetIds: ids });
      continue;
    }
    const end = Math.max(r.start + r.duration, tl.clipEnd(c));
    r.start = Math.min(r.start, c.start);
    r.duration = end - r.start;
    if (c.shot.status === 'generated') r.status = 'generated';
    for (const id of ids) if (!r.assetIds.includes(id)) r.assetIds.push(id);
  }
  return [...by.values()].sort((a, b) => a.start - b.start);
}

export const findShot = (s: Sequence, key: string) => {
  const rows = listShots(s);
  return rows.find((r) => r.id === key) ?? rows.find((r) => r.name === key) ?? (/^\d+$/.test(key) ? rows[Number(key) - 1] : undefined);
};

export interface ReplacePlan {
  cmd: Command | null;
  /** 컷보다 짧은 클립이면 모자란 프레임(그 뒤는 보드 그림이 남는다) */
  shortBy: number;
  message: string;
}

/**
 * 샷 자리를 자산(생성 영상·촬영본·새 그림)으로 바꾼다. 컷 시작·길이는 그대로 둔다.
 * 영상이 길면 컷 길이로 자르고, 짧으면 앞에 두고 남은 자리는 보드 그림이 이어진다. 그림은 컷 길이를 채운다.
 * 소리가 있는 영상은 A1에 링크된 오디오도 같은 자리에 넣는다. 명령 하나(되돌리기 한 번)
 */
export function planReplace(p: Project, seqId: string, shotKey: string, a: Asset): ReplacePlan {
  const s = p.sequences.find((x) => x.id === seqId);
  const row = s && findShot(s, shotKey);
  if (!s || !row) return { cmd: null, shortBy: 0, message: `샷을 찾지 못했습니다: ${shotKey}` };
  if (a.kind === 'audio') return { cmd: null, shortBy: 0, message: '소리만 있는 자산으로는 샷을 바꾸지 못합니다.' };
  const board = s.clips.filter((c) => c.shot?.id === row.id);
  const vTrack = board.find((c) => tl.trackOf(s, c)?.kind === 'video')?.trackId ?? tl.tracksOf(s, 'video')[0].id;
  const aTrack = tl.tracksOf(s, 'audio')[0]?.id;
  const made = tl.clipsFromAsset(a, s, row.start, { video: vTrack, audio: aTrack });
  if (!made.length) return { cmd: null, shortBy: 0, message: '넣을 클립을 만들지 못했습니다.' };
  const natural = Math.max(...made.map((c) => c.duration));
  const len = a.kind === 'image' ? row.duration : Math.min(row.duration, natural);
  const shot: Shot = { ...(board[0]?.shot ?? { id: row.id, name: row.name }), status: 'generated' };
  const clips = made.map((c) => ({ ...c, duration: len, shot: tl.trackOf(s, c)?.kind === 'video' ? shot : undefined, name: `${row.name}: ${a.name.replace(/\.[^.]+$/, '')}` }));
  const shortBy = row.duration - len;
  const cmd: Command = {
    label: `샷 바꾸기: ${row.name}`,
    run: (q) => {
      const cur = q.sequences.find((x) => x.id === seqId);
      if (!cur) return q;
      const n = tl.overwrite(cur, clips, tl.makeCtx(q, cur));
      return n ? { ...q, updatedAt: Date.now(), sequences: q.sequences.map((x) => (x.id === seqId ? n : x)) } : q;
    },
  };
  return {
    cmd, shortBy,
    message: `"${row.name}"을 ${a.name}(으)로 바꿨습니다${shortBy > 0 ? `. 클립이 컷보다 ${shortBy}프레임 짧아 그 뒤는 보드 그림이 이어집니다` : ''}.`,
  };
}
