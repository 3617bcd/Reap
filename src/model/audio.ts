/**
 * M5 오디오 모델(순수 함수): 오디오 효과·크로스페이드 목록, 용도 태그 기본 설정,
 * 트랙 믹서·마스터, 오디오 클립 편집 연산, 자동 낮추기(더킹) 키 만들기.
 * 이름은 범용 음향 용어로 새로 지었다(원본 효과·패널 이름을 옮기지 않는다, REA 규칙).
 */
import type { AudioRole, Clip, Effect, Keyframe, MasterBus, Sequence, Track } from './types';
import type { EffectDef, ParamDef, TransitionDef } from './effects';
import { defaultParams } from './effects';
import { clipEnd, clipsOnTrack, isLocked, replaceClips, trackOf, tracksOf } from './timeline';
import { uid } from './uid';

const P = (key: string, label: string, min: number, max: number, def: number, unit?: string, step = 1): ParamDef => ({ key, label, min, max, def, unit, step });

/** F2 오디오 효과. 모든 매개변수는 숫자이고 키프레임으로 움직일 수 있다 */
export const AUDIO_EFFECTS: EffectDef[] = [
  { id: 'eq3', name: '3밴드 EQ', group: '오디오 효과', params: [P('low', '저음(200Hz)', -24, 24, 0, 'dB', 0.5), P('mid', '중음(1kHz)', -24, 24, 0, 'dB', 0.5), P('high', '고음(4kHz)', -24, 24, 0, 'dB', 0.5)] },
  { id: 'highpass', name: '저음 자르기', group: '오디오 효과', params: [P('freq', '기준 주파수', 20, 2000, 80, 'Hz')] },
  { id: 'lowpass', name: '고음 자르기', group: '오디오 효과', params: [P('freq', '기준 주파수', 200, 20000, 8000, 'Hz')] },
  { id: 'compressor', name: '컴프레서', group: '오디오 효과', params: [P('threshold', '문턱', -60, 0, -20, 'dB'), P('ratio', '비율', 1, 20, 4, ':1', 0.5), P('attack', '어택', 0, 200, 5, 'ms'), P('release', '릴리스', 10, 1000, 150, 'ms'), P('makeup', '보충 이득', 0, 24, 0, 'dB', 0.5)] },
  { id: 'reverb', name: '리버브', group: '오디오 효과', params: [P('mix', '섞기', 0, 100, 25, '%'), P('decay', '울림 길이', 0.2, 6, 1.8, '초', 0.1)] },
  { id: 'delay', name: '딜레이', group: '오디오 효과', params: [P('time', '시간', 10, 1000, 250, 'ms'), P('feedback', '되먹임', 0, 90, 35, '%'), P('mix', '섞기', 0, 100, 30, '%')] },
  { id: 'gain', name: '이득', group: '오디오 효과', params: [P('gain', '이득', -48, 24, 0, 'dB', 0.5)] },
];

/** F2 크로스페이드. 곡선만 다르다(편집점 가운데 또는 한쪽 페이드) */
export const AUDIO_TRANSITIONS: TransitionDef[] = [
  { id: 'xfadePower', name: '일정 출력 크로스페이드', params: [] },
  { id: 'xfadeGain', name: '일정 이득 크로스페이드', params: [] },
  { id: 'xfadeExp', name: '지수 페이드', params: [] },
];
export const DEFAULT_AUDIO_TRANSITION = 'xfadePower';

export const audioEffectDef = (id: string) => AUDIO_EFFECTS.find((e) => e.id === id);
export const audioTransitionDef = (id: string) => AUDIO_TRANSITIONS.find((e) => e.id === id);
export const isAudioTransition = (id: string) => !!audioTransitionDef(id);

export const VOL_PATH = 'au.vol';
export const PAN_PATH = 'au.pan';
export const afxPath = (effectId: string, param: string) => `afx.${effectId}.${param}`;

// ---------- 단위 ----------
export const dbToGain = (db: number) => (db <= -96 ? 0 : 10 ** (db / 20));
export const gainToDb = (g: number) => (g <= 0 ? -Infinity : 20 * Math.log10(g));

/**
 * 페이드 곡선: x = 0(시작) ~ 1(끝) 들어오는 쪽 이득. 나가는 쪽은 curve(1 - x).
 * 일정 출력은 두 이득의 제곱합이 1, 일정 이득은 합이 1.
 */
export function fadeGain(kind: string, x: number): number {
  const t = Math.min(1, Math.max(0, x));
  if (kind === 'xfadeGain') return t;
  if (kind === 'xfadeExp') return t <= 0 ? 0 : dbToGain(-60 * (1 - t));
  return Math.sin((t * Math.PI) / 2);
}

// ---------- F3 용도 ----------
export const ROLE_LABEL: Record<AudioRole, string> = { dialogue: '대화', music: '음악', sfx: '효과음', ambience: '주변음' };

/** 용도별 기본 설정: 클립 볼륨과 효과 묶음 */
export const ROLE_PRESETS: Record<AudioRole, { gain: number; fx: { kind: string; params?: Record<string, number> }[] }> = {
  dialogue: { gain: 0, fx: [{ kind: 'highpass', params: { freq: 80 } }, { kind: 'eq3', params: { low: -2, mid: 2, high: 3 } }, { kind: 'compressor', params: { threshold: -24, ratio: 3, attack: 5, release: 150, makeup: 4 } }] },
  music: { gain: -6, fx: [] },
  sfx: { gain: 0, fx: [{ kind: 'compressor', params: { threshold: -12, ratio: 2, attack: 2, release: 100, makeup: 0 } }] },
  ambience: { gain: -12, fx: [{ kind: 'lowpass', params: { freq: 9000 } }] },
};

// ---------- 편집 연산 ----------
const isAudioClip = (s: Sequence, c: Clip) => trackOf(s, c)?.kind === 'audio';

function editAudio(s: Sequence, ids: string[], fn: (c: Clip) => Clip | null): Sequence | null {
  const cs = s.clips.filter((c) => ids.includes(c.id) && isAudioClip(s, c) && !isLocked(s, c));
  const changed = cs.map(fn).filter((c): c is Clip => !!c);
  return changed.length ? replaceClips(s, changed) : null;
}

export function addAudioFx(s: Sequence, ids: string[], kind: string, params?: Record<string, number>): Sequence | null {
  const def = audioEffectDef(kind);
  if (!def) return null;
  return editAudio(s, ids, (c) => ({ ...c, audioFx: [...(c.audioFx ?? []), { id: uid(), kind, on: true, params: { ...defaultParams(def.params), ...(params ?? {}) } }] }));
}

const dropKeys = (c: Clip, prefix: string) => {
  if (!c.keys) return undefined;
  const k = Object.fromEntries(Object.entries(c.keys).filter(([p]) => !p.startsWith(prefix)));
  return Object.keys(k).length ? k : undefined;
};

export function removeAudioFx(s: Sequence, clipId: string, effectId: string): Sequence | null {
  return editAudio(s, [clipId], (c) => {
    if (!c.audioFx?.some((e) => e.id === effectId)) return null;
    const audioFx = c.audioFx.filter((e) => e.id !== effectId);
    return { ...c, audioFx: audioFx.length ? audioFx : undefined, keys: dropKeys(c, `afx.${effectId}.`) };
  });
}

export function toggleAudioFx(s: Sequence, clipId: string, effectId: string, on: boolean): Sequence | null {
  return editAudio(s, [clipId], (c) => (c.audioFx?.some((e) => e.id === effectId) ? { ...c, audioFx: c.audioFx.map((e) => (e.id === effectId ? { ...e, on } : e)) } : null));
}

export function moveAudioFx(s: Sequence, clipId: string, effectId: string, dir: -1 | 1): Sequence | null {
  return editAudio(s, [clipId], (c) => {
    const es = [...(c.audioFx ?? [])];
    const i = es.findIndex((e) => e.id === effectId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= es.length) return null;
    [es[i], es[j]] = [es[j], es[i]];
    return { ...c, audioFx: es };
  });
}

/** F3 용도 태그. withPreset이면 용도 기본 설정(볼륨·효과)을 덮어쓴다(효과 키프레임은 지운다) */
export function setRole(s: Sequence, ids: string[], role: AudioRole | null, withPreset: boolean): Sequence | null {
  return editAudio(s, ids, (c) => {
    const base: Clip = { ...c, role: role ?? undefined };
    if (!role || !withPreset) return base;
    const pre = ROLE_PRESETS[role];
    const audioFx: Effect[] = pre.fx.map((f) => ({ id: uid(), kind: f.kind, on: true, params: { ...defaultParams(audioEffectDef(f.kind)!.params), ...(f.params ?? {}) } }));
    return { ...base, gain: pre.gain || undefined, audioFx: audioFx.length ? audioFx : undefined, keys: dropKeys(c, 'afx.') };
  });
}

/** F5 트랙 믹서 값 */
export function setTrackMix(s: Sequence, trackId: string, patch: Partial<Pick<Track, 'volume' | 'pan' | 'solo' | 'hidden'>>): Sequence | null {
  const t = s.tracks.find((x) => x.id === trackId);
  if (!t || t.kind !== 'audio') return null;
  const n = { ...t, ...patch };
  if (n.volume === t.volume && n.pan === t.pan && n.solo === t.solo && n.hidden === t.hidden) return null;
  return { ...s, tracks: s.tracks.map((x) => (x.id === trackId ? n : x)) };
}

export const masterOf = (s: Sequence): MasterBus => s.master ?? { volume: 0, mute: false };

export function setMaster(s: Sequence, patch: Partial<MasterBus>): Sequence | null {
  const m = masterOf(s);
  const n = { ...m, ...patch };
  if (n.volume === m.volume && n.mute === m.mute) return null;
  return { ...s, master: n };
}

/** 솔로가 하나라도 켜져 있으면 솔로 트랙만, 아니면 음소거 아닌 트랙이 들린다 */
export function audibleTracks(s: Sequence): Set<string> {
  const au = tracksOf(s, 'audio');
  const solo = au.some((t) => t.solo);
  return new Set(au.filter((t) => !t.hidden && (!solo || t.solo)).map((t) => t.id));
}

/** E4와 같은 규칙으로 오디오 편집점(맞닿았으면 가운데, 아니면 한쪽)에 크로스페이드를 넣는다 */
export function applyAudioTransition(s: Sequence, ids: string[], kind: string, duration: number): Sequence | null {
  if (!isAudioTransition(kind)) return null;
  const want = new Map<string, { in?: boolean; out?: boolean }>();
  const mark = (id: string, side: 'in' | 'out') => want.set(id, { ...(want.get(id) ?? {}), [side]: true });
  for (const c of s.clips.filter((x) => ids.includes(x.id))) {
    if (!isAudioClip(s, c) || isLocked(s, c)) continue;
    mark(c.id, 'in');
    const next = clipsOnTrack(s, c.trackId).find((x) => x.start === clipEnd(c));
    if (next) mark(next.id, 'in'); else mark(c.id, 'out');
  }
  if (!want.size) return null;
  const spec = { kind, duration };
  return replaceClips(s, s.clips.filter((c) => want.has(c.id)).map((c) => ({
    ...c, ...(want.get(c.id)!.in ? { transIn: spec } : {}), ...(want.get(c.id)!.out ? { transOut: spec } : {}),
  })));
}

// ---------- F4 자동 낮추기 ----------
export interface DuckOptions { amount: number; fade: number }

/** 대화 구간(시퀀스 프레임, 겹치면 합친다) */
export function dialogueRanges(s: Sequence, exclude: Set<string> = new Set()): { from: number; to: number }[] {
  const audible = audibleTracks(s);
  const rs = s.clips
    .filter((c) => c.role === 'dialogue' && audible.has(c.trackId) && !exclude.has(c.id))
    .map((c) => ({ from: c.start, to: clipEnd(c) }))
    .sort((a, b) => a.from - b.from);
  const out: { from: number; to: number }[] = [];
  for (const r of rs) {
    const last = out[out.length - 1];
    if (last && r.from <= last.to) last.to = Math.max(last.to, r.to); else out.push({ ...r });
  }
  return out;
}

/**
 * 대화가 나오는 동안 대상 클립 볼륨을 amount dB 낮추는 키(클립 안 프레임).
 * 대화 시작 fade 프레임 전부터 내려가 대화 끝 fade 프레임 뒤에 원래 값으로 돌아온다. 구간이 가까우면 낮춘 채로 잇는다.
 */
export function duckKeys(c: Clip, ranges: { from: number; to: number }[], opt: DuckOptions): Keyframe[] {
  const base = c.gain ?? 0;
  const low = base - Math.abs(opt.amount);
  const f = Math.max(1, Math.round(opt.fade));
  const merged: { from: number; to: number }[] = [];
  for (const r of ranges) {
    const a = r.from - c.start;
    const b = r.to - c.start;
    if (b + f <= 0 || a - f >= c.duration) continue;
    const last = merged[merged.length - 1];
    if (last && a - f <= last.to + f) last.to = Math.max(last.to, b); else merged.push({ from: a, to: b });
  }
  if (!merged.length) return [];
  const keys: Keyframe[] = [];
  const put = (t: number, v: number) => {
    const tt = Math.max(0, Math.min(c.duration - 1, Math.round(t)));
    const i = keys.findIndex((k) => k.t === tt);
    if (i >= 0) keys[i] = { ...keys[i], v: Math.min(keys[i].v, v) }; else keys.push({ t: tt, v, interp: 'linear' });
  };
  for (const r of merged) {
    if (r.from - f > 0) put(r.from - f, base);
    put(Math.max(0, r.from), low);
    put(Math.min(c.duration - 1, r.to), low);
    if (r.to + f < c.duration - 1) put(r.to + f, base);
  }
  return keys.sort((a, b) => a.t - b.t);
}

/** 고른 클립(보통 음악)에 자동 낮추기 키를 단다. 고른 클립 자신은 대화 구간에서 뺀다 */
export function autoDuck(s: Sequence, ids: string[], opt: DuckOptions): Sequence | null {
  const ranges = dialogueRanges(s, new Set(ids));
  if (!ranges.length) return null;
  return editAudio(s, ids, (c) => {
    const ks = duckKeys(c, ranges, opt);
    if (!ks.length) return null;
    return { ...c, keys: { ...(c.keys ?? {}), [VOL_PATH]: ks } };
  });
}

/**
 * 두 프로젝트가 믹서 값(오디오 트랙 볼륨·패닝·솔로·음소거, 마스터)만 다른가.
 * 재생을 멈추지 않고 바로 반영해도 되는 변경인지 가른다(F5).
 */
export function onlyMixChanged(prev: { sequences: Sequence[]; assets: unknown }, next: { sequences: Sequence[]; assets: unknown }): boolean {
  if (prev.assets !== next.assets || prev.sequences.length !== next.sequences.length) return false;
  return next.sequences.every((s, i) => {
    const o = prev.sequences[i];
    if (o === s) return true;
    if (o.id !== s.id || o.clips !== s.clips || o.tracks.length !== s.tracks.length) return false;
    const { tracks: _a, master: _b, ...restO } = o;
    const { tracks: _c, master: _d, ...restS } = s;
    if (Object.keys(restO).length !== Object.keys(restS).length || Object.entries(restS).some(([k, v]) => (restO as Record<string, unknown>)[k] !== v)) return false;
    return s.tracks.every((t, j) => {
      const u = o.tracks[j];
      if (t === u) return true;
      if (t.kind !== 'audio' || t.id !== u.id) return false;
      const strip = ({ volume: _v, pan: _p, solo: _s, hidden: _h, ...r }: Track) => r;
      return JSON.stringify(strip(t)) === JSON.stringify(strip(u));
    });
  });
}
