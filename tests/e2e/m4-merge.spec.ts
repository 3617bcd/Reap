import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { menu, openApp } from './helpers';
import { importFiles } from './media-helpers';
import { clipEl, setPlayhead, tab } from './edit-helpers';
import { openExport, probe, saveDownload } from './export-helpers';
import { expectPx, placeStill, programHash, programPx, tabExact, tc } from './fx-helpers';

/**
 * 12-10 두 M4 구현 통합분(#3·#5 바탕 + #4에서 옮김): 모니터 손잡이 끌기, 기본 템플릿,
 * 효과 4개(노출·색 균형·채널 흐림·뒤집기), 화면과 내보내기 결과 비교.
 */
test.describe.configure({ timeout: 240_000 });

async function setNum(page: Page, id: string, v: number | string) {
  const el = page.getByTestId(id);
  await el.fill(String(v));
  await el.press('Enter');
}

async function dragBy(page: Page, sel: ReturnType<Page['locator']>, dx: number, dy: number) {
  const b = (await sel.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + dx / 2, b.y + b.height / 2 + dy / 2, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 3 });
  await page.mouse.up();
}

test('모니터 손잡이: 마스크 몸통·모서리 끌기(되돌리기 한 번), 그래픽 레이어 끌기', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['red.png']);
  await page.getByTestId('sequence-add').click();
  await placeStill(page, 'red.png', 'V1', 0, 30);
  await clipEl(page, 'V1', 0).click();
  await tabExact(page, '효과 컨트롤');
  await page.getByTestId('mask-add-rect').click();
  await setNum(page, 'prop-input-mask0-feather', 0);
  await setPlayhead(page, tc(5));
  // 몸통을 오른쪽으로 끌면 가운데 X가 커지고 화면에서도 마스크가 옮겨진다
  const cx0 = Number(await page.getByTestId('prop-input-mask0-cx').inputValue());
  const body = page.getByTestId('mask-handle-body');
  const bb = (await body.boundingBox())!;
  await dragBy(page, body, bb.width * 0.4, 0);
  await expect.poll(async () => Number(await page.getByTestId('prop-input-mask0-cx').inputValue())).toBeGreaterThan(cx0 + 5);
  await expectPx(page, 5, 0.3, 0.5, [0, 0, 0]);
  // 모서리를 끌면 크기가 커진다(가운데는 그대로)
  const w0 = Number(await page.getByTestId('prop-input-mask0-w').inputValue());
  const cxMoved = await page.getByTestId('prop-input-mask0-cx').inputValue();
  await dragBy(page, page.locator('[data-testid="mask-handle-corner"][data-i="2"]'), 40, 30);
  await expect.poll(async () => Number(await page.getByTestId('prop-input-mask0-w').inputValue())).toBeGreaterThan(w0);
  await expect(page.getByTestId('prop-input-mask0-cx')).toHaveValue(cxMoved);
  // 되돌리기 한 번 = 끌기 한 번
  await page.keyboard.press('Control+Z');
  await expect.poll(async () => Number(await page.getByTestId('prop-input-mask0-w').inputValue())).toBe(w0);

  // 그래픽 클립: 레이어 상자를 끌면 레이어 위치가 바뀐다
  await setPlayhead(page, tc(40));
  await menu(page, 'clip', 'newTextGraphic');
  await tabExact(page, '속성');
  await expect(page.getByTestId('prop-input-gfx-x')).toHaveValue('0');
  const box = page.getByTestId('gfx-layer-box').first();
  await expect(box).toBeVisible();
  const lb = (await page.getByTestId('program-canvas').boundingBox())!;
  await dragBy(page, box, lb.width * 0.1, 0); // 화면 너비의 10% = 192px
  await expect.poll(async () => Math.abs(Number(await page.getByTestId('prop-input-gfx-x').inputValue()) - 192)).toBeLessThan(6);
});

test('D5 기본 템플릿: 놓으면 변수(이름·직함)를 속성 패널에서 바로 고친다', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['red.png']);
  await page.getByTestId('sequence-add').click();
  await tab(page, '타임라인');
  await tabExact(page, '템플릿');
  await expect(page.getByTestId('tpl-builtin')).toHaveCount(3);
  await page.getByTestId('tpl-search').fill('자막');
  await expect(page.getByTestId('tpl-builtin')).toHaveCount(1);
  await page.getByTestId('tpl-builtin').getByTestId('tpl-builtin-apply').click();
  await expect(clipEl(page, 'V1', 0)).toHaveAttribute('data-source-type', 'graphic');
  await tabExact(page, '속성');
  await expect(page.getByTestId('tpl-var')).toHaveCount(2);
  // 띠는 0→12프레임에 왼쪽에서 들어온다: 0프레임 왼쪽 아래는 비어 있고, 20프레임에는 띠(짙은 색)
  await expectPx(page, 0, 0.1, 0.81, [0, 0, 0], 3);
  await setPlayhead(page, tc(20));
  await expect.poll(async () => (await programPx(page, 0.1, 0.81))[2]).toBeGreaterThan(20);
});

test('통합 효과 4개(노출·색 균형·채널 흐림·뒤집기)가 화면을 바꾸고, 내보낸 결과가 모니터와 같다', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['halves.svg']);
  await page.getByTestId('sequence-add').click();
  await placeStill(page, 'halves.svg', 'V1', 0, 30);
  await clipEl(page, 'V1', 0).click();
  // 뒤집기(기본 = 좌우): 왼쪽이 파랑, 오른쪽이 빨강
  await tabExact(page, '효과');
  await page.getByTestId('fx-apply-flip').click();
  await expectPx(page, 5, 0.25, 0.5, [0, 0, 255], 2);
  await expectPx(page, 5, 0.75, 0.5, [255, 0, 0], 2);
  // 색 균형: 초록 +100 → 빨강 쪽(오른쪽)에 초록이 더해진다
  await page.getByTestId('fx-apply-colorBalance').click();
  await tabExact(page, '효과 컨트롤');
  await setNum(page, 'prop-input-fx1-g', 100);
  await expect.poll(async () => (await programPx(page, 0.75, 0.5))[1]).toBeGreaterThan(110);
  // 노출 -1EV: 빨강이 절반쯤으로
  await tabExact(page, '효과');
  await page.getByTestId('fx-apply-exposure').click();
  await tabExact(page, '효과 컨트롤');
  await setNum(page, 'prop-input-fx2-stops', -1);
  await expect.poll(async () => (await programPx(page, 0.75, 0.5))[0]).toBeLessThan(140);
  // 채널 흐림: 빨강·파랑 경계(가운데)가 번진다
  await tabExact(page, '효과');
  const h0 = await programHash(page);
  await page.getByTestId('fx-apply-channelBlur').click();
  await expect.poll(() => programHash(page)).not.toBe(h0);
  await setPlayhead(page, tc(15));
  const mon = await page.getByTestId('program-canvas').evaluate((c: HTMLCanvasElement) => {
    const s = document.createElement('canvas'); s.width = 64; s.height = 36;
    s.getContext('2d')!.drawImage(c, 0, 0, 64, 36);
    return Array.from(s.getContext('2d')!.getImageData(0, 0, 64, 36).data);
  });
  // 1초 640×360 MP4로 내보내기(워커: SVG는 PNG로 바뀌어 넘어가고 효과는 같은 셰이더)
  const files: string[] = [];
  page.on('download', (d) => { void saveDownload(d).then((f) => files.push(f)); });
  await openExport(page);
  await page.getByTestId('export-width').fill('640');
  await page.getByTestId('export-height').fill('360');
  await page.getByTestId('export-name').fill('m4-merge');
  await page.getByTestId('export-start').click();
  await expect.poll(() => files.length, { timeout: 200_000 }).toBe(1);
  expect(probe(files[0]).streams.find((s) => s.codec_type === 'video')!.width).toBe(640);
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', files[0], '-vf', 'select=eq(n\\,15),scale=64:36:flags=area', '-vsync', '0', '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20 });
  let diff = 0;
  for (let i = 0, j = 0; i < raw.length; i++, j++) { if (j % 4 === 3) j++; diff += Math.abs(raw[i] - mon[j]); }
  const avg = diff / raw.length;
  console.log(`[M4 통합 내보내기] 모니터와 결과 평균 차이 ${avg.toFixed(2)}`);
  expect(avg).toBeLessThan(12);
});
