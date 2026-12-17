import { expect, type Page } from '@playwright/test';

/** 앱을 열고 처음 뜨는 둘러보기를 닫는다. */
export async function openApp(page: Page, { keepTour = false } = {}) {
  await page.goto('/');
  await expect(page.getByTestId('app-ready')).toBeVisible({ timeout: 30_000 });
  if (!keepTour) {
    const skip = page.getByTestId('tour-skip');
    if (await skip.isVisible().catch(() => false)) await skip.click();
  }
}

/** 사용자처럼 "저장됨"을 확인한 뒤 새로고침한다. */
export async function reloadApp(page: Page) {
  await waitSaved(page);
  await page.reload();
  await expect(page.getByTestId('app-ready')).toBeVisible({ timeout: 30_000 });
}

export async function menu(page: Page, group: string, item: string) {
  await page.getByTestId(`menu-${group}`).click();
  await page.getByTestId(`menuitem-${item}`).click();
}

/** 자동 저장(디바운스)이 끝날 때까지 기다린다. */
export async function waitSaved(page: Page) {
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved', { timeout: 10_000 });
}
