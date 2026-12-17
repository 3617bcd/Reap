/** M4 효과·전환·키프레임 동작(메뉴·단축키·패널·끌어 놓기가 함께 쓴다). 모든 변경은 명령 버스를 지난다. */
import { create } from 'zustand';
import { useEditor } from '@/model/store';
import { seqCmd } from '@/model/commands';
import * as fx from '@/model/clipfx';
import { DEFAULT_TRANSITION, effectDef, transitionDef } from '@/model/effects';
import { propValueAt } from '@/model/animate';
import { neighborKey, removeKeys, setKey } from '@/model/keyframes';
import type { Keyframe } from '@/model/types';
import { playheadOf, useTimeline } from './timelineStore';
import { activeSeq } from './editActions';

interface FxUi {
  /** 효과 컨트롤에서 고른 속성(그래프·키 단축키 대상) */
  path: string | null;
  /** 속성을 고른 패널(그래프는 그 패널에만 그린다: 효과 컨트롤 = ec, 속성 패널 = props) */
  owner: 'ec' | 'props' | 'color';
  /** 그 속성에서 고른 키 시각들 */
  keys: number[];
  /** 효과·속성 클립보드 */
  attrs: fx.FxClipboard | null;
  /** 키 클립보드(상대 시각) */
  keyClip: Keyframe[] | null;
  set: (p: Partial<FxUi>) => void;
}

export const useFx = create<FxUi>((set) => ({ path: null, owner: 'ec', keys: [], attrs: null, keyClip: null, set: (p) => set(p) }));

const sel = () => useTimeline.getState().selectedClipIds;

function run(label: string, f: Parameters<typeof seqCmd>[2]) {
  const seq = activeSeq();
  if (!seq) return false;
  const before = useEditor.getState().project;
  useEditor.getState().exec(seqCmd(seq.id, label, f));
  return useEditor.getState().project !== before;
}

/** E1 고른 클립(들)에 효과 적용 */
export function applyEffect(kind: string, ids = sel()) {
  return run(`효과 적용: ${effectDef(kind)?.name ?? kind}`, (s) => fx.addEffect(s, ids, kind));
}

export function removeEffect(clipId: string, effectId: string) {
  return run('효과 지우기', (s) => fx.removeEffect(s, clipId, effectId));
}

export function removeAllEffects() {
  return run('효과 모두 지우기', (s) => fx.removeAllEffects(s, sel()));
}

/** E4 기본 전환(또는 고른 전환)을 고른 클립들의 편집점에 일괄 적용. 길이 = 1초 */
export function applyTransition(kind = DEFAULT_TRANSITION, ids = sel()) {
  const seq = activeSeq();
  if (!seq) return false;
  return run(`전환 적용: ${transitionDef(kind)?.name ?? kind}`, (s) => fx.applyTransition(s, ids, kind, seq.fps));
}

/** 끌어 놓기: 트랙의 편집점 at에 전환 */
export function transitionAtCut(trackId: string, at: number, kind: string) {
  const seq = activeSeq();
  if (!seq) return false;
  return run(`전환 적용: ${transitionDef(kind)?.name ?? kind}`, (s) => fx.transitionAtCut(s, trackId, at, kind, seq.fps));
}

export function removeSelectedTransition() {
  const t = useTimeline.getState().selectedTransition;
  if (!t) return false;
  const ok = run('전환 지우기', (s) => fx.setTransition(s, t.clipId, t.side, null));
  useTimeline.getState().set({ selectedTransition: null });
  return ok;
}

export function copyAttributes() {
  const seq = activeSeq();
  const c = seq?.clips.find((x) => x.id === sel()[0]);
  if (!c) return;
  useFx.getState().set({ attrs: fx.copyAttributes(c) });
}

export function pasteAttributes() {
  const a = useFx.getState().attrs;
  if (!a) return false;
  return run('효과·속성 붙여넣기', (s) => fx.pasteAttributes(s, sel(), a));
}

/** 재생 헤드의 클립 안 시각 */
export function clipOffset(clipId: string): number | null {
  const seq = activeSeq();
  const c = seq?.clips.find((x) => x.id === clipId);
  if (!seq || !c) return null;
  return playheadOf(seq.id) - c.start;
}

/** 고른 속성: 재생 헤드에 키가 있으면 지우고 없으면 지금 값으로 놓는다 */
export function toggleKeyAtPlayhead() {
  const { path } = useFx.getState();
  const seq = activeSeq();
  const c = seq?.clips.find((x) => x.id === sel()[0]);
  if (!seq || !c || !path) return;
  const off = playheadOf(seq.id) - c.start;
  if (off < 0 || off >= c.duration) return;
  const ks = c.keys?.[path] ?? [];
  if (ks.some((k) => k.t === off)) run('키프레임 지우기', (s) => fx.setKeys(s, c.id, path, removeKeys(ks, [off])));
  else run('키프레임 추가', (s) => fx.setKeys(s, c.id, path, setKey(ks, off, propValueAt(c, path, off))));
}

/** 고른 속성의 이전·다음 키로 재생 헤드 이동 */
export function jumpKey(dir: -1 | 1) {
  const { path } = useFx.getState();
  const seq = activeSeq();
  const c = seq?.clips.find((x) => x.id === sel()[0]);
  if (!seq || !c || !path) return;
  const t = neighborKey(c.keys?.[path], playheadOf(seq.id) - c.start, dir);
  if (t !== null) useTimeline.getState().setPlayhead(c.start + t, seq.id);
}
