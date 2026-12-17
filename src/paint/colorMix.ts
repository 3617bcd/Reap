/** 화면 없이 색 섞기: #rgb · #rrggbb · rgb()/rgba() 글. 모르는 글은 검정으로 본다 */
export function parseColor(c: string): [number, number, number, number] {
  const s = c.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return [...m[1].split('').map((h) => parseInt(h + h, 16)), 1] as [number, number, number, number];
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s);
  if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16), m[2] ? parseInt(m[2], 16) / 255 : 1];
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/.exec(s);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined ? Number(m[4]) : 1];
  return [0, 0, 0, 1];
}

/** 두 색 섞기(t: 0 → a, 1 → b) */
export function mix(a: string, b: string, t: number): string {
  const pa = parseColor(a), pb = parseColor(b), k = Math.min(1, Math.max(0, t));
  const c = pa.map((v, i) => v + (pb[i] - v) * k);
  return `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${Math.round(c[3] * 1000) / 1000})`;
}
