/**
 * 동작: 서기(숨쉬기)·걷기(접지 → 내려앉음 → 교차 → 올라감, 발 고정·발뒤꿈치 굴림·지팡이 짚기)·
 * 지팡이 들기(준비 → 휘두름 → 넘침 → 가라앉음)·가리키기·올려다보기·기도. 프레임마다 뼈 회전 + IK 목표를 낸다.
 * 동작이 바뀌는 곳은 몇 프레임 섞는다. 순수 계산.
 */
import { DEG, add, angOf, frame as boneFrame, lerpV, mapply, minv, sub, wrap, type IK, type Pose, type Skeleton, type V, type World } from './skeleton';
import type { Expr, HandPose, ViewArt } from './types';
import { FREE_WRIST } from './joint-ledger';

export type ActionType = 'stand' | 'walk' | 'raise_staff' | 'point' | 'look' | 'pray';
export const ACTIONS: ActionType[] = ['stand', 'walk', 'raise_staff', 'point', 'look', 'pray'];
export interface ActionSpec { type: ActionType; from: number; to?: number; expr?: Expr; /** 걷기 보폭 배율(기본 1), 걸음 빠르기 배율 */ stride?: number; pace?: number }

export interface Frame { pose: Pose; world: Map<string, World>; hands: { f: HandPose; b: HandPose }; expr: Expr; travel: number }

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const ss = (t: number) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const easeIO = (t: number) => { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
const back = (t: number, k = 1.6) => { t = clamp(t, 0, 1); const c3 = k + 1; return 1 + c3 * Math.pow(t - 1, 3) + k * Math.pow(t - 1, 2); };
const TAU = Math.PI * 2;
/** 천천히 출발 → 빠르게 → 살짝 넘쳤다 돌아옴 */
const backIO = (t: number, k = 1.0) => { t = clamp(t, 0, 1); const c2 = k * 1.525; return t < 0.5 ? (Math.pow(2 * t, 2) * ((c2 + 1) * 2 * t - c2)) / 2 : (Math.pow(2 * t - 2, 2) * ((c2 + 1) * (t * 2 - 2) + c2) + 2) / 2; };

interface Ctx { art: ViewArt; sk: Skeleton; fps: number }
interface Out { pose: Pose; ik: IK[]; hands: { f: HandPose; b: HandPose }; expr: Expr }

const restOf = (sk: Skeleton, n: string) => sk.byName.get(n)!;
/** 다리 IK 부드럽게 누르기 시작점(관절 원장 J-무릎: 서 있을 때 무릎 0~15도) */
const LEG_SOFT = 0.99;
/** 걷기에서 다리를 펴는 최대 비율 */
const WALK_REACH = 0.985;

// ── 서기: 숨쉬기 + 아주 작은 무게 옮김 ─────────────
function stand(c: Ctx, t: number, x: number, expr: Expr): Out {
  const br = Math.sin((t / c.fps) * TAU * 0.25);
  const sway = Math.sin((t / c.fps) * TAU * 0.11);
  const pose: Pose = {
    // 다리가 거의 펴진 자세라 엉덩이를 조금만 내려도 무릎이 크게 굽음(7 → 28도). 엉덩이는 0.5만 내리고 숨쉬기는 가슴이 받음. 관절 원장 J-무릎: 서기 0~15도
    root: [x + sway * 1.5, 0.5 + br * 0.3], rootRot: 0,
    bones: {
      spine: { rot: 2.5 + br * 0.4 }, chest: { rot: 4 + br * 0.8 }, neck: { rot: 5 - br * 0.5 }, head: { rot: -7 + sway * 0.8 },
      upper_f: { rot: 0 }, fore_f: { rot: 0 }, upper_b: { rot: 1 + br * 0.6 }, fore_b: { rot: -2 - br * 0.6 },
    },
  };
  const g0 = c.art.grip!;
  const ik = legsPlanted(c, x + sway * 1.5, br * 1.2);
  if (g0) ik.push(handOnStaff(c, [x + g0[0] + 14 + sway * 1.5, g0[1] + 6 + br], -90));
  return { pose, ik, hands: { f: 'grip', b: 'relax' }, expr };
}

/** 두 발을 쉬는 자리(옮긴 x)에 둔 IK */
function legsPlanted(c: Ctx, x: number, dy: number): IK[] {
  void dy;
  const out: IK[] = [];
  for (const s of ['f', 'b'] as const) {
    const a = restOf(c.sk, `shin_${s}`).tail;
    out.push({ a: `thigh_${s}`, b: `shin_${s}`, target: [a[0] + x, a[1]], bend: 1, end: `foot_${s}`, endAngle: c.sk.restAngle.get(`foot_${s}`)!, soft: LEG_SOFT });
  }
  return out;
}

// ── 걷기(옆모습) ─────────────
interface FootState { ankle: V; angle: number }
function footAt(c: Ctx, s: 'f' | 'b', q: number, plantX: (k: number) => number, S: number, lift: number): FootState {
  const foot = restOf(c.sk, `foot_${s}`);
  const restA = c.sk.restAngle.get(`foot_${s}`)!;
  const ankle0 = foot.head;
  const ground = c.art.ground;
  // 발 틀 안의 뒤꿈치·볼 점
  const inv = minv(boneFrame(ankle0, restA));
  const fk = c.art.foot.len / 98; // 발 길이 배율(옆모습 98 기준)
  const heelL = mapply(inv, [ankle0[0] - 26 * fk, ground - 4]);
  const ballL = mapply(inv, [ankle0[0] + 64 * fk, ground - 6]);
  const toWorld = (pivotL: V, pivotW: V, ang: number): V => sub(pivotW, mapply(boneFrame([0, 0], ang), pivotL));
  const cyc = Math.floor(q);
  const u = q - cyc;
  const STANCE = 0.6;
  if (u < STANCE) {
    const px = plantX(cyc);
    const flatAnkle: V = [ankle0[0] + px, ankle0[1]];
    if (u < 0.1) {
      // 뒤꿈치 닿음 → 발끝 내려옴
      const th = -14 * (1 - ss(u / 0.1));
      const heelW = mapply(boneFrame(flatAnkle, restA), heelL);
      return { ankle: toWorld(heelL, heelW, restA + th), angle: restA + th };
    }
    if (u < 0.4) return { ankle: flatAnkle, angle: restA };
    const th = 40 * Math.pow(ss((u - 0.4) / 0.2), 1.2);
    const ballW = mapply(boneFrame(flatAnkle, restA), ballL);
    return { ankle: toWorld(ballL, ballW, restA + th), angle: restA + th };
  }
  // 흔들기: 발끝 떼기 → 다음 디딤
  const k = (u - STANCE) / (1 - STANCE);
  const from = plantX(cyc), to = plantX(cyc + 1);
  const ballFrom = mapply(boneFrame([ankle0[0] + from, ankle0[1]], restA), ballL);
  const startA = toWorld(ballL, ballFrom, restA + 40);
  const heelTo = mapply(boneFrame([ankle0[0] + to, ankle0[1]], restA), heelL);
  const endA = toWorld(heelL, heelTo, restA - 14);
  const e = easeIO(k);
  const ax = startA[0] + (endA[0] - startA[0]) * e;
  const ay = startA[1] + (endA[1] - startA[1]) * k - lift * Math.pow(Math.sin(Math.PI * Math.pow(k, 0.85)), 1.1);
  const ang = restA + 40 + (-14 - 40) * ss(k * 1.15);
  void S;
  return { ankle: [ax, ay], angle: ang };
}

function walk(c: Ctx, t: number, x0: number, a: ActionSpec, expr: Expr): Out & { x: number } {
  const S = 120 * (a.stride ?? 1) * (c.art.gait ?? 1); // 반 보폭(엉덩이에서 앞발까지), 비스듬한 보기는 가로로 짧게
  const T = Math.round(32 / (a.pace ?? 1));
  const v = (4 * S) / T; // 한 주기(두 걸음) = 4S 이동... 발은 주기마다 4S 앞
  const x = x0 + v * t;
  const p = t / T;
  const plantF = (k: number) => x0 + S + k * 4 * S;
  const plantB = (k: number) => x0 + S - 2 * S + k * 4 * S;
  const footF = footAt(c, 'f', p, plantF, S, 30);
  const footB = footAt(c, 'b', p + 0.5, plantB, S, 30);
  // 엉덩이 높낮이: 디딤 직후 가장 낮고 교차 뒤 가장 높다
  const bob = 7 * Math.cos(TAU * 2 * (p - 0.1));
  let rootY = bob;
  // 엉덩이 높이: 다리를 이 비율보다 더 펴지 않음(0.935 → 무릎 41도 아래로 안 펴짐 → 0.985 = 딛는 다리 무릎 약 20도, 관절 원장 J-무릎)
  const hip0 = restOf(c.sk, 'thigh_f').head, L = c.sk.reach('thigh_f', 'shin_f') * WALK_REACH;
  for (const [s, fs] of [['f', footF], ['b', footB]] as const) {
    const h0 = restOf(c.sk, `thigh_${s}`).head;
    const hip: V = [h0[0] + x, h0[1]];
    const dx = fs.ankle[0] - hip[0];
    const need = fs.ankle[1] - Math.sqrt(Math.max(0, L * L - dx * dx)) - hip0[1];
    if (rootY < need) rootY = need;
  }
  const ph = TAU * p;
  const g = c.art.gait ?? 1; // 비스듬한 보기: 팔 흔들기도 줄임
  const lean = 4 + 1.2 * Math.cos(TAU * 2 * (p - 0.05));
  const drag = (k: number) => Math.cos(ph - k);
  // 보폭이 짧은 보기(정면·뒤)는 디딘 발 쪽으로 몸이 옆으로 흔들림
  const sway = (1 - Math.min(1, g / 0.5)) * 7 * Math.sin(TAU * p);
  const pose: Pose = {
    root: [x + sway, rootY], rootRot: 0,
    bones: {
      spine: { rot: lean * 0.5 }, chest: { rot: lean * 0.5 - 0.8 * Math.cos(TAU * 2 * (p - 0.15)) },
      neck: { rot: -lean * 0.55 }, head: { rot: -lean * 0.35 + 1.2 * Math.cos(TAU * 2 * (p - 0.2)) },
      // 먼 팔: 앞다리와 같은 쪽으로(먼 다리 반대) 흔들고 아래팔이 늦게 따라옴
      upper_b: { rot: -15 * g * drag(0.35) }, fore_b: { rot: -8 * g - 9 * g * Math.max(0, -Math.sin(ph - 0.9)) - 4 * g * drag(0.9) }, hand_b: { rot: -6 * g * drag(1.4) },
    },
  };
  const ik: IK[] = [
    { a: 'thigh_f', b: 'shin_f', target: footF.ankle, bend: 1, end: 'foot_f', endAngle: footF.angle, soft: LEG_SOFT },
    { a: 'thigh_b', b: 'shin_b', target: footB.ankle, bend: 1, end: 'foot_b', endAngle: footB.angle, soft: LEG_SOFT },
  ];
  // 지팡이: 먼 다리(b)와 함께 앞으로 나가 그 다리가 디딜 때 땅에 짚음
  ik.push(staffIK(c, p, x0, x, rootY, S));
  return { pose, ik, hands: { f: 'grip', b: 'relax' }, expr, x };
}

/** 지팡이를 짚는 손 IK: 걸음마다 끝을 몸 앞 땅에 짚고(짚는 동안 고정) 다음 걸음 앞으로 옮김. 손은 몸 앞 일정 높이 */
function staffIK(c: Ctx, p: number, x0: number, x: number, rootY: number, S: number): IK {
  const grip = c.art.grip!, tip0 = c.art.staffTip!;
  const len = Math.hypot(grip[0] - tip0[0], grip[1] - tip0[1]);
  const r = p * 2 - 0.02;
  const n = Math.floor(r), u = r - n;
  const plantX = (k: number) => x0 + tip0[0] + 2 * S * k + 0.4 * S;
  const PL = 0.52;
  let tip: V;
  if (u < PL) tip = [plantX(n), c.art.ground];
  else {
    const k = (u - PL) / (1 - PL);
    tip = [plantX(n) + (plantX(n + 1) - plantX(n)) * easeIO(k), c.art.ground - 22 * Math.sin(Math.PI * k)];
  }
  const want: V = [x + grip[0] + 18, grip[1] - 14 + rootY];
  const dir = sub(want, tip);
  const dl = Math.hypot(dir[0], dir[1]) || 1;
  const g: V = add(tip, [(dir[0] / dl) * len, (dir[1] / dl) * len]);
  return handOnStaff(c, g, angOf(dir));
}

/** 지팡이 잡는 점 g, 지팡이 방향(끝 → 손) 각도 → 손목 목표와 손 각도 */
function handOnStaff(c: Ctx, g: V, staffAng: number, bend: 1 | -1 = c.art.bendF ?? -1): IK {
  const grip = c.art.grip!, tip0 = c.art.staffTip!;
  const rest = angOf(sub(grip, tip0));
  const d = staffAng - rest;
  const wrist0 = restOf(c.sk, 'hand_f').head;
  const off = sub(wrist0, grip);
  const r = d * DEG;
  const wrist: V = add(g, [off[0] * Math.cos(r) - off[1] * Math.sin(r), off[0] * Math.sin(r) + off[1] * Math.cos(r)]);
  return { a: 'upper_f', b: 'fore_f', target: wrist, bend, end: 'hand_f', endAngle: c.sk.restAngle.get('hand_f')! + d };
}

// ── 지팡이 들기 ─────────────
function raiseStaff(c: Ctx, t: number, x: number, expr: Expr): Out {
  const s = t / c.fps;
  // 0~0.35초 준비(몸 낮추고 팔 뒤로), 0.35~0.8 휘둘러 올림, 넘침 후 가라앉음 + 숨
  const prep = ss(s / 0.35) * (1 - ss((s - 0.35) / 0.25));
  const up = s < 0.3 ? 0 : backIO((s - 0.3) / 0.85, 0.9);
  const br = Math.sin(s * TAU * 0.3);
  const grip = c.art.grip!;
  const shoulder = restOf(c.sk, 'upper_f').head;
  // 쉬는 손 → 하늘 높이(앞 위)
  const restG: V = [x + grip[0] + 6, grip[1] - 10];
  const rt = c.art.raise?.to ?? [92, -250];
  const highG: V = [x + shoulder[0] + rt[0], shoulder[1] + rt[1]];
  // 손은 어깨를 중심으로 앞쪽 호를 그리며 올라감(곧은 선이면 어깨 앞을 지나며 팔이 접혀 팔꿈치가 뒤집힘)
  const sh: V = [x + shoulder[0], shoulder[1]];
  const a0 = angOf(sub(restG, sh));
  let a1 = angOf(sub(highG, sh));
  if (c.art.raise?.outward) while (a1 < a0) a1 += 360; // 바깥쪽으로 돌아 올림(몸 앞·얼굴을 가로지르지 않음)
  const r0 = Math.hypot(restG[0] - sh[0], restG[1] - sh[1]), r1 = Math.hypot(highG[0] - sh[0], highG[1] - sh[1]);
  const u = clamp(up, 0, 1.08);
  const ang = (a0 + (a1 - a0) * u) * DEG, rad = r0 + (r1 - r0) * u + 18 * Math.sin(Math.PI * clamp(u, 0, 1));
  // line: 몸 옆을 따라 곧게 올라감(팔꿈치가 먼저 들리고 손이 따라감), 가운데쯤 바깥으로 조금 부풂
  const bulge = c.art.raise?.bulge ?? 0;
  const g: V = c.art.raise?.path === 'line'
    ? [restG[0] + (highG[0] - restG[0]) * u - bulge * Math.sin(Math.PI * clamp(u, 0, 1)), restG[1] + (highG[1] - restG[1]) * u]
    : [sh[0] + Math.cos(ang) * rad, sh[1] + Math.sin(ang) * rad];
  const gg: V = [g[0] - prep * 40, g[1] + prep * 30];
  const staffAng = -90 + (1 - clamp(up, 0, 1)) * 0 - up * 8 + prep * 10;
  const dip = prep * 10 - up * 4;
  const pose: Pose = {
    root: [x, dip + br * 0.8], rootRot: 0,
    bones: {
      spine: { rot: 2.5 + prep * 5 - up * 3 }, chest: { rot: 4 + prep * 5 - up * 5 + br * 0.5 }, neck: { rot: 4 - up * 6 }, head: { rot: -7 - up * 9 },
      upper_b: { rot: -26 * up - 4 * prep }, fore_b: { rot: -14 * up }, hand_b: { rot: -30 * up },
    },
  };
  const ik = [...legsPlanted(c, x, 0), handOnStaff(c, gg, staffAng, c.art.raise?.bend ?? c.art.bendF ?? -1)];
  return { pose, ik, hands: { f: 'grip', b: up > 0.4 ? 'open' : 'relax' }, expr };
}

function point(c: Ctx, t: number, x: number, expr: Expr): Out {
  const s = t / c.fps;
  const k = back(s / 0.45, 1.2);
  const o = stand(c, t, x, expr);
  const sh = restOf(c.sk, 'upper_b').head;
  const follow = c.art.pose?.handFollow;
  o.ik.push({ a: 'upper_b', b: 'fore_b', target: lerpV([x + sh[0] + 10, sh[1] + 310], [x + sh[0] + 250, sh[1] + 40], clamp(k, 0, 1.08)), bend: c.art.pose?.bendB ?? -1, ...(follow ? {} : { end: 'hand_b', endAngle: -6 }) });
  if (follow) o.pose.bones.hand_b = { rot: -8 * clamp(k, 0, 1) }; // 손목 살짝 젖힘
  o.pose.bones.chest = { rot: 1 - 3 * k };
  o.pose.bones.head = { rot: -3 * k };
  o.hands.b = 'point';
  return o;
}

function look(c: Ctx, t: number, x: number, expr: Expr): Out {
  const s = t / c.fps;
  const k = ss(s / 0.6);
  const o = stand(c, t, x, expr);
  o.pose.bones.neck = { rot: -6 * k - 1.5 };
  o.pose.bones.head = { rot: -16 * k };
  o.pose.bones.chest = { rot: 1 - 4 * k };
  return o;
}

function pray(c: Ctx, t: number, x: number, expr: Expr): Out {
  const s = t / c.fps;
  const k = ss(s / 0.6);
  const o = stand(c, t, x, expr);
  const sh = restOf(c.sk, 'upper_b').head;
  const pr = c.art.pose?.pray ?? [92, 120];
  const follow = c.art.pose?.handFollow;
  o.ik.push({ a: 'upper_b', b: 'fore_b', target: lerpV([x + sh[0] + 20, sh[1] + 310], [x + sh[0] + pr[0], sh[1] + pr[1]], k), bend: c.art.pose?.bendB ?? -1, ...(follow ? {} : { end: 'hand_b', endAngle: -70 * k + 80 * (1 - k) }) });
  if (follow) o.pose.bones.hand_b = { rot: 12 * k }; // 가슴에 얹을 때 손목을 살짝 굽힘
  o.pose.bones.neck = { rot: 6 * k };
  o.pose.bones.head = { rot: 10 * k };
  o.pose.bones.chest = { rot: 1 + 3 * k };
  o.hands.b = k > 0.5 ? 'open' : 'relax';
  return o;
}

/** 옷자락: 가장 앞·뒤로 나간 발목·무릎을 따라 치마 앞·뒤 뼈를 돌림(다리가 옷을 밀어냄) */
function skirtAngles(c: Ctx, w: Map<string, World>): [number, number] {
  const hip = w.get('root')!.head;
  const restA = angOf(sub(c.sk.byName.get('shin_f')!.tail, c.sk.byName.get('root')!.head));
  const angs: number[] = [];
  for (const s of ['f', 'b']) { const W = w.get(`shin_${s}`); if (W) angs.push(angOf(sub(W.tail, hip)), angOf(sub(W.head, hip))); }
  return [Math.min(0, (Math.min(...angs) - restA) * 0.42), Math.max(0, (Math.max(...angs) - restA) * 0.32)];
}
function skirtFollow(c: Ctx, pose: Pose, w: Map<string, World>, lag?: [number, number]) {
  if (!c.sk.byName.has('skirt_f')) return;
  const [a, b] = skirtAngles(c, w);
  pose.bones.skirt_f = { rot: lag ? a * 0.55 + lag[0] * 0.45 : a };
  pose.bones.skirt_b = { rot: lag ? b * 0.5 + lag[1] * 0.5 : b };
}
/** 빈손 손목을 관절 원장 범위로 맞춤(동작이 손을 세계 각도로 돌려도 손목이 꺾이지 않게) */
function clampFreeWrist(c: Ctx, pose: Pose, w: Map<string, World>) {
  const h = w.get('hand_b'), f = w.get('fore_b');
  if (!h || !f) return;
  const rest = wrap(c.sk.restAngle.get('hand_b')! - c.sk.restAngle.get('fore_b')!);
  const dev = wrap(wrap(h.angle - f.angle) - rest);
  const lim = clamp(dev, FREE_WRIST[0], FREE_WRIST[1]);
  if (lim !== dev) pose.bones.hand_b = { ...(pose.bones.hand_b ?? {}), rot: (pose.bones.hand_b?.rot ?? 0) - (dev - lim) };
}
/** 타임라인: 프레임 f의 자세(IK를 풀어 회전으로 굳힌 뒤 섞음) */
export class Timeline {
  private starts: number[] = [];
  constructor(private c: Ctx, private acts: ActionSpec[], private blend = 6) {
    this.acts = acts.slice().sort((a, b) => a.from - b.from);
    if (!this.acts.length || this.acts[0].from > 0) this.acts.unshift({ type: 'stand', from: 0 });
    // 동작마다 시작 위치(걷기가 앞으로 옮긴 만큼 쌓임)
    let x = 0;
    for (let i = 0; i < this.acts.length; i++) {
      this.starts.push(x);
      const a = this.acts[i];
      if (a.type === 'walk') {
        const end = a.to ?? this.acts[i + 1]?.from ?? a.from;
        const out = walk(this.c, Math.max(0, end - a.from), x, a, 'neutral');
        x = out.x;
      }
    }
  }

  private raw(i: number, f: number): Out & { x: number } {
    const a = this.acts[i];
    const x0 = this.starts[i];
    const t = f - a.from;
    const expr = a.expr ?? 'neutral';
    if (a.type === 'walk') {
      const end = a.to ?? this.acts[i + 1]?.from;
      const tt = end !== undefined ? Math.min(t, end - a.from) : t;
      return walk(this.c, Math.max(0, tt), x0, a, expr);
    }
    const x = x0;
    const o = a.type === 'raise_staff' ? raiseStaff(this.c, t, x, expr) : a.type === 'point' ? point(this.c, t, x, expr) : a.type === 'look' ? look(this.c, t, x, expr) : a.type === 'pray' ? pray(this.c, t, x, expr) : stand(this.c, t, x, expr);
    return { ...o, x };
  }

  private solved(i: number, f: number) {
    const o = this.raw(i, f);
    const pose = structuredClone(o.pose);
    const w = this.c.sk.solve(pose, o.ik);
    let lag: [number, number] | undefined;
    if (this.c.sk.byName.has('skirt_f') && f >= 3) {
      const o2 = this.raw(i, f - 3);
      const p2 = structuredClone(o2.pose);
      lag = skirtAngles(this.c, this.c.sk.solve(p2, o2.ik));
    }
    skirtFollow(this.c, pose, w, lag);
    clampFreeWrist(this.c, pose, w);
    return { pose, hands: o.hands, expr: o.expr, x: o.x };
  }

  at(f: number): { pose: Pose; hands: { f: HandPose; b: HandPose }; expr: Expr; travel: number } {
    let i = 0;
    for (let k = 0; k < this.acts.length; k++) if (this.acts[k].from <= f) i = k;
    const cur = this.solved(i, f);
    const since = f - this.acts[i].from;
    if (i > 0 && since < this.blend) {
      const prev = this.solved(i - 1, f);
      const k = ss((since + 1) / (this.blend + 1));
      const pose: Pose = { root: lerpV(prev.pose.root ?? [0, 0], cur.pose.root ?? [0, 0], k), rootRot: 0, bones: {} };
      const names = new Set([...Object.keys(prev.pose.bones), ...Object.keys(cur.pose.bones)]);
      for (const n of names) {
        const a = prev.pose.bones[n]?.rot ?? 0, b = cur.pose.bones[n]?.rot ?? 0;
        pose.bones[n] = { rot: a + wrap(b - a) * k, s: (prev.pose.bones[n]?.s ?? 1) + ((cur.pose.bones[n]?.s ?? 1) - (prev.pose.bones[n]?.s ?? 1)) * k };
      }
      return { pose, hands: k < 0.5 ? prev.hands : cur.hands, expr: k < 0.5 ? prev.expr : cur.expr, travel: cur.x };
    }
    return { pose: cur.pose, hands: cur.hands, expr: cur.expr, travel: cur.x };
  }
}

export type { Ctx as ActionCtx };
