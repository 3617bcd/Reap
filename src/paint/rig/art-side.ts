/**
 * 옆모습(오른쪽을 봄) 원화: 노인(모세) 한 사람을 부위 그림으로. 그림 좌표 = 키 1000(땅 y 1000, 엉덩이 y 520).
 * 빛은 앞 위(오른쪽 위)에서: 등·아랫면이 그림자, 앞 가장자리가 밝다. 선은 짙은 밤색, 그림자 쪽 선이 굵다.
 */
import { blob, fill, ink, lin, outline, path, rad, strands, within, type Pt } from './ink';
import type { DrawOpts, PartArt, ViewArt } from './types';
import type { V } from './skeleton';

type Ctx = CanvasRenderingContext2D;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const ss = (t: number) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

// ── 표정 → 눈썹·눈·입 ─────────────────────────────
export const EXPR = {
  neutral: { brow: 0, lift: 0, eye: 1, mouth: 0, smile: 0 },
  determined: { brow: 9, lift: -2, eye: 0.8, mouth: 0, smile: -0.4 },
  joy: { brow: -5, lift: 3, eye: 0.55, mouth: 0.25, smile: 1 },
  sorrow: { brow: -12, lift: 3, eye: 0.7, mouth: 0, smile: -0.8 },
  surprise: { brow: -4, lift: 7, eye: 1.35, mouth: 0.7, smile: 0 },
  anger: { brow: 16, lift: -3, eye: 0.85, mouth: 0.35, smile: -0.9 },
  calm: { brow: 0, lift: 1, eye: 0.5, mouth: 0, smile: 0.3 },
  shout: { brow: 12, lift: -1, eye: 1.05, mouth: 1, smile: -0.2 },
} as const;

// ── 얼굴 ─────────────────────────────
const FACE = 'M -4 36 L 44 42 C 58 48 66 60 68 72 C 72 77 76 82 74 88 C 73 93 77 99 83 105 C 89 110 97 114 94 120 C 91 124 83 122 80 125 L 82 130 C 80 133 79 135 81 138 C 83 144 80 151 76 158 C 70 166 56 169 46 167 L 44 214 L -6 216 Z';

function drawHead(ctx: Ctx, o: DrawOpts) {
  const { skin } = o.pal;
  const e = EXPR[o.expr];
  const face = path(FACE);
  fill(ctx, face, skin.base);
  within(ctx, face, () => {
    // 이마 위쪽 은은한 빛, 뺨 붉은 기
    fill(ctx, 'M 30 30 L 80 30 L 80 120 L 30 120 Z', rad(ctx, 70, 70, 50, [[0, 'rgba(255,214,170,0.35)'], [1, 'rgba(255,214,170,0)']]));
    fill(ctx, blob([[52, 108], [66, 104], [70, 116], [58, 124], [48, 118]]), 'rgba(196,92,70,0.22)');
    // 그림자: 얼굴 뒤쪽(두건 그늘)·눈두덩·코 밑·턱 밑·목
    fill(ctx, 'M -10 30 L 36 30 C 36 70 32 110 38 150 C 42 170 44 190 50 220 L -10 220 Z', skin.shade);
    fill(ctx, blob([[56, 86], [72, 86], [74, 96], [64, 102], [54, 98]]), skin.shade);
    fill(ctx, 'M 78 121 C 84 123 90 122 93 120 C 90 126 84 127 79 127 Z', skin.shade);
    fill(ctx, 'M 40 160 C 56 170 70 166 78 156 L 70 214 L 40 214 Z', skin.shade);
    fill(ctx, 'M 44 172 L 70 170 L 70 214 L 44 214 Z', skin.deep, 0.5);
    // 빛: 코등·이마 앞·광대
    ink(ctx, [[62, 54, 0.6], [68, 66, 1], [70, 74, 0.6]], 5, skin.light, 0.5);
    ink(ctx, [[78, 100, 0.5], [88, 109, 1], [92, 115, 0.4]], 4, skin.light, 0.5);
    ink(ctx, [[58, 106, 0.4], [66, 108, 1], [70, 112, 0.3]], 4, skin.light, 0.5);
  });
  // 주름: 이마·눈가·콧방울
  const L = o.pal.skin.line;
  ink(ctx, [[50, 58], [58, 59], [65, 63]], 1.4, L);
  ink(ctx, [[52, 66], [60, 67], [66, 70]], 1.3, L);
  ink(ctx, [[54, 100], [49, 97], [45, 92]], 1.3, L);
  ink(ctx, [[55, 104], [49, 105], [44, 104]], 1.2, L);
  ink(ctx, [[80, 112], [77, 117], [80, 121]], 1.6, L);
  // 눈
  const open = clamp(e.eye, 0.25, 1.4);
  const ey = 95 - e.lift * 0.3;
  ctx.save();
  const eyeShape = path(`M 60 ${ey} C 64 ${ey - 5 * open} 70 ${ey - 5 * open} 73 ${ey - 1} C 70 ${ey + 3.5 * open} 64 ${ey + 4 * open} 60 ${ey} Z`);
  fill(ctx, eyeShape, '#efe7da');
  within(ctx, eyeShape, () => {
    fill(ctx, `M 66 ${ey - 8} L 74 ${ey - 8} L 74 ${ey + 8} L 66 ${ey + 8} Z`, o.pal.eye);
    ctx.beginPath(); ctx.arc(70.5, ey - 0.5, 1.4, 0, Math.PI * 2); ctx.fillStyle = '#100a06'; ctx.fill();
    ctx.beginPath(); ctx.arc(69, ey - 2, 0.9, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
    fill(ctx, `M 58 ${ey - 8} L 76 ${ey - 8} L 76 ${ey - 2.5 * open} C 70 ${ey - 4 * open} 64 ${ey - 4 * open} 58 ${ey - 1} Z`, 'rgba(60,30,20,0.25)');
  });
  ctx.restore();
  ink(ctx, [[58, ey + 0.5, 0.6], [64, ey - 5 * open, 1.2], [70, ey - 5 * open, 1.2], [74, ey - 1, 0.7]], 2.4, o.pal.ink, 0.2);
  ink(ctx, [[61, ey + 2, 0.3], [66, ey + 4 * open, 0.8], [71, ey + 2.5, 0.4]], 1.2, L, 0.3);
  ink(ctx, [[60, ey - 7 * open - 1, 0.4], [67, ey - 8 * open - 1, 0.8], [72, ey - 6 * open, 0.3]], 1.1, L, 0.3);
  // 눈썹(희고 숱 많음)
  const by = 84 - e.lift;
  const tilt = e.brow * 0.35;
  const brow = blob([[52, by + 2 - tilt * 0.4], [60, by - 4 - tilt * 0.2], [70, by - 4 + tilt * 0.5], [79, by + 1 + tilt], [72, by + 3 + tilt * 0.7], [60, by + 4]]);
  fill(ctx, brow, o.pal.hair.base);
  within(ctx, brow, () => fill(ctx, `M 40 ${by + 1} L 90 ${by + 1 + tilt} L 90 ${by + 10} L 40 ${by + 10} Z`, o.pal.hair.shade));
  strands(ctx, [[[54, by + 2], [64, by - 2], [76, by + tilt]], [[56, by + 4], [66, by + 1], [79, by + 2 + tilt]]], 0.9, o.pal.hair.line, 0.7);
  outline(ctx, brow, 0.9, o.pal.hair.line);
  // 바깥선(빛 쪽 가늘게, 턱 밑 굵게)
  ink(ctx, [[44, 42, 0.5], [60, 50, 0.8], [68, 72, 1], [75, 84, 1], [74, 90, 0.8], [83, 105, 0.9], [94, 115, 1.2], [92, 122, 1.4], [81, 125, 1]], 2.4, o.pal.ink, 0.1);
  ink(ctx, [[46, 167, 0.6], [44, 190, 1.2], [44, 214, 1.4]], 2.6, o.pal.ink, 0.15);
}

// ── 수염 ─────────────────────────────
const BEARD = 'M 48 104 C 60 108 72 110 82 119 C 90 126 92 134 86 140 C 94 150 100 166 100 186 C 104 210 98 232 100 252 C 102 276 92 296 90 316 C 88 336 80 352 70 370 C 68 354 62 340 58 326 C 50 304 46 290 38 270 C 28 246 24 226 18 206 C 14 184 22 156 30 132 C 36 118 42 108 48 104 Z';
function drawBeard(ctx: Ctx, o: DrawOpts) {
  const h = o.pal.hair;
  const e = EXPR[o.expr];
  const b = path(BEARD);
  fill(ctx, b, h.base);
  within(ctx, b, () => {
    fill(ctx, 'M 20 100 C 38 150 44 230 54 380 L 10 380 Z', h.shade);
    fill(ctx, 'M 30 250 C 50 290 76 320 100 320 L 100 380 L 30 380 Z', h.shade, 0.6);
    fill(ctx, 'M 36 128 C 60 134 80 132 90 136 L 90 150 C 70 152 50 150 36 146 Z', h.shade, 0.55);
    // 빛줄기
    ink(ctx, [[88, 150, 0.4], [96, 190, 1], [92, 240, 0.9], [94, 270, 0.3]], 8, h.light, 0.4);
    ink(ctx, [[60, 110, 0.4], [74, 116, 1], [84, 124, 0.4]], 4, h.light, 0.4);
    // 덩어리(타래): 그림자 쪽 + 가르는 S선 + 가는 결
    const locks: Pt[][] = [
      [[40, 150], [50, 210], [46, 260], [56, 320], [66, 360]],
      [[56, 146], [66, 206], [62, 262], [72, 318], [74, 350]],
      [[72, 146], [84, 200], [80, 250], [86, 300]],
      [[86, 150], [96, 196], [92, 240], [96, 270]],
    ];
    for (const l of locks) {
      const sh: [number, number][] = [...l.map((p) => [p[0] - 2, p[1]] as [number, number]), ...l.slice().reverse().map((p) => [p[0] - 9, p[1] + 4] as [number, number])];
      fill(ctx, blob(sh), h.shade, 0.75);
      ink(ctx, l.map((p, i) => [p[0], p[1], i === 0 || i === l.length - 1 ? 0.3 : 1] as Pt), 1.6, h.line, 0.3);
    }
    const fine: Pt[][] = [];
    for (let i = 0; i < 12; i++) { const x = 38 + i * 5; fine.push([[x, 156], [x + 8, 214], [x + 4, 262], [x + 10, 310 - Math.abs(i - 6) * 6]]); }
    strands(ctx, fine, 0.8, h.line, 0.35);
    strands(ctx, [[[52, 112], [66, 118], [80, 126], [86, 134]], [[48, 120], [62, 126], [76, 132]]], 1, h.line, 0.6);
  });
  // 입: 열리면 수염 사이 어두운 틈
  if (e.mouth > 0.05) {
    const m = blob([[74, 132], [84, 133], [86, 133 + 10 * e.mouth], [78, 135 + 13 * e.mouth], [72, 134 + 6 * e.mouth]]);
    fill(ctx, m, '#3a1712');
    within(ctx, m, () => fill(ctx, `M 70 ${136 + 9 * e.mouth} L 90 ${136 + 9 * e.mouth} L 90 160 L 70 160 Z`, '#8a3b33'));
  }
  // 콧수염 가르는 선
  ink(ctx, [[56, 114, 0.4], [70, 124, 1], [86, 136, 0.6]], 1.6, h.line, 0.3);
  ink(ctx, [[82, 120, 0.5], [90, 131, 1], [88, 140, 0.8], [99, 170, 0.9], [100, 200, 0.8], [99, 234, 0.9], [100, 262, 1], [92, 300, 1.1], [86, 336, 1], [70, 370, 0.5]], 2.2, h.line, 0.06);
  ink(ctx, [[70, 370, 0.5], [60, 336, 1.1], [44, 292, 1.3], [28, 240, 1.4], [18, 200, 1.4], [28, 140, 1], [48, 104, 0.5]], 2.4, h.line, 0.06);
}

// ── 두건 ─────────────────────────────
const WRAP = 'M 46 46 C 45 28 28 10 0 8 C -34 6 -58 24 -66 56 C -72 84 -80 120 -96 160 C -110 196 -122 236 -126 278 C -100 292 -66 290 -40 282 C -26 276 -14 268 -4 258 C 0 236 2 210 6 186 C 10 160 16 130 21 108 C 27 84 37 64 46 46 Z';
function drawWrap(ctx: Ctx, o: DrawOpts) {
  const w = o.pal.wrap, bd = o.pal.band;
  const p = path(WRAP);
  fill(ctx, p, w.base);
  within(ctx, p, () => {
    fill(ctx, 'M -140 40 C -70 70 -60 160 -60 300 L -140 300 Z', w.shade);
    fill(ctx, 'M -10 60 C -6 120 0 170 10 270 L 40 60 Z', w.shade, 0.7);
    fill(ctx, 'M -60 140 C -50 200 -40 250 -30 290 L -46 290 C -56 250 -64 200 -70 150 Z', w.deep, 0.5);
    fill(ctx, 'M 4 64 C 10 100 12 130 14 150 L 30 150 L 40 64 Z', w.deep, 0.35);
    fill(ctx, 'M -30 14 C 0 8 30 20 44 44 L 30 44 C 20 30 0 22 -30 26 Z', w.light, 0.7);
    const folds: Pt[][] = [[[-46, 70, 0.3], [-64, 140, 1], [-86, 220, 0.8], [-100, 280, 0.3]], [[-24, 70, 0.3], [-36, 160, 1], [-50, 240, 0.7], [-56, 284, 0.2]], [[-4, 80, 0.2], [-10, 150, 0.8], [-16, 230, 0.5]], [[-66, 150, 0.2], [-92, 230, 1], [-112, 280, 0.3]]];
    for (const f of folds) ink(ctx, f, 2.2, w.line, 0.4);
    ink(ctx, [[-40, 90, 0.2], [-44, 160, 1], [-52, 240, 0.3]], 6, w.shade, 0.5);
  });
  // 끈
  const band = path('M 47 38 C 20 30 -30 34 -62 48 L -64 62 C -30 49 20 46 46 53 Z');
  fill(ctx, band, bd.base);
  within(ctx, band, () => {
    fill(ctx, 'M -70 56 C -30 46 20 46 52 52 L 52 64 L -70 70 Z', bd.shade);
    for (let i = 0; i < 9; i++) { const x = 44 - i * 12, y = 46 + Math.abs(x) * 0.02 + (x < 0 ? -x * 0.08 : 0); ink(ctx, [[x, y - 4], [x - 4, y + 4]], 1.4, bd.line, 0.2); }
    ink(ctx, [[48, 43], [10, 37], [-40, 42], [-58, 50]], 1.6, bd.light, 0.3);
  });
  outline(ctx, band, 1.6, o.pal.ink);
  // 얼굴 쪽 두건 두께(안쪽 그늘)
  ink(ctx, [[46, 48, 0.6], [34, 78, 1.6], [21, 110, 1.8], [10, 160, 1.6], [4, 188, 1.2]], 2.8, w.line, 0.15);
  ink(ctx, [[46, 48, 0.6], [43, 28, 1], [26, 12, 0.9], [0, 8, 0.7], [-36, 8, 0.9], [-60, 30, 1.2], [-70, 70, 1.4], [-84, 130, 1.6], [-108, 196, 1.7], [-126, 278, 1.3]], 2.4, o.pal.ink, 0.06);
  ink(ctx, [[-126, 278, 0.8], [-80, 292, 1.2], [-40, 282, 1.1], [-4, 258, 0.8]], 2.4, o.pal.ink, 0.1);
}

// ── 겉옷(튜닉) + 띠 ─────────────────────────────
const ROBE = 'M 16 198 L 50 204 C 70 236 84 276 84 318 C 84 368 76 420 70 462 L 68 484 C 78 580 92 700 102 820 C 108 890 114 934 118 948 C 76 962 34 952 0 960 C -34 968 -78 956 -118 950 C -112 900 -100 800 -88 700 C -78 610 -70 530 -64 488 C -70 420 -80 340 -72 292 C -66 250 -50 222 -26 204 Z';
function drawRobe(ctx: Ctx, o: DrawOpts) {
  const r = o.pal.robe, s = o.pal.sash, t = o.pal.trim;
  const p = path(ROBE);
  fill(ctx, p, r.base);
  within(ctx, p, () => {
    // 몸통 등 쪽 그림자, 수염 아래 가슴 그림자, 띠 아래
    fill(ctx, 'M -100 180 C -46 220 -36 300 -30 400 C -26 470 -36 520 -42 560 L -110 560 Z', r.shade);
    fill(ctx, 'M 20 200 C 44 260 64 324 90 334 L 90 200 Z', r.shade, 0.85);
    fill(ctx, 'M 0 494 C 24 508 60 508 90 500 L 90 536 C 50 532 24 528 0 524 Z', r.deep, 0.6);
    // 치마 주름: 그림자 쐐기 + 선
    const folds = [{ x: 52, w: 12, dir: 1.6 }, { x: 22, w: 18, dir: 0.6 }, { x: -12, w: 20, dir: -0.8 }, { x: -44, w: 24, dir: -2 }];
    for (const f of folds) {
      const d = `M ${f.x} 505 C ${f.x + f.dir * 3} 640 ${f.x + f.dir * 6} 800 ${f.x + f.dir * 10} 975 L ${f.x + f.dir * 10 - f.w} 975 C ${f.x - f.w * 0.4} 800 ${f.x - f.w * 0.15} 640 ${f.x - 2} 505 Z`;
      fill(ctx, d, r.shade, 0.9);
      ink(ctx, [[f.x, 515, 0.2], [f.x + f.dir * 3, 640, 0.8], [f.x + f.dir * 6, 800, 1.1], [f.x + f.dir * 9, 944, 0.5]], 2.2, r.line, 0.3);
    }
    fill(ctx, 'M -130 500 C -84 600 -78 800 -80 974 L -130 974 Z', r.deep, 0.7);
    // 빛: 가슴 앞·치마 앞 능선
    ink(ctx, [[66, 236, 0.3], [78, 290, 1], [78, 360, 0.8], [70, 430, 0.3]], 8, r.light, 0.4);
    ink(ctx, [[76, 560, 0.2], [88, 700, 1], [100, 860, 0.8], [108, 950, 0.2]], 8, r.light, 0.4);
    ink(ctx, [[36, 560, 0.2], [42, 720, 0.8], [48, 900, 0.3]], 6, r.light, 0.35);
    // 옷단 금빛 단
    ctx.save();
    ctx.lineWidth = 26; ctx.strokeStyle = t.base; ctx.lineJoin = 'round';
    ctx.stroke(path('M 126 952 C 76 966 34 956 0 964 C -34 972 -78 960 -126 954'));
    ctx.lineWidth = 3; ctx.strokeStyle = t.shade;
    ctx.stroke(path('M 126 941 C 76 955 34 945 0 953 C -34 961 -78 949 -126 943'));
    ctx.restore();
    for (let i = 0; i < 19; i++) { const x = 110 - i * 12.5; ctx.beginPath(); ctx.arc(x, 968 + Math.sin(i * 1.7) * 2, 2.2, 0, Math.PI * 2); ctx.fillStyle = t.deep; ctx.fill(); }
    // 목둘레(안쪽 어둠)
    fill(ctx, 'M 22 198 L 46 204 C 44 222 38 236 30 244 C 26 228 22 212 22 198 Z', r.deep);
  });
  // 바깥선
  ink(ctx, [[50, 204, 0.6], [74, 240, 0.8], [84, 318, 0.9], [76, 420, 0.8], [69, 474, 0.9], [80, 600, 0.8], [98, 790, 0.9], [112, 910, 1], [118, 948, 0.8]], 2.4, o.pal.ink, 0.06);
  ink(ctx, [[-26, 204, 0.6], [-62, 250, 1.2], [-74, 340, 1.5], [-68, 440, 1.4], [-64, 488, 1.2], [-78, 610, 1.5], [-100, 800, 1.6], [-118, 950, 1.2]], 2.6, o.pal.ink, 0.06);
  ink(ctx, [[118, 948, 1], [76, 962, 1.4], [34, 952, 1.2], [0, 960, 1.4], [-40, 968, 1.5], [-118, 950, 1.1]], 2.4, o.pal.ink, 0.08);
  // 띠
  const sash = path('M -66 470 C -24 466 30 460 72 460 L 71 498 C 30 500 -24 502 -66 506 Z');
  fill(ctx, sash, s.base);
  within(ctx, sash, () => {
    fill(ctx, 'M -60 486 C -20 484 20 482 60 480 L 60 506 L -60 510 Z', s.shade);
    fill(ctx, 'M -60 460 L -30 460 L -30 510 L -60 510 Z', s.deep, 0.6);
    ink(ctx, [[-50, 476], [0, 472], [50, 468]], 1.6, s.line, 0.3);
    ink(ctx, [[-40, 467], [10, 463], [52, 462]], 3, s.light, 0.4);
  });
  outline(ctx, sash, 1.8, o.pal.ink);
  // 매듭과 늘어진 끈 두 가닥
  const end1 = path('M 58 486 C 64 530 64 580 60 636 L 74 640 C 78 584 78 530 72 486 Z');
  const end2 = path('M 68 488 C 78 520 86 570 90 620 L 102 614 C 98 566 90 520 80 486 Z');
  for (const [e, dark] of [[end2, true], [end1, false]] as const) {
    fill(ctx, e, dark ? s.shade : s.base);
    within(ctx, e, () => { fill(ctx, 'M 50 480 L 66 480 L 64 650 L 50 650 Z', s.shade); fill(ctx, 'M 40 612 L 110 600 L 110 650 L 40 660 Z', t.base); });
    outline(ctx, e, 1.6, o.pal.ink);
  }
  const knot = blob([[58, 474], [76, 470], [82, 486], [74, 500], [58, 498]]);
  fill(ctx, knot, s.base);
  within(ctx, knot, () => fill(ctx, 'M 40 486 L 90 484 L 90 510 L 40 510 Z', s.shade));
  outline(ctx, knot, 1.8, o.pal.ink);
}

// ── 망토 ─────────────────────────────
const MANTLE = 'M 36 214 C 22 199 0 193 -24 197 C -56 203 -76 228 -84 272 C -96 370 -110 480 -120 610 C -130 740 -140 860 -150 950 C -108 964 -60 962 -16 966 C -8 800 2 640 14 480 C 22 380 30 290 36 214 Z';
function drawMantle(ctx: Ctx, o: DrawOpts) {
  const m = o.pal.mantle, t = o.pal.trim;
  const p = path(MANTLE);
  fill(ctx, p, m.base);
  within(ctx, p, () => {
    fill(ctx, 'M -170 230 C -96 300 -90 600 -92 990 L -170 990 Z', m.shade);
    fill(ctx, 'M -50 300 C -48 500 -50 700 -56 980 L -76 980 C -70 700 -64 500 -62 300 Z', m.shade, 0.8);
    fill(ctx, 'M -10 320 C -14 500 -16 700 -20 980 L -30 980 C -28 700 -26 500 -22 320 Z', m.shade, 0.6);
    for (const f of [[[-58, 300, 0.2], [-60, 520, 1], [-66, 760, 1], [-74, 950, 0.4]], [[-26, 330, 0.2], [-26, 560, 0.9], [-30, 800, 0.9], [-34, 955, 0.3]], [[-84, 400, 0.2], [-96, 650, 0.9], [-112, 900, 0.4]], [[-104, 520, 0.2], [-120, 760, 0.9], [-134, 940, 0.4]]] as Pt[][]) ink(ctx, f, 2.2, m.line, 0.3);
    ink(ctx, [[-2, 208, 0.4], [-30, 206, 1], [-54, 220, 0.6]], 9, m.light, 0.5);
    ink(ctx, [[-40, 330, 0.2], [-42, 560, 1], [-46, 800, 0.8], [-50, 940, 0.2]], 7, m.light, 0.35);
    // 앞 가장자리 안감 + 금줄
    ctx.save();
    ctx.lineWidth = 18; ctx.strokeStyle = o.pal.lining; ctx.lineJoin = 'round';
    ctx.stroke(path('M 36 214 C 30 290 22 380 14 480 C 2 640 -8 800 -16 966'));
    ctx.lineWidth = 6; ctx.strokeStyle = t.base;
    ctx.stroke(path('M 30 222 C 24 296 16 386 8 484 C -4 644 -14 804 -22 962'));
    ctx.restore();
    // 아랫단 금줄
    ctx.save(); ctx.lineWidth = 10; ctx.strokeStyle = t.shade; ctx.stroke(path('M -156 946 C -108 958 -60 956 -14 960')); ctx.restore();
  });
  ink(ctx, [[36, 214, 0.6], [18, 197, 0.8], [-24, 197, 0.9], [-62, 208, 1.2], [-84, 272, 1.6], [-104, 440, 1.7], [-130, 740, 1.7], [-150, 950, 1.4]], 2.6, o.pal.ink, 0.05);
  ink(ctx, [[-150, 950, 1], [-80, 963, 1.3], [-16, 966, 1]], 2.4, o.pal.ink, 0.1);
  ink(ctx, [[36, 214, 0.8], [28, 300, 1], [14, 480, 1.1], [0, 700, 1.2], [-16, 966, 1]], 2.2, o.pal.ink, 0.05);
}

// ── 팔(소매) ─────────────────────────────
const SLEEVE = 'M 34 222 C 44 280 46 340 44 398 C 48 450 56 500 66 540 C 58 557 42 567 24 573 C 10 590 -6 598 -16 590 C -20 560 -18 520 -14 480 C -18 430 -22 380 -22 320 C -22 280 -18 250 -10 230 C 0 217 20 213 34 222 Z';
export function drawSleeve(ctx: Ctx, o: DrawOpts, far: boolean) {
  const r = o.pal.robe, t = o.pal.trim;
  const base = far ? r.shade : r.base, shade = far ? r.deep : r.shade;
  const p = path(SLEEVE);
  fill(ctx, p, base);
  within(ctx, p, () => {
    fill(ctx, 'M -40 220 C -6 260 0 340 4 420 C 6 470 0 520 -4 600 L -40 600 Z', shade);
    fill(ctx, 'M -30 480 C 0 520 20 560 40 600 L -30 610 Z', shade);
    // 팔꿈치 안쪽 주름
    for (const [a, b] of [[[44, 386], [30, 398]], [[46, 404], [28, 420]], [[48, 424], [34, 436]]] as [V, V][]) {
      ink(ctx, [[a[0], a[1], 0.3], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 3, 1], [b[0], b[1], 0.3]], 2.4, far ? r.line : r.line, 0.4);
      fill(ctx, blob([[a[0], a[1] + 2], [b[0], b[1] + 2], [b[0] - 2, b[1] + 8], [a[0] - 2, a[1] + 8]]), shade, 0.6);
    }
    for (const f of [[[0, 470, 0.2], [-2, 530, 1], [-8, 585, 0.4]], [[14, 470, 0.2], [14, 520, 0.8], [8, 575, 0.4]]] as Pt[][]) ink(ctx, f, 2, r.line, 0.4);
    if (!far) {
      ink(ctx, [[34, 236, 0.3], [40, 300, 1], [40, 370, 0.6]], 6, r.light, 0.45);
      ink(ctx, [[48, 440, 0.3], [56, 490, 1], [62, 530, 0.4]], 6, r.light, 0.45);
    }
    // 소매 끝 금단
    ctx.save(); ctx.lineWidth = 14; ctx.strokeStyle = far ? t.shade : t.base; ctx.lineJoin = 'round';
    ctx.stroke(path('M 70 534 C 60 553 42 563 24 569 C 10 586 -6 594 -18 586')); ctx.restore();
  });
  // 소매 속(어둠)
  const hole = blob([[60, 540], [50, 552], [30, 560], [36, 548], [52, 536]]);
  fill(ctx, hole, '#1e120c', 0.85);
  ink(ctx, [[34, 222, 0.5], [44, 290, 0.8], [44, 398, 0.9], [56, 490, 0.9], [66, 540, 0.8]], 2.3, o.pal.ink, 0.06);
  ink(ctx, [[66, 540, 0.8], [44, 565, 1.2], [24, 573, 1.2], [4, 594, 1.4], [-16, 590, 1.2], [-18, 520, 1.6], [-22, 380, 1.6], [-18, 254, 1.2], [0, 217, 0.7], [34, 222, 0.5]], 2.6, o.pal.ink, 0.04);
}

const SLEEVE_F = 'M 36 222 C 46 270 48 330 42 378 C 62 392 88 410 110 438 L 124 446 C 128 478 122 520 110 550 C 92 568 62 574 34 568 C 10 562 -14 522 -22 472 C -26 420 -24 360 -22 310 C -22 270 -16 246 -6 230 C 4 218 22 214 36 222 Z';
function drawSleeveF(ctx: Ctx, o: DrawOpts) {
  const r = o.pal.robe, t = o.pal.trim;
  const p = path(SLEEVE_F);
  fill(ctx, p, r.base);
  within(ctx, p, () => {
    // 위팔 뒤쪽·늘어진 자락 아래쪽 그림자
    fill(ctx, 'M -40 220 C -4 260 2 330 4 400 C 20 440 50 470 80 500 C 100 520 118 540 130 560 L -40 600 Z', r.shade);
    fill(ctx, 'M -40 500 C 0 540 40 560 120 560 L 120 600 L -40 600 Z', r.deep, 0.55);
    // 팔꿈치 안쪽 주름(접힌 곳에 몰림)
    for (const [a, b, c] of [[[42, 380], [36, 400], [22, 412]], [[58, 392], [44, 410], [30, 428]], [[74, 404], [60, 424], [46, 444]]] as [number, number][][]) {
      fill(ctx, blob([[a[0], a[1] + 2], [b[0], b[1] + 2], [c[0], c[1] + 3], [c[0] - 2, c[1] + 10], [b[0] - 3, b[1] + 9], [a[0] - 3, a[1] + 8]]), r.shade, 0.9);
      ink(ctx, [[a[0], a[1], 0.3], [b[0], b[1], 1.1], [c[0], c[1], 0.3]], 2.4, r.line, 0.35);
    }
    // 늘어진 자락의 세로 주름
    for (const f of [[[20, 470, 0.2], [26, 520, 1], [30, 562, 0.4]], [[50, 470, 0.2], [58, 520, 1], [62, 566, 0.4]], [[84, 482, 0.2], [90, 530, 0.9], [92, 560, 0.3]]] as Pt[][]) ink(ctx, f, 2.2, r.line, 0.35);
    ink(ctx, [[30, 236, 0.3], [40, 300, 1], [40, 360, 0.6]], 7, r.light, 0.45);
    ink(ctx, [[60, 396, 0.3], [86, 418, 1], [112, 440, 0.4]], 6, r.light, 0.5);
    // 소매 끝 금단
    ctx.save(); ctx.lineWidth = 15; ctx.strokeStyle = t.base; ctx.lineJoin = 'round';
    ctx.stroke(path('M 118 440 C 128 476 120 520 108 552')); ctx.restore();
    ctx.save(); ctx.lineWidth = 3; ctx.strokeStyle = t.shade; ctx.stroke(path('M 110 446 C 118 478 112 518 100 548')); ctx.restore();
  });
  const hole = blob([[118, 450], [124, 470], [120, 500], [112, 486], [112, 462]]);
  fill(ctx, hole, '#1e120c', 0.9);
  ink(ctx, [[36, 222, 0.5], [46, 290, 0.8], [42, 378, 1], [70, 398, 0.8], [110, 438, 0.7], [124, 446, 0.6]], 2.3, o.pal.ink, 0.06);
  ink(ctx, [[124, 446, 0.7], [126, 490, 1], [110, 550, 1.2], [70, 572, 1.4], [34, 568, 1.4], [0, 548, 1.5], [-22, 472, 1.6], [-22, 330, 1.5], [-12, 238, 1.1], [10, 216, 0.7], [36, 222, 0.5]], 2.6, o.pal.ink, 0.04);
}

/** 팔을 높이 든 때 바꿔 끼우는 소매: 넓은 소매가 팔꿈치로 흘러내려 뭉치고 아래팔이 드러남 */
const SLEEVE_UP = 'M 36 222 C 46 270 50 330 50 372 C 58 380 66 392 70 404 L 76 420 C 78 440 72 462 60 474 C 40 478 18 466 2 448 C -14 430 -24 400 -26 360 C -26 300 -18 254 -6 230 C 4 218 22 214 36 222 Z';
function drawSleeveUp(ctx: Ctx, o: DrawOpts) {
  const r = o.pal.robe, t = o.pal.trim, k = o.pal.skin;
  // 드러난 아래팔(근육 결, 그림자)
  const fore = path('M 54 418 C 74 422 92 436 110 450 L 112 472 C 94 476 76 478 56 474 Z');
  fill(ctx, fore, k.base);
  within(ctx, fore, () => { fill(ctx, 'M 50 452 C 80 462 100 466 120 468 L 120 490 L 50 490 Z', k.shade); ink(ctx, [[62, 426, 0.3], [86, 436, 1], [106, 452, 0.3]], 4, k.light, 0.4); });
  ink(ctx, [[74, 446, 0.2], [90, 452, 1], [104, 458, 0.2]], 1.2, k.line, 0.3);
  ink(ctx, [[56, 418, 0.5], [84, 428, 1], [110, 450, 0.7]], 2, o.pal.ink, 0.1);
  ink(ctx, [[112, 472, 0.6], [86, 477, 1.2], [56, 474, 0.8]], 2.4, o.pal.ink, 0.1);
  const p = path(SLEEVE_UP);
  fill(ctx, p, r.base);
  within(ctx, p, () => {
    fill(ctx, 'M -40 220 C -4 260 0 330 4 400 C 20 430 40 450 70 470 L -40 500 Z', r.shade);
    // 뭉친 주름(팔꿈치 쪽으로 겹겹이)
    for (let i = 0; i < 4; i++) {
      const x = 18 + i * 13;
      fill(ctx, blob([[x, 380 + i * 6], [x + 8, 384 + i * 6], [x + 4, 462 - i * 2], [x - 4, 458 - i * 2]]), r.shade, 0.8);
      ink(ctx, [[x + 2, 382 + i * 6, 0.3], [x + 6, 420 + i * 2, 1], [x + 2, 460 - i * 2, 0.3]], 2.2, r.line, 0.35);
    }
    ink(ctx, [[30, 236, 0.3], [42, 300, 1], [44, 360, 0.6]], 7, r.light, 0.45);
    ctx.save(); ctx.lineWidth = 15; ctx.strokeStyle = t.base; ctx.lineJoin = 'round';
    ctx.stroke(path('M 72 410 C 80 436 74 462 60 476')); ctx.restore();
  });
  const hole = blob([[70, 418], [76, 440], [70, 462], [64, 446], [64, 426]]);
  fill(ctx, hole, '#1e120c', 0.85);
  outline(ctx, p, 2.4, o.pal.ink);
}

/** 옆으로 뻗은 팔 끝 주먹: 손목(왼쪽)에서 와서 세운 지팡이(x 130)를 쥠 */
export function drawGripH(ctx: Ctx, o: DrawOpts) {
  const k = o.pal.skin, L = o.pal.ink;
  const back = blob([[102, 452], [118, 448], [134, 452], [140, 470], [136, 492], [118, 496], [104, 488], [100, 470]]);
  fill(ctx, back, k.base);
  within(ctx, back, () => { fill(ctx, 'M 90 478 L 150 476 L 150 510 L 90 510 Z', k.shade); ink(ctx, [[108, 456, 0.4], [124, 452, 1], [134, 458, 0.4]], 4, k.light, 0.4); });
  outline(ctx, back, 2, L);
  for (let i = 0; i < 4; i++) {
    const y = 456 + i * 10;
    const f = blob([[126, y], [142, y - 1], [150, y + 4], [146, y + 10], [128, y + 10]]);
    fill(ctx, f, k.base);
    within(ctx, f, () => fill(ctx, `M 120 ${y + 6} L 160 ${y + 5} L 160 ${y + 14} L 120 ${y + 14} Z`, k.shade));
    outline(ctx, f, 1.6, L);
    ink(ctx, [[146, y + 2], [148, y + 6]], 1, k.line, 0.2);
  }
  const thumb = blob([[108, 452], [124, 444], [142, 446], [146, 452], [136, 456], [116, 458]]);
  fill(ctx, thumb, k.light);
  within(ctx, thumb, () => fill(ctx, 'M 100 452 L 150 452 L 150 462 L 100 462 Z', k.base));
  outline(ctx, thumb, 1.8, L);
  ink(ctx, [[140, 447], [144, 451]], 1.4, k.line, 0.2);
}

/** 팔을 높이 든 때의 주먹(옆모습): 아래팔이 아래에서 손목(106, 462)으로 들어오고, 주먹은 그 위에서 세운 지팡이(x 130)를 감쌈.
 *  손등이 보는 사람 쪽, 손가락 마디가 앞(오른쪽), 엄지가 위. 관절 원장 J-손목-지팡이 */
export function drawGripUpSide(ctx: Ctx, o: DrawOpts) {
  const k = o.pal.skin, L = o.pal.ink;
  const wrist = blob([[96, 462], [108, 456], [116, 468], [110, 484], [98, 480]]);
  fill(ctx, wrist, k.shade); outline(ctx, wrist, 1.6, L);
  const back = blob([[102, 452], [116, 442], [132, 444], [138, 466], [128, 486], [108, 482]]);
  fill(ctx, back, k.base);
  within(ctx, back, () => { fill(ctx, 'M 90 470 L 140 476 L 140 500 L 90 500 Z', k.shade); ink(ctx, [[110, 450, 0.4], [124, 446, 1], [132, 452, 0.4]], 3, k.light, 0.45); });
  outline(ctx, back, 1.9, L);
  for (let i = 0; i < 4; i++) {
    const y = 448 + i * 9;
    const f = blob([[122, y], [140, y - 1], [149, y + 3], [146, y + 9], [124, y + 9]]);
    fill(ctx, f, i % 2 ? k.base : k.light);
    within(ctx, f, () => fill(ctx, `M 118 ${y + 5} L 154 ${y + 5} L 154 ${y + 12} L 118 ${y + 12} Z`, k.shade));
    outline(ctx, f, 1.6, L);
    ink(ctx, [[134, y + 1.5], [135, y + 6.5]], 1, k.line, 0.2);
  }
  const th = blob([[106, 446], [122, 437], [140, 439], [145, 445], [132, 450], [114, 452]]);
  fill(ctx, th, k.light);
  within(ctx, th, () => fill(ctx, 'M 100 446 L 150 446 L 150 454 L 100 454 Z', k.base));
  outline(ctx, th, 1.7, L);
}

// ── 손 ─────────────────────────────
export function drawHand(ctx: Ctx, o: DrawOpts, pose: 'grip' | 'relax' | 'open' | 'point', far: boolean) {
  const k = o.pal.skin;
  const base = far ? k.shade : k.base, shade = far ? k.deep : k.shade;
  const L = o.pal.ink;
  if (pose === 'grip') {
    // 주먹으로 지팡이(가운데 x 50)를 쥠: 손등은 뒤, 네 손가락이 앞에서 감싸고 엄지가 위
    const palm = blob([[26, 556], [44, 552], [58, 562], [62, 590], [56, 612], [36, 614], [26, 596], [22, 572]]);
    fill(ctx, palm, base);
    within(ctx, palm, () => fill(ctx, 'M 10 580 L 40 576 L 44 630 L 10 630 Z', shade));
    outline(ctx, palm, 2, L);
    for (let i = 0; i < 4; i++) {
      const y = 572 + i * 11;
      const f = blob([[44, y], [62, y - 2], [70, y + 4], [66, y + 11], [46, y + 11]]);
      fill(ctx, f, i % 2 ? base : k.light);
      within(ctx, f, () => fill(ctx, `M 40 ${y + 6} L 80 ${y + 5} L 80 ${y + 14} L 40 ${y + 14} Z`, shade));
      outline(ctx, f, 1.7, L);
      ink(ctx, [[66, y + 2], [68, y + 6]], 1, k.line, 0.2);
    }
    const thumb = blob([[30, 560], [46, 556], [62, 562], [66, 570], [56, 574], [38, 570]]);
    fill(ctx, thumb, k.light);
    within(ctx, thumb, () => fill(ctx, 'M 30 568 L 70 568 L 70 580 L 30 580 Z', base));
    outline(ctx, thumb, 1.8, L);
    ink(ctx, [[60, 562], [64, 567]], 1.4, k.line, 0.2);
    return;
  }
  if (pose === 'relax') {
    const h = path('M 22 556 C 30 552 42 554 46 562 C 50 576 52 592 50 606 C 52 616 48 626 42 626 C 40 618 40 612 38 606 C 36 620 32 628 26 626 C 26 616 28 606 26 598 C 22 610 18 616 14 612 C 16 598 18 580 18 566 Z');
    fill(ctx, h, base);
    within(ctx, h, () => fill(ctx, 'M 0 560 C 14 580 22 600 26 640 L 0 640 Z', shade));
    for (const f of [[[38, 600], [40, 614]], [[28, 596], [28, 612]]] as Pt[][]) ink(ctx, f, 1.4, k.line, 0.3);
    ink(ctx, [[46, 566], [52, 580], [54, 592]], 2.2, base, 0.2);
    outline(ctx, h, 2, L);
    // 엄지
    const th = blob([[44, 566], [56, 576], [58, 590], [52, 592], [44, 582]]);
    fill(ctx, th, base); outline(ctx, th, 1.7, L);
    return;
  }
  if (pose === 'open') {
    // 펼친 손바닥(앞을 향해): 손목에서 위로 들린 팔 끝에 쓰임
    const h = path('M 24 556 C 36 552 50 556 54 566 L 74 562 C 80 562 80 570 74 572 L 58 578 L 82 584 C 88 586 86 594 80 594 L 58 592 L 78 604 C 84 608 80 614 74 612 L 54 604 L 68 618 C 72 624 66 628 62 624 L 46 612 C 36 616 26 608 22 596 C 18 584 18 566 24 556 Z');
    fill(ctx, h, base);
    within(ctx, h, () => { fill(ctx, 'M 0 580 C 20 600 40 610 60 640 L 0 640 Z', shade); fill(ctx, 'M 20 560 L 80 560 L 80 616 L 20 616 Z', rad(ctx, 46, 586, 18, [[0, 'rgba(210,110,90,0.35)'], [1, 'rgba(210,110,90,0)']])); });
    for (const f of [[[56, 572], [70, 568]], [[58, 586], [76, 588]], [[56, 598], [72, 606]]] as Pt[][]) ink(ctx, f, 1.2, k.line, 0.3);
    outline(ctx, h, 2, L);
    return;
  }
  // point: 검지를 뻗음
  const h = path('M 24 556 C 36 552 48 556 52 564 L 92 570 C 98 571 98 579 92 580 L 56 582 C 60 592 58 604 50 610 C 40 616 28 612 22 600 C 18 588 18 566 24 556 Z');
  fill(ctx, h, base);
  within(ctx, h, () => fill(ctx, 'M 0 586 C 20 600 40 606 70 620 L 0 640 Z', shade));
  for (let i = 0; i < 3; i++) ink(ctx, [[40 + i * 2, 584 + i * 8], [56, 586 + i * 8]], 1.3, k.line, 0.3);
  outline(ctx, h, 2, L);
  const th = blob([[40, 562], [56, 562], [62, 568], [50, 572]]);
  fill(ctx, th, k.light); outline(ctx, th, 1.5, L);
}

// ── 발(샌들) ─────────────────────────────
export function drawFoot(ctx: Ctx, o: DrawOpts, far: boolean) {
  const k = o.pal.skin, sd = o.pal.sandal;
  const base = far ? k.shade : k.base, shade = far ? k.deep : k.shade;
  const sole = path('M -30 990 C 10 988 60 986 100 986 C 108 988 108 998 100 1000 L -28 1002 C -38 1000 -38 992 -30 990 Z');
  const foot = path('M -26 991 C -30 976 -26 958 -16 948 C -6 940 10 940 16 948 C 28 962 50 970 72 976 C 88 980 98 984 100 988 L -26 992 Z');
  fill(ctx, foot, base);
  within(ctx, foot, () => { fill(ctx, 'M -40 960 C -10 975 30 980 110 985 L 110 1000 L -40 1000 Z', shade); ink(ctx, [[0, 948, 0.3], [26, 962, 1], [70, 974, 0.4]], 5, k.light, 0.4); });
  // 발가락
  for (let i = 0; i < 3; i++) ink(ctx, [[78 + i * 7, 978 + i], [82 + i * 7, 986]], 1.1, k.line, 0.3);
  outline(ctx, foot, 2, o.pal.ink);
  fill(ctx, sole, far ? sd.shade : sd.base);
  within(ctx, sole, () => fill(ctx, 'M -40 996 L 110 994 L 110 1004 L -40 1004 Z', sd.deep));
  outline(ctx, sole, 2, o.pal.ink);
  // 끈
  for (const d of ['M 30 962 C 34 972 40 982 44 988 L 52 988 C 46 980 40 970 38 964 Z', 'M 60 972 C 62 978 64 984 66 988 L 72 988 C 70 982 68 976 66 974 Z', 'M -14 950 C -2 960 10 962 20 956 L 22 962 C 10 970 -6 966 -18 956 Z']) {
    fill(ctx, d, far ? sd.deep : sd.base);
    outline(ctx, d, 1.2, o.pal.ink);
  }
}

// ── 지팡이 ─────────────────────────────
export function drawStaff(ctx: Ctx, o: DrawOpts) {
  const s = o.pal.staff;
  const p = path('M 124 -70 C 120 -60 120 -40 123 -20 C 125 200 125 600 126 999 L 135 999 C 135 600 136 200 138 -20 C 140 -42 142 -62 138 -72 C 134 -78 128 -78 124 -70 Z');
  fill(ctx, p, s.base);
  within(ctx, p, () => {
    fill(ctx, 'M 130 -80 L 150 -80 L 150 1010 L 131 1010 Z', s.shade);
    ink(ctx, [[127, -60, 0.3], [127, 300, 1], [128, 990, 0.4]], 3, s.light, 0.3);
    for (const y of [120, 310, 620, 720, 880]) { fill(ctx, blob([[122, y], [138, y - 3], [140, y + 6], [124, y + 8]]), s.deep, 0.8); }
    fill(ctx, 'M 110 -80 L 150 -80 L 150 -40 L 110 -40 Z', s.shade, 0.5);
  });
  outline(ctx, p, 2, o.pal.ink);
}

// ── 뼈와 가중치 ─────────────────────────────
const HP: V = [26, 168], HS = 1.2;
const hs = (p: V): V => [HP[0] + (p[0] - HP[0]) * HS, HP[1] + (p[1] - HP[1]) * HS];
const hu = (p: V): V => [HP[0] + (p[0] - HP[0]) / HS, HP[1] + (p[1] - HP[1]) / HS];
const hbox = (b: [number, number, number, number]): [number, number, number, number] => { const a = hs([b[0], b[1]]); return [a[0], a[1], b[2] * HS, b[3] * HS]; };
function scaled(c: Ctx, fn: () => void) { c.save(); c.translate(HP[0], HP[1]); c.scale(HS, HS); c.translate(-HP[0], -HP[1]); fn(); c.restore(); }
const bones0 = [
  { name: 'root', parent: null, head: [0, 520], tail: [0, 470] },
  { name: 'spine', parent: 'root', head: [0, 470], tail: [4, 370] },
  { name: 'chest', parent: 'spine', head: [4, 370], tail: [10, 240] },
  { name: 'neck', parent: 'chest', head: [16, 214], tail: [26, 168] },
  { name: 'head', parent: 'neck', head: [26, 168], tail: [30, 60] },
  { name: 'beard1', parent: 'head', head: [72, 168], tail: [82, 250] },
  { name: 'beard2', parent: 'beard1', head: [82, 250], tail: [70, 368] },
  { name: 'wrap1', parent: 'head', head: [-70, 110], tail: [-96, 196] },
  { name: 'wrap2', parent: 'wrap1', head: [-96, 196], tail: [-120, 280] },
  { name: 'upper_f', parent: 'chest', head: [10, 232], tail: [8, 398] },
  { name: 'fore_f', parent: 'upper_f', head: [8, 398], tail: [106, 462] },
  { name: 'hand_f', parent: 'fore_f', head: [106, 462], tail: [142, 474] },
  { name: 'drape_f', parent: 'fore_f', head: [40, 440], tail: [52, 566] },
  { name: 'upper_b', parent: 'chest', head: [2, 236], tail: [6, 404] },
  { name: 'fore_b', parent: 'upper_b', head: [6, 404], tail: [24, 552] },
  { name: 'hand_b', parent: 'fore_b', head: [24, 552], tail: [32, 624] },
  { name: 'drape_b', parent: 'fore_b', head: [0, 474], tail: [-14, 594] },
  { name: 'thigh_f', parent: 'root', head: [4, 525], tail: [12, 745] },
  { name: 'shin_f', parent: 'thigh_f', head: [12, 745], tail: [2, 955] },
  { name: 'foot_f', parent: 'shin_f', head: [2, 955], tail: [92, 994] },
  { name: 'thigh_b', parent: 'root', head: [-4, 525], tail: [4, 745] },
  { name: 'shin_b', parent: 'thigh_b', head: [4, 745], tail: [-6, 955] },
  { name: 'foot_b', parent: 'shin_b', head: [-6, 955], tail: [84, 994] },
  { name: 'skirt_f', parent: 'root', head: [0, 522], tail: [40, 960] },
  { name: 'skirt_b', parent: 'root', head: [0, 522], tail: [-40, 960] },
  { name: 'mantle1', parent: 'chest', head: [-66, 280], tail: [-84, 560] },
  { name: 'mantle2', parent: 'mantle1', head: [-84, 560], tail: [-94, 800] },
  { name: 'mantle3', parent: 'mantle2', head: [-94, 800], tail: [-100, 955] },
] as { name: string; parent: string | null; head: V; tail: V }[];
const HEADS = new Set(['head', 'beard1', 'beard2', 'wrap1', 'wrap2']);
const bones = bones0.map((b) => (HEADS.has(b.name) ? { ...b, head: b.name === 'head' ? b.head : hs(b.head), tail: hs(b.tail) } : b));

/** 몸통 세로 섞기: 가슴 → 허리 → 엉덩이 */
export function trunk(y: number): Record<string, number> {
  if (y <= 280) return { chest: 1 };
  if (y <= 400) { const t = ss((y - 280) / 120); return { chest: 1 - t, spine: t }; }
  if (y <= 500) { const t = ss((y - 400) / 100); return { spine: 1 - t, root: t }; }
  return { root: 1 };
}
export function robeW(p: V): Record<string, number> {
  const [x, y] = p;
  const base = trunk(y);
  if (y <= 490) return base;
  const t = ss((y - 490) / 420);
  const u = x / 100;
  const wf = t * ss((u + 0.15) / 0.9), wb = t * ss((-u + 0.15) / 0.9);
  const rest = Math.max(0, 1 - wf - wb);
  return { root: rest, skirt_f: wf, skirt_b: wb };
}
export function mantleW(p: V): Record<string, number> {
  const [x, y] = p;
  const out: Record<string, number> = {};
  const b = trunk(Math.min(y, 520));
  // 아래쪽 뒤 자락은 사슬, 아래쪽 전체는 뒷다리 치마를 조금
  const back = ss((-x - 50) / 40) * ss((y - 330) / 240);
  const low = ss((y - 600) / 300);
  let rest = 1 - back;
  const sk = low * 0.55 * rest;
  rest -= sk;
  for (const [k, v] of Object.entries(b)) out[k] = v * rest;
  out.skirt_b = sk;
  if (back > 0) {
    const t = clamp((y - 330) / 620, 0, 1);
    const m1 = 1 - ss(t * 2), m3 = ss(t * 2 - 1), m2 = 1 - m1 - m3;
    out.mantle1 = back * m1; out.mantle2 = back * m2; out.mantle3 = back * m3;
  }
  return out;
}
export function headW(y: number, x: number, tail: [string, string] | null, ylo = 110): Record<string, number> | null {
  if (!tail) return { head: 1 };
  if (y < ylo) return { head: 1 };
  const t = clamp((y - ylo) / 160, 0, 1);
  const a = 1 - ss(t * 1.6), c = ss(t * 1.6 - 0.6);
  void x;
  return { head: a, [tail[0]]: Math.max(0, 1 - a - c), [tail[1]]: c };
}
export function sleeveW(pre: 'f' | 'b') {
  return (p: V): Record<string, number> | null => {
    const top = pre === 'f' ? 250 : 254;
    if (p[1] < top) { const t = ss((top - p[1]) / 30); return { chest: t * 0.6, [`upper_${pre}`]: 1 - t * 0.6 }; }
    return null;
  };
}

export function sideArt(): ViewArt {
  const parts: PartArt[] = [
    { name: 'staff', bones: ['hand_f'], box: [110, -86, 40, 1096], step: 60, draw: (c, o) => drawStaff(c, o) },
    { name: 'arm_b', bones: ['chest', 'upper_b', 'fore_b', 'drape_b'], box: [-34, 204, 112, 400], step: 10, bias: { chest: 1e-6, drape_b: 0.7 }, weightFn: sleeveW('b'), draw: (c, o) => { c.save(); c.translate(-8, 4); drawSleeve(c, o, true); c.restore(); } },
    ...(['grip', 'relax', 'open', 'point'] as const).map((v) => ({ name: `hand_b:${v}`, slot: 'hand_b', variant: v, bones: ['hand_b'], box: [-2, 544, 110, 96] as [number, number, number, number], step: 40, draw: (c: Ctx, o: DrawOpts) => { c.save(); c.translate(-8, 4); drawHand(c, o, v, true); c.restore(); } })),
    { name: 'foot_b', bones: ['foot_b'], box: [-50, 930, 170, 80], step: 40, draw: (c, o) => { c.save(); c.translate(-8, 0); drawFoot(c, o, true); c.restore(); } },
    { name: 'robe', bones: ['chest', 'spine', 'root', 'skirt_f', 'skirt_b'], box: [-134, 190, 268, 806], step: 12, weightFn: robeW, draw: drawRobe },
    { name: 'foot_f', bones: ['foot_f'], box: [-44, 930, 160, 80], step: 40, draw: (c, o) => drawFoot(c, o, false) },
    { name: 'mantle', bones: ['chest', 'spine', 'root', 'skirt_b', 'mantle1', 'mantle2', 'mantle3'], box: [-166, 186, 210, 790], step: 12, weightFn: mantleW, draw: drawMantle },
    { name: 'head', bones: ['head'], box: hbox([-12, 24, 112, 196]), step: 30, byExpr: true, draw: (c, o) => scaled(c, () => drawHead(c, o)) },
    { name: 'beard', bones: ['head', 'beard1', 'beard2'], box: hbox([8, 96, 104, 284]), step: 9, byExpr: true, weightFn: (p) => { const q = hu(p); return headW(q[1], q[0], ['beard1', 'beard2'], 150); }, draw: (c, o) => scaled(c, () => drawBeard(c, o)) },
    { name: 'wrap', bones: ['head', 'wrap1', 'wrap2'], box: hbox([-136, 0, 192, 300]), step: 10, weightFn: (p) => { const q = hu(p); return headW(q[1], q[0], ['wrap1', 'wrap2'], 100); }, draw: (c, o) => scaled(c, () => drawWrap(c, o)) },
    { name: 'arm_f:rest', slot: 'arm_f', variant: 'rest', bones: ['chest', 'upper_f', 'fore_f', 'drape_f'], box: [-30, 204, 164, 380], step: 10, bias: { chest: 1e-6, drape_f: 0.5 }, weightFn: sleeveW('f'), draw: (c, o) => drawSleeveF(c, o) },
    { name: 'arm_f:raised', slot: 'arm_f', variant: 'raised', bones: ['chest', 'upper_f', 'fore_f'], box: [-34, 204, 156, 286], step: 10, bias: { chest: 1e-6 }, weightFn: sleeveW('f'), draw: (c, o) => drawSleeveUp(c, o) },
    { name: 'hand_f:grip', slot: 'hand_f', variant: 'grip', bones: ['hand_f'], box: [92, 436, 66, 72], step: 40, draw: (c: Ctx, o: DrawOpts) => drawGripH(c, o) },
    { name: 'hand_f:grip_up', slot: 'hand_f', variant: 'grip_up', bones: ['hand_f'], box: [90, 428, 66, 64], step: 40, draw: (c: Ctx, o: DrawOpts) => drawGripUpSide(c, o) },
    ...(['relax', 'open', 'point'] as const).map((v) => ({ name: `hand_f:${v}`, slot: 'hand_f', variant: v, bones: ['hand_f'], box: [80, 400, 150, 160] as [number, number, number, number], step: 40, draw: (c: Ctx, o: DrawOpts) => { c.save(); c.translate(106, 462); c.rotate(Math.atan2(12, 36) - Math.atan2(72, 8)); c.translate(-32, -548); drawHand(c, o, v, false); c.restore(); } })),
  ];
  return {
    view: 'side',
    bones,
    parts,
    order: ['arm_b', 'hand_b', 'foot_b', 'foot_f', 'robe', 'mantle', 'head', 'beard', 'wrap', 'staff', 'arm_f', 'hand_f'],
    chains: [
      { bones: ['beard1', 'beard2'], stiff: 0.16, damp: 0.82, gravity: 0.3, limit: 25, hang: 0.25 },
      { bones: ['wrap1', 'wrap2'], stiff: 0.12, damp: 0.84, gravity: 0.4, limit: 35, hang: 0.5 },
      { bones: ['drape_f'], stiff: 0.12, damp: 0.84, gravity: 0.8, limit: 75, hang: 0.85 },
      { bones: ['drape_b'], stiff: 0.12, damp: 0.84, gravity: 0.8, limit: 75, hang: 0.85 },
      { bones: ['mantle1', 'mantle2', 'mantle3'], stiff: 0.1, damp: 0.86, gravity: 0.5, limit: 30, hang: 0.7 },
    ],
    ground: 1000,
    grip: [130, 474],
    // 든 주먹 그림(drawGripUpSide)의 손목 이음 방향(그림에서 잰 값, 손목 → 끝 = (-2, 20))
    gripUpForearm: 96,
    staffTip: [130, 999],
    foot: { len: 98, ankle: 45 },
  };
}

export { lin };
