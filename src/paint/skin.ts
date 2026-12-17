/**
 * 이어진 팔(스킨): 뼈 레이어(위팔·아래팔·손)의 관절 위치를 받아 소매를 한 덩어리 곡선으로 그린다.
 * 매 프레임 관절 위치로 다시 그리므로 팔꿈치가 끊기거나 겹치지 않고 둥글게 휜다.
 * 굽힌 정도에 따라 안쪽 주름이 생기고, 종 모양 소매 끝은 중력 쪽으로 처진다. 순수 계산(명령 목록을 만든다).
 */
import type { Op } from './engine';
import { mix } from './colorMix';

export interface SleeveStyle { color: string; trim?: string; light?: number; unit: number; line?: boolean; build?: number }
export interface SleeveSkin { kind: 'sleeve'; bones: [string, string, string]; style: SleeveStyle }
type V = [number, number];

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1]];
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k];
const len = (a: V) => Math.hypot(a[0], a[1]) || 1;
const norm = (a: V): V => mul(a, 1 / len(a));
const perp = (a: V): V => [-a[1], a[0]];
const f = (n: number) => Math.round(n * 10) / 10;
const pt = (p: V) => `${f(p[0])} ${f(p[1])}`;

/** 굽힌 각도(도, 0 = 곧음, 양수·음수 = 굽힌 방향) */
export function bendAngle(s: V, e: V, w: V): number {
  const a = norm(sub(e, s)), b = norm(sub(w, e));
  return (Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]) * 180) / Math.PI;
}

/** 소매 윤곽 패스(어깨 둥근 머리 → 팔꿈치 곡선 → 처진 종 모양 끝) */
export function sleevePath(s: V, e: V, w: V, st: SleeveStyle): { d: string; cuff: [V, V, V]; inner: V; bend: number } {
  const u = st.unit, k = st.build ?? 1;
  const ws = u * 0.17 * k, we = u * 0.15 * k, wc = u * 0.25 * k;
  const d1 = norm(sub(e, s)), d2 = norm(sub(w, e));
  const n1 = perp(d1), n2 = perp(d2);
  const nb = norm(add(n1, n2)); // 팔꿈치 이등분 법선
  const bend = bendAngle(s, e, w);
  const cosHalf = Math.max(0.35, (1 + d1[0] * d2[0] + d1[1] * d2[1]) / 2) ** 0.5; // 굽을수록 팔꿈치 폭을 보정
  const eL = add(e, mul(nb, we / cosHalf)), eR = add(e, mul(nb, -we / cosHalf));
  const sL = add(s, mul(n1, ws)), sR = add(s, mul(n1, -ws));
  // 종 모양 끝: 손목 앞쪽으로 조금 넘고, 중력 쪽(아래)으로 처짐
  const g: V = [0, 1];
  const cuffC = add(w, mul(d2, -u * 0.12));
  const droop = (side: V) => Math.max(0, side[0] * g[0] + side[1] * g[1]) * u * 0.22;
  const cL = add(add(cuffC, mul(n2, wc)), mul(g, droop(n2)));
  const cR = add(add(cuffC, mul(n2, -wc)), mul(g, droop(mul(n2, -1))));
  const cuffMid = add(add(w, mul(d2, u * 0.02)), mul(g, u * 0.06));
  const cap = add(s, mul(d1, -ws * 0.75));
  const d = `M${pt(sL)} Q ${pt(add(eL, mul(n1, ws * 0.12)))} ${pt(add(mul(add(eL, cL), 0.5), mul(n2, wc * 0.15)))} L${pt(cL)} Q ${pt(cuffMid)} ${pt(cR)} L${pt(add(mul(add(eR, cR), 0.5), mul(n2, -wc * 0.15)))} Q ${pt(add(eR, mul(n1, -ws * 0.12)))} ${pt(sR)} Q ${pt(add(cap, mul(n1, -ws * 1.0)))} ${pt(cap)} Q ${pt(add(cap, mul(n1, ws * 1.0)))} ${pt(sL)} Z`;
  // 굽힌 안쪽 = 굽은 방향 쪽 팔꿈치
  const inner = bend >= 0 ? eL : eR;
  return { d, cuff: [cL, cuffMid, cR], inner, bend };
}

export function sleeveOps(s: V, e: V, w: V, st: SleeveStyle): Op[] {
  const { d, cuff, inner, bend } = sleevePath(s, e, w, st);
  const u = st.unit;
  const dark = mix(st.color, '#0a0610', 0.6), lite = mix(st.color, '#fff3dc', 0.5);
  const ops: Op[] = [{ type: 'shade', d, color: st.color, light: st.light ?? -130, strength: 0.72, ...(st.line === false ? {} : { line: { color: mix(st.color, '#140a08', 0.7), width: Math.max(0.6, u * 0.018) } }) }];
  const inside: Op[] = [];
  // 팔 결을 따라 긴 주름(위팔·아래팔)
  const d1 = norm(sub(e, s)), d2 = norm(sub(w, e)), n1 = perp(d1), n2 = perp(d2);
  inside.push({ type: 'stroke', brush: 'soft', points: [add(add(s, mul(d1, u * 0.3)), mul(n1, u * 0.06)), add(e, mul(n1, u * 0.05))], size: u * 0.06, color: dark, opacity: 0.35, blend: 'multiply' });
  inside.push({ type: 'stroke', brush: 'soft', points: [add(e, mul(n2, -u * 0.06)), add(w, mul(n2, -u * 0.12))], size: u * 0.06, color: dark, opacity: 0.3, blend: 'multiply' });
  inside.push({ type: 'stroke', brush: 'soft', points: [add(add(s, mul(d1, u * 0.35)), mul(n1, -u * 0.08)), add(e, mul(n1, -u * 0.08))], size: u * 0.04, color: lite, opacity: 0.3, blend: 'screen' });
  // 팔꿈치 안쪽 주름: 굽힐수록 많고 진하게
  const amt = Math.min(1, Math.abs(bend) / 100);
  if (amt > 0.08) {
    const n = 2 + Math.round(amt * 3);
    for (let i = 0; i < n; i++) {
      const t = (i - (n - 1) / 2) * u * 0.07;
      const a = add(add(inner, mul(d1, -u * 0.18 + t)), mul(sub(e, inner), 0.15));
      const b = add(add(inner, mul(d2, u * 0.14 + t)), mul(sub(e, inner), 0.55));
      inside.push({ type: 'stroke', brush: 'soft', points: [a, add(mul(add(a, b), 0.5), mul(sub(e, inner), 0.25)), b], size: u * 0.045, color: dark, opacity: 0.25 + amt * 0.35, blend: 'multiply', taper: 0.3 });
    }
  }
  ops.push({ type: 'group', clip: d, ops: inside });
  if (st.trim) ops.push({ type: 'stroke', brush: 'ink', points: cuff.map((p) => add(p, mul(norm(sub(w, e)), -u * 0.03))), size: u * 0.06, color: st.trim, taper: 0 });
  return ops;
}

// ---------- 옷자락(치마·띠·망토) 스킨: 몸 행렬과 두 발 위치로 매 프레임 휘게 ----------
export interface RobeRest {
  /** 쉬는 자세 좌표(문서 좌표, 몸이 안 움직일 때) */
  X: number; waistY: number; hemY: number; hemW: number;
  ankles: [V, V]; // 앞발·뒷발 발목
  skirt: V[]; folds: V[][]; hem: V[]; sash: V[]; knot: V; tails: V[][]; mantle: V[][]; mantleTrim: V[][];
}
export interface RobeStyle { robe: string; trim: string; sash: string; mantle?: string | null; light?: number; unit: number; line?: boolean }
export interface RobeSkin { kind: 'robe'; bones: [string, string, string]; rest: RobeRest; style: RobeStyle }

type M = [number, number, number, number, number, number];
const ap = (m: M, p: V): V => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];

/** 점 하나 휘기: 몸 행렬로 옮긴 뒤, 아래로 갈수록(허리 0 → 단 1) 가까운 발 쪽 움직임을 더한다 */
export function deformRobe(r: RobeRest, mt: M, dF: V, dB: V, p: V): V {
  const w = ap(mt, p);
  const t = Math.min(1, Math.max(0, (p[1] - r.waistY) / Math.max(1, r.hemY - r.waistY))) ** 1.25;
  const wf = Math.min(1, Math.max(0, (p[0] - r.X) / Math.max(1, r.hemW) * 0.5 + 0.5));
  // 자락은 두 발을 감싼다: 앞쪽 가장자리는 더 앞선 발, 뒤쪽 가장자리는 더 뒤처진 발을 따른다(발이 엇갈려도 오므라들지 않음)
  let dR = Math.max(dF[0], dB[0]), dL = Math.min(dF[0], dB[0]);
  if (dR < 0) dR *= 0.3;
  if (dL > 0) dL *= 0.3;
  const dy = (dF[1] + dB[1]) * 0.5 * 0.3;
  return [w[0] + (dL * (1 - wf) + dR * wf) * t * 0.95, w[1] + dy * t];
}

/** 닫힌 점 목록 → 중점 이차 곡선 패스(꺾임 없이 부드럽게) */
export function smoothD(pts: V[]): string {
  const n = pts.length;
  if (n < 3) return 'M' + pts.map((p) => `${f(p[0])} ${f(p[1])}`).join(' L') + ' Z';
  const mid = (a: V, b: V): V => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let d = `M${pt(mid(pts[n - 1], pts[0]))}`;
  for (let i = 0; i < n; i++) d += ` Q ${pt(pts[i])} ${pt(mid(pts[i], pts[(i + 1) % n]))}`;
  return d + ' Z';
}

const poly = (pts: V[]) => pts.map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]);

export function robeOps(r: RobeRest, st: RobeStyle, mt: M, dF: V, dB: V): Op[] {
  const D = (p: V) => deformRobe(r, mt, dF, dB, p);
  const u = st.unit;
  const line = st.line === false ? undefined : (c: string) => ({ color: mix(c, '#140a08', 0.7), width: Math.max(0.6, u * 0.018) });
  const skirt = r.skirt.map(D);
  const skirtD = smoothD(skirt);
  const ops: Op[] = [];
  // 망토 뒤판이 치마 뒤로 가지 않게: 치마 → 띠 → 망토 순서
  ops.push({ type: 'shade', d: skirtD, color: st.robe, light: st.light ?? -130, strength: 0.72, ...(line ? { line: line(st.robe) } : {}) });
  const inside: Op[] = [];
  for (const [i, fl] of r.folds.entries()) {
    inside.push({ type: 'stroke', brush: 'soft', points: poly(fl.map(D)), size: u * 0.1, color: mix(st.robe, '#0a0610', 0.6), opacity: 0.42, blend: 'multiply' });
    if (i % 2 === 0) inside.push({ type: 'stroke', brush: 'soft', points: poly(fl.map((p) => D([p[0] + u * 0.07, p[1]]))), size: u * 0.05, color: mix(st.robe, '#fff3dc', 0.5), opacity: 0.32, blend: 'screen' });
  }
  ops.push({ type: 'group', clip: skirtD, ops: inside });
  const hem = r.hem.map(D);
  ops.push({ type: 'stroke', brush: 'ink', points: poly(hem.map((p) => [p[0], p[1] - u * 0.1])), size: u * 0.09, color: st.trim, taper: 0, opacity: 0.9 });
  for (let i = 1; i < hem.length - 1; i += 1) ops.push({ type: 'ellipse', cx: hem[i][0], cy: hem[i][1] - u * 0.09, rx: u * 0.025, ry: u * 0.025, fill: mix(st.trim, '#5a2a10', 0.4) });
  // 띠·매듭·늘어진 끝
  const sash = r.sash.map(D);
  ops.push({ type: 'shade', d: 'M' + sash.map((p) => `${f(p[0])} ${f(p[1])}`).join(' L') + ' Z', color: st.sash, light: st.light ?? -130, strength: 0.7, ...(line ? { line: line(st.sash) } : {}) });
  for (const tail of r.tails) { const tp = tail.map(D); ops.push({ type: 'shade', d: 'M' + tp.map((p) => `${f(p[0])} ${f(p[1])}`).join(' L') + ' Z', color: mix(st.sash, '#000', 0.06), light: st.light ?? -130, strength: 0.6, ...(line ? { line: line(st.sash) } : {}) }); }
  const k = D(r.knot);
  ops.push({ type: 'shade', ellipse: [k[0], k[1], u * 0.13, u * 0.11], color: st.sash, light: st.light ?? -130, strength: 0.7, ...(line ? { line: line(st.sash) } : {}) });
  // 망토
  if (st.mantle) for (const [i, pan] of r.mantle.entries()) {
    const pp = pan.map(D);
    const d = smoothD(pp);
    const c = i ? st.mantle : mix(st.mantle, '#000', 0.08);
    ops.push({ type: 'shade', d, color: c, light: st.light ?? -130, strength: 0.75, ...(line ? { line: line(c) } : {}) });
    const tr = r.mantleTrim[i];
    if (tr) ops.push({ type: 'stroke', brush: 'ink', points: poly(tr.map(D)), size: u * 0.07, color: st.trim, taper: 0, opacity: 0.85 });
  }
  return ops;
}

export type Skin = SleeveSkin | RobeSkin;
