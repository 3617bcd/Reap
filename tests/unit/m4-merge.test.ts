import { describe, expect, it } from 'vitest';
import { BUILTIN_TEMPLATES, clipFromTemplate, parseTemplate } from '@/model/graphics';
import { EFFECTS } from '@/model/effects';
import { EFFECT_PASSES } from '@/engine/shaders';

/** 12-10 두 M4 구현 통합분: 기본 템플릿·크기 맞춤, 효과 4개 */
describe('D5 기본 템플릿·크기 맞춤', () => {
  it('기본 템플릿 3종은 형식 검사를 통과하고 변수를 가진다', () => {
    expect(BUILTIN_TEMPLATES).toHaveLength(3);
    for (const t of BUILTIN_TEMPLATES) {
      expect(parseTemplate(JSON.parse(JSON.stringify(t)))).not.toBeNull();
      expect(t.layers.some((l) => l.variable)).toBe(true);
    }
  });
  it('720p·60fps 시퀀스에 놓으면 위치·크기·키 시간이 비례로 바뀐다', () => {
    const t = BUILTIN_TEMPLATES[0];
    const c = clipFromTemplate(t, 'v', 10, {}, { width: 1280, height: 720, fps: 60 });
    expect(c.duration).toBe(300);
    if (c.source.type !== 'graphic') throw new Error('graphic');
    const bar = c.source.layers[0];
    expect(bar.kind === 'shape' && bar.w).toBeCloseTo(760 * 2 / 3);
    expect(bar.x).toBeCloseTo(-420 * 2 / 3);
    const xKey = Object.entries(c.keys!).find(([k]) => k.endsWith('.x'))![1];
    expect(xKey.map((k) => k.t)).toEqual([0, 24]);
    expect(xKey[0].v).toBeCloseTo(-1400 * 2 / 3);
    // 같은 화면이면 그대로
    const same = clipFromTemplate(t, 'v', 0, {}, { width: 1920, height: 1080, fps: 30 });
    expect(same.duration).toBe(150);
  });
});

describe('E5 효과 통합', () => {
  it('효과 35개(M4 34 + M6 색 보정), 모든 효과에 셰이더가 있다', () => {
    expect(EFFECTS.length).toBe(35);
    for (const e of EFFECTS) expect(EFFECT_PASSES[e.id], e.id).toBeTruthy();
    for (const id of ['exposure', 'colorBalance', 'channelBlur', 'flip']) expect(EFFECTS.some((e) => e.id === id)).toBe(true);
  });
});
