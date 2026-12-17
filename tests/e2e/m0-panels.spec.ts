import { test, expect } from '@playwright/test';
import { openApp, reloadApp } from './helpers';

// K2 패널 도킹: 6개 이상을 도킹·분리·탭으로 옮긴다
test('K2 패널 6개 이상이 보이고 탭 이동·분리·최대화가 된다', async ({ page }) => {
  await openApp(page);
  const tabs = page.locator('.dv-tab');
  expect(await tabs.count()).toBeGreaterThanOrEqual(6);

  // 탭으로 옮기기: 작업 내역 탭을 프로그램 모니터 그룹 탭 줄로 끌어 놓는다
  const historyTab = page.locator('.dv-tab', { hasText: '작업 내역' });
  const programTab = page.locator('.dv-tab', { hasText: '프로그램 모니터' });
  await historyTab.dragTo(programTab);
  const groupOf = (name: string) =>
    page.locator('.dv-groupview', { has: page.locator('.dv-tab', { hasText: name }) });
  await expect(groupOf('작업 내역').locator('.dv-tab', { hasText: '프로그램 모니터' })).toHaveCount(1);

  // 분리: 효과 컨트롤 패널을 떠 있는 창으로 뺀다
  await page.locator('.dv-tab', { hasText: '효과 컨트롤' }).click();
  await page.getByTestId('panel-float-effectControls').click();
  await expect(page.locator('.dv-resize-container .dv-tab', { hasText: '효과 컨트롤' })).toHaveCount(1);

  // 최대화 후 해제
  await page.locator('.dv-tab', { hasText: '타임라인' }).click();
  await page.getByTestId('panel-maximize-timeline').click();
  await expect(page.getByTestId('app-ready')).toHaveAttribute('data-maximized', 'true');
  await page.getByTestId('panel-maximize-timeline').click();
  await expect(page.getByTestId('app-ready')).toHaveAttribute('data-maximized', 'false');

  // 새로고침 뒤에도 바뀐 배치가 남는다
  await reloadApp(page);
  await expect(groupOf('작업 내역').locator('.dv-tab', { hasText: '프로그램 모니터' })).toHaveCount(1);
  await expect(page.locator('.dv-resize-container .dv-tab', { hasText: '효과 컨트롤' })).toHaveCount(1);
});
