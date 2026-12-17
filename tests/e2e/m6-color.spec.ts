import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { openApp, reloadApp } from './helpers';
import { FIX, importFiles } from './media-helpers';
import { clipEl, setPlayhead, setSourceRange, tab } from './edit-helpers';
import { openExport, saveDownload } from './export-helpers';
import { placeStill, playFor, programPx, tabExact, tc } from './fx-helpers';

/**
 * M6 완료 기준: 색 탭 진입 시 클립 그리드·색 모니터·컨트롤 표시 / 커브·색상환 / 파형·벡터스코프 실시간 / .cube LUT / 참조 클립 색 맞춤.
 * 더해서 G3 룩 복사·참조 비교, G7 방송 안전 범위, G8 효과 컨트롤 호환.
 */
test.describe.configure({ timeout: 300_000 });

async function setNum(page: Page, id: string, v: number | string) {
  const el = page.getByTestId(id);
  await el.fill(String(v));
  await el.press('Enter');
}

const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

async function colorTab(page: Page) {
  await page.getByTestId('ws-tab-color').click();
  await expect(page.getByTestId('app-ready')).toHaveAttribute('data-workspace', 'color');
}

/** 화소가 조건을 만족할 때까지 */
async function pollPx(page: Page, fx: number, fy: number, ok: (v: number[]) => boolean, message: string) {
  await expect.poll(async () => { const v = await programPx(page, fx, fy); return ok(v) ? 'ok' : v.join(','); }, { timeout: 15_000, message }).toBe('ok');
}

async function dragTo(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

/** 커브 그림의 (x, y)(0~1) 화면 좌표 */
async function curveAt(el: Locator, x: number, y: number) {
  await el.scrollIntoViewIfNeeded();
  const b = (await el.boundingBox())!;
  return { x: b.x + x * b.width, y: b.y + (1 - y) * b.height };
}

/** 램프 한 장을 놓고 색 탭에서 그 클립의 색 보정을 시작한다 */
async function rampGraded(page: Page) {
  await openApp(page);
  await importFiles(page, ['ramp.png']);
  await page.getByTestId('sequence-add').click();
  await placeStill(page, 'ramp.png', 'V1', 0, 30);
  await colorTab(page);
  await page.getByTestId('color-grid-item').first().click();
  await page.getByTestId('color-start').click();
  await expect(page.getByTestId('color-grid-item').first()).toHaveAttribute('data-graded', 'true');
  await expect(page.getByTestId('program-canvas')).toHaveAttribute('data-frame', '15');
}

test('G1 색 탭: 클립 그리드·프로그램 모니터·색 보정·스코프가 한 화면, 그리드로 클립 이동, 새로고침 유지', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['look-cool.png', 'look-warm.png']);
  await page.getByTestId('sequence-add').click();
  await placeStill(page, 'look-cool.png', 'V1', 0, 30);
  await placeStill(page, 'look-warm.png', 'V1', 30, 30);
  await colorTab(page);
  for (const id of ['colorClips', 'program', 'color', 'scopes', 'timeline']) await expect(page.locator(`[data-panel="${id}"]`).first()).toBeVisible();
  await expect(page.getByTestId('ws-tab-color')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('color-grid-count')).toHaveAttribute('data-count', '2');
  // 그리드 그림 = 각 클립의 실제 화면(차가운 쪽은 파랑, 따뜻한 쪽은 빨강이 강하다)
  const thumbs = page.getByTestId('color-grid-thumb');
  await expect(thumbs.nth(0)).toHaveAttribute('data-drawn', 'true', { timeout: 15_000 });
  await expect(thumbs.nth(1)).toHaveAttribute('data-drawn', 'true');
  const mean = async (i: number) => (await thumbs.nth(i).getAttribute('data-mean'))!.split(',').map(Number);
  const [c, w] = [await mean(0), await mean(1)];
  expect(c[2]).toBeGreaterThan(c[0] + 20);
  expect(w[0]).toBeGreaterThan(w[2] + 30);
  // 그리드에서 누르면 그 클립을 고르고 가운데로 간다
  await page.getByTestId('color-grid-item').nth(1).click();
  await expect(page.getByTestId('color-grid-item').nth(1)).toHaveAttribute('data-selected', 'true');
  await expect(page.getByTestId('program-canvas')).toHaveAttribute('data-frame', '45');
  await expect(page.getByTestId('color-clip-name')).toHaveText('look-warm.png');
  // 보정을 시작하면 그리드에 표시, 그림도 다시 그린다
  await page.getByTestId('color-start').click();
  await expect(page.getByTestId('color-grid-item').nth(1)).toHaveAttribute('data-graded', 'true');
  await setNum(page, 'prop-input-cl-saturation', 0);
  await expect.poll(async () => { const m = await mean(1); return Math.abs(m[0] - m[2]) < 6 ? 'ok' : m.join(','); }).toBe('ok');
  // 새로고침해도 색 탭과 보정이 남는다
  await reloadApp(page);
  await expect(page.getByTestId('app-ready')).toHaveAttribute('data-workspace', 'color');
  await expect(page.getByTestId('color-grid-item').nth(1)).toHaveAttribute('data-graded', 'true');
  // 다른 탭과 오갈 수 있다(4번째 기본 워크스페이스)
  await page.getByTestId('ws-tab-edit').click();
  await expect(page.getByTestId('app-ready')).toHaveAttribute('data-workspace', 'edit');
  await colorTab(page);
  await expect(page.locator('[data-panel="scopes"]')).toBeVisible();
});

test('G2·G8 기본 보정·커브·색상환: 화면 반영, 끌기 한 번 = 되돌리기 한 번, 효과 컨트롤에서 같은 값·키프레임', async ({ page }) => {
  await rampGraded(page);
  // 램프: 가로 위치 x의 밝기 = 255x
  await pollPx(page, 0.25, 0.5, (v) => Math.abs(v[0] - 64) <= 4, '시작 램프');
  // 노출 +1EV: 4분의 1 지점이 두 배
  await setNum(page, 'prop-input-cl-exposure', 1);
  await pollPx(page, 0.25, 0.5, (v) => Math.abs(v[0] - 128) <= 6, '노출 +1');
  await setNum(page, 'prop-input-cl-exposure', 0);
  // 색 온도 +100: 가운데에서 빨강 > 초록 > 파랑
  await setNum(page, 'prop-input-cl-temp', 100);
  await pollPx(page, 0.5, 0.5, (v) => v[0] > v[1] + 15 && v[1] > v[2] + 15, '따뜻하게');
  await setNum(page, 'prop-input-cl-temp', 0);
  await pollPx(page, 0.5, 0.5, (v) => Math.abs(v[0] - v[2]) <= 3, '온도 되돌림');
  await blur(page);

  // 커브(전체): 빈 곳 (0.5, 0.5)을 눌러 점을 더하고 (0.5, 0.75)로 끌면 가운데가 밝아지고 양 끝은 그대로
  const curve = page.getByTestId('color-curve');
  await dragTo(page, await curveAt(curve, 0.5, 0.5), await curveAt(curve, 0.5, 0.75));
  await expect(curve).toHaveAttribute('data-points', '3');
  await pollPx(page, 0.5, 0.5, (v) => Math.abs(v[0] - 191) <= 8, '커브 가운데 올림');
  await pollPx(page, 0.002, 0.5, (v) => v[0] <= 4, '검정 그대로');
  await pollPx(page, 0.998, 0.5, (v) => v[0] >= 250, '흰색 그대로');
  // 끌기 한 번은 작업 하나
  await page.keyboard.press('Control+z');
  await expect(curve).toHaveAttribute('data-points', '2');
  await pollPx(page, 0.5, 0.5, (v) => Math.abs(v[0] - 128) <= 4, '되돌리기');
  await page.keyboard.press('Control+Shift+z');
  await expect(curve).toHaveAttribute('data-points', '3');
  // 점을 두 번 누르면 지운다
  await page.getByTestId('curve-point').nth(1).dblclick();
  await expect(curve).toHaveAttribute('data-points', '2');
  await pollPx(page, 0.5, 0.5, (v) => Math.abs(v[0] - 128) <= 4, '점 지움');
  // 채널 커브(파랑): 가운데를 내리면 파랑만 준다
  await page.getByTestId('curve-ch-b').click();
  await dragTo(page, await curveAt(curve, 0.5, 0.5), await curveAt(curve, 0.5, 0.25));
  await pollPx(page, 0.5, 0.5, (v) => v[2] < v[0] - 40 && Math.abs(v[0] - 128) <= 4, '파랑 커브');
  await page.getByTestId('color-curve-reset').click();
  await pollPx(page, 0.5, 0.5, (v) => Math.abs(v[2] - 128) <= 4, '커브 초기화');

  // 색상환(밝은 곳): 가운데에서 오른쪽(색 0° = 빨강) 끝까지 끌면 밝은 곳만 붉어진다
  const wheel = page.getByTestId('color-wheel-hi');
  await wheel.scrollIntoViewIfNeeded();
  const wb = (await wheel.boundingBox())!;
  await dragTo(page, { x: wb.x + wb.width / 2, y: wb.y + wb.height / 2 }, { x: wb.x + wb.width - 2, y: wb.y + wb.height / 2 });
  await expect(wheel).toHaveAttribute('data-amt', /^(9\d|100)$/);
  await pollPx(page, 0.92, 0.5, (v) => v[0] > v[2] + 30, '밝은 곳 붉게');
  await pollPx(page, 0.08, 0.5, (v) => Math.abs(v[0] - v[2]) <= 6, '어두운 곳 그대로');
  await page.keyboard.press('Control+z');
  await expect(wheel).toHaveAttribute('data-amt', '0');
  await page.keyboard.press('Control+Shift+z');
  await expect(wheel).toHaveAttribute('data-amt', /^(9\d|100)$/);
  await wheel.dblclick();
  await expect(wheel).toHaveAttribute('data-amt', '0');

  // G8: 같은 보정이 효과 컨트롤의 "색 보정" 효과다. 거기서 바꾸면 색 패널 값도 바뀐다
  await tabExact(page, '효과 컨트롤');
  await expect(page.locator('[data-testid="ec-effect"][data-kind="grade"]')).toBeVisible();
  await expect(page.getByTestId('ec-grade-data')).toContainText('커브 없음');
  await setNum(page, 'prop-input-fx0-exposure', -1);
  await pollPx(page, 0.5, 0.5, (v) => Math.abs(v[0] - 64) <= 5, '효과 컨트롤 노출 -1');
  // 키프레임: 0프레임 -1 → 29프레임 0
  await page.getByTestId('kf-toggle-fx0-exposure').click();
  await setPlayhead(page, tc(29));
  await setNum(page, 'prop-input-fx0-exposure', 0);
  await tabExact(page, '색 보정');
  await expect(page.getByTestId('kf-toggle-cl-exposure')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('prop-input-cl-exposure')).toHaveValue('0');
  await setPlayhead(page, tc(0));
  await expect(page.getByTestId('prop-input-cl-exposure')).toHaveValue('-1');
  // 이미 쓰던 색 효과(흑백)는 색 패널 "다른 색 효과"에서도 고친다
  await tabExact(page, '효과');
  await page.getByTestId('fx-apply-mono').click();
  await tabExact(page, '색 보정');
  await expect(page.getByTestId('color-other-fx')).toBeVisible();
  await setNum(page, 'prop-input-clx1-amount', 0);
  await tabExact(page, '효과 컨트롤');
  await expect(page.getByTestId('prop-input-fx1-amount')).toHaveValue('0');
});

test('G5 스코프: 파형·벡터스코프·히스토그램 수치가 화면을 따르고, 재생 중 실시간으로 갱신', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['ramp.png', 'blue.png', 'hd1080.mp4']);
  await page.getByTestId('sequence-add').click();
  await placeStill(page, 'ramp.png', 'V1', 0, 30);
  await placeStill(page, 'blue.png', 'V1', 30, 30);
  await colorTab(page);
  const sc = page.getByTestId('scopes');
  await setPlayhead(page, tc(10));
  // 램프: 루마가 0~255 전체, 무채색, 범위 밖이 있다
  await expect.poll(async () => Number(await sc.getAttribute('data-luma-hi'))).toBeGreaterThanOrEqual(250);
  expect(Number(await sc.getAttribute('data-luma-lo'))).toBeLessThanOrEqual(5);
  expect(Number(await sc.getAttribute('data-chroma'))).toBeLessThan(0.02);
  expect(Number(await sc.getAttribute('data-out'))).toBeGreaterThan(5);
  // 파랑: 벡터가 파랑 쪽(Cb+ 근처), 히스토그램 평균 파랑
  await setPlayhead(page, tc(40));
  await expect.poll(async () => Number((await sc.getAttribute('data-mean'))!.split(',')[2])).toBeGreaterThan(200);
  const hue = Number(await sc.getAttribute('data-hue'));
  expect(hue > 300 || hue < 40).toBe(true);
  expect(Number(await sc.getAttribute('data-chroma'))).toBeGreaterThan(0.2);
  // 그림이 실제로 그려졌다(검정만이 아니다)
  for (const id of ['scope-waveform', 'scope-parade', 'scope-vector', 'scope-hist']) {
    const lit = await page.getByTestId(id).evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 120) n++;
      return n;
    });
    expect(lit, id).toBeGreaterThan(20);
  }

  // 1080p 영상 2초 재생: 그린 프레임마다 스코프도 갱신(실시간), 재생은 떨어뜨림 2% 이하
  await tab(page, '프로젝트');
  await setSourceRange(page, 'hd1080.mp4', '00:00:00:00', '00:00:04:29');
  await tab(page, '타임라인');
  await setPlayhead(page, tc(60));
  await page.getByTestId('source-overwrite').click();
  await tab(page, '프로그램 모니터');
  await page.getByTestId('program-quality').selectOption('2');
  await setPlayhead(page, tc(60));
  await playFor(page, 1000); // 디코더 예열
  await setPlayhead(page, tc(60));
  const u0 = Number(await sc.getAttribute('data-updates'));
  const st = await playFor(page, 2000);
  const du = Number(await sc.getAttribute('data-updates')) - u0;
  console.log(`[G5] 2초 재생: 그린 ${st.rendered} · 떨어뜨린 ${st.dropped} · 스코프 갱신 ${du}`);
  expect(st.rendered).toBeGreaterThan(40);
  expect(du).toBeGreaterThanOrEqual(Math.floor(st.rendered * 0.8));
  expect(st.dropped / (st.rendered + st.dropped)).toBeLessThanOrEqual(0.02);
});

test('G6 .cube LUT: 적용·세기·잘못된 파일 거절·새로고침 유지·내보낸 MP4에도 같은 색', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['red.png']);
  await page.getByTestId('sequence-add').click();
  await placeStill(page, 'red.png', 'V1', 0, 30);
  await colorTab(page);
  await page.getByTestId('color-grid-item').first().click();
  await page.getByTestId('color-start').click();
  await pollPx(page, 0.5, 0.5, (v) => v[0] > 240 && v[2] < 15, '처음 빨강');
  // 잘못된 파일: 이유를 보이고 아무것도 바꾸지 않는다
  await page.getByTestId('color-lut-input').setInputFiles(FIX('bad.cube'));
  await expect(page.getByTestId('color-message')).toHaveAttribute('data-kind', 'error');
  await expect(page.getByTestId('color-message')).toContainText('값 개수');
  await expect(page.getByTestId('color-lut-name')).toHaveAttribute('data-size', '0');
  // R·B를 맞바꾸는 17³ LUT → 빨강이 파랑
  await page.getByTestId('color-lut-input').setInputFiles(FIX('swap-rb.cube'));
  await expect(page.getByTestId('color-lut-name')).toHaveAttribute('data-size', '17');
  await pollPx(page, 0.5, 0.5, (v) => v[2] > 240 && v[0] < 15, 'LUT 파랑');
  // 세기 50% → 반반
  await setNum(page, 'prop-input-cl-lutMix', 50);
  await pollPx(page, 0.5, 0.5, (v) => Math.abs(v[0] - 128) <= 6 && Math.abs(v[2] - 128) <= 6, 'LUT 50%');
  await setNum(page, 'prop-input-cl-lutMix', 100);
  await tabExact(page, '효과 컨트롤');
  await expect(page.getByTestId('ec-grade-data')).toContainText('swap-rb (17³)');
  await tabExact(page, '색 보정');
  // 내보내기(워커, 같은 셰이더·같은 LUT): 가운데가 파랑
  const files: string[] = [];
  page.on('download', (d) => { void saveDownload(d).then((f) => files.push(f)); });
  await openExport(page);
  await page.getByTestId('export-width').fill('640');
  await page.getByTestId('export-height').fill('360');
  await page.getByTestId('export-name').fill('m6-lut');
  await page.getByTestId('export-start').click();
  await expect.poll(() => files.length, { timeout: 200_000 }).toBe(1);
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', files[0], '-vf', 'select=eq(n\\,10),scale=8:8:flags=area', '-vsync', '0', '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
  const c = [raw[(4 * 8 + 4) * 3], raw[(4 * 8 + 4) * 3 + 1], raw[(4 * 8 + 4) * 3 + 2]];
  console.log(`[G6] 내보낸 MP4 가운데 RGB ${c.join(',')}`);
  expect(c[2]).toBeGreaterThan(200);
  expect(c[0]).toBeLessThan(50);
  // 빼면 원래대로, 되돌리면 다시
  await page.getByTestId('color-lut-remove').click();
  await pollPx(page, 0.5, 0.5, (v) => v[0] > 240 && v[2] < 15, 'LUT 뺌');
  await blur(page);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('color-lut-name')).toHaveAttribute('data-size', '17');
  // 새로고침 뒤에도 LUT가 남는다(프로젝트에 품어 저장. 새로고침 뒤 파일 연결이 끊겨 화소는 보지 않는다)
  await reloadApp(page);
  await expect(page.getByTestId('app-ready')).toHaveAttribute('data-workspace', 'color');
  await tabExact(page, '클립 그리드'); // 내보내기 때 앞으로 나온 대기열 탭이 배치와 함께 저장돼 있다
  await page.getByTestId('color-grid-item').first().click();
  await expect(page.getByTestId('color-lut-name')).toHaveAttribute('data-size', '17');
  await expect(page.getByTestId('prop-input-cl-lutMix')).toHaveValue('100');
});

test('G3·G4 참조 프레임에 색 맞추기(작업 하나), 룩 복사·붙여넣기', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['look-warm.png', 'look-cool.png', 'ramp.png']);
  await page.getByTestId('sequence-add').click();
  await placeStill(page, 'look-warm.png', 'V1', 0, 30);
  await placeStill(page, 'look-cool.png', 'V1', 30, 30);
  await placeStill(page, 'ramp.png', 'V1', 60, 30);
  await colorTab(page);
  const items = page.getByTestId('color-grid-item');
  // 참조 = 따뜻한 클립 가운데
  await items.nth(0).click();
  await expect(page.getByTestId('program-canvas')).toHaveAttribute('data-frame', '15');
  await page.getByTestId('color-ref-set').click();
  await expect(page.getByTestId('color-ref-canvas')).toHaveAttribute('data-frame', '15');
  await expect(page.getByTestId('color-ref-canvas')).toHaveAttribute('data-drawn', 'true');
  const meanOf = async (frame: number) => {
    await setPlayhead(page, tc(frame));
    await expect(page.getByTestId('program-canvas')).toHaveAttribute('data-frame', String(frame));
    await expect(page.getByTestId('program-canvas')).toHaveAttribute('data-ready', 'true');
    return page.getByTestId('program-canvas').evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      const m = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) { m[0] += d[i]; m[1] += d[i + 1]; m[2] += d[i + 2]; }
      return m.map((v) => v / (d.length / 4));
    });
  };
  const ref = await meanOf(15);
  // 차가운 클립을 골라 맞춘다(색 보정이 없어도 붙여서 맞춘다)
  await items.nth(1).click();
  await expect(page.getByTestId('program-canvas')).toHaveAttribute('data-frame', '45');
  const before = await meanOf(45);
  const d0 = Math.max(...before.map((v, i) => Math.abs(v - ref[i])));
  await page.getByTestId('color-match').click();
  await expect(page.getByTestId('color-message')).toHaveAttribute('data-kind', 'ok');
  await expect(items.nth(1)).toHaveAttribute('data-graded', 'true');
  await expect.poll(async () => Math.max(...(await meanOf(45)).map((v, i) => Math.abs(v - ref[i]))), { timeout: 15_000 }).toBeLessThan(6);
  console.log(`[G4] 참조와 채널 평균 차이: 맞추기 전 ${d0.toFixed(1)} → 후 ${Math.max(...(await meanOf(45)).map((v, i) => Math.abs(v - ref[i]))).toFixed(1)}`);
  expect(d0).toBeGreaterThan(30);
  // 되돌리기 한 번이면 원래 색
  await blur(page);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => Math.max(...(await meanOf(45)).map((v, i) => Math.abs(v - before[i])))).toBeLessThan(2);
  await page.keyboard.press('Control+Shift+z');

  // 룩 복사 → 램프 클립에 붙여넣기: 같은 채널 커브(파랑을 누르는 따뜻한 룩)가 램프에도
  await setPlayhead(page, tc(45));
  await page.getByTestId('color-look-copy').click();
  await items.nth(2).click();
  await expect(page.getByTestId('program-canvas')).toHaveAttribute('data-frame', '75');
  await pollPx(page, 0.5, 0.5, (v) => Math.abs(v[0] - v[2]) <= 3, '램프 처음 무채색');
  await page.getByTestId('color-look-paste').click();
  await expect(items.nth(2)).toHaveAttribute('data-graded', 'true');
  await pollPx(page, 0.5, 0.5, (v) => v[0] > v[2] + 20, '룩 붙여넣기 → 따뜻하게');
  await tabExact(page, '효과 컨트롤');
  await expect(page.getByTestId('ec-grade-data')).toContainText('커브 사용');
  // 다른 클립 하나만 고른 상태에서 다시 붙여도 보정은 하나(바꿔 끼운다)
  await tabExact(page, '색 보정');
  await page.getByTestId('color-look-paste').click();
  await expect(page.locator('[data-testid="ec-effect"][data-kind="grade"]')).toHaveCount(1);
  await expect(clipEl(page, 'V1', 60)).toBeVisible();
});

test('G7 방송 안전 범위: 켜면 루마가 16~235 안으로(재생·내보내기 공통 마지막 단계), 끄면 원래대로', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['ramp.png']);
  await page.getByTestId('sequence-add').click();
  await placeStill(page, 'ramp.png', 'V1', 0, 30);
  await colorTab(page);
  await setPlayhead(page, tc(5));
  const sc = page.getByTestId('scopes');
  await expect.poll(async () => Number(await sc.getAttribute('data-out'))).toBeGreaterThan(5);
  await expect(page.getByTestId('color-manage')).toContainText('Rec.709');
  await page.getByTestId('color-legalize').check();
  await pollPx(page, 0.001, 0.5, (v) => Math.abs(v[0] - 16) <= 2, '검정 → 16');
  await pollPx(page, 0.999, 0.5, (v) => Math.abs(v[0] - 235) <= 2, '흰색 → 235');
  await expect.poll(async () => Number(await sc.getAttribute('data-out'))).toBeLessThan(0.5);
  await page.getByTestId('color-legalize').uncheck();
  await pollPx(page, 0.001, 0.5, (v) => v[0] <= 3, '끄면 0');
  await blur(page);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('color-legalize')).toBeChecked();
});
