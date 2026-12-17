'use client';
import { useEffect, useRef } from 'react';

export function Waveform({ peaks, position, height = 48 }: { peaks?: number[]; position?: number; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const w = (c.width = c.clientWidth * devicePixelRatio || 600);
    const h = (c.height = height * devicePixelRatio);
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = getComputedStyle(c).color;
    if (peaks?.length) {
      for (let x = 0; x < w; x++) {
        const v = peaks[Math.floor((x / w) * peaks.length)] * (h / 2);
        ctx.fillRect(x, h / 2 - v, 1, Math.max(1, v * 2));
      }
    }
    if (position !== undefined) {
      ctx.fillStyle = '#4f8cff';
      ctx.fillRect(Math.round(position * w), 0, 2, h);
    }
  }, [peaks, position, height]);
  return <canvas ref={ref} className="waveform" data-testid="waveform" data-peaks={peaks?.length ?? 0} style={{ height }} />;
}
