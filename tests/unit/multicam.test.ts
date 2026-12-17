import { describe, expect, it } from 'vitest';
import type { Asset, Project } from '@/model/types';
import { createProject } from '@/model/project';
import {
  angleOf, angleStarts, applyAngleCuts, createMulticam, cutToAngle, flattenClip, multicamOf, setAngle, setAudioAngle,
} from '@/model/multicam';
import { audioSegments, clipEnd, tracksOf, videoLayersAt } from '@/model/timeline';
import { toEdl } from '@/export/interchange';

function cam(i: number, frames = 240): Asset {
  return {
    id: `cam${i}`, name: `cam${i}.mp4`, kind: 'video', binId: null, label: 'none', importedAt: 0, fileName: `cam${i}.mp4`, fileRef: { type: 'input' },
    info: { container: 'mp4', mime: 'video/mp4', sizeBytes: 1, lastModified: 0, timebase: 30, durationFrames: frames, durationSec: frames / 30, videoCodec: 'avc1', audioCodec: 'mp4a', width: 640, height: 360, fps: 30, sampleRate: 48000, channels: 1 },
    meta: { description: '', scene: '', shot: '', note: '', custom: {} }, markers: [],
  };
}

function setup(sync = [0, 0.5, 1.0, 1.5]) {
  const assets = [1, 2, 3, 4].map((i) => cam(i));
  let p: Project = { ...createProject('t'), assets };
  const cmd = createMulticam({ name: '인터뷰', assets, syncSec: sync, sync: 'audio', sampleRate: 48000, fallback: { fps: 30, width: 1920, height: 1080 } });
  p = cmd.run(p);
  const src = p.sequences.find((s) => s.id === cmd.ids.source)!;
  const edit = p.sequences.find((s) => s.id === cmd.ids.edit)!;
  return { p, src, edit, ids: cmd.ids };
}

describe('B8 멀티캠', () => {
  it('맞출 지점이 늦은 카메라일수록 앞에서 시작한다', () => {
    // 카메라 k가 같은 소리를 k*0.5초 늦게 담았다 = 0.5초씩 일찍 녹화를 시작했다
    expect(angleStarts([0, 0.5, 1.0, 1.5], 30)).toEqual([45, 30, 15, 0]);
    expect(angleStarts([2, 2, 2], 30)).toEqual([0, 0, 0]);
  });

  it('소스 시퀀스는 앵글마다 트랙 하나, 첫 앵글 소리만 들린다', () => {
    const { src, edit } = setup();
    expect(src.multicam!.angles.map((a) => a.assetId)).toEqual(['cam1', 'cam2', 'cam3', 'cam4']);
    expect(tracksOf(src, 'video')).toHaveLength(4);
    expect(tracksOf(src, 'audio').map((t) => t.hidden)).toEqual([false, true, true, true]);
    const starts = src.multicam!.angles.map((a) => src.clips.find((c) => c.trackId === a.video)!.start);
    expect(starts).toEqual([45, 30, 15, 0]);
    // 편집 시퀀스에 링크된 멀티캠 클립 두 개(비디오·오디오), 소스 시퀀스 전체 길이
    expect(edit.clips).toHaveLength(2);
    expect(edit.clips[0].duration).toBe(45 + 240);
    expect(edit.clips[0].linkId).toBe(edit.clips[1].linkId);
  });

  it('클립 앵글 = 그 앵글 트랙만 그린다(숨김 여부와 상관없이)', () => {
    const { p, src, edit } = setup();
    for (let k = 0; k < 4; k++) {
      const s2 = setAngle(edit, p, edit.clips[0].id, k) ?? edit;
      const q = { ...p, sequences: p.sequences.map((x) => (x.id === edit.id ? s2 : x)) };
      const l = videoLayersAt(q, s2, 100);
      expect(l).toHaveLength(1);
      expect(l[0].nested!.layers.map((x) => x.track.id)).toEqual([src.multicam!.angles[k].video]);
      // 소스 시퀀스 100프레임 = 앵글 k 원본 100 - start
      const st = [45, 30, 15, 0][k];
      expect(l[0].nested!.layers[0].srcFrame).toBe(100 - st);
    }
  });

  it('앵글 전환 4번 = 자르기 3번 + 첫 조각 앵글 바꾸기, 되돌리기 한 번에 사라질 명령 하나', () => {
    const { p, edit } = setup();
    const r = applyAngleCuts(edit, p, [{ frame: 0, angle: 1 }, { frame: 60, angle: 2 }, { frame: 120, angle: 3 }, { frame: 180, angle: 0 }])!;
    const v = r.clips.filter((c) => c.trackId === edit.clips[0].trackId).sort((a, b) => a.start - b.start);
    expect(v.map((c) => [c.start, clipEnd(c), angleOf(c)])).toEqual([[0, 60, 1], [60, 120, 2], [120, 180, 3], [180, 285, 0]]);
    // 소리도 같은 자리에서 잘린다(링크)
    const a = r.clips.filter((c) => c.trackId === edit.clips[1].trackId);
    expect(a).toHaveLength(4);
    // 같은 앵글을 다시 누르면 바뀌지 않는다
    expect(cutToAngle(r, p, 90, 2)).toBeNull();
  });

  it('소리는 들리는 앵글 하나만 나온다', () => {
    const { p, src, edit } = setup();
    const segs = audioSegments(p, edit);
    expect(new Set(segs.map((x) => x.assetId))).toEqual(new Set(['cam1']));
    const src2 = setAudioAngle(src, 2)!;
    const q = { ...p, sequences: p.sequences.map((x) => (x.id === src.id ? src2 : x)) };
    expect(new Set(audioSegments(q, edit).map((x) => x.assetId))).toEqual(new Set(['cam3']));
  });

  it('펼치기·EDL: 멀티캠 클립은 지금 앵글의 원본 위치로 적는다', () => {
    const { p, edit } = setup();
    const r = applyAngleCuts(edit, p, [{ frame: 60, angle: 3 }])!;
    const q = { ...p, sequences: p.sequences.map((x) => (x.id === edit.id ? r : x)) };
    const right = r.clips.find((c) => c.start === 60 && angleOf(c) === 3)!;
    const f = flattenClip(q, r, right)!;
    expect(f.source).toEqual({ type: 'asset', assetId: 'cam4' });
    expect(f.srcIn).toBe(60); // 앵글 4는 소스 시퀀스 0에서 시작
    const left = r.clips.find((c) => c.start === 0 && c.source.type === 'sequence' && c.source.angle === 0)!;
    expect(flattenClip(q, r, left)).toBeNull(); // 앵글 1은 45에서 시작 → 0~44는 원본 밖이라 펼치지 않는다
    const edl = toEdl(q, r);
    expect(edl).toContain('cam4.mp4');
    expect(multicamOf(q, right)).toBeTruthy();
  });
});

import { findOffset } from '@/engine/analysis';

describe('B8 소리로 맞추기 바탕(F6 findOffset)', () => {
  it('짧은 소리(8초)에서 뒤에 시작한 카메라를 기준으로 해도 어긋남이 순환 반사로 뒤집히지 않는다', () => {
    const sr = 16000;
    let s = 7;
    const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const master = new Float32Array(14 * sr);
    for (let t = 0.3; t < 13.8; t += 0.15 + rnd() * 0.75) {
      const i = Math.round(t * sr);
      for (let k = 0; k < 200; k++) master[i + k] += (rnd() * 2 - 1) * Math.exp(-k / 50) * 0.6;
    }
    const cam = (o: number) => ({ channels: [master.slice(Math.round(o * sr), Math.round((o + 8) * sr))], sampleRate: sr });
    // 카메라 4(1.5초 늦게 시작)를 기준으로 카메라 3(1.0초): 같은 소리가 3에서 0.5초 늦게 나온다
    const r = findOffset(cam(1.5), cam(1.0));
    expect(r.offset).toBeCloseTo(0.5, 1);
    expect(findOffset(cam(0), cam(1.5)).offset).toBeCloseTo(-1.5, 1);
  });
});
