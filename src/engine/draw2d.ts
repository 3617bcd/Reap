/**
 * D1·D2·D6 그래픽 레이어 그리기와 E6 도형 마스크(Canvas 2D). 창·워커 공용(OffscreenCanvas).
 */
import type { GfxLayer, Mask, TextLayer } from '@/model/types';

type C2D = OffscreenCanvasRenderingContext2D;

const pool = new Map<string, OffscreenCanvas>();
/** 크기·용도별 캔버스를 다시 쓴다(매 프레임 새로 만들지 않게). 깨끗이 지워서 준다 */
function canvas(tag: string, w: number, h: number): { c: OffscreenCanvas; g: C2D } {
  const key = `${tag}:${w}x${h}`;
  let c = pool.get(key);
  if (!c) {
    if (pool.size > 32) pool.clear();
    c = new OffscreenCanvas(w, h);
    pool.set(key, c);
  }
  const g = c.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.filter = 'none';
  g.clearRect(0, 0, w, h);
  return { c, g };
}

export const fontOf = (l: TextLayer) => `${l.italic ? 'italic ' : ''}${l.bold ? 700 : 400} ${l.size}px ${/\s/.test(l.font) ? `"${l.font}"` : l.font}`;

/** 텍스트 레이어의 글 상자 크기(배율 전) */
export function measureText(l: TextLayer): { w: number; h: number } {
  const { g } = canvas('measure', 4, 4);
  g.font = fontOf(l);
  const lines = l.text.split('\n');
  return { w: Math.max(1, ...lines.map((x) => g.measureText(x).width)), h: lines.length * l.size * 1.2 };
}

function drawText(g: C2D, l: TextLayer) {
  g.font = fontOf(l);
  g.textBaseline = 'middle';
  g.textAlign = l.align;
  const lines = l.text.split('\n');
  const lh = l.size * 1.2;
  const { w, h } = measureText(l);
  const x0 = l.align === 'left' ? -w / 2 : l.align === 'right' ? w / 2 : 0;
  if (l.background && l.background.opacity > 0) {
    const p = l.background.pad;
    g.save();
    g.globalAlpha *= l.background.opacity / 100;
    g.fillStyle = l.background.color;
    g.fillRect(-w / 2 - p, -h / 2 - p, w + 2 * p, h + 2 * p);
    g.restore();
  }
  lines.forEach((line, i) => {
    const y = -h / 2 + lh * (i + 0.5);
    if (l.stroke && l.stroke.width > 0) {
      g.save();
      g.lineJoin = 'round';
      g.lineWidth = l.stroke.width * 2;
      g.strokeStyle = l.stroke.color;
      if (l.shadow) { g.shadowColor = l.shadow.color; g.shadowBlur = l.shadow.blur; g.shadowOffsetX = l.shadow.dx; g.shadowOffsetY = l.shadow.dy; }
      g.strokeText(line, x0, y);
      g.restore();
    }
    g.save();
    if (l.shadow && !(l.stroke && l.stroke.width > 0)) { g.shadowColor = l.shadow.color; g.shadowBlur = l.shadow.blur; g.shadowOffsetX = l.shadow.dx; g.shadowOffsetY = l.shadow.dy; }
    g.fillStyle = l.color;
    g.fillText(line, x0, y);
    g.restore();
  });
}

function shapePath(g: C2D | OffscreenCanvasRenderingContext2D, shape: 'rect' | 'ellipse' | 'pen', x: number, y: number, w: number, h: number, radius: number, points?: { x: number; y: number }[]) {
  g.beginPath();
  if (shape === 'rect') g.roundRect(x - w / 2, y - h / 2, Math.max(0, w), Math.max(0, h), Math.max(0, Math.min(radius, w / 2, h / 2)));
  else if (shape === 'ellipse') g.ellipse(x, y, Math.max(0, w / 2), Math.max(0, h / 2), 0, 0, Math.PI * 2);
  else if (points && points.length >= 2) {
    g.moveTo(x + points[0].x, y + points[0].y);
    for (const p of points.slice(1)) g.lineTo(x + p.x, y + p.y);
    g.closePath();
  }
}

/** D6 그림 레이어가 쓸 그림(자산 id → 그림). 없는 그림은 건너뛴다 */
export type GfxImages = Map<string, CanvasImageSource & { width: number; height: number }>;

/** 그래픽 레이어들을 W×H(시퀀스 크기) 화면에 그린다. g는 시퀀스 좌표로 맞춰져 있어야 한다 */
export function drawGraphic(g: C2D, layers: GfxLayer[], W: number, H: number, images?: GfxImages) {
  for (const l of layers) {
    if (l.opacity <= 0 || l.scale <= 0) continue;
    g.save();
    g.translate(W / 2 + l.x, H / 2 + l.y);
    g.rotate((l.rotation * Math.PI) / 180);
    g.scale(l.scale / 100, l.scale / 100);
    g.globalAlpha *= Math.min(1, l.opacity / 100);
    if (l.kind === 'text') drawText(g, l);
    else if (l.kind === 'image') {
      const im = images?.get(l.assetId);
      if (im) { g.imageSmoothingQuality = 'high'; g.drawImage(im, -l.w / 2, -l.h / 2, l.w, l.h); }
    } else {
      shapePath(g, l.shape, 0, 0, l.w, l.h, l.radius, l.points);
      if (l.fillOn) { g.fillStyle = l.fill; g.fill(); }
      if (l.strokeWidth > 0) { g.lineWidth = l.strokeWidth; g.strokeStyle = l.stroke; g.lineJoin = 'round'; g.stroke(); }
    }
    g.restore();
  }
}

/** 그래픽 클립의 화면 한 장(시퀀스 크기 / 품질) */
export function renderGraphic(layers: GfxLayer[], W: number, H: number, quality: number, images?: GfxImages): OffscreenCanvas {
  const c = new OffscreenCanvas(Math.max(1, Math.round(W / quality)), Math.max(1, Math.round(H / quality)));
  const g = c.getContext('2d')!;
  g.scale(1 / quality, 1 / quality);
  drawGraphic(g, layers, W, H, images);
  return c;
}

/**
 * E6 도형 마스크를 그림(iw×ih 픽셀)에 적용한다. px = 그림 픽셀 / 시퀀스 픽셀(깃털·확장 단위 맞춤).
 * 마스크마다: 도형(확장 반영) → 깃털(흐림) → 반전 → 불투명도로 더하거나(add) 뺀다(subtract).
 */
export function applyMasks(img: CanvasImageSource, iw: number, ih: number, masks: Mask[], px: number): OffscreenCanvas {
  const { c: mc, g: mg } = canvas('mask', iw, ih);
  if (masks[0]?.mode === 'subtract') { mg.fillStyle = '#fff'; mg.fillRect(0, 0, iw, ih); }
  for (const m of masks) {
    if (m.opacity <= 0) continue;
    const e = m.expansion * px;
    const { c: sc, g: sg } = canvas('shape', iw, ih);
    sg.fillStyle = '#fff';
    const pts = m.points?.map((p) => ({ x: p.x * iw, y: p.y * ih }));
    if (m.shape === 'pen') {
      if (!pts || pts.length < 3) continue;
      shapePath(sg, 'pen', 0, 0, 0, 0, 0, pts);
      sg.fill();
      if (e !== 0) {
        sg.lineJoin = 'round';
        sg.lineWidth = Math.abs(e) * 2;
        sg.strokeStyle = '#fff';
        if (e < 0) sg.globalCompositeOperation = 'destination-out';
        sg.stroke();
        sg.globalCompositeOperation = 'source-over';
      }
    } else {
      shapePath(sg, m.shape, m.cx * iw, m.cy * ih, m.w * iw + 2 * e, m.h * ih + 2 * e, 0);
      sg.fill();
    }
    const { c: fc, g: fg } = canvas('feather', iw, ih);
    if (m.invert) { fg.fillStyle = '#fff'; fg.fillRect(0, 0, iw, ih); fg.globalCompositeOperation = 'destination-out'; }
    const blur = Math.max(0, m.feather * px) / 2;
    if (blur > 0.25) fg.filter = `blur(${blur}px)`;
    fg.drawImage(sc, 0, 0);
    fg.filter = 'none';
    mg.globalAlpha = Math.min(1, m.opacity / 100);
    mg.globalCompositeOperation = m.mode === 'subtract' ? 'destination-out' : 'source-over';
    mg.drawImage(fc, 0, 0);
    mg.globalAlpha = 1;
    mg.globalCompositeOperation = 'source-over';
  }
  const { c: oc, g: og } = canvas('masked', iw, ih);
  og.drawImage(img, 0, 0, iw, ih);
  og.globalCompositeOperation = 'destination-in';
  og.drawImage(mc, 0, 0);
  return oc;
}

/**
 * E10 손떨림 보정: 그림(iw×ih)을 2D 변환 m(a, b, c, d, e, f)으로 옮겨 같은 크기에 그린다.
 * 확대로 가장자리가 차도록 분석 때 고른 배율이 m에 들어 있다.
 */
export function applyStab(img: CanvasImageSource, iw: number, ih: number, m: [number, number, number, number, number, number]): OffscreenCanvas {
  const { c, g } = canvas('stab', iw, ih);
  g.imageSmoothingQuality = 'high';
  g.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
  g.drawImage(img, 0, 0, iw, ih);
  g.setTransform(1, 0, 0, 1, 0, 0);
  return c;
}
