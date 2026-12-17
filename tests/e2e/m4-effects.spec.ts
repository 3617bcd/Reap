import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { menu, openApp, reloadApp } from './helpers';
import { importFiles } from './media-helpers';
import { clipEl, setPlayhead, setSourceRange, tab } from './edit-helpers';
import { openExport, saveDownload } from './export-helpers';
import { expectPx, placeStill, playFor, programHash, tabExact, tc } from './fx-helpers';
import { EFFECTS } from '../../src/model/effects';

test.describe.configure({ timeout: 600_000 });

/**
 * 완료 기준: 효과 20개 이상 실시간.
 * 효과 30개를 하나씩 1080p30 클립에 적용해 화면이 바뀌는지 보고, 표시 품질 1/2로 2초 재생해
 * 떨어뜨린 프레임 비율을 잰다(M2 재생 기준과 같은 2% 이하). 지우면 원래 화면으로 돌아온다.
 */
test('E1·E5 효과 30개: 적용·화면 변화·실시간 재생·지우기', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['hd1080.mp4']);
  await page.getByTestId('sequence-add').click();
  await tab(page, '타임라인');
  await setSourceRange(page, 'hd1080.mp4', '00:00:00:00', '00:00:05:29');
  await tab(page, '타임라인');
  await setPlayhead(page, '00:00:00:00');
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  await clipEl(page, 'V1', 0).click();
  await page.getByTestId('program-quality').selectOption('2');
  await setPlayhead(page, '00:00:01:00');
  const base = await programHash(page);
  // 기준: 효과 없이 한 번 재생(디코더 예열 겸). 첫 재생의 예열 손실이 첫 효과 수치에 섞이지 않게
  await setPlayhead(page, '00:00:00:00');
  const plain = await playFor(page, 2000);
  console.log(`[E5] 효과 없음 2초 재생: 그린 ${plain.rendered} · 떨어뜨린 ${plain.dropped}`);
  await tabExact(page, '효과 컨트롤');
  await tabExact(page, '효과');
  expect(await page.getByTestId('fx-item').count()).toBeGreaterThanOrEqual(20);

  const results: string[] = [];
  let realtime = 0;
  for (const e of EFFECTS) {
    await page.getByTestId(`fx-apply-${e.id}`).click();
    await expect(page.getByTestId('clip-fx-badge')).toHaveCount(1);
    // 기본값이 "변화 없음"인 효과(밝기 0 등)도 있어 첫 매개변수를 범위의 1/4만큼 옮긴다(효과 컨트롤 입력으로)
    const p0 = e.params[0];
    if (!p0.choices) {
      const span = p0.max - p0.min;
      const v = p0.def + span / 4 <= p0.max ? p0.def + span / 4 : p0.def - span / 4;
      const input = page.getByTestId(`prop-input-fx0-${p0.key}`);
      await input.fill(String(Math.round(v * 100) / 100));
      await input.press('Enter');
    }
    await setPlayhead(page, '00:00:01:00');
    await expect.poll(() => programHash(page), { message: `${e.id} 화면 변화` }).not.toBe(base);
    await setPlayhead(page, '00:00:00:00');
    const st = await playFor(page, 2000);
    const ratio = st.dropped / Math.max(1, st.rendered + st.dropped);
    if (st.rendered > 40 && ratio <= 0.02) realtime++;
    results.push(`${e.id} ${st.rendered}/${st.dropped}`);
    await menu(page, 'clip', 'removeEffects');
    await expect(page.getByTestId('clip-fx-badge')).toHaveCount(0);
  }
  console.log(`[E5] 효과별 2초 재생(그린/떨어뜨린, 1/2 품질): ${results.join(' · ')}`);
  console.log(`[E5] 실시간(떨어뜨린 프레임 2% 이하) ${realtime}/${EFFECTS.length}`);
  expect(realtime).toBeGreaterThanOrEqual(20);
  await setPlayhead(page, '00:00:01:00');
  await expect.poll(() => programHash(page)).toBe(base);
});

/** 완료 기준: 키프레임 그래프(베지어) 편집 */
test('E2·E3 키프레임: 스톱워치·선형·베지어 손잡이 끌기·속도 그래프·복사·되돌리기·저장', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['blue.png']);
  await page.getByTestId('sequence-add').click();
  await placeStill(page, 'blue.png', 'V1', 0, 60);
  await clipEl(page, 'V1', 0).click();
  await tabExact(page, '효과 컨트롤');

  // 0프레임: 스톱워치를 켜면 지금 값(100)으로 키 하나
  await setPlayhead(page, tc(0));
  await page.getByTestId('kf-toggle-opacity').click();
  await expect(page.getByTestId('kf-toggle-opacity')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('kf-key')).toHaveCount(1);
  // 30프레임: 값을 바꾸면 키가 생긴다
  await setPlayhead(page, tc(30));
  await page.getByTestId('ec-opacity').fill('0');
  await page.getByTestId('ec-opacity').press('Enter');
  await expect(page.getByTestId('kf-key')).toHaveCount(2);
  await expect(page.getByTestId('clip-fx-badge')).toHaveCount(1);
  // 선형: 15프레임 = 50%
  await expectPx(page, 15, 0.5, 0.5, [0, 0, 128]);
  await expect(page.getByTestId('ec-opacity')).toHaveValue('50');

  // 첫 키를 베지어로: 기본 손잡이는 대칭이라 가운데는 그대로 50%
  await page.locator('[data-testid="kf-key"][data-t="0"]').click();
  await page.getByTestId('kf-bezier').click();
  await expect(page.locator('[data-testid="kf-key"][data-t="0"]')).toHaveAttribute('data-interp', 'bezier');
  await expect(page.getByTestId('ec-opacity')).toHaveValue('50');
  // 나가는 손잡이를 오른쪽 끝까지 끌면 천천히 출발한다(15프레임 값이 커진다)
  const h = page.locator('[data-testid="kf-handle-out"][data-t="0"]');
  await expect(h).toHaveCount(1);
  const hb = (await h.boundingBox())!;
  const kb = (await page.locator('[data-testid="kf-key"][data-t="30"]').boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(kb.x + kb.width / 2, hb.y + hb.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => Number(await page.getByTestId('ec-opacity').inputValue())).toBeGreaterThan(65);
  const eased = Number(await page.getByTestId('ec-opacity').inputValue());
  await expectPx(page, 15, 0.5, 0.5, [0, 0, Math.round((255 * eased) / 100)], 6);

  // 속도 그래프 보기
  await page.getByTestId('kf-mode-speed').click();
  await expect(page.getByTestId('kf-graph')).toHaveAttribute('data-mode', 'speed');
  await expect(page.locator('[data-testid="kf-graph"] polyline.speed')).toHaveCount(1);
  await page.getByTestId('kf-mode-value').click();

  // 복사·붙여넣기: 0프레임 키를 45프레임에
  await page.locator('[data-testid="kf-key"][data-t="0"]').click();
  await page.getByTestId('kf-copy').click();
  await setPlayhead(page, tc(45));
  await page.getByTestId('kf-paste').click();
  await expect(page.getByTestId('kf-key')).toHaveCount(3);
  await expect(page.locator('[data-testid="kf-key"][data-t="45"]')).toHaveAttribute('data-v', '100');
  // 키 끌기: 45프레임 키를 왼쪽으로(시각이 줄고 개수는 같다)
  const k45 = (await page.locator('[data-testid="kf-key"][data-t="45"]').boundingBox())!;
  await page.mouse.move(k45.x + k45.width / 2, k45.y + k45.height / 2);
  await page.mouse.down();
  await page.mouse.move(k45.x + k45.width / 2 - 40, k45.y + k45.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId('kf-key')).toHaveCount(3);
  await expect(page.locator('[data-testid="kf-key"][data-t="45"]')).toHaveCount(0);
  // 되돌리기 두 번 = 붙여넣기 전
  await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press('Control+Z');
  await page.keyboard.press('Control+Z');
  await expect(page.getByTestId('kf-key')).toHaveCount(2);

  // 저장 후 다시 열어도 키프레임이 남는다
  await reloadApp(page);
  await tab(page, '타임라인');
  await clipEl(page, 'V1', 0).click();
  await tabExact(page, '효과 컨트롤');
  await expect(page.getByTestId('kf-toggle-opacity')).toHaveAttribute('aria-pressed', 'true');
  await setPlayhead(page, tc(15));
  await expect(page.getByTestId('ec-opacity')).toHaveValue(String(eased));
});

/** E9 합성: 불투명도·혼합 모드·색 키 */
test('E9 불투명도·혼합 모드·색 키', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['red.png', 'blue.png', 'greenscreen.png']);
  await page.getByTestId('sequence-add').click();
  await placeStill(page, 'red.png', 'V1', 0, 30);
  await placeStill(page, 'blue.png', 'V2', 0, 30);
  await expectPx(page, 10, 0.5, 0.5, [0, 0, 255]);
  await clipEl(page, 'V2', 0).click();
  await tabExact(page, '효과 컨트롤');
  const blend = page.getByTestId('ec-blend');
  await blend.selectOption('screen');
  await expectPx(page, 10, 0.5, 0.5, [255, 0, 255]);
  await blend.selectOption('multiply');
  await expectPx(page, 10, 0.5, 0.5, [0, 0, 0]);
  await blend.selectOption('difference');
  await expectPx(page, 10, 0.5, 0.5, [255, 0, 255]);
  await blend.selectOption('normal');
  await page.getByTestId('ec-opacity').fill('50');
  await page.getByTestId('ec-opacity').press('Enter');
  await expectPx(page, 10, 0.5, 0.5, [128, 0, 128]);

  // 색 키: 초록 배경을 빼면 아래 트랙(빨강 위 반투명 파랑)이 보이고 가운데 흰 사각형은 남는다
  await placeStill(page, 'greenscreen.png', 'V3', 0, 30);
  await expectPx(page, 10, 0.1, 0.1, [0, 255, 0]);
  await clipEl(page, 'V3', 0).click();
  await tabExact(page, '효과');
  await page.getByTestId('fx-apply-chromaKey').click();
  await expectPx(page, 10, 0.1, 0.1, [128, 0, 128]);
  await expectPx(page, 10, 0.5, 0.5, [255, 255, 255]);
});

/** E4 전환: 기본 전환 일괄 적용, 한쪽 전환, 종류 바꾸기, 지우기, 끌어 놓기 */
test('E4 전환: 일괄 적용·가운데/한쪽·종류·지우기·끌어 놓기', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['red.png', 'blue.png']);
  await page.getByTestId('sequence-add').click();
  await placeStill(page, 'red.png', 'V1', 0, 60);
  await placeStill(page, 'blue.png', 'V1', 60, 60);
  await clipEl(page, 'V1', 0).click();
  await clipEl(page, 'V1', 60).click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+D');
  const trs = page.getByTestId('timeline-transition');
  await expect(trs).toHaveCount(3);
  const cut = page.locator('[data-testid="timeline-transition"][data-from="45"]');
  await expect(cut).toHaveAttribute('data-to', '75');
  await expect(page.locator('[data-testid="timeline-transition"][data-from="0"]')).toHaveAttribute('data-to', '30');
  await expect(page.locator('[data-testid="timeline-transition"][data-from="90"]')).toHaveAttribute('data-to', '120');
  // 편집점 가운데(60): 진행률 15.5/30 → 빨강·파랑 반쯤
  await expectPx(page, 60, 0.5, 0.5, [123, 0, 132], 8);
  // 한쪽 전환: 처음은 거의 검정에서, 끝은 거의 검정으로
  await expectPx(page, 0, 0.5, 0.5, [4, 0, 0], 6);
  await expectPx(page, 119, 0.5, 0.5, [0, 0, 4], 6);

  // 전환을 골라 종류를 닦아내기로: 왼쪽은 들어오는 파랑, 오른쪽은 나가는 빨강
  await cut.click();
  await tabExact(page, '효과 컨트롤');
  await expect(page.getByTestId('ec-transition')).toBeVisible();
  await page.getByTestId('tr-kind').selectOption('wipe');
  await expect(cut).toHaveAttribute('data-kind', 'wipe');
  await expectPx(page, 60, 0.1, 0.5, [0, 0, 255]);
  await expectPx(page, 60, 0.9, 0.5, [255, 0, 0]);
  // 길이 바꾸기
  await page.getByTestId('tr-duration').fill('10');
  await page.getByTestId('tr-duration').press('Enter');
  await expect(page.locator('[data-testid="timeline-transition"][data-from="55"]')).toHaveAttribute('data-to', '65');

  // Delete로 지우기
  await page.locator('[data-testid="timeline-transition"][data-from="55"]').click();
  await page.keyboard.press('Delete');
  await expect(trs).toHaveCount(2);
  await expect(page.getByTestId('timeline-clip')).toHaveCount(2);
  await expectPx(page, 60, 0.5, 0.5, [0, 0, 255]);

  // 효과 패널에서 끌어 편집점에 놓기
  await tabExact(page, '효과');
  const lane = page.locator('[data-testid="track-lane"][data-track="V1"]');
  const red = (await clipEl(page, 'V1', 0).boundingBox())!;
  const lb = (await lane.boundingBox())!;
  await page.locator('[data-testid="tr-item"][data-kind="dipBlack"]').dragTo(lane, { targetPosition: { x: red.x + red.width - lb.x - 3, y: lb.height / 2 } });
  await expect(trs).toHaveCount(3);
  await expect(page.locator('[data-testid="timeline-transition"][data-from="45"]')).toHaveAttribute('data-kind', 'dipBlack');
  await expectPx(page, 60, 0.5, 0.5, [0, 0, 8], 8);
});

/** E1 끌어 놓기·속성 복사/붙여넣기·저장, 내보내기에 효과가 그대로 들어간다 */
test('E1 효과 끌어 놓기·속성 복사·붙여넣기·저장·내보내기', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['red.png']);
  await page.getByTestId('sequence-add').click();
  await placeStill(page, 'red.png', 'V1', 0, 30);
  await placeStill(page, 'red.png', 'V1', 30, 30);
  await tabExact(page, '효과');
  await page.getByTestId('fx-search').fill('반전');
  await expect(page.getByTestId('fx-item')).toHaveCount(1);
  await page.locator('[data-testid="fx-item"][data-kind="invert"]').dragTo(clipEl(page, 'V1', 0));
  await expect(clipEl(page, 'V1', 0).getByTestId('clip-fx-badge')).toBeVisible();
  await expectPx(page, 10, 0.5, 0.5, [0, 255, 255]);
  await expectPx(page, 40, 0.5, 0.5, [255, 0, 0]);

  // 속성 복사 → 다른 클립에 붙여넣기
  await clipEl(page, 'V1', 0).click();
  await page.keyboard.press('Control+Alt+C');
  await clipEl(page, 'V1', 30).click();
  await page.keyboard.press('Control+Alt+V');
  await expect(clipEl(page, 'V1', 30).getByTestId('clip-fx-badge')).toBeVisible();
  await expectPx(page, 40, 0.5, 0.5, [0, 255, 255]);
  await tabExact(page, '효과 컨트롤');
  await expect(page.getByTestId('ec-effect')).toHaveCount(1);
  // 효과 끄기 → 원래 색
  await page.getByTestId('fx-on-0').uncheck();
  await expectPx(page, 40, 0.5, 0.5, [255, 0, 0]);
  await page.getByTestId('fx-on-0').check();

  // 내보내기(워커 인코딩)도 같은 합성기: 반전된 빨강 = 하늘색
  await openExport(page);
  await page.getByTestId('export-name').fill('m4-invert');
  const dl = page.waitForEvent('download', { timeout: 300_000 });
  await page.getByTestId('export-start').click();
  const file = await saveDownload(await dl);
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'select=eq(n\\,15),crop=2:2:960:540', '-vsync', '0', '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
  expect(Math.abs(rgb[0] - 0)).toBeLessThanOrEqual(12);
  expect(Math.abs(rgb[1] - 255)).toBeLessThanOrEqual(12);
  expect(Math.abs(rgb[2] - 255)).toBeLessThanOrEqual(12);

  // 저장 후 다시 열어도 효과가 남는다(파일 선택 창으로 가져온 원본은 새로고침 뒤 다시 연결해야 해서 화면은 보지 않는다)
  await reloadApp(page);
  await tab(page, '타임라인');
  await expect(page.getByTestId('clip-fx-badge')).toHaveCount(2);
  await clipEl(page, 'V1', 30).click();
  await tabExact(page, '효과 컨트롤');
  await expect(page.locator('[data-testid="ec-effect"][data-kind="invert"]')).toHaveCount(1);
});
