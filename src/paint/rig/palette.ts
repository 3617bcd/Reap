/**
 * 극장판 셀 풍 색: 부위마다 바탕·그림자(따뜻한 쪽은 붉게, 차가운 쪽은 푸르게 기운 어두운 색)·빛·선 색.
 * 사용자 색 하나에서 그림자·빛·선을 계산해 맞춘다.
 */
export interface Tone { base: string; shade: string; deep: string; light: string; line: string }

function hex(c: string): [number, number, number] {
  const m = c.replace('#', '');
  const v = m.length === 3 ? m.split('').map((x) => x + x).join('') : m;
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}
const toHex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

function rgb2hsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hsl2hex(h: number, s: number, l: number): string {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return toHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

/** 그림자는 색상을 보라·빨강 쪽으로 살짝 돌리고 채도를 올림(셀 애니메이션 관습) */
export function tone(base: string, o: { shadeDrop?: number; warm?: boolean; sat?: number } = {}): Tone {
  const [h, s, l] = rgb2hsl(...hex(base));
  const drop = o.shadeDrop ?? 0.16;
  const shift = o.warm === false ? 12 : -14;
  return {
    base,
    shade: hsl2hex(h + shift * 0.6, Math.min(1, (s * 1.08 + 0.04) * (o.sat ?? 1)), l - drop),
    deep: hsl2hex(h + shift, Math.min(1, (s * 1.12 + 0.06) * (o.sat ?? 1)), l - drop * 1.75),
    light: hsl2hex(h + 6, s * 0.95, l + 0.09),
    line: hsl2hex(h + shift, Math.min(1, s * 0.9 + 0.1), Math.max(0.07, l * 0.32)),
  };
}

export function mixHex(a: string, b: string, t: number): string {
  const x = hex(a), y = hex(b);
  return toHex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
}

export interface Palette {
  skin: Tone; robe: Tone; mantle: Tone; sash: Tone; trim: Tone; wrap: Tone; band: Tone; hair: Tone; staff: Tone; sandal: Tone;
  lining: string; eye: string; ink: string;
}

export interface Colors { skin?: string; robe?: string; mantle?: string; sash?: string; trim?: string; wrap?: string; band?: string; hair?: string; staff?: string; eyes?: string }

export function palette(c: Colors = {}): Palette {
  const mantle = c.mantle ?? '#4d6481';
  return {
    skin: tone(c.skin ?? '#c98a5e', { shadeDrop: 0.14, sat: 0.72 }),
    robe: tone(c.robe ?? '#8e5c3a', { shadeDrop: 0.13 }),
    mantle: tone(mantle, { shadeDrop: 0.12, warm: false }),
    sash: tone(c.sash ?? '#8f312b', { shadeDrop: 0.14 }),
    trim: tone(c.trim ?? '#d5ae63', { shadeDrop: 0.15 }),
    wrap: tone(c.wrap ?? '#e3d7bd', { shadeDrop: 0.13 }),
    band: tone(c.band ?? '#5b3b27', { shadeDrop: 0.1 }),
    hair: tone(c.hair ?? '#e9e6de', { shadeDrop: 0.15, warm: false }),
    staff: tone(c.staff ?? '#7a5332', { shadeDrop: 0.14 }),
    sandal: tone('#6e4a2e', { shadeDrop: 0.12 }),
    lining: mixHex(mantle, '#1a1410', 0.55),
    eye: c.eyes ?? '#3b2a1e',
    ink: '#24160f',
  };
}
