/**
 * 캐릭터 만들기: 설명(키·보기 방향·나이·체형·피부·머리·수염·두건·옷·표정·자세·소품·빛)으로
 * 세부까지 그린 인물을 몸 부위 레이어(관절·부모 연결이 걸린 컷아웃 리그)로 만든다. 순수 계산이라 시험할 수 있다.
 * 부위마다 shade(입체 명암)·잉크 선·주름·머리카락 결·눈(흰자·홍채·동공·반사광·눈꺼풀·속눈썹)·손가락을 그린다.
 * 자세는 관절 회전 키(0프레임), 걷기·숨쉬기는 반복 키로 넣어 paint_animate로 바로 고칠 수 있다.
 */
import type { Op } from './engine';
import { mix } from './colorMix';
import type { Key, Motion } from './motion';
import type { RobeRest, RobeStyle, SleeveStyle } from './skin';

export type View = 'front' | 'three_quarter' | 'side' | 'back';
export type Expression = 'neutral' | 'determined' | 'joy' | 'sorrow' | 'surprise' | 'anger' | 'calm' | 'shout';
export type PosePreset = 'stand' | 'walk' | 'raise_staff' | 'pray' | 'point' | 'reach';
export type Joint = 'torso' | 'head' | 'arm_front_upper' | 'arm_front_fore' | 'arm_front_hand' | 'arm_back_upper' | 'arm_back_fore' | 'arm_back_hand' | 'leg_front' | 'leg_back';
export const VIEWS: View[] = ['front', 'three_quarter', 'side', 'back'];
export const EXPRESSIONS: Expression[] = ['neutral', 'determined', 'joy', 'sorrow', 'surprise', 'anger', 'calm', 'shout'];
export const POSES: PosePreset[] = ['stand', 'walk', 'raise_staff', 'pray', 'point', 'reach'];
export const JOINTS: Joint[] = ['torso', 'head', 'arm_front_upper', 'arm_front_fore', 'arm_front_hand', 'arm_back_upper', 'arm_back_fore', 'arm_back_hand', 'leg_front', 'leg_back'];

export interface CharSpec {
  name: string;
  x: number; y: number; height: number;
  view?: View; facing?: 'left' | 'right';
  age?: 'child' | 'young' | 'adult' | 'old';
  build?: 'slim' | 'average' | 'heavy';
  skin?: string;
  hair?: { style?: 'short' | 'long' | 'bald' | 'curly'; color?: string };
  beard?: { length?: number; color?: string } | null;
  headwrap?: { color?: string; band?: string } | null;
  robe?: { color?: string; trim?: string; sash?: string; mantle?: string | null };
  eyes?: string;
  expression?: Expression;
  pose?: PosePreset | Partial<Record<Joint, number>>;
  prop?: 'staff' | 'tablets' | 'none';
  light?: number;
  lines?: boolean;
  cycle?: 'walk' | 'idle' | 'none';
}

export interface Part { joint: Joint; layer: string; ops: Op[]; anchor: [number, number]; parent: Joint | null; keys: Key[]; follow?: number }
/** 이어진 소매(스킨): 뼈 세 개(위팔·아래팔·손)의 관절로 매 프레임 그림 */
export interface SleeveSpec { layer: string; bones: [Joint, Joint, Joint]; style: SleeveStyle; after: Joint }
export interface RobeSpec { layer: string; rest: RobeRest; style: RobeStyle; after: Joint }
export interface CharOut { parts: Part[]; order: Joint[]; sleeves: SleeveSpec[]; robe: RobeSpec; bounds: [number, number, number, number]; hipY: number }

const EXPR: Record<Expression, { brow: number; browUp: number; curve: number; open: number; eye: number }> = {
  neutral: { brow: 0, browUp: 0, curve: 0.05, open: 0, eye: 1 },
  determined: { brow: 12, browUp: -0.02, curve: -0.15, open: 0, eye: 0.82 },
  joy: { brow: -6, browUp: 0.03, curve: 0.75, open: 0.25, eye: 0.62 },
  sorrow: { brow: -16, browUp: 0.02, curve: -0.5, open: 0, eye: 0.78 },
  surprise: { brow: -4, browUp: 0.07, curve: 0, open: 0.75, eye: 1.3 },
  anger: { brow: 20, browUp: -0.03, curve: -0.55, open: 0.3, eye: 0.9 },
  calm: { brow: 0, browUp: 0.01, curve: 0.18, open: 0, eye: 0.55 },
  shout: { brow: 14, browUp: -0.01, curve: -0.2, open: 0.95, eye: 1.05 },
};

const POSE: Record<PosePreset, Partial<Record<Joint, number>>> = {
  stand: { torso: 2, head: -4, arm_front_upper: -6, arm_back_upper: 7, arm_front_fore: -12, arm_back_fore: 10, leg_front: 3, leg_back: -2 },
  walk: { leg_front: 16, leg_back: -16, arm_front_upper: -14, arm_back_upper: 14, arm_front_fore: -10, arm_back_fore: -10 },
  raise_staff: { arm_front_upper: -128, arm_front_fore: -14, arm_front_hand: 6, arm_back_upper: 10, arm_back_fore: -24, torso: -3, head: -8 },
  pray: { arm_front_upper: 22, arm_front_fore: 108, arm_back_upper: -22, arm_back_fore: -108, head: 8 },
  point: { arm_front_upper: -78, arm_front_fore: -8, arm_front_hand: -6, arm_back_upper: 8, arm_back_fore: 12, torso: -2, head: -3 },
  reach: { arm_front_upper: -55, arm_front_fore: -25, arm_back_upper: -30, arm_back_fore: -30, torso: 4 },
};

const DEF = { skin: '#c98d62', hair: '#3a2618', eyes: '#4a2e1c', robe: '#8a5a3a', trim: '#d9b26a', sash: '#6a2a2a', wrap: '#d8ccb0', band: '#5a3a26' };

/** 캐릭터 부위들(문서 좌표) */
export function buildCharacter(s: CharSpec): CharOut {
  const view = s.view ?? 'three_quarter';
  const H = Math.max(40, s.height);
  const hh = H / (s.age === 'child' ? 4.8 : 6.6);
  const hw = hh * 0.8;
  const bw = s.build === 'slim' ? 0.88 : s.build === 'heavy' ? 1.18 : 1;
  const narrow = view === 'front' || view === 'back' ? 1 : view === 'three_quarter' ? 0.78 : 0.5;
  const X = s.x, Y = s.y;
  const skin = s.skin ?? DEF.skin;
  const old = s.age === 'old';
  const hairC = s.hair?.color ?? (old ? '#d8d2c8' : DEF.hair);
  const robe = s.robe?.color ?? DEF.robe, trim = s.robe?.trim ?? DEF.trim, sash = s.robe?.sash ?? DEF.sash;
  const L = s.light ?? -130;
  const ink = s.lines === false ? undefined : { color: 'rgba(30,18,14,0.85)', width: Math.max(0.6, hh * 0.018) };
  const lineOf = (c: string) => (ink ? { color: mix(c, '#140a08', 0.62), width: ink.width * 0.8 } : undefined);
  const shade = (d: string, color: string, extra: Partial<Extract<Op, { type: 'shade' }>> = {}): Op => ({ type: 'shade', d, color, light: L, line: lineOf(color), ...extra });
  const shadeE = (e: [number, number, number, number], color: string, extra: Partial<Extract<Op, { type: 'shade' }>> = {}): Op => ({ type: 'shade', ellipse: e, color, light: L, line: lineOf(color), ...extra });
  const st = (pts: number[][], size: number, color: string, extra: Partial<Extract<Op, { type: 'stroke' }>> = {}): Op => ({ type: 'stroke', brush: 'ink', points: pts, size, color, ...extra });
  const soft = (pts: number[][], size: number, color: string, opacity: number, blend?: 'multiply' | 'screen'): Op => ({ type: 'stroke', brush: 'soft', points: pts, size, color, opacity, ...(blend ? { blend } : {}) });
  const f2 = (n: number) => Math.round(n * 10) / 10;
  const P = (...xy: number[]) => { let o = ''; for (let i = 0; i < xy.length; i += 2) o += `${i ? ' ' : ''}${f2(xy[i])} ${f2(xy[i + 1])}`; return o; };
  const fwd = view === 'front' || view === 'back' ? 0 : 1; // 얼굴이 오른쪽을 본다(왼쪽은 마지막에 뒤집음)

  // ---------- 관절 ----------
  const neck: [number, number] = [X + fwd * hw * 0.05, Y - H + hh * 0.98];
  const sw = hh * (view === 'front' || view === 'back' ? 0.84 : 0.95) * bw * narrow;
  const shY = Y - H + hh * 1.45;
  const shF: [number, number] = view === 'front' || view === 'back' ? [X + sw * 0.86, shY] : [X + sw * 0.55, shY];
  const shB: [number, number] = view === 'front' || view === 'back' ? [X - sw * 0.86, shY] : [X - sw * 0.5, shY + hh * 0.02];
  const upper = hh * 1.18, fore = hh * 1.02;
  const hipY = Y - H + hh * 3.75;
  const hip: [number, number] = [X, hipY];
  const legF: [number, number] = [X + hh * 0.3 * narrow, hipY + hh * 0.1];
  const legB: [number, number] = [X - hh * 0.3 * narrow, hipY + hh * 0.1];
  const elbowF: [number, number] = [shF[0] + hh * 0.06, shF[1] + upper], wristF: [number, number] = [elbowF[0], elbowF[1] + fore];
  const elbowB: [number, number] = [shB[0] - hh * 0.06, shB[1] + upper], wristB: [number, number] = [elbowB[0], elbowB[1] + fore];

  // ---------- 다리(긴 옷 아래 발목·샌들) ----------
  const leg = (h: [number, number], back: boolean): Op[] => {
    const ankY = Y - hh * 0.22, lw = hh * 0.2 * bw;
    const x = h[0];
    const sk = back ? mix(skin, '#000', 0.12) : skin;
    const kneeY = Y - hh * 1.6; // 무릎 아래만(위는 옷자락이 덮음)
    const d = `M${P(x - lw * 0.85, kneeY)} L${P(x + lw * 0.85, kneeY)} C ${P(x + lw * 0.9, kneeY + hh * 0.5, x + lw * 0.75, ankY - hh * 0.4, x + lw * 0.6, ankY)} L${P(x - lw * 0.6, ankY)} C ${P(x - lw * 0.75, ankY - hh * 0.4, x - lw * 0.95, kneeY + hh * 0.5, x - lw * 0.85, kneeY)} Z`;
    const toe = fwd ? hh * 0.5 : hh * 0.12;
    const foot = `M${P(x - lw * 0.9, ankY - hh * 0.05)} C ${P(x - lw, Y - hh * 0.02, x - lw, Y, x - lw * 0.6, Y)} L${P(x + toe, Y)} C ${P(x + toe + hh * 0.08, Y, x + toe + hh * 0.06, Y - hh * 0.12, x + toe - hh * 0.05, Y - hh * 0.14)} L${P(x + lw * 0.8, ankY - hh * 0.05)} Z`;
    const sole = `M${P(x - lw, Y)} L${P(x + toe + hh * 0.06, Y)} L${P(x + toe + hh * 0.06, Y + hh * 0.04)} L${P(x - lw, Y + hh * 0.04)} Z`;
    return [
      shade(d, sk, { strength: 0.6 }),
      shade(foot, sk, { strength: 0.6 }),
      { type: 'path', d: sole, fill: '#4a3020' },
      st([[x - lw * 0.8, ankY + hh * 0.02], [x + toe * 0.6, Y - hh * 0.1]], hh * 0.035, '#5a3a22', { taper: 0 }),
      st([[x - lw * 0.6, ankY + hh * 0.08], [x + lw * 0.8, ankY - hh * 0.02]], hh * 0.03, '#5a3a22', { taper: 0 }),
    ];
  };

  // ---------- 몸통(긴 옷·띠·주름·망토) ----------
  const top = neck[1] + hh * 0.05, hem = Y - hh * 0.18;
  const wW = sw * 0.86 / narrow * (narrow < 1 ? Math.max(0.62, narrow) : 1), hemW = sw * 1.3 * (s.build === 'heavy' ? 1.1 : 1) / narrow * (narrow < 1 ? Math.max(0.62, narrow) : 1);
  const lean = fwd ? hh * 0.08 : 0;
  const waistY = hipY - hh * 0.14;
  const torsoOps = (): Op[] => {
    // 윗옷(목 → 허리 조금 아래). 치마·띠·망토는 옷자락 스킨이 몸과 두 발을 따라 그린다
    const low = waistY + hh * 0.35;
    const d = `M${P(X - hw * 0.28, top)} C ${P(X - sw * 0.55, top + hh * 0.06, shB[0] - hh * 0.12, shY - hh * 0.16, shB[0] - hh * 0.16, shY + hh * 0.18)} `
      + `C ${P(X - wW * 1.04, shY + hh * 0.8, X - wW * 1.02, waistY - hh * 0.4, X - wW * 1.0, low)} L${P(X + wW * 1.0, low)} `
      + `C ${P(X + wW * 1.02, waistY - hh * 0.4, X + wW * 1.04, shY + hh * 0.8, shF[0] + hh * 0.16, shY + hh * 0.18)} `
      + `C ${P(shF[0] + hh * 0.12, shY - hh * 0.16, X + sw * 0.55, top + hh * 0.06, X + hw * 0.28, top)} Z`;
    const ops: Op[] = [shade(d, robe, { strength: 0.75 })];
    ops.push({ type: 'group', clip: d, ops: [
      st([[X - hw * 0.28, top], [X, top + hh * 0.55], [X + hw * 0.28, top]], hh * 0.03, mix(robe, '#140a08', 0.6), { taper: 0.1 }),
      soft([[shB[0] + hh * 0.2, shY + hh * 0.3], [X - hh * 0.1, waistY - hh * 0.1]], hh * 0.08, mix(robe, '#0a0610', 0.6), 0.35, 'multiply'),
      soft([[shF[0] - hh * 0.2, shY + hh * 0.3], [X + hh * 0.15, waistY - hh * 0.15]], hh * 0.08, mix(robe, '#0a0610', 0.6), 0.3, 'multiply'),
      soft([[X - hh * 0.05, top + hh * 0.7], [X + hh * 0.05, waistY]], hh * 0.05, mix(robe, '#fff3dc', 0.5), 0.25, 'screen'),
    ] });
    return ops;
  };
  /** 옷자락 쉬는 모양(점 목록) */
  const robeRest = (): RobeRest => {
    const V = (x: number, y: number): [number, number] => [x, y];
    const N = 12;
    const left: [number, number][] = [], right: [number, number][] = [], hemPts: [number, number][] = [];
    for (let i = 0; i <= N; i++) { const t = i / N; const e = t ** 1.15; left.push(V(X - wW * (1 - e) - hemW * 0.98 * e + Math.sin(t * Math.PI) * -hh * 0.03, waistY - hh * 0.1 + (hem - waistY + hh * 0.1) * t)); }
    const HN = 28;
    for (let i = 0; i <= HN; i++) { const t = i / HN; const x0 = X - hemW, x1 = X + hemW + lean, cx = X + lean; const a = (1 - t) ** 2, b = 2 * t * (1 - t), c = t * t; const wave = Math.sin(t * Math.PI * 7) * hh * 0.045 * Math.sin(t * Math.PI); hemPts.push(V(a * x0 + b * cx + c * x1, a * hem + b * (hem + hh * 0.12) + c * hem + wave)); }
    for (let i = N; i >= 0; i--) { const t = i / N; const e = t ** 1.15; right.push(V(X + wW * (1 - e) + (hemW * 0.98 + lean) * e + Math.sin(t * Math.PI) * hh * 0.03, waistY - hh * 0.1 + (hem - waistY + hh * 0.1) * t)); }
    const skirt = [...left, ...hemPts.slice(1, -1), ...right];
    const folds: [number, number][][] = [];
    // 주름은 옷단 물결의 골(t = (k+0.5)/7)로 내려간다
    for (let k = 0; k < 7; k++) { const t = (k + 0.75) / 7; const hx = X - hemW + (2 * hemW + lean) * t; const x0 = X + (t - 0.5) * wW * 1.3; folds.push([V(x0, waistY + hh * 0.3), V((x0 * 0.45 + hx * 0.55) + (k % 2 ? hh * 0.05 : -hh * 0.04), (waistY + hem) / 2), V(hx, hem + hh * 0.02)]); }
    const sash = [V(X - wW * 1.05, waistY), V(X - wW * 0.5, waistY + hh * 0.07), V(X, waistY + hh * 0.1), V(X + wW * 0.5, waistY + hh * 0.07), V(X + wW * 1.05, waistY), V(X + wW * 1.05, waistY + hh * 0.26), V(X + wW * 0.5, waistY + hh * 0.33), V(X, waistY + hh * 0.36), V(X - wW * 0.5, waistY + hh * 0.33), V(X - wW * 1.05, waistY + hh * 0.26)];
    const kx = X + (fwd ? wW * 0.45 : wW * 0.3), ky = hipY + hh * 0.02;
    const tails = [
      [V(kx - hh * 0.06, ky + hh * 0.06), V(kx - hh * 0.1, ky + hh * 0.5), V(kx - hh * 0.14, ky + hh * 0.93), V(kx + hh * 0.02, ky + hh * 0.9), V(kx + hh * 0.04, ky + hh * 0.5), V(kx + hh * 0.05, ky + hh * 0.08)],
      [V(kx + hh * 0.02, ky + hh * 0.06), V(kx + hh * 0.08, ky + hh * 0.45), V(kx + hh * 0.12, ky + hh * 0.78), V(kx + hh * 0.24, ky + hh * 0.72), V(kx + hh * 0.16, ky + hh * 0.4), V(kx + hh * 0.1, ky + hh * 0.04)],
    ];
    const mantle: [number, number][][] = [], mantleTrim: [number, number][][] = [];
    if (s.robe?.mantle) for (const sgn of [-1, 1]) {
      const sh = sgn < 0 ? shB : shF, ln = sgn > 0 ? lean : 0;
      const outerTop = V(sh[0] + sgn * hh * 0.26, sh[1] + hh * 0.15), outerBot = V(X + sgn * hemW * 0.95 + ln, hem - hh * 0.5);
      const pan: [number, number][] = [V(X + sgn * hw * 0.3, top), V(X + sgn * sw * 0.55, top - hh * 0.03), V(sh[0] + sgn * hh * 0.2, sh[1] - hh * 0.12)];
      for (let k = 0; k <= 6; k++) { const t = k / 6; pan.push(V(outerTop[0] + (outerBot[0] - outerTop[0]) * t + sgn * Math.sin(t * Math.PI) * hh * 0.05, outerTop[1] + (outerBot[1] - outerTop[1]) * t)); }
      pan.push(V(X + sgn * hemW * 0.75 + ln, hem - hh * 0.28), V(X + sgn * wW * 0.62 + ln * 0.5, hem - hh * 0.55), V(X + sgn * wW * 0.55, hem - hh * 0.72));
      for (let k = 1; k <= 5; k++) { const t = k / 6; pan.push(V(X + sgn * (wW * 0.55 - (wW * 0.55 - hw * 0.3) * t ** 0.8), hem - hh * 0.72 - (hem - hh * 0.72 - top) * t)); }
      mantle.push(pan);
      mantleTrim.push([V(X + sgn * hw * 0.3, top), V(X + sgn * wW * 0.5, (top + hem) / 2), V(X + sgn * wW * 0.55, hem - hh * 0.72)]);
    }
    const ankY = Y - hh * 0.22;
    return { X, waistY, hemY: hem, hemW, ankles: [V(legF[0], ankY), V(legB[0], ankY)], skirt, folds, hem: hemPts, sash, knot: V(kx, ky), tails, mantle, mantleTrim };
  };

  const raised = s.pose === 'raise_staff';
  const hand = (wr: [number, number], back: boolean, holds: 'staff' | 'tablets' | 'none'): Op[] => {
    const sk = back ? mix(skin, '#000', 0.12) : skin;
    const ops: Op[] = [];
    const cx = wr[0], cy = wr[1] + hh * 0.16;
    if (holds === 'staff') {
      // 지팡이는 손을 지나 위아래로(손이 돌면 같이 돈다)
      // 쥔 자리: 서 있으면 가운데(땅까지), 들어 올리면 아래쪽(손 위로 길게 = 돌기 전 아래 방향)
      const dn = raised ? H * 0.72 : H * 0.42, up = raised ? H * 0.1 : H * 0.62;
      ops.push({ type: 'stroke', brush: 'ink', points: [[cx + hh * 0.02, cy + dn], [cx, cy], [cx - hh * 0.01, cy - up]], size: hh * 0.075, color: '#5a3a1e', taper: 0, smooth: false });
      ops.push(soft([[cx + hh * 0.03, cy + dn - hh * 0.05], [cx + hh * 0.01, cy - up + hh * 0.05]], hh * 0.025, '#c79a62', 0.55, 'screen'));
      ops.push(shadeE([cx + hh * 0.02, cy + dn, hh * 0.06, hh * 0.05], '#4a2e16', { strength: 0.6 }));
    }
    if (holds === 'tablets') {
      for (const dx of [-hh * 0.28, hh * 0.08]) {
        const tx = cx + dx, ty = cy - hh * 0.75;
        const d = `M${P(tx, ty + hh * 0.9)} L${P(tx, ty + hh * 0.18)} Q ${P(tx + hh * 0.17, ty - hh * 0.05, tx + hh * 0.34, ty + hh * 0.18)} L${P(tx + hh * 0.34, ty + hh * 0.9)} Z`;
        ops.push(shade(d, '#b9b2a2', { strength: 0.6 }));
        for (let k = 0; k < 5; k++) ops.push(st([[tx + hh * 0.06, ty + hh * (0.3 + k * 0.11)], [tx + hh * 0.28, ty + hh * (0.3 + k * 0.11)]], hh * 0.018, '#6a6254', { taper: 0 }));
      }
    }
    // 손바닥 + 손가락(쥔 모양) + 엄지. 손 크기 ≈ 얼굴 높이의 0.7
    const u = hh * 0.2;
    ops.push(shadeE([cx, cy, u * 1.05, u * 1.2], sk, { strength: 0.55 }));
    for (let i = 0; i < 4; i++) {
      const fy = cy - u * 0.55 + i * u * 0.42;
      ops.push(shade(`M${P(cx + u * 0.1, fy - u * 0.2)} Q ${P(cx + u * 1.25, fy - u * 0.26, cx + u * 1.15, fy + u * 0.2)} L${P(cx + u * 0.1, fy + u * 0.24)} Z`, sk, { strength: 0.5 }));
      ops.push(st([[cx + u * 0.75, fy - u * 0.12], [cx + u * 0.82, fy + u * 0.14]], u * 0.06, mix(sk, '#2a140c', 0.55), { taper: 0.3, opacity: 0.7 }));
    }
    ops.push(shade(`M${P(cx - u * 0.6, cy - u * 0.6)} Q ${P(cx - u * 0.2, cy - u * 1.5, cx + u * 0.85, cy - u * 0.8)} L${P(cx + u * 0.5, cy - u * 0.3)} Z`, mix(sk, '#000', 0.05), { strength: 0.5 }));
    return ops;
  };

  // ---------- 머리(얼굴·눈·코·입·주름·수염·머리카락·두건) ----------
  const headOps = (): Op[] => {
    const ex = EXPR[s.expression ?? 'neutral'];
    const hx = X + fwd * hw * 0.08, hy = Y - H + hh * 0.5;
    const rx = hw / 2 * (view === 'side' ? 0.92 : 1), ry = hh / 2;
    const ops: Op[] = [];
    // 목
    ops.push(shade(`M${P(hx - hw * 0.2, hy + ry * 0.55)} L${P(hx + hw * 0.2, hy + ry * 0.55)} L${P(hx + hw * 0.24, neck[1] + hh * 0.12)} L${P(hx - hw * 0.24, neck[1] + hh * 0.12)} Z`, mix(skin, '#000', 0.12), { strength: 0.6 }));
    const shift = view === 'three_quarter' ? rx * 0.26 : view === 'side' ? rx * 0.55 : 0;
    const face = view === 'side'
      ? `M${P(hx - rx, hy - ry * 0.1)} C ${P(hx - rx, hy - ry * 1.05, hx + rx * 0.9, hy - ry * 1.1, hx + rx * 0.95, hy - ry * 0.25)} L${P(hx + rx * 1.2, hy + ry * 0.12)} L${P(hx + rx * 1.0, hy + ry * 0.2)} C ${P(hx + rx * 1.05, hy + ry * 0.55, hx + rx * 0.9, hy + ry * 0.95, hx + rx * 0.4, hy + ry)} C ${P(hx - rx * 0.2, hy + ry, hx - rx * 0.6, hy + ry * 0.7, hx - rx, hy - ry * 0.1)} Z`
      : `M${P(hx + shift * 0.3, hy - ry)} C ${P(hx + rx * 1.02 + shift * 0.2, hy - ry, hx + rx * 1.02 + shift * 0.1, hy + ry * 0.2, hx + rx * 0.7 + shift * 0.4, hy + ry * 0.72)} Q ${P(hx + shift * 0.5, hy + ry * 1.08, hx - rx * 0.7 + shift * 0.2, hy + ry * 0.72)} C ${P(hx - rx * 1.04 - shift * 0.15, hy + ry * 0.2, hx - rx * 1.04 - shift * 0.2, hy - ry, hx + shift * 0.3, hy - ry)} Z`;
    // 귀
    if (view !== 'side') for (const sgn of view === 'three_quarter' ? [-1] : [-1, 1]) ops.push(shadeE([hx + sgn * rx * (view === 'three_quarter' ? 0.92 : 0.98), hy + ry * 0.05, rx * 0.14, ry * 0.2], skin, { strength: 0.6 }));
    else ops.push(shadeE([hx - rx * 0.15, hy + ry * 0.05, rx * 0.16, ry * 0.22], skin, { strength: 0.6 }));
    ops.push(shade(face, skin, { strength: 0.65 }));
    if (view === 'back') {
      ops.length = 1;
      ops.push(shadeE([hx, hy, rx, ry], skin));
      ops.push(...hairAndWrap(hx, hy, rx, ry, true));
      return ops;
    }
    const fo: Op[] = []; // 얼굴 안(잘라 그림)
    const fx = hx + shift; // 얼굴 가운데선
    const eyeY = hy - ry * 0.02 - ex.browUp * ry * 0.2;
    const eyes: { x: number; k: number }[] = view === 'front' ? [{ x: fx - rx * 0.4, k: 1 }, { x: fx + rx * 0.4, k: 1 }] : view === 'three_quarter' ? [{ x: fx - rx * 0.5, k: 0.72 }, { x: fx + rx * 0.3, k: 1 }] : [{ x: hx + rx * 0.62, k: 0.85 }];
    // 볼·광대 명암, 눈두덩
    fo.push(soft([[fx - rx * 0.75, hy + ry * 0.25], [fx - rx * 0.55, hy + ry * 0.55]], rx * 0.45, '#d06050', 0.12));
    if (view !== 'side') fo.push(soft([[fx + rx * 0.55, hy + ry * 0.25], [fx + rx * 0.45, hy + ry * 0.5]], rx * 0.35, '#d06050', 0.1));
    for (const e of eyes) fo.push(soft([[e.x - rx * 0.22 * e.k, eyeY - ry * 0.12], [e.x + rx * 0.22 * e.k, eyeY - ry * 0.12]], ry * 0.18, mix(skin, '#3a1a10', 0.6), 0.35, 'multiply'));
    // 눈
    const ew = rx * 0.27, eh = Math.max(ry * 0.04, ry * 0.11 * ex.eye);
    for (const e of eyes) {
      const w = ew * e.k;
      const almond = `M${P(e.x - w, eyeY)} Q ${P(e.x, eyeY - eh * 1.5, e.x + w, eyeY - eh * 0.1)} Q ${P(e.x, eyeY + eh * 1.1, e.x - w, eyeY)} Z`;
      fo.push({ type: 'path', d: almond, fill: '#f3ece2' });
      const ix = e.x + (view === 'front' ? 0 : w * 0.25);
      fo.push({ type: 'group', clip: almond, ops: [
        { type: 'ellipse', cx: ix, cy: eyeY, rx: eh * 0.95 * Math.min(1, 1 / ex.eye) * Math.max(0.8, e.k), ry: eh * 1.0 * Math.min(1.1, 1 / Math.max(0.6, ex.eye)), fill: s.eyes ?? DEF.eyes },
        { type: 'ellipse', cx: ix, cy: eyeY, rx: eh * 0.45, ry: eh * 0.5, fill: '#0c0806' },
        { type: 'ellipse', cx: ix + eh * 0.3, cy: eyeY - eh * 0.35, rx: eh * 0.2, ry: eh * 0.2, fill: '#ffffff', opacity: 0.95 },
        soft([[e.x - w, eyeY - eh], [e.x + w, eyeY - eh]], eh * 1.2, '#5a3020', 0.35, 'multiply'),
      ] });
      // 윗눈꺼풀(굵은 선)·속눈썹·아랫눈꺼풀
      fo.push(st([[e.x - w * 1.05, eyeY + eh * 0.05], [e.x - w * 0.2, eyeY - eh * 1.15], [e.x + w * 0.6, eyeY - eh * 0.85], [e.x + w * 1.05, eyeY - eh * 0.05]], ry * 0.035, '#1a0e0a', { taper: 0.25 }));
      fo.push(st([[e.x - w * 0.8, eyeY + eh * 0.55], [e.x + w * 0.7, eyeY + eh * 0.6]], ry * 0.012, mix(skin, '#2a140c', 0.6), { taper: 0.4, opacity: 0.7 }));
      fo.push(st([[e.x - w * 0.9, eyeY - eh * 1.55], [e.x, eyeY - eh * 2.05], [e.x + w * 0.9, eyeY - eh * 1.5]], ry * 0.012, mix(skin, '#2a140c', 0.55), { taper: 0.4, opacity: 0.6 }));
      if (old) {
        fo.push(st([[e.x - w * 0.7, eyeY + eh * 1.3], [e.x + w * 0.6, eyeY + eh * 1.45]], ry * 0.012, mix(skin, '#2a140c', 0.5), { taper: 0.4, opacity: 0.55 }));
        const ox = e.x + (e.x >= fx ? w * 1.25 : -w * 1.25), dir = e.x >= fx ? 1 : -1;
        for (let k = -1; k <= 1; k++) fo.push(st([[ox, eyeY + k * eh * 0.6], [ox + dir * rx * 0.12, eyeY + k * eh * 1.1]], ry * 0.01, mix(skin, '#2a140c', 0.5), { taper: 0.5, opacity: 0.5 }));
      }
      // 눈썹(표정 기울기)
      const inner = e.x < fx ? 1 : -1;
      const by = eyeY - ry * 0.25 - ex.browUp * ry;
      const tilt = (ex.brow / 90) * ry * 0.6;
      const bx0 = e.x - w * 1.1 * inner * -1, bx1 = e.x + w * 1.1 * inner * -1;
      const browPts = view === 'side' ? [[e.x - w, by + tilt * 0.3], [e.x + w * 0.2, by - ry * 0.05], [e.x + w * 1.05, by + tilt * 0.6]] : [[bx0, by - tilt * 0.2], [e.x, by - ry * 0.05], [bx1, by + tilt]];
      fo.push({ type: 'stroke', brush: 'oil', points: browPts, size: ry * 0.08 * (old ? 1.2 : 1), color: s.hair?.color && !old ? s.hair.color : mix(hairC, '#2a1a10', old ? 0.2 : 0), taper: 0.35 });
    }
    // 코
    const noseY = hy + ry * 0.3;
    if (view === 'side') {
      fo.push(soft([[hx + rx * 0.95, hy - ry * 0.2], [hx + rx * 1.1, noseY - ry * 0.05]], rx * 0.08, '#fff0dc', 0.4, 'screen'));
      fo.push({ type: 'ellipse', cx: hx + rx * 1.0, cy: noseY + ry * 0.02, rx: rx * 0.05, ry: ry * 0.025, fill: '#5a2a1a', opacity: 0.7 });
    } else {
      const nx = fx + (view === 'three_quarter' ? rx * 0.12 : 0);
      fo.push(soft([[nx - rx * 0.06, eyeY + ry * 0.05], [nx - rx * 0.1, noseY - ry * 0.05]], rx * 0.1, mix(skin, '#3a1a10', 0.6), 0.35, 'multiply'));
      fo.push(soft([[nx + rx * 0.03, eyeY + ry * 0.05], [nx + rx * 0.05, noseY - ry * 0.1]], rx * 0.06, '#fff0dc', 0.45, 'screen'));
      fo.push(shadeE([nx, noseY, rx * 0.16, ry * 0.08], skin, { strength: 0.5, line: undefined }));
      for (const sgn of [-1, 1]) fo.push({ type: 'ellipse', cx: nx + sgn * rx * 0.08, cy: noseY + ry * 0.04, rx: rx * 0.04, ry: ry * 0.022, fill: '#4a2014', opacity: 0.75 });
      fo.push(st([[nx - rx * 0.14, noseY + ry * 0.02], [nx - rx * 0.05, noseY + ry * 0.07], [nx + rx * 0.05, noseY + ry * 0.07], [nx + rx * 0.14, noseY + ry * 0.02]], ry * 0.015, mix(skin, '#2a140c', 0.6), { taper: 0.3, opacity: 0.7 }));
    }
    // 입(표정)
    const mx = view === 'side' ? hx + rx * 0.82 : fx + (view === 'three_quarter' ? rx * 0.08 : 0), my = hy + ry * 0.55;
    const mw = view === 'side' ? rx * 0.18 : rx * (view === 'three_quarter' ? 0.3 : 0.34);
    const cv = ex.curve * ry * 0.12;
    if (ex.open > 0.05) {
      const oh = ry * 0.16 * ex.open;
      const mouth = `M${P(mx - mw, my - cv)} Q ${P(mx, my + cv * 0.5 - oh * 0.4, mx + mw, my - cv)} Q ${P(mx, my + oh * 1.6 + cv, mx - mw, my - cv)} Z`;
      fo.push({ type: 'path', d: mouth, fill: '#3a1210' });
      fo.push({ type: 'group', clip: mouth, ops: [{ type: 'rect', x: mx - mw, y: my - cv - oh * 0.3, w: mw * 2, h: oh * 0.45, fill: '#efe6d8' }, { type: 'ellipse', cx: mx, cy: my + oh, rx: mw * 0.5, ry: oh * 0.5, fill: '#a0403a' }] });
      fo.push({ type: 'path', d: mouth, stroke: { color: '#2a0e0a', width: ry * 0.02 } });
    } else {
      fo.push(st([[mx - mw, my - cv], [mx, my + cv * 0.6], [mx + mw, my - cv]], ry * 0.028, '#5a2420', { taper: 0.3 }));
      fo.push(soft([[mx - mw * 0.6, my + ry * 0.08], [mx + mw * 0.6, my + ry * 0.08]], ry * 0.06, mix(skin, '#3a1a10', 0.5), 0.3, 'multiply'));
    }
    // 나이 주름
    if (old) {
      for (let k = 0; k < 3; k++) fo.push(st([[fx - rx * 0.45, hy - ry * (0.48 + k * 0.1)], [fx, hy - ry * (0.52 + k * 0.1)], [fx + rx * 0.45, hy - ry * (0.48 + k * 0.1)]], ry * 0.012, mix(skin, '#2a140c', 0.5), { taper: 0.4, opacity: 0.55 }));
      if (view !== 'side') for (const sgn of [-1, 1]) fo.push(st([[fx + sgn * rx * 0.2, noseY - ry * 0.02], [fx + sgn * rx * 0.36, my + ry * 0.05]], ry * 0.016, mix(skin, '#2a140c', 0.5), { taper: 0.4, opacity: 0.6 }));
    }
    ops.push({ type: 'group', clip: face, ops: fo });
    // 수염
    const beardLen = s.beard === null ? 0 : s.beard?.length ?? (old ? 0.8 : 0);
    if (beardLen > 0) {
      const bc = s.beard?.color ?? hairC;
      const by0 = hy + ry * 0.22, chin = hy + ry * (0.95 + beardLen * 1.6);
      const bxL = view === 'side' ? hx + rx * 0.05 : fx - rx * 0.95, bxR = view === 'side' ? hx + rx * 1.0 : fx + rx * 0.95;
      const tipX = view === 'side' ? hx + rx * 0.75 : fx + (view === 'three_quarter' ? rx * 0.15 : 0);
      const beard = `M${P(bxL, hy - ry * 0.05)} C ${P(bxL - rx * 0.05, by0 + ry * 0.4, tipX - rx * 0.5, chin - ry * 0.2, tipX, chin)} C ${P(tipX + rx * 0.5, chin - ry * 0.2, bxR + rx * 0.05, by0 + ry * 0.4, bxR, hy - ry * 0.05)} `
        + `C ${P(bxR - rx * 0.1, hy + ry * 0.4, mx + mw * 1.3, my - ry * 0.2, mx, my - ry * 0.18)} C ${P(mx - mw * 1.3, my - ry * 0.2, bxL + rx * 0.1, hy + ry * 0.4, bxL, hy - ry * 0.05)} Z`;
      ops.push(shade(beard, bc, { strength: 0.6, line: lineOf(bc) }));
      const strands: Op[] = [];
      for (let i = 0; i < 46; i++) {
        const t = (i + 0.5) / 46;
        const sx0 = bxL + (bxR - bxL) * t;
        const top = hy + ry * (0.1 + Math.abs(t - 0.5) * 0.3);
        const endX = tipX + (sx0 - tipX) * 0.35, endY = chin - Math.abs(t - 0.5) * ry * beardLen * 1.2;
        strands.push({ type: 'stroke', brush: 'ink', points: [[sx0, top], [(sx0 + endX) / 2 + (i % 3 - 1) * rx * 0.04, (top + endY) / 2], [endX, endY]], size: ry * 0.014, color: i % 3 ? mix(bc, '#fff', 0.35) : mix(bc, '#000', 0.4), taper: 0.5, opacity: 0.7 });
      }
      ops.push({ type: 'group', clip: beard, ops: strands });
      // 콧수염
      const mus = `M${P(mx - mw * 1.25, my + ry * 0.02)} Q ${P(mx - mw * 0.5, my - ry * 0.2, mx, my - ry * 0.1)} Q ${P(mx + mw * 0.5, my - ry * 0.2, mx + mw * 1.25, my + ry * 0.02)} Q ${P(mx, my - ry * 0.02, mx - mw * 1.25, my + ry * 0.02)} Z`;
      ops.push(shade(mus, bc, { strength: 0.55 }));
      if (ex.open > 0.05) ops.push({ type: 'path', d: `M${P(mx - mw * 0.7, my + ry * 0.04)} Q ${P(mx, my + ry * 0.12 * ex.open + ry * 0.05, mx + mw * 0.7, my + ry * 0.04)} Z`, fill: '#3a1210' });
    }
    ops.push(...hairAndWrap(hx, hy, rx, ry, false));
    return ops;
  };

  const hairAndWrap = (hx: number, hy: number, rx: number, ry: number, back: boolean): Op[] => {
    const ops: Op[] = [];
    const wrap = s.headwrap === null ? null : s.headwrap ?? (old ? { color: DEF.wrap } : null);
    if (wrap) {
      const wc = wrap.color ?? DEF.wrap, band = wrap.band ?? DEF.band;
      const fall = hh * 1.15, side = view === 'side' ? -1 : 0;
      const w = `M${P(hx - rx * 1.25 + side * rx * 0.3, hy + fall)} C ${P(hx - rx * 1.35, hy - ry * 0.2, hx - rx * 1.1, hy - ry * 1.25, hx, hy - ry * 1.2)} C ${P(hx + rx * 1.1, hy - ry * 1.25, hx + rx * 1.35, hy - ry * 0.2, hx + rx * (view === 'side' ? 0.6 : 1.25), hy + fall)} `
        + (back ? `Z` : `L${P(hx + rx * (view === 'side' ? 0.5 : 0.95), hy + fall * 0.9)} C ${P(hx + rx * 1.05, hy, hx + rx * 0.95, hy - ry * 0.55, hx + rx * 0.3, hy - ry * 0.62)} L${P(hx - rx * 0.3, hy - ry * 0.62)} C ${P(hx - rx * 0.95, hy - ry * 0.55, hx - rx * 1.05, hy, hx - rx * 0.95 + side * rx * 0.3, hy + fall * 0.9)} Z`);
      ops.push(shade(w, wc, { strength: 0.75 }));
      const folds: Op[] = [];
      for (let i = -3; i <= 3; i++) folds.push(soft([[hx + i * rx * 0.25, hy - ry * 1.05], [hx + i * rx * 0.42, hy + fall * 0.4], [hx + i * rx * 0.38, hy + fall]], rx * 0.08, mix(wc, '#000', 0.55), 0.35, 'multiply'));
      for (let i = -2; i <= 2; i++) folds.push(soft([[hx + i * rx * 0.3 + rx * 0.08, hy - ry], [hx + i * rx * 0.45 + rx * 0.08, hy + fall * 0.6]], rx * 0.04, '#fff8e8', 0.3, 'screen'));
      ops.push({ type: 'group', clip: w, ops: folds });
      // 이마 끈
      if (!back) ops.push(st([[hx - rx * 1.08, hy - ry * 0.55], [hx, hy - ry * 0.78], [hx + rx * 1.08, hy - ry * 0.55]], ry * 0.09, band, { taper: 0 }), st([[hx - rx * 1.06, hy - ry * 0.6], [hx, hy - ry * 0.83], [hx + rx * 1.06, hy - ry * 0.6]], ry * 0.02, mix(band, '#fff', 0.4), { taper: 0, opacity: 0.6 }));
      else ops.push(st([[hx - rx * 1.1, hy - ry * 0.6], [hx + rx * 1.1, hy - ry * 0.6]], ry * 0.09, band, { taper: 0 }));
      return ops;
    }
    const style = s.hair?.style ?? (old ? 'long' : 'short');
    if (style === 'bald') return ops;
    const long = style === 'long';
    const cap = `M${P(hx - rx * 1.02, hy + (long ? ry * 0.9 : -ry * 0.05))} C ${P(hx - rx * 1.15, hy - ry * 0.9, hx - rx * 0.5, hy - ry * 1.18, hx + rx * 0.1, hy - ry * 1.12)} C ${P(hx + rx * 0.9, hy - ry * 1.05, hx + rx * 1.12, hy - ry * 0.5, hx + rx * 1.02, hy + (long ? ry * 0.9 : -ry * 0.05))} `
      + (back ? 'Z' : `C ${P(hx + rx * 0.9, hy - ry * 0.3, hx + rx * 0.6, hy - ry * 0.75, hx, hy - ry * 0.72)} C ${P(hx - rx * 0.6, hy - ry * 0.75, hx - rx * 0.9, hy - ry * 0.3, hx - rx * 1.02, hy + (long ? ry * 0.9 : -ry * 0.05))} Z`);
    ops.push(shade(cap, hairC, { strength: 0.7 }));
    const strands: Op[] = [];
    for (let i = 0; i < 34; i++) {
      const t = i / 33, a = Math.PI * (1.05 + t * 0.9);
      const x0 = hx + Math.cos(a) * rx * 0.25, y0 = hy - ry * 1.0;
      const x1 = hx + Math.cos(a) * rx * 1.05, y1 = hy + Math.sin(a) * ry * 0.2 + (long ? ry * 0.8 : -ry * 0.1);
      strands.push({ type: 'stroke', brush: 'ink', points: [[x0, y0], [(x0 + x1) / 2, hy - ry * 0.85], [x1, y1]], size: ry * 0.02, color: i % 2 ? mix(hairC, '#fff', 0.3) : mix(hairC, '#000', 0.45), taper: 0.5, opacity: 0.65 });
    }
    ops.push({ type: 'group', clip: cap, ops: strands });
    return ops;
  };

  // ---------- 부위 모으기 ----------
  const prop = s.prop ?? 'none';
  const parts: Part[] = [
    { joint: 'leg_back', layer: '다리 뒤', ops: leg(legB, true), anchor: legB, parent: 'torso', keys: [] },
    { joint: 'leg_front', layer: '다리 앞', ops: leg(legF, false), anchor: legF, parent: 'torso', keys: [] },
    // 팔 위·아래는 뼈(그림 없음). 소매는 이어진 스킨 레이어가 뼈 관절로 매 프레임 그린다
    { joint: 'arm_back_upper', layer: '뒤팔 위', ops: [], anchor: shB, parent: 'torso', keys: [] },
    { joint: 'arm_back_fore', layer: '뒤팔 아래', ops: [], anchor: elbowB, parent: 'arm_back_upper', keys: [], follow: 0.45 },
    { joint: 'arm_back_hand', layer: '뒤손', ops: hand(wristB, true, prop === 'tablets' ? 'tablets' : 'none'), anchor: wristB, parent: 'arm_back_fore', keys: [], follow: 0.5 },
    { joint: 'torso', layer: '몸', ops: torsoOps(), anchor: hip, parent: null, keys: [] },
    { joint: 'head', layer: '머리', ops: headOps(), anchor: neck, parent: 'torso', keys: [], follow: 0.25 },
    { joint: 'arm_front_upper', layer: '앞팔 위', ops: [], anchor: shF, parent: 'torso', keys: [] },
    { joint: 'arm_front_fore', layer: '앞팔 아래', ops: [], anchor: elbowF, parent: 'arm_front_upper', keys: [], follow: 0.45 },
    { joint: 'arm_front_hand', layer: '앞손', ops: hand(wristF, false, prop === 'staff' ? 'staff' : 'none'), anchor: wristF, parent: 'arm_front_fore', keys: [], follow: 0.5 },
  ];
  const robeSpec: RobeSpec = { layer: '옷자락', rest: robeRest(), style: { robe, trim, sash, mantle: s.robe?.mantle ?? null, light: L, unit: hh, line: s.lines !== false }, after: 'torso' };
  const sleeveStyle = (back: boolean): SleeveStyle => ({ color: back ? mix(robe, '#000', 0.15) : robe, trim, light: L, unit: hh, line: s.lines !== false, build: bw });
  const sleeves: SleeveSpec[] = [
    { layer: '뒤소매', bones: ['arm_back_upper', 'arm_back_fore', 'arm_back_hand'], style: sleeveStyle(view !== 'front' && view !== 'back'), after: 'arm_back_hand' },
    { layer: '앞소매', bones: ['arm_front_upper', 'arm_front_fore', 'arm_front_hand'], style: sleeveStyle(false), after: 'arm_front_hand' },
  ];
  // 정면은 두 팔 모두 몸 앞, 뒷모습은 앞팔(오른쪽)도 몸 앞
  let order: Joint[] = parts.map((p) => p.joint);
  if (view === 'front' || view === 'back') order = ['leg_back', 'leg_front', 'torso', 'head', 'arm_back_upper', 'arm_back_fore', 'arm_back_hand', 'arm_front_upper', 'arm_front_fore', 'arm_front_hand'];
  if (view === 'back') { const i = order.indexOf('head'); order.splice(i, 1); order.splice(order.indexOf('torso') + 1, 0, 'head'); }

  // 자세 = 0프레임 회전 키
  const pose = typeof s.pose === 'string' || s.pose === undefined ? POSE[(s.pose as PosePreset) ?? 'stand'] : { ...POSE.stand, ...s.pose };
  // 짚고 선 지팡이는 땅에 수직: 손 회전으로 몸·팔 회전을 되돌린다(들어 올린 자세는 그대로)
  const pz = { ...pose } as Partial<Record<Joint, number>>;
  if (prop === 'staff' && s.pose !== 'raise_staff' && (typeof s.pose !== 'object' || s.pose.arm_front_hand === undefined)) {
    pz.arm_front_hand = -((pz.torso ?? 0) + (pz.arm_front_upper ?? 0) + (pz.arm_front_fore ?? 0));
  }
  for (const p of parts) { const r = pz[p.joint]; if (r !== undefined && r !== 0) p.keys.push({ f: 0, rotation: r }); }
  if (s.facing === 'left') {
    const t = parts.find((p) => p.joint === 'torso')!;
    t.keys = mergeKey(t.keys, { f: 0, sx: -1 });
  }
  return { parts, order, sleeves, robe: robeSpec, bounds: [X - H * 0.6, Y - H * 1.25, H * 1.2, H * 1.3], hipY };
}

function mergeKey(keys: Key[], k: Key): Key[] {
  const hit = keys.find((x) => x.f === k.f);
  return hit ? keys.map((x) => (x === hit ? { ...x, ...k } : x)) : [...keys, k].sort((a, b) => a.f - b.f);
}

/** 반복 동작 키(걷기·숨쉬기): fps·프레임 수에 맞춰 1초 주기 */
export function cycleKeys(kind: 'walk' | 'idle', fps: number, frames: number, height: number, posed: Partial<Record<Joint, number>>, hipY?: number): Partial<Record<Joint, Key[]>> {
  const out: Partial<Record<Joint, Key[]>> = {};
  const hh = height / 7.4;
  const period = kind === 'walk' ? Math.max(4, Math.round(fps * 1.0)) : Math.max(8, Math.round(fps * 3));
  const add = (j: Joint, f: number, k: Omit<Key, 'f'>) => { (out[j] ??= []).push({ f, ease: 'inout', ...k }); };
  for (let f = 0; f <= frames; f += period / 4) {
    const ff = Math.round(f), ph = Math.round(f / (period / 4)) % 4;
    if (kind === 'walk') {
      const sw = [0, 1, 0, -1][ph];
      add('leg_front', ff, { rotation: 20 * sw });
      add('leg_back', ff, { rotation: -20 * sw || 0 });
      if (posed.arm_front_upper === undefined || Math.abs(posed.arm_front_upper) < 20) add('arm_front_upper', ff, { rotation: -14 * sw || 0 });
      if (posed.arm_back_upper === undefined || Math.abs(posed.arm_back_upper) < 20) add('arm_back_upper', ff, { rotation: 14 * sw });
      // 발이 닿을 때(다리 벌어짐) 몸이 내려가고, 다리가 지나갈 때 올라감
      add('torso', ff, { rotation: (posed.torso ?? 0) + sw * 1.2, ...(hipY !== undefined ? { y: hipY + (sw === 0 ? -hh * 0.06 : hh * 0.05) } : {}) });
      add('head', ff, { rotation: (posed.head ?? 0) - sw * 1.5 });
    } else {
      const b = [0, 1, 0, -1][ph];
      add('head', ff, { rotation: (posed.head ?? 0) + b * 1.6 });
      add('torso', ff, { rotation: (posed.torso ?? 0) + b * 0.4, sy: 1 + Math.abs(b) * 0.006 });
    }
  }
  void hh;
  return out;
}

export const motionFor = (p: Part, idOf: (j: Joint) => string): Motion => ({ anchor: p.anchor, ...(p.parent ? { parent: idOf(p.parent) } : {}), ...(p.keys.length ? { keys: p.keys } : {}) });
