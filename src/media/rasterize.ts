/**
 * D6 그래픽 파일 굳히기: SVG·PSD는 워커(내보내기)에서 그릴 수 없거나 브라우저가 읽지 못하므로
 * 가져올 때 PNG로 한 번 그려 앱 저장소(OPFS `graphics/`)에 둔다. 원본 파일은 바꾸지 않는다.
 */
import { extOf } from './probe-utils';
import { parsePsd } from './psd';

export const RASTER_EXT = ['svg', 'psd'];
export const needsRaster = (name: string, mime = '') => RASTER_EXT.includes(extOf(name)) || mime === 'image/svg+xml' || mime === 'image/vnd.adobe.photoshop';

const MAX = 4096;
const DEFAULT = 1024;

/**
 * SVG를 그릴 픽셀 크기. width·height(단위 없거나 px)가 있으면 그대로, 없으면 viewBox 비율로 긴 변 1024,
 * 둘 다 없으면 1024×1024. 긴 변이 4096을 넘으면 비율을 지켜 줄인다. 순수 함수.
 */
export function svgTargetSize(svg: string): { w: number; h: number } {
  const tag = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? '';
  const attr = (n: string) => new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1];
  const px = (x?: string) => (x && /^\s*[\d.]+\s*(px)?\s*$/i.test(x) ? parseFloat(x) : NaN);
  let w = px(attr('width'));
  let h = px(attr('height'));
  const vb = attr('viewBox')?.trim().split(/[\s,]+/).map(Number);
  const vw = vb && vb.length === 4 && vb[2] > 0 ? vb[2] : NaN;
  const vh = vb && vb.length === 4 && vb[3] > 0 ? vb[3] : NaN;
  if (!(w > 0 && h > 0)) {
    if (w > 0 && vw && vh) h = (w * vh) / vw;
    else if (h > 0 && vw && vh) w = (h * vw) / vh;
    else if (vw && vh) { const k = DEFAULT / Math.max(vw, vh); w = vw * k; h = vh * k; }
    else { w = DEFAULT; h = DEFAULT; }
  }
  const k = Math.min(1, MAX / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** SVG 글의 width·height를 그릴 크기로 바꿔 쓴다(크기 없는 SVG도 원하는 해상도로 그리게) */
function sized(svg: string, w: number, h: number): string {
  return svg.replace(/<svg\b[^>]*>/i, (tag) => {
    let t = tag.replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, '');
    if (!/\sviewBox\s*=/i.test(t)) {
      const s = svgTargetSize(svg);
      t = t.replace(/^<svg/i, `<svg viewBox="0 0 ${s.w} ${s.h}"`);
    }
    if (!/\sxmlns\s*=/i.test(t)) t = t.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    return t.replace(/^<svg/i, `<svg width="${w}" height="${h}"`);
  });
}

async function svgToPng(file: File): Promise<Blob> {
  const text = await file.text();
  const { w, h } = svgTargetSize(text);
  const url = URL.createObjectURL(new Blob([sized(text, w, h)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error('SVG를 그릴 수 없습니다(문법 오류 또는 외부 자원).'); });
    const c = new OffscreenCanvas(w, h);
    c.getContext('2d')!.drawImage(img, 0, 0, w, h);
    return c.convertToBlob({ type: 'image/png' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function psdToPng(file: File): Promise<Blob> {
  const { width, height, data } = parsePsd(await file.arrayBuffer());
  const c = new OffscreenCanvas(width, height);
  c.getContext('2d')!.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  return c.convertToBlob({ type: 'image/png' });
}

/** SVG·PSD → PNG 파일(이름은 원래 이름 + .png) */
export async function rasterizeFile(file: File): Promise<File> {
  const blob = extOf(file.name) === 'psd' || file.type === 'image/vnd.adobe.photoshop' ? await psdToPng(file) : await svgToPng(file);
  return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.png`, { type: 'image/png', lastModified: Date.now() });
}
