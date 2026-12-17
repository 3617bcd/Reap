/**
 * 내보내기용 소리 섞기. OfflineAudioContext는 창에서만 쓸 수 있어 여기서 섞고 평면 f32로 워커에 넘긴다.
 * 재생과 같은 계획(`mixPlan`)·같은 그래프(`buildMix`)를 쓴다. 원본 파일만 읽는다.
 */
import type { Project, Sequence } from '@/model/types';
import { loadBuffer } from '@/engine/audio';
import { buildMix, mixPlan } from '@/engine/mix';

export async function mixSequenceAudio(
  p: Project, seq: Sequence, range: { from: number; to: number }, files: Record<string, File>, sampleRate = seq.sampleRate || 48000,
): Promise<{ sampleRate: number; channels: Float32Array[] } | null> {
  const from = range.from / seq.fps;
  const dur = (range.to - range.from) / seq.fps;
  const plan = mixPlan(p, seq, { from, to: from + dur });
  if (!plan.segs.length || dur <= 0) return null;
  const rootOf = (id: string) => {
    const a = p.assets.find((x) => x.id === id);
    return a?.subclip?.parentId ?? id;
  };
  const bufs = new Map<string, AudioBuffer | null>();
  await Promise.all([...new Set(plan.segs.map((s) => s.seg.assetId))].map(async (id) => {
    const f = files[rootOf(id)];
    bufs.set(id, f ? await loadBuffer(`${rootOf(id)}|original|${f.size}|${f.lastModified}`, f) : null);
  }));
  if (![...bufs.values()].some(Boolean)) return null;
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: Math.max(1, Math.round(dur * sampleRate)), sampleRate });
  buildMix(ctx, plan, from, 0, (id) => bufs.get(id) ?? null);
  const out = await ctx.startRendering();
  return { sampleRate, channels: [out.getChannelData(0), out.getChannelData(1)] };
}
