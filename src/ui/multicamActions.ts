/**
 * B8 멀티캠 동작: 프로젝트 패널에서 고른 영상으로 멀티캠 만들기, 프로그램 모니터의 앵글 전환.
 * 모든 변경은 명령 버스를 지난다(되돌리기 가능).
 */
import { create } from 'zustand';
import { useEditor } from '@/model/store';
import { seqCmd } from '@/model/commands';
import * as mc from '@/model/multicam';
import type { Asset, Project, Sequence } from '@/model/types';
import { loadBuffer } from '@/engine/audio';
import { editFile } from '@/engine/sources';
import { findOffset } from '@/engine/analysis';
import { useApp } from './appStore';
import { playheadOf, useTimeline } from './timelineStore';
import { activeSeq } from './editActions';
import { announce } from './a11y';

export type SyncMode = mc.MulticamPlan['sync'];

/** 멀티캠 만들기 진행 상태(대화상자 표시용) */
export const useMulticam = create<{ busy: boolean; message: string; offsets: number[] }>(() => ({ busy: false, message: '', offsets: [] }));

export function pickedVideos(): Asset[] {
  const p = useEditor.getState().project;
  const ids = useApp.getState().selectedAssetIds;
  // 앵글 순서 = 이름 순서(cam1, cam2, … 처럼 번호가 붙은 이름이 차례대로 오게 숫자를 수로 비교)
  return (p?.assets ?? []).filter((a) => ids.includes(a.id) && a.kind === 'video' && !a.subclip)
    .sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
}

async function pcmOf(a: Asset) {
  const f = editFile(a);
  if (!f) return null;
  const buf = await loadBuffer(`${a.id}|${f.kind}|${f.file.size}`, f.file);
  if (!buf) return null;
  return { channels: Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i)), sampleRate: buf.sampleRate };
}

/**
 * 자산마다 맞출 순간(초). in = 인 지점(없으면 처음), start = 처음, audio = 첫 영상 소리와 같은 소리가 나오는 위치.
 * 소리를 못 찾은 카메라는 처음(0)에 맞추고 알린다.
 */
export async function syncPoints(assets: Asset[], mode: SyncMode): Promise<{ sec: number[]; weak: string[] }> {
  if (mode === 'start') return { sec: assets.map(() => 0), weak: [] };
  if (mode === 'in') return { sec: assets.map((a) => (a.inFrame ?? 0) / a.info.timebase), weak: [] };
  // 첫 영상을 기준(0초)으로, 이미 맞춘 카메라 중 가장 또렷하게 겹치는 것과 이어 맞춘다
  // (기준과 겹치는 소리가 적은 카메라도 다른 카메라를 거쳐 맞출 수 있게)
  const pcms = await Promise.all(assets.map((a) => (a.info.audioCodec ? pcmOf(a) : Promise.resolve(null))));
  const sec: (number | null)[] = assets.map((_, i) => (i === 0 ? 0 : null));
  const cache = new Map<string, ReturnType<typeof findOffset>>();
  const pair = (k: number, c: number) => {
    const key = `${k}>${c}`;
    if (!cache.has(key)) cache.set(key, findOffset(pcms[k]!, pcms[c]!));
    return cache.get(key)!;
  };
  if (pcms[0]) {
    for (;;) {
      let best: { c: number; at: number; score: number } | null = null;
      for (let c = 1; c < assets.length; c++) {
        if (sec[c] !== null || !pcms[c]) continue;
        for (let k = 0; k < assets.length; k++) {
          if (sec[k] === null || !pcms[k]) continue;
          const r = pair(k, c);
          if (!best || r.score > best.score) best = { c, at: sec[k]! + r.offset, score: r.score };
        }
      }
      if (!best || best.score <= 0.2) break;
      sec[best.c] = best.at;
    }
  }
  const weak = assets.filter((_, i) => sec[i] === null).map((a) => a.name);
  return { sec: sec.map((x) => x ?? 0), weak };
}

/** 고른 영상(2~9개)으로 멀티캠 소스 시퀀스와 편집 시퀀스를 만들고 편집 시퀀스를 타임라인에 연다 */
export async function createMulticamFromSelection(mode: SyncMode, name?: string): Promise<boolean> {
  const vids = pickedVideos();
  if (vids.length < 2 || vids.length > mc.MAX_ANGLES) {
    useMulticam.setState({ message: `영상을 2~${mc.MAX_ANGLES}개 고르세요.` });
    return false;
  }
  useMulticam.setState({ busy: true, message: mode === 'audio' ? '소리로 맞추는 중…' : '' });
  try {
    const { sec, weak } = await syncPoints(vids, mode);
    const p = useEditor.getState().project!;
    const st = useApp.getState();
    const cmd = mc.createMulticam({
      name: name?.trim() || `멀티캠 ${p.sequences.filter((s) => s.multicam).length + 1}`,
      assets: vids, syncSec: sec, sync: mode, sampleRate: st.prefs.audio.sampleRate,
      fallback: { fps: 30, width: 1920, height: 1080 },
    });
    useEditor.getState().exec(cmd);
    const fps = vids[0].info.timebase;
    const starts = mc.angleStarts(sec, fps);
    useTimeline.getState().openSeq(cmd.ids.edit);
    const message = `${vids.length}앵글 멀티캠을 만들었습니다${weak.length ? ` (소리를 찾지 못해 처음에 맞춤: ${weak.join(', ')})` : ''}`;
    useMulticam.setState({ busy: false, message, offsets: starts });
    announce(message);
    return true;
  } catch (e) {
    useMulticam.setState({ busy: false, message: `만들지 못했습니다: ${(e as Error).message}` });
    return false;
  }
}

/** 지금 시퀀스 재생 헤드 아래 맨 위 멀티캠 클립과 그 소스 시퀀스 */
export function multicamAtPlayhead(p: Project | null, seq: Sequence | null) {
  if (!p || !seq) return null;
  const at = playheadOf(seq.id);
  const clip = mc.multicamClipsAt(p, seq, at)[0];
  const src = clip && mc.multicamOf(p, clip);
  return clip && src ? { clip, src, at } : null;
}

/** 멈춘 상태의 앵글 바꾸기: 재생 헤드 아래 조각의 앵글을 바꾼다 */
export function switchAngleAtPlayhead(angle: number) {
  const seq = activeSeq();
  const p = useEditor.getState().project;
  const hit = multicamAtPlayhead(p, seq);
  if (!seq || !hit) return false;
  const before = useEditor.getState().project;
  useEditor.getState().exec(seqCmd(seq.id, `멀티캠 앵글 ${angle + 1}`, (s, _ctx, pp) => mc.setAngle(s, pp, hit.clip.id, angle)));
  const ok = useEditor.getState().project !== before;
  if (ok) announce(`앵글 ${angle + 1}: ${hit.src.multicam!.angles[angle]?.name ?? ''}`);
  return ok;
}

/** 재생 중 누른 앵글 전환들을 명령 하나로 넣는다 */
export function commitAngleCuts(seqId: string, cuts: { frame: number; angle: number }[]) {
  if (!cuts.length) return;
  useEditor.getState().exec(seqCmd(seqId, `멀티캠 전환 ${cuts.length}번`, (s, _ctx, p) => mc.applyAngleCuts(s, p, cuts)));
  announce(`멀티캠 전환 ${cuts.length}번을 넣었습니다`);
}

/** 들리는 앵글 바꾸기(소스 시퀀스) */
export function setAudioAngle(srcId: string, angle: number) {
  useEditor.getState().exec(seqCmd(srcId, `멀티캠 소리 앵글 ${angle + 1}`, (s) => mc.setAudioAngle(s, angle)));
}

/** 멀티캠 클립을 지금 앵글의 원본 클립으로 펼친다(고른 시퀀스 전체) */
export function flattenActive() {
  const seq = activeSeq();
  if (!seq) return;
  useEditor.getState().exec(seqCmd(seq.id, '멀티캠 펼치기', (s, _ctx, p) => mc.flattenSequence(p, s)));
}
