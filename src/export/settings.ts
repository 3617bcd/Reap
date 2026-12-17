/**
 * H2 파일 내보내기 설정과 H4 플랫폼 규격 프리셋.
 * 프리셋은 크기·프레임레이트 상한·비트레이트만 정한다. 게시 연동은 하지 않는다(brief H4: 규격 프리셋만).
 */
import type { Sequence } from '@/model/types';

export type ContainerId = 'mp4' | 'webm';
export type VideoCodecId = 'avc' | 'vp9' | 'av1';
export type AudioCodecId = 'aac' | 'opus';
/** 화면 비율이 시퀀스와 다를 때: 맞춤(검은 띠) 또는 채움(잘라 냄) */
export type FitMode = 'fit' | 'fill';

export interface ExportSettings {
  container: ContainerId;
  videoCodec: VideoCodecId;
  audioCodec: AudioCodecId;
  width: number;
  height: number;
  /** 비디오 비트레이트(bps) */
  videoBitrate: number;
  /** 오디오 비트레이트(bps) */
  audioBitrate: number;
  /** 소리를 넣는가 */
  audio: boolean;
  fit: FitMode;
  /** 프레임레이트 상한. 시퀀스가 더 빠르면 이 값으로 줄인다(0 = 시퀀스 그대로) */
  maxFps: number;
  /** C4 보이는 자막 트랙을 화면에 새긴다(없으면 새긴다) */
  captions?: boolean;
  /** H5 출처 정보(C2PA)를 넣는다(MP4만). 작성자는 비우면 넣지 않는다 */
  provenance?: boolean;
  author?: string;
}

export interface ExportPreset {
  id: string;
  group: 'general' | 'social';
  label: string;
  /** 시퀀스 크기를 그대로 쓸 때 null */
  size: { w: number; h: number } | null;
  container: ContainerId;
  videoCodec: VideoCodecId;
  /** Mbps. 크기에 비례하는 값은 null(아래 autoBitrate) */
  mbps: number | null;
  maxFps: number;
  note?: string;
}

export const EXPORT_PRESETS: ExportPreset[] = [
  { id: 'match-high', group: 'general', label: '시퀀스 설정 일치 (고품질 H.264)', size: null, container: 'mp4', videoCodec: 'avc', mbps: null, maxFps: 0 },
  { id: 'h264-1080', group: 'general', label: 'H.264 1080p', size: { w: 1920, h: 1080 }, container: 'mp4', videoCodec: 'avc', mbps: 10, maxFps: 0 },
  { id: 'h264-720', group: 'general', label: 'H.264 720p', size: { w: 1280, h: 720 }, container: 'mp4', videoCodec: 'avc', mbps: 5, maxFps: 0 },
  { id: 'vp9-1080', group: 'general', label: 'WebM VP9 1080p', size: { w: 1920, h: 1080 }, container: 'webm', videoCodec: 'vp9', mbps: 8, maxFps: 0 },
  { id: 'yt-1080', group: 'social', label: 'YouTube 1080p', size: { w: 1920, h: 1080 }, container: 'mp4', videoCodec: 'avc', mbps: 12, maxFps: 60 },
  { id: 'yt-2160', group: 'social', label: 'YouTube 4K', size: { w: 3840, h: 2160 }, container: 'mp4', videoCodec: 'avc', mbps: 45, maxFps: 60 },
  { id: 'vertical-1080', group: 'social', label: '세로 숏폼 1080×1920 (쇼츠·릴스·틱톡)', size: { w: 1080, h: 1920 }, container: 'mp4', videoCodec: 'avc', mbps: 10, maxFps: 60 },
  { id: 'square-1080', group: 'social', label: '정사각 1080×1080 (피드)', size: { w: 1080, h: 1080 }, container: 'mp4', videoCodec: 'avc', mbps: 8, maxFps: 30 },
  { id: 'feed-45', group: 'social', label: '세로 4:5 1080×1350 (피드)', size: { w: 1080, h: 1350 }, container: 'mp4', videoCodec: 'avc', mbps: 8, maxFps: 30 },
  { id: 'x-720', group: 'social', label: 'X 720p', size: { w: 1280, h: 720 }, container: 'mp4', videoCodec: 'avc', mbps: 5, maxFps: 60 },
];

/** 크기에 맞춘 기본 비트레이트: 1080p30 ≈ 12Mbps 를 기준으로 화소·fps에 비례(최소 1Mbps) */
export function autoBitrate(w: number, h: number, fps: number): number {
  const v = 12_000_000 * ((w * h) / (1920 * 1080)) * Math.max(0.5, fps / 30);
  return Math.max(1_000_000, Math.round(v / 100_000) * 100_000);
}

/** H.264 인코더는 짝수 크기만 받는다 */
export const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export function settingsFromPreset(preset: ExportPreset, seq: Sequence): ExportSettings {
  const w = even(preset.size?.w ?? seq.width);
  const h = even(preset.size?.h ?? seq.height);
  const fps = outputFps(seq.fps, preset.maxFps);
  return {
    container: preset.container,
    videoCodec: preset.videoCodec,
    audioCodec: preset.container === 'webm' ? 'opus' : 'aac',
    width: w,
    height: h,
    videoBitrate: preset.mbps ? preset.mbps * 1_000_000 : autoBitrate(w, h, fps),
    audioBitrate: 192_000,
    audio: true,
    fit: 'fit',
    maxFps: preset.maxFps,
  };
}

export function outputFps(seqFps: number, maxFps: number): number {
  return maxFps > 0 && seqFps > maxFps ? maxFps : seqFps;
}

/** 형식마다 쓸 수 있는 코덱 */
export const CODECS: Record<ContainerId, { video: VideoCodecId[]; audio: AudioCodecId[] }> = {
  mp4: { video: ['avc', 'av1', 'vp9'], audio: ['aac', 'opus'] },
  webm: { video: ['vp9', 'av1'], audio: ['opus'] },
};

export const CODEC_LABEL: Record<VideoCodecId | AudioCodecId, string> = {
  avc: 'H.264', vp9: 'VP9', av1: 'AV1', aac: 'AAC', opus: 'Opus',
};

/** 설정을 형식에 맞게 고친다(형식을 바꿨을 때 남은 코덱 정리) */
export function normalizeSettings(s: ExportSettings): ExportSettings {
  const c = CODECS[s.container];
  return {
    ...s,
    width: even(s.width),
    height: even(s.height),
    videoCodec: c.video.includes(s.videoCodec) ? s.videoCodec : c.video[0],
    audioCodec: c.audio.includes(s.audioCodec) ? s.audioCodec : c.audio[0],
  };
}

export function extOf(s: ExportSettings) {
  return s.container === 'webm' ? 'webm' : 'mp4';
}

/** 예상 파일 크기(바이트) */
export function estimateBytes(s: ExportSettings, seconds: number) {
  return Math.round(((s.videoBitrate + (s.audio ? s.audioBitrate : 0)) * seconds) / 8);
}

/** 원본 화면(W×H)을 출력(w×h)에 놓는 사각형. fit = 다 보이게, fill = 꽉 채우게 */
export function placeRect(W: number, H: number, w: number, h: number, fit: FitMode) {
  const k = fit === 'fit' ? Math.min(w / W, h / H) : Math.max(w / W, h / H);
  const dw = W * k;
  const dh = H * k;
  return { x: (w - dw) / 2, y: (h - dh) / 2, w: dw, h: dh };
}

/** 파일 이름에 쓸 수 없는 문자를 뺀다 */
export function safeFileName(name: string) {
  return name.replace(/[^\p{L}\p{N} _.-]/gu, '').trim() || 'export';
}
