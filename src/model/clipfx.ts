/**
 * E1·E3·E4·E9 클립 효과 편집 연산(순수 함수, timeline.ts와 같은 규약: 새 Sequence 또는 null).
 */
import type { BlendMode, Clip, Effect, Keyframe, Sequence, TransitionSpec } from './types';
import { clipEnd, clipsOnTrack, isLocked, replaceClips, trackOf } from './timeline';
import { defaultParams, effectDef, fxPath, OPACITY_PATH } from './effects';
import { propValueAt, staticValue } from './animate';
import { setKey } from './keyframes';
import { defaultTransform } from './timeline';
import { uid } from './uid';
import { GRADE, gradeOf, type GradeData, type Look } from './color';

function editVideo(s: Sequence, ids: string[], fn: (c: Clip) => Clip | null): Sequence | null {
  const cs = s.clips.filter((c) => ids.includes(c.id) && trackOf(s, c)?.kind === 'video' && !isLocked(s, c));
  const changed = cs.map(fn).filter((c): c is Clip => !!c);
  return changed.length ? replaceClips(s, changed) : null;
}

/** 속성·키프레임·전환은 오디오 클립에도 쓴다(F4 볼륨·패닝 키, F2 크로스페이드) */
function editClip(s: Sequence, ids: string[], fn: (c: Clip) => Clip | null): Sequence | null {
  const cs = s.clips.filter((c) => ids.includes(c.id) && !isLocked(s, c));
  const changed = cs.map(fn).filter((c): c is Clip => !!c);
  return changed.length ? replaceClips(s, changed) : null;
}

const withKeys = (c: Clip, path: string, ks: Keyframe[] | undefined): Clip => {
  const keys = { ...(c.keys ?? {}) };
  if (ks?.length) keys[path] = ks; else delete keys[path];
  return { ...c, keys: Object.keys(keys).length ? keys : undefined };
};

// ---------- E1 효과 ----------
export function addEffect(s: Sequence, ids: string[], kind: string): Sequence | null {
  const def = effectDef(kind);
  if (!def) return null;
  return editVideo(s, ids, (c) => ({ ...c, effects: [...(c.effects ?? []), { id: uid(), kind, on: true, params: defaultParams(def.params) }] }));
}

export function removeEffect(s: Sequence, clipId: string, effectId: string): Sequence | null {
  return editVideo(s, [clipId], (c) => {
    if (!c.effects?.some((e) => e.id === effectId)) return null;
    const keys = c.keys ? Object.fromEntries(Object.entries(c.keys).filter(([k]) => !k.startsWith(`fx.${effectId}.`))) : undefined;
    const effects = c.effects.filter((e) => e.id !== effectId);
    return { ...c, effects: effects.length ? effects : undefined, keys: keys && Object.keys(keys).length ? keys : undefined };
  });
}

export function moveEffect(s: Sequence, clipId: string, effectId: string, dir: -1 | 1): Sequence | null {
  return editVideo(s, [clipId], (c) => {
    const es = [...(c.effects ?? [])];
    const i = es.findIndex((e) => e.id === effectId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= es.length) return null;
    [es[i], es[j]] = [es[j], es[i]];
    return { ...c, effects: es };
  });
}

export function toggleEffect(s: Sequence, clipId: string, effectId: string, on: boolean): Sequence | null {
  return editVideo(s, [clipId], (c) => ({ ...c, effects: c.effects?.map((e) => (e.id === effectId ? { ...e, on } : e)) }));
}

/** 효과 복사본(새 id). 키프레임도 따라간다 */
export interface FxClipboard { effects: Effect[]; keys: Record<string, Keyframe[]>; opacity?: number; blend?: BlendMode }

export function copyAttributes(c: Clip): FxClipboard {
  const keys: Record<string, Keyframe[]> = {};
  const effects = (c.effects ?? []).map((e) => {
    const id = uid();
    for (const [k, v] of Object.entries(c.keys ?? {})) if (k.startsWith(`fx.${e.id}.`)) keys[`fx.${id}.${k.split('.')[2]}`] = v;
    return { ...e, id };
  });
  if (c.keys?.[OPACITY_PATH]) keys[OPACITY_PATH] = c.keys[OPACITY_PATH];
  return { effects, keys, opacity: c.opacity, blend: c.blend };
}

/** 속성 붙여넣기: 효과는 뒤에 더하고 불투명도·혼합은 덮어쓴다 */
export function pasteAttributes(s: Sequence, ids: string[], clip: FxClipboard): Sequence | null {
  return editVideo(s, ids, (c) => {
    const map = new Map(clip.effects.map((e) => [e.id, uid()]));
    const effects = [...(c.effects ?? []), ...clip.effects.map((e) => ({ ...e, id: map.get(e.id)! }))];
    const keys = { ...(c.keys ?? {}) };
    for (const [k, v] of Object.entries(clip.keys)) {
      if (k === OPACITY_PATH) { keys[k] = v; continue; }
      const [, id, param] = k.split('.');
      keys[`fx.${map.get(id)}.${param}`] = v;
    }
    return { ...c, effects: effects.length ? effects : undefined, keys: Object.keys(keys).length ? keys : undefined, opacity: clip.opacity ?? c.opacity, blend: clip.blend ?? c.blend };
  });
}

export function removeAllEffects(s: Sequence, ids: string[]): Sequence | null {
  return editVideo(s, ids, (c) => (c.effects?.length ? { ...c, effects: undefined, keys: c.keys?.[OPACITY_PATH] || Object.keys(c.keys ?? {}).some((k) => k.startsWith('tf.')) ? Object.fromEntries(Object.entries(c.keys!).filter(([k]) => !k.startsWith('fx.'))) : undefined } : null));
}

// ---------- 속성 값·키프레임 (E2·E3) ----------
function setStatic(c: Clip, path: string, v: number): Clip {
  if (path === OPACITY_PATH) return { ...c, opacity: v };
  if (path === 'au.vol') return { ...c, gain: v || undefined };
  if (path === 'au.pan') return { ...c, pan: v || undefined };
  if (path.startsWith('afx.')) {
    const [, id, key] = path.split('.');
    return { ...c, audioFx: c.audioFx?.map((e) => (e.id === id ? { ...e, params: { ...e.params, [key]: v } } : e)) };
  }
  if (path.startsWith('tf.')) return { ...c, transform: { ...(c.transform ?? defaultTransform()), [path.slice(3)]: v } };
  if (path.startsWith('gfx.')) {
    const [, id, key] = path.split('.');
    if (c.source.type !== 'graphic') return c;
    return { ...c, source: { ...c.source, layers: c.source.layers.map((l) => (l.id === id ? ({ ...l, [key]: v } as typeof l) : l)) } };
  }
  if (path.startsWith('mask.')) {
    const [, id, key] = path.split('.');
    return { ...c, masks: c.masks?.map((m) => (m.id === id ? { ...m, [key]: v } : m)) };
  }
  const [, id, key] = path.split('.');
  return { ...c, effects: c.effects?.map((e) => (e.id === id ? { ...e, params: { ...e.params, [key]: v } } : e)) };
}

/** 값 바꾸기: 키프레임이 켜진 속성이면 시각 off에 키를 놓고, 아니면 기본값을 바꾼다 */
export function setProp(s: Sequence, clipId: string, path: string, v: number, off: number): Sequence | null {
  return editClip(s, [clipId], (c) => {
    if (c.keys?.[path]?.length) return withKeys(c, path, setKey(c.keys[path], Math.max(0, Math.min(c.duration - 1, Math.round(off))), v));
    return setStatic(c, path, v);
  });
}

/** 스톱워치: 켜면 지금 값으로 키 하나, 끄면 키를 지우고 지금 값을 기본값으로 */
export function toggleAnimation(s: Sequence, clipId: string, path: string, off: number): Sequence | null {
  return editClip(s, [clipId], (c) => {
    const v = propValueAt(c, path, off);
    if (c.keys?.[path]?.length) return setStatic(withKeys(c, path, undefined), path, v);
    return withKeys(c, path, [{ t: Math.max(0, Math.min(c.duration - 1, Math.round(off))), v, interp: 'linear' }]);
  });
}

/** 키 목록 통째로 바꾸기(키 편집 연산 결과를 넣는다) */
export function setKeys(s: Sequence, clipId: string, path: string, ks: Keyframe[] | null): Sequence | null {
  if (!ks) return null;
  return editClip(s, [clipId], (c) => withKeys(c, path, ks));
}

export function setBlend(s: Sequence, ids: string[], blend: BlendMode): Sequence | null {
  return editVideo(s, ids, (c) => ({ ...c, blend: blend === 'normal' ? undefined : blend }));
}

export { staticValue };

// ---------- E4 전환 ----------
/** 클립 한쪽 끝의 전환을 정하거나(spec) 지운다(null) */
export function setTransition(s: Sequence, clipId: string, side: 'in' | 'out', spec: TransitionSpec | null): Sequence | null {
  return editClip(s, [clipId], (c) => (side === 'in' ? { ...c, transIn: spec ?? undefined } : { ...c, transOut: spec ?? undefined }));
}

/**
 * 기본 전환 일괄 적용(E4): 고른 클립마다 앞쪽 편집점(앞 클립이 맞닿았으면 양쪽, 아니면 한쪽)과
 * 뒤쪽(맞닿은 다음 클립이 있으면 그 클립의 앞쪽 = 양쪽, 없으면 한쪽 나가기)에 넣는다.
 */
export function applyTransition(s: Sequence, ids: string[], kind: string, duration: number): Sequence | null {
  const want = new Map<string, { in?: boolean; out?: boolean }>();
  const mark = (id: string, side: 'in' | 'out') => want.set(id, { ...(want.get(id) ?? {}), [side]: true });
  for (const c of s.clips.filter((x) => ids.includes(x.id))) {
    if (trackOf(s, c)?.kind !== 'video' || isLocked(s, c)) continue;
    mark(c.id, 'in');
    const next = clipsOnTrack(s, c.trackId).find((x) => x.start === clipEnd(c));
    if (next) mark(next.id, 'in'); else mark(c.id, 'out');
  }
  if (!want.size) return null;
  const spec: TransitionSpec = { kind, duration };
  return replaceClips(s, s.clips.filter((c) => want.has(c.id)).map((c) => ({
    ...c,
    ...(want.get(c.id)!.in ? { transIn: spec } : {}),
    ...(want.get(c.id)!.out ? { transOut: spec } : {}),
  })));
}

/** 편집점 하나에 전환 놓기: 시각 at에서 맞닿은 두 클립(없으면 한쪽) */
export function transitionAtCut(s: Sequence, trackId: string, at: number, kind: string, duration: number): Sequence | null {
  const cs = clipsOnTrack(s, trackId);
  const b = cs.find((c) => c.start === at);
  const a = cs.find((c) => clipEnd(c) === at);
  if (b) return setTransition(s, b.id, 'in', { kind, duration });
  if (a) return setTransition(s, a.id, 'out', { kind, duration });
  return null;
}

export { fxPath };

// ---------- M6 색 보정 ----------

/** G2 고른 클립에 색 보정이 없으면 하나 붙인다(있으면 그대로) */
export function ensureGrade(s: Sequence, ids: string[]): Sequence | null {
  const def = effectDef(GRADE)!;
  return editVideo(s, ids, (c) => (gradeOf(c) ? null : { ...c, effects: [...(c.effects ?? []), { id: uid(), kind: GRADE, on: true, params: defaultParams(def.params) }] }));
}

/** 커브·LUT 자료 바꾸기(patch의 undefined 값은 지운다) */
export function setEffectData(s: Sequence, clipId: string, effectId: string, patch: Partial<GradeData>): Sequence | null {
  return editVideo(s, [clipId], (c) => {
    const e = c.effects?.find((x) => x.id === effectId);
    if (!e) return null;
    const data: GradeData = { ...(e.data ?? {}) };
    for (const [k, v] of Object.entries(patch) as [keyof GradeData, GradeData[keyof GradeData]][]) {
      if (v === undefined) delete data[k]; else (data as Record<string, unknown>)[k] = v;
    }
    const next = Object.keys(data).length ? data : undefined;
    if (JSON.stringify(next ?? null) === JSON.stringify(e.data ?? null)) return null;
    return { ...c, effects: c.effects!.map((x) => (x.id === effectId ? { ...x, data: next } : x)) };
  });
}

/** G3 룩 붙여넣기: 대상 클립의 색 보정(과 그 키)을 룩으로 바꾼다. 없으면 맨 뒤에 더한다 */
export function applyLook(s: Sequence, ids: string[], look: Look): Sequence | null {
  return editVideo(s, ids, (c) => {
    const old = gradeOf(c);
    const id = uid();
    const effect = { ...look.effect, id };
    const keys = Object.fromEntries(Object.entries(c.keys ?? {}).filter(([k]) => !old || !k.startsWith(`fx.${old.id}.`)));
    for (const [k, v] of Object.entries(look.keys)) keys[`fx.${id}.${k}`] = v;
    const effects = old ? c.effects!.map((e) => (e.id === old.id ? effect : e)) : [...(c.effects ?? []), effect];
    return { ...c, effects, keys: Object.keys(keys).length ? keys : undefined };
  });
}

/** G7 방송 안전 범위 켜기·끄기 */
export function setLegalize(s: Sequence, on: boolean): Sequence | null {
  if (!!s.legalize === on) return null;
  return { ...s, legalize: on || undefined };
}
