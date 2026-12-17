import { test, expect, type Page, type CDPSession } from '@playwright/test';
import { openApp } from './helpers';
import { importFiles } from './media-helpers';
import { setPlayhead, setSourceRange, tab } from './edit-helpers';
import { tc } from './fx-helpers';

/** frames.mp4 두 조각(0~29, 60~89)을 V1에 붙여 놓는다 */
async function twoClips(page: Page, tapInsteadOfClick = false) {
  await importFiles(page, ['frames.mp4']);
  await page.getByTestId('sequence-add')[tapInsteadOfClick ? 'tap' : 'click']();
  await setSourceRange(page, 'frames.mp4', tc(0), tc(29));
  await page.getByTestId('source-overwrite').click();
  await setSourceRange(page, 'frames.mp4', tc(60), tc(89));
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  await page.getByTestId('timeline-zoom').fill('6');
  await page.getByTestId('timeline-zoom').press('Enter');
  const snap = page.getByTestId('timeline-snap');
  if ((await snap.getAttribute('aria-pressed')) === 'true') await snap.click();
}
const v1 = (page: Page) => page.locator('[data-testid="timeline-clip"][data-track="V1"]').evaluateAll((els) => els
  .map((e) => ({ start: Number((e as HTMLElement).dataset.start), sel: (e as HTMLElement).dataset.selected === 'true' })).sort((a, b) => a.start - b.start));

type Pt = { x: number; y: number };
async function touch(cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', pts: Pt[]) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: i })) });
}
/** 손가락들을 from → to로 steps번에 나눠 옮긴다 */
async function swipe(cdp: CDPSession, from: Pt[], to: Pt[], steps = 8, holdMs = 0) {
  await touch(cdp, 'touchStart', from);
  if (holdMs) await new Promise((r) => setTimeout(r, holdMs));
  for (let k = 1; k <= steps; k++) {
    await touch(cdp, 'touchMove', from.map((p, i) => ({ x: p.x + ((to[i].x - p.x) * k) / steps, y: p.y + ((to[i].y - p.y) * k) / steps })));
  }
  await touch(cdp, 'touchEnd', []);
}

test.describe('K7 터치·제스처', () => {
  test.use({ hasTouch: true });

  test('클립 끌기, 두 손가락 확대·이동, 길게 눌러 여러 개 고르기, 톡 눌러 고르기 풀기', async ({ page }) => {
    test.setTimeout(90_000);
    await openApp(page);
    await twoClips(page, true);
    const cdp = await page.context().newCDPSession(page);
    expect((await v1(page)).map((c) => c.start)).toEqual([0, 30]);

    // 한 손가락으로 두 번째 클립을 오른쪽으로 60px(= 10프레임) 끈다
    const second = page.locator('[data-testid="timeline-clip"][data-track="V1"][data-start="30"]');
    const b = (await second.boundingBox())!;
    const c0 = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    await swipe(cdp, [c0], [{ x: c0.x + 60, y: c0.y }]);
    await expect.poll(async () => (await v1(page)).map((c) => c.start)).toEqual([0, 40]);

    // 두 손가락 벌리기 = 확대(약 2배), 오므리기 = 축소
    const scroll = page.getByTestId('timeline-scroll');
    const sb = (await scroll.boundingBox())!;
    const mid = { x: sb.x + sb.width / 2, y: sb.y + sb.height - 40 };
    const z0 = Number(await scroll.getAttribute('data-zoom'));
    await swipe(cdp, [{ x: mid.x - 50, y: mid.y }, { x: mid.x + 50, y: mid.y }], [{ x: mid.x - 100, y: mid.y }, { x: mid.x + 100, y: mid.y }]);
    await expect.poll(async () => Number(await scroll.getAttribute('data-zoom')) / z0).toBeGreaterThan(1.8);
    const z1 = Number(await scroll.getAttribute('data-zoom'));
    // 두 손가락을 함께 왼쪽으로 = 타임라인이 오른쪽(뒤)으로 이동
    const sl0 = await scroll.evaluate((e) => e.scrollLeft);
    await swipe(cdp, [{ x: mid.x - 60, y: mid.y }, { x: mid.x + 60, y: mid.y }], [{ x: mid.x - 260, y: mid.y }, { x: mid.x - 140, y: mid.y }]);
    await expect.poll(() => scroll.evaluate((e) => e.scrollLeft)).toBeGreaterThan(sl0 + 100);
    expect(Math.abs(Number(await scroll.getAttribute('data-zoom')) / z1 - 1)).toBeLessThan(0.1);
    // 클립 위치는 제스처로 바뀌지 않았다
    expect((await v1(page)).map((c) => c.start)).toEqual([0, 40]);
    await scroll.evaluate((e) => { e.scrollLeft = 0; });
    await page.getByTestId('timeline-zoom').fill('6');
    await page.getByTestId('timeline-zoom').press('Enter');

    // 길게 누르기 = 고른 클립에 더하기(키보드 없이 여러 개)
    for (const start of [0, 40]) {
      const el = page.locator(`[data-testid="timeline-clip"][data-track="V1"][data-start="${start}"]`);
      const bb = (await el.boundingBox())!;
      const p = { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 };
      await touch(cdp, 'touchStart', [p]);
      await page.waitForTimeout(800);
      await touch(cdp, 'touchEnd', []);
    }
    await expect.poll(async () => (await v1(page)).map((c) => c.sel)).toEqual([true, true]);
    // 빈 곳 톡 = 고르기 풀기
    const lastClip = (await page.locator('[data-testid="timeline-clip"][data-track="V1"][data-start="40"]').boundingBox())!;
    await page.touchscreen.tap(lastClip.x + lastClip.width + 60, lastClip.y + lastClip.height / 2);
    await expect.poll(async () => (await v1(page)).map((c) => c.sel)).toEqual([false, false]);
    // 톡 = 누르기(재생 버튼)
    await tab(page, '프로그램 모니터');
    await page.getByTestId('program-play').tap();
    await expect(page.getByTestId('program-stats')).toHaveAttribute('data-playing', 'true');
    await page.getByTestId('program-play').tap();
    await expect(page.getByTestId('program-stats')).toHaveAttribute('data-playing', 'false');
  });
});
