/**
 * M6 색 동작(색 패널·클립 그리드·스코프가 함께 쓴다). 모든 변경은 명령 버스를 지난다.
 * 프로그램 모니터가 프레임을 다 그릴 때마다 알리는 통로(스코프가 듣는다)도 여기 둔다.
 */
import { create } from 'zustand';
import { useEditor } from '@/model/store';
import { seqCmd } from '@/model/commands';
import * as fx from '@/model/clipfx';
import { channelMeans, gradeOf, lookOf, matchCurves, parseCube, CubeError, type CurveCh, type CurvePt, type Look } from '@/model/color';
import type { Clip, Sequence } from '@/model/types';
import { renderSequenceFrame } from '@/engine/render';
import { editFile } from '@/engine/sources';
import { useTimeline } from './timelineStore';
import { activeSeq } from './editActions';

interface ColorUi {
  /** G3 참조 프레임(시퀀스 프레임) */
  refFrame: number | null;
  /** G3 룩 클립보드 */
  look: Look | null;
  curveCh: CurveCh;
  /** 마지막 LUT·맞춤 알림 */
  message: { kind: 'ok' | 'error'; text: string } | null;
  set: (p: Partial<ColorUi>) => void;
}

export const useColor = create<ColorUi>((set) => ({ refFrame: null, look: null, curveCh: 'm', message: null, set: (p) => set(p) }));

// ---------- 프로그램 프레임 통로 ----------
const subs = new Set<(c: HTMLCanvasElement) => void>();
export function emitProgramFrame(c: HTMLCanvasElement | null) { if (c) for (const f of subs) f(c); }
export function onProgramFrame(f: (c: HTMLCanvasElement) => void) { subs.add(f); return () => { subs.delete(f); }; }

// ---------- 고른 클립 ----------
export function selectedVideoClip(seq = activeSeq()): Clip | undefined {
  if (!seq) return undefined;
  const id = useTimeline.getState().selectedClipIds[0];
  const c = seq.clips.find((x) => x.id === id);
  return c && seq.tracks.find((t) => t.id === c.trackId)?.kind === 'video' ? c : undefined;
}

function run(label: string, f: (s: Sequence) => Sequence | null) {
  const seq = activeSeq();
  if (!seq) return false;
  const before = useEditor.getState().project;
  useEditor.getState().exec(seqCmd(seq.id, label, (s) => f(s)));
  return useEditor.getState().project !== before;
}

/** G2 색 보정 시작(고른 클립들에 없으면 붙인다) */
export function startGrade(ids = useTimeline.getState().selectedClipIds) {
  return run('색 보정 시작', (s) => fx.ensureGrade(s, ids));
}

/** 매개변수 여러 개를 한 번의 작업으로(색상환 끌기 = 색·세기) */
export function setGradeParams(clip: Clip, vals: Record<string, number>, off: number) {
  const e = gradeOf(clip);
  if (!e) return false;
  return run('색상환', (s) => {
    let q: Sequence | null = s;
    for (const [k, v] of Object.entries(vals)) q = fx.setProp(q ?? s, clip.id, fx.fxPath(e.id, k), v, off) ?? q;
    return q === s ? null : q;
  });
}

export function setCurve(clip: Clip, ch: CurveCh, pts: CurvePt[]) {
  const e = gradeOf(clip);
  if (!e) return false;
  const curves = { m: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]], ...(e.data?.curves ?? {}), [ch]: pts } as NonNullable<NonNullable<typeof e.data>['curves']>;
  return run('커브', (s) => fx.setEffectData(s, clip.id, e.id, { curves }));
}

export function resetCurves(clip: Clip) {
  const e = gradeOf(clip);
  return !!e && run('커브 초기화', (s) => fx.setEffectData(s, clip.id, e.id, { curves: undefined }));
}

/** G6 .cube 불러오기. 오류면 알림만 남기고 바꾸지 않는다 */
export async function importLut(clip: Clip, file: File): Promise<boolean> {
  const e = gradeOf(clip);
  if (!e) return false;
  try {
    const lut = parseCube(await file.text(), file.name.replace(/\.cube$/i, ''));
    const ok = run(`LUT 적용: ${lut.name}`, (s) => fx.setEffectData(s, clip.id, e.id, { lut }));
    useColor.getState().set({ message: { kind: 'ok', text: `LUT "${lut.name}" (${lut.size}³)` } });
    return ok;
  } catch (err) {
    useColor.getState().set({ message: { kind: 'error', text: err instanceof CubeError ? err.message : `LUT를 읽지 못했습니다: ${String(err)}` } });
    return false;
  }
}

export function removeLut(clip: Clip) {
  const e = gradeOf(clip);
  return !!e && run('LUT 빼기', (s) => fx.setEffectData(s, clip.id, e.id, { lut: undefined }));
}

// ---------- G3 룩·참조 ----------
export function copyLook(clip: Clip) {
  const look = lookOf(clip);
  useColor.getState().set({ look });
  return !!look;
}

export function pasteLook(ids = useTimeline.getState().selectedClipIds) {
  const look = useColor.getState().look;
  return !!look && run('룩 붙여넣기', (s) => fx.applyLook(s, ids, look));
}

export function setReference(frame?: number) {
  const seq = activeSeq();
  if (!seq) return;
  useColor.getState().set({ refFrame: frame ?? useTimeline.getState().playheads[seq.id] ?? 0 });
}

const SAMPLE_W = 320;

async function framePixels(p: NonNullable<ReturnType<typeof useEditor.getState>['project']>, seq: Sequence, frame: number) {
  const q = Math.max(1, Math.round(seq.width / SAMPLE_W));
  const c = new OffscreenCanvas(Math.max(1, Math.round(seq.width / q)), Math.max(1, Math.round(seq.height / q)));
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const r = await renderSequenceFrame(g, p, seq, frame, { quality: q, wait: true, fileFor: editFile });
  return r.complete ? g.getImageData(0, 0, c.width, c.height).data : null;
}

/**
 * G4 참조에 색 맞추기: 고른 클립의 지금 화면(커브를 뺀 보정 결과)을 참조 프레임 화면에 히스토그램으로 맞춰
 * 채널 커브로 남긴다(작업 하나, 되돌리기 가능). 반환 = 맞추기 전 채널 평균 차이
 */
export async function matchToReference(): Promise<{ before: number } | null> {
  const p = useEditor.getState().project;
  const seq = activeSeq();
  const clip = selectedVideoClip(seq);
  const ref = useColor.getState().refFrame;
  const say = (text: string) => { useColor.getState().set({ message: { kind: 'error', text } }); return null; };
  if (!p || !seq || !clip) return say('맞출 클립을 고르세요');
  if (ref === null) return say('먼저 참조 프레임을 지정하세요');
  const at = useTimeline.getState().playheads[seq.id] ?? 0;
  const frame = at >= clip.start && at < clip.start + clip.duration ? at : clip.start + Math.floor(clip.duration / 2);
  // 커브를 뺀 지금 상태(커브는 마지막 단계라 이 화면에 맞춘 커브가 그대로 맞는다)
  const g0 = gradeOf(clip);
  const plainSeq = g0 ? fx.setEffectData(seq, clip.id, g0.id, { curves: undefined }) ?? seq : seq;
  const plainP = plainSeq === seq ? p : { ...p, sequences: p.sequences.map((s) => (s.id === seq.id ? plainSeq : s)) };
  const [src, dst] = await Promise.all([framePixels(plainP, plainSeq, frame), framePixels(p, seq, ref)]);
  if (!src || !dst) return say('화면을 읽지 못했습니다(미디어 연결 확인)');
  const curves = matchCurves(src, dst);
  const a = channelMeans(src);
  const b = channelMeans(dst);
  const before = Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  run('참조에 색 맞추기', (s) => {
    const q = fx.ensureGrade(s, [clip.id]) ?? s;
    const e = gradeOf(q.clips.find((c) => c.id === clip.id));
    return e ? fx.setEffectData(q, clip.id, e.id, { curves }) ?? (q === s ? null : q) : null;
  });
  useColor.getState().set({ message: { kind: 'ok', text: `참조 프레임에 맞췄습니다(채널 평균 차이 ${before.toFixed(1)})` } });
  return { before };
}

/** G7 방송 안전 범위 */
export function setLegalize(on: boolean) {
  return run(on ? '방송 안전 범위 켜기' : '방송 안전 범위 끄기', (s) => fx.setLegalize(s, on));
}
