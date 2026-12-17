/**
 * B8 멀티캠. 카메라 여러 대의 영상을 같은 순간끼리 맞춘 "멀티캠 소스 시퀀스"(앵글마다 비디오 트랙 하나)를 만들고,
 * 편집 시퀀스에는 그 시퀀스를 중첩한 멀티캠 클립을 둔다. 클립의 source.angle이 지금 보이는 앵글이다.
 * 앵글 전환 = 그 지점에서 멀티캠 클립을 자르고 오른쪽 조각의 앵글을 바꾼다(되돌리기 가능한 명령 하나).
 * 순수 함수(재생·내보내기·교환 형식·테스트 공용).
 */
import type { Asset, Clip, Command, MulticamInfo, Project, Sequence } from './types';
import { uid } from './uid';
import { makeTracks } from './project';
import * as tl from './timeline';

export const MAX_ANGLES = 9;

/** 클립이 멀티캠 클립이면 그 소스 시퀀스 */
export function multicamOf(p: Project, c: Clip): Sequence | null {
  if (c.source.type !== 'sequence') return null;
  const id = c.source.sequenceId;
  const s = p.sequences.find((x) => x.id === id);
  return s?.multicam ? s : null;
}

/** 멀티캠 클립의 지금 앵글(없으면 0) */
export const angleOf = (c: Clip) => (c.source.type === 'sequence' ? c.source.angle ?? 0 : 0);

/**
 * 맞출 지점(syncSec[i] = 자산 i 안에서 맞출 순간, 초)으로 각 앵글의 시작 프레임을 정한다.
 * 가장 늦게 나오는 맞출 지점을 기준으로 삼아 모든 시작이 0 이상이 되게 한다.
 */
export function angleStarts(syncSec: number[], fps: number): number[] {
  const S = Math.max(0, ...syncSec);
  const starts = syncSec.map((s) => Math.round((S - s) * fps));
  const min = Math.min(...starts);
  return starts.map((x) => x - min);
}

export interface MulticamPlan {
  name: string;
  assets: Asset[];
  /** 자산마다 맞출 순간(초): 인 지점·처음(0)·소리로 찾은 위치 */
  syncSec: number[];
  sync: MulticamInfo['sync'];
  sampleRate: number;
  /** 영상이 하나도 없을 때의 시퀀스 설정 */
  fallback: { fps: number; width: number; height: number };
}

/**
 * 멀티캠 소스 시퀀스와 그 클립을 담은 편집 시퀀스를 함께 만든다. ids.source·ids.edit에 새 id가 있다.
 * 소스 시퀀스 오디오는 첫 앵글만 들리게 둔다(audioAngle = 0).
 */
export function createMulticam(plan: MulticamPlan): Command & { ids: { source: string; edit: string } } {
  const ids = { source: uid(), edit: uid() };
  return {
    ids,
    label: `멀티캠 만들기: ${plan.name} (${plan.assets.length}앵글)`,
    run: (p) => {
      const vids = plan.assets.filter((a) => a.kind === 'video');
      if (vids.length < 2 || vids.length > MAX_ANGLES) return p;
      const first = vids.find((a) => a.info.width && a.info.height);
      const fps = first?.info.timebase ?? plan.fallback.fps;
      const width = first?.info.width ?? plan.fallback.width;
      const height = first?.info.height ?? plan.fallback.height;
      const syncOf = (a: Asset) => plan.syncSec[plan.assets.indexOf(a)] ?? 0;
      const starts = angleStarts(vids.map(syncOf), fps);
      const withAudio = vids.map((a) => !!a.info.audioCodec);
      const tracks = makeTracks(vids.length, withAudio.filter(Boolean).length);
      const vt = tracks.filter((t) => t.kind === 'video');
      const at = tracks.filter((t) => t.kind === 'audio');
      let ai = 0;
      const angles: MulticamInfo['angles'] = vids.map((a, i) => {
        vt[i].name = `${i + 1} ${a.name}`.slice(0, 40);
        const audio = withAudio[i] ? at[ai++] : undefined;
        if (audio) { audio.name = `${i + 1} ${a.name}`.slice(0, 40); audio.hidden = i !== 0; }
        return { name: a.name, assetId: a.id, video: vt[i].id, audio: audio?.id };
      });
      let src: Sequence = {
        id: ids.source, name: plan.name, fps, width, height, sampleRate: plan.sampleRate, tracks, clips: [], markers: [],
        multicam: { angles, audioAngle: 0, sync: plan.sync },
      };
      vids.forEach((a, i) => {
        const cs = tl.clipsFromAsset(a, src, starts[i], { video: angles[i].video, audio: angles[i].audio }, false);
        // 같은 앵글 안에서는 링크하지 않는다(앵글 트랙을 따로 다룬다)
        src = { ...src, clips: [...src.clips, ...cs.map((c) => ({ ...c, linkId: undefined }))] };
      });
      const dur = tl.seqDuration(src);
      const editTracks = makeTracks(3, 3);
      const linkId = uid();
      const base = { name: plan.name, start: 0, duration: dur, srcIn: 0, speed: 1, reverse: false, linkId };
      const edit: Sequence = {
        id: ids.edit, name: `${plan.name} 편집`, fps, width, height, sampleRate: plan.sampleRate, tracks: editTracks, markers: [],
        clips: [
          { ...base, id: uid(), trackId: editTracks.find((t) => t.kind === 'video')!.id, source: { type: 'sequence', sequenceId: ids.source, angle: 0 } },
          { ...base, id: uid(), trackId: editTracks.find((t) => t.kind === 'audio')!.id, source: { type: 'sequence', sequenceId: ids.source } },
        ],
      };
      return { ...p, updatedAt: Date.now(), sequences: [...p.sequences, src, edit] };
    },
  };
}

/** 소스 시퀀스 안에서 그 앵글을 그릴 트랙 id */
export function angleTrack(src: Sequence, angle: number): string | undefined {
  return src.multicam?.angles[angle]?.video;
}

/** 클립 하나의 앵글을 바꾼다(멀티캠 클립이 아니거나 같으면 null) */
export function setAngle(s: Sequence, p: Project, clipId: string, angle: number): Sequence | null {
  const c = s.clips.find((x) => x.id === clipId);
  if (!c || c.source.type !== 'sequence') return null;
  const src = multicamOf(p, c);
  if (!src || angle < 0 || angle >= src.multicam!.angles.length || angleOf(c) === angle) return null;
  if (tl.isLocked(s, c)) return null;
  return tl.replaceClips(s, [{ ...c, source: { ...c.source, angle } }]);
}

/** 프레임 at에 보이는 멀티캠 비디오 클립(위 트랙이 앞). 숨긴 트랙은 뺀다 */
export function multicamClipsAt(p: Project, s: Sequence, at: number): Clip[] {
  const vids = tl.tracksOf(s, 'video').filter((t) => !t.hidden).map((t) => t.id);
  return s.clips
    .filter((c) => vids.includes(c.trackId) && c.start <= at && tl.clipEnd(c) > at && !!multicamOf(p, c))
    .sort((a, b) => vids.indexOf(b.trackId) - vids.indexOf(a.trackId));
}

/**
 * 프레임 at에서 앵글을 angle로 바꾼다: 맨 위 멀티캠 클립(과 링크된 소리)을 at에서 자르고 오른쪽 조각의 앵글을 바꾼다.
 * at이 그 클립의 시작이면 자르지 않고 앵글만 바꾼다.
 */
export function cutToAngle(s: Sequence, p: Project, at: number, angle: number): Sequence | null {
  const c = multicamClipsAt(p, s, at)[0];
  if (!c) return null;
  if (c.start === at) return setAngle(s, p, c.id, angle);
  if (angleOf(c) === angle) return null;
  const cut = tl.razor(s, at, tl.makeCtx(p, s), { clipId: c.id });
  if (!cut) return null;
  const right = cut.clips.find((x) => x.trackId === c.trackId && x.start === at && x.source.type === 'sequence');
  return right ? setAngle(cut, p, right.id, angle) ?? cut : cut;
}

/** 재생하며 누른 앵글 전환들을 한 번에(시간 순서). 같은 앵글이 이어지면 건너뛴다 */
export function applyAngleCuts(s: Sequence, p: Project, cuts: { frame: number; angle: number }[]): Sequence | null {
  let q = s;
  for (const k of [...cuts].sort((a, b) => a.frame - b.frame)) q = cutToAngle(q, p, k.frame, k.angle) ?? q;
  return q === s ? null : q;
}

/** 소스 시퀀스에서 들리는 앵글을 바꾼다(그 앵글 오디오 트랙만 켠다) */
export function setAudioAngle(src: Sequence, angle: number): Sequence | null {
  const mc = src.multicam;
  if (!mc || angle < 0 || angle >= mc.angles.length || mc.audioAngle === angle || !mc.angles[angle].audio) return null;
  const on = mc.angles[angle].audio;
  const auIds = new Set(mc.angles.map((a) => a.audio).filter(Boolean));
  return {
    ...src,
    multicam: { ...mc, audioAngle: angle },
    tracks: src.tracks.map((t) => (auIds.has(t.id) ? { ...t, hidden: t.id !== on } : t)),
  };
}

/**
 * 멀티캠 클립 하나를 지금 앵글의 원본 자산 클립으로 바꾼 값(펼치기·교환 형식). 바꿀 수 없으면 null.
 * 비디오 클립은 지금 앵글, 오디오 클립은 들리는 앵글의 원본을 쓴다.
 */
export function flattenClip(p: Project, s: Sequence, c: Clip): Clip | null {
  const src = multicamOf(p, c);
  if (!src) return null;
  const kind = tl.trackOf(s, c)?.kind;
  const mc = src.multicam!;
  const ang = mc.angles[kind === 'audio' ? mc.audioAngle : angleOf(c)];
  const trackId = kind === 'audio' ? ang?.audio : ang?.video;
  const inner = trackId && src.clips.find((x) => x.trackId === trackId);
  const a = inner && inner.source.type === 'asset' ? p.assets.find((x) => x.id === (inner.source as { assetId: string }).assetId) : undefined;
  if (!inner || !a) return null;
  const k = a.info.timebase / src.fps;
  const srcIn = inner.srcIn + (c.srcIn - inner.start) * k;
  if (srcIn < 0) return null;
  return { ...c, name: a.name, source: { type: 'asset', assetId: a.id }, srcIn };
}

/** 시퀀스의 멀티캠 클립을 모두 원본 클립으로 펼친다(바뀐 게 없으면 null) */
export function flattenSequence(p: Project, s: Sequence): Sequence | null {
  let changed = false;
  const clips = s.clips.map((c) => {
    const f = flattenClip(p, s, c);
    if (f) changed = true;
    return f ?? c;
  });
  return changed ? { ...s, clips } : null;
}
