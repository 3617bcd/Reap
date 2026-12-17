/**
 * E5 GPU 효과 실행기(WebGL2). 재생(메인 스레드)과 내보내기(워커)가 같은 코드를 쓴다.
 * 스레드마다 OffscreenCanvas 하나와 WebGL2 문맥 하나를 만들어 크기만 바꿔 쓴다.
 * 결과는 그 캔버스 자체이므로 다음 효과를 돌리기 전에 곧바로 그려야 한다(합성기가 그렇게 쓴다).
 */
import { BLUR_STEPS, COPY, EFFECT_PASSES, GAUSS_DIR, HEAD, PRESENT, TRANS_HEAD, TRANSITION_FRAG, VERT } from './shaders';
import type { ResolvedEffect } from '@/model/animate';
import { curveTexData, lutBytes, type GradeData, type LutData } from '@/model/color';

type Src = TexImageSource;

interface GradeTex { curve: WebGLTexture; lut: WebGLTexture; has: boolean; size: number; min: [number, number, number]; max: [number, number, number] }

interface Target { tex: WebGLTexture; fb: WebGLFramebuffer; w: number; h: number }

class GLFx {
  readonly canvas: OffscreenCanvas;
  private gl: WebGL2RenderingContext;
  private progs = new Map<string, WebGLProgram>();
  private targets: Target[] = [];
  private inTex: WebGLTexture[];
  private vao: WebGLVertexArrayObject;

  constructor() {
    this.canvas = new OffscreenCanvas(1, 1);
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error('WebGL2 없음');
    this.gl = gl;
    this.inTex = [this.makeTex(), this.makeTex()];
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  }

  private makeTex(): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private program(key: string, frag: string): WebGLProgram {
    const hit = this.progs.get(key);
    if (hit) return hit;
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`셰이더 ${key}: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, frag));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`셰이더 ${key}: ${gl.getProgramInfoLog(p)}`);
    this.progs.set(key, p);
    return p;
  }

  private resize(w: number, h: number) {
    const gl = this.gl;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    if (this.targets.length && this.targets[0].w === w && this.targets[0].h === h) return;
    for (const t of this.targets) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    this.targets = [0, 1, 2].map(() => {
      const tex = this.makeTex();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fb = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fb, w, h };
    });
  }

  /** 크기별 보조 대상(줄였다 늘리는 흐림용) */
  private extra = new Map<string, Target>();
  private aux(w: number, h: number, i: number): Target {
    const key = `${w}x${h}#${i}`;
    let t = this.extra.get(key);
    if (t) return t;
    const gl = this.gl;
    const tex = this.makeTex();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    t = { tex, fb, w, h };
    if (this.extra.size > 24) { for (const x of this.extra.values()) { gl.deleteTexture(x.tex); gl.deleteFramebuffer(x.fb); } this.extra.clear(); }
    this.extra.set(key, t);
    return t;
  }

  /**
   * 반경 r(텍스처 픽셀)의 가우스 흐림을 out에 그린다. 반경이 크면 절반씩 줄여(2×2 평균) 작은 그림에서
   * 반경 3 이하로 흐린 뒤 선형 보간으로 늘린다(같은 결과를 표본 수 몇 분의 1로).
   */
  private blurInto(src: WebGLTexture, w: number, h: number, r: number, dirs: [number, number][], out: Target) {
    let k = 1;
    while (r / k > 3 && k < 32) k *= 2;
    let cur = src;
    let cw = w;
    let ch = h;
    let level = 0;
    while (cw > Math.ceil(w / k) + 1 || ch > Math.ceil(h / k) + 1) {
      const nw = Math.max(1, Math.ceil(cw / 2));
      const nh = Math.max(1, Math.ceil(ch / 2));
      const t = this.aux(nw, nh, 10 + level++);
      this.draw(this.program('copy', COPY), t, { uTex: cur }, {}, nw, nh);
      cur = t.tex; cw = nw; ch = nh;
    }
    const rs = (r * cw) / w;
    dirs.forEach((d, i) => {
      const t = i === dirs.length - 1 && cw === w ? out : this.aux(cw, ch, i % 2);
      this.drawV(this.program('gauss', GAUSS_DIR), t, { uTex: cur }, { uR: rs }, { uDir: d }, cw, ch);
      cur = t.tex;
    });
    if (cw !== w || cur !== out.tex) this.draw(this.program('copy', COPY), out, { uTex: cur }, {}, w, h);
  }

  private drawV(prog: WebGLProgram, out: Target | null, tex: Record<string, WebGLTexture>, u: Record<string, number>, v2: Record<string, [number, number]>, w: number, h: number) {
    const gl = this.gl;
    gl.useProgram(prog);
    for (const [name, v] of Object.entries(v2)) { const loc = gl.getUniformLocation(prog, name); if (loc) gl.uniform2f(loc, v[0], v[1]); }
    this.draw(prog, out, tex, u, w, h);
  }

  private upload(slot: number, img: Src | null) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.inTex[slot]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (img) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    return this.inTex[slot];
  }

  private draw(prog: WebGLProgram, out: Target | null, tex: Record<string, WebGLTexture>, u: Record<string, number>, w: number, h: number, extra?: GradeTex) {
    const gl = this.gl;
    gl.useProgram(prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fb : null);
    gl.viewport(0, 0, w, h);
    let unit = 0;
    for (const [name, t] of Object.entries(tex)) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(gl.getUniformLocation(prog, name), unit++);
    }
    if (extra) {
      // 색 보정: 커브 표(2D)와 LUT(3D)는 자기 칸을 따로 쓴다(종류가 다른 표본기가 한 칸을 나누면 그리기 오류)
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, extra.curve);
      gl.uniform1i(gl.getUniformLocation(prog, 'uCurve'), unit++);
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_3D, extra.lut);
      gl.uniform1i(gl.getUniformLocation(prog, 'uLut'), unit++);
      gl.uniform3f(gl.getUniformLocation(prog, 'uLutMin'), ...extra.min);
      gl.uniform3f(gl.getUniformLocation(prog, 'uLutMax'), ...extra.max);
      gl.uniform1f(gl.getUniformLocation(prog, 'uHasLut'), extra.has ? 1 : 0);
      gl.uniform1f(gl.getUniformLocation(prog, 'uLutSize'), extra.size);
    }
    for (const [name, v] of Object.entries(u)) {
      const loc = gl.getUniformLocation(prog, name);
      if (loc) gl.uniform1f(loc, v);
    }
    const size = gl.getUniformLocation(prog, 'uSize');
    if (size) gl.uniform2f(size, w, h);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.activeTexture(gl.TEXTURE0);
  }

  // ---------- M6 색 보정 자료(커브 표·LUT)를 텍스처로(같은 자료면 다시 쓴다) ----------
  private curveCache = new Map<string, WebGLTexture>();
  private lutCache = new Map<string, WebGLTexture>();
  private noLut: WebGLTexture | null = null;

  private curveTex(d: GradeData | undefined): WebGLTexture {
    const key = JSON.stringify(d?.curves ?? null);
    const hit = this.curveCache.get(key);
    if (hit) return hit;
    const gl = this.gl;
    const t = this.makeTex();
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, curveTexData(d?.curves));
    if (this.curveCache.size > 64) { for (const x of this.curveCache.values()) gl.deleteTexture(x); this.curveCache.clear(); }
    this.curveCache.set(key, t);
    return t;
  }

  private tex3(size: number, data: Uint8Array): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, size, size, size, 0, gl.RGB, gl.UNSIGNED_BYTE, data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    return t;
  }

  private lutTex(l: LutData | undefined): WebGLTexture {
    if (!l) return (this.noLut ??= this.tex3(2, new Uint8Array(24)));
    // 큰 base64 전체를 열쇠로 쓰지 않는다(이름·크기·길이·앞뒤 조각)
    const key = `${l.name}|${l.size}|${l.b64.length}|${l.b64.slice(0, 48)}|${l.b64.slice(-48)}`;
    const hit = this.lutCache.get(key);
    if (hit) return hit;
    const t = this.tex3(l.size, lutBytes(l));
    if (this.lutCache.size > 8) { for (const x of this.lutCache.values()) this.gl.deleteTexture(x); this.lutCache.clear(); }
    this.lutCache.set(key, t);
    return t;
  }

  private gradeTex(d: GradeData | undefined): GradeTex {
    const l = d?.lut;
    return { curve: this.curveTex(d), lut: this.lutTex(l), has: !!l, size: l?.size ?? 2, min: l?.min ?? [0, 0, 0], max: l?.max ?? [1, 1, 1] };
  }

  private present(from: WebGLTexture, w: number, h: number) {
    this.draw(this.program('present', PRESENT), null, { uTex: from }, {}, w, h);
  }

  /** 효과 사슬을 그림에 적용한다. 반환 = 결과가 그려진 캔버스(w×h) */
  apply(img: Src, w: number, h: number, effects: ResolvedEffect[], g: { scale: number; frame: number; fps: number }): OffscreenCanvas {
    this.resize(w, h);
    let cur = this.upload(0, img);
    let pick = 0;
    for (const e of effects) {
      const passes = EFFECT_PASSES[e.kind];
      if (!passes) continue;
      const input = cur;
      const u: Record<string, number> = { uScale: g.scale, uFrame: g.frame, uFps: g.fps };
      for (const [k, v] of Object.entries(e.params)) u[`p_${k}`] = v;
      passes.forEach((body, i) => {
        let t = this.targets[pick % 3];
        while (t.tex === cur || t.tex === input) t = this.targets[++pick % 3];
        pick++;
        if (body === 'blur') {
          const b = BLUR_STEPS[e.kind];
          this.blurInto(cur, w, h, Math.max(0, b.radius(e.params)) * g.scale, b.dir ? [b.dir(e.params)] : [[1, 0], [0, 1]], t);
        } else this.draw(this.program(`${e.kind}#${i}`, HEAD + body), t, { uTex: cur, uSrc: input }, u, w, h, e.kind === 'grade' ? this.gradeTex(e.data) : undefined);
        cur = t.tex;
      });
    }
    this.present(cur, w, h);
    return this.canvas;
  }

  /** 전환: a·b(없으면 투명)를 진행률 p로 섞는다 */
  transition(a: Src | null, b: Src | null, kind: string, p: number, params: Record<string, number>, w: number, h: number, scale: number): OffscreenCanvas {
    this.resize(w, h);
    const ta = this.upload(0, a);
    const tb = this.upload(1, b);
    const body = TRANSITION_FRAG[kind] ?? TRANSITION_FRAG.dissolve;
    const u: Record<string, number> = { uP: p, uScale: scale, uFrame: 0, uFps: 30 };
    for (const [k, v] of Object.entries(params)) u[`p_${k}`] = v;
    const t = this.targets[0];
    this.draw(this.program(`tr:${kind}`, TRANS_HEAD + body), t, { uA: ta, uB: tb }, u, w, h);
    this.present(t.tex, w, h);
    return this.canvas;
  }
}

let fx: GLFx | null | undefined;

/** 이 스레드의 GPU 효과 실행기. WebGL2를 쓸 수 없으면 null(효과 없이 그린다) */
export function gpu(): GLFx | null {
  if (fx === undefined) {
    try { fx = new GLFx(); } catch (e) { console.warn('[fx] WebGL2를 쓸 수 없어 효과를 끕니다', e); fx = null; }
  }
  return fx;
}

/** 모든 효과·전환 셰이더를 미리 컴파일한다(첫 적용 때 멈칫하지 않게, 테스트에서 컴파일 오류 확인) */
export function compileAll(): string[] {
  const g = gpu();
  if (!g) return ['WebGL2 없음'];
  const errs: string[] = [];
  const c = new OffscreenCanvas(4, 4);
  for (const kind of Object.keys(EFFECT_PASSES)) {
    try { g.apply(c, 4, 4, [{ kind, params: {} }], { scale: 1, frame: 0, fps: 30 }); } catch (e) { errs.push(String(e)); }
  }
  for (const kind of Object.keys(TRANSITION_FRAG)) {
    try { g.transition(c, c, kind, 0.5, {}, 4, 4, 1); } catch (e) { errs.push(String(e)); }
  }
  return errs;
}
