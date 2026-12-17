import { describe, expect, it } from 'vitest';
import { Skeleton } from '@/paint/rig/skeleton';
import { Timeline, ACTIONS } from '@/paint/rig/actions';
import { artFor, gripMismatch, viewsReady } from '@/paint/rig/actor';
import { FAST_DEG, JOINT_LEDGER } from '@/paint/rig/joint-ledger';

const w180 = (a: number) => ((a % 360) + 540) % 360 - 180;

/** 보기 × 동작 × 프레임마다 원장의 각 관절 값을 재서 범위를 벗어난 것을 모음 */
function audit() {
  const bad: string[] = [];
  for (const view of viewsReady()) {
    const art = artFor(view);
    const sk = new Skeleton(art.bones);
    for (const act of ACTIONS) {
      const tl = new Timeline({ art, sk, fps: 24 }, [{ type: 'stand', from: 0 }, { type: act, from: 4 }]);
      let prevFore: number | undefined;
      for (let f = 0; f <= 70; f++) {
        const w = sk.solve(tl.at(f).pose);
        const fore = w.get('fore_f')!.angle;
        const speed = prevFore === undefined ? 0 : Math.abs(w180(fore - prevFore));
        prevFore = fore;
        for (const j of JOINT_LEDGER) {
          const a = w180(w.get(j.child)!.angle - w.get(j.parent)!.angle);
          const rest = w180(sk.restAngle.get(j.child)! - sk.restAngle.get(j.parent)!);
          let v: number, lo = j.range[0], hi = j.range[1];
          if (j.kind === 'free') v = w180(a - rest);
          else if (j.kind === 'hinge') v = a * (Math.abs(rest) < 2 ? 1 : Math.sign(rest)); // 원화가 곧게 펴져 있으면 IK가 굽히는 쪽(+1)
          else { v = Math.min(gripMismatch({ art, sk }, w, false), gripMismatch({ art, sk }, w, true)); if (speed > FAST_DEG && j.fast) hi = j.fast; lo = 0; }
          if (v < lo - 0.5 || v > hi + 0.5) bad.push(`${view}/${act}/f${f} ${j.id} ${Math.round(v)} (${lo}~${hi})`);
        }
      }
    }
  }
  return bad;
}

describe('관절 원장', () => {
  it('모든 보기 × 동작 × 프레임에서 관절이 원장 범위 안', () => {
    const bad = audit();
    expect(bad.slice(0, 12)).toEqual([]);
  });
  it('원장 관절 이름이 모든 보기의 뼈에 있다', () => {
    for (const v of viewsReady()) {
      const names = new Set(artFor(v).bones.map((b) => b.name));
      for (const j of JOINT_LEDGER) { expect(names.has(j.parent)).toBe(true); expect(names.has(j.child)).toBe(true); }
    }
  });
});
