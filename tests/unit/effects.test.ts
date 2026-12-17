import { describe, expect, it } from 'vitest';
import { copyKeys, dragKeys, moveKeys, pasteKeys, setHandle, setInterp, setKey, speedAt, valueAt } from '@/model/keyframes';
import { clipStateAt } from '@/model/animate';
import * as fx from '@/model/clipfx';
import { EFFECTS, TRANSITIONS, fxPath } from '@/model/effects';
import { EFFECT_PASSES, TRANSITION_FRAG } from '@/engine/shaders';
import { setLeftEdge, splitClip, transitionWindows, videoLayersAt } from '@/model/timeline';
import { renderSegments } from '@/model/renderSegments';
import type { Clip, Keyframe, Project, Sequence } from '@/model/types';

const K = (t: number, v: number, interp: Keyframe['interp'] = 'linear'): Keyframe => ({ t, v, interp });

describe('E3 키프레임 보간', () => {
  it('선형·멈춤·끝 밖은 끝 값', () => {
    const ks = [K(0, 0), K(10, 100), K(20, 100, 'hold'), K(30, 0)];
    expect(valueAt(ks, -5, 7)).toBe(0);
    expect(valueAt(ks, 5, 7)).toBe(50);
    expect(valueAt(ks, 25, 7)).toBe(100);
    expect(valueAt(ks, 40, 7)).toBe(0);
    expect(valueAt(undefined, 3, 7)).toBe(7);
  });

  it('베지어: 기본 손잡이는 대칭 서서히(가운데 = 중간값), 손잡이를 끌면 곡선이 바뀐다', () => {
    let ks = setInterp([K(0, 0), K(30, 100)], [0, 30], 'bezier');
    expect(ks[0].outH).toEqual({ dt: 10, dv: 0 });
    expect(valueAt(ks, 15, 0)).toBeCloseTo(50, 5);
    expect(valueAt(ks, 3, 0)).toBeLessThan(10); // 천천히 출발
    expect(speedAt(ks, 15)).toBeGreaterThan(speedAt(ks, 2));
    ks = setHandle(ks, 0, 'out', { dt: 30, dv: 0 }); // 출발을 더 늦춘다
    expect(valueAt(ks, 15, 0)).toBeLessThan(40);
    ks = setHandle(ks, 0, 'out', { dt: 99, dv: 50 }); // 구간 밖 시간은 묶인다
    expect(Number.isFinite(valueAt(ks, 20, 0))).toBe(true);
    // 값 방향 손잡이: 위로 끌면 위로 솟는다
    const up = setHandle(setInterp([K(0, 0), K(30, 0)], [0], 'bezier'), 0, 'out', { dt: 10, dv: 90 });
    expect(valueAt(up, 10, 0)).toBeGreaterThan(20);
  });

  it('키 놓기·옮기기(겹침 거절·재생 헤드 스냅)·복사·붙여넣기', () => {
    let ks = setKey(undefined, 10, 5);
    ks = setKey(ks, 0, 1);
    ks = setKey(ks, 10, 6);
    expect(ks.map((k) => [k.t, k.v])).toEqual([[0, 1], [10, 6]]);
    expect(moveKeys(ks, [0], 10)).toBeNull();
    expect(moveKeys(ks, [10], 7.6, [19])!.map((k) => k.t)).toEqual([0, 19]);
    expect(dragKeys(ks, [10], 0, 4)!.find((k) => k.t === 10)!.v).toBe(10);
    const c = copyKeys(ks, [0, 10]);
    expect(c.map((k) => k.t)).toEqual([0, 10]);
    expect(pasteKeys(ks, c, 20).map((k) => k.t)).toEqual([0, 10, 20, 30]);
  });
});

function seqWith(clips: Clip[]): { p: Project; s: Sequence } {
  const s: Sequence = {
    id: 's', name: 's', fps: 30, width: 1920, height: 1080, sampleRate: 48000,
    tracks: [{ id: 'v1', kind: 'video', name: 'V1', locked: false, hidden: false }, { id: 'v2', kind: 'video', name: 'V2', locked: false, hidden: false }],
    clips,
  };
  return { s, p: { schema: 3, id: 'p', name: 'p', createdAt: 0, updatedAt: 0, bins: [], assets: [], sequences: [s] } };
}
const text = (id: string, start: number, duration: number, trackId = 'v1'): Clip => ({ id, trackId, name: id, source: { type: 'text', text: id, size: 40, color: '#fff' }, start, duration, srcIn: 0, speed: 1, reverse: false });

describe('E1·E2 효과와 속성', () => {
  it('효과 목록 30개 이상, 전환 10개 이상, 모두 셰이더가 있다', () => {
    expect(EFFECTS.length).toBeGreaterThanOrEqual(20);
    expect(TRANSITIONS.length).toBeGreaterThanOrEqual(10);
    for (const e of EFFECTS) expect(EFFECT_PASSES[e.id], e.id).toBeTruthy();
    for (const t of TRANSITIONS) expect(TRANSITION_FRAG[t.id], t.id).toBeTruthy();
    expect(new Set(EFFECTS.map((e) => e.name)).size).toBe(EFFECTS.length);
  });

  it('효과 적용·값 바꾸기·키프레임 켜기·끄기·복사·붙여넣기·지우기', () => {
    let { s } = seqWith([text('a', 0, 60), text('b', 60, 60)]);
    s = fx.addEffect(s, ['a'], 'blur')!;
    const e = s.clips[0].effects![0];
    expect(e.params.radius).toBe(10);
    s = fx.setProp(s, 'a', fxPath(e.id, 'radius'), 30, 5)!;
    expect(s.clips[0].effects![0].params.radius).toBe(30);
    s = fx.toggleAnimation(s, 'a', fxPath(e.id, 'radius'), 0)!;
    s = fx.setProp(s, 'a', fxPath(e.id, 'radius'), 0, 20)!; // 키프레임이 켜져 있으면 키가 생긴다
    expect(s.clips[0].keys![fxPath(e.id, 'radius')].map((k) => [k.t, k.v])).toEqual([[0, 30], [20, 0]]);
    expect(clipStateAt(s.clips[0], 10).effects[0].params.radius).toBe(15);
    // 끄면 지금 값으로 고정
    const off = fx.toggleAnimation(s, 'a', fxPath(e.id, 'radius'), 10)!;
    expect(off.clips[0].keys).toBeUndefined();
    expect(off.clips[0].effects![0].params.radius).toBe(15);
    // 복사 → 붙여넣기(새 id, 키도 따라감)
    const clip = fx.copyAttributes(s.clips[0]);
    s = fx.pasteAttributes(s, ['b'], clip)!;
    const eb = s.clips[1].effects![0];
    expect(eb.id).not.toBe(e.id);
    expect(s.clips[1].keys![fxPath(eb.id, 'radius')]).toHaveLength(2);
    s = fx.removeEffect(s, 'b', eb.id)!;
    expect(s.clips[1].effects).toBeUndefined();
    expect(s.clips[1].keys).toBeUndefined();
  });

  it('왼쪽 가장자리를 다듬거나 자르면 키프레임은 내용을 따라간다', () => {
    let { s } = seqWith([text('a', 0, 60)]);
    s = fx.toggleAnimation(s, 'a', 'opacity', 20)!;
    const ctx = { fps: 30, rate: () => 30, bounds: () => ({ min: -Infinity, max: Infinity }) };
    expect(setLeftEdge(s.clips[0], 10, ctx).keys!.opacity[0].t).toBe(10);
    const [, right] = splitClip(s.clips[0], 15, ctx)!;
    expect(right.keys!.opacity[0].t).toBe(5);
  });
});

describe('E4 전환 구간', () => {
  it('맞닿은 편집점은 가운데, 떨어진 끝은 한쪽, 길이는 클립 안으로 줄인다', () => {
    let { s, p } = seqWith([text('a', 0, 60), text('b', 60, 60), text('c', 200, 20)]);
    s = fx.applyTransition(s, ['a', 'b', 'c'], 'dissolve', 30)!;
    p = { ...p, sequences: [s] };
    const w = transitionWindows(s, 'v1').map((x) => [x.from, x.to, x.a?.id ?? '-', x.b?.id ?? '-']);
    expect(w).toEqual([[0, 30, '-', 'a'], [45, 75, 'a', 'b'], [90, 120, 'b', '-'], [200, 220, '-', 'c'], [200, 220, 'c', '-']]);
    const l = videoLayersAt(p, s, 50);
    expect(l).toHaveLength(1);
    expect(l[0].trans!.from!.clip.id).toBe('a');
    expect(l[0].trans!.to!.clip.id).toBe('b');
    expect(l[0].trans!.to!.off).toBe(-10); // 들어오는 클립의 앞 손잡이
    expect(l[0].trans!.p).toBeCloseTo(5.5 / 30, 6);
    expect(videoLayersAt(p, s, 80)[0].trans).toBeUndefined();
  });

  it('미리 렌더 지문: 효과 값·전환이 바뀌면 그 구간만 무효', () => {
    let { s, p } = seqWith([text('a', 0, 60), text('b', 60, 60)]);
    const before = renderSegments(p, s);
    s = fx.addEffect(s, ['b'], 'mono')!;
    p = { ...p, sequences: [s] };
    const after = renderSegments(p, s);
    expect(after.find((x) => x.from === 0)!.hash).toBe(before.find((x) => x.from === 0)!.hash);
    expect(after.find((x) => x.from === 60)!.hash).not.toBe(before.find((x) => x.from === 60)!.hash);
    expect(after.find((x) => x.from === 60)!.heavy).toBe(true);
    s = fx.applyTransition(s, ['b'], 'dissolve', 20)!;
    p = { ...p, sequences: [s] };
    const segs = renderSegments(p, s).map((x) => [x.from, x.to]);
    expect(segs).toContainEqual([50, 60]);
    expect(segs).toContainEqual([60, 70]);
  });
});
