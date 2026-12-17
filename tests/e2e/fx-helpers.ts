import { expect, type Page } from '@playwright/test';
import { clipEl, setPlayhead, setSourceRange, tab } from './edit-helpers';

/** 이름이 정확히 같은 패널 탭(‘효과’와 ‘효과 컨트롤’을 가른다) */
export async function tabExact(page: Page, name: string) {
  await page.locator('.dv-tab').filter({ hasText: new RegExp(`^${name}$`) }).first().click();
}

/** 30fps 프레임 → 타임코드 */
export const tc = (f: number) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `00:${p(Math.floor(f / 1800))}:${p(Math.floor(f / 30) % 60)}:${p(f % 30)}`;
};

/** 정지 화상을 트랙 track의 start 프레임에 길이 len 프레임으로 놓는다 */
export async function placeStill(page: Page, name: string, track: string, start: number, len: number) {
  await tab(page, '프로젝트');
  await setSourceRange(page, name, tc(0), tc(len - 1));
  await tab(page, '타임라인');
  await page.locator(`[data-testid="track-header"][data-track="${track}"]`).getByTestId('track-target').click();
  await setPlayhead(page, tc(start));
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  await expect(clipEl(page, track, start)).toBeVisible();
}

/** 프로그램 모니터 화소(RGB). 재생 헤드 frame이 다 그려진 뒤 읽는다 */
export async function programPx(page: Page, fx: number, fy: number): Promise<number[]> {
  const c = page.getByTestId('program-canvas');
  await expect(c).toHaveAttribute('data-ready', 'true');
  return c.evaluate((el: HTMLCanvasElement, [x, y]) => Array.from(el.getContext('2d')!.getImageData(Math.floor(el.width * x), Math.floor(el.height * y), 1, 1).data.slice(0, 3)), [fx, fy]);
}

/** 화소가 기대 RGB(각 채널 ±tol)가 될 때까지 기다린다 */
export async function expectPx(page: Page, frame: number, fx: number, fy: number, rgb: number[], tol = 6) {
  await setPlayhead(page, tc(frame));
  await expect(page.getByTestId('program-canvas')).toHaveAttribute('data-frame', String(frame));
  await expect.poll(async () => {
    const v = await programPx(page, fx, fy);
    return v.every((x, i) => Math.abs(x - rgb[i]) <= tol) ? 'ok' : v.join(',');
  }, { timeout: 10_000, message: `frame ${frame} (${fx},${fy}) 기대 ${rgb}` }).toBe('ok');
}

/** 프로그램 모니터 전체 화소 지문 */
export async function programHash(page: Page): Promise<string> {
  const c = page.getByTestId('program-canvas');
  await expect(c).toHaveAttribute('data-ready', 'true');
  return c.evaluate((el: HTMLCanvasElement) => {
    const d = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data;
    let h = 0x811c9dc5;
    for (let i = 0; i < d.length; i += 7) h = Math.imul(h ^ d[i], 0x01000193) >>> 0;
    return h.toString(16);
  });
}

/** 재생 ms 동안 그린·떨어뜨린 프레임 */
export async function playFor(page: Page, ms: number) {
  await page.getByTestId('program-play').click();
  await page.waitForTimeout(ms);
  await page.getByTestId('program-play').click();
  const s = page.getByTestId('program-stats');
  return { rendered: Number(await s.getAttribute('data-rendered')), dropped: Number(await s.getAttribute('data-dropped')) };
}
