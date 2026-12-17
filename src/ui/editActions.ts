/** 메뉴·단축키·버튼이 함께 쓰는 편집 동작(M2). 모든 변경은 명령 버스를 지난다. */
import { useEditor } from '@/model/store';
import { useApp } from './appStore';
import { playheadOf, useTimeline } from './timelineStore';
import { addSequence, nestClips, placeAssets, seqCmd, sequenceFromAssets, verticalCopy } from '@/model/commands';
import { clipsFromAsset, moveClips, razor, removeClips, setLinked } from '@/model/timeline';

export function activeSeq() {
  const p = useEditor.getState().project;
  const id = useTimeline.getState().activeSeqId;
  return p?.sequences.find((s) => s.id === id) ?? null;
}

/** 새로 생긴 시퀀스를 타임라인에 연다 */
function openNewest(before: Set<string>) {
  const p = useEditor.getState().project;
  const added = p?.sequences.filter((s) => !before.has(s.id)) ?? [];
  for (const s of added) useTimeline.getState().openSeq(s.id);
}
const seqIds = () => new Set(useEditor.getState().project?.sequences.map((s) => s.id) ?? []);

/** B1: 소스 모니터의 인·아웃 구간을 재생 헤드에 삽입 또는 덮어쓰기. 넣은 뒤 재생 헤드는 끝으로 간다. */
export function sourceToTimeline(mode: 'insert' | 'overwrite') {
  const ed = useEditor.getState();
  const app = useApp.getState();
  const tlState = useTimeline.getState();
  const asset = ed.project?.assets.find((a) => a.id === app.selectedAssetIds[0]);
  if (!asset) return;
  let seq = activeSeq();
  if (!seq) {
    const before = seqIds();
    ed.exec(addSequence(`시퀀스 ${(ed.project?.sequences.length ?? 0) + 1}`, app.prefs.timeline.defaultPreset, app.prefs.audio.sampleRate));
    openNewest(before);
    seq = activeSeq();
    if (!seq) return;
  }
  const at = playheadOf(seq.id);
  const probe = clipsFromAsset(asset, seq, at, { video: 'v', audio: 'a' });
  if (!probe.length) return;
  const before = useEditor.getState().project;
  ed.exec(placeAssets(seq.id, [asset.id], at, mode, { videoIndex: tlState.targetVideo, audioIndex: tlState.targetAudio, autoCreate: app.prefs.timeline.autoCreateTracks }));
  if (useEditor.getState().project !== before) tlState.setPlayhead(at + Math.max(...probe.map((c) => c.duration)), seq.id);
}

export function razorAtPlayhead(allTracks = true) {
  const seq = activeSeq();
  if (!seq) return;
  const at = playheadOf(seq.id);
  const sel = useTimeline.getState().selectedClipIds;
  const only = !allTracks && sel.length ? sel[0] : undefined;
  useEditor.getState().exec(seqCmd(seq.id, '자르기', (s, ctx) => razor(s, at, ctx, only ? { clipId: only } : {})));
}

export function deleteSelected(ripple: boolean) {
  const seq = activeSeq();
  const sel = useTimeline.getState().selectedClipIds;
  if (!seq || !sel.length) return;
  useEditor.getState().exec(seqCmd(seq.id, ripple ? '잔물결 삭제' : '클립 지우기', (s) => removeClips(s, sel, ripple)));
  useTimeline.getState().set({ selectedClipIds: [] });
}

export function nestSelected() {
  const seq = activeSeq();
  const sel = useTimeline.getState().selectedClipIds;
  if (!seq || !sel.length) return;
  const p = useEditor.getState().project!;
  useEditor.getState().exec(nestClips(seq.id, sel, `중첩 시퀀스 ${p.sequences.length + 1}`));
  useTimeline.getState().set({ selectedClipIds: [] });
}

export function linkSelected(linked: boolean) {
  const seq = activeSeq();
  const sel = useTimeline.getState().selectedClipIds;
  if (!seq || !sel.length) return;
  useEditor.getState().exec(seqCmd(seq.id, linked ? '링크' : '링크 해제', (s) => setLinked(s, sel, linked)));
}

/** B14: 프로젝트 패널에서 고른 순서대로 새 시퀀스 */
export function sequenceFromSelection() {
  const ed = useEditor.getState();
  const app = useApp.getState();
  const p = ed.project;
  if (!p) return;
  const assets = app.selectedAssetIds.map((id) => p.assets.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a);
  if (!assets.length) return;
  const before = seqIds();
  ed.exec(sequenceFromAssets(`시퀀스 ${p.sequences.length + 1}`, assets, app.prefs.timeline.defaultPreset, app.prefs.audio.sampleRate));
  openNewest(before);
}

export function makeVerticalCopy() {
  const seq = activeSeq();
  if (!seq) return;
  const before = seqIds();
  useEditor.getState().exec(verticalCopy(seq.id));
  openNewest(before);
}

export function newSequence() {
  const ed = useEditor.getState();
  const app = useApp.getState();
  const before = seqIds();
  ed.exec(addSequence(`시퀀스 ${(ed.project?.sequences.length ?? 0) + 1}`, app.prefs.timeline.defaultPreset, app.prefs.audio.sampleRate));
  openNewest(before);
}

export function zoomBy(f: number) {
  const z = useTimeline.getState().zoom;
  useTimeline.getState().set({ zoom: Math.min(60, Math.max(0.05, Math.round(z * f * 100) / 100)) });
}

/** K6 재생 헤드 아래 클립(대상 비디오 트랙 먼저, 없으면 위 트랙부터)을 고른다 */
export function selectAtPlayhead() {
  const seq = activeSeq();
  if (!seq) return;
  const at = playheadOf(seq.id);
  const order = [...seq.tracks].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'video' ? -1 : 1));
  const vids = order.filter((t) => t.kind === 'video').reverse();
  const tracks = [...vids, ...order.filter((t) => t.kind === 'audio')];
  for (const t of tracks) {
    const c = seq.clips.find((x) => x.trackId === t.id && x.start <= at && x.start + x.duration > at);
    if (c) { useTimeline.getState().set({ selectedClipIds: [c.id] }); return c; }
  }
  useTimeline.getState().set({ selectedClipIds: [] });
  return null;
}

/** K6 앞·다음 편집점(클립 시작·끝)으로 재생 헤드 */
export function jumpEdit(dir: 1 | -1) {
  const seq = activeSeq();
  if (!seq) return;
  const at = playheadOf(seq.id);
  const pts = [...new Set([0, ...seq.clips.flatMap((c) => [c.start, c.start + c.duration])])].sort((a, b) => a - b);
  const to = dir === 1 ? pts.find((x) => x > at) : [...pts].reverse().find((x) => x < at);
  if (to !== undefined) useTimeline.getState().setPlayhead(to, seq.id);
}

/** K6 고른 클립을 한 프레임씩 옮긴다 */
export function nudgeSelected(delta: number) {
  const seq = activeSeq();
  const sel = useTimeline.getState().selectedClipIds;
  if (!seq || !sel.length) return;
  useEditor.getState().exec(seqCmd(seq.id, delta < 0 ? '클립 왼쪽으로 1프레임' : '클립 오른쪽으로 1프레임', (s, ctx) => moveClips(s, sel, delta, 0, ctx)));
}
