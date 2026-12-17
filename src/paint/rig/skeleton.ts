/**
 * 메시 리그의 뼈대: 쉬는 자세(그림 좌표의 머리·꼬리 점)와 자세(뼈마다 회전 변화·길이 배율, 뿌리 이동)로
 * 뼈마다 세계 행렬을 구한다(FK). 두 뼈 IK(팔·다리 끝을 목표 점에)와 스키닝 행렬도 여기서. 순수 계산.
 */
export type V = [number, number];
/** 2D 아핀 [a b c d e f]: x' = a x + c y + e, y' = b x + d y + f */
export type M = [number, number, number, number, number, number];

export interface BoneDef { name: string; parent: string | null; head: V; tail: V }
export interface BonePose { rot?: number; s?: number }
export interface Pose { root?: V; rootRot?: number; bones: Record<string, BonePose> }
/** 두 뼈 IK: a(위) → b(아래) 끝을 target에. bend = 굽는 쪽(+1 시계, -1 반시계, 화면 좌표) */
export interface IK { a: string; b: string; target: V; bend: 1 | -1; /** 끝 뼈(손·발) 세계 각도 고정(도) */ endAngle?: number; end?: string; /** 부드럽게 누르기 시작하는 거리(두 뼈 길이 합 대비, 기본 0.94). 다리는 0.99(서 있을 때 무릎이 펴짐) */ soft?: number }
export interface World { head: V; tail: V; angle: number; len: number; m: M }

export const DEG = Math.PI / 180;
export const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]];
export const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1]];
export const scale = (a: V, k: number): V => [a[0] * k, a[1] * k];
export const dist = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const angOf = (v: V) => Math.atan2(v[1], v[0]) / DEG;
export const lerpV = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export function wrap(a: number): number { while (a > 180) a -= 360; while (a < -180) a += 360; return a; }

export function mmul(m: M, n: M): M {
  return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
}
export function minv(m: M): M {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-9;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}
export const mapply = (m: M, p: V): V => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
/** 뼈 틀: 머리 점에서 각도 a(도)로 돌고 뼈 방향으로 s배 */
export function frame(head: V, a: number, s = 1): M {
  const c = Math.cos(a * DEG), sn = Math.sin(a * DEG);
  return [c * s, sn * s, -sn, c, head[0], head[1]];
}

export class Skeleton {
  readonly defs: BoneDef[];
  readonly byName = new Map<string, BoneDef>();
  readonly order: string[];
  readonly restAngle = new Map<string, number>();
  readonly restLen = new Map<string, number>();
  readonly restInv = new Map<string, M>();
  /** 자식 머리를 부모 쉬는 틀 안 좌표로 */
  private readonly local = new Map<string, V>();

  constructor(defs: BoneDef[]) {
    this.defs = defs;
    for (const d of defs) this.byName.set(d.name, d);
    const seen = new Set<string>();
    const order: string[] = [];
    const visit = (d: BoneDef, depth = 0) => {
      if (seen.has(d.name) || depth > 64) return;
      if (d.parent) { const p = this.byName.get(d.parent); if (!p) throw new Error(`뼈 ${d.name}의 부모 ${d.parent}가 없습니다.`); visit(p, depth + 1); }
      seen.add(d.name);
      order.push(d.name);
    };
    defs.forEach((d) => visit(d));
    this.order = order;
    for (const d of defs) {
      const a = angOf(sub(d.tail, d.head));
      this.restAngle.set(d.name, a);
      this.restLen.set(d.name, Math.max(1e-3, dist(d.head, d.tail)));
      this.restInv.set(d.name, minv(frame(d.head, a)));
    }
    for (const d of defs) if (d.parent) this.local.set(d.name, mapply(this.restInv.get(d.parent)!, d.head));
  }

  /** 자세 → 뼈마다 세계 상태. ik가 있으면 그 사슬의 회전을 목표에 맞춰 덮어씀(pose도 고쳐짐) */
  solve(pose: Pose, ik: IK[] = []): Map<string, World> {
    const out = new Map<string, World>();
    const rootOff = pose.root ?? [0, 0];
    const rootRot = pose.rootRot ?? 0;
    const ikByA = new Map(ik.map((k) => [k.a, k]));
    for (const name of this.order) {
      const d = this.byName.get(name)!;
      let head: V, pAngle: number, pRest: number;
      if (d.parent) {
        const p = out.get(d.parent)!;
        // 부모 틀(길이 배율 포함)로 자식 머리 옮김
        head = mapply(p.m, this.local.get(name)!);
        pAngle = p.angle;
        pRest = this.restAngle.get(d.parent)!;
      } else {
        // 뿌리: 쉬는 머리 둘레로 rootRot 돌리고 옮김
        head = add(d.head, rootOff);
        pAngle = rootRot;
        pRest = 0;
      }
      const k = ikByA.get(name);
      if (k) this.applyIK(k, head, pAngle, pRest, pose);
      const bp = (pose.bones[name] ??= {});
      const angle = pAngle + (this.restAngle.get(name)! - pRest) + (bp.rot ?? 0);
      const s = bp.s ?? 1;
      const len = this.restLen.get(name)! * s;
      const m = frame(head, angle, s);
      out.set(name, { head, tail: mapply(m, [this.restLen.get(name)!, 0]), angle, len, m });
    }
    return out;
  }

  private applyIK(k: IK, head: V, pAngle: number, pRest: number, pose: Pose) {
    const da = this.byName.get(k.a)!, db = this.byName.get(k.b)!;
    if (db.parent !== da.name) return;
    const sa = pose.bones[k.a]?.s ?? 1, sb = pose.bones[k.b]?.s ?? 1;
    const l1 = this.restLen.get(k.a)! * sa, l2 = this.restLen.get(k.b)! * sb;
    const to = sub(k.target, head);
    // 부드러운 IK: 다 펴지기 직전에 거리를 눌러 팔꿈치가 툭 튀지 않게
    const L = l1 + l2, soft = (k.soft ?? 0.94) * L, raw = Math.hypot(to[0], to[1]);
    const sd = raw > soft ? soft + (L - soft) * (1 - Math.exp(-(raw - soft) / (L - soft))) : raw;
    const dd = Math.min(Math.max(sd, Math.abs(l1 - l2) + 1e-3), L - 1e-3);
    const base = angOf(to);
    const cosA = (l1 * l1 + dd * dd - l2 * l2) / (2 * l1 * dd);
    const A = Math.acos(Math.max(-1, Math.min(1, cosA))) / DEG;
    const a1 = base - k.bend * A;
    const elbow: V = add(head, [Math.cos(a1 * DEG) * l1, Math.sin(a1 * DEG) * l1]);
    const t: V = add(head, scale(to, dd / (Math.hypot(to[0], to[1]) || 1)));
    const a2 = angOf(sub(t, elbow));
    pose.bones[k.a] = { ...(pose.bones[k.a] ?? {}), rot: wrap(a1 - pAngle - (this.restAngle.get(k.a)! - pRest)) };
    pose.bones[k.b] = { ...(pose.bones[k.b] ?? {}), rot: wrap(a2 - a1 - (this.restAngle.get(k.b)! - this.restAngle.get(k.a)!)) };
    if (k.end && k.endAngle !== undefined) {
      pose.bones[k.end] = { ...(pose.bones[k.end] ?? {}), rot: wrap(k.endAngle - a2 - (this.restAngle.get(k.end)! - this.restAngle.get(k.b)!)) };
    }
  }

  /** 스키닝 행렬: 쉬는 그림 좌표 → 지금 세계 좌표 */
  skinMats(world: Map<string, World>): Map<string, M> {
    const out = new Map<string, M>();
    for (const [n, w] of world) out.set(n, mmul(w.m, this.restInv.get(n)!));
    return out;
  }

  /** 두 뼈 사슬이 닿을 수 있는 최대 길이 */
  reach(a: string, b: string, pose?: Pose): number {
    return this.restLen.get(a)! * (pose?.bones[a]?.s ?? 1) + this.restLen.get(b)! * (pose?.bones[b]?.s ?? 1);
  }
}
