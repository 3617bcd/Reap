import { test, expect } from '@playwright/test';
import { openApp } from './helpers';
import { importFiles } from './media-helpers';
import { clips, setPlayhead, setSourceRange, tab } from './edit-helpers';

test.describe.configure({ timeout: 180_000 });

/**
 * 완료 기준: 비디오 3트랙·오디오 3트랙 재생 시 1080p30 끊김 없음.
 * 기준 PC가 아닌 테스트 환경(헤드리스·소프트웨어 디코딩)에서도 돌도록 표시 품질 1/2로 재고,
 * 떨어뜨린 프레임 비율을 기록한다. 판정은 2% 이하.
 */
test('B2 1080p30 비디오 3트랙·오디오 3트랙 재생', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['hd1080.mp4']);
  await page.getByTestId('sequence-add').click();
  await tab(page, '타임라인');
  for (const [v, a] of [['V1', 'A1'], ['V2', 'A2'], ['V3', 'A3']]) {
    await page.locator(`[data-testid="track-header"][data-track="${v}"]`).getByTestId('track-target').click();
    await page.locator(`[data-testid="track-header"][data-track="${a}"]`).getByTestId('track-target').click();
    await setSourceRange(page, 'hd1080.mp4', '00:00:00:00', '00:00:05:29');
    await tab(page, '타임라인');
    await setPlayhead(page, '00:00:00:00');
    await page.getByTestId('source-overwrite').click();
    await tab(page, '타임라인');
  }
  for (const t of ['V1', 'V2', 'V3', 'A1', 'A2', 'A3']) expect(await clips(page, t)).toHaveLength(1);

  await setPlayhead(page, '00:00:00:00');
  await page.getByTestId('program-quality').selectOption('2');
  const canvas = page.getByTestId('program-canvas');
  await expect(canvas).toHaveAttribute('data-size', '960x540');
  await expect(canvas).toHaveAttribute('data-layers', '3');

  await page.getByTestId('program-play').click();
  await expect(page.getByTestId('program-stats')).toHaveAttribute('data-audio', '3');
  await page.waitForTimeout(4500);
  await page.getByTestId('program-play').click();
  const stats = page.getByTestId('program-stats');
  const rendered = Number(await stats.getAttribute('data-rendered'));
  const dropped = Number(await stats.getAttribute('data-dropped'));
  console.log(`[B2] 1080p30 3V+3A 1/2 품질: 그린 프레임 ${rendered}, 떨어뜨린 프레임 ${dropped}`);
  expect(rendered).toBeGreaterThan(100);
  expect(dropped / (rendered + dropped)).toBeLessThanOrEqual(0.02);

  // 표시 품질 1/4
  await page.getByTestId('program-quality').selectOption('4');
  await expect(canvas).toHaveAttribute('data-size', '480x270');

  // 기록용: 전체 품질(1/1) 수치. 테스트 환경 성능에 따라 달라서 판정하지 않는다
  await page.getByTestId('program-quality').selectOption('1');
  await setPlayhead(page, '00:00:00:00');
  await expect(canvas).toHaveAttribute('data-size', '1920x1080');
  await page.getByTestId('program-play').click();
  await page.waitForTimeout(4500);
  await page.getByTestId('program-play').click();
  console.log(`[B2] 1080p30 3V+3A 전체 품질: 그린 프레임 ${await stats.getAttribute('data-rendered')}, 떨어뜨린 프레임 ${await stats.getAttribute('data-dropped')}`);
});
