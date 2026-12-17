import { expect, type Locator, type Page } from '@playwright/test';
import { asset, importFiles } from './media-helpers';

export async function tab(page: Page, name: string) {
  await page.locator('.dv-tab', { hasText: name }).first().click();
}

/** 소스 모니터에서 인·아웃을 타임코드로 지정한다(아웃 포함). */
export async function setSourceRange(page: Page, name: string, inTc: string, outTc: string) {
  await asset(page, name).click();
  await tab(page, '소스 모니터');
  const tc = page.getByTestId('source-tc');
  await tc.fill(inTc);
  await tc.press('Enter');
  await page.getByTestId('source-in').click();
  await tc.fill(outTc);
  await tc.press('Enter');
  await page.getByTestId('source-out').click();
}

export async function setPlayhead(page: Page, tc: string) {
  const input = page.getByTestId('timeline-tc');
  await input.fill(tc);
  await input.press('Enter');
  await expect(input).toHaveValue(tc);
}

export interface ClipData { track: string; start: number; duration: number; srcIn: number; speed: number; reverse: boolean; source: string; name: string }

export async function clips(page: Page, track?: string): Promise<ClipData[]> {
  const all = await page.getByTestId('timeline-clip').evaluateAll((els) => els.map((e) => {
    const d = (e as HTMLElement).dataset;
    return { track: d.track!, start: Number(d.start), duration: Number(d.duration), srcIn: Number(d.srcIn), speed: Number(d.speed), reverse: d.reverse === 'true', source: d.sourceType!, name: d.name! };
  }));
  return all.filter((c) => !track || c.track === track).sort((a, b) => a.start - b.start);
}

export const triples = (cs: ClipData[]) => cs.map((c) => [c.start, c.duration, c.srcIn]);

export function clipEl(page: Page, track: string, start: number): Locator {
  return page.locator(`[data-testid="timeline-clip"][data-track="${track}"][data-start="${start}"]`);
}

/**
 * 프로그램 모니터가 frame을 다 그릴 때까지 기다린 뒤 원본 프레임 번호를 읽는다(frames.mp4 전용).
 * frames.mp4는 왼쪽 절반 회색 = 번호 % 16, 오른쪽 절반 회색 = 번호 / 16 (회색은 색 공간 변환에 흔들리지 않는다).
 * y는 캔버스 높이 비율, 왼쪽·오른쪽 표본은 x = 0.4 · 0.6.
 */
export async function programSrcFrame(page: Page, frame: number, y = 0.5): Promise<number> {
  const canvas = page.getByTestId('program-canvas');
  await expect(canvas).toHaveAttribute('data-frame', String(frame));
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  return canvas.evaluate((c: HTMLCanvasElement, yy) => {
    const g = c.getContext('2d')!;
    const at = (fx: number) => g.getImageData(Math.floor(c.width * fx), Math.floor(c.height * yy), 1, 1).data[1];
    const digit = (v: number) => Math.round((v - 8) / 16);
    return digit(at(0.4)) + 16 * digit(at(0.6));
  }, y);
}

/** frames.mp4를 가져오고 새 시퀀스를 만든 뒤 타임라인을 연다. */
export async function setupFrames(page: Page, extra: string[] = []) {
  await importFiles(page, ['frames.mp4', ...extra]);
  await page.getByTestId('sequence-add').click();
  await tab(page, '타임라인');
  await expect(page.getByTestId('timeline')).toBeVisible();
}

/** 타임라인 배율(1프레임당 픽셀)과 스냅을 테스트하기 좋게 맞춘다. */
export async function timelineScale(page: Page, pxPerFrame: number, snap = false) {
  await page.getByTestId('timeline-zoom').fill(String(pxPerFrame));
  await page.getByTestId('timeline-zoom').press('Enter');
  const btn = page.getByTestId('timeline-snap');
  if ((await btn.getAttribute('aria-pressed')) !== String(snap)) await btn.click();
}

/** 타임라인 안 요소를 가로 가운데로 스크롤해 보이게 하고 위치를 돌려준다. */
export async function reveal(el: Locator) {
  await el.evaluate((e) => e.scrollIntoView({ block: 'nearest', inline: 'center' }));
  return (await el.boundingBox())!;
}

/** 요소 안 (fx, 가운데) 지점에서 dx 픽셀만큼 끈다. */
export async function dragBy(page: Page, el: Locator, dx: number, fx = 0.5, dy = 0) {
  const box = await reveal(el);
  const x = box.x + box.width * fx;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

/** 세 클립을 V1에 붙여 놓는다: [0,30)=원본 0~29, [30,60)=원본 60~89, [60,90)=원본 30~59 */
/** 자산을 마우스로 끌어 타임라인 요소의 왼쪽 끝에서 offsetX 픽셀 지점에 놓는다(타임라인은 맨 왼쪽으로 스크롤). */
export async function dropAsset(page: Page, assetName: string, targetTestId: string, offsetX: number) {
  await page.locator('.tl-scroll').evaluate((e) => { e.scrollLeft = 0; });
  const src = page.getByTestId('asset-item').filter({ hasText: assetName });
  await src.scrollIntoViewIfNeeded();
  const a = (await src.boundingBox())!;
  const t = (await page.getByTestId(targetTestId).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(t.x + offsetX - 1, t.y + t.height / 2, { steps: 6 });
  await page.mouse.move(t.x + offsetX + 0.5, t.y + t.height / 2, { steps: 2 });
  await page.mouse.up();
}

export async function threeClips(page: Page) {
  await setupFrames(page);
  await setSourceRange(page, 'frames.mp4', '00:00:00:00', '00:00:00:29');
  await page.getByTestId('source-overwrite').click();
  await setSourceRange(page, 'frames.mp4', '00:00:02:00', '00:00:02:29');
  await page.getByTestId('source-overwrite').click();
  await setSourceRange(page, 'frames.mp4', '00:00:01:00', '00:00:01:29');
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  await expect(page.getByTestId('timeline-clip')).toHaveCount(6); // 비디오 3 + 링크된 오디오 3
}
