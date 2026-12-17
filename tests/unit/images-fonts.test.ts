import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as gx from '@/model/graphics';
import * as fx from '@/model/clipfx';
import { clipStateAt } from '@/model/animate';
import { usedBy } from '@/model/usage';
import { WEB_FONTS, SYSTEM_FONTS, fontFiles, pickFace, webFont } from '@/engine/fontList';
import type { Asset, Clip, ImageLayer, Project, Sequence } from '@/model/types';

const img = (id: string, w: number, h: number): Asset => ({
  id, name: `${id}.svg`, kind: 'image', binId: null, label: 'none', importedAt: 0, fileName: `${id}.png`, fileRef: { type: 'opfs', path: `graphics/${id}.png` },
  info: { mime: 'image/png', sizeBytes: 1, lastModified: 0, container: 'image/png', timebase: 30, durationFrames: 150, durationSec: 5, width: w, height: h },
  meta: { description: '', scene: '', shot: '', note: '', custom: {} }, markers: [],
});

function setup(clips: Clip[], assets: Asset[] = []): { p: Project; s: Sequence } {
  const s: Sequence = {
    id: 's', name: 's', fps: 30, width: 1920, height: 1080, sampleRate: 48000,
    tracks: [{ id: 'v1', kind: 'video', name: 'V1', locked: false, hidden: false }], clips,
  };
  return { s, p: { schema: 3, id: 'p', name: 'p', createdAt: 0, updatedAt: 0, bins: [], assets, sequences: [s] } };
}

describe('D6 그림 레이어', () => {
  it('원본 크기로 놓고, 화면보다 크면 화면에 맞춘다', () => {
    const small = gx.newImageLayer(img('a', 400, 200), { width: 1920, height: 1080 });
    expect([small.kind, small.w, small.h, small.scale, small.x, small.y]).toEqual(['image', 400, 200, 100, 0, 0]);
    const big = gx.newImageLayer(img('b', 3840, 1080), { width: 1920, height: 1080 });
    expect(big.scale).toBe(50);
    expect(gx.layerBox(big)).toEqual({ w: 1920, h: 540 });
  });

  it('위치·회전·크기·불투명도 키프레임, 정렬', () => {
    const l = gx.newImageLayer(img('a', 400, 200), { width: 1920, height: 1080 });
    let { s } = setup([gx.graphicClip('v1', 0, 60, [l])]);
    const id = s.clips[0].id;
    expect(gx.GFX_NUM.image).toEqual(['x', 'y', 'rotation', 'scale', 'opacity']);
    s = fx.toggleAnimation(s, id, gx.gfxPath(l.id, 'scale'), 0)!;
    s = fx.setProp(s, id, gx.gfxPath(l.id, 'scale'), 200, 30)!;
    expect((clipStateAt(s.clips[0], 15).gfx![0] as ImageLayer).scale).toBe(150);
    s = gx.alignLayers(s, id, [l.id], 'right')!;
    expect((s.clips[0].source as { layers: ImageLayer[] }).layers[0].x).toBe(760);
  });

  it('그래픽 안 그림도 사용 자산으로 센다(내보내기 원본·사용 미디어 모으기)', () => {
    const a = img('a', 400, 200);
    const l = gx.newImageLayer(a, { width: 1920, height: 1080 });
    const { p } = setup([gx.graphicClip('v1', 100, 60, [gx.newTextLayer(), l])], [a]);
    expect(usedBy(p, ['s']).rootAssetIds).toEqual(['a']);
    expect(usedBy(p, ['s'], { seqId: 's', from: 0, to: 50 }).rootAssetIds).toEqual([]);
  });

  it('템플릿: 그림 레이어를 받아들이고, 놓을 때 자산 id를 새것으로 바꾼다. 그림은 변수가 아니다', () => {
    const a = img('a', 400, 200);
    const l = { ...gx.newImageLayer(a, { width: 1920, height: 1080 }), variable: '로고' };
    const c = gx.graphicClip('v1', 0, 90, [gx.newTextLayer({ variable: '제목' }), l]);
    const t = gx.makeTemplate(c, '로고 자막')!;
    const parsed = gx.parseTemplate(JSON.parse(JSON.stringify({ ...t, images: { a: { name: 'a.svg', w: 400, h: 200, data: 'data:image/png;base64,AA==' } } })))!;
    expect(parsed).not.toBeNull();
    expect(gx.templateImageIds(parsed)).toEqual(['a']);
    const placed = gx.clipFromTemplate(parsed, 'v1', 30, { a: 'new-a' });
    const layers = (placed.source as { layers: { kind: string; assetId?: string }[] }).layers;
    expect(layers.find((x) => x.kind === 'image')!.assetId).toBe('new-a');
    expect(gx.templateVars(layers as never).map((v) => v.name)).toEqual(['제목']);
    // 그림 레이어의 자산 id가 빠진 파일은 거절
    expect(gx.parseTemplate({ ...t, layers: [{ ...l, assetId: undefined }] })).toBeNull();
  });
});

describe('D7 글꼴 목록', () => {
  it('웹 글꼴 15개 이상(한글·영문), 시스템 글꼴 8개는 그대로', () => {
    expect(SYSTEM_FONTS).toHaveLength(8);
    expect(WEB_FONTS.length).toBeGreaterThanOrEqual(15);
    expect(WEB_FONTS.filter((f) => f.group === '한글').length).toBeGreaterThanOrEqual(8);
    expect(WEB_FONTS.filter((f) => f.group === '영문').length).toBeGreaterThanOrEqual(6);
    expect(new Set(WEB_FONTS.map((f) => f.family)).size).toBe(WEB_FONTS.length);
    expect(webFont('Noto Sans KR')?.id).toBe('noto-sans-kr');
    expect(webFont('serif')).toBeUndefined();
  });

  it('글꼴 파일이 설치된 패키지에 실제로 있다(앱이 /fonts/ 로 내준다)', () => {
    for (const f of WEB_FONTS) {
      const dir = path.join(__dirname, '..', '..', 'node_modules', '@fontsource', f.id);
      const uni = JSON.parse(fs.readFileSync(path.join(dir, 'unicode.json'), 'utf8')) as Record<string, string>;
      for (const bold of [false, true]) {
        const face = pickFace(f, bold, false);
        const files = fontFiles(f, face, uni);
        expect(files.length, f.id).toBeGreaterThan(0);
        for (const x of files) expect(fs.existsSync(path.join(dir, 'files', x.file)), x.file).toBe(true);
      }
    }
  });

  it('굵기·기울임은 있는 것 중 가까운 것', () => {
    const noto = webFont('Noto Sans KR')!;
    expect(pickFace(noto, true, false)).toEqual({ weight: 700, style: 'normal' });
    expect(pickFace(noto, false, true)).toEqual({ weight: 400, style: 'normal' });
    const bh = webFont('Black Han Sans')!;
    expect(pickFace(bh, true, false)).toEqual({ weight: 400, style: 'normal' });
    expect(pickFace(webFont('Roboto')!, false, true)).toEqual({ weight: 400, style: 'italic' });
  });
});
