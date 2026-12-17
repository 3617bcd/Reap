import type { Asset, MediaKind } from '@/model/types';

const VIDEO = ['mp4', 'm4v', 'mov', 'webm', 'mkv'];
const AUDIO = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac'];
/** svg·psd는 가져올 때 PNG로 굳힌다(`rasterize.ts`) */
const IMAGE = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'psd'];

export function extOf(name: string) {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

export function kindFromName(name: string, mime: string): MediaKind | null {
  const ext = extOf(name);
  if (VIDEO.includes(ext) || mime.startsWith('video/')) return 'video';
  if (AUDIO.includes(ext) || mime.startsWith('audio/')) return 'audio';
  if (IMAGE.includes(ext) || mime.startsWith('image/')) return 'image';
  return null;
}

export const ACCEPT = [...VIDEO, ...AUDIO, ...IMAGE].map((e) => `.${e}`).join(',');

export function formatBytes(n: number): string {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${i === 0 ? v : v.toFixed(1)} ${u[i]}`;
}

/** 서브클립은 인~아웃(양끝 포함) 길이 */
export function assetDurationFrames(a: Asset): number {
  if (a.subclip) return Math.max(1, a.subclip.outFrame - a.subclip.inFrame + 1);
  return a.info.durationFrames;
}

export function assetDurationSec(a: Asset): number {
  return assetDurationFrames(a) / a.info.timebase;
}

/** 소수 fps는 소수점 셋째 자리까지, 정수에 가까우면 정수로 */
export function tidyFps(rate: number): number {
  const r = Math.round(rate);
  return Math.abs(rate - r) < 0.01 ? r : Math.round(rate * 1000) / 1000;
}
