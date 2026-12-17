import { describe, expect, it } from 'vitest';
import type { Asset, Project } from '@/model/types';
import { createProject } from '@/model/project';
import * as an from '@/model/animatic';
import * as tl from '@/model/timeline';

const img = (id: string, w = 1920, h = 1080): Asset => ({
  id, name: `${id}.png`, kind: 'image', binId: null, label: 'none', importedAt: 1, fileName: `${id}.png`, fileRef: { type: 'opfs', path: id },
  info: { container: 'png', mime: 'image/png', sizeBytes: 1, lastModified: 1, timebase: 30, durationFrames: 150, durationSec: 5, width: w, height: h },
  meta: { description: '', scene: '', shot: '', note: '', custom: {} }, markers: [],
});
const vid = (id: string, frames: number, audio = true): Asset => ({
  ...img(id), name: `${id}.mp4`, kind: 'video', fileName: `${id}.mp4`,
  info: { container: 'mp4', mime: 'video/mp4', sizeBytes: 1, lastModified: 1, timebase: 30, durationFrames: frames, durationSec: frames / 30, width: 1920, height: 1080, fps: 30, videoCodec: 'avc1', audioCodec: audio ? 'mp4a' : undefined },
});
const OPT = { name: '애니메틱', fps: 30, width: 1920, height: 1080, sampleRate: 48000, defaultSeconds: 2 };

function base(): { p: Project; seqId: string } {
  const p0: Project = { ...createProject('p'), assets: [img('a'), img('b', 960, 540), img('c'), vid('long', 150), vid('short', 40, false)] };
  const { cmd, seqId } = an.makeAnimatic([
    { assetId: 'a', name: '오프닝', prompt: '새벽 도시, 드론 샷' },
    { assetId: 'b', seconds: 4, caption: '주인공이 문을 연다' },
    { assetId: 'long' }, // 그림이 아니면 건너뛴다
    { assetId: 'c', frames: 45 },
  ], OPT);
  return { p: cmd.run(p0), seqId };
}

describe('P4 (d) 애니메틱', () => {
  it('그림을 컷 길이만큼 V1에 잇고, 샷마다 마커·설명 글', () => {
    const { p, seqId } = base();
    const s = p.sequences.find((x) => x.id === seqId)!;
    expect(s.clips.map((c) => [c.start, c.duration, c.trackId === s.tracks[0].id])).toEqual([[0, 60, true], [60, 120, true], [180, 45, true]]);
    expect(s.markers!.map((m) => [m.frame, m.label, m.note])).toEqual([[0, '오프닝', '새벽 도시, 드론 샷'], [60, '샷 2', ''], [180, '샷 4', '']]);
    const g = s.clips[1].source;
    expect(g.type === 'graphic' && g.layers.map((l) => l.kind)).toEqual(['image', 'text']);
    // 작은 그림은 화면에 맞게 키운다(960 → 1920 = 200%)
    expect(g.type === 'graphic' && g.layers[0].kind === 'image' && g.layers[0].scale).toBe(200);
    expect(an.listShots(s).map((r) => [r.name, r.status, r.assetIds])).toEqual([['오프닝', 'board', ['a']], ['샷 2', 'board', ['b']], ['샷 4', 'board', ['c']]]);
  });

  it('긴 영상은 컷 길이로 잘리고 소리도 같은 자리에, 되돌리면 보드', () => {
    const { p, seqId } = base();
    const r = an.planReplace(p, seqId, '샷 2', p.assets.find((a) => a.id === 'long')!);
    expect(r.shortBy).toBe(0);
    const q = r.cmd!.run(p);
    const s = q.sequences.find((x) => x.id === seqId)!;
    const at = s.clips.filter((c) => c.start === 60).map((c) => [tl.trackOf(s, c)?.kind, c.duration, c.source.type]);
    expect(at).toEqual(expect.arrayContaining([['video', 120, 'asset'], ['audio', 120, 'asset']]));
    expect(s.clips.filter((c) => c.source.type === 'graphic')).toHaveLength(2);
    expect(an.listShots(s).map((r2) => [r2.name, r2.status, r2.start, r2.duration])).toEqual([['오프닝', 'board', 0, 60], ['샷 2', 'generated', 60, 120], ['샷 4', 'board', 180, 45]]);
    // 다음 샷은 그대로
    expect(s.clips.find((c) => c.start === 180)!.duration).toBe(45);
  });

  it('짧은 영상은 앞에 두고 남은 자리는 보드 그림이 이어진다(번호로도 찾음)', () => {
    const { p, seqId } = base();
    const r = an.planReplace(p, seqId, '2', p.assets.find((a) => a.id === 'short')!);
    expect(r.shortBy).toBe(80);
    expect(r.message).toContain('80프레임 짧아');
    const s = r.cmd!.run(p).sequences.find((x) => x.id === seqId)!;
    const shot = s.clips.filter((c) => c.shot?.name === '샷 2').map((c) => [c.source.type, c.start, c.duration, c.shot!.status]);
    expect(shot).toEqual(expect.arrayContaining([['asset', 60, 40, 'generated'], ['graphic', 100, 80, 'board']]));
    expect(an.listShots(s)[1]).toMatchObject({ start: 60, duration: 120, status: 'generated', assetIds: ['b', 'short'] });
  });

  it('그림으로 바꾸면 컷 길이를 채운다. 없는 샷·소리 자산은 거절', () => {
    const { p, seqId } = base();
    const r = an.planReplace(p, seqId, '오프닝', p.assets.find((a) => a.id === 'c')!);
    const s = r.cmd!.run(p).sequences.find((x) => x.id === seqId)!;
    expect(s.clips.filter((c) => c.start === 0).map((c) => [c.source.type, c.duration])).toEqual([['asset', 60]]);
    expect(an.planReplace(p, seqId, '없는 샷', p.assets[0]).cmd).toBeNull();
    expect(an.planReplace(p, seqId, '오프닝', { ...vid('x', 10), kind: 'audio' }).cmd).toBeNull();
  });
});
