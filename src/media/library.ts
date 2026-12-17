import type { MediaKind } from '@/model/types';
import { opfsRead, opfsWrite } from '@/storage/opfs';

/**
 * A11 자료 라이브러리: 외부 서비스 없이 앱이 직접 만드는 기본 자료.
 * 외부 무료 자료 API는 키를 넣는 제공자 계층(M8)에서 붙인다.
 */
export interface LibraryItem { id: string; name: string; kind: MediaKind; tags: string[]; ext: 'png' | 'wav'; make: () => Promise<Blob> }

async function png(draw: (ctx: OffscreenCanvasRenderingContext2D, w: number, h: number) => void): Promise<Blob> {
  const c = new OffscreenCanvas(1920, 1080);
  draw(c.getContext('2d')!, 1920, 1080);
  return c.convertToBlob({ type: 'image/png' });
}

function wav(seconds: number, gen: (t: number) => number, sampleRate = 48000): Blob {
  const n = Math.round(seconds * sampleRate);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, gen(i / sampleRate))) * 32767, true);
  return new Blob([buf], { type: 'audio/wav' });
}

const solid = (color: string) => () => png((ctx, w, h) => { ctx.fillStyle = color; ctx.fillRect(0, 0, w, h); });
const DB18 = 10 ** (-18 / 20);

export const LIBRARY: LibraryItem[] = [
  {
    id: 'bars', name: '컬러 막대', kind: 'image', ext: 'png', tags: ['막대', '테스트', '색 확인'],
    make: () => png((ctx, w, h) => {
      const cols = ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0'];
      cols.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect((i * w) / 7, 0, Math.ceil(w / 7), h * 0.75); });
      const g = ctx.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#000'); g.addColorStop(1, '#fff');
      ctx.fillStyle = g; ctx.fillRect(0, h * 0.75, w, h * 0.25);
    }),
  },
  { id: 'black', name: '검정 단색', kind: 'image', ext: 'png', tags: ['단색', '배경'], make: solid('#000') },
  { id: 'white', name: '흰색 단색', kind: 'image', ext: 'png', tags: ['단색', '배경'], make: solid('#fff') },
  {
    id: 'gradient', name: '파랑 그라데이션', kind: 'image', ext: 'png', tags: ['배경', '그라데이션'],
    make: () => png((ctx, w, h) => { const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#1b3a8a'); g.addColorStop(1, '#0a0f24'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); }),
  },
  { id: 'tone1k', name: '기준 톤 1kHz (10초)', kind: 'audio', ext: 'wav', tags: ['오디오', '레벨', '-18dBFS'], make: async () => wav(10, (t) => DB18 * Math.sin(2 * Math.PI * 1000 * t)) },
  { id: 'silence', name: '무음 (10초)', kind: 'audio', ext: 'wav', tags: ['오디오', '빈 소리'], make: async () => wav(10, () => 0) },
];

export function searchLibrary(q: string) {
  const s = q.trim().toLowerCase();
  if (!s) return LIBRARY;
  return LIBRARY.filter((i) => i.name.toLowerCase().includes(s) || i.tags.some((t) => t.toLowerCase().includes(s)));
}

/** 자료 파일은 OPFS에 한 번만 만들고 다시 쓴다. */
export async function libraryFile(item: LibraryItem): Promise<{ file: File; path: string }> {
  const path = `library/${item.id}.${item.ext}`;
  let f = await opfsRead(path);
  if (!f) {
    await opfsWrite(path, await item.make());
    f = await opfsRead(path);
  }
  const named = new File([f!], `${item.name}.${item.ext}`, { type: item.ext === 'png' ? 'image/png' : 'audio/wav', lastModified: f!.lastModified });
  return { file: named, path };
}
