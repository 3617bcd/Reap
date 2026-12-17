import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Asset, Project, Transcript } from '@/model/types';
import { buildAnalysis, detectCuts, frameDiff, frameFeatures, recut, scenesOf, toLuma } from '@/ai/scenes';
import { parseQuery, searchProject, stripParticle } from '@/ai/search';
import { enhanceSpeech, encodeWav, fft, highpass, snrAgainst } from '@/ai/denoise';

const FIX = (n: string) => path.join(__dirname, '..', 'fixtures', n);

function gray64(file: string): Uint8Array[] {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', FIX(file), '-vf', 'scale=64:36,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 });
  const n = 64 * 36;
  return Array.from({ length: raw.length / n }, (_, i) => new Uint8Array(raw.buffer, raw.byteOffset + i * n, n));
}

function readWavMono(file: string): { rate: number; x: Float32Array } {
  const b = fs.readFileSync(FIX(file));
  const rate = b.readUInt32LE(24);
  const ch = b.readUInt16LE(22);
  let o = 12;
  while (b.toString('ascii', o, o + 4) !== 'data') o += 8 + b.readUInt32LE(o + 4);
  const n = b.readUInt32LE(o + 4) / 2 / ch;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = b.readInt16LE(o + 8 + i * 2 * ch) / 32768;
  return { rate, x };
}

const baseAsset = (over: Partial<Asset>): Asset => ({
  id: 'a', name: 'a.mp4', kind: 'video', binId: null, label: 'none', importedAt: 0, fileName: 'a.mp4', fileRef: { type: 'input' },
  info: { container: 'mp4', mime: 'video/mp4', sizeBytes: 1, lastModified: 0, timebase: 30, durationFrames: 360, durationSec: 12 },
  meta: { description: '', scene: '', shot: '', note: '', custom: {} }, markers: [], ...over,
});

describe('B9 장면 전환', () => {
  const frames = gray64('scenes.mp4');
  const d = frames.map((f, i) => (i ? frameDiff(frames[i - 1], f) : 0));

  it('시험 영상의 컷 3곳을 정확히 찾고, 빠른 팬·잡음 화면은 컷으로 보지 않는다', () => {
    expect(frames.length).toBe(360);
    expect(detectCuts(d)).toEqual([90, 165, 270]);
  });
  it('민감도: 낮추면 큰 컷만, 최소 길이 안의 겹친 컷은 하나', () => {
    expect(detectCuts(d, { sensitivity: 0, minFrames: 8 })).toEqual([90, 165, 270]);
    const spike = new Array(100).fill(1);
    spike[40] = 60; spike[43] = 80;
    expect(detectCuts(spike, { sensitivity: 50, minFrames: 8 })).toEqual([43]);
    expect(detectCuts(new Array(100).fill(12), { sensitivity: 100, minFrames: 8 })).toEqual([]);
  });
  it('장면 구간·분석 자료(움직임은 컷 프레임을 빼고 평균, 민감도 바꿔 다시 찾기)', () => {
    expect(scenesOf([90, 165, 270], 360)).toEqual([{ from: 0, to: 90 }, { from: 90, to: 165 }, { from: 165, to: 270 }, { from: 270, to: 360 }]);
    const feats = Array.from({ length: 24 }, (_, i) => ({ f: i * 15, b: 100, c: {} }));
    const an = buildAnalysis(30, d, feats);
    expect(an.cuts).toEqual([90, 165, 270]);
    expect(an.samples.length).toBe(24);
    const pan = an.samples.find((s) => s.f === 210)!;
    expect(pan.m).toBeGreaterThan(5);
    const cutSample = an.samples.find((s) => s.f === 90)!;
    expect(cutSample.m).toBeLessThan(20);
    expect(recut(an, { sensitivity: 50, minFrames: 8 })).toEqual([90, 165, 270]);
  });
  it('화면 특징: 색 이름·밝기', () => {
    const px = (r: number, g: number, b: number, n = 100) => { const a = new Uint8Array(n * 4); for (let i = 0; i < n; i++) a.set([r, g, b, 255], i * 4); return a; };
    expect(frameFeatures(px(200, 30, 20)).c).toEqual({ red: 1 });
    expect(frameFeatures(px(30, 60, 200)).c).toEqual({ blue: 1 });
    expect(frameFeatures(px(250, 250, 250)).b).toBeGreaterThan(240);
    expect(frameFeatures(px(5, 5, 5)).c).toEqual({ black: 1 });
    const mix = new Uint8Array([...px(200, 30, 20, 30), ...px(30, 200, 40, 70)]);
    expect(frameFeatures(mix).c).toEqual({ red: 0.3, green: 0.7 });
    expect(toLuma(px(255, 255, 255, 1))[0]).toBe(255);
  });
});

describe('A10 자연어 검색', () => {
  it('질의 나누기: 색·밝기·움직임·종류·조사 떼기·따옴표 구절', () => {
    expect(stripParticle('바다에서')).toBe('바다');
    const q = parseQuery('빨간색 화면에서 움직이는 영상');
    expect(q.visual.map((v) => v.type)).toEqual(['color', 'moving']);
    expect(q.kinds).toEqual(['video']);
    expect(q.words).toEqual([]);
    const q2 = parseQuery('"날씨가 좋네요" 인터뷰를 찾아줘');
    expect(q2.phrase).toBe('날씨가 좋네요');
    expect(q2.words).toEqual(['인터뷰']);
    expect(parseQuery('어두운 밤 사진').visual.map((v) => v.type)).toEqual(['dark', 'dark']);
  });

  const tr: Transcript = {
    rate: 16000, lang: 'ko', model: 't', createdAt: 0, speakers: ['A'],
    segments: [
      { id: 's1', speaker: 0, t0: 16000, t1: 48000, words: [{ text: '안녕하세요', t0: 16000, t1: 32000 }, { text: '여러분', t0: 32000, t1: 48000 }] },
      { id: 's2', speaker: 0, t0: 64000, t1: 112000, words: [{ text: '오늘은', t0: 64000, t1: 80000 }, { text: '바다에', t0: 80000, t1: 96000 }, { text: '갑니다', t0: 96000, t1: 112000 }] },
    ],
  };
  const sample = (f: number, b: number, m: number, c: Record<string, number>) => ({ f, b, m, c });
  const p: Project = {
    schema: 3, id: 'p', name: 'p', createdAt: 0, updatedAt: 0, sequences: [],
    bins: [{ id: 'b1', name: '바다 촬영', parentId: null }],
    assets: [
      baseAsset({ id: 'talk', name: 'talk.mp4', transcript: tr }),
      baseAsset({ id: 'red', name: 'red.png', kind: 'image', info: { ...baseAsset({}).info, durationFrames: 150 }, analysis: { v: 1, timebase: 30, frames: 1, d: [0], cuts: [], sensitivity: 50, samples: [sample(0, 80, 0, { red: 1 })] } }),
      baseAsset({ id: 'mix', name: 'beach.mp4', binId: 'b1', analysis: { v: 1, timebase: 30, frames: 120, d: [], cuts: [], sensitivity: 50, samples: [sample(0, 200, 0.5, { blue: 0.6, white: 0.3 }), sample(15, 205, 0.4, { blue: 0.6 }), sample(30, 40, 9, { black: 0.8 }), sample(45, 30, 10, { black: 0.9 })] } }),
    ],
  };
  it('대사 낱말 → 그 문장 시각(자산 프레임)', () => {
    const h = searchProject(p, '바다 이야기 하는 곳');
    const talk = h.find((x) => x.assetId === 'talk')!;
    expect(talk.from).toBe(150); // 80000/16000*30
    expect(talk.to).toBe(210);
    expect(talk.quote).toContain('바다에');
    // 빈 이름 "바다 촬영"으로 beach.mp4도 나온다
    expect(h.some((x) => x.assetId === 'mix')).toBe(true);
  });
  it('색·밝기·움직임 → 조건을 모두 만족하는 구간만', () => {
    const red = searchProject(p, '빨간 화면');
    expect(red[0].assetId).toBe('red');
    expect(red.some((x) => x.assetId === 'mix')).toBe(false);
    const darkMoving = searchProject(p, '어둡고 움직이는');
    expect(darkMoving.map((h) => [h.assetId, h.from, h.to])).toEqual([['mix', 30, 60]]); // 활용형("어둡고")도 알아본다
    const dm = searchProject(p, '어두운 움직이는 장면');
    expect(dm.length).toBe(1);
    expect([dm[0].assetId, dm[0].from, dm[0].to]).toEqual(['mix', 30, 60]);
    const bright = searchProject(p, '밝은 파란');
    expect([bright[0].assetId, bright[0].from, bright[0].to]).toEqual(['mix', 0, 30]);
  });
  it('종류 낱말만 → 그 종류 전체, 없는 말 → 빈 결과', () => {
    expect(searchProject(p, '사진').map((h) => h.assetId)).toEqual(['red']);
    expect(searchProject(p, '우주선')).toEqual([]);
  });
});

describe('F8 음성 향상', () => {
  it('FFT 왕복', () => {
    const re = Float32Array.from({ length: 64 }, (_, i) => Math.sin(i * 0.7) + (i % 5) * 0.1);
    const orig = re.slice();
    const im = new Float32Array(64);
    fft(re, im); fft(re, im, true);
    for (let i = 0; i < 64; i++) expect(re[i]).toBeCloseTo(orig[i], 4);
  });
  it('잡음 섞인 말(SNR 5 dB) → 잡음 바닥이 15 dB 넘게 내려가고 말소리는 남는다', () => {
    const clean = readWavMono('talk-clean.wav');
    const noisy = readWavMono('talk-noisy.wav');
    const [y] = enhanceSpeech([noisy.x], noisy.rate, { reduceDb: 20, highpass: true, presence: false, normalize: false });
    const win = noisy.rate / 50;
    const n = Math.floor(clean.x.length / win);
    const rms = (x: Float32Array, i: number) => { let s = 0; for (let k = i * win; k < (i + 1) * win; k++) s += x[k] * x[k]; return s / win; };
    let qIn = 0, qOut = 0, aIn = 0, aOut = 0, nq = 0, na = 0;
    for (let i = 0; i < n; i++) {
      const c = rms(clean.x, i);
      if (c < 1e-7) { qIn += rms(noisy.x, i); qOut += rms(y, i); nq++; }
      else if (c > 1e-3) { aIn += rms(noisy.x, i); aOut += rms(y, i); na++; }
    }
    const floorDrop = 10 * Math.log10(qIn / qOut);
    const speechDrop = 10 * Math.log10(aIn / aOut);
    expect(nq).toBeGreaterThan(50);
    expect(floorDrop).toBeGreaterThan(15);
    expect(speechDrop).toBeLessThan(4);
    const before = snrAgainst(clean.x, noisy.x);
    // 80 Hz 거르기의 위상 변화는 잡음이 아니므로 기준도 같은 필터를 지난 것으로 잰다
    const cleanHp = clean.x.slice();
    highpass(cleanHp, clean.rate);
    const after = snrAgainst(cleanHp, y);
    expect(after - before).toBeGreaterThan(6);
  });
  it('크기 맞추기·WAV', async () => {
    const x = Float32Array.from({ length: 48000 }, (_, i) => 0.01 * Math.sin(i / 10));
    const [y] = enhanceSpeech([x], 48000, { reduceDb: 6, highpass: false, presence: false, normalize: true });
    let pk = 0; for (const v of y) pk = Math.max(pk, Math.abs(v));
    expect(pk).toBeGreaterThan(0.08);
    expect(pk).toBeLessThanOrEqual(0.892);
    const wav = encodeWav([y, y], 48000);
    const b = Buffer.from(await wav.arrayBuffer());
    expect(b.toString('ascii', 0, 4)).toBe('RIFF');
    expect(b.readUInt16LE(22)).toBe(2);
    expect(b.length).toBe(44 + 48000 * 4);
  });
});

import * as mai from '@/model/ai';
import { makeCtx } from '@/model/timeline';
import { planLocal, prepare, TOOLS, toolSchemas, type AsstCtx } from '@/ai/assistant';
import { cutBackground, estimateCost, genReady, googleProvider, type GenConfig } from '@/ai/providers/generate';
import { mergePrefs } from '@/workspace/prefs';
import type { Sequence } from '@/model/types';

const proj = (assets: Asset[], sequences: Sequence[] = []): Project => ({ schema: 3, id: 'p', name: 'p', createdAt: 0, updatedAt: 0, bins: [], assets, sequences });
const seq = (clips: Sequence['clips']): Sequence => ({
  id: 's', name: 's', fps: 30, width: 1920, height: 1080, sampleRate: 48000,
  tracks: [{ id: 'v1', kind: 'video', name: 'V1', locked: false, hidden: false }, { id: 'a1', kind: 'audio', name: 'A1', locked: false, hidden: false }],
  clips, markers: [],
});
const clip = (id: string, track: string, start: number, duration: number, srcIn: number, linkId?: string): Sequence['clips'][number] => ({ id, trackId: track, name: 'x', source: { type: 'asset', assetId: 'a' }, start, duration, srcIn, speed: 1, reverse: false, linkId });

describe('B9 명령: 장면 전환으로 자르기·서브클립·마커', () => {
  const a = baseAsset({ info: { ...baseAsset({}).info, audioCodec: 'aac' } });
  it('클립 안의 컷만 시퀀스 프레임으로(원본 30~330을 시퀀스 100부터)', () => {
    const p = proj([a], [seq([clip('v', 'v1', 100, 300, 30, 'L'), clip('au', 'a1', 100, 300, 30, 'L')])]);
    const c = p.sequences[0].clips[0];
    expect(mai.cutsInClip(c, [10, 90, 165, 270, 340], makeCtx(p, p.sequences[0]))).toEqual([160, 235, 340]);
    const q = mai.splitClipsAtCuts('s', ['v'], () => [90, 165, 270]).run(p);
    const cs = q.sequences[0].clips;
    expect(cs.length).toBe(8);
    const v = cs.filter((x) => x.trackId === 'v1').sort((x, y) => x.start - y.start).map((x) => [x.start, x.duration, x.srcIn]);
    expect(v).toEqual([[100, 60, 30], [160, 75, 90], [235, 105, 165], [340, 60, 270]]);
    // 오디오 짝도 같은 곳에서, 조각끼리 새 링크
    const au = cs.filter((x) => x.trackId === 'a1').sort((x, y) => x.start - y.start);
    expect(au.map((x) => x.start)).toEqual([100, 160, 235, 340]);
    expect(new Set(cs.map((x) => x.linkId)).size).toBe(4);
  });
  it('서브클립·마커', () => {
    const p = proj([a]);
    const q = mai.subclipsFromCuts(a, [90, 165, 270]).run(p);
    const subs = q.assets.filter((x) => x.subclip);
    expect(subs.map((x) => [x.subclip!.inFrame, x.subclip!.outFrame])).toEqual([[0, 89], [90, 164], [165, 269], [270, 359]]);
    expect(subs[2].name).toBe('a.mp4 장면 3');
    const r = mai.markersFromCuts('a', [90, 165]).run(q);
    expect(r.assets[0].markers.map((m) => [m.frame, m.label])).toEqual([[90, '장면 2'], [165, '장면 3']]);
    expect(mai.markersFromCuts('a', [90, 165]).run(r).assets[0].markers.length).toBe(2);
  });
});

describe('J3 어시스턴트', () => {
  const assets = [
    baseAsset({ id: 'x1', name: 'sc01-wide.webm', importedAt: 3 }),
    baseAsset({ id: 'x2', name: 'sc01-close.mov', importedAt: 1 }),
    baseAsset({ id: 'x3', name: 'sc02-wide.mp4', importedAt: 2 }),
    baseAsset({ id: 'x4', name: 'music.wav', kind: 'audio', importedAt: 4 }),
  ];
  it('장면 번호 읽기·빈 정리(같은 이름 빈은 다시 씀)', () => {
    expect(mai.sceneFromName('S01_take2.mp4')).toBe(1);
    expect(mai.sceneFromName('scene_12-close.mov')).toBe(12);
    expect(mai.sceneFromName('장면3 와이드')).toBe(3);
    expect(mai.sceneFromName('music.wav')).toBe(null);
    const o = mai.organizeBins('scene');
    const p = proj(assets);
    expect(o.preview(p)).toEqual({ bins: { '장면 1': 2, '장면 2': 1 }, skipped: 1 });
    const q = o.cmd.run(p);
    expect(q.bins.map((b) => b.name)).toEqual(['장면 1', '장면 2']);
    expect(q.assets.find((x) => x.id === 'x2')!.binId).toBe(q.bins[0].id);
    expect(q.assets.find((x) => x.id === 'x4')!.binId).toBe(null);
    const q2 = mai.organizeBins('shot').cmd.run(q);
    expect(q2.bins.map((b) => b.name)).toEqual(['장면 1', '장면 2', '와이드', '클로즈업']);
  });
  it('규칙 계획: 말 → 도구 호출', () => {
    expect(planLocal('장면별로 빈 정리해줘')).toEqual([{ name: 'organize_bins', input: { by: 'scene' } }]);
    expect(planLocal('선택한 클립으로 스트링아웃 만들어줘')).toEqual([{ name: 'make_stringout', input: { source: 'selected', order: 'as_is' } }]);
    expect(planLocal('10초마다 마커 달아줘')).toEqual([{ name: 'add_markers', input: { mode: 'interval', seconds: 10 } }]);
    expect(planLocal('장면 전환마다 빨간 마커 추가')).toEqual([{ name: 'add_markers', input: { mode: 'scene_cuts', color: 'red' } }]);
    expect(planLocal('고른 클립을 장면 전환에서 잘라줘')).toEqual([{ name: 'split_scenes', input: { mode: 'cut' } }]);
    expect(planLocal('고른 클립으로 러프컷 만들어줘 2초 넘는 침묵 빼고')).toEqual([{ name: 'rough_cut', input: { source: 'selected', min_silence_sec: 2 } }]);
    expect(planLocal('파란 화면 찾아줘')).toEqual([{ name: 'find_media', input: { query: '파란 화면' } }]);
    expect(planLocal('장면별로 빈 정리하고 고른 클립으로 스트링아웃')).toHaveLength(2);
    expect(planLocal('오늘 날씨 어때')).toEqual([]);
  });
  it('여러 도구 → 명령 하나(되돌리기 한 번), 도구 형식은 JSON 스키마', async () => {
    const p = proj(assets);
    const ctx: AsstCtx = {
      project: p, selectedAssetIds: ['x3', 'x1'], selectedClipIds: [], activeSeqId: null, playhead: 0, currentBinId: null, preset: '1080p30', sampleRate: 48000,
      soundingOf: async () => null, analysisOf: async () => null,
    };
    const r = await prepare(planLocal('장면별로 빈 정리하고 고른 클립으로 스트링아웃'), ctx, 't');
    expect(r.outcomes.map((o) => o.tool)).toEqual(['organize_bins', 'make_stringout']);
    expect(r.outcomes[1].summary).toContain('sc02-wide.mp4 → sc01-wide.webm');
    const q = r.cmd!.run(p);
    expect(q.bins.length).toBe(2);
    expect(q.sequences.length).toBe(1);
    expect(q.sequences[0].clips.filter((c) => c.trackId === q.sequences[0].tracks[0].id).length).toBe(2);
    expect(toolSchemas().every((t) => t.input_schema.type === 'object')).toBe(true);
    expect(TOOLS.map((t) => t.name)).toEqual(['organize_bins', 'add_markers', 'make_stringout', 'rough_cut', 'find_media', 'split_scenes', 'make_animatic', 'list_shots', 'replace_shot']);
  });
  it('러프컷 구간: 짧은 틈은 잇고 앞뒤 여유', async () => {
    expect(mai.roughRanges([{ from: 10, to: 40 }, { from: 50, to: 90 }, { from: 200, to: 260 }], 300, 30, 5)).toEqual([{ from: 5, to: 95 }, { from: 195, to: 265 }]);
    const p = proj([assets[0]]);
    const ctx: AsstCtx = {
      project: p, selectedAssetIds: ['x1'], selectedClipIds: [], activeSeqId: null, playhead: 0, currentBinId: null, preset: '1080p30', sampleRate: 48000,
      soundingOf: async () => [{ from: 0, to: 60 }, { from: 150, to: 240 }], analysisOf: async () => null,
    };
    const r = await prepare([{ name: 'rough_cut', input: { source: 'selected', min_silence_sec: 1, pad_sec: 0 } }], ctx, 't');
    const s = r.cmd!.run(p).sequences[0];
    expect(s.clips.map((c) => [c.start, c.duration, c.srcIn])).toEqual([[0, 60, 0], [60, 90, 150]]);
    expect(r.outcomes[0].summary).toContain('침묵 7.0초');
  });
});

describe('J 생성 제공자', () => {
  const cfg: GenConfig = {
    keys: { google: '', elevenlabs: 'k' }, models: { video: 'v', image: 'i', sfx: 's', music: 'm' },
    prices: { videoPerSec: 0.15, imageEach: 0.02, sfxPerSec: 0.01, musicPerSec: 0.01 }, capUsd: 1, providers: { video: 'google', image: 'google', sfx: 'elevenlabs', music: 'elevenlabs' },
  };
  it('키 확인·비용 어림(영상은 4·6·8초로 올림, 상한)', () => {
    expect(genReady(cfg, 'video').ok).toBe(false);
    expect(genReady(cfg, 'video').why).toContain('Google');
    expect(genReady(cfg, 'sfx').ok).toBe(true);
    expect(googleProvider.actualSeconds({ kind: 'video', prompt: 'x', seconds: 5 })).toBe(6);
    expect(estimateCost(cfg, { kind: 'video', prompt: 'x', seconds: 2 })).toEqual({ usd: 0.6, seconds: 4, over: false });
    expect(estimateCost(cfg, { kind: 'video', prompt: 'x', seconds: 8 }).over).toBe(true);
    expect(estimateCost(cfg, { kind: 'image', prompt: 'x' }).usd).toBe(0.02);
    // 이미지 해상도: 1K 값 × 1.5(2K) · 2.25(4K)
    expect(estimateCost(cfg, { kind: 'image', prompt: 'x', size: '2K' }).usd).toBeCloseTo(0.03, 6);
    expect(estimateCost(cfg, { kind: 'image', prompt: 'x', size: '4K' }).usd).toBeCloseTo(0.045, 6);
  });
  it('Gemini 이미지: 글 + 참고 그림을 Interactions API로 보내고 output_image를 받는다 · Imagen 모델은 안내', async () => {
    const png = Buffer.from(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'blue.png'))).toString('base64');
    const sent: { url: string; body: any; key: string }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)), key: (init.headers as Record<string, string>)['x-goog-api-key'] });
      return new Response(JSON.stringify({ id: 'i', steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: '여기' }, { type: 'image', mime_type: 'image/png', data: png }] }] }), { status: 200 });
    }) as typeof fetch;
    try {
      const c = { ...cfg, keys: { google: 'g', elevenlabs: '' }, models: { ...cfg.models, image: 'gemini-3.1-flash-image' } };
      const ref = new Blob([Buffer.from(png, 'base64')], { type: 'image/png' });
      const r = await googleProvider.run({ kind: 'image', prompt: '같은 인물, 저녁 하늘', aspect: '16:9', size: '2K', refs: [ref] }, c, () => {});
      expect(r.ext).toBe('png');
      expect(r.blob.size).toBeGreaterThan(50);
      expect(sent[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
      expect(sent[0].key).toBe('g');
      expect(sent[0].body.model).toBe('gemini-3.1-flash-image');
      expect(sent[0].body.input.map((x: { type: string }) => x.type)).toEqual(['text', 'image']);
      expect(sent[0].body.input[1].data).toBe(png);
      expect(sent[0].body.response_format).toEqual({ type: 'image', mime_type: 'image/png', aspect_ratio: '16:9', image_size: '2K' });
      await expect(googleProvider.run({ kind: 'image', prompt: 'x' }, { ...c, models: { ...c.models, image: 'imagen-4.0-fast-generate-001' } }, () => {})).rejects.toThrow('종료');
      expect(sent.length).toBe(1);
    } finally {
      globalThis.fetch = real;
    }
  });
  it('예전 기본 이미지 모델(Imagen)을 저장한 설정은 새 기본값으로 옮긴다', () => {
    const p = mergePrefs({ gen: { imageModel: 'imagen-4.0-fast-generate-001', imageEach: 0.02, googleKey: 'k' } } as never);
    expect(p.gen).toMatchObject({ imageModel: 'gemini-3.1-flash-image', imageEach: 0.067, googleKey: 'k' });
    expect(mergePrefs({ gen: { imageModel: 'gemini-3-pro-image', imageEach: 0.134 } } as never).gen).toMatchObject({ imageModel: 'gemini-3-pro-image', imageEach: 0.134 });
  });
  it('스티커: 가장자리와 이어진 바탕만 지운다(가운데 같은 색 구멍은 남김)', () => {
    const w = 20, h = 20;
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inObj = x >= 5 && x < 15 && y >= 5 && y < 15;
      const hole = x >= 9 && x < 11 && y >= 9 && y < 11;
      const c = inObj && !hole ? [200, 30, 30] : [250, 250, 250];
      px.set([...c, 255], i);
    }
    const r = cutBackground(px, w, h);
    expect(r).toBeCloseTo((400 - 100) / 400, 2);
    expect(px[(0 * w + 0) * 4 + 3]).toBe(0);
    expect(px[(10 * w + 10) * 4 + 3]).toBe(255); // 구멍은 바탕과 이어지지 않아 남는다
    expect(px[(7 * w + 7) * 4 + 3]).toBe(255);
    expect(px[(5 * w + 7) * 4 + 3]).toBe(160); // 가장자리는 반투명
  });
});
