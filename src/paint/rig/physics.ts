/**
 * 2차 움직임: 뼈 사슬(수염·소매 끝·망토 자락·두건 꼬리·옷단)을 용수철 입자로 흉내 낸다.
 * 몸이 움직이면 사슬 끝이 늦게 따라오고 넘치다 가라앉는다. 프레임 0부터 차례로 돌아 늘 같은 결과(결정적).
 */
import { angOf, sub, wrap, type V, type World } from './skeleton';

export interface ChainDef {
  bones: string[];
  /** 제자리로 돌아가려는 힘(0~1, 기본 0.12) */
  stiff?: number;
  /** 속도 유지(0~1, 기본 0.86) */
  damp?: number;
  /** 아래로 당김(그림 좌표/프레임², 기본 0.6) */
  gravity?: number;
  /** 각 뼈가 쉬는 각도에서 벗어날 수 있는 최대 각(도, 기본 50) */
  limit?: number;
  /** 0~1: 쉬는 모양 대신 세계 아래쪽으로 늘어지려는 정도(천) */
  hang?: number;
  /** 첫 프레임 전에 몇 단계 미리 돌려 늘어진 채로 시작(기본 0 = 쉬는 모양에서 시작) */
  settle?: number;
}

interface St { p: V[]; q: V[] }

export class Chains {
  private st = new Map<number, St>();
  constructor(readonly defs: ChainDef[], readonly sub = 3) {}

  reset() { this.st.clear(); }

  /** 운동학 세계 상태(사슬 뼈는 애니메이션 값) → 사슬 뼈 회전 추가값 */
  step(world: Map<string, World>): Record<string, number> {
    const out: Record<string, number> = {};
    this.defs.forEach((c, ci) => {
      const ws = c.bones.map((b) => world.get(b)).filter(Boolean) as World[];
      if (ws.length !== c.bones.length) return;
      const target: V[] = [ws[0].head, ...ws.map((w) => w.tail)];
      const lens = ws.map((w) => w.len);
      let s = this.st.get(ci);
      if (!s) {
        s = { p: target.map((t) => [...t] as V), q: target.map((t) => [...t] as V) };
        this.st.set(ci, s);
        for (let r = 0; r < (c.settle ?? 0); r++) this.advance(c, s, target, lens);
        for (let i = 0; i < s.p.length; i++) s.q[i] = [...s.p[i]] as V;
      }
      this.advance(c, s, target, lens);
      // 각도 제한 + 회전 추가값
      const lim = c.limit ?? 50;
      let prevDelta = 0;
      for (let i = 0; i < ws.length; i++) {
        const simA = angOf(sub(s.p[i + 1], s.p[i]));
        let total = wrap(simA - ws[i].angle);
        total = Math.max(-lim, Math.min(lim, total));
        // 제한한 각도로 입자도 되돌림
        const a = (ws[i].angle + total) * Math.PI / 180;
        s.p[i + 1] = [s.p[i][0] + Math.cos(a) * lens[i], s.p[i][1] + Math.sin(a) * lens[i]];
        out[c.bones[i]] = total - prevDelta;
        prevDelta = total;
      }
    });
    return out;
  }

  /** 한 프레임 진행(하위 단계 n번) */
  private advance(c: ChainDef, s: St, target: V[], lens: number[]) {
    const stiff = c.stiff ?? 0.12, damp = c.damp ?? 0.86, g = c.gravity ?? 0.6;
    const n = this.sub;
    // 뿌리는 매 하위 단계 목표로 보간
    const root0 = s.p[0];
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      s.p[0] = [root0[0] + (target[0][0] - root0[0]) * t, root0[1] + (target[0][1] - root0[1]) * t];
      s.q[0] = s.p[0];
      const hang = c.hang ?? 0;
      for (let i = 1; i < s.p.length; i++) {
        const p = s.p[i], q = s.q[i];
        const tg: V = hang ? [target[i][0] * (1 - hang) + s.p[i - 1][0] * hang, target[i][1] * (1 - hang) + (s.p[i - 1][1] + lens[i - 1]) * hang] : target[i];
        const vx = (p[0] - q[0]) * damp, vy = (p[1] - q[1]) * damp;
        const ax = (tg[0] - p[0]) * stiff, ay = (tg[1] - p[1]) * stiff + g / (n * n);
        s.q[i] = p;
        s.p[i] = [p[0] + vx + ax / n, p[1] + vy + ay / n];
      }
      // 길이 지키기
      for (let i = 1; i < s.p.length; i++) {
        const a = s.p[i - 1], b = s.p[i];
        const d = sub(b, a), L = Math.hypot(d[0], d[1]) || 1e-6;
        s.p[i] = [a[0] + (d[0] / L) * lens[i - 1], a[1] + (d[1] / L) * lens[i - 1]];
      }
    }
  }
}
