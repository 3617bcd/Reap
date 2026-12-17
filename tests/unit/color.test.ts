import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyLut, channelMeans, curveTable, curveTexData, gridClips, identityCurves, lookOf, matchCurves, normalizeCurve, parseCube, CubeError,
} from '../../src/model/color';
import { analyze } from '../../src/engine/scopes';
import { applyLook, ensureGrade, setEffectData, setLegalize } from '../../src/model/clipfx';
import type { Clip, Sequence } from '../../src/model/types';

const fx = (n: string) => join(__dirname, '../fixtures', n);

function seq(): Sequence {
  const clip = (id: string, trackId: string, start: number): Clip => ({ id, trackId, name: id, source: { type: 'text', text: id, color: '#fff', size: 40 } as Clip['source'], start, duration: 30, srcIn: 0, speed: 1, reverse: false });
  return {
    id: 's', name: 's', fps: 30, width: 1920, height: 1080, sampleRate: 48000,
    tracks: [{ id: 'v1', kind: 'video', name: 'V1', locked: false, hidden: false }, { id: 'v2', kind: 'video', name: 'V2', locked: false, hidden: false }, { id: 'a1', kind: 'audio', name: 'A1', locked: false, hidden: false }] as Sequence['tracks'],
    clips: [clip('b', 'v1', 30), clip('a', 'v1', 0), clip('c', 'v2', 0), clip('x', 'a1', 0)],
  };
}

describe('G2 커브', () => {
  it('직선 커브는 그대로, 점을 지나고, 단조이며 0~1 안', () => {
    const id = curveTable([[0, 0], [1, 1]]);
    expect(Math.abs(id[128] - 128 / 255)).toBeLessThan(1e-6);
    const t = curveTable([[0, 0], [0.5, 0.75], [1, 1]]);
    expect(t[Math.round(0.5 * 255)]).toBeCloseTo(0.75, 2);
    for (let i = 1; i < 256; i++) expect(t[i]).toBeGreaterThanOrEqual(t[i - 1] - 1e-6);
    const s = curveTable([[0, 0], [0.2, 0.9], [0.3, 0.1], [1, 1]]);
    expect(Math.min(...s)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...s)).toBeLessThanOrEqual(1);
  });

  it('점 정리: 정렬·범위·양 끝 보강', () => {
    expect(normalizeCurve([[0.5, 2], [0.2, -1]])).toEqual([[0, 0], [0.2, 0], [0.5, 1], [1, 1]]);
  });

  it('셰이더 표: 채널 커브(전체 커브(x))', () => {
    const c = identityCurves();
    c.m = [[0, 0], [1, 0.5]];
    c.r = [[0, 1], [1, 1]];
    const d = curveTexData(c);
    expect(d[255 * 4 + 0]).toBe(255); // 빨강은 늘 1
    expect(d[255 * 4 + 1]).toBe(128); // 초록 = 전체 커브만
    expect(d[0 * 4 + 2]).toBe(0);
  });
});

describe('G6 .cube', () => {
  it('3D LUT 읽기: 크기·R이 가장 빠른 순서·삼선형 보간', () => {
    const l = parseCube(readFileSync(fx('swap-rb.cube'), 'utf8'), 'swap');
    expect(l.size).toBe(17);
    const out = applyLut(l, [1, 0.25, 0]);
    expect(out[0]).toBeCloseTo(0, 2);
    expect(out[1]).toBeCloseTo(0.25, 2);
    expect(out[2]).toBeCloseTo(1, 2);
  });

  it('DOMAIN과 주석·빈 줄을 처리한다', () => {
    const lines = ['# 주석', 'LUT_3D_SIZE 2', 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 2 2 2', ''];
    for (let i = 0; i < 8; i++) lines.push(`${i & 1} ${(i >> 1) & 1} ${(i >> 2) & 1}`);
    const l = parseCube(lines.join('\n'));
    expect(l.max).toEqual([2, 2, 2]);
    expect(applyLut(l, [1, 1, 1])[0]).toBeCloseTo(0.5, 2);
  });

  it('잘못된 파일은 이유와 함께 거절한다', () => {
    expect(() => parseCube(readFileSync(fx('bad.cube'), 'utf8'))).toThrow(CubeError);
    expect(() => parseCube('LUT_1D_SIZE 16\n')).toThrow(/1D/);
    expect(() => parseCube('0 0 0\n')).toThrow(/LUT_3D_SIZE/);
  });
});

describe('G4 색 맞춤', () => {
  it('히스토그램 맞추기 커브로 채널 평균 차이가 크게 준다', () => {
    const n = 4096;
    const a = new Uint8ClampedArray(n * 4);
    const b = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
      const v = (i * 37) % 256;
      a.set([v, (v * 3) % 256, 255 - v, 255], i * 4);
      b.set([Math.min(255, v * 1.1 + 30), Math.min(255, ((v * 3) % 256) * 0.9 + 5), (255 - v) * 0.6, 255], i * 4);
    }
    const before = channelMeans(a).map((x, i) => Math.abs(x - channelMeans(b)[i]));
    const c = matchCurves(a, b);
    const tabs = [curveTable(c.r), curveTable(c.g), curveTable(c.b)];
    const moved = new Uint8ClampedArray(a);
    for (let i = 0; i < moved.length; i += 4) for (let k = 0; k < 3; k++) moved[i + k] = Math.round(tabs[k][moved[i + k]] * 255);
    const after = channelMeans(moved).map((x, i) => Math.abs(x - channelMeans(b)[i]));
    expect(Math.max(...before)).toBeGreaterThan(20);
    expect(Math.max(...after)).toBeLessThan(4);
  });

  it('좁은 분포(130~230 → 85~150)도 분포 안에 점을 모아 맞춘다', () => {
    const n = 2000;
    const a = new Uint8ClampedArray(n * 4);
    const b = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
      const v = 130 + (i % 101);
      a.set([v, v, v, 255], i * 4);
      b.set([v * 0.65, v, v, 255], i * 4);
    }
    const c = matchCurves(a, b);
    const t = curveTable(c.r);
    let err = 0;
    for (let i = 0; i < n; i++) err = Math.max(err, Math.abs(t[a[i * 4]] * 255 - b[i * 4]));
    expect(err).toBeLessThan(3);
  });
});

describe('G5 스코프 계산', () => {
  it('회색 경사: 루마 범위·범위 밖 비율·무채색', () => {
    const w = 256; const h = 4;
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([x, x, x, 255], (y * w + x) * 4);
    const d = analyze(px, w, h);
    expect(d.stats.lumaLo).toBeLessThanOrEqual(3);
    expect(d.stats.lumaHi).toBeGreaterThanOrEqual(252);
    expect(d.stats.outOfRange).toBeGreaterThan(10);
    expect(d.stats.chroma).toBeLessThan(0.01);
    expect(d.hist[3].reduce((s, v) => s + v, 0)).toBe(w * h);
  });

  it('파랑: 벡터 각도가 Cb 쪽(파랑 영역), 평균 파랑 높음', () => {
    const px = new Uint8ClampedArray(64 * 4).fill(0);
    for (let i = 0; i < 64; i++) px.set([20, 40, 230, 255], i * 4);
    const d = analyze(px, 8, 8);
    expect(d.stats.mean[2]).toBeGreaterThan(200);
    expect(d.stats.hue > 330 || d.stats.hue < 30).toBe(true);
    expect(d.stats.chroma).toBeGreaterThan(0.3);
  });
});

describe('색 보정 편집 연산', () => {
  it('클립 그리드는 비디오 클립만 시작 순서로', () => {
    expect(gridClips(seq()).map((c) => c.id)).toEqual(['a', 'c', 'b']);
  });

  it('색 보정 붙이기는 한 번만, 자료 바꾸기·지우기, 룩 붙여넣기는 기존 보정을 바꾼다', () => {
    let s = ensureGrade(seq(), ['a', 'x'])!;
    expect(s.clips.find((c) => c.id === 'a')!.effects).toHaveLength(1);
    expect(s.clips.find((c) => c.id === 'x')!.effects).toBeUndefined();
    expect(ensureGrade(s, ['a'])).toBeNull();
    const ga = s.clips.find((c) => c.id === 'a')!.effects![0];
    s = setEffectData(s, 'a', ga.id, { curves: { ...identityCurves(), m: [[0, 0], [0.5, 0.8], [1, 1]] } })!;
    expect(setEffectData(s, 'a', ga.id, { curves: { ...identityCurves(), m: [[0, 0], [0.5, 0.8], [1, 1]] } })).toBeNull();
    s = { ...s, clips: s.clips.map((c) => (c.id === 'a' ? { ...c, keys: { [`fx.${ga.id}.exposure`]: [{ t: 0, v: 1, interp: 'linear' as const }] } } : c)) };
    const look = lookOf(s.clips.find((c) => c.id === 'a')!)!;
    s = ensureGrade(s, ['b'])!;
    s = applyLook(s, ['b', 'c'], look)!;
    for (const id of ['b', 'c']) {
      const c = s.clips.find((x) => x.id === id)!;
      expect(c.effects!.filter((e) => e.kind === 'grade')).toHaveLength(1);
      const e = c.effects![0];
      expect(e.data?.curves?.m[1]).toEqual([0.5, 0.8]);
      expect(c.keys?.[`fx.${e.id}.exposure`]?.[0].v).toBe(1);
    }
    s = setEffectData(s, 'a', ga.id, { curves: undefined })!;
    expect(s.clips.find((c) => c.id === 'a')!.effects![0].data).toBeUndefined();
  });

  it('방송 안전 범위 켜기·끄기', () => {
    const s = setLegalize(seq(), true)!;
    expect(s.legalize).toBe(true);
    expect(setLegalize(s, true)).toBeNull();
    expect(setLegalize(s, false)!.legalize).toBeUndefined();
  });
});
