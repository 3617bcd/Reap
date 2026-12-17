import { describe, expect, it } from 'vitest';
import { Skeleton, dist, wrap, type V } from '@/paint/rig/skeleton';
import { buildMesh, deform } from '@/paint/rig/mesh';
import { Chains } from '@/paint/rig/physics';
import { Timeline } from '@/paint/rig/actions';
import { sideArt } from '@/paint/rig/art-side';
import { applyStack } from '@/paint/rig/actor';

const arm = () => new Skeleton([
  { name: 'a', parent: null, head: [0, 0], tail: [100, 0] },
  { name: 'b', parent: 'a', head: [100, 0], tail: [200, 0] },
  { name: 'c', parent: 'b', head: [200, 0], tail: [230, 0] },
]);

describe('메시 리그: 뼈대', () => {
  it('두 뼈 IK가 닿는 목표에 끝을 정확히 놓고, 굽는 쪽을 지킨다', () => {
    const sk = arm();
    for (const [t, bend] of [[[120, 80], 1], [[60, -140], -1], [[150, 20], 1]] as [V, 1 | -1][]) {
      const w = sk.solve({ bones: {} }, [{ a: 'a', b: 'b', target: t, bend, end: 'c', endAngle: 30 }]);
      expect(dist(w.get('b')!.tail, t)).toBeLessThan(0.01);
      expect(w.get('c')!.angle).toBeCloseTo(30, 5);
      // 팔꿈치가 목표선의 bend 쪽
      const e = w.get('a')!.tail;
      const cross = t[0] * e[1] - t[1] * e[0];
      expect(Math.sign(cross)).toBe(-bend);
    }
  });
  it('닿지 않는 목표는 쭉 편 채 그 방향으로', () => {
    const w = arm().solve({ bones: {} }, [{ a: 'a', b: 'b', target: [0, 500], bend: 1 }]);
    expect(dist(w.get('b')!.tail, [0, 200])).toBeLessThan(0.5);
  });
  it('스키닝 행렬은 쉬는 자세에서 그대로(항등)', () => {
    const sk = arm();
    const m = sk.skinMats(sk.solve({ bones: {} })).get('b')!;
    [1, 0, 0, 1, 0, 0].forEach((v, i) => expect(m[i]).toBeCloseTo(v, 6));
  });
});

describe('메시 리그: 그물·가중치', () => {
  it('알파가 있는 곳만 그물로 덮고, 가중치 합은 1, 쉬는 자세는 제자리', () => {
    const sk = arm();
    const aw = 230, ah = 40;
    const alpha = new Uint8Array(aw * ah);
    for (let y = 10; y < 30; y++) for (let x = 0; x < 230; x++) alpha[y * aw + x] = 255;
    const mesh = buildMesh({ x: 0, y: -20, w: 230, h: 40, k: 1, alpha, aw, ah, step: 10, bones: ['a', 'b', 'c'] }, sk.byName);
    expect(mesh.tri.length).toBeGreaterThan(0);
    for (let q = 0; q < mesh.rest.length / 2; q++) expect(mesh.bw[q * 4] + mesh.bw[q * 4 + 1] + mesh.bw[q * 4 + 2] + mesh.bw[q * 4 + 3]).toBeCloseTo(1, 5);
    const v = deform(mesh, sk.skinMats(sk.solve({ bones: {} })));
    for (let i = 0; i < v.length; i++) expect(v[i]).toBeCloseTo(mesh.rest[i], 4);
    // 팔꿈치를 굽히면 끝 쪽 꼭짓점이 따라 돌고, 관절 근처는 두 뼈 사이로 부드럽게
    const bent = deform(mesh, sk.skinMats(sk.solve({ bones: { b: { rot: 90 } } })));
    const tip = mesh.rest.findIndex((_, i) => i % 2 === 0 && mesh.rest[i] > 225 && Math.abs(mesh.rest[i + 1]) < 6);
    expect(bent[tip]).toBeGreaterThan(90);
    expect(bent[tip + 1]).toBeGreaterThan(100);
  });
});

describe('메시 리그: 2차 움직임', () => {
  it('같은 입력이면 늘 같은 결과, 멈추면 가라앉음', () => {
    const run = () => {
      const sk = new Skeleton([{ name: 'r', parent: null, head: [0, 0], tail: [0, -10] }, { name: 't', parent: 'r', head: [0, 0], tail: [0, 100] }]);
      const ch = new Chains([{ bones: ['t'], stiff: 0.12, damp: 0.85 }]);
      const out: number[] = [];
      for (let f = 0; f < 120; f++) {
        const x = f < 20 ? f * 6 : 120;
        out.push(ch.step(sk.solve({ root: [x, 0], bones: {} })).t);
      }
      return out;
    };
    const a = run(), b = run();
    expect(a).toEqual(b);
    expect(Math.max(...a.slice(5, 30).map(Math.abs))).toBeGreaterThan(2);
    expect(Math.abs(a[119])).toBeLessThan(1.5);
  });
});

describe('메시 리그: 걷기', () => {
  it('딛는 동안 발목이 땅에서 미끄러지지 않고, 앞으로 나아간다', () => {
    const art = sideArt();
    const sk = new Skeleton(art.bones);
    const tl = new Timeline({ art, sk, fps: 24 }, [{ type: 'walk', from: 0 }]);
    const ank = (f: number) => {
      const p = tl.at(f).pose;
      return sk.solve(p).get('shin_f')!.tail;
    };
    // 주기 32프레임, 디딤 = 0.1~0.4 구간(발바닥이 평평)
    const a = ank(4), b = ank(12);
    expect(Math.abs(a[0] - b[0])).toBeLessThan(1.5);
    expect(Math.abs(a[1] - b[1])).toBeLessThan(1.5);
    // 흔들기 중에는 발이 들림
    const sw = ank(26);
    expect(sw[1]).toBeLessThan(a[1] - 10);
    expect(tl.at(64).travel).toBeGreaterThan(900);
    // 엉덩이 높낮이가 있다
    const ys = Array.from({ length: 32 }, (_, f) => tl.at(f).pose.root![1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(4);
  });
  it('동작이 바뀌는 곳은 섞여서 뼈가 튀지 않는다', () => {
    const art = sideArt();
    const sk = new Skeleton(art.bones);
    const tl = new Timeline({ art, sk, fps: 24 }, [{ type: 'stand', from: 0 }, { type: 'raise_staff', from: 10 }]);
    let worst = 0;
    for (let f = 1; f < 40; f++) {
      const a = tl.at(f - 1).pose.bones, b = tl.at(f).pose.bones;
      for (const n of ['upper_f', 'fore_f', 'chest']) worst = Math.max(worst, Math.abs(wrap((b[n]?.rot ?? 0) - (a[n]?.rot ?? 0))));
    }
    expect(worst).toBeLessThan(32);
  });
});

describe('메시 리그: 겹침 순서', () => {
  it('발은 옷자락 뒤(옷단 아래로 나온 곳만 보임)', () => {
    const o = sideArt().order;
    expect(o.indexOf('foot_f')).toBeLessThan(o.indexOf('robe'));
    expect(o.indexOf('foot_b')).toBeLessThan(o.indexOf('robe'));
  });
  it('stack 규칙으로 순서를 고치고, 모르는 이름은 알린다', () => {
    const o = sideArt().order;
    const r = applyStack(o, [{ part: 'hand_b', over: 'robe' }, { part: 'foot_f', under: 'foot_b' }, { part: 'tail', over: 'robe' }]);
    expect(r.order.indexOf('hand_b')).toBe(r.order.indexOf('robe') + 1);
    expect(r.order.indexOf('foot_f')).toBe(r.order.indexOf('foot_b') - 1);
    expect(r.bad).toEqual(['tail → robe']);
    expect(r.order.length).toBe(o.length);
  });
});
