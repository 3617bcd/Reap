import { describe, expect, it } from 'vitest';
import * as gx from '@/model/graphics';
import * as fx from '@/model/clipfx';
import { clipStateAt } from '@/model/animate';
import { renderSegments } from '@/model/renderSegments';
import type { Clip, Project, Sequence } from '@/model/types';

function seqWith(clips: Clip[]): { p: Project; s: Sequence } {
  const s: Sequence = {
    id: 's', name: 's', fps: 30, width: 1920, height: 1080, sampleRate: 48000,
    tracks: [{ id: 'v1', kind: 'video', name: 'V1', locked: false, hidden: false }], clips,
  };
  return { s, p: { schema: 3, id: 'p', name: 'p', createdAt: 0, updatedAt: 0, bins: [], assets: [], sequences: [s] } };
}

describe('D1·D2·D3 그래픽 레이어', () => {
  it('레이어 값 키프레임(gfx 경로)·정렬·분배', () => {
    const t = gx.newTextLayer({ text: 'A' });
    const r = gx.newShapeLayer('rect', { w: 400, h: 200 });
    let { s } = seqWith([gx.graphicClip('v1', 0, 60, [t, r])]);
    const id = s.clips[0].id;
    s = fx.toggleAnimation(s, id, gx.gfxPath(r.id, 'x'), 0)!;
    s = fx.setProp(s, id, gx.gfxPath(r.id, 'x'), 600, 30)!;
    const at15 = clipStateAt(s.clips[0], 15).gfx!.find((l) => l.id === r.id)!;
    expect(at15.x).toBe(300);
    // 정렬(레이어 하나 = 화면 기준): 왼쪽 맞춤이면 x = -960 + 200, 키프레임은 지운다
    s = gx.alignLayers(s, id, [r.id], 'left')!;
    const rr = (s.clips[0].source as { layers: { id: string; x: number }[] }).layers.find((l) => l.id === r.id)!;
    expect(rr.x).toBe(-760);
    expect(s.clips[0].keys).toBeUndefined();
    s = gx.alignLayers(s, id, [r.id], 'bottom')!;
    expect((s.clips[0].source as { layers: { id: string; y: number }[] }).layers.find((l) => l.id === r.id)!.y).toBe(440);
    // 분배: 세 개 이상
    const a = gx.newShapeLayer('rect', { x: -500 });
    const b = gx.newShapeLayer('rect', { x: 100 });
    const c = gx.newShapeLayer('rect', { x: 500 });
    let q = seqWith([gx.graphicClip('v1', 0, 60, [a, b, c])]).s;
    q = gx.distributeLayers(q, q.clips[0].id, [a.id, b.id, c.id], 'x')!;
    expect((q.clips[0].source as { layers: { x: number }[] }).layers.map((l) => l.x)).toEqual([-500, 0, 500]);
  });

  it('D5 템플릿: 저장 → 파일 검사 → 클립 만들기(레이어 id·키 경로 새로)·변수', () => {
    const t = gx.newTextLayer({ text: '이름', variable: '이름' });
    const r = gx.newShapeLayer('rect', { variable: '바탕색' });
    let { s } = seqWith([gx.graphicClip('v1', 0, 90, [r, t])]);
    s = fx.toggleAnimation(s, s.clips[0].id, gx.gfxPath(t.id, 'opacity'), 0)!;
    const tpl = gx.makeTemplate(s.clips[0], '하단 자막')!;
    expect(gx.parseTemplate(JSON.parse(JSON.stringify(tpl)))).not.toBeNull();
    expect(gx.parseTemplate({ format: 'other' })).toBeNull();
    const c = gx.clipFromTemplate(tpl, 'v1', 100);
    const layers = (c.source as { layers: { id: string }[] }).layers;
    expect(layers.map((l) => l.id)).not.toContain(t.id);
    expect(Object.keys(c.keys!)).toEqual([gx.gfxPath(layers[1].id, 'opacity')]);
    expect(c.duration).toBe(90);
    expect(gx.templateVars(layers as never).map((v) => [v.name, v.kind])).toEqual([['바탕색', 'color'], ['이름', 'text']]);
  });
});

describe('E6 마스크', () => {
  it('마스크 값 키프레임·지문·화면 좌표 변환', () => {
    const clip: Clip = { id: 'a', trackId: 'v1', name: 'a', source: { type: 'text', text: 'a', size: 10, color: '#fff' }, start: 0, duration: 60, srcIn: 0, speed: 1, reverse: false };
    let { s, p } = seqWith([clip]);
    const before = renderSegments(p, s)[0].hash;
    const m = gx.newMask('rect');
    s = gx.addMask(s, 'a', m)!;
    s = fx.toggleAnimation(s, 'a', gx.maskPath(m.id, 'cx'), 0)!;
    s = fx.setProp(s, 'a', gx.maskPath(m.id, 'cx'), 0.9, 20)!;
    expect(clipStateAt(s.clips[0], 10).masks[0].cx).toBeCloseTo(0.7, 6);
    p = { ...p, sequences: [s] };
    expect(renderSegments(p, s)[0].hash).not.toBe(before);
    s = gx.removeMask(s, 'a', m.id)!;
    expect(s.clips[0].masks).toBeUndefined();
    expect(s.clips[0].keys).toBeUndefined();
    const map = gx.clipMapper({ w: 1280, h: 720 }, { width: 1920, height: 1080 }, { x: 100, y: -50, scale: 50, rotation: 30, anchorX: 0.5, anchorY: 0.5, cropL: 0, cropT: 0, cropR: 0, cropB: 0 });
    const q = map.toSeq(0.2, 0.7);
    const back = map.toSrc(q.x, q.y);
    expect(back.u).toBeCloseTo(0.2, 9);
    expect(back.v).toBeCloseTo(0.7, 9);
    expect(map.toSeq(0.5, 0.5)).toEqual({ x: 1060, y: 490 });
  });
});
