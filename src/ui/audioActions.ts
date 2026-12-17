/** M5 오디오 동작(메뉴·단축키·패널이 함께 쓴다). 모든 변경은 명령 버스를 지난다(되돌리기 가능). */
import { useEditor } from '@/model/store';
import { seqCmd } from '@/model/commands';
import * as au from '@/model/audio';
import * as tl from '@/model/timeline';
import type { AudioRole, Clip, MasterBus, Project, Sequence, Track } from '@/model/types';
import { loadBuffer } from '@/engine/audio';
import { editFile } from '@/engine/sources';
import { findOffset, planRemix } from '@/engine/analysis';
import { uid } from '@/model/uid';
import { useTimeline } from './timelineStore';
import { activeSeq } from './editActions';

const sel = () => useTimeline.getState().selectedClipIds;

function run(label: string, f: Parameters<typeof seqCmd>[2]) {
  const seq = activeSeq();
  if (!seq) return false;
  const before = useEditor.getState().project;
  useEditor.getState().exec(seqCmd(seq.id, label, f));
  return useEditor.getState().project !== before;
}

/** F2 고른 오디오 클립에 효과 */
export const addAudioFx = (kind: string, ids = sel()) => run(`오디오 효과 적용: ${au.audioEffectDef(kind)?.name ?? kind}`, (s) => au.addAudioFx(s, ids, kind));
export const removeAudioFx = (clipId: string, effectId: string) => run('오디오 효과 지우기', (s) => au.removeAudioFx(s, clipId, effectId));
export const toggleAudioFx = (clipId: string, effectId: string, on: boolean) => run(on ? '오디오 효과 켜기' : '오디오 효과 끄기', (s) => au.toggleAudioFx(s, clipId, effectId, on));
export const moveAudioFx = (clipId: string, effectId: string, dir: -1 | 1) => run('오디오 효과 순서', (s) => au.moveAudioFx(s, clipId, effectId, dir));

/** F2 크로스페이드(기본 1초)를 고른 오디오 클립 편집점에 */
export function applyAudioTransition(kind = au.DEFAULT_AUDIO_TRANSITION, ids = sel()) {
  const seq = activeSeq();
  if (!seq) return false;
  return run(`오디오 전환 적용: ${au.audioTransitionDef(kind)?.name ?? kind}`, (s) => au.applyAudioTransition(s, ids, kind, seq.fps));
}

/** F3 용도 태그 */
export const setRole = (role: AudioRole | null, withPreset: boolean, ids = sel()) =>
  run(role ? `용도: ${au.ROLE_LABEL[role]}${withPreset ? ' (기본 설정)' : ''}` : '용도 지우기', (s) => au.setRole(s, ids, role, withPreset));

/** F4 대화가 나오는 동안 고른 클립을 낮춘다 */
export const autoDuck = (amount: number, fade: number, ids = sel()) => run(`대화 따라 낮추기 ${amount}dB`, (s) => au.autoDuck(s, ids, { amount, fade }));

/** F5 트랙 믹서 */
export function setTrackMix(trackId: string, patch: Partial<Pick<Track, 'volume' | 'pan' | 'solo' | 'hidden'>>, label: string) {
  return run(label, (s) => au.setTrackMix(s, trackId, patch));
}
export const setMaster = (patch: Partial<MasterBus>, label: string) => run(label, (s) => au.setMaster(s, patch));

// ---------- 소리 읽기 ----------
interface Pcm { channels: Float32Array[]; sampleRate: number }

/** 클립이 쓰는 원본 구간 소리(정방향·속도 1 기준) */
async function clipPcm(p: Project, seq: Sequence, c: Clip): Promise<Pcm | null> {
  if (c.source.type !== 'asset') return null;
  const a = p.assets.find((x) => x.id === (c.source as { assetId: string }).assetId);
  const f = a && editFile(a);
  if (!a || !f) return null;
  const buf = await loadBuffer(`${a.id}|${f.kind}|${f.file.size}`, f.file);
  if (!buf) return null;
  const rate = tl.makeCtx(p, seq).rate(c);
  const s0 = Math.max(0, Math.round((c.srcIn / rate) * buf.sampleRate));
  const n = Math.round(((c.duration / seq.fps) * c.speed) * buf.sampleRate);
  const channels = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i).subarray(s0, Math.min(buf.length, s0 + n)));
  return { channels, sampleRate: buf.sampleRate };
}

export interface SyncResult { clipId: string; name: string; offsetSec: number; delta: number; score: number; ok: boolean }

/**
 * F6 고른 클립들을 소리로 맞춘다. 기준 = 가장 위(앞) 오디오 트랙의 클립(비디오에 링크된 카메라 소리가 보통 여기),
 * 나머지 클립(링크된 짝 포함)을 프레임 단위로 옮긴다.
 */
export async function syncByAudio(ids = sel()): Promise<{ ok: boolean; message: string; results: SyncResult[] }> {
  const seq = activeSeq();
  const p = useEditor.getState().project;
  if (!seq || !p) return { ok: false, message: '시퀀스가 없습니다.', results: [] };
  const auTracks = tl.tracksOf(seq, 'audio').map((t) => t.id);
  const picked = tl.linkedIds(seq, ids).map((id) => seq.clips.find((c) => c.id === id)!).filter((c) => c && auTracks.includes(c.trackId) && c.source.type === 'asset' && !c.reverse);
  if (picked.length < 2) return { ok: false, message: '소리가 있는 클립을 두 개 이상 고르세요.', results: [] };
  picked.sort((a, b) => auTracks.indexOf(a.trackId) - auTracks.indexOf(b.trackId) || a.start - b.start);
  const ref = picked[0];
  const refPcm = await clipPcm(p, seq, ref);
  if (!refPcm) return { ok: false, message: '기준 클립 소리를 읽지 못했습니다.', results: [] };
  const results: SyncResult[] = [];
  for (const c of picked.slice(1)) {
    const pcm = await clipPcm(p, seq, c);
    if (!pcm) continue;
    const { offset, score } = findOffset(refPcm, pcm);
    // c 안에서 offset초 늦게 나오는 소리를 ref와 맞추려면 c를 ref.start - offset으로
    const want = Math.round(ref.start - (offset * seq.fps) / c.speed);
    results.push({ clipId: c.id, name: c.name, offsetSec: offset, delta: want - c.start, score, ok: score > 0.2 });
  }
  const moves = results.filter((r) => r.ok && r.delta !== 0);
  let moved = true;
  if (moves.length) {
    moved = run('오디오로 맞추기', (s, ctx) => {
      let q: Sequence | null = s;
      for (const m of moves) q = q && tl.moveClips(q, [m.clipId], m.delta, 0, ctx);
      return q;
    });
  }
  const weak = results.filter((r) => !r.ok).length;
  const message = !moved
    ? '맞출 위치가 시퀀스 앞(0)보다 앞이거나 잠긴 트랙이라 옮기지 못했습니다. 기준 클립을 뒤로 옮긴 뒤 다시 하세요.'
    : `${results.length - weak}개 맞춤${weak ? `, ${weak}개는 같은 소리를 찾지 못함` : ''}`;
  return { ok: moved && weak === 0, message, results };
}

/**
 * F7 음악 클립을 target 프레임 길이로: 박자 위치에서 앞부분과 뒷부분을 잇고 이음매에 짧은 크로스페이드.
 */
export async function remixToLength(clipId: string, targetFrames: number): Promise<{ ok: boolean; message: string; bpm?: number }> {
  const seq = activeSeq();
  const p = useEditor.getState().project;
  const c = seq?.clips.find((x) => x.id === clipId);
  if (!seq || !p || !c) return { ok: false, message: '클립을 고르세요.' };
  if (c.speed !== 1 || c.reverse || c.remap) return { ok: false, message: '속도를 바꾸지 않은 클립만 맞출 수 있습니다.' };
  const pcm = await clipPcm(p, seq, c);
  if (!pcm) return { ok: false, message: '소리를 읽지 못했습니다.' };
  const plan = planRemix(pcm.channels, pcm.sampleRate, targetFrames / seq.fps);
  if (!plan) return { ok: false, message: '이 길이로는 맞출 수 없습니다(원본의 두 배까지, 앞뒤 1초는 남깁니다).' };
  const ctx = tl.makeCtx(p, seq);
  const rate = ctx.rate(c);
  const aF = Math.max(1, Math.round(plan.a * seq.fps));
  const bF = Math.round(plan.b * seq.fps);
  const ok = run(`음악 길이 맞추기: ${(targetFrames / seq.fps).toFixed(2)}초`, (s) => {
    const first: Clip = { ...c, duration: aF, transOut: undefined, keys: undefined };
    const second: Clip = {
      ...c, id: uid(), start: c.start + aF, duration: targetFrames - aF, srcIn: c.srcIn + (bF * rate) / seq.fps,
      transIn: { kind: au.DEFAULT_AUDIO_TRANSITION, duration: Math.max(2, Math.round(seq.fps / 4)) }, keys: undefined, linkId: undefined,
    };
    const rest = s.clips.filter((x) => x.id !== c.id);
    // 늘린 부분이 뒤 클립과 겹치면 하지 않는다
    if (rest.some((x) => x.trackId === c.trackId && x.start < second.start + second.duration && tl.clipEnd(x) > c.start)) return null;
    return { ...s, clips: [...rest, first, second] };
  });
  return ok ? { ok, message: `박자 ${Math.round(plan.bpm)} BPM, ${(plan.a).toFixed(2)}초에서 ${(plan.b).toFixed(2)}초로 이음`, bpm: plan.bpm } : { ok, message: '뒤에 다른 클립이 있어 늘릴 수 없습니다.' };
}
