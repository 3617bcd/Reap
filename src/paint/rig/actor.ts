/**
 * 메시 리그 배우: 원화(부위 그림)를 한 번 그려 질감으로 두고, 프레임마다 동작 → 뼈 자세 → 2차 움직임(용수철 사슬)
 * → 그물 꼭짓점 스키닝 → WebGL2로 그린다(없으면 Canvas 2D 삼각형). 같은 배우·같은 프레임은 늘 같은 그림.
 */
import { buildMesh, deform, type Mesh } from './mesh';
import { Chains } from './physics';
import { Skeleton, type Pose, type World } from './skeleton';
import { palette, type Colors } from './palette';
import { Timeline, type ActionSpec } from './actions';
import { sideArt } from './art-side';
import { threeQuarterArt } from './art-three-quarter';
import { frontArt } from './art-front';
import { GRIP_UP, type Expr, type HandPose, type PartArt, type View, type ViewArt } from './types';

export interface ActorSpec {
  view?: View;
  facing?: 'left' | 'right';
  colors?: Colors;
  expr?: Expr;
  /** 화면에서 키(화소) */
  height: number;
  /** 발이 땅에 닿는 점(화면 좌표, 시작 위치) */
  x: number; y: number;
  actions?: ActionSpec[];
  fps?: number;
  /** 선 굵기 배율(기본 1) */
  lines?: number;
  /** 겹침 순서 고치기: part를 under 바로 아래(뒤) 또는 over 바로 위(앞)로 */
  stack?: StackRule[];
}
export interface StackRule { part: string; under?: string; over?: string }

/** 겹침 규칙을 그리는 순서에 차례로 적용(모르는 이름은 건너뛰고 알림) */
export function applyStack(order: string[], rules: StackRule[] = []): { order: string[]; bad: string[] } {
  const out = order.slice();
  const bad: string[] = [];
  for (const r of rules) {
    const ref = r.under ?? r.over;
    if (!out.includes(r.part) || !ref || !out.includes(ref) || ref === r.part) { bad.push(`${r.part} → ${ref ?? '?'}`); continue; }
    out.splice(out.indexOf(r.part), 1);
    const j = out.indexOf(ref);
    out.splice(r.under ? j : j + 1, 0, r.part);
  }
  return { order: out, bad };
}

export const VIEWS_RIG: View[] = ['side', 'three_quarter', 'front', 'back'];
const ARTS: Partial<Record<View, () => ViewArt>> = { side: sideArt, three_quarter: threeQuarterArt, front: frontArt };
export const viewsReady = () => Object.keys(ARTS) as View[];
/** 보기별 원화(없는 보기는 옆모습) */
export const artFor = (view?: View): ViewArt => (view && ARTS[view] ? ARTS[view]! : sideArt)();

interface Built { art: PartArt; mesh: Mesh; tex: Map<string, HTMLCanvasElement> }

const texCache = new Map<string, HTMLCanvasElement>();

function mk(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w); c.height = Math.max(1, h);
  return c;
}

export class Actor {
  readonly art: ViewArt;
  readonly sk: Skeleton;
  readonly tl: Timeline;
  readonly k: number;
  private chains: Chains;
  private parts = new Map<string, Built>();
  private sim: Record<string, number>[] = [];
  private gl?: { c: HTMLCanvasElement; g: WebGL2RenderingContext; prog: WebGLProgram; tex: Map<HTMLCanvasElement, WebGLTexture>; buf: { pos: WebGLBuffer; uv: WebGLBuffer; idx: WebGLBuffer } } | null;
  private raisedOrder?: string[];
  private hasVariant(slot: string, v: string) { for (const b of this.parts.values()) if (b.art.slot === slot && b.art.variant === v) return true; return false; }
  private pal;
  private colorKey: string;

  constructor(readonly spec: ActorSpec) {
    this.art = artFor(spec.view);
    this.art.order = applyStack(this.art.order, spec.stack).order;
    if (this.art.orderRaised) this.raisedOrder = applyStack(this.art.orderRaised, spec.stack).order;
    this.sk = new Skeleton(this.art.bones);
    this.tl = new Timeline({ art: this.art, sk: this.sk, fps: spec.fps ?? 24 }, spec.actions ?? [{ type: 'stand', from: 0, expr: spec.expr }]);
    this.chains = new Chains(this.art.chains);
    // 질감 해상도: 화면 키의 두 배까지(1000 단위 = 키)
    this.k = Math.max(0.6, Math.min(2.4, (spec.height / 1000) * 2));
    this.pal = palette(spec.colors);
    this.colorKey = JSON.stringify(spec.colors ?? {}) + `|${spec.lines ?? 1}`;
    for (const p of this.art.parts) this.build(p);
  }

  private texture(p: PartArt, expr: Expr): HTMLCanvasElement {
    const key = `${this.art.view}|${p.name}|${p.byExpr ? expr : '-'}|${this.k.toFixed(2)}|${this.colorKey}`;
    const hit = texCache.get(key);
    if (hit) return hit;
    const [x, y, w, h] = p.box;
    const c = mk(Math.ceil(w * this.k), Math.ceil(h * this.k));
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.setTransform(this.k, 0, 0, this.k, -x * this.k, -y * this.k);
    p.draw(ctx, { pal: this.pal, expr, lines: this.spec.lines ?? 1 });
    texCache.set(key, c);
    if (texCache.size > 400) texCache.delete(texCache.keys().next().value!);
    return c;
  }

  private build(p: PartArt) {
    const t = this.texture(p, 'neutral');
    const a = t.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, t.width, t.height).data;
    const alpha = new Uint8Array(t.width * t.height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = a[i * 4 + 3];
    const [x, y, w, h] = p.box;
    const mesh = buildMesh({ x, y, w, h, k: this.k, alpha, aw: t.width, ah: t.height, step: p.step ?? 12, bones: p.bones, bias: p.bias, weightFn: p.weightFn, smooth: p.smooth }, this.sk.byName);
    this.parts.set(p.name, { art: p, mesh, tex: new Map([['neutral', t]]) });
  }

  /** 프레임 f의 최종 뼈(동작 + 2차 움직임). 2차 움직임은 0부터 차례로 계산해 기억 */
  frame(f: number): { world: Map<string, World>; hands: { f: HandPose; b: HandPose }; expr: Expr } {
    f = Math.max(0, Math.round(f));
    while (this.sim.length <= f) {
      const i = this.sim.length;
      const a = this.tl.at(i);
      const w = this.sk.solve(structuredClone(a.pose));
      this.sim.push(this.chains.step(w));
    }
    const a = this.tl.at(f);
    const pose: Pose = structuredClone(a.pose);
    for (const [b, r] of Object.entries(this.sim[f])) pose.bones[b] = { ...(pose.bones[b] ?? {}), rot: (pose.bones[b]?.rot ?? 0) + r };
    return { world: this.sk.solve(pose), hands: a.hands, expr: a.expr };
  }

  /** 그림 좌표 → 화면 행렬 */
  matrix(): [number, number, number, number, number, number] {
    const s = this.spec.height / 1000;
    const fx = this.spec.facing === 'left' ? -s : s;
    return [fx, 0, 0, s, this.spec.x, this.spec.y - 1000 * s];
  }

  private visible(hands: { f: HandPose; b: HandPose }, world?: Map<string, World>): Built[] {
    // 팔을 높이 들면(아래팔이 위를 향함) 흘러내린 소매 그림으로 바꿈
    const fa = world?.get('fore_f')?.angle ?? 30;
    const armF = ((fa % 360) + 540) % 360 - 180 < 12 ? 'raised' : 'rest';
    const out: Built[] = [];
    const order = armF === 'raised' && this.raisedOrder ? this.raisedOrder : this.art.order;
    // 팔을 들면 들 때용 주먹이 있으면 그것으로(손목 방향이 바뀜)
    const handF = hands.f === 'grip' && this.hasVariant('hand_f', GRIP_UP) && world ? (gripMismatch(this, world, true) < gripMismatch(this, world, false) ? GRIP_UP : 'grip') : hands.f;
    for (const name of order) {
      const direct = this.parts.get(name);
      if (direct) { out.push(direct); continue; }
      const want = name === 'hand_f' ? handF : name === 'hand_b' ? hands.b : name === 'arm_f' ? armF : undefined;
      for (const b of this.parts.values()) if (b.art.slot === name && b.art.variant === want) out.push(b);
    }
    return out;
  }

  /** 프레임 하나를 ctx에 그림(ctx 현재 변환 위에 배우 행렬을 곱함) */
  draw(ctx: CanvasRenderingContext2D, f: number) {
    const fr = this.frame(f);
    const mats = this.sk.skinMats(fr.world);
    const M = this.matrix();
    const list = this.visible(fr.hands, fr.world);
    const items = list.map((b) => {
      const tex = b.art.byExpr ? this.texture(b.art, fr.expr) : b.tex.get('neutral')!;
      const v = deform(b.mesh, mats);
      for (let i = 0; i < v.length; i += 2) { const x = v[i], y = v[i + 1]; v[i] = M[0] * x + M[2] * y + M[4]; v[i + 1] = M[1] * x + M[3] * y + M[5]; }
      return { b, tex, v };
    });
    // 그릴 범위
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const it of items) for (let i = 0; i < it.v.length; i += 2) { x0 = Math.min(x0, it.v[i]); x1 = Math.max(x1, it.v[i]); y0 = Math.min(y0, it.v[i + 1]); y1 = Math.max(y1, it.v[i + 1]); }
    if (!Number.isFinite(x0)) return;
    x0 = Math.floor(x0) - 2; y0 = Math.floor(y0) - 2; x1 = Math.ceil(x1) + 2; y1 = Math.ceil(y1) + 2;
    const W = x1 - x0, H = y1 - y0;
    const g = this.glFor(W, H);
    if (g) {
      this.drawGL(g, items, x0, y0, W, H);
      ctx.drawImage(g.c, 0, 0, W, H, x0, y0, W, H);
    } else {
      for (const it of items) draw2D(ctx, it.tex, it.b.mesh, it.v);
    }
  }

  private glFor(W: number, H: number) {
    if (this.gl === null) return null;
    if (!this.gl) {
      const c = mk(W, H);
      const g = c.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: true });
      if (!g) { this.gl = null; return null; }
      const sh = (type: number, src: string) => { const s = g.createShader(type)!; g.shaderSource(s, src); g.compileShader(s); return s; };
      const prog = g.createProgram()!;
      g.attachShader(prog, sh(g.VERTEX_SHADER, `#version 300 es
in vec2 p; in vec2 t; uniform vec2 o; uniform vec2 sz; out vec2 uv;
void main(){ vec2 q = (p - o) / sz; gl_Position = vec4(q.x * 2.0 - 1.0, 1.0 - q.y * 2.0, 0.0, 1.0); uv = t; }`));
      g.attachShader(prog, sh(g.FRAGMENT_SHADER, `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D tx; out vec4 c; void main(){ c = texture(tx, uv); }`));
      g.linkProgram(prog);
      if (!g.getProgramParameter(prog, g.LINK_STATUS)) { this.gl = null; return null; }
      this.gl = { c, g, prog, tex: new Map(), buf: { pos: g.createBuffer()!, uv: g.createBuffer()!, idx: g.createBuffer()! } };
    }
    const gl = this.gl;
    if (gl.c.width !== W || gl.c.height !== H) { gl.c.width = W; gl.c.height = H; }
    return gl;
  }

  private drawGL(gl: NonNullable<Actor['gl']>, items: { b: Built; tex: HTMLCanvasElement; v: Float32Array }[], x0: number, y0: number, W: number, H: number) {
    const g = gl.g;
    g.viewport(0, 0, W, H);
    g.clearColor(0, 0, 0, 0);
    g.clear(g.COLOR_BUFFER_BIT);
    g.useProgram(gl.prog);
    g.enable(g.BLEND);
    g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
    g.uniform2f(g.getUniformLocation(gl.prog, 'o'), x0, y0);
    g.uniform2f(g.getUniformLocation(gl.prog, 'sz'), W, H);
    const lp = g.getAttribLocation(gl.prog, 'p'), lt = g.getAttribLocation(gl.prog, 't');
    for (const it of items) {
      let tx = gl.tex.get(it.tex);
      if (!tx) {
        tx = g.createTexture()!;
        g.bindTexture(g.TEXTURE_2D, tx);
        g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, it.tex);
        g.generateMipmap(g.TEXTURE_2D);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
        gl.tex.set(it.tex, tx);
      }
      g.activeTexture(g.TEXTURE0);
      g.bindTexture(g.TEXTURE_2D, tx);
      g.bindBuffer(g.ARRAY_BUFFER, gl.buf.pos);
      g.bufferData(g.ARRAY_BUFFER, it.v, g.DYNAMIC_DRAW);
      g.enableVertexAttribArray(lp);
      g.vertexAttribPointer(lp, 2, g.FLOAT, false, 0, 0);
      g.bindBuffer(g.ARRAY_BUFFER, gl.buf.uv);
      g.bufferData(g.ARRAY_BUFFER, it.b.mesh.uv, g.DYNAMIC_DRAW);
      g.enableVertexAttribArray(lt);
      g.vertexAttribPointer(lt, 2, g.FLOAT, false, 0, 0);
      g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, gl.buf.idx);
      g.bufferData(g.ELEMENT_ARRAY_BUFFER, it.b.mesh.tri, g.DYNAMIC_DRAW);
      g.drawElements(g.TRIANGLES, it.b.mesh.tri.length, g.UNSIGNED_INT, 0);
    }
  }

  dispose() { this.gl = undefined; }
}

/** 지팡이 주먹 그림의 손목 방향과 실제 아래팔(손목 → 팔꿈치)이 어긋난 각도. up = 든 손 주먹 */
export function gripMismatch(a: { art: ViewArt; sk: Skeleton }, world: Map<string, World>, up: boolean): number {
  const h = world.get('hand_f'), f = world.get('fore_f');
  if (!h || !f) return 999;
  const turn = h.angle - a.sk.restAngle.get('hand_f')!;
  const expect = (up ? a.art.gripUpForearm ?? 90 : a.sk.restAngle.get('fore_f')! + 180) + turn;
  return Math.abs(wrapDeg(f.angle + 180 - expect));
}
const wrapDeg = (x: number) => ((x % 360) + 540) % 360 - 180;

/** WebGL이 없을 때: 삼각형마다 아핀 변환으로 질감 붙이기(이음매를 막으려 0.6화소 넓힘) */
function draw2D(ctx: CanvasRenderingContext2D, tex: HTMLCanvasElement, m: Mesh, v: Float32Array) {
  const tw = tex.width, th = tex.height;
  for (let i = 0; i < m.tri.length; i += 3) {
    const a = m.tri[i], b = m.tri[i + 1], c = m.tri[i + 2];
    const u0 = m.uv[a * 2] * tw, v0 = m.uv[a * 2 + 1] * th, u1 = m.uv[b * 2] * tw, v1 = m.uv[b * 2 + 1] * th, u2 = m.uv[c * 2] * tw, v2 = m.uv[c * 2 + 1] * th;
    let x0 = v[a * 2], y0 = v[a * 2 + 1], x1 = v[b * 2], y1 = v[b * 2 + 1], x2 = v[c * 2], y2 = v[c * 2 + 1];
    const cx = (x0 + x1 + x2) / 3, cy = (y0 + y1 + y2) / 3;
    const grow = (x: number, y: number): [number, number] => { const dx = x - cx, dy = y - cy, l = Math.hypot(dx, dy) || 1; return [x + (dx / l) * 0.6, y + (dy / l) * 0.6]; };
    [x0, y0] = grow(x0, y0); [x1, y1] = grow(x1, y1); [x2, y2] = grow(x2, y2);
    const den = u0 * (v1 - v2) + u1 * (v2 - v0) + u2 * (v0 - v1);
    if (Math.abs(den) < 1e-6) continue;
    const A = (x0 * (v1 - v2) + x1 * (v2 - v0) + x2 * (v0 - v1)) / den;
    const B = (y0 * (v1 - v2) + y1 * (v2 - v0) + y2 * (v0 - v1)) / den;
    const C = (x0 * (u2 - u1) + x1 * (u0 - u2) + x2 * (u1 - u0)) / den;
    const D = (y0 * (u2 - u1) + y1 * (u0 - u2) + y2 * (u1 - u0)) / den;
    const E = (x0 * (u1 * v2 - u2 * v1) + x1 * (u2 * v0 - u0 * v2) + x2 * (u0 * v1 - u1 * v0)) / den;
    const F = (y0 * (u1 * v2 - u2 * v1) + y1 * (u2 * v0 - u0 * v2) + y2 * (u0 * v1 - u1 * v0)) / den;
    ctx.save();
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineTo(x2, y2); ctx.closePath(); ctx.clip();
    ctx.transform(A, B, C, D, E, F);
    ctx.drawImage(tex, 0, 0);
    ctx.restore();
  }
}
