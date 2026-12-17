import { describe, expect, it } from 'vitest';
import type { Asset, Clip, Project, Sequence } from '@/model/types';
import { makeTracks } from '@/model/project';
import {
  addAudioFx, applyAudioTransition, autoDuck, audibleTracks, dbToGain, dialogueRanges, duckKeys, fadeGain, gainToDb,
  removeAudioFx, ROLE_PRESETS, setMaster, setRole, setTrackMix, VOL_PATH,
} from '@/model/audio';
import { busPlan, mixPlan, sampleCurve, totalGainAt } from '@/engine/mix';
import { beatPeriod, envelope, findOffset, onsetCurve, planRemix } from '@/engine/analysis';
import { setProp, toggleAnimation } from '@/model/clipfx';
import { propValueAt } from '@/model/animate';

const FPS = 30;
function seq(): Sequence {
  return { id: 's', name: 's', fps: FPS, width: 1920, height: 1080, sampleRate: 48000, tracks: makeTracks(1, 3), clips: [] };
}
const A = (s: Sequence, i: number) => s.tracks.filter((t) => t.kind === 'audio')[i].id;
let n = 0;
const clip = (s: Sequence, start: number, duration: number, track = A(s, 0), extra: Partial<Clip> = {}): Clip =>
  ({ id: `c${++n}`, trackId: track, name: 'm', source: { type: 'asset', assetId: 'M' }, start, duration, srcIn: 300, speed: 1, reverse: false, ...extra });
const asset = { id: 'M', name: 'm', kind: 'audio', binId: null, label: 'none', importedAt: 0, fileName: 'm.wav', fileRef: { type: 'input' }, info: { container: 'wav', mime: 'audio/wav', sizeBytes: 1, lastModified: 0, timebase: 30, durationFrames: 3000, durationSec: 100 }, meta: { description: '', scene: '', shot: '', note: '', custom: {} }, markers: [] } as unknown as Asset;
const proj = (s: Sequence): Project => ({ schema: 3, id: 'p', name: 'p', createdAt: 0, updatedAt: 0, bins: [], sequences: [s], assets: [asset] });

describe('F2 크로스페이드 곡선', () => {
  it('일정 출력은 두 쪽 이득 제곱합이 1, 일정 이득은 합이 1, 끝점은 0과 1', () => {
    for (const x of [0, 0.1, 0.25, 0.5, 0.8, 1]) {
      expect(fadeGain('xfadePower', x) ** 2 + fadeGain('xfadePower', 1 - x) ** 2).toBeCloseTo(1, 6);
      expect(fadeGain('xfadeGain', x) + fadeGain('xfadeGain', 1 - x)).toBeCloseTo(1, 6);
    }
    for (const k of ['xfadePower', 'xfadeGain', 'xfadeExp']) { expect(fadeGain(k, 0)).toBeCloseTo(0, 3); expect(fadeGain(k, 1)).toBe(1); }
  });

  it('맞닿은 두 클립: 편집점 가운데 창에서 앞 클립은 손잡이까지 늘고 뒤 클립은 앞당겨 시작, 가운데 이득 0.707', () => {
    let s = seq();
    const a = clip(s, 0, 60); const b = clip(s, 60, 60);
    s = { ...s, clips: [a, b] };
    s = applyAudioTransition(s, [a.id], 'xfadePower', 30)!;
    const plan = mixPlan(proj(s), s);
    const pa = plan.segs.find((x) => x.seg.clip!.id === a.id)!;
    const pb = plan.segs.find((x) => x.seg.clip!.id === b.id)!;
    expect(pa.end).toBeCloseTo(2.5, 6); // 60 + 15 프레임
    expect(pb.start).toBeCloseTo(1.5, 6);
    expect(pb.srcStart).toBeCloseTo(10 - 0.5, 6); // srcIn 300프레임 = 10초, 0.5초 앞에서 읽기
    expect(pa.gain(2.0)).toBeCloseTo(Math.SQRT1_2, 3);
    expect(pb.gain(2.0)).toBeCloseTo(Math.SQRT1_2, 3);
    expect(pa.gain(1.4)).toBeCloseTo(1, 6);
    expect(pb.gain(2.6)).toBeCloseTo(1, 6);
    expect(pa.gain(2.49) ** 2 + pb.gain(2.49) ** 2).toBeCloseTo(1, 3);
  });

  it('혼자인 클립 끝 크로스페이드는 클립 안에서 0으로(투명으로 나가기)', () => {
    let s = seq();
    const a = clip(s, 0, 60);
    s = applyAudioTransition({ ...s, clips: [a] }, [a.id], 'xfadeGain', 30)!;
    const c = s.clips[0];
    expect(c.transIn?.kind).toBe('xfadeGain');
    expect(c.transOut?.kind).toBe('xfadeGain');
    const pa = mixPlan(proj(s), s).segs[0];
    expect(pa.start).toBe(0);
    expect(pa.end).toBe(2);
    expect(pa.gain(0)).toBeCloseTo(0, 6);
    expect(pa.gain(0.5)).toBeCloseTo(0.5, 6);
    expect(pa.gain(1.0)).toBeCloseTo(1, 6);
    expect(pa.gain(1.5)).toBeCloseTo(0.5, 6);
    expect(pa.gain(2)).toBeCloseTo(0, 6);
  });

  it('비디오 전환 id는 오디오 클립에 넣지 않는다', () => {
    const s = seq();
    const a = clip(s, 0, 60);
    expect(applyAudioTransition({ ...s, clips: [a] }, [a.id], 'dissolve', 30)).toBeNull();
  });
});

describe('F5 트랙 믹서·마스터', () => {
  it('음소거·솔로·볼륨·패닝·마스터가 버스 이득으로', () => {
    let s = seq();
    const [a1, a2, a3] = [A(s, 0), A(s, 1), A(s, 2)];
    s = setTrackMix(s, a1, { volume: -6 })!;
    s = setTrackMix(s, a2, { pan: -1 })!;
    let b = busPlan(s);
    expect(b.tracks.map((t) => t.audible)).toEqual([true, true, true]);
    expect(b.tracks[0].gain).toBeCloseTo(0.501, 3);
    expect(b.tracks[1].pan).toBe(-1);
    s = setTrackMix(s, a3, { hidden: true })!;
    expect([...audibleTracks(s)]).toEqual([a1, a2]);
    s = setTrackMix(s, a2, { solo: true })!;
    b = busPlan(s);
    expect(b.tracks.map((t) => t.gain)).toEqual([0, 1, 0]);
    s = setMaster(s, { mute: true })!;
    expect(busPlan(s).master.gain).toBe(0);
    s = setMaster(s, { mute: false, volume: -12 })!;
    expect(gainToDb(busPlan(s).master.gain)).toBeCloseTo(-12, 6);
    expect(setTrackMix(s, a2, { solo: true })).toBeNull();
  });

  it('음소거 트랙 구간도 계획에 남는다(재생 중 바로 다시 켜기). 최종 이득만 0', () => {
    let s = seq();
    const a = clip(s, 0, 30);
    s = setTrackMix({ ...s, clips: [a] }, A(s, 0), { hidden: true })!;
    const plan = mixPlan(proj(s), s);
    expect(plan.segs).toHaveLength(1);
    expect(totalGainAt(plan, plan.segs[0], 0.5)).toBe(0);
  });
});

describe('F1·F4 볼륨·패닝 키프레임', () => {
  it('오디오 클립에도 속성 값·키프레임이 붙고 계획 이득이 키를 따른다', () => {
    let s = seq();
    const a = clip(s, 30, 90);
    s = { ...s, clips: [a] };
    s = setProp(s, a.id, VOL_PATH, -6, 0)!;
    expect(s.clips[0].gain).toBe(-6);
    s = toggleAnimation(s, a.id, VOL_PATH, 0)!;
    s = setProp(s, a.id, VOL_PATH, -20, 60)!;
    const c = s.clips[0];
    expect(c.keys?.[VOL_PATH]?.map((k) => [k.t, k.v])).toEqual([[0, -6], [60, -20]]);
    expect(propValueAt(c, VOL_PATH, 30)).toBeCloseTo(-13, 6);
    const pa = mixPlan(proj(s), s).segs[0];
    expect(gainToDb(pa.gain(1 + 1))).toBeCloseTo(-13, 3); // 시퀀스 2초 = 클립 안 30프레임
    expect(pa.gainAnimated).toBe(true);
    s = setProp(s, a.id, 'au.pan', -0.5, 0)!;
    expect(mixPlan(proj(s), s).segs[0].pan(1.5)).toBe(-0.5);
  });

  it('곡선 표본: 고정이면 값 하나, 변하면 끝점 포함', () => {
    expect(sampleCurve(() => 0.5, 0, 2)).toHaveLength(1);
    const v = sampleCurve((t) => t, 0, 1, 100);
    expect(v.length).toBe(101);
    expect(v[100]).toBeCloseTo(1, 6);
  });
});

describe('F3 용도 태그', () => {
  it('대화 기본 설정: 저음 자르기·EQ·컴프레서, 지우면 태그만', () => {
    let s = seq();
    const a = clip(s, 0, 30);
    s = setRole({ ...s, clips: [a] }, [a.id], 'dialogue', true)!;
    expect(s.clips[0].role).toBe('dialogue');
    expect(s.clips[0].audioFx?.map((e) => e.kind)).toEqual(ROLE_PRESETS.dialogue.fx.map((f) => f.kind));
    expect(s.clips[0].audioFx?.[0].params.freq).toBe(80);
    s = setRole(s, [a.id], 'ambience', true)!;
    expect(s.clips[0].gain).toBe(-12);
    expect(s.clips[0].audioFx?.map((e) => e.kind)).toEqual(['lowpass']);
    s = setRole(s, [a.id], null, false)!;
    expect(s.clips[0].role).toBeUndefined();
  });

  it('효과 더하기·지우기(키프레임도 같이)', () => {
    let s = seq();
    const a = clip(s, 0, 30);
    s = addAudioFx({ ...s, clips: [a] }, [a.id], 'delay')!;
    const e = s.clips[0].audioFx![0];
    expect(e.params).toEqual({ time: 250, feedback: 35, mix: 30 });
    s = toggleAnimation(s, a.id, `afx.${e.id}.mix`, 0)!;
    expect(Object.keys(s.clips[0].keys!)).toEqual([`afx.${e.id}.mix`]);
    s = removeAudioFx(s, a.id, e.id)!;
    expect(s.clips[0].audioFx).toBeUndefined();
    expect(s.clips[0].keys).toBeUndefined();
    // 비디오 트랙 클립에는 오디오 효과를 넣지 않는다
    const v = clip(s, 0, 30, s.tracks[0].id);
    expect(addAudioFx({ ...s, clips: [v] }, [v.id], 'delay')).toBeNull();
  });
});

describe('F4 대화 따라 자동 낮추기', () => {
  it('대화 구간 앞뒤로 페이드 프레임만큼 내려가고 돌아온다. 가까운 구간은 낮춘 채로 잇는다', () => {
    const s = seq();
    const music = clip(s, 0, 300, A(s, 1));
    const ks = duckKeys(music, [{ from: 60, to: 120 }, { from: 125, to: 150 }, { from: 240, to: 270 }], { amount: 15, fade: 10 });
    expect(ks.map((k) => [k.t, k.v])).toEqual([[50, 0], [60, -15], [150, -15], [160, 0], [230, 0], [240, -15], [270, -15], [280, 0]]);
  });

  it('autoDuck: 대화 용도 클립(들리는 트랙)만 구간으로 쓰고 음악 클립에 볼륨 키를 단다', () => {
    let s = seq();
    const d1 = clip(s, 60, 60, A(s, 0), { role: 'dialogue' });
    const d2 = clip(s, 100, 50, A(s, 2), { role: 'dialogue' });
    const m = clip(s, 0, 300, A(s, 1), { role: 'music', gain: -6 });
    s = { ...s, clips: [d1, d2, m] };
    expect(dialogueRanges(s)).toEqual([{ from: 60, to: 150 }]);
    const r = autoDuck(s, [m.id], { amount: 12, fade: 6 })!;
    const ks = r.clips.find((c) => c.id === m.id)!.keys![VOL_PATH];
    expect(ks.map((k) => [k.t, k.v])).toEqual([[54, -6], [60, -18], [150, -18], [156, -6]]);
    const plan = mixPlan(proj(r), r);
    const pm = plan.segs.find((x) => x.seg.clip!.id === m.id)!;
    expect(gainToDb(pm.gain(3))).toBeCloseTo(-18, 3);
    expect(gainToDb(pm.gain(1))).toBeCloseTo(-6, 3);
    // 대화가 없으면 아무 것도 하지 않는다
    expect(autoDuck({ ...s, clips: [m] }, [m.id], { amount: 12, fade: 6 })).toBeNull();
  });
});

// ---------- 분석 ----------
function rng(seed: number) { return () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32) * 2 - 1; }
function bursts(sec: number, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const x = new Float32Array(Math.round(sec * sr));
  let pos = 0.1;
  while (pos < sec - 0.5) {
    const L = 0.08 + Math.abs(r()) * 0.5;
    const s0 = Math.round(pos * sr); const nn = Math.round(L * sr);
    const a = 0.1 + Math.abs(r()) * 0.3;
    for (let i = 0; i < nn && s0 + i < x.length; i++) x[s0 + i] += r() * a * Math.sin((Math.PI * i) / nn);
    pos += L + 0.05 + Math.abs(r()) * 0.45;
  }
  return x;
}

describe('F6 파형으로 맞추기', () => {
  it('외부 녹음(이득·잡음·고음 깎임)과 카메라 소리의 어긋남을 1프레임 안으로 찾는다', () => {
    const sr = 48000;
    const S = bursts(14, sr, 3);
    const noise = rng(99);
    for (const shift of [1.45, 0.3, 3.217]) {
      const cam = S.subarray(Math.round(3 * sr), Math.round(11 * sr));
      const ext = new Float32Array(Math.round(10 * sr));
      const off = Math.round((3 - shift) * sr);
      for (let i = 0; i < ext.length; i++) {
        let v = 0;
        for (let k = 0; k < 6; k++) v += S[off + i - k] ?? 0;
        ext[i] = (v / 6) * 0.5 + noise() * 0.01;
      }
      const r = findOffset({ channels: [cam], sampleRate: sr }, { channels: [ext, ext], sampleRate: sr });
      expect(Math.abs(r.offset - shift)).toBeLessThan(1 / 30);
      expect(r.score).toBeGreaterThan(0.3);
    }
  });

  it('관계없는 두 소리는 신뢰도가 낮다', () => {
    const sr = 16000;
    const r = findOffset({ channels: [bursts(8, sr, 1)], sampleRate: sr }, { channels: [bursts(8, sr, 2)], sampleRate: sr });
    expect(r.score).toBeLessThan(0.2);
  });
});

describe('F7 음악 길이 맞추기', () => {
  const sr = 16000;
  const music = (bpm: number, sec: number) => {
    const x = new Float32Array(sec * sr);
    const per = 60 / bpm;
    for (let b = 0; b * per < sec; b++) {
      const s0 = Math.round(b * per * sr);
      for (let i = 0; i < 0.15 * sr && s0 + i < x.length; i++) x[s0 + i] += Math.sin(2 * Math.PI * 80 * i / sr) * Math.exp(-i / (0.03 * sr)) * (b % 4 === 0 ? 0.8 : 0.5);
    }
    for (let i = 0; i < x.length; i++) x[i] += 0.05 * Math.sin(2 * Math.PI * 330 * i / sr);
    return x;
  };

  it('박자 길이를 찾는다(120·100 BPM)', () => {
    for (const bpm of [120, 100]) {
      const { env, rate } = envelope(music(bpm, 20), sr, 100);
      expect(60 / beatPeriod(onsetCurve(env), rate)).toBeCloseTo(bpm, -0.5);
    }
  });

  it('줄이기·늘이기 모두 길이는 정확히 목표, 이음매 두 점은 박자에 맞는다', () => {
    const x = music(120, 20);
    for (const target of [12, 15.5, 26]) {
      const p = planRemix([x], sr, target)!;
      expect(p).not.toBeNull();
      expect(p.a + (20 - p.b)).toBeCloseTo(target, 6);
      const onBeat = (t: number) => Math.abs(t / 0.5 - Math.round(t / 0.5)) * 0.5;
      expect(onBeat(p.a)).toBeLessThan(0.03);
      expect(p.bpm).toBeGreaterThan(115);
      expect(p.bpm).toBeLessThan(125);
      expect(p.a).toBeGreaterThanOrEqual(1);
      expect(p.b).toBeLessThanOrEqual(19);
    }
    expect(planRemix([x], sr, 45)).toBeNull();
  });
});

describe('단위', () => {
  it('dB ↔ 배율', () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
    expect(dbToGain(-120)).toBe(0);
    expect(gainToDb(0.5)).toBeCloseTo(-6.02, 2);
  });
});
