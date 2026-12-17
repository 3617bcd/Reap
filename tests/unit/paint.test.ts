import { describe, expect, it } from 'vitest';
import { pathBounds, pickInArea, resample, rng, smoothPts, taperAt, toPts } from '@/paint/geom';

describe('직접 그리기: 계산', () => {
  it('씨앗 난수는 같은 씨앗이면 같은 순서, 0~1', () => {
    const a = rng(42), b = rng(42), c = rng(43);
    const xs = Array.from({ length: 50 }, () => a());
    expect(Array.from({ length: 50 }, () => b())).toEqual(xs);
    expect(c()).not.toBe(xs[0]);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
  });
  it('붓 점: 누름 기본 1, 숫자 아닌 점은 버림', () => {
    expect(toPts([[1, 2], [3, 4, 0.5], [NaN, 1], [5, 6, 3]])).toEqual([{ x: 1, y: 2, p: 1 }, { x: 3, y: 4, p: 0.5 }, { x: 5, y: 6, p: 1 }]);
  });
  it('곡선 다듬기는 처음·끝 점을 지나고, 고르게 나누면 간격이 같다', () => {
    const pts = toPts([[0, 0], [100, 50], [200, 0]]);
    const s = smoothPts(pts, 8);
    expect(s[0]).toEqual(pts[0]);
    expect(s[s.length - 1]).toEqual(pts[2]);
    expect(s.some((q) => Math.abs(q.x - 100) < 1 && Math.abs(q.y - 50) < 1)).toBe(true);
    const line = resample(toPts([[0, 0], [100, 0]]), 10);
    expect(line.length).toBe(11);
    expect(line.map((q) => Math.round(q.x))).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    expect(line[5].t).toBeCloseTo(0.5);
    expect(line[0].dir).toBe(0);
  });
  it('끝 가늘게: 가운데 1, 끝으로 갈수록 작다', () => {
    expect(taperAt(0.5, 0.2)).toBe(1);
    expect(taperAt(0.05, 0.2)).toBeCloseTo(0.25);
    expect(taperAt(0, 0.2)).toBe(0.08);
    expect(taperAt(0, 0)).toBe(1);
  });
  it('흩뿌리기 영역: 사각·타원·선 띠 안에 점', () => {
    const r = rng(1);
    for (let i = 0; i < 200; i++) {
      const a = pickInArea({ rect: [10, 20, 30, 40] }, r)!;
      expect(a.x >= 10 && a.x <= 40 && a.y >= 20 && a.y <= 60).toBe(true);
      const e = pickInArea({ ellipse: [100, 100, 50, 20] }, r)!;
      expect(((e.x - 100) / 50) ** 2 + ((e.y - 100) / 20) ** 2).toBeLessThanOrEqual(1.0001);
      const l = pickInArea({ line: [[0, 500], [1000, 500]], width: 40 }, r)!;
      expect(Math.abs(l.y - 500)).toBeLessThanOrEqual(20.0001);
    }
    // 패스 영역은 안쪽 판정 함수로
    const inside = (x: number, y: number) => x > 50 && y > 50;
    const p = pickInArea({ path: 'M0 0 L100 0 L100 100 Z' }, r, inside, pathBounds('M0 0 L100 0 L100 100 Z'))!;
    expect(inside(p.x, p.y)).toBe(true);
    expect(pathBounds('M10 20 L110 20 Q60 120 10 20 Z')).toEqual([10, 20, 100, 100]);
  });
});
