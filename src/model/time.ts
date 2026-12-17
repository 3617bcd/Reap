import type { Frames } from './types';

const pad = (n: number) => String(n).padStart(2, '0');

/** 정수 프레임 → HH:MM:SS:FF (비드롭 프레임). 표시 전용. */
export function framesToTimecode(frames: Frames, fps: number): string {
  const f = Math.max(0, Math.trunc(frames));
  const totalSec = Math.floor(f / fps);
  return `${pad(Math.floor(totalSec / 3600))}:${pad(Math.floor(totalSec / 60) % 60)}:${pad(totalSec % 60)}:${pad(f % fps)}`;
}

/** "HH:MM:SS:FF", "SS:FF", 또는 프레임 수 → 정수 프레임. 읽을 수 없으면 null */
export function parseTimecode(text: string, fps: number): Frames | null {
  const t = text.trim();
  if (/^\d+$/.test(t)) return Number(t);
  if (!/^\d+(:\d+){1,3}$/.test(t)) return null;
  const parts = t.split(':').map(Number);
  while (parts.length < 4) parts.unshift(0);
  const [h, m, s, f] = parts;
  return ((h * 60 + m) * 60 + s) * fps + f;
}
