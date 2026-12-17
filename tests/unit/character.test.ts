import { describe, expect, it } from 'vitest';
import { buildCharacter, cycleKeys, JOINTS, VIEWS } from '@/paint/character';
import { mix, parseColor } from '@/paint/colorMix';
import { checkOp } from '@/paint/engine';

describe('캐릭터 만들기', () => {
  const base = { name: '모세', x: 500, y: 1000, height: 800 };
  it('부위 10개, 몸이 뿌리이고 팔·다리·머리가 이어진다', () => {
    const c = buildCharacter(base);
    expect(c.parts.map((p) => p.joint).sort()).toEqual([...JOINTS].sort());
    const parent = Object.fromEntries(c.parts.map((p) => [p.joint, p.parent]));
    expect(parent).toMatchObject({ torso: null, head: 'torso', arm_front_upper: 'torso', arm_front_fore: 'arm_front_upper', arm_front_hand: 'arm_front_fore', arm_back_hand: 'arm_back_fore', leg_front: 'torso' });
    expect(new Set(c.order).size).toBe(10);
    // 관절 위치: 머리(목) 위, 엉덩이 가운데, 발은 y
    const at = Object.fromEntries(c.parts.map((p) => [p.joint, p.anchor]));
    expect(at.head[1]).toBeLessThan(at.arm_front_upper[1]);
    expect(at.arm_front_upper[1]).toBeLessThan(at.arm_front_fore[1]);
    expect(at.arm_front_fore[1]).toBeLessThan(at.arm_front_hand[1]);
    expect(at.torso).toEqual([500, at.torso[1]]);
    expect(at.torso[1]).toBeGreaterThan(1000 - 800 * 0.6);
    expect(at.torso[1]).toBeLessThan(1000 - 800 * 0.4);
  });
  it('모든 명령이 모양 검사를 통과한다(보기·나이·소품·표정 조합)', () => {
    for (const view of VIEWS) for (const age of ['child', 'young', 'adult', 'old'] as const) {
      const c = buildCharacter({ ...base, view, age, prop: age === 'old' ? 'staff' : 'tablets', expression: age === 'young' ? 'shout' : 'joy', robe: { mantle: '#456' }, beard: age === 'adult' ? { length: 0.5 } : undefined });
      for (const p of c.parts) for (const [i, op] of p.ops.entries()) expect(checkOp(op, `${view}/${age}/${p.joint}[${i}]`)).toBeNull();
    }
  });
  it('자세 = 0프레임 회전 키, 관절 각도 객체는 기본 자세에 덮어씀, 왼쪽 보기 = 몸 좌우 뒤집기', () => {
    const r = buildCharacter({ ...base, pose: 'raise_staff' });
    expect(r.parts.find((p) => p.joint === 'arm_front_upper')!.keys).toEqual([{ f: 0, rotation: -128 }]);
    const c = buildCharacter({ ...base, pose: { head: 15 } });
    expect(c.parts.find((p) => p.joint === 'head')!.keys).toEqual([{ f: 0, rotation: 15 }]);
    expect(c.parts.find((p) => p.joint === 'arm_front_upper')!.keys).toEqual([{ f: 0, rotation: -6 }]);
    const l = buildCharacter({ ...base, facing: 'left' });
    expect(l.parts.find((p) => p.joint === 'torso')!.keys).toEqual([{ f: 0, rotation: 2, sx: -1 }]); // 기본 자세(무게 싣기) 2도 + 좌우 뒤집기
  });
  it('세부: 늙은 얼굴은 주름·수염 결이 있고, 젊은 얼굴(수염 없음)보다 명령이 많다', () => {
    const count = (o: ReturnType<typeof buildCharacter>) => JSON.stringify(o.parts.find((p) => p.joint === 'head')!.ops).match(/"type":/g)!.length;
    const old = buildCharacter({ ...base, age: 'old' }), young = buildCharacter({ ...base, age: 'young', beard: null, headwrap: null });
    expect(count(old)).toBeGreaterThan(count(young) + 40);
    expect(count(young)).toBeGreaterThan(40);
  });
  it('걷기 반복: 1초 주기로 앞·뒤 다리가 반대로, 들어 올린 팔은 건드리지 않음', () => {
    const k = cycleKeys('walk', 24, 48, 800, { arm_front_upper: -128 });
    const lf = k.leg_front!, lb = k.leg_back!;
    expect(lf.map((x) => x.f)).toEqual([0, 6, 12, 18, 24, 30, 36, 42, 48]);
    expect(lf.map((x) => x.rotation)).toEqual([0, 20, 0, -20, 0, 20, 0, -20, 0]);
    expect(lb.map((x) => x.rotation)).toEqual([0, -20, 0, 20, 0, -20, 0, 20, 0]);
    expect(k.arm_front_upper).toBeUndefined();
    expect(k.arm_back_upper!.length).toBe(9);
    const idle = cycleKeys('idle', 24, 144, 800, {});
    expect(idle.head!.length).toBeGreaterThan(4);
    expect(idle.leg_front).toBeUndefined();
  });
});

describe('색 섞기(화면 없이)', () => {
  it('글 읽기·섞기', () => {
    expect(parseColor('#fff')).toEqual([255, 255, 255, 1]);
    expect(parseColor('#102030')).toEqual([16, 32, 48, 1]);
    expect(parseColor('rgba(1, 2, 3, 0.5)')).toEqual([1, 2, 3, 0.5]);
    expect(mix('#000000', '#ffffff', 0.5)).toBe('rgba(128,128,128,1)');
    expect(mix('#ff0000', '#0000ff', 0)).toBe('rgba(255,0,0,1)');
  });
});

import { bendAngle, deformRobe, robeOps, sleeveOps, sleevePath } from '@/paint/skin';

describe('이어진 소매·옷자락(스킨)', () => {
  const st = { color: '#7a4a32', trim: '#c9a25a', unit: 100 };
  it('굽힌 각도: 곧으면 0, 직각이면 ±90', () => {
    expect(bendAngle([0, 0], [0, 100], [0, 200])).toBeCloseTo(0);
    expect(Math.abs(bendAngle([0, 0], [0, 100], [100, 100]))).toBeCloseTo(90);
  });
  it('소매: 끊김 없는 패스 하나, 굽힐수록 팔꿈치 안쪽 주름이 늘고, 명령은 모두 모양 검사 통과', () => {
    const straight = sleeveOps([0, 0], [0, 130], [0, 245], st);
    const bent = sleeveOps([0, 0], [0, 130], [90, 60], st);
    const creases = (ops: ReturnType<typeof sleeveOps>) => (ops.find((o) => o.type === 'group') as { ops: unknown[] }).ops.length;
    expect(creases(bent)).toBeGreaterThan(creases(straight));
    for (const [i, op] of [...straight, ...bent].entries()) expect(checkOp(op, `sleeve[${i}]`)).toBeNull();
    const p = sleevePath([0, 0], [0, 130], [90, 60], st);
    expect(p.d.match(/M/g)!.length).toBe(1); // 한 덩어리
    expect(Math.abs(p.bend)).toBeGreaterThan(100);
  });
  it('옷자락: 발이 엇갈려도 오므라들지 않고 두 발을 감싼다, 허리는 몸만 따른다', () => {
    const c = buildCharacter({ name: 'a', x: 500, y: 1000, height: 800, view: 'side', robe: { mantle: '#456' } });
    const r = c.robe.rest;
    const I: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
    const left: [number, number] = [r.X - r.hemW, r.hemY], right: [number, number] = [r.X + r.hemW, r.hemY], waist: [number, number] = [r.X, r.waistY];
    // 앞발(오른쪽 기준)이 뒤로, 뒷발이 앞으로 엇갈림
    const dF: [number, number] = [-60, 0], dB: [number, number] = [60, 0];
    const L = deformRobe(r, I, dF, dB, left), R = deformRobe(r, I, dF, dB, right);
    expect(R[0] - L[0]).toBeGreaterThanOrEqual(right[0] - left[0]); // 단 폭이 줄지 않음
    expect(R[0]).toBeGreaterThan(right[0] + 40); // 앞으로 나간 발 쪽 자락이 따라 나감
    expect(L[0]).toBeLessThan(left[0] - 40);
    expect(deformRobe(r, I, dF, dB, waist)).toEqual(waist);
    // 몸이 옮겨가면 허리도 같이
    expect(deformRobe(r, [1, 0, 0, 1, 30, -5], [0, 0], [0, 0], waist)).toEqual([waist[0] + 30, waist[1] - 5]);
    for (const [i, op] of robeOps(r, c.robe.style, I, dF, dB).entries()) expect(checkOp(op, `robe[${i}]`)).toBeNull();
    expect(c.robe.rest.mantle).toHaveLength(2);
  });
  it('팔은 뼈(그림 없음), 소매 스킨 둘·옷자락 하나가 붙는다', () => {
    const c = buildCharacter({ name: 'a', x: 500, y: 1000, height: 800 });
    expect(c.parts.filter((p) => !p.ops.length).map((p) => p.joint).sort()).toEqual(['arm_back_fore', 'arm_back_upper', 'arm_front_fore', 'arm_front_upper']);
    expect(c.sleeves.map((x) => x.bones)).toEqual([['arm_back_upper', 'arm_back_fore', 'arm_back_hand'], ['arm_front_upper', 'arm_front_fore', 'arm_front_hand']]);
    expect(c.robe.after).toBe('torso');
    expect(c.parts.find((p) => p.joint === 'arm_front_fore')!.follow).toBeGreaterThan(0);
  });
});
