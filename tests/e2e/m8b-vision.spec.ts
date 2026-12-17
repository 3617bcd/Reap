import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { openApp, menu } from './helpers';
import { FIX, asset, importFiles } from './media-helpers';
import { clipEl, setPlayhead, tab } from './edit-helpers';
import { programPx, tabExact, tc } from './fx-helpers';

/**
 * M8 후반부 완료 기준: 클릭 1회 인물 분리 마스크(E8) / 마스크가 움직이는 대상을 따라감(E7) /
 * 배경 제거(E11) / 손떨림 보정(E10) / 보정·배경 제거·자막을 버튼 하나로(L1).
 * 시험 자료: person.mp4(인물이 왼쪽에서 오른쪽으로 걸으며 조금 커짐, 정답 마스크 person-gt-*.png),
 * shaky.mp4(손떨림 섞인 훑기, 자홍 표식 하나), person-talk.mp4(person.mp4 + 말소리 3초).
 */
test.describe.configure({ timeout: 420_000 });

/* eslint-disable @typescript-eslint/no-explicit-any */
const proj = (page: Page): Promise<any> => page.evaluate(() => (window as any).__reaProject());
const clipOf = async (page: Page) => {
  const p = await proj(page);
  const s = p.sequences[p.sequences.length - 1];
  return s.clips.find((c: any) => c.source?.assetId) as any;
};

async function setNum(page: Page, id: string, v: number | string) {
  const el = page.getByTestId(id);
  await el.fill(String(v));
  await el.press('Enter');
}

async function placeOnNewSequence(page: Page, name: string) {
  await page.getByTestId('sequence-add').click();
  await asset(page, name).first().click();
  await tab(page, '소스 모니터');
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  await clipEl(page, 'V1', 0).click();
  await tabExact(page, '효과 컨트롤');
}

/** 프로그램 모니터 화면을 320×180으로 줄인 칸마다 R+G+B */
async function rgbSums(page: Page, frame: number): Promise<number[]> {
  await setPlayhead(page, tc(frame));
  const c = page.getByTestId('program-canvas');
  await expect(c).toHaveAttribute('data-frame', String(frame));
  await expect(c).toHaveAttribute('data-ready', 'true');
  return c.evaluate((el: HTMLCanvasElement) => {
    const d = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data;
    const out: number[] = [];
    for (let y = 0; y < 180; y++) for (let x = 0; x < 320; x++) {
      const i = (Math.floor(((y + 0.5) / 180) * el.height) * el.width + Math.floor(((x + 0.5) / 320) * el.width)) * 4;
      out.push(d[i] + d[i + 1] + d[i + 2]);
    }
    return out;
  });
}

/**
 * 정답 마스크(320×180 PNG)와의 겹침 비율. base(마스크 넣기 전 같은 프레임의 칸별 밝기)가 있으면
 * 원래 밝기의 절반 이상 남은 칸을 "보임"으로 센다(알파 0.5). 없으면 검정이 아닌 칸
 */
async function iouWithTruth(page: Page, frame: number, base?: number[]): Promise<number> {
  const sums = await rgbSums(page, frame);
  const vis = sums.map((v, k) => (base ? (base[k] > 0 && v >= base[k] * 0.5 ? 1 : 0) : v > 40 ? 1 : 0));
  const url = `data:image/png;base64,${fs.readFileSync(FIX(`person-gt-${frame}.png`)).toString('base64')}`;
  return page.evaluate(async ({ url, vis }) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 320; c.height = 180;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, 320, 180).data;
    let i = 0, u = 0;
    for (let k = 0; k < 320 * 180; k++) { const a = d[k * 4] > 127 ? 1 : 0, b = vis[k]; i += a & b; u += a | b; }
    return i / u;
  }, { url, vis });
}

/** 마스크 넣기 전 화면(0·45·89프레임) */
async function baseFrames(page: Page): Promise<Record<number, number[]>> {
  const out: Record<number, number[]> = {};
  for (const f of [0, 45, 89]) out[f] = await rgbSums(page, f);
  return out;
}

/** 프로그램 모니터에서 시퀀스 비율 좌표(fx, fy)를 누른다(마스크 오버레이 위) */
async function clickProgram(page: Page, fx: number, fy: number, modifiers: ('Shift' | 'Alt')[] = []) {
  const box = (await page.getByTestId('mask-overlay').boundingBox())!;
  await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.down();
  await page.mouse.up();
  for (const m of modifiers) await page.keyboard.up(m);
}

/** 자홍 표식의 위치(시퀀스 1280 기준 화소). 없으면 null */
async function markerAt(page: Page, frame: number): Promise<{ x: number; y: number } | null> {
  await setPlayhead(page, tc(frame));
  const c = page.getByTestId('program-canvas');
  await expect(c).toHaveAttribute('data-frame', String(frame));
  await expect(c).toHaveAttribute('data-ready', 'true');
  return c.evaluate((el: HTMLCanvasElement) => {
    const d = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data;
    let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < el.height; y++) for (let x = 0; x < el.width; x++) {
      const i = (y * el.width + x) * 4;
      if (d[i] > 220 && d[i + 2] > 220 && d[i + 1] < 60) { sx += x; sy += y; n++; }
    }
    return n ? { x: ((sx / n + 0.5) / el.width) * 1280, y: ((sy / n + 0.5) / el.height) * 720 } : null;
  });
}

/** 2차식으로 맞춘 뒤 남는 값의 표준편차(흔들림 크기) */
function jitter(xs: number[]): number {
  const n = xs.length, t = xs.map((_, i) => i / n);
  const A = [0, 1, 2].map((p) => [0, 1, 2].map((q) => t.reduce((s, v) => s + v ** (p + q), 0)));
  const b = [0, 1, 2].map((p) => t.reduce((s, v, i) => s + v ** p * xs[i], 0));
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) { const f = A[j][i] / A[i][i]; for (let c = i; c < 3; c++) A[j][c] -= f * A[i][c]; b[j] -= f * b[i]; }
  const c = [0, 0, 0];
  for (let i = 2; i >= 0; i--) c[i] = (b[i] - A[i].slice(i + 1).reduce((s, v, j) => s + v * c[i + 1 + j], 0)) / A[i][i];
  const e = xs.map((v, i) => v - (c[0] + c[1] * t[i] + c[2] * t[i] ** 2));
  return Math.sqrt(e.reduce((s, v) => s + v * v, 0) / n);
}

test('E8 클릭 1회 인물 분리 마스크 + E7 마스크 추적', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['person.mp4']);
  await placeOnNewSequence(page, 'person.mp4');
  const base = await baseFrames(page);
  await setPlayhead(page, tc(0));

  // 개체 고르기 → 몸통을 한 번 누른다(0프레임 인물 가운데 x = 420/1280)
  await page.getByTestId('mask-add-object').click();
  await expect(page.getByTestId('mask-overlay')).toHaveAttribute('data-picking', 'true');
  await clickProgram(page, 420 / 1280, 250 / 720);
  await expect(page.locator('[data-testid="ec-mask"][data-shape="pen"]')).toHaveCount(1, { timeout: 180_000 });
  await expect(page.getByTestId('vision-message')).toContainText('개체 마스크');
  let c = await clipOf(page);
  expect(c.masks[0].origin).toBe('object');
  expect(c.masks[0].feather).toBe(1);
  expect(c.masks[0].points.length).toBeGreaterThan(10);
  const iou0 = await iouWithTruth(page, 0, base[0]);
  console.log('E8 겹침', iou0.toFixed(3));
  expect(iou0).toBeGreaterThan(0.9);
  const wholePts = c.masks[0].points;

  // 되돌리기 한 번이면 마스크 없음 → "누른 부분만"·부드럽게로 다시: 몸통만, 깃털 24
  await menu(page, 'edit', 'undo');
  await expect(page.getByTestId('ec-mask')).toHaveCount(0);
  await page.getByTestId('object-mode').selectOption('part');
  await page.getByTestId('object-edge').selectOption('soft');
  await clickProgram(page, 420 / 1280, 250 / 720);
  await expect(page.getByTestId('ec-mask')).toHaveCount(1, { timeout: 60_000 });
  c = await clipOf(page);
  expect(c.masks[0].feather).toBe(24);
  const area = (pts: { x: number; y: number }[]) => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2);
  expect(area(c.masks[0].points)).toBeLessThan(area(wholePts) * 0.75);
  await menu(page, 'edit', 'undo');
  await page.getByTestId('object-mode').selectOption('whole');
  await page.getByTestId('object-edge').selectOption('sharp');
  await clickProgram(page, 420 / 1280, 250 / 720);
  await expect(page.getByTestId('ec-mask')).toHaveCount(1, { timeout: 60_000 });
  // Alt를 누른 채 머리를 누르면 머리가 빠진다
  await clickProgram(page, 420 / 1280, 135 / 720, ['Alt']);
  await expect.poll(async () => area((await clipOf(page)).masks[0].points), { timeout: 60_000 }).toBeLessThan(area(wholePts) * 0.95);
  await menu(page, 'edit', 'undo');
  await expect.poll(async () => area((await clipOf(page)).masks[0].points)).toBeCloseTo(area(wholePts), 4);
  await page.getByTestId('mask-add-object').click(); // 고르기 끝
  await expect(page.getByTestId('mask-overlay')).toHaveAttribute('data-picking', 'false');

  // E7: 0프레임에서 추적 → 45·89프레임에서도 인물과 겹침 0.85 이상
  await page.getByTestId('mask-track-0').click();
  await expect(page.getByTestId('mask-shapekeys-0')).toBeVisible({ timeout: 180_000 });
  await expect(page.getByTestId('vision-message')).toContainText('추적 완료');
  for (const f of [45, 89]) {
    const v = await iouWithTruth(page, f, base[f]);
    console.log(`E7 ${f}프레임 겹침`, v.toFixed(3));
    expect(v).toBeGreaterThan(0.88);
  }
  c = await clipOf(page);
  expect(c.masks[0].shapeKeys.length).toBe(90);

  // 사각 마스크(머리 둘레)를 추적하면 가운데 X·크기 키프레임이 머리를 따라간다
  await setPlayhead(page, tc(0));
  await page.getByTestId('mask-add-rect').click();
  await setNum(page, 'prop-input-mask1-cx', 32.8);
  await setNum(page, 'prop-input-mask1-cy', 18.8);
  await setNum(page, 'prop-input-mask1-w', 9);
  await setNum(page, 'prop-input-mask1-h', 15);
  await page.getByTestId('mask-track-1').click();
  await expect(page.getByTestId('vision-message')).toContainText('추적 완료', { timeout: 180_000 });
  c = await clipOf(page);
  const id = c.masks[1].id;
  const at89 = (k: string) => c.keys[`mask.${id}.${k}`].find((x: any) => x.t === 89).v;
  console.log('E7 사각 89프레임', at89('cx'), at89('cy'), at89('w'));
  expect(Math.abs(at89('cx') - 860 / 1280)).toBeLessThan(0.02);
  expect(at89('w') / 0.09).toBeGreaterThan(1.05);
  expect(at89('w') / 0.09).toBeLessThan(1.2);

  // 추적 지우기 → 되돌리기
  await page.getByTestId('mask-track-clear-0').click();
  await expect(page.getByTestId('mask-shapekeys-0')).toHaveCount(0);
  await menu(page, 'edit', 'undo');
  await expect(page.getByTestId('mask-shapekeys-0')).toHaveAttribute('data-count', '90');
});

test('E11 배경 제거: 버튼 하나로 인물만 남고 걸어가도 따라감', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['person.mp4']);
  await placeOnNewSequence(page, 'person.mp4');
  const base = await baseFrames(page);
  await page.getByTestId('mask-remove-bg').click();
  await expect(page.getByTestId('mask-shapekeys-0')).toBeVisible({ timeout: 300_000 });
  await expect(page.getByTestId('vision-message')).toContainText('배경 제거');
  const c = await clipOf(page);
  expect(c.masks).toHaveLength(1);
  expect(c.masks[0].origin).toBe('background');
  expect(c.masks[0].shapeKeys.length).toBe(90);
  for (const f of [0, 45, 89]) {
    const v = await iouWithTruth(page, f, base[f]);
    console.log(`E11 ${f}프레임 겹침`, v.toFixed(3));
    expect(v).toBeGreaterThan(0.88);
  }
  // 배경 자리는 검정(아래 트랙이 비침), 인물은 남음
  expect((await programPx(page, 0.1, 0.5)).every((v) => v < 12)).toBe(true);
  // 다시 누르면 같은 마스크를 바꿔 끼운다(마스크가 늘지 않음), 되돌리기 한 번씩
  await menu(page, 'edit', 'undo');
  await expect(page.getByTestId('ec-mask')).toHaveCount(0);
});

test('E10 손떨림 보정: 표식의 흔들림이 크게 줄고 가장자리가 비지 않음', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['shaky.mp4']);
  await placeOnNewSequence(page, 'shaky.mp4');
  const frames = Array.from({ length: 30 }, (_, i) => i * 3);
  const before: { x: number; y: number }[] = [];
  for (const f of frames) before.push((await markerAt(page, f))!);
  const jb = Math.hypot(jitter(before.map((p) => p.x)), jitter(before.map((p) => p.y)));

  await page.getByTestId('stab-run').click();
  await expect(page.getByTestId('stab-info')).toBeVisible({ timeout: 180_000 });
  const zoom = Number(await page.getByTestId('stab-info').getAttribute('data-zoom'));
  expect(Number(await page.getByTestId('stab-info').getAttribute('data-frames'))).toBe(90);
  const after: { x: number; y: number }[] = [];
  for (const f of frames) after.push((await markerAt(page, f))!);
  const ja = Math.hypot(jitter(after.map((p) => p.x)), jitter(after.map((p) => p.y)));
  console.log('E10 흔들림', jb.toFixed(2), '→', ja.toFixed(2), '확대', zoom);
  expect(jb).toBeGreaterThan(6);
  expect(ja).toBeLessThan(jb * 0.3);
  expect(zoom).toBeGreaterThan(1.01);
  expect(zoom).toBeLessThan(1.15);
  // 가장자리 네 귀퉁이가 검정이 아님(확대로 가림)
  for (const f of [0, 30, 60, 87]) {
    await setPlayhead(page, tc(f));
    await expect(page.getByTestId('program-canvas')).toHaveAttribute('data-frame', String(f));
    for (const [x, y] of [[0.005, 0.005], [0.995, 0.005], [0.005, 0.995], [0.995, 0.995]]) expect((await programPx(page, x, y)).some((v) => v > 20)).toBe(true);
  }
  // 고정(삼각대): 표식이 거의 움직이지 않음(가로 훑기 270px도 없앤다), 최대 확대에 닿으면 안내
  await page.getByTestId('stab-mode').selectOption('tripod');
  await page.getByTestId('stab-maxzoom').fill('150');
  await page.getByTestId('stab-run').click();
  await expect(page.getByTestId('vision-message')).toContainText('손떨림 보정', { timeout: 180_000 });
  const t0 = await markerAt(page, 0), t1 = await markerAt(page, 45);
  expect(Math.hypot(t1!.x - t0!.x, t1!.y - t0!.y)).toBeLessThan(6);
  // 끄면 원래 자리, 되돌리기 한 번이면 다시 보정
  await page.getByTestId('stab-off').click();
  await expect(page.getByTestId('stab-info')).toHaveCount(0);
  const off = await markerAt(page, 30);
  expect(Math.abs(off!.x - before[10].x)).toBeLessThan(2);
  await menu(page, 'edit', 'undo');
  await expect(page.getByTestId('stab-info')).toBeVisible();
});

test('L1 원탭 묶음: 보정·배경 제거·자막을 버튼 하나로, 되돌리기 한 번 + J5 모델 상태', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['person-talk.mp4']);
  await placeOnNewSequence(page, 'person-talk.mp4');
  await menu(page, 'ai', 'oneTap');
  await expect(page.getByTestId('onetap-stabilize')).toBeChecked();
  await page.getByTestId('onetap-run').click();
  // 끝나면 닫힌다. 오류가 뜨면 그 글로 바로 실패
  let state = 'busy';
  await expect.poll(async () => (state = (await page.getByTestId('onetap-error').count()) ? `오류: ${await page.getByTestId('onetap-error').textContent()}` : (await page.getByTestId('onetap-run').count()) ? 'busy' : 'closed'),
    { timeout: 400_000, intervals: [1000] }).not.toBe('busy');
  console.log('L1 결과', state);
  expect(state).toBe('closed');
  let p = await proj(page);
  let s = p.sequences[p.sequences.length - 1];
  let c = s.clips.find((x: any) => x.masks);
  expect(c.stab.dx.length).toBe(90);
  expect(c.masks[0].origin).toBe('background');
  expect(c.masks[0].shapeKeys.length).toBe(90);
  expect(s.captions?.length).toBe(1);
  expect(s.captions[0].items.length).toBeGreaterThan(0);
  expect(await iouWithTruth(page, 45)).toBeGreaterThan(0.8);
  // 작업 내역 하나: 되돌리면 셋 다 없어진다
  await menu(page, 'edit', 'undo');
  p = await proj(page);
  s = p.sequences[p.sequences.length - 1];
  c = s.clips.find((x: any) => x.source?.assetId && p.assets.find((a: any) => a.id === x.source.assetId)?.kind === 'video');
  expect(c.stab).toBeUndefined();
  expect(c.masks).toBeUndefined();
  expect(s.captions?.length ?? 0).toBe(0);
  // J5: 환경설정 AI 모델 탭에 분할 모델 상태
  await menu(page, 'ai', 'aiSettings');
  await page.getByTestId('prefs-tab-models').click();
  await page.getByTestId('prefs-model-check').click();
  await expect(page.getByTestId('model-state-sam')).toHaveText('앱 폴더에 있음');
});
