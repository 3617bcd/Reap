/**
 * 클립의 시각별 상태(E3 키프레임을 풀어서): 변형·불투명도·혼합·효과 매개변수.
 * 재생·미리 렌더·내보내기가 모두 이 함수로 값을 얻는다(순수 함수).
 */
import { audioEffectDef } from './audio';
import type { BlendMode, Clip, GfxLayer, Mask, Transform } from './types';
import { valueAt } from './keyframes';
import { defaultTransform } from './timeline';
import { effectDef, fxPath, OPACITY_PATH, tfPath } from './effects';
import { gfxAt, masksAt } from './graphics';

export interface ResolvedEffect { kind: string; params: Record<string, number>; data?: import('./color').GradeData }
export interface ClipState {
  transform?: Transform;
  opacity: number;
  blend: BlendMode;
  effects: ResolvedEffect[];
  /** E6 마스크(키프레임 반영) */
  masks: Mask[];
  /** D1·D2 그래픽 레이어(그래픽 클립일 때, 키프레임 반영) */
  gfx?: GfxLayer[];
}

const TF_KEYS = Object.keys(defaultTransform()) as (keyof Transform)[];

export const hasAnim = (c: Clip) => !!c.keys && Object.values(c.keys).some((k) => k.length > 0);

/** 클립 안 시각 off(프레임)의 상태 */
export function clipStateAt(c: Clip, off: number): ClipState {
  const k = c.keys;
  let transform = c.transform;
  if (k && TF_KEYS.some((x) => k[tfPath(x)]?.length)) {
    const base = c.transform ?? defaultTransform();
    transform = { ...base };
    for (const x of TF_KEYS) transform[x] = valueAt(k[tfPath(x)], off, base[x]);
  }
  const effects: ResolvedEffect[] = [];
  for (const e of c.effects ?? []) {
    if (!e.on || !effectDef(e.kind)) continue;
    const params: Record<string, number> = {};
    for (const p of effectDef(e.kind)!.params) params[p.key] = valueAt(k?.[fxPath(e.id, p.key)], off, e.params[p.key] ?? p.def);
    effects.push(e.data ? { kind: e.kind, params, data: e.data } : { kind: e.kind, params });
  }
  return {
    transform, opacity: valueAt(k?.[OPACITY_PATH], off, c.opacity ?? 100), blend: c.blend ?? 'normal', effects,
    masks: masksAt(c.masks, k, off),
    gfx: c.source.type === 'graphic' ? gfxAt(c.source.layers, k, off) : undefined,
  };
}

/** 키프레임 없는 기본값(속성 경로로) */
export function staticValue(c: Clip, path: string): number {
  if (path === OPACITY_PATH) return c.opacity ?? 100;
  if (path === 'au.vol') return c.gain ?? 0;
  if (path === 'au.pan') return c.pan ?? 0;
  if (path.startsWith('afx.')) {
    const [, id, key] = path.split('.');
    const e = c.audioFx?.find((x) => x.id === id);
    return e?.params[key] ?? audioEffectDef(e?.kind ?? '')?.params.find((p) => p.key === key)?.def ?? 0;
  }
  if (path.startsWith('tf.')) return (c.transform ?? defaultTransform())[path.slice(3) as keyof Transform];
  if (path.startsWith('gfx.')) {
    const [, id, key] = path.split('.');
    const l = c.source.type === 'graphic' ? c.source.layers.find((x) => x.id === id) : undefined;
    return (l as unknown as Record<string, number> | undefined)?.[key] ?? 0;
  }
  if (path.startsWith('mask.')) {
    const [, id, key] = path.split('.');
    return (c.masks?.find((m) => m.id === id) as unknown as Record<string, number> | undefined)?.[key] ?? 0;
  }
  const [, id, key] = path.split('.');
  const e = c.effects?.find((x) => x.id === id);
  return e?.params[key] ?? effectDef(e?.kind ?? '')?.params.find((p) => p.key === key)?.def ?? 0;
}

/** 속성 경로의 시각 off 값 */
export const propValueAt = (c: Clip, path: string, off: number) => valueAt(c.keys?.[path], off, staticValue(c, path));
