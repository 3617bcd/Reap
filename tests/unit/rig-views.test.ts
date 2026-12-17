import { describe, expect, it } from 'vitest';
import { Skeleton } from '@/paint/rig/skeleton';
import { Chains } from '@/paint/rig/physics';
import { Timeline } from '@/paint/rig/actions';
import { sideArt } from '@/paint/rig/art-side';
import { threeQuarterArt, GAIT_3Q } from '@/paint/rig/art-three-quarter';
import { frontArt } from '@/paint/rig/art-front';
import { artFor, viewsReady } from '@/paint/rig/actor';

describe('메시 리그: 3/4 원화', () => {
  it('옆모습과 뼈 이름·부모·부위 이름이 같고(동작을 그대로 씀), 겹침 순서는 같은 부위를 다르게 둘 뿐', () => {
    const s = sideArt(), q = threeQuarterArt();
    expect(q.bones.map((b) => `${b.name}<${b.parent}`)).toEqual(s.bones.map((b) => `${b.name}<${b.parent}`));
    // 3/4는 들 때용 주먹 하나가 더 있음
    expect(q.parts.map((p) => p.name)).toEqual(s.parts.map((p) => p.name));
    expect([...q.order].sort()).toEqual([...s.order].sort());
    // 3/4: 두건 자락이 가까운 팔을 덮고, 지팡이·주먹은 두건 앞, 발은 옷자락 뒤
    expect(q.order.indexOf('arm_f')).toBeLessThan(q.order.indexOf('wrap'));
    expect(q.order.indexOf('wrap')).toBeLessThan(q.order.indexOf('staff'));
    expect(q.order.indexOf('staff')).toBeLessThan(q.order.indexOf('hand_f'));
    expect(q.order.indexOf('foot_f')).toBeLessThan(q.order.indexOf('robe'));
    expect(q.chains.map((c) => c.bones.join())).toEqual(s.chains.map((c) => c.bones.join()));
  });
  it('들 때용 주먹(grip_up)이 모든 보기에 있다', () => {
    for (const a of [sideArt(), threeQuarterArt(), frontArt()]) expect(a.parts.some((p) => p.slot === 'hand_f' && p.variant === 'grip_up')).toBe(true);
  });
  it('보기 목록에 들어가고, 모르는 보기는 옆모습', () => {
    expect(viewsReady()).toEqual(['side', 'three_quarter', 'front']);
    expect(artFor('three_quarter').view).toBe('three_quarter');
    expect(artFor('front').view).toBe('front');
    expect(artFor('back').view).toBe('side');
  });
  it('걷기: 딛는 동안 발이 미끄러지지 않고, 보폭은 옆모습의 0.7배', () => {
    const run = (art: ReturnType<typeof sideArt>) => {
      const sk = new Skeleton(art.bones);
      const tl = new Timeline({ art, sk, fps: 24 }, [{ type: 'walk', from: 0 }]);
      return { sk, tl };
    };
    const q = run(threeQuarterArt()), s = run(sideArt());
    const ank = (f: number) => q.sk.solve(q.tl.at(f).pose).get('shin_f')!.tail;
    const a = ank(4), b = ank(12);
    expect(Math.abs(a[0] - b[0])).toBeLessThan(1.5);
    expect(Math.abs(a[1] - b[1])).toBeLessThan(1.5);
    expect(ank(26)[1]).toBeLessThan(a[1] - 10);
    const ratio = q.tl.at(64).travel / s.tl.at(64).travel;
    expect(Math.abs(ratio - GAIT_3Q)).toBeLessThan(0.01);
  });
  it('지팡이 들기: 3/4는 가까운 어깨 바깥(왼쪽)으로 올라가 얼굴 앞을 지나지 않는다', () => {
    const art = threeQuarterArt();
    const sk = new Skeleton(art.bones);
    const tl = new Timeline({ art, sk, fps: 24 }, [{ type: 'raise_staff', from: 0 }]);
    const face = sk.byName.get('head')!.head[0];
    for (let f = 0; f <= 40; f++) {
      const w = sk.solve(tl.at(f).pose);
      const wrist = w.get('fore_f')!.tail;
      // 손목이 어깨 높이보다 위에 있는 동안은 얼굴(머리 뼈) 왼쪽에 머문다
      if (wrist[1] < w.get('upper_f')!.head[1]) expect(wrist[0]).toBeLessThan(face - 40);
    }
    // 팔꿈치는 바깥(어깨보다 왼쪽)으로 굽고, 다 올리면 팔이 거의 펴짐(150도 이상)
    for (const f of [24, 30, 40]) {
      const w = sk.solve(tl.at(f).pose);
      const sh = w.get('upper_f')!.head, el = w.get('upper_f')!.tail, wr = w.get('fore_f')!.tail;
      expect(el[0]).toBeLessThan(sh[0]);
      if (f === 40) {
        const a1 = Math.atan2(el[1] - sh[1], el[0] - sh[0]), a2 = Math.atan2(wr[1] - el[1], wr[0] - el[0]);
        const bendDeg = Math.abs(((a2 - a1) * 180 / Math.PI + 540) % 360 - 180);
        expect(bendDeg).toBeLessThan(30);
      }
    }
    const end = sk.solve(tl.at(40).pose).get('fore_f')!.tail;
    expect(end[1]).toBeLessThan(sk.byName.get('upper_f')!.head[1] - 150);
  });
});

describe('메시 리그: 2차 움직임 settle', () => {
  it('settle을 주면 늘어지는 자락이 첫 프레임부터 아래로 늘어져 있다(주지 않으면 쉬는 모양)', () => {
    const sk = new Skeleton([
      { name: 'arm', parent: null, head: [0, 0], tail: [100, 0] },
      { name: 'drape', parent: 'arm', head: [100, 0], tail: [200, 0] },
    ]);
    const w = sk.solve({ bones: {} });
    const rest = new Chains([{ bones: ['drape'], gravity: 0.8, hang: 0.85, limit: 90 }]).step(w).drape;
    const hung = new Chains([{ bones: ['drape'], gravity: 0.8, hang: 0.85, limit: 90, settle: 24 }]).step(w).drape;
    expect(Math.abs(rest)).toBeLessThan(15);
    expect(hung).toBeGreaterThan(rest + 30);
    // 결정적: 같은 입력 = 같은 결과
    expect(new Chains([{ bones: ['drape'], gravity: 0.8, hang: 0.85, limit: 90, settle: 24 }]).step(w).drape).toBe(hung);
  });
});

describe('메시 리그: 정면 원화', () => {
  it('옆모습과 뼈 이름·부모·부위 이름이 같다(들 때용 주먹 하나 더), 팔은 두건 아래·수염은 두건 앞', () => {
    const s = sideArt(), f = frontArt();
    expect(f.bones.map((b) => `${b.name}<${b.parent}`)).toEqual(s.bones.map((b) => `${b.name}<${b.parent}`));
    expect(f.parts.map((p) => p.name).sort()).toEqual(s.parts.map((p) => p.name).sort());
    expect([...f.order].sort()).toEqual([...s.order].sort());
    for (const a of ['arm_f', 'arm_b']) expect(f.order.indexOf(a)).toBeLessThan(f.order.indexOf('wrap'));
    expect(f.order.indexOf('wrap')).toBeLessThan(f.order.indexOf('beard'));
    expect(f.order.indexOf('mantle')).toBeLessThan(f.order.indexOf('robe'));
  });
  it('걷기는 제자리: 앞으로 나아가지 않고 발을 번갈아 들며 몸이 옆으로 흔들림', () => {
    const art = frontArt();
    const sk = new Skeleton(art.bones);
    const tl = new Timeline({ art, sk, fps: 24 }, [{ type: 'walk', from: 0 }]);
    expect(Math.abs(tl.at(64).travel)).toBeLessThan(1);
    const ank = (f: number) => sk.solve(tl.at(f).pose).get('shin_f')!.tail;
    expect(ank(26)[1]).toBeLessThan(ank(8)[1] - 10);
    const xs = Array.from({ length: 32 }, (_, f) => tl.at(f).pose.root![0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(8);
  });
  it('지팡이 들기: 팔꿈치는 바깥(어깨 왼쪽), 다 올리면 손이 머리 높이 위', () => {
    const art = frontArt();
    const sk = new Skeleton(art.bones);
    const tl = new Timeline({ art, sk, fps: 24 }, [{ type: 'raise_staff', from: 0 }]);
    for (const f of [24, 40]) {
      const w = sk.solve(tl.at(f).pose);
      expect(w.get('upper_f')!.tail[0]).toBeLessThan(w.get('upper_f')!.head[0]);
    }
    expect(sk.solve(tl.at(40).pose).get('fore_f')!.tail[1]).toBeLessThan(80);
  });
});
