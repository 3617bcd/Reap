import { describe, expect, it } from 'vitest';
import { parsePsd } from '@/media/psd';
import { svgTargetSize } from '@/media/rasterize';

/** 시험용 PSD 만들기: 합쳐진 그림(composite)만 쓴다. channels = 평면 배열(채널마다 w*h 바이트, 16비트면 값 0~255를 위 바이트로) */
function makePsd(o: { w: number; h: number; mode: 1 | 3 | 4; channels: number[][]; rle?: boolean; depth?: 8 | 16; psb?: boolean; layerSection?: number }) {
  const depth = o.depth ?? 8;
  const out: number[] = [];
  const u16 = (v: number) => out.push((v >> 8) & 255, v & 255);
  const u32 = (v: number) => out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  [0x38, 0x42, 0x50, 0x53].forEach((b) => out.push(b));
  u16(o.psb ? 2 : 1);
  for (let i = 0; i < 6; i++) out.push(0);
  u16(o.channels.length); u32(o.h); u32(o.w); u16(depth); u16(o.mode);
  u32(0); // 색 모드 데이터
  u32(4); out.push(1, 2, 3, 4); // 이미지 리소스(건너뛸 내용)
  const ls = o.layerSection ?? 0;
  if (o.psb) { u32(0); u32(ls); } else u32(ls);
  for (let i = 0; i < ls; i++) out.push(9);
  u16(o.rle ? 1 : 0);
  const row = (ch: number[], y: number) => {
    const r: number[] = [];
    for (let x = 0; x < o.w; x++) { const v = ch[y * o.w + x]; if (depth === 16) r.push(v, 0x5a); else r.push(v); }
    return r;
  };
  if (!o.rle) { for (const ch of o.channels) for (let y = 0; y < o.h; y++) out.push(...row(ch, y)); return new Uint8Array(out).buffer; }
  // PackBits: 같은 값 줄은 반복, 나머지는 그대로
  const pack = (r: number[]) => {
    const p: number[] = [];
    let i = 0;
    while (i < r.length) {
      let j = i;
      while (j + 1 < r.length && r[j + 1] === r[i] && j - i < 127) j++;
      if (j > i) { p.push((257 - (j - i + 1)) & 255, r[i]); i = j + 1; continue; }
      const s = i;
      while (i < r.length && (i + 1 >= r.length || r[i + 1] !== r[i]) && i - s < 128) i++;
      p.push(i - s - 1, ...r.slice(s, i));
    }
    return p;
  };
  const rows = o.channels.flatMap((ch) => Array.from({ length: o.h }, (_, y) => pack(row(ch, y))));
  for (const r of rows) (o.psb ? u32 : u16)(r.length);
  for (const r of rows) out.push(...r);
  return new Uint8Array(out).buffer;
}

const plane = (w: number, h: number, f: (x: number, y: number) => number) => Array.from({ length: w * h }, (_, i) => f(i % w, Math.floor(i / w)));
const px = (d: Uint8ClampedArray, w: number, x: number, y: number) => Array.from(d.slice((y * w + x) * 4, (y * w + x) * 4 + 4));

describe('D6 PSD 평면화(합쳐진 그림 읽기)', () => {
  const w = 6, h = 4;
  const R = plane(w, h, (x) => (x < 3 ? 255 : 0));
  const G = plane(w, h, () => 0);
  const B = plane(w, h, (x) => (x < 3 ? 0 : 255));

  it('RGB 압축 없음', () => {
    const r = parsePsd(makePsd({ w, h, mode: 3, channels: [R, G, B] }));
    expect([r.width, r.height]).toEqual([w, h]);
    expect(px(r.data, w, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(px(r.data, w, 5, 3)).toEqual([0, 0, 255, 255]);
  });

  it('RGBA RLE: 네 번째 채널은 투명도, 레이어 구역은 건너뛴다', () => {
    const A = plane(w, h, (x, y) => (y === 0 ? 0 : 255));
    const r = parsePsd(makePsd({ w, h, mode: 3, channels: [R, G, B, A], rle: true, layerSection: 7 }));
    expect(px(r.data, w, 1, 0)[3]).toBe(0);
    expect(px(r.data, w, 1, 2)).toEqual([255, 0, 0, 255]);
    expect(px(r.data, w, 4, 2)).toEqual([0, 0, 255, 255]);
  });

  it('회색조·16비트·PSB(큰 문서 형식)', () => {
    const K = plane(w, h, (x) => x * 40);
    const g = parsePsd(makePsd({ w, h, mode: 1, channels: [K], depth: 16, rle: true, psb: true }));
    expect(px(g.data, w, 2, 1)).toEqual([80, 80, 80, 255]);
  });

  it('CMYK: 저장 값은 반전(255 = 잉크 없음)이므로 흰색·빨강을 바로 읽는다', () => {
    const C = plane(w, h, (x) => (x < 3 ? 255 : 0));
    const M = plane(w, h, () => 255);
    const Y = plane(w, h, () => 255);
    const K = plane(w, h, () => 255);
    const r = parsePsd(makePsd({ w, h, mode: 4, channels: [C, M, Y, K] }));
    expect(px(r.data, w, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(px(r.data, w, 5, 0)).toEqual([0, 255, 255, 255]);
  });

  it('PSD가 아니거나 지원하지 않는 색 모드면 알기 쉬운 오류', () => {
    expect(() => parsePsd(new Uint8Array([1, 2, 3, 4]).buffer)).toThrow(/PSD/);
    const lab = makePsd({ w, h, mode: 3, channels: [R, G, B] });
    new DataView(lab).setUint16(24, 9); // Lab
    expect(() => parsePsd(lab)).toThrow(/색 모드/);
  });
});

describe('D6 SVG 래스터 크기', () => {
  it('width·height가 있으면 그대로, viewBox만 있으면 긴 변 1024, 둘 다 없으면 1024×1024', () => {
    expect(svgTargetSize('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"></svg>')).toEqual({ w: 400, h: 200 });
    expect(svgTargetSize('<svg viewBox="0 0 50 100"></svg>')).toEqual({ w: 512, h: 1024 });
    expect(svgTargetSize('<svg width="10cm" viewBox="0 0 300 150"></svg>')).toEqual({ w: 1024, h: 512 });
    expect(svgTargetSize('<svg></svg>')).toEqual({ w: 1024, h: 1024 });
    expect(svgTargetSize('<svg width="9000" height="100"></svg>')).toEqual({ w: 4096, h: 46 });
  });
});
