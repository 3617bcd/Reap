/**
 * G5 스코프 계산(순수 함수): 줄인 화면 화소(RGBA)에서 루마 파형·RGB 나란히 파형·벡터스코프·히스토그램과 요약 수치.
 * 루마·색차는 Rec.709 계수(G7: 작업 색 공간 = Rec.709/sRGB 화면). 범위 밖 = 루마 16 미만 또는 235 초과(8비트).
 */
export const WF_COLS = 128;
export const VEC = 128;

export interface ScopeData {
  w: number;
  /** 루마 파형: 열(WF_COLS) × 256칸 개수 */
  wave: Uint32Array;
  /** RGB 나란히 파형: 채널마다 열(WF_COLS) × 256칸 */
  parade: Uint32Array[];
  /** 벡터스코프 VEC×VEC 개수(가운데 = 무채색, 위쪽 = Cr+, 오른쪽 = Cb+) */
  vector: Uint32Array;
  /** 히스토그램 R·G·B·루마 256칸 */
  hist: Uint32Array[];
  stats: ScopeStats;
}

export interface ScopeStats {
  /** 루마 1%·99% 지점(0~255) */
  lumaLo: number;
  lumaHi: number;
  mean: [number, number, number];
  /** 평균 색차의 각도(도, Cb 축 0°에서 Cr 쪽으로)·크기(0~1, 최대 0.5) */
  hue: number;
  chroma: number;
  /** 루마가 16~235 밖인 화소 비율(%) */
  outOfRange: number;
  pixels: number;
}

export const luma709 = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export function analyze(px: Uint8ClampedArray | Uint8Array, w: number, h: number): ScopeData {
  const wave = new Uint32Array(WF_COLS * 256);
  const parade = [new Uint32Array(WF_COLS * 256), new Uint32Array(WF_COLS * 256), new Uint32Array(WF_COLS * 256)];
  const vector = new Uint32Array(VEC * VEC);
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let sr = 0; let sg = 0; let sb = 0; let scb = 0; let scr = 0; let out = 0; let n = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = px[i]; const g = px[i + 1]; const b = px[i + 2];
      const col = Math.min(WF_COLS - 1, Math.floor((x * WF_COLS) / w));
      const yl = luma709(r, g, b);
      const yi = Math.min(255, Math.round(yl));
      wave[col * 256 + yi]++;
      parade[0][col * 256 + r]++; parade[1][col * 256 + g]++; parade[2][col * 256 + b]++;
      hist[0][r]++; hist[1][g]++; hist[2][b]++; hist[3][yi]++;
      // Rec.709 색차(-0.5 ~ 0.5)
      const cb = (b - yl) / 255 / 1.8556;
      const cr = (r - yl) / 255 / 1.5748;
      const vx = Math.min(VEC - 1, Math.max(0, Math.round((cb + 0.5) * (VEC - 1))));
      const vy = Math.min(VEC - 1, Math.max(0, Math.round((0.5 - cr) * (VEC - 1))));
      vector[vy * VEC + vx]++;
      sr += r; sg += g; sb += b; scb += cb; scr += cr;
      if (yl < 15.5 || yl > 235.5) out++;
      n++;
    }
  }
  const pct = (q: number) => {
    const target = q * n;
    let acc = 0;
    for (let i = 0; i < 256; i++) { acc += hist[3][i]; if (acc >= target) return i; }
    return 255;
  };
  const mcb = n ? scb / n : 0;
  const mcr = n ? scr / n : 0;
  let hue = (Math.atan2(mcr, mcb) * 180) / Math.PI;
  if (hue < 0) hue += 360;
  return {
    w, wave, parade, vector, hist,
    stats: {
      lumaLo: pct(0.01), lumaHi: pct(0.99),
      mean: n ? [sr / n, sg / n, sb / n] : [0, 0, 0],
      hue, chroma: Math.hypot(mcb, mcr), outOfRange: n ? (out / n) * 100 : 0, pixels: n,
    },
  };
}
