import { test, expect } from '@playwright/test';
import { openApp, reloadApp, waitSaved } from './helpers';
import { ALL_FORMATS, FIX, asset, importFiles, makeHugeMp4 } from './media-helpers';

test.describe.configure({ timeout: 90_000 });

// A2 가져오기: MP4(H.264)·MOV·WebM·MKV·MP3·WAV·PNG
test('A2 일곱 가지 형식을 가져와 정보를 읽는다', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ALL_FORMATS);
  await expect(page.getByTestId('asset-item')).toHaveCount(7);
  await expect(page.getByTestId('import-error')).toHaveCount(0);

  const mp4 = asset(page, 'clip-h264.mp4');
  await expect(mp4).toHaveAttribute('data-kind', 'video');
  await expect(mp4.getByTestId('asset-duration')).toHaveText('00:00:03:00');
  await expect(mp4.getByTestId('asset-format')).toContainText('640×360');
  await expect(mp4.getByTestId('asset-format')).toContainText('30fps');
  await expect(asset(page, 'clip.mov').getByTestId('asset-format')).toContainText('24fps');
  await expect(asset(page, 'clip.webm').getByTestId('asset-format')).toContainText('25fps');
  await expect(asset(page, 'clip.mkv')).toHaveAttribute('data-kind', 'video');
  await expect(asset(page, 'tone.mp3')).toHaveAttribute('data-kind', 'audio');
  await expect(asset(page, 'tone.wav')).toHaveAttribute('data-kind', 'audio');
  await expect(asset(page, 'still.png')).toHaveAttribute('data-kind', 'image');

  // 가져오기는 명령 1개라 한 번에 되돌린다
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('asset-item')).toHaveCount(0);
});

// A2 복사 없이 참조: 1GB 파일을 브라우저 저장소에 복사하지 않는다
test('A2 1GB 파일을 복사 없이 참조한다', async ({ page }) => {
  const huge = makeHugeMp4();
  await openApp(page);
  const before = await page.evaluate(async () => (await navigator.storage.estimate()).usage ?? 0);
  await page.getByTestId('media-input').setInputFiles(huge);
  await expect(page.getByTestId('import-busy')).toHaveCount(0, { timeout: 30_000 });
  const item = asset(page, 'rea-huge-1gb.mp4');
  await expect(item).toHaveAttribute('data-kind', 'video');
  await expect(item.getByTestId('asset-size')).toHaveText(/1\.0 GB/);
  await waitSaved(page);
  const after = await page.evaluate(async () => (await navigator.storage.estimate()).usage ?? 0);
  expect(after - before).toBeLessThan(50 * 1024 * 1024);

  // 새로고침하면 참조가 끊긴 상태로 남고, 같은 파일로 다시 연결한다
  await reloadApp(page);
  await expect(asset(page, 'rea-huge-1gb.mp4')).toHaveAttribute('data-status', 'offline');
  await asset(page, 'rea-huge-1gb.mp4').click();
  await page.getByTestId('relink-input').setInputFiles(huge);
  await expect(asset(page, 'rea-huge-1gb.mp4')).toHaveAttribute('data-status', 'online');
});

// A2 폴더 가져오기: 폴더 구조대로 빈을 만들고, 미디어가 아닌 파일은 건너뛴다
// (테스트 도구의 폴더 업로드가 한글 경로 파일을 0바이트로 넘기는 문제가 있어 고정 자료 폴더는 영문 이름을 쓴다)
test('A2 폴더를 가져오면 빈이 생긴다', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('folder-input').setInputFiles(FIX('media-folder'));
  await expect(page.getByTestId('import-busy')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('import-error')).toHaveCount(1);
  await expect(page.getByTestId('import-error')).toContainText('readme.txt');
  await page.getByTestId('bin-item').filter({ hasText: 'media-folder' }).dblclick();
  await page.getByTestId('bin-item').filter({ hasText: 'interview' }).dblclick();
  await expect(page.getByTestId('asset-item')).toHaveCount(2);
});

// A4 빈·레이블·정렬·필터
test('A4 빈으로 옮기기·레이블·정렬·필터', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['clip-h264.mp4', 'clip.mov', 'tone.wav']);
  await page.getByTestId('bin-add').click();

  await asset(page, 'clip.mov').click();
  await page.getByTestId('move-to-bin').selectOption({ label: '빈 1' });
  await expect(page.getByTestId('asset-item')).toHaveCount(2);
  await page.getByTestId('bin-item').filter({ hasText: '빈 1' }).dblclick();
  await expect(page.getByTestId('asset-item')).toHaveCount(1);
  await page.getByTestId('bin-up').click();

  await asset(page, 'tone.wav').click();
  await page.getByTestId('label-select').selectOption('green');
  await expect(asset(page, 'tone.wav')).toHaveAttribute('data-label', 'green');

  await page.getByTestId('sort-select').selectOption('duration');
  await expect(page.getByTestId('asset-item').first()).toContainText('tone.wav');
  await page.getByTestId('sort-select').selectOption('name');
  await expect(page.getByTestId('asset-item').first()).toContainText('clip-h264.mp4');

  await page.getByTestId('filter-text').fill('tone');
  await expect(page.getByTestId('asset-item')).toHaveCount(1);
  await page.getByTestId('filter-text').fill('');
  await page.getByTestId('filter-label').selectOption('green');
  await expect(page.getByTestId('asset-item')).toHaveCount(1);
});

// A5 보기 3종과 썸네일 훑어보기
test('A5 목록·아이콘·자유형 보기와 썸네일 훑어보기', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['clip-h264.mp4', 'tone.wav']);
  for (const v of ['list', 'icon', 'free']) {
    await page.getByTestId(`view-${v}`).click();
    await expect(page.getByTestId('asset-view')).toHaveAttribute('data-view', v);
    await expect(page.getByTestId('asset-item')).toHaveCount(2);
  }
  await page.getByTestId('view-icon').click();
  const thumb = asset(page, 'clip-h264.mp4').getByTestId('asset-thumb');
  await expect(thumb).toHaveAttribute('data-count', /^(?:[2-9]|\d\d)/, { timeout: 20_000 });
  const box = (await thumb.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  const first = await thumb.getAttribute('data-index');
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
  await expect(thumb).not.toHaveAttribute('data-index', first!);

  // 자유형: 카드를 끌어 놓은 자리가 저장된다
  await page.getByTestId('view-free').click();
  const card = asset(page, 'tone.wav');
  const b = (await card.boundingBox())!;
  await page.mouse.move(b.x + 10, b.y + 10);
  await page.mouse.down();
  await page.mouse.move(b.x + 160, b.y + 90, { steps: 5 });
  await page.mouse.up();
  const moved = (await card.boundingBox())!;
  expect(moved.x - b.x).toBeGreaterThan(100);
  await reloadApp(page);
  await expect(page.getByTestId('asset-view')).toHaveAttribute('data-view', 'free');
  const again = (await asset(page, 'tone.wav').boundingBox())!;
  expect(Math.abs(again.x - moved.x)).toBeLessThan(4);
});

// 파형 표시
test('A2 오디오 파형을 그린다', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['tone.wav']);
  await asset(page, 'tone.wav').click();
  await expect(page.getByTestId('waveform')).toHaveAttribute('data-peaks', /^[1-9]\d*/, { timeout: 20_000 });
});

// A6 메타데이터
test('A6 클립 속성과 사용자 필드를 편집한다', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['clip-h264.mp4']);
  await asset(page, 'clip-h264.mp4').click();
  await page.locator('.dv-tab', { hasText: '정보' }).click();
  await expect(page.getByTestId('meta-codec')).toContainText('avc');
  await page.getByTestId('meta-description').fill('오프닝 컷');
  await page.getByTestId('meta-description').press('Tab');
  await page.getByTestId('meta-custom-key').fill('카메라');
  await page.getByTestId('meta-custom-value').fill('A캠');
  await page.getByTestId('meta-custom-add').click();
  await reloadApp(page);
  await asset(page, 'clip-h264.mp4').click();
  await page.locator('.dv-tab', { hasText: '정보' }).click();
  await expect(page.getByTestId('meta-description')).toHaveValue('오프닝 컷');
  await expect(page.getByTestId('meta-custom-row').filter({ hasText: '카메라' })).toContainText('A캠');
});

// A7 프록시: 편집은 프록시, 내보내기는 원본
test('A7 프록시를 만들고 편집에는 프록시를 쓴다', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['clip-h264.mp4']);
  await asset(page, 'clip-h264.mp4').click();
  await page.getByTestId('proxy-make').click();
  await expect(asset(page, 'clip-h264.mp4')).toHaveAttribute('data-proxy', 'ready', { timeout: 60_000 });
  await expect(page.getByTestId('source-media')).toHaveAttribute('data-source', 'proxy');
  await expect(page.getByTestId('source-media')).toHaveAttribute('data-resolution', /^320x180|^640x360/);
  await page.getByTestId('proxy-toggle').click();
  await expect(page.getByTestId('source-media')).toHaveAttribute('data-source', 'original');
  await expect(page.getByTestId('export-source')).toHaveText('원본');
});

// A8 마커·타임코드, A9 서브클립
test('A8·A9 인·아웃, 마커, 서브클립', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['clip-h264.mp4']);
  await asset(page, 'clip-h264.mp4').click();
  const tc = page.getByTestId('source-tc');
  await tc.fill('00:00:01:00');
  await tc.press('Enter');
  await expect(tc).toHaveValue('00:00:01:00');
  await page.getByTestId('source-in').click();
  await page.getByTestId('source-marker').click();
  await tc.fill('00:00:02:00');
  await tc.press('Enter');
  await page.getByTestId('source-step-fwd').click();
  await expect(tc).toHaveValue('00:00:02:01');
  await page.getByTestId('source-out').click();
  await expect(page.getByTestId('source-inout')).toHaveText('00:00:01:00 ~ 00:00:02:01');
  await expect(page.getByTestId('marker-item')).toHaveCount(1);
  await expect(page.getByTestId('marker-item').first()).toContainText('00:00:01:00');

  await page.getByTestId('subclip-make').click();
  const sub = page.getByTestId('asset-item').filter({ hasText: '서브클립' });
  await expect(sub).toHaveCount(1);
  await expect(sub.getByTestId('asset-duration')).toHaveText('00:00:01:02');

  // 서브클립 구간 조정
  await sub.click();
  await page.locator('.dv-tab', { hasText: '정보' }).click();
  await page.getByTestId('subclip-out').fill('00:00:02:15');
  await page.getByTestId('subclip-out').press('Enter');
  await expect(sub.getByTestId('asset-duration')).toHaveText('00:00:01:16');

  // 시퀀스 마커
  await page.getByTestId('sequence-add').click();
  await page.locator('.dv-tab', { hasText: '타임라인' }).click();
  await page.getByTestId('seq-marker-tc').fill('00:00:05:00');
  await page.getByTestId('seq-marker-add').click();
  await expect(page.getByTestId('seq-marker-item')).toContainText('00:00:05:00');
});

// A11 자료 라이브러리
test('A11 자료 라이브러리에서 찾아 넣는다', async ({ page }) => {
  await openApp(page);
  await page.locator('.dv-tab', { hasText: '자료' }).click();
  await page.getByTestId('library-search').fill('톤');
  await expect(page.getByTestId('library-item')).toHaveCount(1);
  await page.getByTestId('library-item').getByRole('button', { name: '넣기' }).click();
  await page.locator('.dv-tab', { hasText: '프로젝트' }).click();
  await expect(page.getByTestId('asset-item')).toHaveCount(1);
  await expect(page.getByTestId('asset-item').first()).toHaveAttribute('data-kind', 'audio');

  await page.locator('.dv-tab', { hasText: '자료' }).click();
  await page.getByTestId('library-search').fill('막대');
  await page.getByTestId('library-item').getByRole('button', { name: '넣기' }).click();
  await page.locator('.dv-tab', { hasText: '프로젝트' }).click();
  await expect(page.getByTestId('asset-item')).toHaveCount(2);

  // 라이브러리 자료는 브라우저 저장소에 있어 새로고침 뒤에도 바로 쓸 수 있다
  await reloadApp(page);
  for (const s of await page.getByTestId('asset-item').all()) await expect(s).toHaveAttribute('data-status', 'online');
});
