import { describe, expect, it } from 'vitest';
import { apply, ease, EASES, localMat, localState, mul, noise1, sample, toFrame, viewMat, type Key } from '@/paint/motion';

const near = (a: number[], b: number[], e = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < e);

describe('애니메이션 계산', () => {
  it('감속 곡선: 0 → 0, 1 → 1, hold는 끝에서만, overshoot는 1을 넘었다 돌아옴', () => {
    for (const e of EASES) { expect(ease(e, 0)).toBeCloseTo(0); expect(ease(e, 1)).toBeCloseTo(1); }
    expect(ease('linear', 0.25)).toBe(0.25);
    expect(ease('in', 0.5)).toBeLessThan(0.5);
    expect(ease('out', 0.5)).toBeGreaterThan(0.5);
    expect(ease('inout', 0.5)).toBeCloseTo(0.5);
    expect(ease('hold', 0.99)).toBe(0);
    expect(Math.max(...Array.from({ length: 50 }, (_, i) => ease('overshoot', i / 49)))).toBeGreaterThan(1.05);
  });
  it('키 보간: 속성마다 그 속성을 가진 키 사이, 범위 밖은 끝 값, 키 없으면 기본값', () => {
    const keys: Key[] = [{ f: 0, x: 0, ease: 'linear' }, { f: 10, x: 100, y: 50 }, { f: 20, x: 0, ease: 'linear' }];
    expect(sample(keys, 'x', 5, -1)).toBe(50);
    expect(sample(keys, 'x', -3, -1)).toBe(0);
    expect(sample(keys, 'x', 99, -1)).toBe(0);
    expect(sample(keys, 'y', 3, -1)).toBe(50); // y 키는 하나 = 늘 50
    expect(sample(keys, 'rotation', 3, 7)).toBe(7);
    expect(sample(keys, 'x', 15, -1)).toBeCloseTo(50); // 10 → 20은 키 10의 ease(기본 inout) 가운데
  });
  it('변환: 중심점 기준 회전, 위치 = 중심이 갈 곳, 부모 행렬을 곱하면 같이 움직임', () => {
    const arm = { anchor: [100, 100] as [number, number], keys: [{ f: 0, rotation: 90 }] };
    const m = localMat(arm, localState(arm, 0, 24));
    expect(near(apply(m, 100, 100), [100, 100])).toBe(true); // 중심은 제자리
    expect(near(apply(m, 150, 100), [100, 150])).toBe(true); // 오른쪽 50 → 90도 돌아 아래 50
    const body = { keys: [{ f: 0, x: 30, y: 0 }] }; // anchor 0,0 → 30 오른쪽으로
    const w = mul(localMat(body, localState(body, 0, 24)), m);
    expect(near(apply(w, 150, 100), [130, 150])).toBe(true);
    const still = localState(undefined, 5, 24);
    expect(still).toEqual({ x: 0, y: 0, sx: 1, sy: 1, rotation: 0, opacity: 1 });
  });
  it('흔들림: 같은 씨앗 같은 값, -1~1, 시간에 따라 부드럽게', () => {
    expect(noise1(3, 1.25)).toBe(noise1(3, 1.25));
    const xs = Array.from({ length: 100 }, (_, i) => noise1(5, i / 10));
    expect(xs.every((v) => v >= -1 && v <= 1)).toBe(true);
    expect(Math.max(...xs.slice(1).map((v, i) => Math.abs(v - xs[i])))).toBeLessThan(0.35);
    const w = localState({ wiggle: { pos: 10, seed: 2 } }, 7, 24);
    expect(Math.abs(w.x)).toBeLessThanOrEqual(10);
  });
  it('카메라: 기본은 그대로, 패닝 = 반대로 밀림, depth 0 = 화면 고정, 0.5 = 절반만, 줌은 화면 가운데 기준', () => {
    expect(near(viewMat(undefined, 0, 1920, 1080), [1, 0, 0, 1, 0, 0])).toBe(true);
    const cam = [{ f: 0, x: 1160 }]; // 오른쪽으로 200
    expect(near(apply(viewMat(cam, 0, 1920, 1080), 1160, 540), [960, 540])).toBe(true);
    expect(near(apply(viewMat(cam, 0, 1920, 1080, 0), 1160, 540), [1160, 540])).toBe(true);
    expect(near(apply(viewMat(cam, 0, 1920, 1080, 0.5), 1160, 540), [1060, 540])).toBe(true);
    const z = viewMat([{ f: 0, zoom: 2 }], 0, 1920, 1080);
    expect(near(apply(z, 960, 540), [960, 540])).toBe(true);
    expect(near(apply(z, 1060, 540), [1160, 540])).toBe(true);
  });
  it('초·프레임', () => {
    expect(toFrame({ t: 1.5 }, 24)).toBe(36);
    expect(toFrame({ f: 7, t: 9 }, 24)).toBe(7);
    expect(toFrame({}, 24)).toBeNull();
  });
});
