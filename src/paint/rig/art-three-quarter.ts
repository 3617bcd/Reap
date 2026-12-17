/**
 * 3/4 원화(오른쪽 앞을 봄, 몸이 보는 사람 쪽으로 반쯤 돎): 옆모습과 같은 사람·같은 뼈 이름·같은 부위 이름.
 * 그림 좌표 = 키 1000(땅 y 1000, 엉덩이 y 520). 빛은 앞 위(오른쪽 위): 몸 왼쪽 옆면·아랫면이 그림자.
 * 가까운 팔(f, 지팡이)은 보는 사람 왼쪽, 먼 팔(b)은 몸 뒤 오른쪽에서 조금 보임. 걷기 앞뒤 움직임은 가로 0.7배.
 */
import { blob, fill, ink, outline, path, rad, strands, within, type Pt } from './ink';
import { EXPR, drawFoot, drawHand, drawSleeve, drawStaff, headW, mantleW, robeW, sleeveW } from './art-side';
import type { DrawOpts, PartArt, ViewArt } from './types';
import type { V } from './skeleton';

type Ctx = CanvasRenderingContext2D;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** 걷기 보폭 가로 배율 */
export const GAIT_3Q = 0.7;
/** 발 가로 줄임(비스듬히 보여 짧아짐) */
const FOOT_K = 0.72;

// ── 얼굴(먼 쪽 두건 자락 포함) ─────────────────────────────
const FACE = 'M -16 38 L 50 40 C 62 46 68 58 68 72 C 70 80 74 84 72 90 C 71 96 76 102 82 109 C 86 114 85 120 79 122 C 77 127 77 131 75 135 C 72 150 62 162 46 168 L 44 214 L -6 216 L -10 158 C -14 120 -18 80 -16 38 Z';
const FAR_DRAPE = 'M 58 50 C 72 70 84 110 92 160 C 98 200 102 232 98 256 L 70 252 C 74 220 74 180 70 140 C 66 104 60 74 54 52 Z';

function eye(ctx: Ctx, o: DrawOpts, cx: number, cy: number, w: number, open: number) {
  const L = o.pal.skin.line;
  const x0 = cx - w / 2, x1 = cx + w / 2;
  const shape = path(`M ${x0} ${cy} C ${x0 + w * 0.3} ${cy - 5 * open} ${x1 - w * 0.25} ${cy - 5 * open} ${x1} ${cy - 1} C ${x1 - w * 0.25} ${cy + 3.5 * open} ${x0 + w * 0.3} ${cy + 4 * open} ${x0} ${cy} Z`);
  fill(ctx, shape, '#efe7da');
  within(ctx, shape, () => {
    const ix = cx + w * 0.16;
    ctx.beginPath(); ctx.ellipse(ix, cy - 0.5, w * 0.24, 4.4, 0, 0, Math.PI * 2); ctx.fillStyle = o.pal.eye; ctx.fill();
    ctx.beginPath(); ctx.arc(ix, cy - 0.5, 1.4, 0, Math.PI * 2); ctx.fillStyle = '#100a06'; ctx.fill();
    ctx.beginPath(); ctx.arc(ix - 1.4, cy - 2, 0.9, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
    fill(ctx, `M ${x0 - 2} ${cy - 8} L ${x1 + 2} ${cy - 8} L ${x1 + 2} ${cy - 2.5 * open} C ${cx} ${cy - 4 * open} ${cx} ${cy - 4 * open} ${x0 - 2} ${cy - 1} Z`, 'rgba(60,30,20,0.25)');
  });
  ink(ctx, [[x0 - 1, cy + 0.5, 0.6], [x0 + w * 0.3, cy - 5 * open, 1.2], [x1 - w * 0.25, cy - 5 * open, 1.2], [x1 + 1, cy - 1, 0.7]], 2.4, o.pal.ink, 0.2);
  ink(ctx, [[x0 + 1, cy + 2, 0.3], [cx, cy + 4 * open, 0.8], [x1 - 2, cy + 2.5, 0.4]], 1.2, L, 0.3);
  ink(ctx, [[x0, cy - 7 * open - 1, 0.4], [cx, cy - 8 * open - 1, 0.8], [x1 - 1, cy - 6 * open, 0.3]], 1.1, L, 0.3);
}

function brow(ctx: Ctx, o: DrawOpts, cx: number, by: number, w: number, tilt: number, outerRight: boolean) {
  // outerRight: 눈썹 바깥 끝이 오른쪽(먼 눈) / 왼쪽(가까운 눈). tilt > 0 = 안쪽 끝이 내려감(성남·굳셈)
  const h = o.pal.hair;
  const inX = outerRight ? cx - w / 2 : cx + w / 2, outX = outerRight ? cx + w / 2 : cx - w / 2;
  const s = Math.sign(outX - inX);
  const b = blob([[inX, by + 3 + tilt * 0.5], [inX + s * w * 0.3, by - 3], [outX - s * w * 0.15, by - 4 - tilt * 0.3], [outX, by + 2 - tilt * 0.4], [outX - s * w * 0.3, by + 4], [inX + s * w * 0.2, by + 5 + tilt * 0.4]]);
  fill(ctx, b, h.base);
  within(ctx, b, () => fill(ctx, `M ${cx - w} ${by + 2} L ${cx + w} ${by + 2} L ${cx + w} ${by + 12} L ${cx - w} ${by + 12} Z`, h.shade));
  strands(ctx, [[[inX, by + 2 + tilt * 0.4], [cx, by - 2], [outX, by + 1 - tilt * 0.3]]], 0.9, h.line, 0.7);
  outline(ctx, b, 0.9, h.line);
}

function drawHead(ctx: Ctx, o: DrawOpts) {
  const { skin, wrap } = o.pal;
  const e = EXPR[o.expr];
  // 먼 쪽 두건 자락(얼굴 오른쪽 뒤)
  const fd = path(FAR_DRAPE);
  fill(ctx, fd, wrap.shade);
  within(ctx, fd, () => { fill(ctx, 'M 60 40 L 110 40 L 110 270 L 84 270 C 80 200 74 120 60 40 Z', wrap.deep, 0.5); ink(ctx, [[66, 80, 0.2], [80, 150, 1], [88, 230, 0.3]], 2, wrap.line, 0.4); });
  outline(ctx, fd, 2, o.pal.ink);
  const face = path(FACE);
  fill(ctx, face, skin.base);
  within(ctx, face, () => {
    fill(ctx, 'M 20 30 L 80 30 L 80 120 L 20 120 Z', rad(ctx, 52, 66, 44, [[0, 'rgba(255,214,170,0.35)'], [1, 'rgba(255,214,170,0)']]));
    // 뺨 붉은 기(가까운 뺨이 넓게)
    fill(ctx, blob([[6, 106], [24, 102], [32, 114], [20, 124], [4, 118]]), 'rgba(196,92,70,0.22)');
    fill(ctx, blob([[62, 108], [72, 106], [74, 116], [64, 120]]), 'rgba(196,92,70,0.18)');
    // 그림자: 가까운 옆면(두건 그늘)·눈두덩·코 왼쪽 면·코 밑·목
    fill(ctx, 'M -20 30 L 4 30 C 0 70 -2 110 2 150 C 4 170 6 190 10 220 L -20 220 Z', skin.shade);
    fill(ctx, blob([[8, 86], [30, 84], [34, 94], [20, 100], [8, 96]]), skin.shade, 0.8);
    fill(ctx, blob([[50, 86], [64, 86], [64, 96], [54, 98]]), skin.shade, 0.8);
    fill(ctx, 'M 44 90 C 50 100 56 110 60 118 C 64 122 70 124 76 123 L 70 126 C 62 126 54 122 48 114 C 44 106 42 98 44 90 Z', skin.shade);
    fill(ctx, 'M 0 150 C 20 168 40 170 60 158 L 56 214 L 0 214 Z', skin.shade);
    fill(ctx, 'M 6 172 L 50 170 L 50 214 L 6 214 Z', skin.deep, 0.5);
    // 빛: 이마 앞·코등·광대
    ink(ctx, [[48, 52, 0.5], [60, 62, 1], [64, 74, 0.5]], 5, skin.light, 0.5);
    ink(ctx, [[60, 96, 0.4], [70, 106, 1], [78, 114, 0.4]], 4, skin.light, 0.5);
    ink(ctx, [[14, 104, 0.4], [26, 106, 1], [34, 112, 0.3]], 4, skin.light, 0.45);
  });
  const L = skin.line;
  // 주름: 이마·눈가·콧방울
  ink(ctx, [[18, 58], [34, 56], [50, 59]], 1.4, L);
  ink(ctx, [[20, 66], [36, 65], [50, 67]], 1.3, L);
  ink(ctx, [[8, 98], [4, 94], [2, 88]], 1.2, L);
  ink(ctx, [[10, 103], [4, 104], [0, 102]], 1.1, L);
  ink(ctx, [[60, 112], [58, 118], [62, 122]], 1.6, L);
  // 콧날(가까운 쪽 면의 경계)
  ink(ctx, [[44, 90, 0.2], [52, 104, 0.8], [60, 116, 0.6]], 1.4, L, 0.3);
  // 눈: 가까운 눈 넓게, 먼 눈 좁게(콧날 너머)
  const open = clamp(e.eye, 0.25, 1.4);
  const ey = 95 - e.lift * 0.3;
  eye(ctx, o, 22, ey, 16, open);
  eye(ctx, o, 60, ey - 1, 10, open);
  // 눈썹
  const by = 84 - e.lift, tilt = e.brow * 0.35;
  brow(ctx, o, 20, by, 22, tilt, false);
  brow(ctx, o, 61, by - 1, 14, tilt, true);
  // 바깥선: 이마·눈두덩·코(오른쪽 실루엣), 목
  ink(ctx, [[46, 42, 0.5], [60, 50, 0.8], [68, 72, 1], [73, 86, 1], [72, 92, 0.8], [82, 109, 0.9], [85, 117, 1.2], [79, 122, 1.4], [74, 124, 1]], 2.4, o.pal.ink, 0.1);
  ink(ctx, [[46, 167, 0.6], [44, 190, 1.2], [44, 214, 1.4]], 2.6, o.pal.ink, 0.15);
}

// ── 수염 ─────────────────────────────
const BEARD = 'M 0 112 C 8 124 18 134 32 136 C 44 136 52 128 60 124 C 66 122 72 124 76 126 C 84 130 90 134 88 141 C 96 158 100 182 98 208 C 100 240 92 272 84 302 C 76 330 64 352 52 372 C 46 352 36 332 26 308 C 12 276 2 246 -4 212 C -10 178 -8 140 0 108 Z';
function drawBeard(ctx: Ctx, o: DrawOpts) {
  const h = o.pal.hair;
  const e = EXPR[o.expr];
  const b = path(BEARD);
  fill(ctx, b, h.base);
  within(ctx, b, () => {
    // 가까운 옆(왼쪽)·아래가 그림자, 앞(오른쪽)이 밝음
    fill(ctx, 'M -10 100 C 10 160 18 240 34 380 L -20 380 Z', h.shade);
    fill(ctx, 'M 10 250 C 30 300 60 330 100 320 L 100 380 L 10 380 Z', h.shade, 0.6);
    fill(ctx, 'M 14 132 C 40 140 70 138 92 142 L 92 156 C 70 158 40 156 14 150 Z', h.shade, 0.55);
    ink(ctx, [[86, 150, 0.4], [94, 192, 1], [90, 240, 0.9], [88, 280, 0.3]], 8, h.light, 0.4);
    ink(ctx, [[40, 124, 0.4], [60, 122, 1], [80, 128, 0.4]], 4, h.light, 0.4);
    const locks: Pt[][] = [
      [[14, 150], [22, 210], [20, 262], [32, 316], [44, 356]],
      [[34, 150], [44, 208], [40, 264], [50, 320], [52, 356]],
      [[54, 150], [66, 206], [62, 258], [66, 310]],
      [[74, 150], [86, 200], [82, 246], [84, 290]],
    ];
    for (const l of locks) {
      const sh: [number, number][] = [...l.map((p) => [p[0] - 2, p[1]] as [number, number]), ...l.slice().reverse().map((p) => [p[0] - 9, p[1] + 4] as [number, number])];
      fill(ctx, blob(sh), h.shade, 0.75);
      ink(ctx, l.map((p, i) => [p[0], p[1], i === 0 || i === l.length - 1 ? 0.3 : 1] as Pt), 1.6, h.line, 0.3);
    }
    const fine: Pt[][] = [];
    for (let i = 0; i < 14; i++) { const x = 6 + i * 6; fine.push([[x, 156], [x + 8, 214], [x + 4, 262], [x + 8, 312 - Math.abs(i - 7) * 7]]); }
    strands(ctx, fine, 0.8, h.line, 0.35);
    // 콧수염 두 갈래(코 밑에서 양쪽으로)
    strands(ctx, [[[60, 126], [46, 132], [28, 140], [16, 150]], [[64, 128], [76, 134], [86, 142]], [[56, 130], [40, 138], [24, 148]]], 1, h.line, 0.6);
  });
  // 입
  if (e.mouth > 0.05) {
    const m = blob([[52, 138], [66, 138], [68, 138 + 10 * e.mouth], [60, 141 + 13 * e.mouth], [50, 140 + 6 * e.mouth]]);
    fill(ctx, m, '#3a1712');
    within(ctx, m, () => fill(ctx, `M 46 ${142 + 9 * e.mouth} L 72 ${142 + 9 * e.mouth} L 72 166 L 46 166 Z`, '#8a3b33'));
  } else if (e.smile !== 0) {
    ink(ctx, [[50, 140 + e.smile * 2], [58, 141 - e.smile], [66, 140 + e.smile * 2]], 1.4, h.line, 0.3);
  }
  // 바깥선(앞 가늘게, 가까운 옆 굵게)
  ink(ctx, [[74, 125, 0.5], [88, 134, 0.9], [88, 141, 0.8], [97, 170, 0.9], [98, 208, 0.8], [96, 240, 0.9], [86, 296, 1], [70, 340, 1.1], [52, 372, 0.5]], 2.2, h.line, 0.06);
  ink(ctx, [[52, 372, 0.5], [36, 340, 1.1], [18, 290, 1.3], [2, 240, 1.4], [-8, 190, 1.4], [-6, 140, 1], [0, 108, 0.5]], 2.4, h.line, 0.06);
}

// ── 두건 ─────────────────────────────
const WRAP = 'M 62 50 C 64 22 42 2 8 2 C -32 2 -58 24 -66 60 C -74 100 -84 150 -100 200 C -110 232 -116 262 -118 290 C -92 302 -58 300 -30 292 C -18 286 -8 278 0 268 C 0 240 -4 210 -8 186 C -12 150 -16 100 -14 56 C 4 48 40 44 62 50 Z';
function drawWrap(ctx: Ctx, o: DrawOpts) {
  const w = o.pal.wrap, bd = o.pal.band;
  const p = path(WRAP);
  fill(ctx, p, w.base);
  within(ctx, p, () => {
    fill(ctx, 'M -140 40 C -80 80 -70 170 -64 310 L -140 310 Z', w.shade);
    fill(ctx, 'M -26 60 C -24 120 -16 180 -6 290 L 20 60 Z', w.shade, 0.75);
    fill(ctx, 'M -64 150 C -56 210 -46 256 -38 296 L -52 296 C -62 256 -70 210 -76 160 Z', w.deep, 0.5);
    fill(ctx, 'M -14 70 C -12 120 -10 170 -6 220 L 8 220 L 8 70 Z', w.deep, 0.35);
    fill(ctx, 'M -30 8 C 0 2 40 16 60 44 L 46 46 C 30 28 4 16 -30 20 Z', w.light, 0.7);
    const folds: Pt[][] = [[[-46, 70, 0.3], [-62, 140, 1], [-80, 220, 0.8], [-94, 284, 0.3]], [[-28, 72, 0.3], [-38, 160, 1], [-48, 240, 0.7], [-52, 290, 0.2]], [[-66, 150, 0.2], [-88, 230, 1], [-106, 284, 0.3]]];
    for (const f of folds) ink(ctx, f, 2.2, w.line, 0.4);
    ink(ctx, [[-38, 90, 0.2], [-42, 160, 1], [-50, 240, 0.3]], 6, w.shade, 0.5);
  });
  // 끈: 이마를 가로질러 머리 둘레를 감아 돎
  const band = path('M 64 46 C 40 36 0 34 -40 42 C -56 48 -64 54 -68 62 L -66 76 C -52 64 -12 52 20 52 C 40 52 56 56 64 60 Z');
  fill(ctx, band, bd.base);
  within(ctx, band, () => {
    fill(ctx, 'M -70 66 C -40 56 10 50 70 56 L 70 70 L -70 80 Z', bd.shade);
    for (let i = 0; i < 9; i++) { const x = 58 - i * 14, y = 44 - (x > 0 ? x * 0.04 : -x * 0.12) + 4; ink(ctx, [[x, y - 4], [x - 4, y + 4]], 1.4, bd.line, 0.2); }
    ink(ctx, [[62, 44], [20, 38], [-30, 42], [-60, 54]], 1.6, bd.light, 0.3);
  });
  outline(ctx, band, 1.6, o.pal.ink);
  // 얼굴 쪽 두건 두께(안쪽 그늘)
  ink(ctx, [[-14, 60, 0.6], [-16, 100, 1.6], [-12, 150, 1.8], [-8, 200, 1.6], [0, 266, 1.2]], 2.8, w.line, 0.15);
  ink(ctx, [[62, 50, 0.6], [60, 26, 1], [40, 8, 0.9], [8, 2, 0.7], [-34, 4, 0.9], [-58, 26, 1.2], [-68, 70, 1.4], [-84, 150, 1.6], [-104, 210, 1.7], [-118, 290, 1.3]], 2.4, o.pal.ink, 0.06);
  ink(ctx, [[-118, 290, 0.8], [-80, 302, 1.2], [-30, 292, 1.1], [0, 268, 0.8]], 2.4, o.pal.ink, 0.1);
}

// ── 겉옷(튜닉) + 띠 ─────────────────────────────
const ROBE = 'M -14 198 L 40 196 C 60 204 76 214 84 232 C 90 280 88 340 80 400 C 76 430 72 456 70 476 C 82 580 100 720 112 840 C 118 896 122 922 124 934 C 90 956 30 962 -20 960 C -70 956 -104 948 -120 938 C -114 876 -100 760 -86 660 C -76 580 -68 520 -64 486 C -70 430 -78 360 -76 300 C -74 254 -62 222 -40 206 Z';
function drawRobe(ctx: Ctx, o: DrawOpts) {
  const r = o.pal.robe, s = o.pal.sash, t = o.pal.trim;
  const p = path(ROBE);
  fill(ctx, p, r.base);
  within(ctx, p, () => {
    // 몸 옆면(왼쪽) 그림자, 수염 아래 가슴 그림자, 띠 아래
    fill(ctx, 'M -100 180 C -52 230 -46 320 -42 420 C -40 480 -48 540 -56 990 L -140 990 Z', r.shade);
    fill(ctx, 'M -10 200 C 10 270 36 330 70 360 L 90 360 L 90 200 Z', r.shade, 0.7);
    fill(ctx, 'M -60 500 C -20 516 30 516 80 500 L 80 536 C 30 546 -20 546 -60 530 Z', r.deep, 0.6);
    // 앞 가운데 솔기(몸 가운데가 오른쪽으로 비켜 남)
    ink(ctx, [[20, 220, 0.2], [26, 320, 0.8], [30, 460, 0.6]], 2, r.line, 0.35);
    // 치마 주름
    const folds = [{ x: 78, w: 12, dir: 1.6 }, { x: 44, w: 18, dir: 0.7 }, { x: 8, w: 20, dir: -0.4 }, { x: -30, w: 22, dir: -1.4 }];
    for (const f of folds) {
      const d = `M ${f.x} 505 C ${f.x + f.dir * 3} 640 ${f.x + f.dir * 6} 800 ${f.x + f.dir * 10} 985 L ${f.x + f.dir * 10 - f.w} 985 C ${f.x - f.w * 0.4} 800 ${f.x - f.w * 0.15} 640 ${f.x - 2} 505 Z`;
      fill(ctx, d, r.shade, 0.9);
      ink(ctx, [[f.x, 515, 0.2], [f.x + f.dir * 3, 640, 0.8], [f.x + f.dir * 6, 800, 1.1], [f.x + f.dir * 9, 950, 0.5]], 2.2, r.line, 0.3);
    }
    fill(ctx, 'M -134 500 C -96 600 -90 800 -92 990 L -134 990 Z', r.deep, 0.7);
    // 빛: 가슴 앞·치마 앞 능선
    ink(ctx, [[62, 236, 0.3], [74, 290, 1], [74, 360, 0.8], [68, 430, 0.3]], 8, r.light, 0.4);
    ink(ctx, [[86, 570, 0.2], [98, 700, 1], [110, 860, 0.8], [118, 940, 0.2]], 8, r.light, 0.4);
    ink(ctx, [[54, 560, 0.2], [62, 720, 0.8], [68, 900, 0.3]], 6, r.light, 0.35);
    // 옷단 금빛 단(아래로 둥근 호 = 몸 둘레)
    ctx.save();
    ctx.lineWidth = 26; ctx.strokeStyle = t.base; ctx.lineJoin = 'round';
    ctx.stroke(path('M 134 940 C 96 964 30 970 -20 968 C -72 964 -108 956 -130 946'));
    ctx.lineWidth = 3; ctx.strokeStyle = t.shade;
    ctx.stroke(path('M 134 929 C 96 953 30 959 -20 957 C -72 953 -108 945 -130 935'));
    ctx.restore();
    for (let i = 0; i < 20; i++) { const u = i / 19, x = 118 - u * 236; const y = 966 + Math.sin(Math.PI * (1 - u) * 0.95) * 4 - u * 4 + Math.sin(i * 1.7) * 1.5; ctx.beginPath(); ctx.arc(x, y, 2.2, 0, Math.PI * 2); ctx.fillStyle = t.deep; ctx.fill(); }
    // 목둘레(안쪽 어둠, V)
    fill(ctx, 'M -8 198 L 40 196 C 34 214 26 230 16 240 C 6 230 -2 214 -8 198 Z', r.deep);
  });
  // 바깥선
  ink(ctx, [[40, 196, 0.6], [70, 214, 0.8], [86, 260, 0.9], [84, 340, 0.9], [76, 430, 0.8], [70, 476, 0.9], [84, 600, 0.8], [104, 780, 0.9], [118, 896, 1], [124, 934, 0.8]], 2.4, o.pal.ink, 0.06);
  ink(ctx, [[-40, 206, 0.6], [-66, 240, 1.2], [-76, 320, 1.5], [-72, 440, 1.4], [-64, 488, 1.2], [-78, 610, 1.5], [-100, 800, 1.6], [-120, 938, 1.2]], 2.6, o.pal.ink, 0.06);
  ink(ctx, [[124, 934, 1], [90, 956, 1.4], [30, 962, 1.3], [-20, 960, 1.4], [-70, 956, 1.5], [-120, 938, 1.1]], 2.4, o.pal.ink, 0.08);
  // 띠(아래로 둥근 호)
  const sash = path('M -66 474 C -20 484 30 484 72 466 L 72 502 C 30 520 -20 520 -66 508 Z');
  fill(ctx, sash, s.base);
  within(ctx, sash, () => {
    fill(ctx, 'M -70 492 C -20 504 30 504 76 486 L 76 530 L -70 530 Z', s.shade);
    fill(ctx, 'M -70 460 L -40 460 L -40 530 L -70 530 Z', s.deep, 0.6);
    ink(ctx, [[-56, 486], [0, 492], [60, 480]], 1.6, s.line, 0.3);
    ink(ctx, [[-50, 478], [10, 482], [64, 470]], 3, s.light, 0.4);
  });
  outline(ctx, sash, 1.8, o.pal.ink);
  // 매듭(앞 오른쪽)과 늘어진 끈 두 가닥
  const end1 = path('M 30 498 C 34 540 32 590 28 640 L 42 644 C 46 592 48 540 44 496 Z');
  const end2 = path('M 42 498 C 52 530 58 576 60 622 L 72 618 C 70 572 64 528 54 494 Z');
  for (const [e, dark] of [[end2, true], [end1, false]] as const) {
    fill(ctx, e, dark ? s.shade : s.base);
    within(ctx, e, () => { fill(ctx, 'M 20 490 L 34 490 L 32 660 L 20 660 Z', s.shade); fill(ctx, 'M 10 616 L 80 604 L 80 660 L 10 664 Z', t.base); });
    outline(ctx, e, 1.6, o.pal.ink);
  }
  const knot = blob([[28, 484], [46, 480], [52, 496], [44, 510], [28, 508]]);
  fill(ctx, knot, s.base);
  within(ctx, knot, () => fill(ctx, 'M 10 496 L 60 494 L 60 520 L 10 520 Z', s.shade));
  outline(ctx, knot, 1.8, o.pal.ink);
}

// ── 망토: 등 뒤로 걸치고 가까운 어깨 위로 넘어와 왼쪽 옆을 덮음, 뒤 목둘레 깃이 보임 ─────────────
const MANTLE = 'M 62 214 C 44 200 6 194 -32 200 C -66 208 -90 232 -98 276 C -112 380 -126 500 -136 630 C -146 760 -154 870 -160 952 C -118 966 -80 968 -50 966 C -52 820 -56 640 -58 480 C -60 380 -58 320 -50 292 C -40 256 -6 236 30 230 C 46 228 56 222 62 214 Z';
function drawMantle(ctx: Ctx, o: DrawOpts) {
  const m = o.pal.mantle, t = o.pal.trim;
  const p = path(MANTLE);
  fill(ctx, p, m.base);
  within(ctx, p, () => {
    fill(ctx, 'M -180 240 C -110 300 -104 600 -106 990 L -180 990 Z', m.shade);
    fill(ctx, 'M -80 300 C -80 500 -82 700 -86 980 L -100 980 C -96 700 -92 500 -90 300 Z', m.shade, 0.8);
    fill(ctx, 'M -64 320 C -66 500 -68 700 -70 980 L -78 980 C -76 700 -74 500 -72 320 Z', m.shade, 0.5);
    for (const f of [[[-84, 320, 0.2], [-88, 540, 1], [-94, 770, 1], [-100, 950, 0.4]], [[-108, 420, 0.2], [-118, 660, 0.9], [-130, 910, 0.4]], [[-68, 340, 0.2], [-70, 600, 0.7], [-74, 930, 0.3]]] as Pt[][]) ink(ctx, f, 2.2, m.line, 0.3);
    // 뒤 목둘레 깃 그늘, 어깨 빛
    fill(ctx, 'M -40 250 C -10 232 30 226 62 214 L 62 240 C 30 246 -10 256 -40 272 Z', m.deep, 0.5);
    ink(ctx, [[-8, 204, 0.4], [-40, 206, 1], [-70, 226, 0.6]], 9, m.light, 0.5);
    ink(ctx, [[-70, 340, 0.2], [-72, 560, 1], [-74, 800, 0.8], [-76, 940, 0.2]], 6, m.light, 0.35);
    // 앞 가장자리 안감 + 금줄
    ctx.save();
    ctx.lineWidth = 16; ctx.strokeStyle = o.pal.lining; ctx.lineJoin = 'round';
    ctx.stroke(path('M -50 292 C -58 320 -60 380 -58 480 C -56 640 -52 820 -50 966'));
    ctx.lineWidth = 6; ctx.strokeStyle = t.base;
    ctx.stroke(path('M -56 296 C -64 324 -66 384 -64 482 C -62 642 -58 822 -56 962'));
    ctx.stroke(path('M -50 288 C -40 256 -6 236 30 230 C 46 228 56 222 62 214'));
    ctx.restore();
    ctx.save(); ctx.lineWidth = 10; ctx.strokeStyle = t.shade; ctx.stroke(path('M -162 948 C -120 960 -82 962 -48 962')); ctx.restore();
  });
  ink(ctx, [[62, 214, 0.6], [30, 198, 0.8], [-32, 200, 0.9], [-70, 212, 1.2], [-98, 276, 1.6], [-116, 440, 1.7], [-140, 740, 1.7], [-160, 952, 1.4]], 2.6, o.pal.ink, 0.05);
  ink(ctx, [[-160, 952, 1], [-100, 966, 1.3], [-50, 966, 1]], 2.4, o.pal.ink, 0.1);
  ink(ctx, [[-50, 292, 0.8], [-60, 380, 1], [-58, 560, 1.1], [-54, 760, 1.2], [-50, 966, 1]], 2.2, o.pal.ink, 0.05);
}

// ── 가까운 팔(소매): 어깨에서 내려와 아래팔이 바깥 앞으로, 손은 몸 옆에 세운 지팡이를 쥠 ─────────────
/** 넓은 소매: 아래팔 끝에서 손목을 둘러 입구가 열리고(금단), 손은 그 입구에서 바로 나옴. 자락은 입구 높이까지만 늘어짐 */
const SLEEVE_F = 'M -50 222 C -70 212 -94 224 -102 252 C -108 290 -106 340 -102 376 C -104 400 -120 424 -134 440 L -148 456 C -136 478 -118 496 -98 504 C -84 506 -70 498 -62 486 C -56 462 -52 434 -48 410 C -42 382 -40 332 -42 292 C -44 262 -46 238 -50 222 Z';
export function drawSleeveF(ctx: Ctx, o: DrawOpts) {
  const r = o.pal.robe, t = o.pal.trim;
  const p = path(SLEEVE_F);
  fill(ctx, p, r.base);
  within(ctx, p, () => {
    // 바깥 옆(왼쪽)·아래팔 아랫면·자락 아래 그림자
    fill(ctx, 'M -130 220 C -92 260 -88 330 -88 384 C -96 412 -116 432 -140 446 L -160 450 L -160 220 Z', r.shade);
    fill(ctx, 'M -60 440 C -64 470 -80 492 -104 500 L -60 520 Z', r.shade, 0.8);
    fill(ctx, 'M -140 470 C -116 492 -90 502 -60 494 L -60 520 L -140 520 Z', r.deep, 0.5);
    fill(ctx, 'M -60 300 C -56 360 -58 400 -66 430 L -44 430 L -40 300 Z', r.shade, 0.55);
    // 팔꿈치 안쪽 주름(접힌 곳에 몰림)
    for (const [a, b, c] of [[[-50, 386], [-64, 396], [-80, 402]], [[-52, 404], [-68, 414], [-86, 420]], [[-56, 422], [-72, 432], [-92, 436]]] as [number, number][][]) {
      fill(ctx, blob([[a[0], a[1] + 2], [b[0], b[1] + 2], [c[0], c[1] + 3], [c[0] + 2, c[1] + 9], [b[0] + 2, b[1] + 8], [a[0] + 2, a[1] + 7]]), r.shade, 0.85);
      ink(ctx, [[a[0], a[1], 0.3], [b[0], b[1], 1.1], [c[0], c[1], 0.3]], 2.2, r.line, 0.35);
    }
    // 아래팔 따라 늘어진 결(입구 쪽으로 모임)
    for (const f of [[[-66, 446, 0.2], [-80, 474, 1], [-94, 496, 0.4]], [[-80, 442, 0.2], [-98, 466, 1], [-114, 486, 0.4]], [[-96, 436, 0.2], [-114, 454, 0.9], [-130, 468, 0.3]]] as Pt[][]) ink(ctx, f, 2.1, r.line, 0.35);
    // 빛: 어깨 둥근 곳·위팔 앞
    ink(ctx, [[-60, 224, 0.3], [-80, 226, 1], [-94, 240, 0.4]], 6, r.light, 0.5);
    ink(ctx, [[-52, 250, 0.3], [-50, 310, 1], [-52, 370, 0.5]], 6, r.light, 0.4);
    // 소매 끝 금단(입구 가장자리 = 손목 둘레)
    ctx.save(); ctx.lineWidth = 15; ctx.strokeStyle = t.base; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.stroke(path('M -148 456 C -136 478 -118 496 -98 504')); ctx.restore();
    ctx.save(); ctx.lineWidth = 3; ctx.strokeStyle = t.shade; ctx.stroke(path('M -140 452 C -128 472 -112 488 -94 496')); ctx.restore();
  });
  // 소매 속(어둠): 입구 안쪽, 손목이 나오는 곳
  const hole = blob([[-146, 458], [-132, 474], [-114, 490], [-100, 498], [-112, 484], [-128, 468]]);
  fill(ctx, hole, '#1e120c', 0.9);
  // 바깥선: 안쪽(몸 쪽)은 가늘게, 바깥·아래는 굵게
  ink(ctx, [[-50, 222, 0.5], [-44, 262, 0.7], [-42, 330, 0.8], [-46, 400, 0.9], [-54, 452, 1], [-62, 486, 1.1], [-80, 504, 1.2], [-98, 504, 1]], 2.2, o.pal.ink, 0.06);
  ink(ctx, [[-98, 504, 1], [-120, 494, 1.2], [-140, 470, 1.3], [-148, 456, 1.2], [-134, 440, 1.2], [-108, 404, 1.4], [-104, 330, 1.6], [-100, 254, 1.4], [-78, 214, 1], [-50, 222, 0.5]], 2.6, o.pal.ink, 0.04);
}

/** 팔을 높이 든 때: 넓은 소매가 어깨 쪽으로 흘러내려 뭉치고 아래팔이 드러남 */
const SLEEVE_UP = 'M -30 216 C -12 240 -16 300 -28 350 C -38 384 -56 406 -74 420 L -96 424 C -110 412 -112 390 -106 360 C -102 310 -100 260 -88 236 C -74 214 -48 208 -30 216 Z';
export function drawSleeveUp(ctx: Ctx, o: DrawOpts) {
  const r = o.pal.robe, t = o.pal.trim, k = o.pal.skin;
  // 드러난 아래팔(팔꿈치 → 손목)
  // 아래팔: 팔꿈치 쪽이 굵고(근육) 손목으로 가늘어짐, 손목 폭은 주먹 손등과 맞춤
  const fore = path('M -84 396 C -98 416 -112 438 -124 456 L -134 478 C -124 490 -110 490 -102 480 C -90 462 -70 440 -52 420 C -58 404 -70 394 -84 396 Z');
  fill(ctx, fore, k.base);
  within(ctx, fore, () => { fill(ctx, 'M -140 430 C -116 470 -104 484 -90 488 L -140 500 Z', k.shade); ink(ctx, [[-66, 414, 0.3], [-86, 434, 1], [-108, 462, 0.3]], 5, k.light, 0.4); ink(ctx, [[-80, 426, 0.2], [-96, 446, 1], [-110, 470, 0.2]], 1.2, k.line, 0.3); });
  outline(ctx, fore, 2, o.pal.ink);
  const p = path(SLEEVE_UP);
  fill(ctx, p, r.base);
  within(ctx, p, () => {
    fill(ctx, 'M -120 220 C -84 270 -80 340 -80 400 L -60 440 L -130 440 Z', r.shade);
    for (let i = 0; i < 4; i++) {
      const y = 330 + i * 18;
      fill(ctx, blob([[-100 + i * 4, y], [-30 - i * 6, y - 6 + i * 4], [-34 - i * 6, y + 6 + i * 4], [-98 + i * 4, y + 10]]), r.shade, 0.75);
      ink(ctx, [[-98 + i * 4, y + 2, 0.3], [-64, y + 2 + i * 2, 1], [-32 - i * 6, y - 2 + i * 4, 0.3]], 2.2, r.line, 0.35);
    }
    ink(ctx, [[-34, 236, 0.3], [-26, 290, 1], [-32, 330, 0.6]], 7, r.light, 0.45);
    ctx.save(); ctx.lineWidth = 15; ctx.strokeStyle = t.base; ctx.lineJoin = 'round';
    ctx.stroke(path('M -100 424 C -86 428 -74 422 -66 412')); ctx.restore();
  });
  outline(ctx, p, 2.4, o.pal.ink);
}

// ── 가까운 손(오른손): 세운 지팡이를 쥔 주먹(3/4). 손등·마디는 바깥(보는 사람 왼쪽), 네 손가락이 지팡이 앞을
//    가로질러 몸 쪽(오른쪽)으로 감아 끝이 오른쪽에서 보임. 엄지는 위에서 몸 쪽에서 바깥으로 넘어와 검지 위에 얹힘 ─────
/** up = 팔을 들었을 때(아래팔이 아래에서 손목으로 들어옴), 아니면 위 오른쪽에서 내려옴 */
export function drawGrip3(ctx: Ctx, o: DrawOpts, up: boolean, X = STAFF_X) {
  const k = o.pal.skin, L = o.pal.ink;
  // 손목 이음(지팡이 뒤 몸 쪽에서 소매나 드러난 아래팔로)
  const wrist = up ? blob([[X + 2, 480], [X + 14, 476], [X + 22, 494], [X + 16, 510], [X + 4, 502]]) : blob([[X + 2, 470], [X + 8, 456], [X + 22, 450], [X + 28, 464], [X + 14, 480]]);
  fill(ctx, wrist, k.shade);
  outline(ctx, wrist, 1.6, L);
  // 손등(지팡이 바깥 쪽): 빛은 오른쪽 위라 바깥 아래가 그림자
  const back = blob([[X + 2, 460], [X - 12, 458], [X - 22, 468], [X - 24, 486], [X - 18, 500], [X - 4, 502], [X + 2, 488]]);
  fill(ctx, back, k.base);
  within(ctx, back, () => {
    fill(ctx, `M ${X - 30} 476 C ${X - 20} 490 ${X - 10} 496 ${X + 4} 496 L ${X + 4} 506 L ${X - 30} 506 Z`, k.shade);
    ink(ctx, [[X - 4, 462, 0.4], [X - 14, 464, 1], [X - 20, 474, 0.4]], 3, k.light, 0.4);
  });
  outline(ctx, back, 1.9, L);
  // 마디 줄(손등 끝, 손가락이 시작하는 곳)
  ink(ctx, [[X - 18, 468, 0.3], [X - 21, 480, 1], [X - 18, 494, 0.4]], 1.3, k.line, 0.3);
  // 네 손가락: 마디(바깥)에서 지팡이 앞을 가로질러 몸 쪽으로, 끝은 둥글게 오른쪽
  for (let i = 0; i < 4; i++) {
    const y = 468 + i * 8.5;
    const f = blob([[X - 12, y], [X + 8, y - 1], [X + 16, y + 3], [X + 14, y + 8.5], [X - 10, y + 8.5]]);
    fill(ctx, f, i % 2 ? k.base : k.light);
    within(ctx, f, () => fill(ctx, `M ${X - 14} ${y + 5} L ${X + 20} ${y + 5} L ${X + 20} ${y + 12} L ${X - 14} ${y + 12} Z`, k.shade));
    outline(ctx, f, 1.6, L);
    // 가운데 마디 주름, 손톱 쪽 끝
    ink(ctx, [[X + 1, y + 1.5], [X + 2, y + 6.5]], 1, k.line, 0.2);
    ink(ctx, [[X + 12, y + 2], [X + 14, y + 5]], 0.9, k.line, 0.2);
  }
  // 엄지: 몸 쪽(오른쪽)에서 위로 넘어와 바깥 쪽으로, 끝이 검지 위
  const th = blob([[X + 14, 464], [X + 2, 458], [X - 10, 459], [X - 12, 465], [X + 4, 469]]);
  fill(ctx, th, k.light);
  within(ctx, th, () => fill(ctx, `M ${X - 16} 465 L ${X + 16} 465 L ${X + 16} 472 L ${X - 16} 472 Z`, k.base));
  outline(ctx, th, 1.7, L);
  ink(ctx, [[X - 7, 459], [X - 9, 464]], 1.2, k.line, 0.2);
}

// ── 뼈 ─────────────────────────────
const HP: V = [20, 168], HS = 1.2;
const hs = (p: V): V => [HP[0] + (p[0] - HP[0]) * HS, HP[1] + (p[1] - HP[1]) * HS];
const hu = (p: V): V => [HP[0] + (p[0] - HP[0]) / HS, HP[1] + (p[1] - HP[1]) / HS];
const hbox = (b: [number, number, number, number]): [number, number, number, number] => { const a = hs([b[0], b[1]]); return [a[0], a[1], b[2] * HS, b[3] * HS]; };
function scaled(c: Ctx, fn: () => void) { c.save(); c.translate(HP[0], HP[1]); c.scale(HS, HS); c.translate(-HP[0], -HP[1]); fn(); c.restore(); }

/** 먼 팔은 옆모습 그림을 몸 뒤 오른쪽으로 옮겨 씀 */
const FAR: V = [74, 8];
/** 쥔 손·지팡이: 지팡이 가운데 x */
const STAFF_X = -134;
/** 가까운 손목: 지팡이 바로 오른쪽 위(주먹이 지팡이를 감싸고, 아래팔은 들 때나 내릴 때나 여기로 들어옴) */
const WRIST_F: V = [-122, 472];

const bones0 = [
  { name: 'root', parent: null, head: [0, 520], tail: [0, 470] },
  { name: 'spine', parent: 'root', head: [0, 470], tail: [2, 370] },
  { name: 'chest', parent: 'spine', head: [2, 370], tail: [6, 240] },
  { name: 'neck', parent: 'chest', head: [10, 214], tail: [20, 168] },
  { name: 'head', parent: 'neck', head: [20, 168], tail: [24, 60] },
  { name: 'beard1', parent: 'head', head: [48, 168], tail: [52, 250] },
  { name: 'beard2', parent: 'beard1', head: [52, 250], tail: [50, 368] },
  { name: 'wrap1', parent: 'head', head: [-70, 110], tail: [-92, 196] },
  { name: 'wrap2', parent: 'wrap1', head: [-92, 196], tail: [-112, 284] },
  { name: 'upper_f', parent: 'chest', head: [-58, 232], tail: [-72, 398] },
  { name: 'fore_f', parent: 'upper_f', head: [-72, 398], tail: WRIST_F },
  { name: 'hand_f', parent: 'fore_f', head: WRIST_F, tail: [WRIST_F[0] - 19, WRIST_F[1] + 28] },
  { name: 'drape_f', parent: 'fore_f', head: [-76, 440], tail: [-86, 504] },
  { name: 'upper_b', parent: 'chest', head: [2 + FAR[0] + 8, 236 + FAR[1] - 4], tail: [6 + FAR[0] + 8, 404 + FAR[1] - 4] },
  { name: 'fore_b', parent: 'upper_b', head: [6 + FAR[0] + 8, 404 + FAR[1] - 4], tail: [24 + FAR[0] + 8, 552 + FAR[1] - 4] },
  { name: 'hand_b', parent: 'fore_b', head: [24 + FAR[0] + 8, 552 + FAR[1] - 4], tail: [32 + FAR[0] + 8, 624 + FAR[1] - 4] },
  { name: 'drape_b', parent: 'fore_b', head: [0 + FAR[0] + 8, 474 + FAR[1] - 4], tail: [-14 + FAR[0] + 8, 594 + FAR[1] - 4] },
  { name: 'thigh_f', parent: 'root', head: [-22, 525], tail: [-18, 745] },
  { name: 'shin_f', parent: 'thigh_f', head: [-18, 745], tail: [-24, 955] },
  { name: 'foot_f', parent: 'shin_f', head: [-24, 955], tail: [-24 + 90 * FOOT_K, 994] },
  { name: 'thigh_b', parent: 'root', head: [22, 525], tail: [28, 745] },
  { name: 'shin_b', parent: 'thigh_b', head: [28, 745], tail: [24, 953] },
  { name: 'foot_b', parent: 'shin_b', head: [24, 953], tail: [24 + 90 * FOOT_K, 993] },
  { name: 'skirt_f', parent: 'root', head: [0, 522], tail: [40, 960] },
  { name: 'skirt_b', parent: 'root', head: [0, 522], tail: [-40, 960] },
  { name: 'mantle1', parent: 'chest', head: [-80, 280], tail: [-100, 560] },
  { name: 'mantle2', parent: 'mantle1', head: [-100, 560], tail: [-114, 800] },
  { name: 'mantle3', parent: 'mantle2', head: [-114, 800], tail: [-124, 955] },
] as { name: string; parent: string | null; head: V; tail: V }[];
const HEADS = new Set(['head', 'beard1', 'beard2', 'wrap1', 'wrap2']);
const bones = bones0.map((b) => (HEADS.has(b.name) ? { ...b, head: b.name === 'head' ? b.head : hs(b.head), tail: hs(b.tail) } : b));

/** 발: 옆모습 발 그림을 발목 기준으로 가로 줄임 */
function foot(c: Ctx, o: DrawOpts, ax: number, far: boolean) { c.save(); c.translate(ax, 0); c.scale(FOOT_K, 1); drawFoot(c, o, far); c.restore(); }
/** 먼 팔 그림 옮기기 */
function farT(c: Ctx, fn: () => void) { c.save(); c.translate(FAR[0], FAR[1]); fn(); c.restore(); }

export function threeQuarterArt(): ViewArt {
  const handDir = Math.atan2(28, -19);
  const parts: PartArt[] = [
    { name: 'staff', bones: ['hand_f'], box: [STAFF_X - 20, -86, 40, 1096], step: 60, draw: (c, o) => { c.save(); c.translate(STAFF_X - 130, 0); drawStaff(c, o); c.restore(); } },
    { name: 'arm_b', bones: ['chest', 'upper_b', 'fore_b', 'drape_b'], box: [-30 + FAR[0], 204 + FAR[1] - 4, 112, 400], step: 10, bias: { chest: 1e-6, drape_b: 0.7 }, weightFn: (p) => sleeveW('b')([p[0] - FAR[0] - 8, p[1] - FAR[1] + 4]), draw: (c, o) => farT(c, () => drawSleeve(c, o, true)) },
    ...(['grip', 'relax', 'open', 'point'] as const).map((v) => ({ name: `hand_b:${v}`, slot: 'hand_b', variant: v, bones: ['hand_b'], box: [-2 + FAR[0] + 8, 544 + FAR[1] - 4, 110, 96] as [number, number, number, number], step: 40, draw: (c: Ctx, o: DrawOpts) => farT(c, () => drawHand(c, o, v, true)) })),
    { name: 'foot_b', bones: ['foot_b'], box: [-30, 928, 150, 82], step: 40, draw: (c, o) => foot(c, o, 24, true) },
    { name: 'robe', bones: ['chest', 'spine', 'root', 'skirt_f', 'skirt_b'], box: [-136, 186, 276, 812], step: 12, weightFn: robeW, draw: drawRobe },
    { name: 'foot_f', bones: ['foot_f'], box: [-70, 930, 150, 80], step: 40, draw: (c, o) => foot(c, o, -24, false) },
    { name: 'mantle', bones: ['chest', 'spine', 'root', 'skirt_b', 'mantle1', 'mantle2', 'mantle3'], box: [-176, 186, 246, 790], step: 12, weightFn: mantleW, draw: drawMantle },
    { name: 'head', bones: ['head'], box: hbox([-24, 28, 132, 236]), step: 30, byExpr: true, draw: (c, o) => scaled(c, () => drawHead(c, o)) },
    { name: 'beard', bones: ['head', 'beard1', 'beard2'], box: hbox([-14, 98, 120, 282]), step: 9, byExpr: true, weightFn: (p) => { const q = hu(p); return headW(q[1], q[0], ['beard1', 'beard2'], 150); }, draw: (c, o) => scaled(c, () => drawBeard(c, o)) },
    { name: 'wrap', bones: ['head', 'wrap1', 'wrap2'], box: hbox([-128, -6, 198, 312]), step: 10, weightFn: (p) => { const q = hu(p); return headW(q[1], q[0], ['wrap1', 'wrap2'], 100); }, draw: (c, o) => scaled(c, () => drawWrap(c, o)) },
    { name: 'arm_f:rest', slot: 'arm_f', variant: 'rest', bones: ['chest', 'upper_f', 'fore_f', 'drape_f'], box: [-164, 204, 160, 316], step: 10, bias: { chest: 1e-6, drape_f: 0.5 }, weightFn: sleeveW('f'), draw: (c, o) => drawSleeveF(c, o) },
    { name: 'arm_f:raised', slot: 'arm_f', variant: 'raised', bones: ['chest', 'upper_f', 'fore_f'], box: [-134, 204, 130, 280], step: 10, bias: { chest: 1e-6 }, weightFn: sleeveW('f'), draw: (c, o) => drawSleeveUp(c, o) },
    // 쥔 주먹: 옆모습 주먹을 좌우로 뒤집어 지팡이(STAFF_X)에 맞춤(손목이 오른쪽, 손가락이 바깥쪽에서 감쌈)
    { name: 'hand_f:grip', slot: 'hand_f', variant: 'grip', bones: ['hand_f'], box: [STAFF_X - 30, 436, 64, 84], step: 40, draw: (c: Ctx, o: DrawOpts) => drawGrip3(c, o, false) },
    { name: 'hand_f:grip_up', slot: 'hand_f', variant: 'grip_up', bones: ['hand_f'], box: [STAFF_X - 30, 436, 64, 90], step: 40, draw: (c: Ctx, o: DrawOpts) => drawGrip3(c, o, true) },
    ...(['relax', 'open', 'point'] as const).map((v) => ({ name: `hand_f:${v}`, slot: 'hand_f', variant: v, bones: ['hand_f'], box: [-200, 400, 150, 160] as [number, number, number, number], step: 40, draw: (c: Ctx, o: DrawOpts) => { c.save(); c.translate(WRIST_F[0], WRIST_F[1]); c.rotate(handDir - Math.atan2(72, 8)); c.translate(-32, -548); drawHand(c, o, v, false); c.restore(); } })),
  ];
  return {
    view: 'three_quarter',
    bones,
    parts,
    // 옆모습과 달리 두건 자락이 가까운 어깨·위팔을 덮고 내려옴(팔이 두건 아래에서 나옴). 지팡이·주먹은 두건 앞
    order: ['arm_b', 'hand_b', 'foot_b', 'foot_f', 'robe', 'mantle', 'head', 'beard', 'arm_f', 'wrap', 'staff', 'hand_f'],
    chains: [
      { bones: ['beard1', 'beard2'], stiff: 0.16, damp: 0.82, gravity: 0.3, limit: 25, hang: 0.25 },
      { bones: ['wrap1', 'wrap2'], stiff: 0.12, damp: 0.84, gravity: 0.4, limit: 35, hang: 0.5 },
      { bones: ['drape_f'], stiff: 0.12, damp: 0.84, gravity: 0.8, limit: 75, hang: 0.85, settle: 24 },
      { bones: ['drape_b'], stiff: 0.12, damp: 0.84, gravity: 0.8, limit: 75, hang: 0.85, settle: 24 },
      { bones: ['mantle1', 'mantle2', 'mantle3'], stiff: 0.1, damp: 0.86, gravity: 0.5, limit: 30, hang: 0.7 },
    ],
    ground: 1000,
    grip: [STAFF_X, 480],
    staffTip: [STAFF_X, 999],
    foot: { len: Math.round(98 * FOOT_K), ankle: 45 },
    // 원화의 지팡이 팔은 팔꿈치가 +1 쪽으로 굽어 있음(관절 원장 J-팔꿈치)
    bendF: 1,
    // 든 주먹 그림의 손목 이음은 주먹에서 거의 곧게 아래로(그림에서 잰 값, 손목 → 끝 = (-2, 34))
    gripUpForearm: 90,
    gait: GAIT_3Q,
    // 지팡이는 몸 옆이라 가까운 어깨 바깥 위로 들어 올림(얼굴 앞을 지나지 않게)
    raise: { to: [-126, -226], path: 'line', bulge: 34, bend: 1 },
  };
}
