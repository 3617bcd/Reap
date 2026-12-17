import { test, expect } from '@playwright/test';
import { openApp, reloadApp } from './helpers';

// K1 워크스페이스: 편집·조립·오디오 3개를 저장·전환·초기화
test('K1 워크스페이스 3개 전환·배치 저장·초기화', async ({ page }) => {
  await openApp(page);
  for (const id of ['edit', 'assembly', 'audio']) {
    await expect(page.getByTestId(`ws-tab-${id}`)).toBeVisible();
  }
  await expect(page.getByTestId('ws-tab-edit')).toHaveAttribute('aria-pressed', 'true');

  // 조립으로 전환하면 배치가 바뀐다
  await page.getByTestId('ws-tab-assembly').click();
  await expect(page.getByTestId('ws-tab-assembly')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('app-ready')).toHaveAttribute('data-workspace', 'assembly');

  // 조립에서 패널 하나를 분리하고 다른 워크스페이스를 다녀온다
  await page.locator('.dv-tab', { hasText: '작업 내역' }).click();
  await page.getByTestId('panel-float-history').click();
  await expect(page.locator('.dv-resize-container .dv-tab', { hasText: '작업 내역' })).toHaveCount(1);
  await page.getByTestId('ws-tab-audio').click();
  await expect(page.locator('.dv-resize-container')).toHaveCount(0);
  await page.getByTestId('ws-tab-assembly').click();
  await expect(page.locator('.dv-resize-container .dv-tab', { hasText: '작업 내역' })).toHaveCount(1);

  // 새로고침해도 현재 워크스페이스와 그 배치가 남는다
  await reloadApp(page);
  await expect(page.getByTestId('ws-tab-assembly')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.dv-resize-container .dv-tab', { hasText: '작업 내역' })).toHaveCount(1);

  // 초기화하면 기본 배치로 돌아간다
  await page.getByTestId('ws-reset').click();
  await expect(page.locator('.dv-resize-container')).toHaveCount(0);
});

test('K1 현재 배치를 새 워크스페이스로 저장', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('ws-save-as').click();
  await page.getByTestId('ws-name-input').fill('내 배치');
  await page.getByTestId('ws-name-ok').click();
  await expect(page.getByRole('button', { name: '내 배치' })).toHaveAttribute('aria-pressed', 'true');
  await reloadApp(page);
  await expect(page.getByRole('button', { name: '내 배치' })).toBeVisible();
});
