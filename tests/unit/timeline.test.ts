import { describe, expect, it } from 'vitest';
import type { Clip, Sequence } from '@/model/types';
import { makeTracks } from '@/model/project';
import {
  addRemapKey, audioSegments, clipEnd, clipsOnTrack, insert, moveClips, overwrite, razor, removeClips, rippleTrim, rollTrim,
  setSpeed, slide, slip, srcFrameAt, trimEdge, videoLayersAt, type EditCtx,
} from '@/model/timeline';

// 원본 두 개: A는 120프레임, B는 90프레임. 모두 30fps, 시퀀스도 30fps
const LEN: Record<string, number> = { A: 120, B: 90 };
const ctx: EditCtx = {
  fps: 30,
  rate: () => 30,
  bounds: (c) => ({ min: 0, max: c.source.type === 'asset' ? LEN[c.source.assetId] : Infinity }),
};

function seq(): Sequence {
  return { id: 's', name: 's', fps: 30, width: 1920, height: 1080, sampleRate: 48000, tracks: makeTracks(3, 3), clips: [] };
}
const V = (s: Sequence, i: number) => s.tracks.filter((t) => t.kind === 'video')[i].id;
const A = (s: Sequence, i: number) => s.tracks.filter((t) => t.kind === 'audio')[i].id;
let n = 0;
function clip(s: Sequence, asset: 'A' | 'B', start: number, duration: number, srcIn = 0, track = V(s, 0), extra: Partial<Clip> = {}): Clip {
  return { id: `c${++n}`, trackId: track, name: asset, source: { type: 'asset', assetId: asset }, start, duration, srcIn, speed: 1, reverse: false, ...extra };
}
const at = (s: Sequence, id: string) => s.clips.find((c) => c.id === id)!;
const frames = (s: Sequence, c: Clip) => Array.from({ length: c.duration }, (_, i) => srcFrameAt(c, c.start + i, ctx));

/** A[0..30) | B[0..30) | A[60..90) 가 V1에 붙어 있는 시퀀스 */
function three() {
  let s = seq();
  const a = clip(s, 'A', 0, 30, 0);
  const b = clip(s, 'B', 30, 30, 0);
  const c = clip(s, 'A', 60, 30, 60);
  s = { ...s, clips: [a, b, c] };
  return { s, a, b, c };
}

describe('B1 삽입·덮어쓰기', () => {
  it('덮어쓰기는 그 구간만 바꾸고 나머지 위치는 그대로', () => {
    const { s, a, b, c } = three();
    const nw = clip(s, 'B', 20, 20, 50);
    const r = overwrite(s, [nw], ctx)!;
    const v1 = clipsOnTrack(r, V(r, 0));
    expect(v1.map((x) => [x.start, x.duration, x.srcIn])).toEqual([[0, 20, 0], [20, 20, 50], [40, 20, 10], [60, 30, 60]]);
    expect(at(r, a.id).duration).toBe(20);
    expect(at(r, b.id).srcIn).toBe(10); // 앞 10프레임이 덮였다
    expect(at(r, c.id).start).toBe(60);
  });
  it('삽입은 그 자리를 가르고 뒤를 민다(모든 트랙)', () => {
    const { s, b, c } = three();
    const onA1 = clip(s, 'A', 40, 10, 0, A(s, 0));
    const s2 = { ...s, clips: [...s.clips, onA1] };
    const r = insert(s2, [clip(s2, 'B', 45, 15, 0)], ctx)!;
    const v1 = clipsOnTrack(r, V(r, 0));
    expect(v1.map((x) => [x.start, x.duration, x.srcIn])).toEqual([[0, 30, 0], [30, 15, 0], [45, 15, 0], [60, 15, 15], [75, 30, 60]]);
    expect(at(r, b.id).duration).toBe(15);
    expect(at(r, c.id).start).toBe(75);
    // 다른 트랙도 같이 밀려 싱크가 유지된다
    const a1 = clipsOnTrack(r, A(r, 0));
    expect(a1.map((x) => [x.start, x.duration, x.srcIn])).toEqual([[40, 5, 0], [60, 5, 5]]);
  });
  it('잠긴 트랙은 삽입해도 밀리지 않는다', () => {
    const { s } = three();
    const locked = { ...s, tracks: s.tracks.map((t) => (t.name === 'A1' ? { ...t, locked: true } : t)), clips: [...s.clips, clip(s, 'A', 50, 10, 0, A(s, 0))] };
    const r = insert(locked, [clip(locked, 'B', 10, 5, 0)], ctx)!;
    expect(clipsOnTrack(r, A(r, 0))[0].start).toBe(50);
  });
});

describe('B4·B5 트림 프레임 정확도', () => {
  it('자르기: 정확히 그 프레임에서 나뉘고 원본 프레임이 이어진다', () => {
    const { s, a } = three();
    const r = razor(s, 17, ctx, { trackIds: [V(s, 0)] })!;
    const v1 = clipsOnTrack(r, V(r, 0));
    expect(v1.slice(0, 2).map((x) => [x.start, x.duration, x.srcIn])).toEqual([[0, 17, 0], [17, 13, 17]]);
    expect([...frames(r, v1[0]), ...frames(r, v1[1])]).toEqual(frames(s, a));
  });
  it('리플 트림(끝): 클립을 늘리고 뒤 클립을 정확히 같은 만큼 민다', () => {
    const { s, a, b, c } = three();
    const r = rippleTrim(s, a.id, 'out', 7, ctx)!;
    expect(at(r, a.id).duration).toBe(37);
    expect(at(r, b.id).start).toBe(37);
    expect(at(r, c.id).start).toBe(67);
    expect(frames(r, at(r, b.id))).toEqual(frames(s, b));
  });
  it('리플 트림(시작): 시작 위치는 그대로, 원본 시작이 옮겨지고 뒤가 당겨진다', () => {
    const { s, b, c } = three();
    const r = rippleTrim(s, b.id, 'in', 4, ctx)!;
    expect([at(r, b.id).start, at(r, b.id).duration, at(r, b.id).srcIn]).toEqual([30, 26, 4]);
    expect(at(r, c.id).start).toBe(56);
  });
  it('롤 트림: 오른쪽 클립에 앞쪽 원본이 없으면 막는다', () => {
    const { s, a } = three();
    expect(rollTrim(s, a.id, 'out', -6, ctx)).toBeNull(); // B는 원본 0부터라 왼쪽으로 늘릴 수 없다
    const r = rollTrim(s, a.id, 'out', 6, ctx)!;
    expect(clipsOnTrack(r, V(r, 0)).map((x) => [x.start, x.duration, x.srcIn])).toEqual([[0, 36, 0], [36, 24, 6], [60, 30, 60]]);
  });
  it('롤 트림: 원본 여유가 있으면 정확히 옮긴다', () => {
    const { s, b, c } = three();
    const r = rollTrim(s, b.id, 'out', -6, ctx)!;
    expect([at(r, b.id).duration, at(r, c.id).start, at(r, c.id).duration, at(r, c.id).srcIn]).toEqual([24, 54, 36, 54]);
    expect(clipEnd(at(r, c.id))).toBe(90);
  });
  it('슬립: 위치·길이 그대로, 원본만 옮긴다', () => {
    const { s, c } = three();
    const r = slip(s, c.id, -12, ctx)!;
    expect([at(r, c.id).start, at(r, c.id).duration, at(r, c.id).srcIn]).toEqual([60, 30, 48]);
    expect(frames(r, at(r, c.id))[0]).toBe(48);
    expect(slip(s, c.id, 31, ctx)).toBeNull(); // 원본(120) 밖
  });
  it('슬라이드: 내용 그대로, 이웃 경계를 함께 맞춘다', () => {
    const { s, a, b, c } = three();
    const r = slide(s, b.id, 5, ctx)!;
    expect([at(r, b.id).start, at(r, b.id).srcIn, at(r, b.id).duration]).toEqual([35, 0, 30]);
    expect(at(r, a.id).duration).toBe(35);
    expect([at(r, c.id).start, at(r, c.id).duration, at(r, c.id).srcIn]).toEqual([65, 25, 65]);
  });
  it('선택 도구 트림은 이웃과 겹치지 못한다', () => {
    const { s, a } = three();
    expect(trimEdge(s, a.id, 'out', 1, ctx)).toBeNull();
    expect(at(trimEdge(s, a.id, 'out', -3, ctx)!, a.id).duration).toBe(27);
  });
  it('끌어 옮기면 덮어쓴다', () => {
    const { s, a, b } = three();
    const r = moveClips(s, [a.id], 0, 1, ctx)!;
    expect(at(r, a.id).trackId).toBe(V(s, 1));
    const r2 = moveClips(s, [a.id], 10, 0, ctx)!;
    expect([at(r2, a.id).start, at(r2, b.id).start, at(r2, b.id).duration]).toEqual([10, 40, 20]);
  });
  it('잔물결 삭제는 빈자리를 닫는다', () => {
    const { s, b, c } = three();
    const r = removeClips(s, [b.id], true)!;
    expect(at(r, c.id).start).toBe(30);
    expect(removeClips(s, [b.id], false)!.clips.find((x) => x.id === c.id)!.start).toBe(60);
  });
});

describe('B6 속도·역재생', () => {
  it('50%: 길이 두 배, 원본 프레임이 두 번씩', () => {
    const { s, b } = three();
    const r = setSpeed(s, b.id, { speed: 0.5, reverse: false, ripple: true }, ctx)!;
    const nb = at(r, b.id);
    expect(nb.duration).toBe(60);
    expect(frames(r, nb).slice(0, 6)).toEqual([0, 0, 1, 1, 2, 2]);
    expect(frames(r, nb).at(-1)).toBe(29);
  });
  it('200%: 길이 절반, 한 프레임씩 건너뛴다', () => {
    const { s, b, c } = three();
    const r = setSpeed(s, b.id, { speed: 2, reverse: false, ripple: true }, ctx)!;
    const nb = at(r, b.id);
    expect(nb.duration).toBe(15);
    expect(frames(r, nb)).toEqual(Array.from({ length: 15 }, (_, i) => i * 2));
    expect(at(r, c.id).start).toBe(45);
  });
  it('역재생: 같은 구간을 끝에서 처음으로', () => {
    const { s, c } = three();
    const r = setSpeed(s, c.id, { speed: 1, reverse: true, ripple: false }, ctx)!;
    expect(frames(r, at(r, c.id))).toEqual(Array.from({ length: 30 }, (_, i) => 89 - i));
  });
  it('역재생 클립도 자르면 이어진다', () => {
    const { s, c } = three();
    const r = setSpeed(s, c.id, { speed: 1, reverse: true, ripple: false }, ctx)!;
    const before = frames(r, at(r, c.id));
    const cut = razor(r, 70, ctx)!;
    const parts = clipsOnTrack(cut, V(cut, 0)).filter((x) => x.start >= 60);
    expect([...frames(cut, parts[0]), ...frames(cut, parts[1])]).toEqual(before);
  });
  it('리플 없이 늘리면 다음 클립 앞에서 멈춘다', () => {
    const { s, a } = three();
    const r = setSpeed(s, a.id, { speed: 0.5, reverse: false, ripple: false }, ctx)!;
    expect(at(r, a.id).duration).toBe(30);
  });
  it('시간 리매핑: 키 뒤 구간만 빨라진다', () => {
    let s = seq();
    const a = clip(s, 'A', 0, 40, 0);
    s = { ...s, clips: [a] };
    let r = addRemapKey(s, a.id, 10)!;
    const c = at(r, a.id);
    r = { ...r, clips: [{ ...c, remap: [c.remap![0], { ...c.remap![1], speed: 2 }] }] };
    const f = frames(r, at(r, a.id));
    expect(f.slice(8, 14)).toEqual([8, 9, 10, 12, 14, 16]);
  });
});

describe('B7 중첩·렌더 해석', () => {
  it('중첩 시퀀스 안의 프레임을 따라간다', () => {
    const inner = { ...seq(), id: 'inner' };
    const innerClip = clip(inner, 'A', 0, 60, 30);
    const innerSeq = { ...inner, clips: [innerClip] };
    const outer = seq();
    const nested: Clip = { id: 'n1', trackId: V(outer, 0), name: 'inner', source: { type: 'sequence', sequenceId: 'inner' }, start: 100, duration: 20, srcIn: 10, speed: 1, reverse: false };
    const outerSeq = { ...outer, clips: [nested] };
    const project = { schema: 3 as const, id: 'p', name: 'p', createdAt: 0, updatedAt: 0, bins: [], sequences: [innerSeq, outerSeq], assets: [
      { id: 'A', name: 'A', kind: 'video' as const, binId: null, label: 'none' as const, importedAt: 0, fileName: 'a', fileRef: { type: 'input' as const }, info: { container: '', mime: '', sizeBytes: 0, lastModified: 0, timebase: 30, durationFrames: 120, durationSec: 4, audioCodec: 'aac' }, meta: { description: '', scene: '', shot: '', note: '', custom: {} }, markers: [] },
    ] };
    const layers = videoLayersAt(project, outerSeq, 105);
    expect(layers[0].srcFrame).toBe(15);
    expect(layers[0].nested!.layers[0].srcFrame).toBe(45); // 30 + 15
    expect(audioSegments(project, outerSeq)).toHaveLength(0); // 안쪽에 오디오 클립이 없다
  });
});
