/**
 * E5 효과·전환 셰이더(GLSL ES 3.0, WebGL2). 색은 곧은 알파(곱하지 않은 알파)로 다루고
 * 마지막 출력 단계에서만 알파를 곱한다. vUv는 왼쪽 아래가 (0,0).
 * 매개변수는 `p_<키>` 유니폼으로 들어온다. 픽셀 단위 값은 uScale(텍스처 픽셀 / 시퀀스 픽셀)을 곱해 쓴다.
 */
export const HEAD = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex;
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform float uScale;
uniform float uFrame;
uniform float uFps;
const float PI = 3.14159265;
vec4 T(vec2 uv) { return texture(uTex, uv); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}
vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
vec3 hue(float h) { return hsv2rgb(vec3(fract(h / 360.0), 1.0, 1.0)); }
float rand(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
`;

export const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }
`;

/** 곧은 알파 → 곱한 알파(캔버스 출력) */
export const PRESENT = `${HEAD}
void main() { vec4 c = T(vUv); o = vec4(c.rgb * c.a, c.a); }`;

/** 줄였다 늘리는 흐림용: 텍스처 픽셀 단위 반경 uR, 방향 uDir */
export const GAUSS_DIR = `${HEAD}
uniform vec2 uDir;
uniform float uR;
void main() {
  float r = uR;
  if (r < 0.5) { o = T(vUv); return; }
  int n = int(min(12.0, ceil(r)));
  float stepPx = r / float(n);
  float sigma = r / 2.0;
  vec4 acc = vec4(0.0); float wsum = 0.0;
  for (int i = -12; i <= 12; i++) {
    if (i < -n || i > n) continue;
    float x = float(i) * stepPx;
    float w = exp(-(x * x) / (2.0 * sigma * sigma));
    vec4 c = T(vUv + uDir * x / uSize);
    acc += vec4(c.rgb * c.a, c.a) * w; wsum += w;
  }
  acc /= wsum;
  o = acc.a > 0.0 ? vec4(acc.rgb / acc.a, acc.a) : vec4(0.0);
}`;

/** 그대로 옮기기(선형 보간 표본: 절반 크기로 그리면 2×2 평균) */
export const COPY = `${HEAD}
void main() { o = T(vUv); }`;

/** 줄였다 늘리는 흐림을 쓰는 효과: 단계 이름 'blur:h' · 'blur:v' · 'blur:dir'은 gl.ts가 처리한다 */
export const BLUR_STEPS: Record<string, { radius: (p: Record<string, number>) => number; dir?: (p: Record<string, number>) => [number, number] }> = {
  blur: { radius: (p) => p.radius ?? 0 },
  dirBlur: { radius: (p) => (p.length ?? 0) * 0.5, dir: (p) => [Math.cos(((p.angle ?? 0) * Math.PI) / 180), Math.sin(((p.angle ?? 0) * Math.PI) / 180)] },
  glow: { radius: (p) => p.radius ?? 0 },
};

/** 효과 id → 단계(pass)별 본문. 단계가 여럿이면 앞 단계 결과가 uTex, 효과 입력은 uSrc */
export const EFFECT_PASSES: Record<string, string[]> = {
  brightContrast: [`uniform float p_brightness, p_contrast;
void main() { vec4 c = T(vUv); float k = p_contrast >= 0.0 ? 1.0 + p_contrast / 100.0 * 3.0 : 1.0 + p_contrast / 100.0;
  c.rgb = (c.rgb + p_brightness / 100.0 - 0.5) * k + 0.5; o = vec4(clamp(c.rgb, 0.0, 1.0), c.a); }`],
  hueSat: [`uniform float p_hue, p_saturation, p_lightness;
void main() { vec4 c = T(vUv); vec3 h = rgb2hsv(c.rgb); h.x = fract(h.x + p_hue / 360.0); h.y = clamp(h.y * p_saturation / 100.0, 0.0, 1.0);
  vec3 r = hsv2rgb(h); r = p_lightness >= 0.0 ? mix(r, vec3(1.0), p_lightness / 100.0) : r * (1.0 + p_lightness / 100.0); o = vec4(r, c.a); }`],
  mono: [`uniform float p_amount;
void main() { vec4 c = T(vUv); o = vec4(mix(c.rgb, vec3(luma(c.rgb)), p_amount / 100.0), c.a); }`],
  sepia: [`uniform float p_amount;
void main() { vec4 c = T(vUv); vec3 s = vec3(dot(c.rgb, vec3(0.393, 0.769, 0.189)), dot(c.rgb, vec3(0.349, 0.686, 0.168)), dot(c.rgb, vec3(0.272, 0.534, 0.131)));
  o = vec4(mix(c.rgb, clamp(s, 0.0, 1.0), p_amount / 100.0), c.a); }`],
  invert: [`uniform float p_amount;
void main() { vec4 c = T(vUv); o = vec4(mix(c.rgb, 1.0 - c.rgb, p_amount / 100.0), c.a); }`],
  gamma: [`uniform float p_gamma;
void main() { vec4 c = T(vUv); o = vec4(pow(max(c.rgb, 0.0), vec3(1.0 / max(p_gamma, 0.01))), c.a); }`],
  levels: [`uniform float p_inBlack, p_inWhite, p_outBlack, p_outWhite;
void main() { vec4 c = T(vUv); vec3 x = clamp((c.rgb * 255.0 - p_inBlack) / max(1.0, p_inWhite - p_inBlack), 0.0, 1.0);
  o = vec4((p_outBlack + x * (p_outWhite - p_outBlack)) / 255.0, c.a); }`],
  temperature: [`uniform float p_temp, p_tint;
void main() { vec4 c = T(vUv); vec3 r = c.rgb + vec3(p_temp, -p_tint * 0.5, -p_temp) / 100.0 * 0.25 + vec3(p_tint, 0.0, p_tint) / 100.0 * 0.125;
  o = vec4(clamp(r, 0.0, 1.0), c.a); }`],
  tint: [`uniform float p_hue, p_amount;
void main() { vec4 c = T(vUv); vec3 t = hue(p_hue) * luma(c.rgb); o = vec4(mix(c.rgb, t, p_amount / 100.0), c.a); }`],
  gradient: [`uniform float p_hueA, p_hueB, p_angle, p_mix;
void main() { vec4 c = T(vUv); float a = radians(p_angle); vec2 d = vec2(cos(a), sin(a));
  float k = clamp(dot(vUv - 0.5, d) / (abs(d.x) * 0.5 + abs(d.y) * 0.5) * 0.5 + 0.5, 0.0, 1.0);
  vec3 g = mix(hue(p_hueA), hue(p_hueB), k);
  vec3 ov = mix(2.0 * c.rgb * g, 1.0 - 2.0 * (1.0 - c.rgb) * (1.0 - g), step(0.5, c.rgb));
  o = vec4(mix(c.rgb, ov, p_mix / 100.0), c.a); }`],
  posterize: [`uniform float p_levels;
void main() { vec4 c = T(vUv); float n = max(2.0, floor(p_levels)) - 1.0; o = vec4(floor(c.rgb * n + 0.5) / n, c.a); }`],
  threshold: [`uniform float p_level;
void main() { vec4 c = T(vUv); o = vec4(vec3(step(p_level / 100.0, luma(c.rgb))), c.a); }`],
  blur: ['blur'],
  dirBlur: ['blur'],
  sharpen: [`uniform float p_amount;
void main() { vec2 px = 1.0 / uSize; vec4 c = T(vUv);
  vec3 b = (T(vUv + vec2(px.x, 0.0)).rgb + T(vUv - vec2(px.x, 0.0)).rgb + T(vUv + vec2(0.0, px.y)).rgb + T(vUv - vec2(0.0, px.y)).rgb) * 0.25;
  o = vec4(clamp(c.rgb + (c.rgb - b) * p_amount / 100.0 * 2.0, 0.0, 1.0), c.a); }`],
  glow: [
    `uniform float p_threshold;
void main() { vec4 c = T(vUv); float l = luma(c.rgb); float k = smoothstep(p_threshold / 100.0, p_threshold / 100.0 + 0.1, l); o = vec4(c.rgb * k, c.a * k); }`,
    'blur',
    `uniform float p_intensity;
void main() { vec4 s = texture(uSrc, vUv); vec4 g = T(vUv); vec3 add = g.rgb * g.a * p_intensity / 100.0;
  o = vec4(clamp(s.rgb + add, 0.0, 1.0), max(s.a, clamp(g.a * p_intensity / 100.0, 0.0, 1.0))); }`,
  ],
  mosaic: [`uniform float p_size;
void main() { vec2 cell = vec2(max(1.0, p_size * uScale)); vec2 p = (floor(vUv * uSize / cell) + 0.5) * cell / uSize; o = T(p); }`],
  edges: [`uniform float p_amount;
void main() { vec2 px = 1.0 / uSize; vec4 c = T(vUv);
  float gx = luma(T(vUv + vec2(px.x, 0.0)).rgb) - luma(T(vUv - vec2(px.x, 0.0)).rgb);
  float gy = luma(T(vUv + vec2(0.0, px.y)).rgb) - luma(T(vUv - vec2(0.0, px.y)).rgb);
  float e = clamp(length(vec2(gx, gy)) * 4.0, 0.0, 1.0); o = vec4(mix(c.rgb, vec3(e), p_amount / 100.0), c.a); }`],
  emboss: [`uniform float p_amount;
void main() { vec2 px = 1.0 / uSize; vec4 c = T(vUv); float e = luma(T(vUv - px).rgb) - luma(T(vUv + px).rgb);
  o = vec4(mix(c.rgb, vec3(0.5 + e * 2.0), p_amount / 100.0), c.a); }`],
  scanlines: [`uniform float p_amount, p_spacing;
void main() { vec4 c = T(vUv); float y = vUv.y * uSize.y / max(1.0, p_spacing * uScale); float k = step(0.5, fract(y));
  o = vec4(c.rgb * (1.0 - k * p_amount / 100.0), c.a); }`],
  vignette: [`uniform float p_amount, p_size, p_softness;
void main() { vec4 c = T(vUv); vec2 d = (vUv - 0.5) * vec2(uSize.x / uSize.y, 1.0); float r = length(d);
  float edge = mix(0.9, 0.2, p_size / 100.0); float v = smoothstep(edge, edge + max(0.01, p_softness / 100.0 * 0.6), r);
  o = vec4(c.rgb * (1.0 - v * p_amount / 100.0), c.a); }`],
  noise: [`uniform float p_amount, p_mono;
void main() { vec4 c = T(vUv); vec2 q = floor(vUv * uSize) + uFrame * 17.0;
  vec3 n = p_mono > 0.5 ? vec3(rand(q)) : vec3(rand(q), rand(q + 3.1), rand(q + 7.7));
  o = vec4(clamp(c.rgb + (n - 0.5) * p_amount / 100.0, 0.0, 1.0), c.a); }`],
  glitch: [`uniform float p_amount, p_block;
void main() { float b = max(1.0, p_block * uScale); float row = floor(vUv.y * uSize.y / b); float t = floor(uFrame / 2.0);
  float r = rand(vec2(row, t)); float sh = r > 1.0 - p_amount / 100.0 * 0.6 ? (rand(vec2(t, row)) - 0.5) * 0.2 * p_amount / 100.0 : 0.0;
  vec2 uv = vec2(fract(vUv.x + sh), vUv.y); float s = sh * 0.3;
  vec4 c = T(uv); o = vec4(T(uv + vec2(s, 0.0)).r, c.g, T(uv - vec2(s, 0.0)).b, c.a); }`],
  rgbSplit: [`uniform float p_distance, p_angle;
void main() { vec2 d = vec2(cos(radians(p_angle)), sin(radians(p_angle))) * p_distance * uScale / uSize; vec4 c = T(vUv);
  vec4 r = T(vUv + d); vec4 b = T(vUv - d); o = vec4(r.r, c.g, b.b, max(c.a, max(r.a, b.a))); }`],
  mirror: [`uniform float p_axis;
void main() { vec2 uv = vUv; int a = int(p_axis + 0.5);
  if (a == 0 && uv.x > 0.5) uv.x = 1.0 - uv.x; if (a == 1 && uv.x < 0.5) uv.x = 1.0 - uv.x;
  if (a == 2 && uv.y < 0.5) uv.y = 1.0 - uv.y; if (a == 3 && uv.y > 0.5) uv.y = 1.0 - uv.y; o = T(uv); }`],
  twirl: [`uniform float p_angle, p_radius;
void main() { vec2 asp = vec2(uSize.x / uSize.y, 1.0); vec2 d = (vUv - 0.5) * asp; float R = max(0.001, p_radius / 100.0 * 0.5 * asp.x);
  float r = length(d); float k = clamp(1.0 - r / R, 0.0, 1.0); float a = radians(p_angle) * k * k;
  vec2 q = mat2(cos(a), -sin(a), sin(a), cos(a)) * d; o = T(q / asp + 0.5); }`],
  wave: [`uniform float p_amplitude, p_wavelength, p_speed;
void main() { float y = vUv.y * uSize.y; float ph = uFrame / max(1.0, uFps) * p_speed * 2.0 * PI;
  float dx = sin(y / max(1.0, p_wavelength * uScale) * 2.0 * PI + ph) * p_amplitude * uScale; o = T(vUv + vec2(dx / uSize.x, 0.0)); }`],
  bulge: [`uniform float p_amount, p_radius;
void main() { vec2 asp = vec2(uSize.x / uSize.y, 1.0); vec2 d = (vUv - 0.5) * asp; float R = max(0.001, p_radius / 100.0 * 0.5 * asp.x);
  float r = length(d); vec2 q = d; if (r < R) { float x = r / R; q = d * mix(1.0, pow(x, p_amount / 100.0 * 0.8), 1.0 - x); }
  o = T(q / asp + 0.5); }`],
  chromaKey: [`uniform float p_keyR, p_keyG, p_keyB, p_tolerance, p_softness, p_spill;
vec2 cc(vec3 c) { return vec2(-0.169 * c.r - 0.331 * c.g + 0.5 * c.b, 0.5 * c.r - 0.419 * c.g - 0.081 * c.b); }
void main() { vec4 c = T(vUv); vec3 k = vec3(p_keyR, p_keyG, p_keyB) / 255.0;
  float d = distance(cc(c.rgb), cc(k)); float t = p_tolerance / 100.0 * 0.5; float s = max(0.001, p_softness / 100.0 * 0.3);
  float a = smoothstep(t, t + s, d);
  vec3 col = c.rgb; float kmax = max(k.r, max(k.g, k.b));
  if (k.g >= kmax) col.g = mix(col.g, min(col.g, max(col.r, col.b)), p_spill / 100.0);
  else if (k.b >= kmax) col.b = mix(col.b, min(col.b, max(col.r, col.g)), p_spill / 100.0);
  else col.r = mix(col.r, min(col.r, max(col.g, col.b)), p_spill / 100.0);
  o = vec4(col, c.a * a); }`],
  lumaKey: [`uniform float p_threshold, p_softness, p_invert;
void main() { vec4 c = T(vUv); float l = luma(c.rgb); float t = p_threshold / 100.0; float s = max(0.001, p_softness / 100.0);
  float a = smoothstep(t, t + s, l); if (p_invert > 0.5) a = 1.0 - smoothstep(1.0 - t - s, 1.0 - t, l); o = vec4(c.rgb, c.a * a); }`],
  exposure: [`uniform float p_stops;
void main() { vec4 c = T(vUv); o = vec4(clamp(c.rgb * pow(2.0, p_stops), 0.0, 1.0), c.a); }`],
  colorBalance: [`uniform float p_r, p_g, p_b;
void main() { vec4 c = T(vUv); o = vec4(clamp(c.rgb + vec3(p_r, p_g, p_b) / 200.0, 0.0, 1.0), c.a); }`],
  channelBlur: [`uniform float p_rr, p_gr, p_br;
vec4 bl(vec2 dir, float r) {
  if (r < 0.5) return T(vUv);
  int n = int(min(12.0, ceil(r)));
  float st = r / float(n); float sg = r / 2.0;
  vec4 acc = vec4(0.0); float ws = 0.0;
  for (int i = -12; i <= 12; i++) { if (i < -n || i > n) continue; float x = float(i) * st; float w = exp(-(x * x) / (2.0 * sg * sg)); vec4 c = T(vUv + dir * x / uSize); acc += vec4(c.rgb * c.a, c.a) * w; ws += w; }
  acc /= ws; return acc.a > 0.0 ? vec4(acc.rgb / acc.a, acc.a) : vec4(0.0);
}
void main() { vec2 d = vec2(1.0, 0.0); o = vec4(bl(d, p_rr * uScale).r, bl(d, p_gr * uScale).g, bl(d, p_br * uScale).b, T(vUv).a); }`,
  `uniform float p_rr, p_gr, p_br;
vec4 bl(vec2 dir, float r) {
  if (r < 0.5) return T(vUv);
  int n = int(min(12.0, ceil(r)));
  float st = r / float(n); float sg = r / 2.0;
  vec4 acc = vec4(0.0); float ws = 0.0;
  for (int i = -12; i <= 12; i++) { if (i < -n || i > n) continue; float x = float(i) * st; float w = exp(-(x * x) / (2.0 * sg * sg)); vec4 c = T(vUv + dir * x / uSize); acc += vec4(c.rgb * c.a, c.a) * w; ws += w; }
  acc /= ws; return acc.a > 0.0 ? vec4(acc.rgb / acc.a, acc.a) : vec4(0.0);
}
void main() { vec2 d = vec2(0.0, 1.0); o = vec4(bl(d, p_rr * uScale).r, bl(d, p_gr * uScale).g, bl(d, p_br * uScale).b, T(vUv).a); }`],
  // M6 색 보정. 커브 표(uCurve 256×1)와 3D LUT(uLut)는 gl.ts가 효과 자료(data)로 만든다
  grade: [`uniform float p_exposure, p_contrast, p_highlights, p_shadows, p_whites, p_blacks, p_temp, p_tint, p_saturation, p_vibrance;
uniform float p_shHue, p_shAmt, p_shLum, p_mdHue, p_mdAmt, p_mdLum, p_hiHue, p_hiAmt, p_hiLum, p_lutMix;
uniform sampler2D uCurve;
uniform highp sampler3D uLut;
uniform float uHasLut, uLutSize;
uniform vec3 uLutMin, uLutMax;
vec3 wheel(float h, float a, float l) { vec3 c = hue(h); return (c - vec3(luma(c))) * a / 100.0 * 0.5 + vec3(l / 100.0 * 0.3); }
void main() {
  vec4 s = T(vUv);
  vec3 c = s.rgb * exp2(p_exposure);
  c *= vec3(1.0 + p_temp / 100.0 * 0.25, 1.0 - p_tint / 100.0 * 0.25, 1.0 - p_temp / 100.0 * 0.25);
  float k = 1.0 + p_contrast / 100.0;
  c = (c - 0.5) * k + 0.5;
  float l = luma(c);
  float ws = 1.0 - smoothstep(0.0, 0.5, l);
  float wh = smoothstep(0.5, 1.0, l);
  float wm = max(0.0, 1.0 - ws - wh);
  c += vec3(p_shadows / 100.0 * 0.5 * ws + p_highlights / 100.0 * 0.5 * wh);
  float lo = -p_blacks / 100.0 * 0.25;
  float hi = 1.0 - p_whites / 100.0 * 0.25;
  c = (c - lo) / max(1e-3, hi - lo);
  c += ws * wheel(p_shHue, p_shAmt, p_shLum) + wm * wheel(p_mdHue, p_mdAmt, p_mdLum) + wh * wheel(p_hiHue, p_hiAmt, p_hiLum);
  float y = luma(c);
  float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float amt = p_saturation / 100.0 * (1.0 + p_vibrance / 100.0 * (1.0 - clamp(sat, 0.0, 1.0)));
  c = clamp(mix(vec3(y), c, amt), 0.0, 1.0);
  if (uHasLut > 0.5) {
    vec3 lc = clamp((c - uLutMin) / (uLutMax - uLutMin), 0.0, 1.0);
    vec3 q = (lc * (uLutSize - 1.0) + 0.5) / uLutSize;
    c = mix(c, texture(uLut, q).rgb, p_lutMix / 100.0);
  }
  vec3 t = (c * 255.0 + 0.5) / 256.0;
  c = vec3(texture(uCurve, vec2(t.r, 0.5)).r, texture(uCurve, vec2(t.g, 0.5)).g, texture(uCurve, vec2(t.b, 0.5)).b);
  o = vec4(c, s.a);
}`],
  // G7 방송 안전 범위(시퀀스 마지막 단계, 효과 목록에는 없음): Rec.709 YCbCr로 루마 16~235, 색차 16~240
  legalize: [`void main() {
  vec4 s = T(vUv);
  vec3 c = s.rgb * 255.0;
  float y = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  float cb = (c.b - y) / 1.8556;
  float cr = (c.r - y) / 1.5748;
  float yl = 16.0 + y * 219.0 / 255.0;
  float cbl = clamp(cb * 224.0 / 255.0, -112.0, 112.0);
  float crl = clamp(cr * 224.0 / 255.0, -112.0, 112.0);
  float ry = yl; float rcb = cbl * 255.0 / 224.0; float rcr = crl * 255.0 / 224.0;
  vec3 o3 = vec3(ry + 1.5748 * rcr, ry - 0.1873 * rcb - 0.4681 * rcr, ry + 1.8556 * rcb);
  o = vec4(clamp(o3, 0.0, 255.0) / 255.0, s.a);
}`],
  flip: [`uniform float p_horizontal, p_vertical;
void main() { vec2 uv = vUv; if (p_horizontal > 0.5) uv.x = 1.0 - uv.x; if (p_vertical > 0.5) uv.y = 1.0 - uv.y; o = T(uv); }`],
};

/** 전환: uA = 나가는 화면, uB = 들어오는 화면(없으면 투명), uP = 진행률 0~1 */
export const TRANS_HEAD = `${HEAD}
uniform sampler2D uA;
uniform sampler2D uB;
uniform float uP;
vec4 A(vec2 uv) { return (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? vec4(0.0) : texture(uA, uv); }
vec4 B(vec2 uv) { return (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? vec4(0.0) : texture(uB, uv); }
vec4 over(vec4 top, vec4 bot) { float a = top.a + bot.a * (1.0 - top.a); return a > 0.0 ? vec4((top.rgb * top.a + bot.rgb * bot.a * (1.0 - top.a)) / a, a) : vec4(0.0); }
vec4 mixp(vec4 a, vec4 b, float t) { vec4 x = mix(vec4(a.rgb * a.a, a.a), vec4(b.rgb * b.a, b.a), t); return x.a > 0.0 ? vec4(x.rgb / x.a, x.a) : vec4(0.0); }
vec2 dirv(float d) { int i = int(d + 0.5); return i == 0 ? vec2(1.0, 0.0) : i == 1 ? vec2(-1.0, 0.0) : i == 2 ? vec2(0.0, -1.0) : vec2(0.0, 1.0); }
`;

export const TRANSITION_FRAG: Record<string, string> = {
  dissolve: `void main() { o = mixp(A(vUv), B(vUv), uP); }`,
  dipBlack: `void main() { vec4 k = vec4(0.0, 0.0, 0.0, 1.0); o = uP < 0.5 ? mixp(A(vUv), k, uP * 2.0) : mixp(k, B(vUv), uP * 2.0 - 1.0); }`,
  dipWhite: `void main() { vec4 k = vec4(1.0); o = uP < 0.5 ? mixp(A(vUv), k, uP * 2.0) : mixp(k, B(vUv), uP * 2.0 - 1.0); }`,
  wipe: `uniform float p_dir, p_softness;
void main() { vec2 d = dirv(p_dir); float x = dot(vUv - 0.5, d) + 0.5; float s = max(1.0, p_softness * uScale) / (abs(d.x) > 0.5 ? uSize.x : uSize.y);
  float k = 1.0 - smoothstep(uP * (1.0 + s) - s, uP * (1.0 + s), x); o = mixp(A(vUv), B(vUv), k); }`,
  push: `uniform float p_dir;
void main() { vec2 d = dirv(p_dir); vec2 a = vUv - d * uP; vec2 b = vUv + d * (1.0 - uP); o = over(B(b), A(a)); }`,
  slide: `uniform float p_dir;
void main() { vec2 d = dirv(p_dir); o = over(B(vUv + d * (1.0 - uP)), A(vUv)); }`,
  irisRound: `uniform float p_softness;
void main() { vec2 asp = vec2(uSize.x / uSize.y, 1.0); float r = length((vUv - 0.5) * asp); float R = uP * length(0.5 * asp) * 1.02;
  float s = max(1.0, p_softness * uScale) / uSize.y; o = mixp(A(vUv), B(vUv), 1.0 - smoothstep(R - s, R, r)); }`,
  irisBox: `void main() { vec2 d = abs(vUv - 0.5) * 2.0; float k = step(max(d.x, d.y), uP); o = mixp(A(vUv), B(vUv), k); }`,
  zoom: `void main() { vec2 c = vUv - 0.5; vec4 a = A(c / (1.0 + uP * 1.5) + 0.5); vec4 b = B(c * (1.0 + (1.0 - uP) * 0.5) + 0.5); o = mixp(a, b, smoothstep(0.2, 0.8, uP)); }`,
  blurDissolve: `uniform float p_radius;
void main() { float r = p_radius * uScale * sin(uP * PI); vec4 acc = vec4(0.0);
  for (int i = 0; i < 16; i++) { float a = float(i) / 16.0 * 2.0 * PI; vec2 off = vec2(cos(a), sin(a)) * r * (0.5 + 0.5 * float(i % 2)) / uSize;
    vec4 c = mixp(A(vUv + off), B(vUv + off), uP); acc += vec4(c.rgb * c.a, c.a); }
  acc /= 16.0; o = acc.a > 0.0 ? vec4(acc.rgb / acc.a, acc.a) : vec4(0.0); }`,
  glitchTrans: `void main() { float t = floor(uP * 12.0); float row = floor(vUv.y * 24.0); float r = rand(vec2(row, t));
  float sh = (r - 0.5) * 0.3 * sin(uP * PI); vec2 uv = vec2(vUv.x + sh, vUv.y); float k = step(r, uP);
  vec4 c = mixp(A(uv), B(uv), k); o = vec4(mixp(A(uv + vec2(0.01, 0.0)), B(uv + vec2(0.01, 0.0)), k).r, c.g, c.b, c.a); }`,
  turn3d: `uniform float p_dir;
vec2 persp(vec2 uv, float ang, bool horiz) { vec2 c = uv - 0.5; float ca = cos(ang); if (abs(ca) < 0.02) return vec2(-1.0);
  if (horiz) { float z = 1.0 + c.x * sin(ang) * 0.8; return vec2(c.x / ca, c.y * z) + 0.5; }
  float z = 1.0 + c.y * sin(ang) * 0.8; return vec2(c.x * z, c.y / ca) + 0.5; }
void main() { bool h = p_dir < 1.5; float s = (int(p_dir + 0.5) % 2 == 0) ? 1.0 : -1.0; float ang = uP * PI;
  if (uP < 0.5) { vec4 a = A(persp(vUv, ang * s, h)); o = vec4(a.rgb * (1.0 - uP), a.a); }
  else { vec4 b = B(persp(vUv, (ang - PI) * s, h)); o = vec4(b.rgb * uP, b.a); } }`,
};
