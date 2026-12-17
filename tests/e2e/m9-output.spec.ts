import { test, expect, type Page } from '@playwright/test';
import { openApp } from './helpers';
import { importFiles } from './media-helpers';
import { setPlayhead, setSourceRange, tab } from './edit-helpers';
import { tc } from './fx-helpers';

// 헤드리스 셸 브라우저는 팝업 창 전체 화면을 거절해서(일반 크롬은 됨) 이 시험만 새 헤드리스 크로미엄으로 돌린다
test.use({ channel: 'chromium' });

test('K8 두 번째 모니터: 출력 창에 프로그램 화면을 비추고 전체 화면, 닫으면 끝', async ({ page }) => {
  test.setTimeout(60_000);
  await openApp(page);
  await importFiles(page, ['frames.mp4']);
  await page.getByTestId('sequence-add').click();
  await setSourceRange(page, 'frames.mp4', tc(0), tc(89));
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  await setPlayhead(page, tc(17));
  await tab(page, '프로그램 모니터');
  await expect(page.getByTestId('program-canvas')).toHaveAttribute('data-ready', 'true');

  const popupP = page.waitForEvent('popup');
  await page.getByTestId('program-output').click();
  const out = await popupP;
  await expect(page.getByTestId('program-output')).toHaveAttribute('aria-pressed', 'true');
  const canvas = out.getByTestId('output-canvas');
  await expect(canvas).toHaveAttribute('data-frame', '17');
  // 출력 창 화소 = 프로그램 화면 화소(frames.mp4: 왼쪽 회색 = 번호 % 16, 오른쪽 = 번호 / 16)
  const read = (pg: Page, id: string) => pg.getByTestId(id).evaluate((c: HTMLCanvasElement) => {
    const g = c.getContext('2d')!;
    return [0.4, 0.6].map((fx) => g.getImageData(Math.floor(c.width * fx), c.height >> 1, 1, 1).data[1]);
  });
  const dig = (v: number[]) => Math.round((v[0] - 8) / 16) + 16 * Math.round((v[1] - 8) / 16);
  expect(dig(await read(out, 'output-canvas'))).toBe(17);
  expect(await read(out, 'output-canvas')).toEqual(await read(page, 'program-canvas'));
  // 재생 헤드를 옮기면 따라온다
  await tab(page, '타임라인');
  await setPlayhead(page, tc(40));
  await expect(canvas).toHaveAttribute('data-frame', '40');
  await expect.poll(async () => dig(await read(out, 'output-canvas'))).toBe(40);
  // 재생 중에도 비춘다
  await tab(page, '프로그램 모니터');
  await page.getByTestId('program-play').click();
  await page.waitForTimeout(800);
  await page.getByTestId('program-play').click();
  expect(Number(await canvas.getAttribute('data-frame'))).toBeGreaterThan(40);
  // 출력 창 전체 화면(그 창의 버튼)
  await out.getByTestId('output-fullscreen').click();
  await expect.poll(() => out.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await out.keyboard.press('f');
  await expect.poll(() => out.evaluate(() => !!document.fullscreenElement)).toBe(false);
  // 출력 창을 닫으면 버튼이 꺼진다
  await out.close();
  await expect(page.getByTestId('program-output')).toHaveAttribute('aria-pressed', 'false');
  // 단축키로 다시 열고 닫는다
  const again = page.waitForEvent('popup');
  await page.keyboard.press('Control+Shift+f');
  const out2 = await again;
  await expect(out2.getByTestId('output-canvas')).toHaveAttribute('data-frame', /\d+/);
  await page.keyboard.press('Control+Shift+f');
  await expect(page.getByTestId('program-output')).toHaveAttribute('aria-pressed', 'false');
});
