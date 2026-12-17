import { describe, expect, it } from 'vitest';
import type { Asset, Clip, Project, Sequence } from '@/model/types';
import { makeTracks } from '@/model/project';
import { seqCmd, seqWorkRange, setSeqInOut } from '@/model/commands';
import { renderSegments, segmentsIn } from '@/model/renderSegments';
import { usedBy } from '@/model/usage';
import { outputFrameMap } from '@/export/encode';
import { toEdl, toFcpXml } from '@/export/interchange';
import { EXPORT_PRESETS, autoBitrate, normalizeSettings, placeRect, settingsFromPreset } from '@/export/settings';
import { crc32, makeZip, readZip } from '@/storage/zip';

const asset = (id: string, frames = 300): Asset => ({
  id, name: `${id}.mp4`, kind: 'video', binId: null, label: 'none', importedAt: 0, fileName: `${id}.mp4`, fileRef: { type: 'input' },
  info: { container: 'mp4', mime: 'video/mp4', sizeBytes: 1000, lastModified: 1, timebase: 30, durationFrames: frames, durationSec: frames / 30, width: 1920, height: 1080, audioCodec: 'aac' },
  meta: { description: '', scene: '', shot: '', note: '', custom: {} }, markers: [],
});

function setup() {
  const seq: Sequence = { id: 's1', name: 'main', fps: 30, width: 1920, height: 1080, sampleRate: 48000, tracks: makeTracks(2, 2), clips: [] };
  const v = (i: number) => seq.tracks.filter((t) => t.kind === 'video')[i].id;
  const a = (i: number) => seq.tracks.filter((t) => t.kind === 'audio')[i].id;
  const mk = (id: string, assetId: string, track: string, start: number, duration: number, srcIn: number, extra: Partial<Clip> = {}): Clip =>
    ({ id, trackId: track, name: assetId, source: { type: 'asset', assetId }, start, duration, srcIn, speed: 1, reverse: false, ...extra });
  seq.clips = [
    mk('c1', 'A', v(0), 0, 30, 0, { linkId: 'L1' }),
    mk('c1a', 'A', a(0), 0, 30, 0, { linkId: 'L1' }),
    mk('c2', 'B', v(0), 30, 15, 60, { speed: 2 }),
    mk('c3', 'A', v(1), 10, 20, 100),
  ];
  const p: Project = { schema: 3, id: 'p', name: 'p', createdAt: 0, updatedAt: 0, bins: [], sequences: [seq], assets: [asset('A'), asset('B'), asset('C')] };
  return { p, seq };
}

describe('H2 내보내기 설정·프레임 대응', () => {
  it('프리셋은 시퀀스 크기·짝수 크기·비트레이트를 정한다', () => {
    const { seq } = setup();
    const match = settingsFromPreset(EXPORT_PRESETS[0], { ...seq, width: 1921, height: 1081 });
    expect([match.width, match.height]).toEqual([1922, 1082]);
    expect(match.videoBitrate).toBe(autoBitrate(1922, 1082, 30));
    const v = settingsFromPreset(EXPORT_PRESETS.find((x) => x.id === 'vertical-1080')!, seq);
    expect([v.width, v.height, v.container, v.audioCodec]).toEqual([1080, 1920, 'mp4', 'aac']);
  });
  it('WebM으로 바꾸면 쓸 수 없는 코덱을 고친다', () => {
    const s = normalizeSettings({ ...settingsFromPreset(EXPORT_PRESETS[0], setup().seq), container: 'webm' });
    expect([s.videoCodec, s.audioCodec]).toEqual(['vp9', 'opus']);
  });
  it('맞춤·채움 사각형', () => {
    expect(placeRect(1920, 1080, 1080, 1920, 'fit')).toEqual({ x: 0, y: (1920 - 607.5) / 2, w: 1080, h: 607.5 });
    const fill = placeRect(1920, 1080, 1080, 1920, 'fill');
    expect(fill.h).toBe(1920);
    expect(fill.x).toBeCloseTo((1080 - 3413.333) / 2, 2);
  });
  it('출력 프레임 → 시퀀스 프레임: 같은 fps는 1:1, 60→30은 한 칸씩 건너뜀', () => {
    const m = outputFrameMap({ from: 300, to: 390 }, 30, 30);
    expect(m.count).toBe(90);
    expect([m.at(0), m.at(89)]).toEqual([300, 389]);
    const h = outputFrameMap({ from: 0, to: 120 }, 60, 30);
    expect(h.count).toBe(60);
    expect([h.at(0), h.at(1), h.at(59)]).toEqual([0, 2, 118]);
  });
});

describe('시퀀스 인·아웃', () => {
  it('지정·지우기와 작업 구간', () => {
    const { p, seq } = setup();
    expect(seqWorkRange(seq)).toEqual({ from: 0, to: 45 });
    let q = setSeqInOut('s1', { inFrame: 10 }).run(p);
    q = setSeqInOut('s1', { outFrame: 29 }).run(q);
    expect(seqWorkRange(q.sequences[0])).toEqual({ from: 10, to: 30 });
    // 아웃을 인보다 앞에 두면 인을 지운다
    q = setSeqInOut('s1', { outFrame: 5 }).run(q);
    expect([q.sequences[0].inFrame, q.sequences[0].outFrame]).toEqual([undefined, 5]);
    q = setSeqInOut('s1', { inFrame: null, outFrame: null }).run(q);
    expect(seqWorkRange(q.sequences[0])).toEqual({ from: 0, to: 45 });
  });
});

describe('H1 미리 렌더 구간', () => {
  it('비디오 클립 경계로 자르고 레이어 2개 이상·속도 변경은 무거운 구간', () => {
    const { p, seq } = setup();
    const segs = renderSegments(p, seq);
    expect(segs.map((s) => [s.from, s.to, s.layers, s.heavy])).toEqual([
      [0, 10, 1, false], [10, 30, 2, true], [30, 45, 1, true],
    ]);
    expect(segmentsIn(p, seq, 5, 35).map((s) => [s.from, s.to])).toEqual([[5, 10], [10, 30], [30, 35]]);
  });
  it('한 클립을 바꾸면 그 클립이 걸친 구간의 지문만 바뀐다', () => {
    const { p, seq } = setup();
    const before = renderSegments(p, seq).map((s) => s.hash);
    const q = seqCmd('s1', 't', (s) => ({ ...s, clips: s.clips.map((c) => (c.id === 'c3' ? { ...c, srcIn: 101 } : c)) })).run(p);
    const after = renderSegments(q, q.sequences[0]).map((s) => s.hash);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(after[2]).toBe(before[2]);
    // 오디오 클립만 바꾸면 화면 지문은 그대로
    const r = seqCmd('s1', 't', (s) => ({ ...s, clips: s.clips.map((c) => (c.id === 'c1a' ? { ...c, srcIn: 5 } : c)) })).run(p);
    expect(renderSegments(r, r.sequences[0]).map((s) => s.hash)).toEqual(before);
  });
});

describe('사용 자산', () => {
  it('구간 안 클립의 자산만, 서브클립은 부모까지', () => {
    const { p } = setup();
    expect(usedBy(p, ['s1']).rootAssetIds.sort()).toEqual(['A', 'B']);
    expect(usedBy(p, ['s1'], { seqId: 's1', from: 30, to: 45 }).rootAssetIds).toEqual(['B']);
    const sub = { ...asset('S'), subclip: { parentId: 'C', inFrame: 0, outFrame: 10 } };
    const q: Project = { ...p, assets: [...p.assets, sub], sequences: [{ ...p.sequences[0], clips: [...p.sequences[0].clips, { ...p.sequences[0].clips[0], id: 'x', source: { type: 'asset', assetId: 'S' } }] }] };
    expect(usedBy(q, ['s1']).rootAssetIds.sort()).toEqual(['A', 'B', 'C']);
  });
});

describe('H3 교환 형식', () => {
  it('EDL: V1 컷과 A1, 속도 클립은 M2 줄', () => {
    const { p, seq } = setup();
    const edl = toEdl(p, seq, { videoTrack: 0, audio: true }).split('\r\n');
    expect(edl[0]).toBe('TITLE: main');
    expect(edl).toContain('001  AX       V     C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00');
    expect(edl).toContain('002  AX       A     C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00');
    expect(edl).toContain('003  AX       V     C        00:00:02:00 00:00:02:15 00:00:01:00 00:00:01:15');
    expect(edl).toContain('M2   AX       060.0                00:00:02:00');
    expect(edl.filter((l) => /^\d{3} /.test(l))).toHaveLength(3); // V2 클립은 EDL에 없다
  });
  it('FCP XML: 트랙·클립 위치·속도 효과·파일은 한 번만 정의', () => {
    const { p, seq } = setup();
    const x = toFcpXml(p, seq);
    expect(x).toContain('<xmeml version="5">');
    expect(x.match(/<clipitem /g)).toHaveLength(4);
    expect(x.match(/<file id="file-1">/g)).toHaveLength(1);
    expect(x).toContain('<file id="file-1"/>');
    expect(x).toMatch(/<start>30<\/start>\s*<end>45<\/end>\s*<in>60<\/in>\s*<out>75<\/out>/);
    expect(x).toContain('<value>200</value>');
  });
});

describe('A1 ZIP(저장 방식)', () => {
  it('CRC32 기준값', () => {
    expect(crc32(new TextEncoder().encode('123456789')).toString(16)).toBe('cbf43926');
  });
  it('쓰고 다시 읽으면 같은 내용(한글 이름 포함)', async () => {
    const zip = await makeZip([
      { name: 'project.rea.json', data: new Blob(['{"a":1}']) },
      { name: 'media/인터뷰.wav', data: new Blob([new Uint8Array([1, 2, 3, 4, 5])]) },
    ]);
    const m = await readZip(zip);
    expect([...m.keys()]).toEqual(['project.rea.json', 'media/인터뷰.wav']);
    expect(await m.get('project.rea.json')!.text()).toBe('{"a":1}');
    expect([...new Uint8Array(await m.get('media/인터뷰.wav')!.arrayBuffer())]).toEqual([1, 2, 3, 4, 5]);
  });
});
