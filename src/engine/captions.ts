/**
 * C4·C5 자막 그리기(창·내보내기 워커 공용). 보이는 자막 트랙의 지금 자막을 화면 맨 위에 그린다.
 * 글 크기는 1080 높이 기준 픽셀(다른 크기 시퀀스는 비례), 줄은 최대 폭에서 띄어쓰기 단위로 나눈다.
 */
import type { CaptionItem, CaptionStyle, Sequence, TextLayer } from '@/model/types';
import { captionAt, visibleCaptionTracks } from '@/model/captions';
import { textFontPending } from './fonts';

type C2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const fontSpec = (st: CaptionStyle, px: number) => `${st.bold ? 700 : 400} ${px}px ${/\s/.test(st.font) ? `"${st.font}"` : st.font}, system-ui, sans-serif`;

/** 지금 화면에 보일 자막들(트랙별) */
export function captionsAt(seq: Sequence, frame: number): { style: CaptionStyle; item: CaptionItem }[] {
  const out: { style: CaptionStyle; item: CaptionItem }[] = [];
  for (const t of visibleCaptionTracks(seq)) {
    const item = captionAt(t, frame);
    if (item) out.push({ style: t.style, item });
  }
  return out;
}

/** 웹 글꼴(쓰인 글자 조각) 준비. 다 됐으면 null */
export function captionFontsPending(seq: Sequence, frame: number): Promise<void> | null {
  const ps = captionsAt(seq, frame).map(({ style, item }) => textFontPending({
    kind: 'text', font: style.font, bold: style.bold, italic: false, size: style.size, text: item.text,
  } as TextLayer)).filter((x): x is Promise<void> => !!x);
  return ps.length ? Promise.all(ps).then(() => undefined) : null;
}

interface Tok { text: string; w: number; i: number }

/** 띄어쓰기 단위로 줄 나누기(한 단어가 폭보다 길면 그 단어만 한 줄) */
function wrap(g: C2D, words: string[], maxW: number, space: number): Tok[][] {
  const lines: Tok[][] = [];
  let cur: Tok[] = [];
  let w = 0;
  words.forEach((text, i) => {
    const tw = g.measureText(text).width;
    if (cur.length && w + space + tw > maxW) { lines.push(cur); cur = []; w = 0; }
    w += (cur.length ? space : 0) + tw;
    cur.push({ text, w: tw, i });
  });
  if (cur.length) lines.push(cur);
  return lines;
}

function roundRect(g: C2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

const hexA = (hex: string, a: number) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
};

/** 자막 하나 그리기. g는 시퀀스 좌표(seq.width × seq.height)로 맞춰 둔 상태 */
export function drawCaption(g: C2D, seq: Sequence, style: CaptionStyle, item: CaptionItem, frame: number) {
  const px = Math.max(8, (style.size * seq.height) / 1080);
  g.save();
  g.font = fontSpec(style, px);
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  const words = item.words?.length ? item.words.map((w) => w.text) : item.text.split(/\s+/).filter(Boolean);
  const space = g.measureText(' ').width;
  const lines = wrap(g, words, (seq.width * style.maxWidth) / 100, space).slice(0, 4);
  const lineH = px * 1.3;
  const widths = lines.map((l) => l.reduce((s, t) => s + t.w, 0) + space * (l.length - 1));
  const boxW = Math.max(...widths) + px * 0.8;
  const boxH = lines.length * lineH + px * 0.3;
  const cx = seq.width / 2;
  const cy = (seq.height * style.y) / 100;
  const age = frame - item.start;
  let alpha = 1;
  let scale = 1;
  if (style.anim === 'fade') alpha = Math.min(1, (age + 1) / 8);
  if (style.anim === 'pop') scale = 0.8 + 0.2 * Math.min(1, (age + 1) / 6);
  g.globalAlpha = alpha;
  g.translate(cx, cy);
  g.scale(scale, scale);
  if (style.bgOpacity > 0) {
    g.fillStyle = hexA(style.bg, style.bgOpacity / 100);
    roundRect(g, -boxW / 2, -boxH / 2, boxW, boxH, px * 0.2);
    g.fill();
  }
  // C5 지금 말하는 단어(시각이 지난 마지막 단어)
  let current = -1;
  if (item.words?.length) item.words.forEach((w, i) => { if (w.start <= frame) current = i; });
  lines.forEach((line, li) => {
    let x = -widths[li] / 2;
    const y = -boxH / 2 + px * 0.15 + lineH * (li + 0.5);
    for (const t of line) {
      const shown = style.anim !== 'reveal' || !item.words?.length || t.i <= current;
      if (shown) {
        if (style.outline > 0) {
          g.lineJoin = 'round';
          g.lineWidth = (style.outline * px) / 20;
          g.strokeStyle = style.outlineColor;
          g.strokeText(t.text, x, y);
        }
        g.fillStyle = style.anim === 'highlight' && t.i === current ? style.highlight : style.color;
        g.fillText(t.text, x, y);
      }
      x += t.w + space;
    }
  });
  g.restore();
}

/** 프레임 frame의 자막 전부(보이는 트랙). 캔버스 픽셀 크기와 시퀀스 크기 비율로 맞춰 그린다 */
export function drawCaptions(g: C2D, seq: Sequence, frame: number): number {
  const list = captionsAt(seq, frame);
  if (!list.length) return 0;
  g.save();
  g.setTransform(g.canvas.width / seq.width, 0, 0, g.canvas.height / seq.height, 0, 0);
  g.globalCompositeOperation = 'source-over';
  for (const { style, item } of list) drawCaption(g, seq, style, item, frame);
  g.restore();
  return list.length;
}
