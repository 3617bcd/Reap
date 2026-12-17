/**
 * 정면 원화: 보는 사람을 마주 봄. 옆모습·3/4와 같은 사람·같은 뼈 이름·같은 부위 이름.
 * 그림 좌표 = 키 1000(땅 y 1000, 엉덩이 y 520, 몸 가운데 x 0). 빛은 앞 위 오른쪽(화면): 화면 왼쪽 옆면이 그림자.
 * 지팡이 = 오른손(화면 왼쪽), 먼 팔(b) = 왼팔(화면 오른쪽). 걷기는 제자리 걸음(다리 들기 + 몸 흔들림).
 * 품질 기준: 캡슐 rea-premiere §7-Q(소매는 어깨선에, 두건이 어깨를 덮음, 손은 소매 입구, 오른손 방향, 들기 팔꿈치 바깥).
 */
import { blob, fill, ink, outline, path, rad, strands, within, type Pt } from './ink';
import { EXPR, drawHand, drawStaff, headW, robeW, sleeveW } from './art-side';
import { drawGrip3, drawSleeveF, drawSleeveUp } from './art-three-quarter';
import type { DrawOpts, PartArt, ViewArt } from './types';
import type { V } from './skeleton';

type Ctx = CanvasRenderingContext2D;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const ss = (t: number) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

/** 오른팔 그림은 3/4 가까운 팔을 이만큼 옮겨 씀(어깨가 몸 가장자리로) */
const ARM_DX = -16;
const STAFF_X = -150;
const WRIST_F: V = [-138, 472];
/** 왼팔(화면 오른쪽) = 오른팔 그림을 좌우로 뒤집음 */
const mir = (p: V): V => [-p[0], p[1]];

// ── 얼굴 ─────────────────────────────
const FACE = 'M -40 40 C -46 70 -48 100 -44 124 C -40 150 -26 166 0 170 C 26 166 40 150 44 124 C 48 100 46 70 40 40 Z M -22 160 L 22 160 L 22 214 L -22 214 Z';

function eye(ctx: Ctx, o: DrawOpts, cx: number, cy: number, w: number, open: number, mirror: boolean) {
  const L = o.pal.skin.line;
  const x0 = cx - w / 2, x1 = cx + w / 2;
  const shape = path(`M ${x0} ${cy} C ${x0 + w * 0.28} ${cy - 5 * open} ${x1 - w * 0.28} ${cy - 5 * open} ${x1} ${cy} C ${x1 - w * 0.28} ${cy + 3.8 * open} ${x0 + w * 0.28} ${cy + 3.8 * open} ${x0} ${cy} Z`);
  fill(ctx, shape, '#efe7da');
  within(ctx, shape, () => {
    const ix = cx + (mirror ? -1 : 1) * w * 0.04;
    ctx.beginPath(); ctx.ellipse(ix, cy - 0.5, w * 0.24, 4.4, 0, 0, Math.PI * 2); ctx.fillStyle = o.pal.eye; ctx.fill();
    ctx.beginPath(); ctx.arc(ix, cy - 0.5, 1.4, 0, Math.PI * 2); ctx.fillStyle = '#100a06'; ctx.fill();
    ctx.beginPath(); ctx.arc(ix + 1.2, cy - 2, 0.9, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
    fill(ctx, `M ${x0 - 2} ${cy - 8} L ${x1 + 2} ${cy - 8} L ${x1 + 2} ${cy - 2.5 * open} C ${cx} ${cy - 4 * open} ${cx} ${cy - 4 * open} ${x0 - 2} ${cy - 2.5 * open} Z`, 'rgba(60,30,20,0.25)');
  });
  ink(ctx, [[x0 - 1, cy + 0.5, 0.6], [x0 + w * 0.28, cy - 5 * open, 1.2], [x1 - w * 0.28, cy - 5 * open, 1.2], [x1 + 1, cy + 0.5, 0.6]], 2.4, o.pal.ink, 0.2);
  ink(ctx, [[x0 + 1, cy + 2, 0.3], [cx, cy + 4 * open, 0.8], [x1 - 1, cy + 2, 0.3]], 1.2, L, 0.3);
  ink(ctx, [[x0, cy - 7 * open - 1, 0.4], [cx, cy - 8 * open - 1, 0.8], [x1, cy - 7 * open - 1, 0.4]], 1.1, L, 0.3);
}

/** 눈썹: side = -1 화면 왼쪽(인물 오른쪽), 1 화면 오른쪽. tilt > 0 = 안쪽 끝이 내려감 */
function brow(ctx: Ctx, o: DrawOpts, cx: number, by: number, w: number, tilt: number, side: -1 | 1) {
  const h = o.pal.hair;
  const inX = cx - side * w / 2, outX = cx + side * w / 2;
  const b = blob([[inX, by + 3 + tilt * 0.5], [cx - side * w * 0.2, by - 3], [cx + side * w * 0.25, by - 4 - tilt * 0.3], [outX, by + 2 - tilt * 0.4], [cx + side * w * 0.2, by + 4], [inX, by + 5 + tilt * 0.4]]);
  fill(ctx, b, h.base);
  within(ctx, b, () => fill(ctx, `M ${cx - w} ${by + 2} L ${cx + w} ${by + 2} L ${cx + w} ${by + 12} L ${cx - w} ${by + 12} Z`, h.shade));
  strands(ctx, [[[inX, by + 2 + tilt * 0.4], [cx, by - 2], [outX, by + 1 - tilt * 0.3]]], 0.9, h.line, 0.7);
  outline(ctx, b, 0.9, h.line);
}

function drawHead(ctx: Ctx, o: DrawOpts) {
  const { skin } = o.pal;
  const e = EXPR[o.expr];
  const face = path(FACE);
  fill(ctx, face, skin.base);
  within(ctx, face, () => {
    fill(ctx, 'M -10 30 L 50 30 L 50 120 L -10 120 Z', rad(ctx, 14, 64, 46, [[0, 'rgba(255,214,170,0.35)'], [1, 'rgba(255,214,170,0)']]));
    fill(ctx, blob([[-36, 106], [-20, 104], [-16, 116], [-28, 124], [-38, 118]]), 'rgba(196,92,70,0.2)');
    fill(ctx, blob([[20, 104], [36, 106], [38, 118], [28, 124], [16, 116]]), 'rgba(196,92,70,0.22)');
    // 그림자: 화면 왼쪽 옆면(빛 반대)·두건 그늘·눈두덩·코 왼쪽 면·코 밑·목
    fill(ctx, 'M -60 30 L -30 30 C -36 70 -38 110 -32 150 L -10 220 L -60 220 Z', skin.shade);
    fill(ctx, 'M -50 40 L 50 40 L 50 58 C 20 52 -20 52 -50 58 Z', skin.shade, 0.6);
    fill(ctx, blob([[-28, 86], [-10, 86], [-8, 96], [-20, 100], [-30, 96]]), skin.shade, 0.75);
    fill(ctx, blob([[10, 86], [28, 86], [30, 96], [20, 100], [8, 96]]), skin.shade, 0.6);
    fill(ctx, 'M -4 92 C -8 102 -10 112 -12 118 C -8 122 -2 123 2 122 L 0 92 Z', skin.shade);
    fill(ctx, 'M -10 122 C -4 126 4 126 10 122 L 8 128 L -8 128 Z', skin.shade);
    fill(ctx, 'M -26 150 C -10 168 10 168 26 150 L 24 214 L -24 214 Z', skin.shade);
    fill(ctx, 'M -22 172 L 22 170 L 22 214 L -22 214 Z', skin.deep, 0.5);
    // 빛: 이마 오른쪽·콧등·오른 광대
    ink(ctx, [[6, 50, 0.4], [18, 58, 1], [26, 70, 0.4]], 5, skin.light, 0.5);
    ink(ctx, [[2, 96, 0.4], [4, 106, 1], [6, 116, 0.4]], 3.5, skin.light, 0.5);
    ink(ctx, [[22, 106, 0.4], [32, 110, 1], [36, 116, 0.3]], 4, skin.light, 0.45);
  });
  const L = skin.line;
  // 주름: 이마·눈가·콧방울·미간
  ink(ctx, [[-24, 58], [0, 55], [24, 58]], 1.4, L);
  ink(ctx, [[-20, 66], [0, 64], [20, 66]], 1.3, L);
  ink(ctx, [[-4, 76], [-3, 84]], 1.1, L);
  ink(ctx, [[-32, 100], [-36, 96], [-38, 90]], 1.2, L);
  ink(ctx, [[32, 100], [36, 96], [38, 90]], 1.2, L);
  ink(ctx, [[-12, 114], [-14, 119], [-10, 123]], 1.6, L);
  ink(ctx, [[12, 114], [14, 119], [10, 123]], 1.6, L);
  ink(ctx, [[-4, 92, 0.2], [-8, 106, 0.8], [-10, 116, 0.5]], 1.3, L, 0.3);
  // 눈·눈썹
  const open = clamp(e.eye, 0.25, 1.4);
  const ey = 95 - e.lift * 0.3;
  eye(ctx, o, -18, ey, 15, open, false);
  eye(ctx, o, 18, ey, 15, open, true);
  const by = 84 - e.lift, tilt = e.brow * 0.35;
  brow(ctx, o, -19, by, 20, tilt, -1);
  brow(ctx, o, 19, by, 20, tilt, 1);
  // 바깥선(빛 쪽 가늘게, 그림자 쪽·턱 밑 굵게)
  ink(ctx, [[40, 40, 0.5], [46, 70, 0.7], [47, 100, 0.8], [44, 124, 0.9]], 2.2, o.pal.ink, 0.1);
  ink(ctx, [[-40, 40, 0.8], [-46, 70, 1.1], [-47, 100, 1.2], [-44, 124, 1.2]], 2.6, o.pal.ink, 0.1);
  ink(ctx, [[-22, 170, 0.8], [-22, 190, 1.2], [-22, 214, 1.4]], 2.6, o.pal.ink, 0.15);
  ink(ctx, [[22, 170, 0.6], [22, 190, 1], [22, 214, 1.2]], 2.2, o.pal.ink, 0.15);
}

// ── 수염(콧수염 두 갈래 + 넓은 턱수염) ─────────────────────────────
const BEARD = 'M -44 106 C -34 124 -18 134 -4 130 C -1 126 1 126 4 130 C 18 134 34 124 44 106 C 52 146 54 196 48 248 C 42 300 22 342 0 374 C -22 342 -42 300 -48 248 C -54 196 -52 146 -44 106 Z';
function drawBeard(ctx: Ctx, o: DrawOpts) {
  const h = o.pal.hair;
  const e = EXPR[o.expr];
  const b = path(BEARD);
  fill(ctx, b, h.base);
  within(ctx, b, () => {
    fill(ctx, 'M -60 100 C -40 170 -30 250 -10 380 L -60 380 Z', h.shade);
    fill(ctx, 'M -50 250 C -20 300 20 320 60 290 L 60 380 L -50 380 Z', h.shade, 0.55);
    fill(ctx, 'M -46 136 C -20 146 20 146 46 136 L 46 152 C 20 160 -20 160 -46 152 Z', h.shade, 0.5);
    ink(ctx, [[26, 150, 0.4], [36, 196, 1], [30, 250, 0.8], [20, 300, 0.3]], 8, h.light, 0.4);
    ink(ctx, [[8, 128, 0.4], [24, 126, 1], [38, 118, 0.4]], 4, h.light, 0.4);
    const locks: Pt[][] = [
      [[-34, 150], [-36, 210], [-30, 262], [-20, 316], [-8, 356]],
      [[-14, 152], [-12, 212], [-14, 270], [-6, 326], [0, 362]],
      [[8, 152], [12, 212], [8, 268], [10, 320]],
      [[28, 150], [34, 208], [30, 258], [22, 306]],
    ];
    for (const l of locks) {
      const sh: [number, number][] = [...l.map((p) => [p[0] - 2, p[1]] as [number, number]), ...l.slice().reverse().map((p) => [p[0] - 9, p[1] + 4] as [number, number])];
      fill(ctx, blob(sh), h.shade, 0.75);
      ink(ctx, l.map((p, i) => [p[0], p[1], i === 0 || i === l.length - 1 ? 0.3 : 1] as Pt), 1.6, h.line, 0.3);
    }
    const fine: Pt[][] = [];
    for (let i = 0; i < 16; i++) { const x = -42 + i * 5.6; fine.push([[x, 158], [x + (x < 0 ? -2 : 2), 214], [x * 0.8, 266], [x * 0.5, 320 - Math.abs(i - 8) * 6]]); }
    strands(ctx, fine, 0.8, h.line, 0.35);
    // 콧수염 두 갈래(코 밑에서 양쪽으로 늘어짐)
    strands(ctx, [[[-2, 128], [-16, 134], [-32, 142], [-42, 152]], [[2, 128], [16, 134], [32, 142], [42, 152]], [[-4, 132], [-18, 140], [-30, 150]], [[4, 132], [18, 140], [30, 150]]], 1, h.line, 0.6);
  });
  if (e.mouth > 0.05) {
    const m = blob([[-9, 140], [9, 140], [10, 140 + 10 * e.mouth], [0, 143 + 13 * e.mouth], [-10, 140 + 10 * e.mouth]]);
    fill(ctx, m, '#3a1712');
    within(ctx, m, () => fill(ctx, `M -12 ${144 + 9 * e.mouth} L 12 ${144 + 9 * e.mouth} L 12 168 L -12 168 Z`, '#8a3b33'));
  } else if (e.smile !== 0) {
    ink(ctx, [[-9, 141 + e.smile * 2], [0, 142 - e.smile], [9, 141 + e.smile * 2]], 1.4, h.line, 0.3);
  }
  ink(ctx, [[4, 130, 0.5], [44, 106, 0.6], [52, 150, 0.9], [50, 200, 0.8], [46, 250, 0.9], [30, 310, 1], [0, 374, 0.5]], 2.2, h.line, 0.06);
  ink(ctx, [[-4, 130, 0.5], [-44, 106, 0.8], [-52, 150, 1.2], [-52, 200, 1.4], [-48, 250, 1.4], [-30, 310, 1.2], [0, 374, 0.5]], 2.4, h.line, 0.06);
}

// ── 두건: 머리를 덮고 양쪽으로 어깨까지 늘어짐(얼굴 둘레는 비움) ─────────────
const WRAP = 'M -44 58 C -46 160 -48 240 -54 290 C -70 300 -94 302 -114 292 C -114 280 -110 258 -102 230 C -86 170 -74 110 -68 60 C -62 26 -40 2 0 2 C 40 2 62 26 68 60 C 74 110 86 170 102 230 C 110 258 114 280 114 292 C 94 302 70 300 54 290 C 48 240 46 160 44 58 C 28 48 -28 48 -44 58 Z';
function drawWrap(ctx: Ctx, o: DrawOpts) {
  const w = o.pal.wrap, bd = o.pal.band;
  const p = path(WRAP);
  fill(ctx, p, w.base);
  within(ctx, p, () => {
    fill(ctx, 'M -140 40 C -90 90 -80 180 -74 310 L -140 310 Z', w.shade);
    fill(ctx, 'M -58 60 C -56 140 -54 220 -48 300 L -40 300 L -40 60 Z', w.deep, 0.5);
    fill(ctx, 'M 58 60 C 56 140 54 220 50 300 L 44 300 L 44 60 Z', w.shade, 0.7);
    fill(ctx, 'M -30 8 C 0 2 40 12 62 44 L 50 46 C 30 26 0 16 -30 20 Z', w.light, 0.7);
    fill(ctx, 'M 70 100 C 80 160 90 220 104 290 L 114 290 L 114 100 Z', w.shade, 0.55);
    for (const f of [[[-60, 80, 0.3], [-74, 160, 1], [-90, 240, 0.8], [-100, 290, 0.3]], [[-80, 120, 0.2], [-96, 220, 1], [-108, 286, 0.3]], [[64, 90, 0.3], [74, 170, 1], [88, 250, 0.7], [96, 292, 0.2]], [[80, 140, 0.2], [94, 230, 0.9], [104, 288, 0.3]]] as Pt[][]) ink(ctx, f, 2.2, w.line, 0.4);
  });
  // 끈: 이마를 가로지름(가운데가 조금 아래로)
  const band = path('M -68 62 C -30 46 30 46 68 62 L 66 76 C 30 60 -30 60 -66 76 Z');
  fill(ctx, band, bd.base);
  within(ctx, band, () => {
    fill(ctx, 'M -70 68 C -30 56 30 56 70 68 L 70 80 L -70 80 Z', bd.shade);
    for (let i = 0; i < 11; i++) { const x = -60 + i * 12, y = 54 + Math.abs(x) * 0.12; ink(ctx, [[x + 2, y - 4], [x - 2, y + 4]], 1.4, bd.line, 0.2); }
    ink(ctx, [[-50, 52], [0, 46], [50, 52]], 1.6, bd.light, 0.3);
  });
  outline(ctx, band, 1.6, o.pal.ink);
  // 얼굴 둘레 두건 두께(안쪽 그늘), 바깥선
  ink(ctx, [[-44, 62, 0.6], [-46, 120, 1.6], [-48, 200, 1.6], [-54, 290, 1.2]], 2.8, w.line, 0.15);
  ink(ctx, [[44, 62, 0.6], [46, 120, 1.4], [48, 200, 1.4], [54, 290, 1]], 2.6, w.line, 0.15);
  ink(ctx, [[-114, 292, 1.2], [-104, 230, 1.6], [-80, 140, 1.5], [-68, 60, 1.2], [-40, 4, 0.8], [0, 2, 0.7], [40, 4, 0.7], [68, 60, 0.9], [84, 140, 1], [104, 230, 1.1], [114, 292, 0.9]], 2.4, o.pal.ink, 0.06);
  ink(ctx, [[-114, 292, 0.8], [-84, 302, 1.2], [-54, 290, 1]], 2.4, o.pal.ink, 0.1);
  ink(ctx, [[114, 292, 0.8], [84, 302, 1.1], [54, 290, 0.9]], 2.2, o.pal.ink, 0.1);
}

// ── 겉옷 + 띠 ─────────────────────────────
const ROBE = 'M -36 198 L 36 198 C 60 206 76 216 84 236 C 90 290 86 350 80 410 C 76 440 72 460 70 478 C 84 600 104 760 120 932 C 80 954 40 960 0 960 C -40 960 -80 954 -120 932 C -104 760 -84 600 -70 478 C -72 460 -76 440 -80 410 C -86 350 -90 290 -84 236 C -76 216 -60 206 -36 198 Z';
function drawRobe(ctx: Ctx, o: DrawOpts) {
  const r = o.pal.robe, s = o.pal.sash, t = o.pal.trim;
  const p = path(ROBE);
  fill(ctx, p, r.base);
  within(ctx, p, () => {
    // 화면 왼쪽 옆면 그림자, 수염 아래 가슴 그림자, 띠 아래
    fill(ctx, 'M -130 180 C -70 220 -62 320 -60 420 C -60 500 -70 600 -84 990 L -140 990 Z', r.shade);
    fill(ctx, 'M -40 200 C -30 280 30 280 40 200 L 50 380 C 20 400 -20 400 -50 380 Z', r.shade, 0.5);
    fill(ctx, 'M -70 500 C -30 516 30 516 70 500 L 70 536 C 30 546 -30 546 -70 536 Z', r.deep, 0.6);
    // 앞 가운데 솔기
    ink(ctx, [[0, 230, 0.2], [0, 330, 0.8], [0, 460, 0.6]], 2, r.line, 0.35);
    // 치마 주름(양쪽으로 벌어짐)
    const folds = [{ x: 64, w: 14, dir: 1.6 }, { x: 30, w: 18, dir: 0.6 }, { x: -2, w: 20, dir: -0.2 }, { x: -34, w: 20, dir: -0.9 }, { x: -62, w: 16, dir: -1.6 }];
    for (const f of folds) {
      const d = `M ${f.x} 505 C ${f.x + f.dir * 3} 640 ${f.x + f.dir * 6} 800 ${f.x + f.dir * 10} 975 L ${f.x + f.dir * 10 - f.w} 975 C ${f.x - f.w * 0.4} 800 ${f.x - f.w * 0.15} 640 ${f.x - 2} 505 Z`;
      fill(ctx, d, r.shade, 0.85);
      ink(ctx, [[f.x, 515, 0.2], [f.x + f.dir * 3, 640, 0.8], [f.x + f.dir * 6, 800, 1.1], [f.x + f.dir * 9, 940, 0.5]], 2.2, r.line, 0.3);
    }
    // 빛: 가슴 오른쪽·치마 오른쪽 능선
    ink(ctx, [[54, 236, 0.3], [66, 290, 1], [66, 360, 0.8], [60, 430, 0.3]], 8, r.light, 0.4);
    ink(ctx, [[80, 570, 0.2], [92, 700, 1], [104, 860, 0.8], [112, 920, 0.2]], 8, r.light, 0.4);
    ink(ctx, [[44, 560, 0.2], [52, 720, 0.8], [58, 900, 0.3]], 6, r.light, 0.35);
    // 옷단 금단(가운데가 아래로 둥근 호)
    ctx.save();
    ctx.lineWidth = 26; ctx.strokeStyle = t.base; ctx.lineJoin = 'round';
    ctx.stroke(path('M 130 938 C 86 962 40 968 0 968 C -40 968 -86 962 -130 938'));
    ctx.lineWidth = 3; ctx.strokeStyle = t.shade;
    ctx.stroke(path('M 130 927 C 86 951 40 957 0 957 C -40 957 -86 951 -130 927'));
    ctx.restore();
    for (let i = 0; i < 21; i++) { const u = i / 20, x = 114 - u * 228; const y = 952 + Math.sin(Math.PI * u) * 12 + Math.sin(i * 1.7) * 1.5; ctx.beginPath(); ctx.arc(x, y, 2.2, 0, Math.PI * 2); ctx.fillStyle = t.deep; ctx.fill(); }
    // 목둘레(V)
    fill(ctx, 'M -26 198 L 26 198 C 20 216 10 232 0 242 C -10 232 -20 216 -26 198 Z', r.deep);
  });
  ink(ctx, [[36, 198, 0.6], [70, 214, 0.8], [86, 260, 0.9], [84, 340, 0.9], [76, 430, 0.8], [70, 478, 0.9], [84, 600, 0.8], [104, 780, 0.9], [120, 932, 0.8]], 2.4, o.pal.ink, 0.06);
  ink(ctx, [[-36, 198, 0.6], [-70, 214, 1.1], [-86, 260, 1.4], [-84, 340, 1.5], [-76, 430, 1.4], [-70, 478, 1.3], [-84, 600, 1.5], [-104, 780, 1.6], [-120, 932, 1.2]], 2.6, o.pal.ink, 0.06);
  ink(ctx, [[120, 932, 1], [80, 954, 1.4], [0, 960, 1.4], [-80, 954, 1.5], [-120, 932, 1.1]], 2.4, o.pal.ink, 0.08);
  // 띠(가운데가 아래로 둥근 호) + 매듭(앞 오른쪽)
  const sash = path('M -72 468 C -30 482 30 482 72 468 L 72 504 C 30 518 -30 518 -72 504 Z');
  fill(ctx, sash, s.base);
  within(ctx, sash, () => {
    fill(ctx, 'M -76 490 C -30 504 30 504 76 490 L 76 530 L -76 530 Z', s.shade);
    fill(ctx, 'M -76 460 L -48 460 L -48 530 L -76 530 Z', s.deep, 0.6);
    ink(ctx, [[-60, 484], [0, 494], [60, 484]], 1.6, s.line, 0.3);
    ink(ctx, [[-56, 476], [0, 484], [60, 474]], 3, s.light, 0.4);
  });
  outline(ctx, sash, 1.8, o.pal.ink);
  const end1 = path('M 16 500 C 20 542 18 592 14 642 L 28 646 C 32 594 34 542 30 498 Z');
  const end2 = path('M 28 500 C 38 532 44 578 46 624 L 58 620 C 56 574 50 530 40 496 Z');
  for (const [e, dark] of [[end2, true], [end1, false]] as const) {
    fill(ctx, e, dark ? s.shade : s.base);
    within(ctx, e, () => { fill(ctx, 'M 6 490 L 20 490 L 18 660 L 6 660 Z', s.shade); fill(ctx, 'M -4 618 L 66 606 L 66 662 L -4 666 Z', t.base); });
    outline(ctx, e, 1.6, o.pal.ink);
  }
  const knot = blob([[14, 486], [32, 482], [38, 498], [30, 512], [14, 510]]);
  fill(ctx, knot, s.base);
  within(ctx, knot, () => fill(ctx, 'M -4 498 L 46 496 L 46 522 L -4 522 Z', s.shade));
  outline(ctx, knot, 1.8, o.pal.ink);
}

// ── 망토: 등 뒤에 걸려 몸 양옆·옷단 밖으로 보임 ─────────────
const MANTLE = 'M -72 208 C -102 228 -110 280 -114 340 C -126 500 -140 760 -150 950 C -100 966 100 966 150 950 C 140 760 126 500 114 340 C 110 280 102 228 72 208 C 40 198 -40 198 -72 208 Z';
function drawMantle(ctx: Ctx, o: DrawOpts) {
  const m = o.pal.mantle, t = o.pal.trim;
  const p = path(MANTLE);
  fill(ctx, p, m.shade);
  within(ctx, p, () => {
    // 몸 뒤라 그늘 색, 양옆 바깥 자락이 빛을 받고 화면 왼쪽 안쪽이 더 어두움
    fill(ctx, 'M -100 300 C -96 500 -100 760 -104 960 L -84 960 C -80 760 -78 500 -80 300 Z', m.deep, 0.7);
    fill(ctx, 'M 96 300 C 112 500 126 760 136 960 L 160 960 L 160 300 Z', m.shade);
    fill(ctx, 'M 112 360 C 122 560 132 780 142 950 L 150 950 C 140 760 128 520 118 340 Z', m.base, 0.8);
    fill(ctx, 'M -112 360 C -122 560 -132 780 -142 950 L -150 950 C -140 760 -128 520 -118 340 Z', m.shade, 0.8);
    ctx.save(); ctx.lineWidth = 10; ctx.strokeStyle = t.shade; ctx.stroke(path('M -152 946 C -100 962 100 962 152 946')); ctx.restore();
  });
  outline(ctx, p, 2.4, o.pal.ink);
}

// ── 발(정면 샌들): 발등이 보이고 발가락이 앞으로 ─────────────
function drawFootFront(ctx: Ctx, o: DrawOpts, ax: number, far: boolean) {
  const k = o.pal.skin, sd = o.pal.sandal;
  const base = far ? k.shade : k.base, shade = far ? k.deep : k.shade;
  const sole = blob([[ax - 26, 994], [ax, 990], [ax + 26, 994], [ax + 28, 1002], [ax, 1006], [ax - 28, 1002]]);
  const foot = path(`M ${ax - 14} 944 C ${ax - 4} 940 ${ax + 6} 940 ${ax + 14} 944 C ${ax + 18} 960 ${ax + 24} 978 ${ax + 24} 992 C ${ax + 10} 998 ${ax - 10} 998 ${ax - 24} 992 C ${ax - 24} 978 ${ax - 18} 960 ${ax - 14} 944 Z`);
  fill(ctx, sole, far ? sd.shade : sd.base);
  within(ctx, sole, () => fill(ctx, `M ${ax - 30} 1000 L ${ax + 30} 1000 L ${ax + 30} 1008 L ${ax - 30} 1008 Z`, sd.deep));
  outline(ctx, sole, 2, o.pal.ink);
  fill(ctx, foot, base);
  within(ctx, foot, () => { fill(ctx, `M ${ax - 30} 940 C ${ax - 16} 960 ${ax - 10} 980 ${ax - 6} 1000 L ${ax - 30} 1000 Z`, shade); ink(ctx, [[ax + 4, 948, 0.3], [ax + 10, 966, 1], [ax + 14, 984, 0.3]], 4, k.light, 0.4); });
  // 발가락(아래 끝 둥근 다섯)
  for (let i = 0; i < 5; i++) { const x = ax - 18 + i * 9; ink(ctx, [[x, 986], [x + 1, 993]], 1.1, k.line, 0.3); }
  outline(ctx, foot, 2, o.pal.ink);
  // 끈: 발등을 가로지르는 두 줄
  for (const y of [958, 976]) {
    const d = `M ${ax - 18} ${y + 4} C ${ax - 6} ${y - 2} ${ax + 6} ${y - 2} ${ax + 18} ${y + 4} L ${ax + 20} ${y + 10} C ${ax + 6} ${y + 4} ${ax - 6} ${y + 4} ${ax - 20} ${y + 10} Z`;
    fill(ctx, d, far ? sd.deep : sd.base); outline(ctx, d, 1.2, o.pal.ink);
  }
}

// ── 뼈 ─────────────────────────────
const HP: V = [0, 168], HS = 1.2;
const hs = (p: V): V => [HP[0] + (p[0] - HP[0]) * HS, HP[1] + (p[1] - HP[1]) * HS];
const hu = (p: V): V => [HP[0] + (p[0] - HP[0]) / HS, HP[1] + (p[1] - HP[1]) / HS];
const hbox = (b: [number, number, number, number]): [number, number, number, number] => { const a = hs([b[0], b[1]]); return [a[0], a[1], b[2] * HS, b[3] * HS]; };
function scaled(c: Ctx, fn: () => void) { c.save(); c.translate(HP[0], HP[1]); c.scale(HS, HS); c.translate(-HP[0], -HP[1]); fn(); c.restore(); }
/** 오른팔(3/4 가까운 팔 그림을 옮김), 왼팔(그것을 좌우로 뒤집음) */
function armR(c: Ctx, fn: () => void) { c.save(); c.translate(ARM_DX, 0); fn(); c.restore(); }
function armL(c: Ctx, fn: () => void) { c.save(); c.scale(-1, 1); c.translate(ARM_DX, 0); fn(); c.restore(); }

const SH_F: V = [-58 + ARM_DX, 232], EL_F: V = [-72 + ARM_DX, 398];
const bones0 = [
  { name: 'root', parent: null, head: [0, 520], tail: [0, 470] },
  { name: 'spine', parent: 'root', head: [0, 470], tail: [0, 370] },
  { name: 'chest', parent: 'spine', head: [0, 370], tail: [0, 240] },
  { name: 'neck', parent: 'chest', head: [0, 214], tail: [0, 168] },
  { name: 'head', parent: 'neck', head: [0, 168], tail: [0, 60] },
  { name: 'beard1', parent: 'head', head: [0, 168], tail: [0, 250] },
  { name: 'beard2', parent: 'beard1', head: [0, 250], tail: [0, 370] },
  { name: 'wrap1', parent: 'head', head: [-80, 120], tail: [-96, 206] },
  { name: 'wrap2', parent: 'wrap1', head: [-96, 206], tail: [-108, 292] },
  { name: 'upper_f', parent: 'chest', head: SH_F, tail: EL_F },
  { name: 'fore_f', parent: 'upper_f', head: EL_F, tail: WRIST_F },
  { name: 'hand_f', parent: 'fore_f', head: WRIST_F, tail: [WRIST_F[0] - 19, WRIST_F[1] + 28] },
  { name: 'drape_f', parent: 'fore_f', head: [-76 + ARM_DX, 440], tail: [-86 + ARM_DX, 504] },
  { name: 'upper_b', parent: 'chest', head: mir(SH_F), tail: mir(EL_F) },
  { name: 'fore_b', parent: 'upper_b', head: mir(EL_F), tail: mir(WRIST_F) },
  { name: 'hand_b', parent: 'fore_b', head: mir(WRIST_F), tail: [-WRIST_F[0] + 19, WRIST_F[1] + 28] },
  { name: 'drape_b', parent: 'fore_b', head: [76 - ARM_DX, 440], tail: [86 - ARM_DX, 504] },
  { name: 'thigh_f', parent: 'root', head: [-26, 525], tail: [-28, 745] },
  { name: 'shin_f', parent: 'thigh_f', head: [-28, 745], tail: [-30, 952] },
  { name: 'foot_f', parent: 'shin_f', head: [-30, 952], tail: [-30, 994] },
  { name: 'thigh_b', parent: 'root', head: [26, 525], tail: [28, 745] },
  { name: 'shin_b', parent: 'thigh_b', head: [28, 745], tail: [30, 952] },
  { name: 'foot_b', parent: 'shin_b', head: [30, 952], tail: [30, 994] },
  { name: 'skirt_f', parent: 'root', head: [0, 522], tail: [-40, 960] },
  { name: 'skirt_b', parent: 'root', head: [0, 522], tail: [40, 960] },
  { name: 'mantle1', parent: 'chest', head: [-100, 300], tail: [-118, 560] },
  { name: 'mantle2', parent: 'mantle1', head: [-118, 560], tail: [-132, 800] },
  { name: 'mantle3', parent: 'mantle2', head: [-132, 800], tail: [-144, 955] },
] as { name: string; parent: string | null; head: V; tail: V }[];
const HEADS = new Set(['head', 'beard1', 'beard2', 'wrap1', 'wrap2']);
const bones = bones0.map((b) => (HEADS.has(b.name) ? { ...b, head: b.name === 'head' ? b.head : hs(b.head), tail: hs(b.tail) } : b));

/** 망토: 몸통을 따르고 화면 왼쪽 바깥 자락만 사슬 */
function mantleWF(p: V): Record<string, number> {
  const [x, y] = p;
  const tr = y <= 280 ? { chest: 1 } : y <= 400 ? { chest: 1 - ss((y - 280) / 120), spine: ss((y - 280) / 120) } : y <= 520 ? { spine: 1 - ss((y - 400) / 120), root: ss((y - 400) / 120) } : { root: 1 };
  const side = ss((-x - 96) / 30) * ss((y - 340) / 240);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(tr)) out[k] = v * (1 - side);
  if (side > 0) { const t = clamp((y - 340) / 610, 0, 1); const m1 = 1 - ss(t * 2), m3 = ss(t * 2 - 1); out.mantle1 = side * m1; out.mantle2 = side * (1 - m1 - m3); out.mantle3 = side * m3; }
  return out;
}

export function frontArt(): ViewArt {
  const handDir = Math.atan2(28, -19);
  // 늘어뜨린 손: 소매 입구에서 거의 곧게 아래로(살짝 바깥), 엄지는 앞
  const hangDir = Math.atan2(80, -6);
  const parts: PartArt[] = [
    { name: 'staff', bones: ['hand_f'], box: [STAFF_X - 20, -86, 40, 1096], step: 60, draw: (c, o) => { c.save(); c.translate(STAFF_X - 130, 0); drawStaff(c, o); c.restore(); } },
    { name: 'arm_b', bones: ['chest', 'upper_b', 'fore_b', 'drape_b'], box: [4 - ARM_DX, 204, 160, 316], step: 10, bias: { chest: 1e-6, drape_b: 0.5 }, weightFn: sleeveW('b'), draw: (c, o) => armL(c, () => drawSleeveF(c, o)) },
    // 왼손(화면 오른쪽): 오른손 그림을 좌우로 뒤집어 왼손이 됨
    ...(['grip', 'relax', 'open', 'point'] as const).map((v) => ({ name: `hand_b:${v}`, slot: 'hand_b', variant: v, bones: ['hand_b'], box: [-WRIST_F[0] - 60, 400, 160, 170] as [number, number, number, number], step: 40, draw: (c: Ctx, o: DrawOpts) => { c.save(); c.scale(-1, 1); c.translate(WRIST_F[0], WRIST_F[1]); c.rotate(v === 'open' || v === 'point' ? handDir : hangDir - Math.atan2(72, 8)); c.translate(-32, -548); drawHand(c, o, v, false); c.restore(); } })),
    { name: 'foot_b', bones: ['foot_b'], box: [-2, 930, 64, 80], step: 40, draw: (c, o) => drawFootFront(c, o, 30, false) },
    { name: 'foot_f', bones: ['foot_f'], box: [-62, 930, 64, 80], step: 40, draw: (c, o) => drawFootFront(c, o, -30, false) },
    { name: 'robe', bones: ['chest', 'spine', 'root', 'skirt_f', 'skirt_b'], box: [-146, 186, 292, 800], step: 12, weightFn: (p) => robeW([-p[0], p[1]]), draw: drawRobe },
    { name: 'mantle', bones: ['chest', 'spine', 'root', 'mantle1', 'mantle2', 'mantle3'], box: [-166, 190, 332, 786], step: 12, weightFn: mantleWF, draw: drawMantle },
    { name: 'head', bones: ['head'], box: hbox([-52, 28, 104, 190]), step: 30, byExpr: true, draw: (c, o) => scaled(c, () => drawHead(c, o)) },
    { name: 'beard', bones: ['head', 'beard1', 'beard2'], box: hbox([-58, 98, 116, 282]), step: 9, byExpr: true, weightFn: (p) => { const q = hu(p); return headW(q[1], q[0], ['beard1', 'beard2'], 150); }, draw: (c, o) => scaled(c, () => drawBeard(c, o)) },
    { name: 'wrap', bones: ['head', 'wrap1', 'wrap2'], box: hbox([-124, -6, 248, 316]), step: 10, weightFn: (p) => { const q = hu(p); return q[0] < -60 ? headW(q[1], q[0], ['wrap1', 'wrap2'], 110) : { head: 1 }; }, draw: (c, o) => scaled(c, () => drawWrap(c, o)) },
    { name: 'arm_f:rest', slot: 'arm_f', variant: 'rest', bones: ['chest', 'upper_f', 'fore_f', 'drape_f'], box: [-164 + ARM_DX, 204, 160, 316], step: 10, bias: { chest: 1e-6, drape_f: 0.5 }, weightFn: sleeveW('f'), draw: (c, o) => armR(c, () => drawSleeveF(c, o)) },
    { name: 'arm_f:raised', slot: 'arm_f', variant: 'raised', bones: ['chest', 'upper_f', 'fore_f'], box: [-140 + ARM_DX, 204, 136, 290], step: 10, bias: { chest: 1e-6 }, weightFn: sleeveW('f'), draw: (c, o) => armR(c, () => drawSleeveUp(c, o)) },
    { name: 'hand_f:grip', slot: 'hand_f', variant: 'grip', bones: ['hand_f'], box: [STAFF_X - 30, 436, 64, 84], step: 40, draw: (c: Ctx, o: DrawOpts) => drawGrip3(c, o, false, STAFF_X) },
    { name: 'hand_f:grip_up', slot: 'hand_f', variant: 'grip_up', bones: ['hand_f'], box: [STAFF_X - 30, 436, 64, 90], step: 40, draw: (c: Ctx, o: DrawOpts) => drawGrip3(c, o, true, STAFF_X) },
    ...(['relax', 'open', 'point'] as const).map((v) => ({ name: `hand_f:${v}`, slot: 'hand_f', variant: v, bones: ['hand_f'], box: [WRIST_F[0] - 100, 400, 160, 170] as [number, number, number, number], step: 40, draw: (c: Ctx, o: DrawOpts) => { c.save(); c.translate(WRIST_F[0], WRIST_F[1]); c.rotate(v === 'relax' ? hangDir - Math.atan2(72, 8) : handDir); c.translate(-32, -548); drawHand(c, o, v, false); c.restore(); } })),
  ];
  return {
    view: 'front',
    bones,
    parts,
    // 망토는 몸 뒤, 두 팔은 두건 아래에서 나옴, 수염은 두건 앞
    order: ['foot_b', 'foot_f', 'mantle', 'robe', 'head', 'arm_b', 'hand_b', 'arm_f', 'wrap', 'beard', 'staff', 'hand_f'],
    chains: [
      { bones: ['beard1', 'beard2'], stiff: 0.16, damp: 0.82, gravity: 0.3, limit: 25, hang: 0.25 },
      { bones: ['wrap1', 'wrap2'], stiff: 0.12, damp: 0.84, gravity: 0.4, limit: 30, hang: 0.5 },
      { bones: ['drape_f'], stiff: 0.12, damp: 0.84, gravity: 0.8, limit: 75, hang: 0.85, settle: 24 },
      { bones: ['drape_b'], stiff: 0.12, damp: 0.84, gravity: 0.8, limit: 75, hang: 0.85, settle: 24 },
      { bones: ['mantle1', 'mantle2', 'mantle3'], stiff: 0.1, damp: 0.86, gravity: 0.5, limit: 30, hang: 0.7 },
    ],
    ground: 1000,
    grip: [STAFF_X, 480],
    staffTip: [STAFF_X, 999],
    foot: { len: 42, ankle: 45 },
    // 원화의 지팡이 팔은 팔꿈치가 +1 쪽으로 굽어 있음(관절 원장 J-팔꿈치)
    bendF: 1,
    // 든 주먹 그림의 손목 이음은 주먹에서 거의 곧게 아래로(그림에서 잰 값, 손목 → 끝 = (-2, 34))
    gripUpForearm: 90,
    gait: 0,
    raise: { to: [-118, -226], path: 'line', bulge: 34, bend: 1 },
    // 기도: 손을 가슴(수염 오른쪽 아래)에 얹음
    // 왼팔은 오른팔 그림을 뒤집은 것이라 팔꿈치 굽는 쪽도 뒤집힘(기본 -1). 기도 손은 어깨에서 너무 가깝지 않게(팔꿈치 140도 넘지 않게)
    pose: { pray: [-48, 178], handFollow: true },
  };
}
