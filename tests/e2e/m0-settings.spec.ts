import { test, expect } from '@playwright/test';
import { openApp, reloadApp, menu, waitSaved } from './helpers';

// K3 단축키 재지정이 저장된다
test('K3 단축키 재지정·저장·프리셋', async ({ page }) => {
  await openApp(page);
  await menu(page, 'edit', 'openShortcuts');
  await page.getByTestId('shortcut-edit-newBin').click();
  await page.keyboard.press('Alt+KeyB');
  await expect(page.getByTestId('shortcut-keys-newBin')).toHaveText('Alt+B');
  await page.getByTestId('dialog-close').click();

  await reloadApp(page);
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Alt+KeyB');
  await expect(page.getByTestId('bin-item')).toHaveCount(1);

  // 충돌: 이미 쓰는 키를 주면 경고가 뜨고 바뀌지 않는다
  await menu(page, 'edit', 'openShortcuts');
  await page.getByTestId('shortcut-edit-newSequence').click();
  await page.keyboard.press('Alt+KeyB');
  await expect(page.getByTestId('shortcut-conflict')).toBeVisible();
  await expect(page.getByTestId('shortcut-keys-newBin')).toHaveText('Alt+B');

  // 프리셋 전환
  await page.getByTestId('shortcut-preset').selectOption('alt');
  await expect(page.getByTestId('shortcut-keys-newBin')).not.toHaveText('Alt+B');
});

// K4 환경설정이 저장된다
test('K4 환경설정 저장', async ({ page }) => {
  await openApp(page);
  await menu(page, 'edit', 'openPrefs');
  await page.getByTestId('prefs-tab-appearance').click();
  await page.getByTestId('pref-theme').selectOption('light');
  await page.getByTestId('prefs-tab-autosave').click();
  await page.getByTestId('pref-autosave-interval').fill('3');
  await page.getByTestId('dialog-close').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await reloadApp(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await menu(page, 'edit', 'openPrefs');
  await page.getByTestId('prefs-tab-autosave').click();
  await expect(page.getByTestId('pref-autosave-interval')).toHaveValue('3');
});

// K5 자동 저장 버전 복원
test('K5 버전 저장·복원', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('bin-add').click();
  await waitSaved(page);
  await menu(page, 'file', 'openVersions');
  await page.getByTestId('version-save-now').click();
  await expect(page.getByTestId('version-item')).toHaveCount(1);
  await page.getByTestId('dialog-close').click();

  await page.getByTestId('bin-add').click();
  await page.getByTestId('bin-add').click();
  await expect(page.getByTestId('bin-item')).toHaveCount(3);

  await menu(page, 'file', 'openVersions');
  await page.getByTestId('version-item').first().getByRole('button', { name: '복원' }).click();
  await expect(page.getByTestId('bin-item')).toHaveCount(1);
  // 복원도 되돌릴 수 있다
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('bin-item')).toHaveCount(3);
});

// K10 앱 안 둘러보기
test('K10 첫 실행 둘러보기·다시 보기', async ({ page }) => {
  await openApp(page, { keepTour: true });
  await expect(page.getByTestId('tour')).toBeVisible();
  await page.getByTestId('tour-next').click();
  await expect(page.getByTestId('tour-step')).toHaveText(/2 \//);
  await page.getByTestId('tour-skip').click();
  await expect(page.getByTestId('tour')).toHaveCount(0);

  await reloadApp(page);
  await expect(page.getByTestId('tour')).toHaveCount(0);
  await menu(page, 'help', 'openTour');
  await expect(page.getByTestId('tour')).toBeVisible();
});
