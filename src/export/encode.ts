/**
 * H2·H1 인코딩 핵심. 워커 안에서 돈다(창 전용 API·상태 저장소를 쓰지 않는다).
 * 프레임은 재생과 같은 합성기(`renderSequenceFrame`)로 그리고, 파일은 원본만 읽는다(A7 `resolveSource({purpose:'export'})`).
 */
import {
  AudioSample, AudioSampleSource, CanvasSource, Mp4OutputFormat, Output, WebMOutputFormat,
  canEncodeAudio, canEncodeVideo, QUALITY_HIGH, type Target,
} from 'mediabunny';
import type { Asset, Project, Sequence } from '@/model/types';
import { resolveSource } from '@/media/resolve';
import { prefetch, renderSequenceFrame, type FileFor } from '@/engine/render';
import { outputFps, placeRect, type ExportSettings } from './settings';

export interface FrameRange { from: number; to: number }

export interface EncodeJob {
  project: Project;
  seqId: string;
  /** 시퀀스 프레임 [from, to) */
  range: FrameRange;
  settings: ExportSettings;
  /** 원본 자산 id(서브클립이면 부모) → 원본 파일 */
  files: Record<string, File>;
  /** 창에서 미리 섞은 소리(평면 f32). 없으면 소리 없이 */
  audio?: { sampleRate: number; channels: Float32Array[] } | null;
  /** C4 보이는 자막 트랙을 화면에 새긴다 */
  captions?: boolean;
}

export interface EncodeResult { frames: number; seconds: number; videoCodec: string; audioCodec: string | null }

const rootId = (a: Asset) => a.subclip?.parentId ?? a.id;

/** 내보내기 파일 규칙: 언제나 원본. 원본이 없으면 그리지 못한다(프록시로 대신하지 않는다). */
export function exportFileFor(files: Record<string, File>): FileFor {
  return (a) => {
    const kind = resolveSource({ purpose: 'export', proxyReady: false, useProxies: false });
    const f = files[rootId(a)];
    return f ? { file: f, kind } : null;
  };
}

/** 출력 프레임 i가 보여 줄 시퀀스 프레임(프레임레이트 상한으로 줄일 때 건너뛴다) */
export function outputFrameMap(range: FrameRange, seqFps: number, outFps: number) {
  const count = Math.max(0, Math.round(((range.to - range.from) * outFps) / seqFps));
  return { count, at: (i: number) => range.from + Math.floor((i * seqFps) / outFps + 1e-9) };
}

let aacReady: Promise<void> | null = null;
async function ensureAac() {
  if (await canEncodeAudio('aac')) return;
  // 브라우저에 AAC 인코더가 없으면(리눅스 Chromium 등) WASM 인코더를 쓴다
  aacReady ??= import('@mediabunny/aac-encoder').then((m) => m.registerAacEncoder());
  await aacReady;
}

export async function encodeSequence(
  job: EncodeJob,
  target: Target,
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<EncodeResult> {
  const p = job.project;
  const seq = p.sequences.find((s) => s.id === job.seqId) as Sequence | undefined;
  if (!seq) throw new Error('시퀀스를 찾지 못했습니다.');
  const st = job.settings;
  const fps = outputFps(seq.fps, st.maxFps);
  const map = outputFrameMap(job.range, seq.fps, fps);
  if (map.count <= 0) throw new Error('내보낼 구간이 비어 있습니다.');

  if (!(await canEncodeVideo(st.videoCodec, { width: st.width, height: st.height, bitrate: st.videoBitrate }))) {
    throw new Error(`이 브라우저는 ${st.width}×${st.height} ${st.videoCodec.toUpperCase()} 인코딩을 지원하지 않습니다.`);
  }
  const withAudio = st.audio && !!job.audio && job.audio.channels.length > 0;
  if (withAudio && st.audioCodec === 'aac') await ensureAac();
  if (withAudio && !(await canEncodeAudio(st.audioCodec, { sampleRate: job.audio!.sampleRate, numberOfChannels: job.audio!.channels.length, bitrate: st.audioBitrate }))) {
    throw new Error(`이 브라우저는 ${st.audioCodec.toUpperCase()} 오디오 인코딩을 지원하지 않습니다.`);
  }

  // 출력 캔버스. 비율이 같으면 바로 그리고, 다르면 시퀀스 화면을 맞춤·채움으로 놓는다
  const out = new OffscreenCanvas(st.width, st.height);
  const og = out.getContext('2d')!;
  const sameAspect = Math.abs(seq.width / seq.height - st.width / st.height) < 1e-3;
  const rect = sameAspect ? { x: 0, y: 0, w: st.width, h: st.height } : placeRect(seq.width, seq.height, st.width, st.height, st.fit);
  const work = sameAspect ? out : new OffscreenCanvas(Math.max(2, Math.round(rect.w)), Math.max(2, Math.round(rect.h)));
  const wg = work.getContext('2d')!;
  const quality = Math.max(1, Math.min(seq.width / work.width, seq.height / work.height));
  const fileFor = exportFileFor(job.files);

  const output = new Output({
    format: st.container === 'webm' ? new WebMOutputFormat() : new Mp4OutputFormat(),
    target,
  });
  const video = new CanvasSource(out, {
    codec: st.videoCodec,
    bitrate: st.videoBitrate || QUALITY_HIGH,
    keyFrameInterval: 1,
    latencyMode: 'quality',
  });
  output.addVideoTrack(video, { frameRate: fps });
  let audioSrc: AudioSampleSource | null = null;
  if (withAudio) {
    audioSrc = new AudioSampleSource({ codec: st.audioCodec, bitrate: st.audioBitrate });
    output.addAudioTrack(audioSrc);
  }
  await output.start();

  // 소리는 1초씩 영상과 번갈아 넣는다(결합기가 쌓아 두지 않게)
  const a = job.audio;
  const sr = a?.sampleRate ?? 48000;
  const audioStart = Math.round((job.range.from / seq.fps) * sr);
  const audioEnd = audioStart + Math.round((map.count / fps) * sr);
  let audioPos = audioStart;
  const pushAudioUntil = async (sec: number) => {
    if (!audioSrc || !a) return;
    const until = Math.min(audioEnd, audioStart + Math.round(sec * sr));
    while (audioPos < until) {
      const n = Math.min(sr, until - audioPos);
      const data = new Float32Array(n * a.channels.length);
      a.channels.forEach((ch, i) => {
        const part = ch.subarray(Math.min(ch.length, audioPos), Math.min(ch.length, audioPos + n));
        data.set(part, i * n);
      });
      const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: a.channels.length, sampleRate: sr, timestamp: (audioPos - audioStart) / sr });
      await audioSrc.add(sample);
      sample.close();
      audioPos += n;
    }
  };

  try {
    let lastReport = 0;
    for (let i = 0; i < map.count; i++) {
      if (signal?.aborted) throw new DOMException('취소됨', 'AbortError');
      const f = map.at(i);
      prefetch(p, seq, f + 1, 6, quality, fileFor);
      const r = await renderSequenceFrame(wg, p, seq, f, { quality, wait: true, fileFor, captions: !!job.captions });
      if (!r.complete) throw new Error(`${f}번 프레임을 그리지 못했습니다(원본 파일 연결을 확인하세요).`);
      if (!sameAspect) {
        og.fillStyle = '#000';
        og.fillRect(0, 0, st.width, st.height);
        og.drawImage(work, rect.x, rect.y, rect.w, rect.h);
      }
      await video.add(i / fps, 1 / fps);
      if ((i + 1) % fps === 0) await pushAudioUntil((i + 1) / fps + 1);
      const now = Date.now();
      if (now - lastReport > 100 || i === map.count - 1) { lastReport = now; onProgress(i + 1, map.count); }
    }
    await pushAudioUntil(map.count / fps + 1);
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  }
  return { frames: map.count, seconds: map.count / fps, videoCodec: st.videoCodec, audioCodec: withAudio ? st.audioCodec : null };
}
