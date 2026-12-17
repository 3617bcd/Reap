import { test, expect, type Page } from '@playwright/test';
import { openApp } from './helpers';
import { FIX } from './media-helpers';

/**
 * K6 완료 기준: 키보드만으로 편집 흐름을 끝까지 간다(마우스를 쓰지 않는다).
 * 가져오기(파일 고르기 창은 운영체제 창이라 파일만 넘긴다) → 패널 이동(F6) → 미디어 고르기(화살표) → 소스 인·아웃 →
 * 타임라인에 넣기 → 재생 헤드 옮기기 → 자르기 → 클립 고르기 → 지우기 → 되돌리기 → 메뉴 막대 → 내보내기 대화상자.
 * 화면 읽기 프로그램용: 목록·클립 이름표, 명령마다 알림(aria-live).
 */
const activePanel = (page: Page) => page.evaluate(() => document.activeElement?.closest('[data-panel]')?.getAttribute('data-panel') ?? null);

async function focusPanel(page: Page, id: string) {
  for (let i = 0; i < 12; i++) {
    if ((await activePanel(page)) === id) return;
    await page.keyboard.press('F6');
    // F6은 다음 그리기 때 초점을 옮긴다. 옮겨진 것을 보고 다음 키를 누른다(사람 손 속도)
    await page.waitForTimeout(150);
  }
  throw new Error(`${id} 패널로 가지 못함`);
}

const project = (page: Page) => page.evaluate(() => (window as unknown as { __reaProject: () => { assets: { name: string; inFrame?: number; outFrame?: number }[]; sequences: { clips: { start: number; duration: number; trackId: string }[]; tracks: { id: string; name: string }[] }[] } }).__reaProject());
const v1 = async (page: Page) => {
  const p = await project(page);
  const s = p.sequences[p.sequences.length - 1];
  const t = s?.tracks.find((x) => x.name === 'V1');
  return (s?.clips ?? []).filter((c) => c.trackId === t?.id).map((c) => [c.start, c.duration]).sort((a, b) => a[0] - b[0]);
};
const live = (page: Page) => page.getByTestId('a11y-live');

test('K6 키보드만으로 편집 흐름 완주', async ({ page }) => {
  test.setTimeout(90_000);
  // 시험 브라우저는 파일 접근 API 창을 넘겨받지 못해, 같은 단축키가 여는 파일 입력 창 쪽으로 보낸다
  await page.addInitScript(() => { (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker = undefined; });
  await openApp(page);
  // 1) 가져오기: 단축키로 파일 고르기 창
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+i');
  await (await chooser).setFiles([FIX('frames.mp4')]);
  await expect(page.getByTestId('import-busy')).toHaveCount(0, { timeout: 30_000 });

  // 2) F6으로 프로젝트 패널 → 화살표로 미디어 고르기(목록·이름표)
  await focusPanel(page, 'project');
  const list = page.getByRole('listbox', { name: '미디어' });
  await expect(list).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option', { name: /frames\.mp4/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');

  // 3) 소스 모니터: 한 프레임씩 옮겨 인(10)·아웃(39)
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('i');
  for (let i = 0; i < 29; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('o');
  await expect.poll(async () => { const a = (await project(page)).assets[0]; return [a.inFrame, a.outFrame]; }).toEqual([10, 39]);

  // 4) 타임라인에 넣기(쉼표) → 새 시퀀스가 생기고 30프레임 클립
  await page.keyboard.press(',');
  await expect.poll(() => v1(page)).toEqual([[0, 30]]);
  await expect(live(page)).toContainText('삽입');

  // 5) F6으로 타임라인 → 처음으로 → 12프레임 앞으로 → 자르기
  await focusPanel(page, 'timeline');
  await page.keyboard.press('Home');
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('timeline-playhead')).toHaveAttribute('data-frame', '12');
  await page.keyboard.press('Control+k');
  await expect.poll(() => v1(page)).toEqual([[0, 12], [12, 18]]);
  await expect(live(page)).toContainText('자르기');

  // 6) 재생 헤드 아래 클립 고르기(D) → 한 프레임 오른쪽으로 옮기기(Alt+→) → 지우기 → 되돌리기
  await page.keyboard.press('d');
  await expect(live(page)).toContainText('고름');
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(() => v1(page)).toEqual([[0, 12], [13, 18]]);
  await page.keyboard.press('Delete');
  await expect.poll(() => v1(page)).toEqual([[0, 12]]);
  await page.keyboard.press('Control+z');
  await expect.poll(() => v1(page)).toEqual([[0, 12], [13, 18]]);
  await expect(live(page)).toContainText('되돌림');

  // 7) 편집점 사이 이동(위·아래)과 클립 사이 Tab·화살표(이름표)
  // 편집점: 0 · 12(왼쪽 끝) · 13(옮긴 오른쪽 시작) · 31. 재생 헤드는 12
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('timeline-playhead')).toHaveAttribute('data-frame', '13');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('timeline-playhead')).toHaveAttribute('data-frame', '31');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('timeline-playhead')).toHaveAttribute('data-frame', '12');
  const clip = page.getByRole('button', { name: /^V1 frames\.mp4, 00:00:00:00부터/ });
  await clip.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /^V1 frames\.mp4, 00:00:00:13부터/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^V1 frames\.mp4, 00:00:00:13부터/ })).toHaveAttribute('aria-pressed', 'true');

  // 8) 메뉴 막대(F10): 오른쪽으로 옮기고 아래로 열어 항목, Esc로 닫기
  await page.keyboard.press('F10');
  await expect(page.getByTestId('menu-file')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('menu-edit')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menu', { name: '편집' })).toBeVisible();
  await expect(page.getByTestId('menuitem-undo')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page.getByTestId('menu-edit')).toBeFocused();

  // 9) 내보내기 대화상자: 열면 안으로 초점, Tab은 안에서만 돌고, Esc로 닫으면 연 자리로
  await page.keyboard.press('Control+m');
  const dlg = page.getByRole('dialog', { name: '미디어 내보내기' });
  await expect(dlg).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
  for (let i = 0; i < 30; i++) await page.keyboard.press('Tab');
  expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
});

test('K6 화면 읽기 프로그램용 이름표·역할', async ({ page }) => {
  await openApp(page);
  await expect(page.getByRole('menubar', { name: '메뉴' })).toBeVisible();
  await expect(page.getByRole('listbox', { name: '미디어' })).toBeVisible();
  await expect(page.getByTestId('a11y-live')).toHaveAttribute('aria-live', 'polite');
  // 단축키 목록에 새 키보드 동작이 있다
  await page.keyboard.press('Control+Alt+k');
  await expect(page.getByRole('dialog')).toContainText('다음 패널로 포커스');
  await expect(page.getByRole('dialog')).toContainText('재생 헤드 아래 클립 고르기');
});
