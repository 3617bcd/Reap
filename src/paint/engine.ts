/**
 * 그리기 엔진: 그리기 명령(op)을 Canvas 2D로 레이어에 그린다. 에이전트가 화가처럼 겹쳐 그리는 도구.
 * 붓 7종(둥근·잉크·부드러운·에어·숯·유화·연필), 도형·패스, 그러데이션, 흩뿌리기(풀·잎·별·비·구름·돌),
 * 빛 번짐·빛줄기·안개·질감·비네트·흐림, 잘라 그리기(group clip), 글자, 그림 놓기, 지우개(blend erase).
 * 씨앗 난수라 같은 명령은 늘 같은 그림이 된다(되돌리기·다시 열기에 같은 결과).
 */
import { webFontPending } from '@/engine/fonts';
import { between, clamp, pathBounds, pickInArea, resample, rng, smoothPts, taperAt, toPts, type Area } from './geom';

export type Stops = [number, string][];
export type Paint = string | { linear: { x0: number; y0: number; x1: number; y1: number; stops: Stops } } | { radial: { cx: number; cy: number; r: number; r0?: number; fx?: number; fy?: number; stops: Stops } };
export type Blend = 'normal' | 'multiply' | 'screen' | 'overlay' | 'lighter' | 'soft-light' | 'hard-light' | 'color-dodge' | 'color-burn' | 'darken' | 'lighten' | 'color' | 'hue' | 'erase';
export type BrushKind = 'round' | 'ink' | 'soft' | 'airbrush' | 'chalk' | 'oil' | 'pencil';
export type ScatterShape = 'dot' | 'speck' | 'blade' | 'leaf' | 'streak' | 'star' | 'cloud' | 'rock' | 'dab';
export const BRUSHES: BrushKind[] = ['round', 'ink', 'soft', 'airbrush', 'chalk', 'oil', 'pencil'];
export const SCATTER: ScatterShape[] = ['dot', 'speck', 'blade', 'leaf', 'streak', 'star', 'cloud', 'rock', 'dab'];
export const BLENDS: Blend[] = ['normal', 'multiply', 'screen', 'overlay', 'lighter', 'soft-light', 'hard-light', 'color-dodge', 'color-burn', 'darken', 'lighten', 'color', 'hue', 'erase'];

interface Base { opacity?: number; blend?: Blend; soft?: number; seed?: number; /** 프레임마다 난수를 바꿔 다시 그림(불꽃·불티·풀 흔들림) */ flicker?: boolean }
interface StrokeStyle { color: string; width: number; join?: 'round' | 'miter' | 'bevel'; dash?: number[] }
export type Op = Base & (
  | { type: 'fill'; paint: Paint }
  | { type: 'rect'; x: number; y: number; w: number; h: number; r?: number; fill?: Paint; stroke?: StrokeStyle }
  | { type: 'ellipse'; cx: number; cy: number; rx: number; ry: number; rotate?: number; fill?: Paint; stroke?: StrokeStyle }
  | { type: 'polygon'; points: number[][]; smooth?: boolean; closed?: boolean; fill?: Paint; stroke?: StrokeStyle }
  | { type: 'path'; d: string; fill?: Paint; stroke?: StrokeStyle }
  | { type: 'stroke'; points: number[][]; brush?: BrushKind; size: number; color: string; taper?: number; smooth?: boolean; jitter?: number }
  | { type: 'scatter'; area: Area; count: number; shape?: ScatterShape; size?: [number, number] | number; colors?: string[]; angle?: [number, number] | number; alpha?: [number, number] | number; stretch?: number }
  | { type: 'glow'; cx: number; cy: number; r: number; color: string; intensity?: number }
  | { type: 'rays'; cx: number; cy: number; angle: number; spread?: number; count?: number; length: number; color: string; width?: [number, number] | number }
  | { type: 'haze'; y0: number; y1: number; color: string; from?: number; to?: number }
  | { type: 'grain'; amount?: number; size?: number; mono?: boolean }
  | { type: 'vignette'; strength?: number; color?: string }
  | { type: 'blur'; radius: number }
  | { type: 'text'; text: string; x: number; y: number; size: number; font?: string; weight?: number | string; color?: string; align?: 'left' | 'center' | 'right'; stroke?: StrokeStyle; maxWidth?: number }
  | { type: 'image'; asset: string; x: number; y: number; w?: number; h?: number; rotate?: number; /** paint:문서가 애니메이션이면 그 문서 시각 = 장면 시각 + offset(초), loop(기본 true)면 되풀이 */ offset?: number; loop?: boolean }
  | { type: 'group'; clip?: string | { rect: [number, number, number, number] } | { ellipse: [number, number, number, number] }; ops: Op[] }
  | { type: 'shade'; d?: string; ellipse?: [number, number, number, number]; color: string; light?: number; shadow?: string; highlight?: string; rim?: string | null; strength?: number; line?: StrokeStyle }
);
export type OpType = Op['type'];
export const OP_TYPES: OpType[] = ['fill', 'rect', 'ellipse', 'polygon', 'path', 'stroke', 'scatter', 'glow', 'rays', 'haze', 'grain', 'vignette', 'blur', 'text', 'image', 'group', 'shade'];

type Ctx = CanvasRenderingContext2D;
export interface RenderEnv {
  /** image 명령: 자산 이름·id → 그림 */
  loadImage?: (key: string, at?: { frame: number; offset?: number; loop?: boolean }) => Promise<CanvasImageSource | null>;
  /** 그리면서 생긴 알림(못 찾은 그림 등) */
  warn?: (msg: string) => void;
  /** 지금 프레임(flicker 명령의 난수에 섞음) */
  frame?: number;
  /** 화면 밖 여백(화소): 레이어 캔버스는 화면보다 사방 m씩 크고, 좌표 0,0 = 화면 왼쪽 위 */
  margin?: number;
  /** 화면(프레임) 크기: vignette 등 화면 기준 명령 */
  fw?: number;
  fh?: number;
}

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

const comp = (b?: Blend): GlobalCompositeOperation => (!b || b === 'normal' ? 'source-over' : b === 'erase' ? 'destination-out' : b) as GlobalCompositeOperation;

export function toStyle(ctx: Ctx, p: Paint): string | CanvasGradient {
  if (typeof p === 'string') return p;
  let g: CanvasGradient;
  let stops: Stops;
  if ('linear' in p) { const l = p.linear; g = ctx.createLinearGradient(l.x0, l.y0, l.x1, l.y1); stops = l.stops; }
  else { const r = p.radial; g = ctx.createRadialGradient(r.fx ?? r.cx, r.fy ?? r.cy, r.r0 ?? 0, r.cx, r.cy, Math.max(0.01, r.r)); stops = r.stops; }
  for (const [o, c] of stops ?? []) { try { g.addColorStop(clamp(o, 0, 1), c); } catch { /* 잘못된 색은 건너뜀 */ } }
  return g;
}

/** 색에 투명도를 곱한 rgba 글(그러데이션 끝을 같은 색의 투명으로 만들 때) */
const probe = typeof document !== 'undefined' ? makeCanvas(1, 1).getContext('2d', { willReadFrequently: true })! : null;
export function rgba(color: string, a: number): string {
  if (!probe) return color;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = '#000';
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, al] = probe.getImageData(0, 0, 1, 1).data;
  return `rgba(${r},${g},${b},${((al / 255) * a).toFixed(4)})`;
}

function shapeFillStroke(ctx: Ctx, path: Path2D, fill?: Paint, stroke?: StrokeStyle) {
  if (fill !== undefined) { ctx.fillStyle = toStyle(ctx, fill); ctx.fill(path); }
  if (stroke) {
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.lineJoin = stroke.join ?? 'round';
    ctx.lineCap = 'round';
    ctx.setLineDash(stroke.dash ?? []);
    ctx.stroke(path);
    ctx.setLineDash([]);
  }
}

function polyPath(points: number[][], smooth = false, closed = true): Path2D {
  const pts = toPts(points);
  const p = new Path2D();
  if (!pts.length) return p;
  const s = smooth ? smoothPts(closed ? [...pts, pts[0], pts[1] ?? pts[0]] : pts, 10) : pts;
  const use = smooth && closed ? s.slice(0, s.length - 10) : s;
  p.moveTo(use[0].x, use[0].y);
  for (let i = 1; i < use.length; i++) p.lineTo(use[i].x, use[i].y);
  if (closed) p.closePath();
  return p;
}

// ---------- 붓 ----------
const dabCache = new Map<string, HTMLCanvasElement>();
/** 숯 붓 자국: 원 안에 거친 알갱이(흰색, 나중에 색을 입힘) */
function chalkDab(seed: number): HTMLCanvasElement {
  const key = `chalk${seed % 4}`;
  const hit = dabCache.get(key);
  if (hit) return hit;
  const S = 64, c = makeCanvas(S, S), x = c.getContext('2d')!, r = rng(seed % 4 + 11);
  const img = x.createImageData(S, S);
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const d = Math.hypot(i - S / 2 + 0.5, j - S / 2 + 0.5) / (S / 2);
    if (d > 1) continue;
    const v = r() * (1 - d * d) > 0.28 ? 255 : 0;
    const k = (j * S + i) * 4;
    img.data[k] = img.data[k + 1] = img.data[k + 2] = 255;
    img.data[k + 3] = v;
  }
  x.putImageData(img, 0, 0);
  dabCache.set(key, c);
  return c;
}

function tinted(src: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const key = `${src.width}:${dabKey(src)}:${color}`;
  const hit = dabCache.get(key);
  if (hit) return hit;
  const c = makeCanvas(src.width, src.height), x = c.getContext('2d')!;
  x.drawImage(src, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = color;
  x.fillRect(0, 0, c.width, c.height);
  if (dabCache.size > 200) dabCache.clear();
  dabCache.set(key, c);
  return c;
}
const dabIds = new WeakMap<HTMLCanvasElement, number>();
let dabSeq = 0;
function dabKey(c: HTMLCanvasElement) { let k = dabIds.get(c); if (k === undefined) { k = ++dabSeq; dabIds.set(c, k); } return k; }

function drawStroke(ctx: Ctx, op: Extract<Op, { type: 'stroke' }>, r: () => number) {
  const brush = op.brush ?? 'round';
  const size = Math.max(0.3, op.size);
  let pts = toPts(op.points);
  if (!pts.length) return;
  if (op.smooth !== false) pts = smoothPts(pts, 8);
  const taper = op.taper ?? (brush === 'ink' ? 0.25 : brush === 'pencil' ? 0.1 : 0);
  const jitter = op.jitter ?? 0;
  const color = op.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (brush === 'oil') {
    // 여러 가닥이 조금씩 어긋난 붓질: 가닥마다 밝기·두께·위치가 다르다
    const n = clamp(Math.round(size / 2.5), 4, 18);
    const s = resample(pts, Math.max(1, size * 0.3));
    for (let b = 0; b < n; b++) {
      const off = (b / (n - 1) - 0.5) * size * 0.9 + (r() - 0.5) * size * 0.15;
      const w = (size / n) * (1.8 + r() * 1.2);
      const shade = (r() - 0.5) * 0.35;
      ctx.strokeStyle = shade > 0 ? mix(color, '#ffffff', shade) : mix(color, '#000000', -shade);
      ctx.globalAlpha = 0.55 + r() * 0.45;
      ctx.lineWidth = w;
      ctx.beginPath();
      let started = false;
      const cut0 = r() * 0.08, cut1 = 1 - r() * 0.12;
      for (const q of s) {
        if (q.t < cut0 || q.t > cut1) continue;
        const k = q.p * taperAt(q.t, taper);
        const x = q.x - Math.sin(q.dir) * off * k, y = q.y + Math.cos(q.dir) * off * k;
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    return;
  }
  if (brush === 'pencil') {
    for (let pass = 0; pass < 2; pass++) {
      const s = resample(pts, Math.max(1, size));
      ctx.strokeStyle = color;
      ctx.globalAlpha = pass ? 0.35 : 0.85;
      ctx.lineWidth = Math.max(0.5, size * (pass ? 0.6 : 1));
      ctx.beginPath();
      s.forEach((q, i) => { const jx = (r() - 0.5) * size * 0.6, jy = (r() - 0.5) * size * 0.6; if (i) ctx.lineTo(q.x + jx, q.y + jy); else ctx.moveTo(q.x + jx, q.y + jy); });
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    return;
  }
  // 자국 간격은 지금 붓 굵기를 따른다(가늘어지는 끝에서 점선이 되지 않게): 촘촘히 나눈 뒤 간격만큼 갔을 때 찍는다
  const ratio = brush === 'airbrush' ? 0.08 : brush === 'soft' ? 0.12 : brush === 'chalk' ? 0.18 : 0.1;
  const s = resample(pts, Math.max(0.3, size * 0.02));
  const chalk = brush === 'chalk' ? chalkDab(op.seed ?? 1) : null;
  const tint = chalk ? tinted(chalk, color) : null;
  let travel = Infinity, lx = 0, ly = 0;
  for (const q of s) {
    const k = q.p * taperAt(q.t, taper);
    const rad = Math.max(0.25, (size / 2) * k);
    travel += Math.hypot(q.x - lx, q.y - ly);
    lx = q.x; ly = q.y;
    if (travel < Math.max(0.3, rad * 2 * ratio)) continue;
    travel = 0;
    const x = q.x + (jitter ? (r() - 0.5) * jitter * size : 0), y = q.y + (jitter ? (r() - 0.5) * jitter * size : 0);
    if (brush === 'round' || brush === 'ink') {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    } else if (brush === 'soft' || brush === 'airbrush') {
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      const a = brush === 'airbrush' ? 0.06 : 0.22;
      g.addColorStop(0, rgba(color, a));
      g.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    } else if (tint) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(r() * Math.PI * 2);
      ctx.globalAlpha = 0.5 + r() * 0.5;
      ctx.drawImage(tint, -rad, -rad, rad * 2, rad * 2);
      ctx.restore();
    }
  }
}

/** 두 색 섞기(t: 0 → a, 1 → b) */
export function mix(a: string, b: string, t: number): string {
  const pa = parse(a), pb = parse(b);
  const f = (i: number) => Math.round(pa[i] + (pb[i] - pa[i]) * clamp(t, 0, 1));
  return `rgba(${f(0)},${f(1)},${f(2)},${(pa[3] + (pb[3] - pa[3]) * clamp(t, 0, 1)).toFixed(3)})`;
}
const parseCache = new Map<string, number[]>();
function parse(c: string): number[] {
  const hit = parseCache.get(c);
  if (hit) return hit;
  let out = [0, 0, 0, 1];
  if (probe) {
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = '#000';
    probe.fillStyle = c;
    probe.fillRect(0, 0, 1, 1);
    const d = probe.getImageData(0, 0, 1, 1).data;
    out = [d[0], d[1], d[2], d[3] / 255];
  }
  if (parseCache.size > 500) parseCache.clear();
  parseCache.set(c, out);
  return out;
}

// ---------- 흩뿌리기 ----------
function drawScatter(ctx: Ctx, op: Extract<Op, { type: 'scatter' }>, r: () => number) {
  const shape = op.shape ?? 'dot';
  const colors = op.colors?.length ? op.colors : ['#ffffff'];
  const count = clamp(Math.round(op.count), 0, 20000);
  let inside: ((x: number, y: number) => boolean) | undefined;
  let bounds: [number, number, number, number] | undefined;
  if ('path' in op.area) {
    const p = new Path2D(op.area.path);
    inside = (x, y) => ctx.isPointInPath(p, x, y);
    bounds = pathBounds(op.area.path);
  }
  for (let i = 0; i < count; i++) {
    const at = pickInArea(op.area, r, inside, bounds);
    if (!at) continue;
    const s = between(r, op.size, 6);
    const ang = (between(r, op.angle, 0) * Math.PI) / 180;
    const col = colors[Math.floor(r() * colors.length) % colors.length];
    ctx.globalAlpha = between(r, op.alpha, 1);
    ctx.fillStyle = col;
    ctx.strokeStyle = col;
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(ang);
    const st = op.stretch ?? 1;
    switch (shape) {
      case 'dot': ctx.beginPath(); ctx.arc(0, 0, s / 2, 0, Math.PI * 2); ctx.fill(); break;
      case 'speck': ctx.fillRect(-s / 2, -s / 4, s, s / 2); break;
      case 'dab': { ctx.beginPath(); ctx.ellipse(0, 0, (s / 2) * st, s / 3, 0, 0, Math.PI * 2); ctx.fill(); break; }
      case 'blade': {
        // 풀잎: 바닥에서 위로, 끝이 휘고 가늘어짐(angle = 기울기)
        const h = s * st, w = Math.max(1, s * 0.09), bend = (r() - 0.5) * h * 0.5;
        ctx.beginPath(); ctx.moveTo(-w, 0); ctx.quadraticCurveTo(bend * 0.5 - w * 0.3, -h * 0.55, bend, -h); ctx.quadraticCurveTo(bend * 0.5 + w * 0.3, -h * 0.55, w, 0); ctx.closePath(); ctx.fill(); break;
      }
      case 'leaf': { const l = s * st, w = s * 0.42; ctx.beginPath(); ctx.moveTo(-l / 2, 0); ctx.quadraticCurveTo(0, -w, l / 2, 0); ctx.quadraticCurveTo(0, w, -l / 2, 0); ctx.fill(); break; }
      case 'streak': { ctx.lineCap = 'round'; ctx.lineWidth = Math.max(0.6, s * 0.12); ctx.beginPath(); ctx.moveTo(0, -s * st / 2); ctx.lineTo(0, s * st / 2); ctx.stroke(); break; }
      case 'star': {
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, s);
        g.addColorStop(0, rgba(col, 0.9)); g.addColorStop(0.15, rgba(col, 0.35)); g.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = g; ctx.fillRect(-s, -s, s * 2, s * 2);
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, -s * 0.6); ctx.lineTo(s * 0.07, 0); ctx.lineTo(0, s * 0.6); ctx.lineTo(-s * 0.07, 0); ctx.closePath(); ctx.moveTo(-s * 0.6, 0); ctx.lineTo(0, s * 0.07); ctx.lineTo(s * 0.6, 0); ctx.lineTo(0, -s * 0.07); ctx.closePath(); ctx.fill();
        break;
      }
      case 'cloud': {
        const n = 6 + Math.floor(r() * 5);
        for (let k = 0; k < n; k++) {
          const ox = (r() - 0.5) * s * st, oy = (r() - 0.5) * s * 0.35, rr = s * (0.18 + r() * 0.22);
          const g = ctx.createRadialGradient(ox, oy, 0, ox, oy, rr);
          g.addColorStop(0, rgba(col, 0.55)); g.addColorStop(1, rgba(col, 0));
          ctx.fillStyle = g; ctx.fillRect(ox - rr, oy - rr, rr * 2, rr * 2);
        }
        break;
      }
      case 'rock': {
        const n = 7, pts: [number, number][] = [];
        for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2, d = s / 2 * (0.7 + r() * 0.35); pts.push([Math.cos(a) * d * st, Math.sin(a) * d * 0.7]); }
        ctx.beginPath(); pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill();
        ctx.globalAlpha *= 0.35; ctx.fillStyle = '#000'; ctx.beginPath(); ctx.ellipse(0, s * 0.18, s * 0.45 * st, s * 0.16, 0, 0, Math.PI); ctx.fill();
        break;
      }
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

// ---------- 명령 하나 ----------
/** 임시 캔버스에 그린 뒤 합성해야 하는 명령(겹친 붓 자국이 투명도를 넘지 않게, 흐림·지우개) */
const needsTemp = (op: Op) => !!op.soft || op.type === 'stroke' || op.type === 'scatter' || op.type === 'group' || op.type === 'grain' || op.type === 'rays';

/** 레이어 캔버스에 명령 하나를 그린다 */
export async function drawOp(layer: HTMLCanvasElement, op: Op, index: number, env: RenderEnv = {}): Promise<void> {
  const ctx = layer.getContext('2d')!;
  if (op.type === 'blur') {
    const t = makeCanvas(layer.width, layer.height);
    const tx = t.getContext('2d')!;
    tx.filter = `blur(${clamp(op.radius, 0, 200)}px)`;
    tx.drawImage(layer, 0, 0);
    ctx.clearRect(0, 0, layer.width, layer.height);
    ctx.drawImage(t, 0, 0);
    return;
  }
  const opacity = clamp(op.opacity ?? 1, 0, 1);
  const blend = op.blend ?? (op.type === 'glow' || op.type === 'rays' ? 'screen' : op.type === 'grain' ? 'overlay' : op.type === 'vignette' ? 'multiply' : 'normal');
  if (needsTemp(op)) {
    const t = makeCanvas(layer.width, layer.height);
    await paintInto(t.getContext('2d')!, op, index, env, t);
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.globalCompositeOperation = comp(blend);
    if (op.soft) ctx.filter = `blur(${clamp(op.soft, 0, 200)}px)`;
    ctx.drawImage(t, 0, 0);
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.globalCompositeOperation = comp(blend);
  await paintInto(ctx, op, index, env, layer);
  ctx.restore();
}

async function paintInto(ctx: Ctx, op: Op, index: number, env: RenderEnv, canvas: HTMLCanvasElement): Promise<void> {
  const m = env.margin ?? 0;
  ctx.save();
  ctx.translate(m, m);
  try { await paintOp(ctx, op, index, env, canvas, m); } finally { ctx.restore(); }
}

async function paintOp(ctx: Ctx, op: Op, index: number, env: RenderEnv, canvas: HTMLCanvasElement, m: number): Promise<void> {
  const r = rng((op.seed ?? 0) * 7919 + index * 104729 + 17 + (op.flicker ? ((env.frame ?? 0) + 1) * 15485863 : 0));
  // 캔버스 전체(여백 포함) = (-m,-m)부터 W×H. 화면 = (0,0)부터 FW×FH
  const W = canvas.width, H = canvas.height;
  const FW = env.fw ?? W - 2 * m, FH = env.fh ?? H - 2 * m;
  switch (op.type) {
    case 'fill': ctx.fillStyle = toStyle(ctx, op.paint); ctx.fillRect(-m, -m, W, H); break;
    case 'rect': {
      const p = new Path2D();
      if (op.r) p.roundRect(op.x, op.y, op.w, op.h, op.r); else p.rect(op.x, op.y, op.w, op.h);
      shapeFillStroke(ctx, p, op.fill ?? (op.stroke ? undefined : '#000'), op.stroke);
      break;
    }
    case 'ellipse': {
      const p = new Path2D();
      p.ellipse(op.cx, op.cy, Math.abs(op.rx), Math.abs(op.ry), ((op.rotate ?? 0) * Math.PI) / 180, 0, Math.PI * 2);
      shapeFillStroke(ctx, p, op.fill ?? (op.stroke ? undefined : '#000'), op.stroke);
      break;
    }
    case 'polygon': shapeFillStroke(ctx, polyPath(op.points, op.smooth, op.closed !== false), op.closed === false ? op.fill : op.fill ?? (op.stroke ? undefined : '#000'), op.stroke); break;
    case 'path': shapeFillStroke(ctx, new Path2D(op.d), op.fill ?? (op.stroke ? undefined : '#000'), op.stroke); break;
    case 'stroke': drawStroke(ctx, op, r); break;
    case 'scatter': drawScatter(ctx, op, r); break;
    case 'glow': {
      const k = clamp(op.intensity ?? 1, 0, 1);
      const g = ctx.createRadialGradient(op.cx, op.cy, 0, op.cx, op.cy, Math.max(1, op.r));
      g.addColorStop(0, rgba(op.color, k));
      g.addColorStop(0.35, rgba(op.color, k * 0.45));
      g.addColorStop(1, rgba(op.color, 0));
      ctx.fillStyle = g;
      ctx.fillRect(op.cx - op.r, op.cy - op.r, op.r * 2, op.r * 2);
      break;
    }
    case 'rays': {
      const n = clamp(Math.round(op.count ?? 7), 1, 200), spread = op.spread ?? 40;
      for (let i = 0; i < n; i++) {
        const a = ((op.angle + (n === 1 ? 0 : (i / (n - 1) - 0.5) * spread) + (r() - 0.5) * (spread / n)) * Math.PI) / 180;
        const half = ((between(r, op.width, Math.max(1.5, (spread / n) * 0.55)) / 2) * Math.PI) / 180;
        const L = op.length * (0.7 + r() * 0.3);
        const g = ctx.createLinearGradient(op.cx, op.cy, op.cx + Math.cos(a) * L, op.cy + Math.sin(a) * L);
        g.addColorStop(0, rgba(op.color, 0.5 + r() * 0.4)); g.addColorStop(1, rgba(op.color, 0));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.moveTo(op.cx, op.cy);
        ctx.lineTo(op.cx + Math.cos(a - half) * L, op.cy + Math.sin(a - half) * L);
        ctx.lineTo(op.cx + Math.cos(a + half) * L, op.cy + Math.sin(a + half) * L);
        ctx.closePath(); ctx.fill();
      }
      break;
    }
    case 'haze': {
      const g = ctx.createLinearGradient(0, op.y0, 0, op.y1);
      g.addColorStop(0, rgba(op.color, clamp(op.from ?? 0, 0, 1)));
      g.addColorStop(1, rgba(op.color, clamp(op.to ?? 1, 0, 1)));
      ctx.fillStyle = g;
      ctx.fillRect(-m, Math.min(op.y0, op.y1), W, Math.abs(op.y1 - op.y0));
      if (op.y1 > op.y0 && (op.to ?? 1) > 0) { ctx.fillStyle = rgba(op.color, clamp(op.to ?? 1, 0, 1)); ctx.fillRect(-m, op.y1, W, H - m - op.y1); }
      break;
    }
    case 'grain': {
      const sz = clamp(op.size ?? 1, 1, 16), w = Math.ceil(W / sz), h = Math.ceil(H / sz);
      const t = makeCanvas(w, h), tx = t.getContext('2d')!, img = tx.createImageData(w, h);
      const amt = clamp(op.amount ?? 0.15, 0, 1);
      for (let i = 0; i < w * h; i++) {
        const v = r() * 255;
        img.data[i * 4] = v; img.data[i * 4 + 1] = op.mono === false ? r() * 255 : v; img.data[i * 4 + 2] = op.mono === false ? r() * 255 : v;
        img.data[i * 4 + 3] = 255 * amt;
      }
      tx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = sz > 1;
      ctx.drawImage(t, -m, -m, W, H);
      break;
    }
    case 'vignette': {
      const k = clamp(op.strength ?? 0.5, 0, 1), R = Math.hypot(FW, FH) / 2;
      const g = ctx.createRadialGradient(FW / 2, FH / 2, R * (1 - k) * 0.55, FW / 2, FH / 2, R);
      g.addColorStop(0, rgba(op.color ?? '#000', 0));
      g.addColorStop(1, rgba(op.color ?? '#000', 0.25 + k * 0.7));
      ctx.fillStyle = g;
      ctx.fillRect(-m, -m, W, H);
      break;
    }
    case 'text': {
      const family = op.font ?? 'Noto Sans KR';
      const bold = Number(op.weight ?? 400) >= 600 || op.weight === 'bold';
      const font = `${bold ? 700 : 400} ${Math.max(1, op.size)}px "${family}", sans-serif`;
      await webFontPending(family, bold, font, op.text);
      ctx.font = font;
      ctx.textAlign = op.align ?? 'left';
      ctx.textBaseline = 'alphabetic';
      if (op.stroke) { ctx.strokeStyle = op.stroke.color; ctx.lineWidth = op.stroke.width; ctx.lineJoin = 'round'; ctx.strokeText(op.text, op.x, op.y, op.maxWidth); }
      ctx.fillStyle = op.color ?? '#000';
      ctx.fillText(op.text, op.x, op.y, op.maxWidth);
      break;
    }
    case 'image': {
      const img = await env.loadImage?.(op.asset, { frame: env.frame ?? 0, offset: op.offset, loop: op.loop });
      if (!img) { env.warn?.(`그림을 찾지 못함: ${op.asset}`); break; }
      const iw = (img as { width: number }).width, ih = (img as { height: number }).height;
      const w = op.w ?? (op.h ? (op.h * iw) / ih : iw), h = op.h ?? (op.w ? (op.w * ih) / iw : ih);
      ctx.save();
      ctx.translate(op.x + w / 2, op.y + h / 2);
      ctx.rotate(((op.rotate ?? 0) * Math.PI) / 180);
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
      ctx.restore();
      break;
    }
    case 'shade': {
      // 입체 명암: 바탕색 → 빛 반대쪽 그림자(초승달) → 빛 쪽 밝은 면 → 빛 쪽 가장자리 테두리 빛 → 선
      const p = new Path2D();
      let bx: number, by: number, bw: number, bh: number;
      if (op.ellipse) { const [cx, cy, rx, ry] = op.ellipse; p.ellipse(cx, cy, Math.abs(rx), Math.abs(ry), 0, 0, Math.PI * 2); bx = cx - rx; by = cy - ry; bw = rx * 2; bh = ry * 2; }
      else { p.addPath(new Path2D(op.d ?? '')); [bx, by, bw, bh] = pathBounds(op.d ?? ''); }
      const R = Math.max(2, Math.max(Math.abs(bw), Math.abs(bh)) / 2), Rm = Math.max(2, Math.min(Math.abs(bw), Math.abs(bh)) / 2);
      const la = ((op.light ?? -130) * Math.PI) / 180, lx = Math.cos(la), ly = Math.sin(la);
      const k = clamp(op.strength ?? 0.7, 0, 1);
      const shadow = op.shadow ?? mix(mix(op.color, '#1a1030', 0.45), op.color, 0.15);
      const hi = op.highlight ?? mix(op.color, '#fff6e0', 0.45);
      ctx.fillStyle = op.color;
      ctx.fill(p);
      const crescent = (color: string, dx: number, dy: number, blur: number) => {
        const t = makeCanvas(W, H), tx = t.getContext('2d')!;
        tx.translate(m, m);
        tx.fillStyle = color; tx.fill(p);
        tx.globalCompositeOperation = 'destination-out';
        tx.filter = `blur(${blur}px)`;
        tx.translate(dx, dy);
        tx.fill(p);
        return t;
      };
      ctx.save();
      ctx.clip(p);
      ctx.globalAlpha = k;
      ctx.drawImage(crescent(shadow, lx * Rm * 0.55, ly * Rm * 0.55, Rm * 0.35), -m, -m);
      const cx = bx + bw / 2 + lx * R * 0.35, cy = by + bh / 2 + ly * R * 0.35;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.75);
      g.addColorStop(0, rgba(hi, 0.6 * k)); g.addColorStop(1, rgba(hi, 0));
      ctx.globalAlpha = 1;
      ctx.fillStyle = g; ctx.fillRect(bx - 2, by - 2, bw + 4, bh + 4);
      if (op.rim !== null) {
        ctx.globalAlpha = 0.85 * k;
        ctx.drawImage(crescent(op.rim ?? mix(hi, '#ffffff', 0.4), -lx * Math.max(1.5, Rm * 0.1), -ly * Math.max(1.5, Rm * 0.1), Math.max(0.6, Rm * 0.04)), -m, -m);
      }
      ctx.restore();
      if (op.line) {
        // 굵고 가는 선: 바깥선은 가늘게, 그림자 쪽 가장자리에만 같은 색을 안쪽으로 한 번 더(빛 쪽은 가는 선만)
        ctx.strokeStyle = op.line.color; ctx.lineWidth = op.line.width; ctx.lineJoin = 'round'; ctx.stroke(p);
        ctx.save(); ctx.clip(p); ctx.globalAlpha = 0.75;
        ctx.drawImage(crescent(op.line.color, lx * op.line.width * 2.2, ly * op.line.width * 2.2, op.line.width * 0.6), -m, -m);
        ctx.restore();
      }
      break;
    }
    case 'group': {
      ctx.save();
      if (op.clip) {
        const p = new Path2D();
        if (typeof op.clip === 'string') p.addPath(new Path2D(op.clip));
        else if ('rect' in op.clip) p.rect(...op.clip.rect);
        else { const [cx, cy, rx, ry] = op.clip.ellipse; p.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); }
        ctx.clip(p);
      }
      // 무리 안 명령은 같은 캔버스(잘린 영역)에 차례로. 무리 안 투명도·혼합은 그 명령의 것
      for (let i = 0; i < (op.ops ?? []).length; i++) {
        const o = op.ops[i];
        if (o.type === 'blur') continue;
        const t = makeCanvas(W, H);
        await paintInto(t.getContext('2d')!, o, index * 1000 + i, env, t);
        ctx.save();
        ctx.translate(-m, -m);
        ctx.globalAlpha = clamp(o.opacity ?? 1, 0, 1);
        ctx.globalCompositeOperation = comp(o.blend ?? (o.type === 'glow' || o.type === 'rays' ? 'screen' : o.type === 'grain' ? 'overlay' : o.type === 'vignette' ? 'multiply' : 'normal'));
        if (o.soft) ctx.filter = `blur(${clamp(o.soft, 0, 200)}px)`;
        ctx.drawImage(t, 0, 0);
        ctx.restore();
      }
      ctx.restore();
      break;
    }
  }
}

/** 명령 모양 검사: 잘못된 명령은 이유와 함께 돌려준다(그리지 않음) */
export function checkOp(op: unknown, path = 'op'): string | null {
  if (!op || typeof op !== 'object') return `${path}: 명령이 객체가 아닙니다`;
  const o = op as Record<string, unknown>;
  const t = o.type as OpType;
  if (!OP_TYPES.includes(t)) return `${path}: 모르는 type "${String(o.type)}" (쓸 수 있는 것: ${OP_TYPES.join(', ')})`;
  const num = (...ks: string[]) => ks.find((k) => !Number.isFinite(Number(o[k])));
  const need: Partial<Record<OpType, string[]>> = { rect: ['x', 'y', 'w', 'h'], ellipse: ['cx', 'cy', 'rx', 'ry'], glow: ['cx', 'cy', 'r'], rays: ['cx', 'cy', 'angle', 'length'], haze: ['y0', 'y1'], blur: ['radius'], text: ['x', 'y', 'size'], image: ['x', 'y'], stroke: ['size'], scatter: ['count'] };
  const miss = num(...(need[t] ?? []));
  if (miss) return `${path}(${t}): ${miss} 숫자가 필요합니다`;
  if (t === 'fill' && o.paint === undefined) return `${path}(fill): paint가 필요합니다`;
  if (t === 'shade' && (typeof o.color !== 'string' || (typeof o.d !== 'string' && !Array.isArray(o.ellipse)))) return `${path}(shade): color와 d(패스) 또는 ellipse [cx,cy,rx,ry]가 필요합니다`;
  if ((t === 'stroke' || t === 'polygon') && (!Array.isArray(o.points) || (o.points as unknown[]).length < (t === 'polygon' ? 3 : 1))) return `${path}(${t}): points [[x,y(,누름)],...]가 필요합니다`;
  if (t === 'stroke' && o.brush !== undefined && !BRUSHES.includes(o.brush as BrushKind)) return `${path}(stroke): 모르는 brush "${String(o.brush)}" (${BRUSHES.join(', ')})`;
  if (t === 'scatter' && o.shape !== undefined && !SCATTER.includes(o.shape as ScatterShape)) return `${path}(scatter): 모르는 shape "${String(o.shape)}" (${SCATTER.join(', ')})`;
  if (t === 'scatter' && (!o.area || typeof o.area !== 'object')) return `${path}(scatter): area {rect|ellipse|path|line}가 필요합니다`;
  if (t === 'path' && typeof o.d !== 'string') return `${path}(path): d(SVG 패스 글)가 필요합니다`;
  if (t === 'text' && typeof o.text !== 'string') return `${path}(text): text가 필요합니다`;
  if (t === 'image' && typeof o.asset !== 'string') return `${path}(image): asset(그림 자산 이름·id)가 필요합니다`;
  if (o.blend !== undefined && !BLENDS.includes(o.blend as Blend)) return `${path}: 모르는 blend "${String(o.blend)}" (${BLENDS.join(', ')})`;
  if (t === 'group') {
    if (!Array.isArray(o.ops)) return `${path}(group): ops 목록이 필요합니다`;
    for (let i = 0; i < (o.ops as unknown[]).length; i++) { const e = checkOp((o.ops as unknown[])[i], `${path}.ops[${i}]`); if (e) return e; }
  }
  return null;
}
