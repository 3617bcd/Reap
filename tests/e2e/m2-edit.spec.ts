import { test, expect } from '@playwright/test';
import { openApp, reloadApp } from './helpers';
import { asset, importFiles } from './media-helpers';
import { clipEl, clips, dragBy, dropAsset, programSrcFrame, reveal, setPlayhead, setSourceRange, setupFrames, tab, threeClips, timelineScale, triples } from './edit-helpers';

test.describe.configure({ timeout: 120_000 });

// 완료 기준: 소스 인·아웃 → 삽입·덮어쓰기
test('B1 소스 인·아웃으로 덮어쓰기·삽입하고 프로그램 모니터가 정확한 프레임을 그린다', async ({ page }) => {
  await openApp(page);
  await setupFrames(page);
  await setSourceRange(page, 'frames.mp4', '00:00:01:00', '00:00:01:29');
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 30, 30]]);
  expect(triples(await clips(page, 'A1'))).toEqual([[0, 30, 30]]);
  await expect(page.getByTestId('timeline-tc')).toHaveValue('00:00:01:00'); // 넣은 뒤 재생 헤드는 끝으로

  // 15프레임 지점에 10프레임(원본 0~9)을 삽입: 앞 15 | 새 10 | 뒤 15
  await setSourceRange(page, 'frames.mp4', '00:00:00:00', '00:00:00:09');
  await tab(page, '타임라인');
  await setPlayhead(page, '00:00:00:15');
  await page.getByTestId('source-insert').click();
  await tab(page, '타임라인');
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 15, 30], [15, 10, 0], [25, 15, 45]]);

  await setPlayhead(page, '00:00:00:20');
  expect(await programSrcFrame(page, 20)).toBe(5);
  await setPlayhead(page, '00:00:00:26');
  expect(await programSrcFrame(page, 26)).toBe(46);

  // 덮어쓰기는 길이를 바꾸지 않는다
  await setSourceRange(page, 'frames.mp4', '00:00:03:00', '00:00:03:04');
  await tab(page, '타임라인');
  await setPlayhead(page, '00:00:00:05');
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 5, 30], [5, 5, 90], [10, 5, 40], [15, 10, 0], [25, 15, 45]]);

  // 되돌리기 한 번에 덮어쓰기 하나
  await page.keyboard.press('Control+z');
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 15, 30], [15, 10, 0], [25, 15, 45]]);

  // 새로고침 뒤에도 남는다
  await reloadApp(page);
  await tab(page, '타임라인');
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 15, 30], [15, 10, 0], [25, 15, 45]]);
});

// 완료 기준: 리플·롤·슬립·슬라이드·자르기가 프레임 단위로 정확
test('B4·B5·L3 도구 다섯 가지가 프레임 단위로 정확하다', async ({ page }) => {
  await openApp(page);
  await threeClips(page);
  await timelineScale(page, 10);
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 30, 0], [30, 30, 60], [60, 30, 30]]);

  // 자르기(C): 12프레임 지점에서 가른다. 링크된 오디오도 같이
  await page.getByTestId('tool-razor').click();
  const c1 = clipEl(page, 'V1', 0);
  const b1 = await reveal(c1);
  await page.mouse.click(b1.x + 12 * 10 + 5, b1.y + b1.height / 2);
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 12, 0], [12, 18, 12], [30, 30, 60], [60, 30, 30]]);
  expect(triples(await clips(page, 'A1'))).toEqual([[0, 12, 0], [12, 18, 12], [30, 30, 60], [60, 30, 30]]);
  await page.keyboard.press('Control+z');

  // 리플(B): 두 번째 클립 끝을 5프레임 줄이면 세 번째가 당겨진다
  await page.getByTestId('tool-ripple').click();
  await dragBy(page, clipEl(page, 'V1', 30).getByTestId('clip-edge-out'), -50);
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 30, 0], [30, 25, 60], [55, 30, 30]]);
  await page.keyboard.press('Control+z');

  // 롤(N): 두 번째와 세 번째 사이 경계를 3프레임 앞으로
  await page.getByTestId('tool-roll').click();
  await dragBy(page, clipEl(page, 'V1', 30).getByTestId('clip-edge-out'), -30);
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 30, 0], [30, 27, 60], [57, 33, 27]]);
  await page.keyboard.press('Control+z');

  // 슬립(Y): 가운데 클립 내용을 8프레임 뒤로(원본 시작 60 → 68)
  await page.getByTestId('tool-slip').click();
  await dragBy(page, clipEl(page, 'V1', 30), 80);
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 30, 0], [30, 30, 68], [60, 30, 30]]);
  await setPlayhead(page, '00:00:01:00');
  expect(await programSrcFrame(page, 30)).toBe(68);
  await page.keyboard.press('Control+z');

  // 슬라이드(U): 가운데 클립을 4프레임 오른쪽으로. 내용은 그대로, 이웃이 맞춰진다
  await page.getByTestId('tool-slide').click();
  await dragBy(page, clipEl(page, 'V1', 30), 40);
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 34, 0], [34, 30, 60], [64, 26, 34]]);
  await setPlayhead(page, '00:00:02:04');
  expect(await programSrcFrame(page, 64)).toBe(34);

  // 작업 내역에 끌기 한 번 = 작업 한 개
  await page.keyboard.press('Control+z');
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 30, 0], [30, 30, 60], [60, 30, 30]]);
});

test('B3 타임라인: 트랙 추가·잠금·숨김, 확대, 스냅, 선택 도구 이동', async ({ page }) => {
  await openApp(page);
  await threeClips(page);
  await timelineScale(page, 10, true);

  await page.getByTestId('track-add-video').click();
  await expect(page.getByTestId('track-header')).toHaveCount(7);

  // 선택 도구로 끌어 V2로 옮긴다(스냅 켬: 재생 헤드·가장자리에 붙는다)
  await page.getByTestId('tool-select').click();
  await dragBy(page, clipEl(page, 'V1', 60), 6, 0.5, -48);
  const v2 = await clips(page, 'V2');
  expect(v2).toHaveLength(1);
  expect(v2[0].start).toBe(60); // 0.6프레임(반올림하면 1) 끌었지만 V1 클립 끝(60)에 붙는다

  // 잠근 트랙은 편집되지 않는다
  await page.locator('[data-testid="track-header"][data-track="V1"]').getByTestId('track-lock').click();
  await page.getByTestId('tool-razor').click();
  const box = await reveal(clipEl(page, 'V1', 0));
  await page.mouse.click(box.x + 55, box.y + box.height / 2);
  expect(await clips(page, 'V1')).toHaveLength(2);

  // 숨긴 트랙은 프로그램 모니터에 나오지 않는다
  await page.locator('[data-testid="track-header"][data-track="V2"]').getByTestId('track-hide').click();
  await setPlayhead(page, '00:00:02:10');
  const canvas = page.getByTestId('program-canvas');
  await expect(canvas).toHaveAttribute('data-layers', '0');
  await page.locator('[data-testid="track-header"][data-track="V2"]').getByTestId('track-hide').click();
  await expect(canvas).toHaveAttribute('data-layers', '1');

  // 확대·축소
  const w1 = (await clipEl(page, 'V1', 0).boundingBox())!.width;
  await page.getByTestId('timeline-zoom-in').click();
  const w2 = (await clipEl(page, 'V1', 0).boundingBox())!.width;
  expect(w2).toBeGreaterThan(w1);
});

// 완료 기준: 속도 50%·200%·역재생
test('B6 속도 50%·200%·역재생과 시간 리매핑', async ({ page }) => {
  await openApp(page);
  await threeClips(page);
  await timelineScale(page, 10);
  await page.getByTestId('tool-select').click();

  await clipEl(page, 'V1', 30).click();
  await tab(page, '효과 컨트롤');
  await page.getByTestId('speed-input').fill('50');
  await page.getByTestId('speed-ripple').check();
  await page.getByTestId('speed-apply').click();
  await tab(page, '타임라인');
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 30, 0], [30, 60, 60], [90, 30, 30]]);
  await setPlayhead(page, '00:00:01:05'); // 클립 안 5프레임 → 원본 60 + 2
  expect(await programSrcFrame(page, 35)).toBe(62);

  await clipEl(page, 'V1', 30).click();
  await tab(page, '효과 컨트롤');
  await page.getByTestId('speed-input').fill('200');
  await page.getByTestId('speed-ripple').check();
  await page.getByTestId('speed-apply').click();
  await tab(page, '타임라인');
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 30, 0], [30, 15, 60], [45, 30, 30]]);
  await setPlayhead(page, '00:00:01:05'); // 5프레임 → 원본 60 + 10
  expect(await programSrcFrame(page, 35)).toBe(70);

  // 역재생: 세 번째 클립(원본 30~59)의 첫 프레임은 59
  await clipEl(page, 'V1', 45).click();
  await tab(page, '효과 컨트롤');
  await page.getByTestId('speed-input').fill('100');
  await page.getByTestId('speed-reverse').check();
  await page.getByTestId('speed-apply').click();
  await tab(page, '타임라인');
  expect((await clips(page, 'V1'))[2].reverse).toBe(true);
  await setPlayhead(page, '00:00:01:15');
  expect(await programSrcFrame(page, 45)).toBe(59);
  await setPlayhead(page, '00:00:02:14');
  expect(await programSrcFrame(page, 74)).toBe(30);

  // 시간 리매핑(펜): 첫 클립 10프레임에 키를 넣고 뒤 구간을 200%로
  await page.getByTestId('tool-pen').click();
  const b = await reveal(clipEl(page, 'V1', 0));
  await page.mouse.click(b.x + 10 * 10 + 2, b.y + b.height / 2);
  await page.getByTestId('tool-select').click();
  await clipEl(page, 'V1', 0).click();
  await tab(page, '효과 컨트롤');
  await expect(page.getByTestId('remap-key')).toHaveCount(2);
  await page.getByTestId('remap-speed').nth(1).fill('200');
  await page.getByTestId('remap-speed').nth(1).press('Enter');
  await tab(page, '타임라인');
  await setPlayhead(page, '00:00:00:12');
  expect(await programSrcFrame(page, 12)).toBe(14);
});

// 완료 기준: 중첩 시퀀스
test('B7 시퀀스 설정과 중첩 시퀀스', async ({ page }) => {
  await openApp(page);
  await threeClips(page);
  await timelineScale(page, 10);
  await page.getByTestId('tool-select').click();

  await page.getByTestId('seq-settings').click();
  await page.getByTestId('seqset-name').fill('본편');
  await expect(page.getByTestId('seqset-fps')).toBeDisabled(); // 클립이 있으면 프레임레이트는 못 바꾼다
  await page.getByTestId('seqset-save').click();
  await expect(page.getByTestId('timeline-tab').first()).toContainText('본편');

  // 앞 두 클립을 골라 중첩
  await clipEl(page, 'V1', 0).click();
  await clipEl(page, 'V1', 30).click({ modifiers: ['Shift'] });
  await page.getByTestId('menu-clip').click();
  await page.getByTestId('menuitem-nest').click();
  const v1 = await clips(page, 'V1');
  expect(v1.map((c) => [c.start, c.duration, c.source])).toEqual([[0, 60, 'sequence'], [60, 30, 'asset']]);
  await expect(page.getByTestId('sequence-item')).toHaveCount(2);

  // 중첩 클립 안 프레임도 정확하다
  await setPlayhead(page, '00:00:01:10');
  expect(await programSrcFrame(page, 40)).toBe(70);

  // 두 번 누르면 안쪽 시퀀스를 연다
  await clipEl(page, 'V1', 0).dblclick();
  await expect(page.getByTestId('timeline-tab')).toHaveCount(2);
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 30, 0], [30, 30, 60]]);
});

// 완료 기준: 9:16 시퀀스
test('L2 세로 9:16 시퀀스와 안전 영역, 세로 사본', async ({ page }) => {
  await openApp(page);
  await threeClips(page);
  await page.getByTestId('seq-vertical-copy').click();
  await expect(page.getByTestId('sequence-item')).toHaveCount(2);
  await expect(page.getByTestId('timeline-tab')).toHaveCount(2);
  const canvas = page.getByTestId('program-canvas');
  await expect(canvas).toHaveAttribute('data-size', '1080x1920');
  expect(triples(await clips(page, 'V1'))).toEqual([[0, 30, 0], [30, 30, 60], [60, 30, 30]]);
  // 세로 사본은 화면을 꽉 채우도록 확대한다(가로 영상의 위아래 검은 띠 없음)
  await setPlayhead(page, '00:00:00:10');
  expect(await programSrcFrame(page, 10, 0.1)).toBe(10);
  await page.getByTestId('program-safe').click();
  await expect(page.getByTestId('safe-area')).toBeVisible();

  // 새 시퀀스를 세로 프리셋으로
  await page.getByTestId('seq-settings').click();
  await expect(page.getByTestId('seqset-height')).toHaveValue('1920');
});

test('B11·B13·B14 시퀀스 인덱스, 원본 비교, 선택 순서로 시퀀스 만들기', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['frames.mp4', 'clip.webm', 'still.png']);
  // 고른 순서: still → frames → webm
  await asset(page, 'still.png').click();
  await asset(page, 'frames.mp4').click({ modifiers: ['Control'] });
  await asset(page, 'clip.webm').click({ modifiers: ['Control'] });
  await page.getByTestId('sequence-from-selection').click();
  await tab(page, '타임라인');
  const v1 = await clips(page, 'V1');
  expect(v1.map((c) => c.name)).toEqual(['still.png', 'frames.mp4', 'clip.webm']);
  expect(v1[1].start).toBe(v1[0].duration);
  expect(v1[2].start).toBe(v1[0].duration + 120);

  // B11 시퀀스 인덱스: 목록에서 고르면 재생 헤드가 그 클립으로
  await tab(page, '시퀀스 인덱스');
  await expect(page.getByTestId('seqindex-item')).toHaveCount(5); // 비디오 3 + 오디오 2(frames, webm)
  await page.getByTestId('seqindex-filter').fill('frames');
  await expect(page.getByTestId('seqindex-item')).toHaveCount(2);
  await page.getByTestId('seqindex-item').first().click();
  await expect(page.getByTestId('timeline-tc')).toHaveValue(/00:00:0\d:\d\d/);
  const tcVal = await page.getByTestId('timeline-tc').inputValue();
  expect(tcVal).not.toBe('00:00:00:00');

  // B13 원본 비교: 편집본 옆에 같은 원본 프레임을 띄운다
  await tab(page, '타임라인');
  await setPlayhead(page, '00:00:05:10');
  await page.getByTestId('program-compare').click();
  await expect(page.getByTestId('compare-canvas')).toBeVisible();
  await expect(page.getByTestId('compare-canvas')).toHaveAttribute('data-src-frame', /\d+/);
});

test('B12 자동 트랙 생성 설정', async ({ page }) => {
  await openApp(page);
  await setupFrames(page);
  await expect(page.locator('[data-testid="track-header"][data-kind="video"]')).toHaveCount(3);
  // 맨 위 빈 자리에 놓으면 새 트랙이 생긴다
  await dropAsset(page, 'frames.mp4', 'track-new-video', 20); // 배율 4 → 5프레임 지점
  await expect(page.locator('[data-testid="track-header"][data-kind="video"]')).toHaveCount(4);
  expect(triples(await clips(page, 'V4'))).toEqual([[5, 120, 0]]);

  // 설정을 끄면 맨 위 트랙에 놓는다
  await page.keyboard.press('Control+,');
  await page.getByTestId('prefs-tab-timeline').click();
  await page.getByTestId('pref-auto-tracks').uncheck();
  await page.keyboard.press('Escape');
  await page.getByTestId('timeline-zoom').fill('1');
  await page.getByTestId('timeline-zoom').press('Enter');
  await dropAsset(page, 'frames.mp4', 'track-new-video', 200); // 배율 1 → 200프레임 지점
  await expect(page.locator('[data-testid="track-header"][data-kind="video"]')).toHaveCount(4);
  expect(triples(await clips(page, 'V4'))).toEqual([[5, 120, 0], [200, 120, 0]]);
});

test('E12 변형: 위치·크기·회전·자르기·기준점', async ({ page }) => {
  await openApp(page);
  await threeClips(page);
  await page.getByTestId('tool-select').click();
  await clipEl(page, 'V1', 0).click();
  await setPlayhead(page, '00:00:00:05');
  await tab(page, '효과 컨트롤');
  // 50%로 줄이면 가장자리는 검은 바탕
  await page.getByTestId('ec-scale').fill('50');
  await page.getByTestId('ec-scale').press('Enter');
  const canvas = page.getByTestId('program-canvas');
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  const corner = async () => canvas.evaluate((c: HTMLCanvasElement) => Array.from(c.getContext('2d')!.getImageData(4, 4, 1, 1).data.slice(0, 3)));
  await expect.poll(corner).toEqual([0, 0, 0]);
  expect(await programSrcFrame(page, 5)).toBe(5);
  // 왼쪽 위로 옮기면 가운데가 비고 모서리에 그림이 온다
  await page.getByTestId('ec-x').fill('-480');
  await page.getByTestId('ec-x').press('Enter');
  await page.getByTestId('ec-y').fill('-270');
  await page.getByTestId('ec-y').press('Enter');
  await expect.poll(corner).not.toEqual([0, 0, 0]);
  await page.getByTestId('ec-rotation').fill('90');
  await page.getByTestId('ec-rotation').press('Enter');
  await page.getByTestId('ec-crop-l').fill('20');
  await page.getByTestId('ec-crop-l').press('Enter');
  await page.getByTestId('ec-anchor-x').fill('0');
  await page.getByTestId('ec-anchor-x').press('Enter');
  await page.getByTestId('ec-reset').click();
  await expect(page.getByTestId('ec-scale')).toHaveValue('100');
  await expect.poll(corner).not.toEqual([0, 0, 0]);
});
