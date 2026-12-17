/**
 * M8 후반부 모델: E7 추적 결과 → 마스크 키, E8·E11 마스크 넣기, E10 손떨림 보정 값과 그 변환.
 * 모든 바꿈은 시퀀스 명령 하나(되돌리기 한 번)로 남는다.
 */
import type { Clip, Keyframe, Mask, Sequence, ShapeKey, Stabilization } from './types';
import { replaceClips, trackOf, isLocked } from './timeline';
import { maskPath } from './graphics';
import { applyAffine, resamplePolygon, type Affine } from '@/ai/vision';

/** 모양 키 점 수(다시 찍기) */
export const SHAPE_POINTS = 64;

const r4 = (v: number) => Math.round(v * 10000) / 10000;
const r5 = (v: number) => Math.round(v * 100000) / 100000;

/**
 * 추적 변환(시작 프레임 원본 화소 → 프레임 i 원본 화소, 쌓인 것)을 마스크 키로.
 * 사각·타원 = 가운데·크기 키프레임(회전은 버림), 펜 = 모양 키(점 64개로 다시 찍음).
 */
export function trackToKeys(m: Mask, transforms: Affine[], offs: number[], src: { w: number; h: number }): { keys?: Record<'cx' | 'cy' | 'w' | 'h', Keyframe[]>; shapeKeys?: ShapeKey[] } {
  if (m.shape === 'pen') {
    const base = resamplePolygon((m.points ?? []).map((p) => ({ x: p.x * src.w, y: p.y * src.h })), SHAPE_POINTS);
    return {
      shapeKeys: transforms.map((t, i) => ({ t: offs[i], points: base.map((p) => { const q = applyAffine(t, p); return { x: r4(q.x / src.w), y: r4(q.y / src.h) }; }) })),
    };
  }
  const c = { x: m.cx * src.w, y: m.cy * src.h };
  const keys: Record<'cx' | 'cy' | 'w' | 'h', Keyframe[]> = { cx: [], cy: [], w: [], h: [] };
  transforms.forEach((t, i) => {
    const q = applyAffine(t, c);
    const s = Math.hypot(t[0], t[3]);
    const k = (v: number): Keyframe => ({ t: offs[i], v: r4(v), interp: 'linear' });
    keys.cx.push(k(q.x / src.w)); keys.cy.push(k(q.y / src.h)); keys.w.push(k(m.w * s)); keys.h.push(k(m.h * s));
  });
  return { keys };
}

function editClip(s: Sequence, clipId: string, fn: (c: Clip) => Clip | null): Sequence | null {
  const c = s.clips.find((x) => x.id === clipId);
  if (!c || trackOf(s, c)?.kind !== 'video' || isLocked(s, c)) return null;
  const n = fn(c);
  return n ? replaceClips(s, [n]) : null;
}

/** E7: 추적 결과를 마스크에 넣는다. from 이후의 예전 키는 바꾸고, 그 앞 키는 둔다 */
export function applyTrack(s: Sequence, clipId: string, maskId: string, r: ReturnType<typeof trackToKeys>, from: number): Sequence | null {
  return editClip(s, clipId, (c) => {
    const m = c.masks?.find((x) => x.id === maskId);
    if (!m) return null;
    if (r.shapeKeys) {
      const kept = (m.shapeKeys ?? []).filter((k) => k.t < from);
      const nm: Mask = { ...m, shapeKeys: [...kept, ...r.shapeKeys] };
      return { ...c, masks: c.masks!.map((x) => (x.id === maskId ? nm : x)) };
    }
    const keys = { ...(c.keys ?? {}) };
    for (const [k, list] of Object.entries(r.keys ?? {})) {
      const path = maskPath(maskId, k);
      keys[path] = [...(keys[path] ?? []).filter((x) => x.t < from), ...list];
    }
    return { ...c, keys };
  });
}

/** E7: 마스크의 추적(모양 키·가운데·크기 키프레임)을 지운다 */
export function clearTrack(s: Sequence, clipId: string, maskId: string): Sequence | null {
  return editClip(s, clipId, (c) => {
    const m = c.masks?.find((x) => x.id === maskId);
    if (!m) return null;
    const keys = { ...(c.keys ?? {}) };
    let changed = !!m.shapeKeys?.length;
    for (const k of ['cx', 'cy', 'w', 'h']) if (keys[maskPath(maskId, k)]) { delete keys[maskPath(maskId, k)]; changed = true; }
    if (!changed) return null;
    const { shapeKeys: _drop, ...rest } = m;
    void _drop;
    return { ...c, keys: Object.keys(keys).length ? keys : undefined, masks: c.masks!.map((x) => (x.id === maskId ? rest : x)) };
  });
}

/** E8·E11: 펜 마스크를 넣는다(같은 출처의 예전 마스크가 있으면 바꿔 끼운다) */
export function putMask(s: Sequence, clipId: string, m: Mask, replaceOrigin = false): Sequence | null {
  return editClip(s, clipId, (c) => {
    const masks = c.masks ?? [];
    const old = replaceOrigin ? masks.find((x) => x.origin === m.origin) : undefined;
    return { ...c, masks: old ? masks.map((x) => (x.id === old.id ? { ...m, id: old.id } : x)) : [...masks, m] };
  });
}

/** E10: 보정 값을 넣거나(null이면) 지운다 */
export function setStab(s: Sequence, clipId: string, stab: Stabilization | null): Sequence | null {
  return editClip(s, clipId, (c) => {
    if (!stab && !c.stab) return null;
    if (!stab) { const { stab: _x, ...rest } = c; void _x; return rest; }
    return { ...c, stab };
  });
}

/** E10: 확대만 바꾼다(다시 분석하지 않고) */
export function setStabZoom(s: Sequence, clipId: string, zoom: number): Sequence | null {
  return editClip(s, clipId, (c) => (c.stab ? { ...c, stab: { ...c.stab, zoom: r4(zoom) } } : null));
}

/** 분석 결과(가운데 기준 화소, 분석 그림 aw×ah) → 저장 형식 */
export function packStab(from: number, corr: { a: number; s: number; x: number; y: number }[], aw: number, ah: number, zoom: number, o: { smooth: number; mode: 'smooth' | 'tripod'; maxZoom: number }): Stabilization {
  return {
    from, zoom: r4(zoom), smooth: o.smooth, mode: o.mode, maxZoom: o.maxZoom,
    dx: corr.map((c) => r5(c.x / aw)), dy: corr.map((c) => r5(c.y / ah)), da: corr.map((c) => r5(c.a)), ds: corr.map((c) => r5(c.s)),
  };
}

/** 원본 프레임 srcFrame의 보정 값(범위 밖은 끝값) */
export function stabAt(st: Stabilization, srcFrame: number): { dx: number; dy: number; da: number; ds: number } {
  const n = st.dx.length;
  const i = Math.max(0, Math.min(n - 1, Math.round(srcFrame) - st.from));
  return { dx: st.dx[i], dy: st.dy[i], da: st.da[i], ds: st.ds[i] };
}

/**
 * 보정 변환을 원본 비율 좌표(0~1)로: fwd = 원본 그림의 점이 보정된 그림에서 어디에, inv = 그 반대.
 * 그림 크기 w×h(가로세로 비율만 쓰인다). 보정이 없으면 null
 */
export function stabWarp(c: Clip, srcFrame: number, src: { w: number; h: number }) {
  if (!c.stab) return null;
  const { dx, dy, da, ds } = stabAt(c.stab, srcFrame);
  const z = c.stab.zoom;
  const { w, h } = src;
  const cos = Math.cos(da) * ds, sin = Math.sin(da) * ds;
  return {
    fwd: (u: number, v: number) => {
      const x = u * w - w / 2, y = v * h - h / 2;
      const qx = z * (cos * x - sin * y + dx * w), qy = z * (sin * x + cos * y + dy * h);
      return { u: (qx + w / 2) / w, v: (qy + h / 2) / h };
    },
    inv: (u: number, v: number) => {
      const qx = (u * w - w / 2) / z - dx * w, qy = (v * h - h / 2) / z - dy * h;
      const det = cos * cos + sin * sin || 1e-12;
      const x = (cos * qx + sin * qy) / det, y = (-sin * qx + cos * qy) / det;
      return { u: (x + w / 2) / w, v: (y + h / 2) / h };
    },
  };
}

/** 렌더: iw×ih 그림을 보정해 같은 크기 캔버스에 그린다(2D 문맥의 변환으로) */
export function stabCanvasTransform(st: Stabilization, srcFrame: number, iw: number, ih: number): [number, number, number, number, number, number] {
  const { dx, dy, da, ds } = stabAt(st, srcFrame);
  const z = st.zoom;
  const cos = Math.cos(da) * ds * z, sin = Math.sin(da) * ds * z;
  // 점 p → c + z·(R·ds·(p - c) + d)
  const cx = iw / 2, cy = ih / 2;
  const e = cx + z * dx * iw - (cos * cx - sin * cy);
  const f = cy + z * dy * ih - (sin * cx + cos * cy);
  return [cos, sin, -sin, cos, e, f];
}
