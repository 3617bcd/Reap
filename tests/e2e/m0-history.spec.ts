import { test, expect } from '@playwright/test';
import { openApp } from './helpers';

// B10 명령 100회 되돌리기·다시 하기 + 작업 내역 패널
test('B10 명령 100회 되돌리기·다시 하기', async ({ page }) => {
  await openApp(page);
  const add = page.getByTestId('bin-add');
  for (let i = 0; i < 100; i++) await add.click();
  await expect(page.getByTestId('bin-item')).toHaveCount(100);
  await expect(page.getByTestId('history-entry')).toHaveCount(100);

  await page.locator('body').click({ position: { x: 5, y: 5 } });
  for (let i = 0; i < 100; i++) await page.keyboard.press('Control+z');
  await expect(page.getByTestId('bin-item')).toHaveCount(0);

  for (let i = 0; i < 100; i++) await page.keyboard.press('Control+Shift+z');
  await expect(page.getByTestId('bin-item')).toHaveCount(100);

  // 작업 내역에서 50번째 항목을 누르면 그 시점으로 간다
  await page.locator('.dv-tab', { hasText: '작업 내역' }).click();
  await page.getByTestId('history-entry').nth(49).click();
  await expect(page.getByTestId('bin-item')).toHaveCount(50);
});
