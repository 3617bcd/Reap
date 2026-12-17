import { test, expect } from '@playwright/test';
import { openApp, reloadApp, menu, waitSaved } from './helpers';

// A1 프로젝트 관리 + 새로고침 뒤 복원
test('A1 새로고침 뒤 프로젝트가 복원된다', async ({ page }) => {
  await openApp(page);
  const name = page.getByTestId('project-name');
  await name.fill('인터뷰 편집');
  await name.press('Enter');
  await page.getByTestId('bin-add').click();
  await page.getByTestId('bin-add').click();
  await page.getByTestId('sequence-add').click();
  await waitSaved(page);

  await reloadApp(page);
  await expect(page.getByTestId('project-name')).toHaveValue('인터뷰 편집');
  await expect(page.getByTestId('bin-item')).toHaveCount(2);
  await expect(page.getByTestId('sequence-item')).toHaveCount(1);
});

test('A1 새 프로젝트·열기·복사본', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('project-name').fill('첫 프로젝트');
  await page.getByTestId('project-name').press('Enter');
  await page.getByTestId('bin-add').click();
  await waitSaved(page);

  await menu(page, 'file', 'duplicateProject');
  await expect(page.getByTestId('project-name')).toHaveValue('첫 프로젝트 사본');
  await expect(page.getByTestId('bin-item')).toHaveCount(1);

  await menu(page, 'file', 'newProject');
  await page.getByTestId('new-project-name').fill('둘째 프로젝트');
  await page.getByTestId('new-project-ok').click();
  await expect(page.getByTestId('project-name')).toHaveValue('둘째 프로젝트');
  await expect(page.getByTestId('bin-item')).toHaveCount(0);
  await waitSaved(page);

  await menu(page, 'file', 'openProject');
  await expect(page.getByTestId('project-list-item')).toHaveCount(3);
  await page.getByTestId('project-list-item').filter({ hasText: '첫 프로젝트' }).filter({ hasNotText: '사본' }).getByRole('button', { name: '열기' }).click();
  await expect(page.getByTestId('project-name')).toHaveValue('첫 프로젝트');
  await reloadApp(page);
  await expect(page.getByTestId('project-name')).toHaveValue('첫 프로젝트');
});

test('A1 아카이브 내보내기·가져오기 왕복', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('project-name').fill('보관용');
  await page.getByTestId('project-name').press('Enter');
  await page.getByTestId('bin-add').click();
  await waitSaved(page);
  const download = page.waitForEvent('download');
  await menu(page, 'file', 'exportArchive');
  const file = await (await download).path();

  await menu(page, 'file', 'newProject');
  await page.getByTestId('new-project-name').fill('다른 것');
  await page.getByTestId('new-project-ok').click();

  await menu(page, 'file', 'importArchive');
  await page.getByTestId('archive-input').setInputFiles(file!);
  await expect(page.getByTestId('project-name')).toHaveValue('보관용 (가져옴)');
  await expect(page.getByTestId('bin-item')).toHaveCount(1);
});
