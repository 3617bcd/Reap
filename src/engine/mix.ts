/**
 * M5 소리 섞기 한 곳. 재생(`engine/player.ts`)과 내보내기(`export/audioMix.ts`)가 같은 계획·같은 그래프를 쓴다.
 * - mixPlan(순수): 시퀀스 → 구간별 이득·패닝·효과 매개변수 함수, 트랙·마스터 값
 * - buildMix(Web Audio): 계획을 AudioContext 또는 OfflineAudioContext 그래프로 만든다
 *   구간 → 클립 이득(볼륨 키·페이드) → 오디오 효과 → 클립 패닝 → 트랙 이득·패닝(솔로·음소거) → 마스터 → 출력
 */
import type { Project, Sequence } from '@/model/types';
import { audioSegments, transitionWindows, type AudioSegment } from '@/model/timeline';
import { valueAt } from '@/model/keyframes';
import { afxPath, audibleTracks, audioEffectDef, dbToGain, fadeGain, gainToDb, isAudioTransition, masterOf, PAN_PATH, VOL_PATH } from '@/model/audio';

export interface FxPlan { kind: string; params: (t: number) => Record<string, number>; animated: boolean }

export interface MixSeg {
  seg: AudioSegment;
  trackId: string;
  /** 크로스페이드 손잡이까지 늘린 소리 구간(시퀀스 초)과 그 시작의 원본 위치(초, 정방향 기준) */
  start: number;
  end: number;
  srcStart: number;
  /** 시각 t(시퀀스 초)의 클립 이득(배율: 볼륨 키 × 페이드 × 중첩 볼륨)·패닝 */
  gain: (t: number) => number;
  pan: (t: number) => number;
  gainAnimated: boolean;
  panAnimated: boolean;
  fx: FxPlan[];
}

export interface TrackMix { id: string; name: string; gain: number; pan: number; audible: boolean }
export interface MixPlan { segs: MixSeg[]; tracks: TrackMix[]; master: { gain: number } }

/** 트랙·마스터 값만(재생 중 믹서를 바로 반영할 때) */
export function busPlan(seq: Sequence): Pick<MixPlan, 'tracks' | 'master'> {
  const audible = audibleTracks(seq);
  const m = masterOf(seq);
  return {
    tracks: seq.tracks.filter((t) => t.kind === 'audio').map((t) => ({ id: t.id, name: t.name, gain: audible.has(t.id) ? dbToGain(t.volume ?? 0) : 0, pan: t.pan ?? 0, audible: audible.has(t.id) })),
    master: { gain: m.mute ? 0 : dbToGain(m.volume) },
  };
}

/** 구간 하나의 이득·패닝·크로스페이드 */
export function planSegment(seg: AudioSegment): MixSeg {
  const c = seg.clip;
  const fps = seg.fps ?? 30;
  const clipAt = seg.clipAt ?? seg.at;
  const extra = seg.extraDb ?? 0;
  let start = seg.at;
  let end = seg.at + seg.dur;
  let srcStart = seg.srcStart;
  const fades: { from: number; to: number; kind: string; dir: 1 | -1 }[] = [];
  // 크로스페이드: 구간이 클립 전체일 때만(중첩 시퀀스에서 잘린 구간은 늘리지 않는다)
  if (c && seg.seq && Math.abs(seg.at - clipAt) < 1e-9) {
    const toSec = (f: number) => clipAt + (f - c.start) / fps;
    for (const w of transitionWindows(seg.seq, c.trackId)) {
      if (!isAudioTransition(w.spec.kind) || (w.a !== c && w.b !== c)) continue;
      const from = toSec(w.from);
      const to = toSec(w.to);
      if (w.b === c) {
        fades.push({ from, to, kind: w.spec.kind, dir: 1 });
        if (w.a && !seg.reverse && from < start) {
          const back = Math.min(start - from, srcStart / seg.speed);
          start -= back;
          srcStart -= back * seg.speed;
        }
      } else {
        fades.push({ from, to, kind: w.spec.kind, dir: -1 });
        if (w.b && !seg.reverse && to > end) end = to;
      }
    }
  }
  const volKeys = c?.keys?.[VOL_PATH];
  const panKeys = c?.keys?.[PAN_PATH];
  const off = (t: number) => (t - clipAt) * fps;
  const gain = (t: number) => {
    let g = dbToGain(valueAt(volKeys, off(t), c?.gain ?? 0) + extra);
    for (const f of fades) {
      if (t < f.from || t > f.to) {
        // 페이드 구간 밖: 들어오는 쪽은 앞이 0, 나가는 쪽은 뒤가 0
        if (f.dir === 1 && t < f.from) g = 0;
        if (f.dir === -1 && t > f.to) g = 0;
        continue;
      }
      const x = (t - f.from) / Math.max(1e-6, f.to - f.from);
      g *= fadeGain(f.kind, f.dir === 1 ? x : 1 - x);
    }
    return g;
  };
  const pan = (t: number) => Math.max(-1, Math.min(1, valueAt(panKeys, off(t), c?.pan ?? 0)));
  const fx: FxPlan[] = (c?.audioFx ?? []).filter((e) => e.on && audioEffectDef(e.kind)).map((e) => {
    const def = audioEffectDef(e.kind)!;
    const animated = def.params.some((p) => c?.keys?.[afxPath(e.id, p.key)]?.length);
    return {
      kind: e.kind, animated,
      params: (t: number) => Object.fromEntries(def.params.map((p) => [p.key, valueAt(c?.keys?.[afxPath(e.id, p.key)], off(t), e.params[p.key] ?? p.def)])),
    };
  });
  return {
    seg, trackId: seg.trackId ?? '', start, end, srcStart, gain, pan, fx,
    gainAnimated: !!volKeys?.length || fades.length > 0, panAnimated: !!panKeys?.length,
  };
}

/** 시퀀스 소리 계획. window(초)가 있으면 그 구간에 닿는 것만(크로스페이드 손잡이 여유 2초) */
export function mixPlan(p: Project, seq: Sequence, window?: { from: number; to: number }): MixPlan {
  const segs = audioSegments(p, seq, 0, 0, window ? { from: window.from - 2, to: window.to + 2 } : undefined).map(planSegment);
  return { segs: window ? segs.filter((s) => s.end > window.from && s.start < window.to) : segs, ...busPlan(seq) };
}

/** 이득 곡선 표본(초당 rate개). 같은 값만 나오면 하나만 */
export function sampleCurve(f: (t: number) => number, t0: number, t1: number, rate = 200): Float32Array {
  const n = Math.max(2, Math.ceil((t1 - t0) * rate) + 1);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = f(t0 + ((t1 - t0) * i) / (n - 1));
  return out.every((v) => v === out[0]) ? out.subarray(0, 1) : out;
}

/** 시각 t의 최종 이득(클립 × 트랙 × 마스터, 패닝 전). 검산·미터 표시용 */
export function totalGainAt(plan: MixPlan, ms: MixSeg, t: number): number {
  const tr = plan.tracks.find((x) => x.id === ms.trackId);
  return ms.gain(t) * (tr?.gain ?? 0) * plan.master.gain;
}

// ---------------- Web Audio 그래프 ----------------

interface FxNode { input: AudioNode; output: AudioNode; set: (v: Record<string, number>) => [AudioParam, number][] }

const impulses = new Map<string, AudioBuffer>();
function impulse(c: BaseAudioContext, decay: number): AudioBuffer {
  const key = `${c.sampleRate}|${decay.toFixed(2)}`;
  let b = impulses.get(key);
  if (!b) {
    const len = Math.max(1, Math.round(c.sampleRate * decay));
    b = new AudioBuffer({ length: len, numberOfChannels: 2, sampleRate: c.sampleRate });
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32) * 2 - 1;
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = rnd() * Math.exp((-6.9 * i) / len) * 0.5;
    }
    impulses.set(key, b);
  }
  return b;
}

function makeFx(c: BaseAudioContext, kind: string, first: Record<string, number>): FxNode | null {
  const bq = (type: BiquadFilterType, freq: number, q = 0.707) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = freq; n.Q.value = q; return n; };
  if (kind === 'eq3') {
    const lo = bq('lowshelf', 200); const mid = bq('peaking', 1000, 0.9); const hi = bq('highshelf', 4000);
    lo.connect(mid); mid.connect(hi);
    return { input: lo, output: hi, set: (v) => [[lo.gain, v.low], [mid.gain, v.mid], [hi.gain, v.high]] };
  }
  if (kind === 'highpass' || kind === 'lowpass') {
    const f = bq(kind, first.freq);
    return { input: f, output: f, set: (v) => [[f.frequency, v.freq]] };
  }
  if (kind === 'compressor') {
    const k = c.createDynamicsCompressor(); k.knee.value = 6;
    const g = c.createGain(); k.connect(g);
    return { input: k, output: g, set: (v) => [[k.threshold, v.threshold], [k.ratio, v.ratio], [k.attack, v.attack / 1000], [k.release, v.release / 1000], [g.gain, dbToGain(v.makeup)]] };
  }
  if (kind === 'reverb') {
    const inp = c.createGain(); const out = c.createGain(); const dry = c.createGain(); const wet = c.createGain();
    const conv = c.createConvolver(); conv.buffer = impulse(c, first.decay);
    inp.connect(dry); dry.connect(out); inp.connect(conv); conv.connect(wet); wet.connect(out);
    return { input: inp, output: out, set: (v) => [[dry.gain, 1 - v.mix / 100], [wet.gain, (v.mix / 100) * 1.5]] };
  }
  if (kind === 'delay') {
    const inp = c.createGain(); const out = c.createGain(); const dry = c.createGain(); const wet = c.createGain(); const fb = c.createGain();
    const d = c.createDelay(2);
    inp.connect(dry); dry.connect(out); inp.connect(d); d.connect(wet); wet.connect(out); d.connect(fb); fb.connect(d);
    return { input: inp, output: out, set: (v) => [[d.delayTime, v.time / 1000], [fb.gain, v.feedback / 100], [dry.gain, 1 - v.mix / 100], [wet.gain, v.mix / 100]] };
  }
  if (kind === 'gain') {
    const g = c.createGain();
    return { input: g, output: g, set: (v) => [[g.gain, dbToGain(v.gain)]] };
  }
  return null;
}

/** AudioParam에 곡선을 단다. 값이 하나면 고정 */
function automate(param: AudioParam, values: Float32Array, at: number, dur: number) {
  if (values.length < 2 || dur <= 0.001) { param.value = values[0]; return; }
  param.value = values[0];
  param.setValueCurveAtTime(values, at, dur);
}

const reversedBufs = new WeakMap<AudioBuffer, AudioBuffer>();
function reverseOf(b: AudioBuffer): AudioBuffer {
  let r = reversedBufs.get(b);
  if (!r) {
    r = new AudioBuffer({ length: b.length, numberOfChannels: b.numberOfChannels, sampleRate: b.sampleRate });
    for (let i = 0; i < b.numberOfChannels; i++) r.copyToChannel(b.getChannelData(i).slice().reverse(), i);
    reversedBufs.set(b, r);
  }
  return r;
}

export interface MeterLevels { tracks: Record<string, number>; master: [number, number] }

export interface MixHandle {
  count: number;
  stop: () => void;
  /** 재생 중 믹서(트랙·마스터) 값 바로 반영 */
  update: (bus: Pick<MixPlan, 'tracks' | 'master'>) => void;
  /** 최근 피크(dBFS). 미터를 켠 경우만 */
  levels: () => MeterLevels;
}

const peakDb = (a: AnalyserNode, buf: Float32Array<ArrayBuffer>) => {
  a.getFloatTimeDomainData(buf);
  let m = 0;
  for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i]));
  return Math.max(-90, gainToDb(m));
};

/**
 * 계획을 그래프로 만든다. from(시퀀스 초)부터 소리를 when(컨텍스트 시각)에 맞춰 낸다.
 * getBuffer는 자산의 풀린 버퍼를 돌려준다.
 */
export function buildMix(c: BaseAudioContext, plan: MixPlan, from: number, when: number, getBuffer: (assetId: string) => AudioBuffer | null, opts: { meters?: boolean } = {}): MixHandle {
  const all: AudioNode[] = [];
  const sources: AudioBufferSourceNode[] = [];
  const master = c.createGain();
  master.gain.value = plan.master.gain;
  master.connect(c.destination);
  all.push(master);
  let mL: AnalyserNode | null = null;
  let mR: AnalyserNode | null = null;
  if (opts.meters) {
    const split = c.createChannelSplitter(2);
    mL = c.createAnalyser(); mR = c.createAnalyser();
    mL.fftSize = mR.fftSize = 1024;
    master.connect(split); split.connect(mL, 0); split.connect(mR, 1);
    all.push(split, mL, mR);
  }
  const buses = new Map<string, { g: GainNode; p: StereoPannerNode; a?: AnalyserNode }>();
  for (const t of plan.tracks) {
    const g = c.createGain(); g.gain.value = t.gain;
    const p = c.createStereoPanner(); p.pan.value = t.pan;
    g.connect(p); p.connect(master);
    let a: AnalyserNode | undefined;
    if (opts.meters) { a = c.createAnalyser(); a.fftSize = 1024; p.connect(a); all.push(a); }
    buses.set(t.id, { g, p, a });
    all.push(g, p);
  }
  for (const ms of plan.segs) {
    if (ms.end <= from) continue;
    const bus = buses.get(ms.trackId);
    const buf = getBuffer(ms.seg.assetId);
    if (!bus || !buf) continue;
    const s = ms.seg;
    const t0 = Math.max(from, ms.start);
    const inSeg = t0 - ms.start;
    const startAt = when + (t0 - from);
    const len = ms.end - t0;
    const node = c.createBufferSource();
    node.buffer = s.reverse ? reverseOf(buf) : buf;
    node.playbackRate.value = s.speed;
    const offset = s.reverse ? buf.duration - (s.srcStart + s.srcDur) + inSeg * s.speed : ms.srcStart + inSeg * s.speed;
    const g = c.createGain();
    automate(g.gain, sampleCurve(ms.gain, t0, ms.end), startAt, len);
    node.connect(g);
    let tail: AudioNode = g;
    for (const f of ms.fx) {
      const first = f.params(t0);
      const n = makeFx(c, f.kind, first);
      if (!n) continue;
      const pairs = n.set(first);
      if (f.animated) {
        pairs.forEach(([param], i) => automate(param, sampleCurve((t) => n.set(f.params(t))[i][1], t0, ms.end, 50), startAt, len));
      } else {
        for (const [param, v] of pairs) param.value = v;
      }
      tail.connect(n.input);
      tail = n.output;
      all.push(n.input, n.output);
    }
    if (ms.panAnimated || ms.pan(t0) !== 0) {
      const pn = c.createStereoPanner();
      automate(pn.pan, sampleCurve(ms.pan, t0, ms.end, 50), startAt, len);
      tail.connect(pn);
      tail = pn;
      all.push(pn);
    }
    tail.connect(bus.g);
    node.start(startAt, Math.max(0, offset), Math.max(0.001, len * s.speed));
    sources.push(node);
    all.push(g);
  }
  const tbuf = new Float32Array(1024);
  return {
    count: sources.length,
    stop: () => {
      for (const n of sources) { try { n.stop(); n.disconnect(); } catch { /* 이미 끝남 */ } }
      for (const n of all) { try { n.disconnect(); } catch { /* 이미 끊김 */ } }
    },
    update: (b) => {
      master.gain.value = b.master.gain;
      for (const t of b.tracks) {
        const x = buses.get(t.id);
        if (!x) continue;
        x.g.gain.value = t.gain;
        x.p.pan.value = t.pan;
      }
    },
    levels: () => ({
      tracks: Object.fromEntries([...buses].map(([id, b]) => [id, b.a ? peakDb(b.a, tbuf) : -90])),
      master: [mL ? peakDb(mL, tbuf) : -90, mR ? peakDb(mR, tbuf) : -90],
    }),
  };
}
