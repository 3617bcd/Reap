import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyAffine, centerAffine, chooseCandidate, compose, fitSimilarity, frameMotion, gaussianSmooth, goodFeatures, interiorPoints, invert, iou,
  lerpPoints, maskToPolygon, nextProbe, salience, neededZoom, outerContour, polygonArea, pyramid, rasterPolygon, resamplePolygon, robustSimilarity, simplify, stabilize,
  toParams, trackPoints, type Affine, type Gray, type Pt,
} from '@/ai/vision';
import { masksAt } from '@/model/graphics';
import { stabWarp, trackToKeys } from '@/model/vision';
import type { Clip, Mask } from '@/model/types';

const FIX = (n: string) => path.join(__dirname, '..', 'fixtures', n);

/** 무늬 그림(흐린 사각형·원 여러 개) */
function texture(w: number, h: number, seed = 1): Gray {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const d = new Float32Array(w * h).fill(100);
  for (let k = 0; k < 120; k++) {
    const cx = rnd() * w, cy = rnd() * h, r = 4 + rnd() * 20, v = 30 + rnd() * 200, round = rnd() < 0.5;
    for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(h, cy + r); y++) for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(w, cx + r); x++)
      if (!round || (x - cx) ** 2 + (y - cy) ** 2 < r * r) d[y * w + x] = v;
  }
  return { w, h, d };
}

/** 그림을 변환 m(새 → 옛 좌표 역변환으로 표본)으로 옮긴다: 결과(p) = 원래(m⁻¹(p)) */
function warp(g: Gray, m: Affine): Gray {
  const inv = invert(m);
  const d = new Float32Array(g.w * g.h);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    const q = applyAffine(inv, { x, y });
    const x0 = Math.max(0, Math.min(g.w - 2, Math.floor(q.x))), y0 = Math.max(0, Math.min(g.h - 2, Math.floor(q.y)));
    const fx = Math.max(0, Math.min(1, q.x - x0)), fy = Math.max(0, Math.min(1, q.y - y0));
    const i = y0 * g.w + x0;
    d[y * g.w + x] = (g.d[i] * (1 - fx) + g.d[i + 1] * fx) * (1 - fy) + (g.d[i + g.w] * (1 - fx) + g.d[i + g.w + 1] * fx) * fy;
  }
  return { w: g.w, h: g.h, d };
}

/** ffmpeg로 영상 프레임을 w×h 밝기 그림 목록으로 */
function grayFrames(file: string, w: number, h: number): Gray[] {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', FIX(file), '-vf', `scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 });
  const n = w * h;
  return Array.from({ length: raw.length / n }, (_, i) => ({ w, h, d: Float32Array.from(raw.subarray(i * n, (i + 1) * n)) }));
}

describe('E7·E10 점 추적·닮음 변환', () => {
  it('모서리 점: 무늬에서 많이, 고른 면에서는 없음, 영역 안만', () => {
    const g = texture(320, 180);
    const pts = goodFeatures(g, 200);
    expect(pts.length).toBeGreaterThan(80);
    expect(goodFeatures({ w: 100, h: 100, d: new Float32Array(10000).fill(50) }, 50)).toHaveLength(0);
    const region = new Uint8Array(320 * 180);
    for (let y = 0; y < 90; y++) for (let x = 0; x < 160; x++) region[y * 320 + x] = 1;
    const inR = goodFeatures(g, 200, { region });
    expect(inR.length).toBeGreaterThan(10);
    expect(inR.every((p) => p.x < 160 && p.y < 90)).toBe(true);
  });

  it('Lucas-Kanade: 이동 (6.3, -4.7)을 0.15화소 안으로, 닮음(회전 3°·1.05배·이동)을 맞춘다', () => {
    const g = texture(320, 180, 3);
    const A = pyramid(g);
    const shift: Affine = [1, 0, 6.3, 0, 1, -4.7];
    const B = pyramid(warp(g, shift));
    const pts = goodFeatures(g, 150);
    const { from, to } = trackPoints(A, B, pts);
    expect(from.length).toBeGreaterThan(pts.length * 0.6);
    const r = robustSimilarity(from, to)!;
    expect(Math.abs(r.m[2] - 6.3)).toBeLessThan(0.15);
    expect(Math.abs(r.m[5] + 4.7)).toBeLessThan(0.15);

    const a = (3 * Math.PI) / 180, s = 1.05;
    const sim = compose([1, 0, 160 + 4, 0, 1, 90 - 2], compose([s * Math.cos(a), -s * Math.sin(a), 0, s * Math.sin(a), s * Math.cos(a), 0], [1, 0, -160, 0, 1, -90]));
    const m = frameMotion(A, pyramid(warp(g, sim)))!;
    const p = toParams(centerAffine(m.m, 320, 180));
    expect(Math.abs(p.a - a)).toBeLessThan(0.004);
    expect(Math.abs(p.s - s)).toBeLessThan(0.004);
    expect(Math.abs(p.x - 4)).toBeLessThan(0.4);
    expect(Math.abs(p.y + 2)).toBeLessThan(0.4);
  });

  it('닮음 맞추기: 잘못 짝지은 점 30%가 섞여도 바른 변환', () => {
    const m: Affine = [0.98, -0.1, 12, 0.1, 0.98, -7];
    const from: Pt[] = [], to: Pt[] = [];
    for (let i = 0; i < 60; i++) {
      const p = { x: (i * 37) % 300, y: (i * 53) % 170 };
      from.push(p);
      to.push(i % 10 < 3 ? { x: p.x + 40 + i, y: p.y - 30 } : applyAffine(m, p));
    }
    const r = robustSimilarity(from, to)!;
    expect(r.inliers).toBe(42);
    r.m.forEach((v, i) => expect(Math.abs(v - m[i])).toBeLessThan(1e-6));
    expect(fitSimilarity([{ x: 0, y: 0 }], [{ x: 1, y: 1 }])).toBeNull();
  });
});

describe('E8 분할 결과 → 다각형', () => {
  it('원 하나: 윤곽 다각형 면적이 원과 2% 안, 겹침 0.98 이상, 다른 덩어리 고르기', () => {
    const w = 200, h = 120;
    const m = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if ((x - 60) ** 2 + (y - 60) ** 2 < 40 * 40) m[y * w + x] = 1;
      if (x > 150 && x < 190 && y > 20 && y < 50) m[y * w + x] = 1; // 작은 사각 덩어리
    }
    const c = outerContour(m, w, h);
    expect(Math.abs(polygonArea(c)) / (Math.PI * 1600)).toBeCloseTo(1, 1);
    const poly = maskToPolygon(m, w, h, { x: 60, y: 60 });
    expect(poly.length).toBeGreaterThan(12);
    expect(poly.length).toBeLessThan(120);
    const back = rasterPolygon(poly.map((p) => ({ x: p.x * w, y: p.y * h })), w, h);
    const disc = m.map((v, k) => (v && k % w < 120 ? 1 : 0));
    expect(iou(back, disc)).toBeGreaterThan(0.97);
    // 사각 덩어리를 누르면 그쪽
    const sq = maskToPolygon(m, w, h, { x: 170, y: 35 });
    expect(Math.min(...sq.map((p) => p.x * w))).toBeGreaterThan(145);
    expect(maskToPolygon(new Uint8Array(w * h), w, h)).toEqual([]);
  });

  it('오목한 모양(ㄷ자)도 바깥 윤곽을 따라간다', () => {
    const w = 60, h = 60;
    const m = new Uint8Array(w * h);
    for (let y = 10; y < 50; y++) for (let x = 10; x < 50; x++) if (!(x > 20 && x < 40 && y > 20)) m[y * w + x] = 1;
    const c = outerContour(m, w, h);
    const back = rasterPolygon(c, w, h);
    expect(iou(back, m)).toBe(1);
    expect(simplify(c, 0.5).length).toBe(8);
  });

  it('후보 고르기: 개체 전체 쪽 기본, 작은 후보가 훨씬 확실하면 그것, 화면 60% 넘는 후보는 뺀다', () => {
    const T = 1280 * 720;
    expect(chooseCandidate([0.772, 0.885, 0.964], [65391, 52375, 29779], T)).toBe(1); // 몸통을 누름
    expect(chooseCandidate([0.851, 0.967, 0.984], [51560, 8844, 5930], T)).toBe(0); // 머리를 누름
    expect(chooseCandidate([0.886, 0.611, 0.437], [699402, 12681, 2116], T)).toBe(1); // 배경 후보 뺌
    expect(chooseCandidate([0.65, 0.797, 0.954], [43462, 6140, 1069], T)).toBe(0);
    expect(chooseCandidate([0.65, 0.797, 0.954], [43462, 6140, 1069], T, 'part')).toBe(2);
  });

  it('두드러진 개체: 배경(두 변 이상에 닿음)·너무 작음은 0, 가운데 개체가 귀퉁이 개체보다 높다', () => {
    const w = 160, h = 90;
    const make = (f: (x: number, y: number) => boolean) => { const m = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (f(x, y)) m[y * w + x] = 1; return m; };
    const wall = make((x, y) => y < 60);
    const center = make((x, y) => (x - 80) ** 2 + (y - 45) ** 2 < 20 * 20);
    const corner = make((x, y) => (x - 30) ** 2 + (y - 25) ** 2 < 20 * 20);
    const dot = make((x, y) => (x - 80) ** 2 + (y - 45) ** 2 < 9);
    const bottomCut = make((x, y) => x > 60 && x < 100 && y > 30); // 아래 변만 닿는 인물
    expect(salience({ mask: wall, w, h, score: 0.99 })).toBe(0);
    expect(salience({ mask: dot, w, h, score: 0.99 })).toBe(0);
    expect(salience({ mask: center, w, h, score: 0.9 })).toBeGreaterThan(salience({ mask: corner, w, h, score: 0.9 }));
    expect(salience({ mask: bottomCut, w, h, score: 0.9 })).toBeGreaterThan(0.55);
    // 탐색 점: 벽을 본 곳으로 칠하면 남은 덩어리(인물 자리)의 가운데
    const seen = make((x, y) => !(x > 20 && x < 44 && y > 20 && y < 80));
    const q = nextProbe(seen, w, h, 4)!;
    expect(q.x).toBeGreaterThan(24); expect(q.x).toBeLessThan(40);
    expect(nextProbe(new Uint8Array(w * h).fill(1), w, h, 4)).toBeNull();
    // 세로로 긴 개체가 같은 면적의 정사각보다 높다
    const tall = make((x, y) => x > 70 && x < 90 && y > 15 && y < 75);
    const square = make((x, y) => x > 60 && x < 100 && y > 25 && y < 55);
    expect(salience({ mask: tall, w, h, score: 0.9 })).toBeGreaterThan(salience({ mask: square, w, h, score: 0.9 }));
  });

  it('다시 찍기: 점 수·시작(맨 위)·시계 방향이 같아 보간이 된다', () => {
    const sq = [{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 0 }]; // 반시계로 줌
    const r = resamplePolygon(sq, 8);
    expect(r).toHaveLength(8);
    expect(r[0]).toEqual({ x: 0, y: 0 });
    expect(r[1].x).toBeCloseTo(5); // 시계 방향 = 먼저 오른쪽으로
    expect(polygonArea(r)).toBeGreaterThan(0);
    const moved = resamplePolygon(sq.map((p) => ({ x: p.x + 4, y: p.y + 2 })), 8);
    const mid = lerpPoints(r, moved, 0.5);
    expect(mid[0]).toEqual({ x: 2, y: 1 });
    const ins = interiorPoints(r.map((p) => ({ x: p.x * 3 + 5, y: p.y * 3 + 5 })), 50, 50);
    expect(ins.length).toBe(3);
    for (const p of ins) { expect(p.x).toBeGreaterThan(5); expect(p.x).toBeLessThan(35); }
  });
});

describe('E7 마스크 추적(시험 영상 person.mp4)', () => {
  it('인물 다각형을 0 → 89프레임 따라가면 정답과 겹침 0.85 이상', () => {
    const W = 320, H = 180;
    const frames = grayFrames('person.mp4', W, H);
    expect(frames.length).toBe(90);
    const truth = JSON.parse(fs.readFileSync(FIX('person.json'), 'utf8')).path as [number, number, number][];
    const gt = (i: number) => {
      const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', FIX(`person-gt-${i}.png`), '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
      return Uint8Array.from(raw, (v) => (v > 127 ? 1 : 0));
    };
    let poly = maskToPolygon(gt(0), W, H).map((p) => ({ x: p.x * W, y: p.y * H }));
    let prev = pyramid(frames[0].d ? frames[0] : frames[0]);
    for (let i = 1; i < 90; i++) {
      const cur = pyramid(frames[i]);
      const r = frameMotion(prev, cur, { region: rasterPolygon(poly, W, H) })!;
      poly = poly.map((p) => applyAffine(r.m, p));
      prev = cur;
      if (i === 45 || i === 89) expect(iou(rasterPolygon(poly, W, H), gt(i)), `frame ${i}`).toBeGreaterThan(0.85);
    }
    // 움직임 방향: 오른쪽으로 440px(시퀀스) = 110px(분석)
    const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length;
    expect(cx * 4).toBeGreaterThan(truth[89][0] - 30);
  });
});

describe('E10 손떨림 보정', () => {
  it('가우스 평활·고정 모드·확대 비율', () => {
    const xs = Array.from({ length: 50 }, (_, i) => i + (i % 2 ? 5 : -5));
    const sm = gaussianSmooth(xs, 4);
    const rough = (a: number[]) => a.slice(1, -1).reduce((s, v, i) => s + Math.abs(v - (a[i] + a[i + 2]) / 2), 0);
    expect(rough(sm)).toBeLessThan(rough(xs) * 0.05);
    // 이동만 있는 경로: 고정이면 모든 프레임 보정 후 같은 자리
    const motions: Affine[] = [[1, 0, 0, 0, 1, 0], ...Array.from({ length: 9 }, (_, i): Affine => [1, 0, i % 2 ? 6 : -6, 0, 1, 0])];
    const r = stabilize(motions, 640, 360, { smooth: 10, mode: 'tripod', maxZoom: 1.5 });
    let T: Affine = [1, 0, 0, 0, 1, 0];
    const xsAfter = motions.map((m, i) => { if (i) T = compose(m, T); return applyAffine(compose([r.corr[i].s * Math.cos(r.corr[i].a), -r.corr[i].s * Math.sin(r.corr[i].a), r.corr[i].x, r.corr[i].s * Math.sin(r.corr[i].a), r.corr[i].s * Math.cos(r.corr[i].a), r.corr[i].y], T), { x: 0, y: 0 }).x; });
    expect(Math.max(...xsAfter) - Math.min(...xsAfter)).toBeLessThan(1e-6);
    // 6px 흔들림 → 확대 1 + 2·3/640 남짓
    expect(r.zoom).toBeGreaterThan(1.005);
    expect(r.zoom).toBeLessThan(1.02);
    expect(neededZoom([{ a: 0, s: 1, x: 0, y: 0 }], 640, 360, 1.5)).toBe(1);
    expect(neededZoom([{ a: 0, s: 1, x: 300, y: 0 }], 640, 360, 1.2)).toBe(1.2);
  });

  it('shaky.mp4: 분석 → 보정하면 표식의 흔들림(직선에서 벗어남)이 4분의 1 아래로', () => {
    const W = 320, H = 180, k = 1280 / W;
    const frames = grayFrames('shaky.mp4', W, H);
    const cam = JSON.parse(fs.readFileSync(FIX('shaky.json'), 'utf8')).cam as { marker: [number, number] }[];
    const motions: Affine[] = [[1, 0, 0, 0, 1, 0]];
    let prev = pyramid(frames[0]);
    for (let i = 1; i < frames.length; i++) {
      const cur = pyramid(frames[i]);
      motions.push(centerAffine(frameMotion(prev, cur)!.m, W, H));
      prev = cur;
    }
    const r = stabilize(motions, W, H, { smooth: 15, mode: 'smooth', maxZoom: 1.3 });
    const resid = (xs: number[]) => {
      // 2차식으로 맞춘 뒤 남는 값의 표준편차
      const n = xs.length, t = xs.map((_, i) => i / n);
      const A = [0, 1, 2].map((p) => [0, 1, 2].map((q) => t.reduce((s, v) => s + v ** (p + q), 0)));
      const b = [0, 1, 2].map((p) => t.reduce((s, v, i) => s + v ** p * xs[i], 0));
      // 3×3 풀기(가우스 소거)
      for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) { const f = A[j][i] / A[i][i]; for (let c = i; c < 3; c++) A[j][c] -= f * A[i][c]; b[j] -= f * b[i]; }
      const c = [0, 0, 0];
      for (let i = 2; i >= 0; i--) c[i] = (b[i] - A[i].slice(i + 1).reduce((s, v, j) => s + v * c[i + 1 + j], 0)) / A[i][i];
      const e = xs.map((v, i) => v - (c[0] + c[1] * t[i] + c[2] * t[i] ** 2));
      return Math.sqrt(e.reduce((s, v) => s + v * v, 0) / n);
    };
    const before = { x: cam.map((c) => c.marker[0]), y: cam.map((c) => c.marker[1]) };
    const after = cam.map((c, i) => {
      const p = r.corr[i];
      const q = applyAffine([p.s * Math.cos(p.a), -p.s * Math.sin(p.a), p.x, p.s * Math.sin(p.a), p.s * Math.cos(p.a), p.y], { x: c.marker[0] / k - W / 2, y: c.marker[1] / k - H / 2 });
      return { x: (q.x + W / 2) * k, y: (q.y + H / 2) * k };
    });
    const rb = Math.hypot(resid(before.x), resid(before.y)), ra = Math.hypot(resid(after.map((p) => p.x)), resid(after.map((p) => p.y)));
    expect(rb).toBeGreaterThan(6);
    expect(ra).toBeLessThan(rb / 4);
    expect(r.zoom).toBeGreaterThan(1.01);
    expect(r.zoom).toBeLessThan(1.15);
  });
});

describe('모델: 모양 키·보정 변환', () => {
  const pen = (over: Partial<Mask> = {}): Mask => ({ id: 'm', name: '마스크 1', shape: 'pen', cx: 0.5, cy: 0.5, w: 0.5, h: 0.5, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], feather: 0, expansion: 0, opacity: 100, invert: false, mode: 'add', ...over });
  it('모양 키를 보간하고 범위 밖은 끝값', () => {
    const m = pen({ shapeKeys: [{ t: 10, points: [{ x: 0, y: 0 }, { x: 0.2, y: 0 }, { x: 0, y: 0.2 }] }, { t: 20, points: [{ x: 0.4, y: 0 }, { x: 0.6, y: 0 }, { x: 0.4, y: 0.2 }] }] });
    expect(masksAt([m], undefined, 15)[0].points![0].x).toBeCloseTo(0.2);
    expect(masksAt([m], undefined, 0)[0].points![0].x).toBe(0);
    expect(masksAt([m], undefined, 99)[0].points![1].x).toBeCloseTo(0.6);
    expect(masksAt([pen()], undefined, 5)[0].points![1].x).toBe(1);
  });
  it('추적 결과 → 사각 마스크 키(가운데·크기) / 펜 모양 키', () => {
    const rect = pen({ shape: 'rect', points: undefined, cx: 0.25, cy: 0.5, w: 0.1, h: 0.2 });
    // 원본 1000×500, 프레임마다 오른쪽 10px·1% 커짐
    const tr = Array.from({ length: 5 }, (_, i): Affine => [1 + 0.01 * i, 0, 10 * i, 0, 1 + 0.01 * i, 0]);
    const out = trackToKeys(rect, tr, [0, 1, 2, 3, 4], { w: 1000, h: 500 });
    expect(out.keys!['cx'].map((k) => k.v)).toEqual([0.25, 0.2625, 0.275, 0.2875, 0.3]);
    expect(out.keys!['w'][4].v).toBeCloseTo(0.104);
    const p = trackToKeys(pen({ points: [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.1 }, { x: 0.2, y: 0.3 }] }), tr, [5, 6, 7, 8, 9], { w: 1000, h: 500 });
    expect(p.shapeKeys).toHaveLength(5);
    expect(p.shapeKeys![0].t).toBe(5);
    expect(p.shapeKeys![0].points).toHaveLength(64);
  });
  it('보정 변환: 그림 좌표 앞뒤가 서로 되돌린다', () => {
    const clip = { stab: { from: 10, dx: [0.01, 0.02], dy: [0, -0.01], da: [0, 0.01], ds: [1, 1], zoom: 1.05, smooth: 15, mode: 'smooth', maxZoom: 1.2 } } as unknown as Clip;
    const s = stabWarp(clip, 11, { w: 1280, h: 720 })!;
    const q = s.fwd(0.3, 0.6);
    const back = s.inv(q.u, q.v);
    expect(back.u).toBeCloseTo(0.3, 6);
    expect(back.v).toBeCloseTo(0.6, 6);
    expect(stabWarp({} as Clip, 11, { w: 1280, h: 720 })).toBeNull();
    // 가운데는 확대·회전과 무관하게 이동만큼
    const c = stabWarp(clip, 10, { w: 1280, h: 720 })!.fwd(0.5, 0.5);
    expect(c.u).toBeCloseTo(0.5 + 0.01 * 1.05, 6);
  });
});
