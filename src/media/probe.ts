import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import type { MediaInfo, MediaKind } from '@/model/types';
import { kindFromName, tidyFps } from './probe-utils';

export const STILL_FRAMES = 150; // 이미지 기본 길이 5초(30fps 기준)

/** A2: 파일 앞부분만 읽어 형식·길이·코덱을 알아낸다(큰 파일도 전부 읽지 않는다). */
export async function probeFile(file: File): Promise<{ kind: MediaKind; info: MediaInfo }> {
  const guess = kindFromName(file.name, file.type);
  if (!guess) throw new Error('지원하지 않는 형식');
  const base = { mime: file.type, sizeBytes: file.size, lastModified: file.lastModified };

  if (guess === 'image') {
    const bmp = await createImageBitmap(file);
    const info: MediaInfo = { ...base, container: file.type || 'image', timebase: 30, durationFrames: STILL_FRAMES, durationSec: STILL_FRAMES / 30, width: bmp.width, height: bmp.height };
    bmp.close();
    return { kind: 'image', info };
  }

  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const format = await input.getFormat();
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const info: MediaInfo = { ...base, container: format.name, mime: file.type || format.mimeType, timebase: 30, durationFrames: 0, durationSec: 0 };
    if (audio) {
      info.audioCodec = (await audio.getCodec()) ?? undefined;
      info.sampleRate = await audio.getSampleRate();
      info.channels = await audio.getNumberOfChannels();
    }
    if (video) {
      info.videoCodec = (await video.getCodec()) ?? undefined;
      info.width = await video.getDisplayWidth();
      info.height = await video.getDisplayHeight();
      const stats = await video.computePacketStats(120);
      const fps = Number.isFinite(stats.averagePacketRate) && stats.averagePacketRate > 0 ? tidyFps(stats.averagePacketRate) : 30;
      info.fps = fps;
      info.timebase = Math.round(fps);
      info.durationSec = await input.computeDuration([video]);
      info.durationFrames = Math.round(info.durationSec * fps);
      return { kind: 'video', info };
    }
    if (audio) {
      info.durationSec = await input.computeDuration([audio]);
      info.durationFrames = Math.round(info.durationSec * 30);
      return { kind: 'audio', info };
    }
    throw new Error('영상·음성 트랙이 없음');
  } finally {
    input.dispose();
  }
}
