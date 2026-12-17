import { test, expect } from '@playwright/test';
import { openApp } from './helpers';
import { clips, setPlayhead, tab } from './edit-helpers';
import {
  countFrameAt, grayAt, openExport, probe, saveDownload, setSeqInOut, setupCount,
} from './export-helpers';

/**
 * 완료 기준(plan.md 4장 M3)
 * - 2분 1080p 시퀀스를 MP4로 내보내기, 재생 시간 오차 1프레임 이하
 * - 대기열 2건 동시 등록
 * (EDL·FCP XML은 m3-interchange.spec.ts)
 */

test('H2 2분 1080p 시퀀스를 MP4로 내보내기: 프레임 수·길이 오차 1프레임 이하, 프레임 순서 일치, 소리 포함', async ({ page }) => {
  test.setTimeout(900_000);
  await openApp(page);
  await setupCount(page);
  const v1 = await clips(page, 'V1');
  expect(v1).toHaveLength(1);
  expect(v1[0].duration).toBe(3600);
  expect(await clips(page, 'A1')).toHaveLength(1);

  await openExport(page);
  await expect(page.getByTestId('export-width')).toHaveValue('1920');
  await expect(page.getByTestId('export-height')).toHaveValue('1080');
  await expect(page.getByTestId('export-container')).toHaveValue('mp4');
  await expect(page.getByTestId('export-summary')).toHaveAttribute('data-frames', '3600');
  await page.getByTestId('export-name').fill('h2-full');
  const started = Date.now();
  const dl = page.waitForEvent('download', { timeout: 840_000 });
  await page.getByTestId('export-start').click();
  // 대기열 패널이 열리고 진행률이 보인다
  await expect(page.getByTestId('queue-job')).toHaveCount(1);
  await expect(page.getByTestId('queue-job').first()).toHaveAttribute('data-status', 'running');
  const file = await saveDownload(await dl);
  const secs = (Date.now() - started) / 1000;
  await expect(page.getByTestId('queue-job').first()).toHaveAttribute('data-status', 'done');
  console.log(`[H2] 2분 1080p30 MP4 내보내기 ${secs.toFixed(1)}초 (실시간의 ${(120 / secs).toFixed(2)}배)`);

  const info = probe(file);
  const v = info.streams.find((s) => s.codec_type === 'video')!;
  const a = info.streams.find((s) => s.codec_type === 'audio')!;
  expect(v.codec_name).toBe('h264');
  expect([v.width, v.height]).toEqual([1920, 1080]);
  expect(v.r_frame_rate).toBe('30/1');
  expect(Math.abs(Number(v.nb_read_frames) - 3600)).toBeLessThanOrEqual(1);
  expect(Math.abs(Number(v.duration) - 120)).toBeLessThanOrEqual(1 / 30 + 1e-6);
  expect(a.codec_name).toBe('aac');
  expect(Number(a.sample_rate)).toBe(48000);
  expect(Math.abs(Number(a.duration) - 120)).toBeLessThanOrEqual(0.05);
  console.log(`[H2] 결과: 비디오 ${v.nb_read_frames}프레임 ${v.duration}초, 오디오 ${a.duration}초`);

  // 프레임 내용: 원본 프레임 번호가 그대로 나온다(빠지거나 밀린 프레임 없음)
  for (const n of [0, 1, 899, 1800, 3599]) expect(countFrameAt(file, n), `프레임 ${n}`).toBe(n);
});

test('H6 대기열 2건 동시 등록 후 차례로 인코딩, H2 인·아웃 구간·WebM', async ({ page }) => {
  test.setTimeout(300_000);
  await openApp(page);
  await setupCount(page, '00:00:00:00', '00:00:19:29');
  await setSeqInOut(page, '00:00:10:00', '00:00:12:29');
  await expect(page.getByTestId('program-inout')).toHaveAttribute('data-in', '300');
  await expect(page.getByTestId('program-inout')).toHaveAttribute('data-out', '389');
  await tab(page, '타임라인');
  await expect(page.getByTestId('seq-inout')).toHaveAttribute('data-in', '300');
  await expect(page.getByTestId('seq-inout')).toHaveAttribute('data-out', '390');

  // 1건: MP4, 대기열에만
  await openExport(page);
  await expect(page.getByTestId('export-range')).toHaveValue('inout');
  await expect(page.getByTestId('export-summary')).toHaveAttribute('data-frames', '90');
  await page.getByTestId('export-preset').selectOption('h264-720');
  await page.getByTestId('export-name').fill('queue-a');
  await page.getByTestId('export-queue-only').click();
  // 2건: WebM(VP9 + Opus), 대기열에만
  await openExport(page);
  await page.getByTestId('export-container').selectOption('webm');
  await expect(page.getByTestId('export-vcodec')).toHaveValue('vp9');
  await page.getByTestId('export-width').fill('960');
  await page.getByTestId('export-height').fill('540');
  await page.getByTestId('export-name').fill('queue-b');
  await page.getByTestId('export-queue-only').click();

  const jobs = page.getByTestId('queue-job');
  await expect(jobs).toHaveCount(2);
  await expect(jobs.nth(0)).toHaveAttribute('data-status', 'waiting');
  await expect(jobs.nth(1)).toHaveAttribute('data-status', 'waiting');
  // 등록한 뒤 편집해도 결과는 등록 시점 내용(클립을 지운다)
  await tab(page, '타임라인');
  await page.locator('[data-testid="timeline-clip"][data-track="V1"]').click();
  await page.keyboard.press('Delete');
  expect(await clips(page, 'V1')).toHaveLength(0);

  const files: string[] = [];
  page.on('download', (d) => { void saveDownload(d).then((f) => files.push(f)); });
  await tab(page, '내보내기 대기열');
  await page.getByTestId('queue-start').click();
  await expect(jobs.nth(0)).toHaveAttribute('data-status', /running|done/);
  await expect(jobs.nth(1)).toHaveAttribute('data-status', 'waiting'); // 한 번에 하나씩
  await expect(jobs.nth(0)).toHaveAttribute('data-status', 'done', { timeout: 240_000 });
  await expect(jobs.nth(1)).toHaveAttribute('data-status', 'done', { timeout: 240_000 });
  await expect.poll(() => files.length, { timeout: 30_000 }).toBe(2);

  const a = files.find((f) => f.endsWith('queue-a.mp4'))!;
  const b = files.find((f) => f.endsWith('queue-b.webm'))!;
  const va = probe(a).streams.find((s) => s.codec_type === 'video')!;
  const ib = probe(b);
  const vb = ib.streams.find((s) => s.codec_type === 'video')!;
  expect([va.codec_name, va.width, va.height, Number(va.nb_read_frames)]).toEqual(['h264', 1280, 720, 90]);
  expect([vb.codec_name, vb.width, vb.height, Number(vb.nb_read_frames)]).toEqual(['vp9', 960, 540, 90]);
  expect(ib.streams.find((s) => s.codec_type === 'audio')!.codec_name).toBe('opus');
  // 인·아웃 첫 프레임 = 원본 300, 마지막 = 389
  expect(countFrameAt(a, 0)).toBe(300);
  expect(countFrameAt(a, 89)).toBe(389);
  expect(countFrameAt(b, 0)).toBe(300);

  // 끝난 작업 지우기
  await page.getByTestId('queue-clear').click();
  await expect(jobs).toHaveCount(0);
});

test('H4 세로 숏폼 프리셋: 16:9 시퀀스를 1080×1920으로, 맞춤은 위아래 검은 띠·채움은 가운데를 꽉 채움', async ({ page }) => {
  test.setTimeout(300_000);
  await openApp(page);
  await setupCount(page, '00:00:00:00', '00:00:02:29');
  const files: string[] = [];
  page.on('download', (d) => { void saveDownload(d).then((f) => files.push(f)); });

  await openExport(page);
  await page.getByTestId('export-preset').selectOption('vertical-1080');
  await expect(page.getByTestId('export-width')).toHaveValue('1080');
  await expect(page.getByTestId('export-height')).toHaveValue('1920');
  await expect(page.getByTestId('export-fit')).toHaveValue('fit');
  await page.getByTestId('export-name').fill('vertical-fit');
  await page.getByTestId('export-start').click();
  await openExport(page);
  await page.getByTestId('export-preset').selectOption('vertical-1080');
  await page.getByTestId('export-fit').selectOption('fill');
  await page.getByTestId('export-name').fill('vertical-fill');
  await page.getByTestId('export-start').click();
  await expect.poll(() => files.length, { timeout: 240_000 }).toBe(2);

  const fit = files.find((f) => f.endsWith('vertical-fit.mp4'))!;
  const fill = files.find((f) => f.endsWith('vertical-fill.mp4'))!;
  for (const f of [fit, fill]) {
    const v = probe(f).streams.find((s) => s.codec_type === 'video')!;
    expect([v.width, v.height, Number(v.nb_read_frames)]).toEqual([1080, 1920, 90]);
  }
  // 맞춤: 1920×1080 → 1080×607.5, 위 띠(높이의 10%)는 검정, 가운데 줄에 프레임 번호
  expect(grayAt(fit, 40, 0.5, 0.1)).toBeLessThan(20); // 검정 Y = 16
  const h = 1080 * (1080 / 1920);
  expect(countFrameAt(fit, 40, { x: 0, y: (1920 - h) / 2, w: 1080, h })).toBe(40);
  // 채움: 높이에 맞춰 키우므로 가운데(1/256 자리 칸)만 보인다. 위쪽도 내용(검정 아님)
  expect(grayAt(fill, 40, 0.5, 0.1)).toBeGreaterThan(20);
  expect(Math.round((grayAt(fill, 40, 0.5, 0.5) - 22) / 13)).toBe(Math.floor(40 / 16));
});

test('H1 미리 렌더: 무거운 구간 표시, 렌더 뒤 재생은 미리 렌더 파일에서, 편집하면 그 구간만 무효', async ({ page }) => {
  test.setTimeout(300_000);
  await openApp(page);
  await setupCount(page, '00:00:00:00', '00:00:03:29');
  // V2에 같은 원본을 1초 뒤부터 겹쳐 놓아 무거운 구간을 만든다: [30, 90)은 레이어 2개
  await page.locator('[data-testid="track-header"][data-track="V2"]').getByTestId('track-target').click();
  await page.locator('[data-testid="track-header"][data-track="A2"]').getByTestId('track-target').click();
  const { setSourceRange } = await import('./edit-helpers');
  await setSourceRange(page, 'count1080.mp4', '00:00:01:00', '00:00:02:29');
  await tab(page, '타임라인');
  await setPlayhead(page, '00:00:01:00');
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  expect((await clips(page, 'V2')).map((c) => [c.start, c.duration])).toEqual([[30, 60]]);

  const seg = (from: number) => page.locator(`[data-testid="render-seg"][data-from="${from}"]`);
  await expect(seg(0)).toHaveAttribute('data-state', 'light');
  await expect(seg(30)).toHaveAttribute('data-state', 'heavy');
  await expect(seg(90)).toHaveAttribute('data-state', 'light');

  // 인·아웃 없이 미리 렌더 = 시퀀스 전체(빈 곳 제외)
  await tab(page, '프로그램 모니터');
  await page.getByTestId('program-render').click();
  await tab(page, '타임라인');
  for (const f of [0, 30, 90]) await expect(seg(f)).toHaveAttribute('data-state', 'rendered', { timeout: 120_000 });

  // 정지 화면도 미리 렌더에서 그리고, 프레임 번호가 맞다(위 레이어 V2 = 원본 30 + 5)
  await tab(page, '프로그램 모니터');
  await setPlayhead(page, '00:00:01:05');
  const canvas = page.getByTestId('program-canvas');
  await expect(canvas).toHaveAttribute('data-frame', '35');
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  await expect(canvas).toHaveAttribute('data-from', 'preview');
  const read = () => canvas.evaluate((c: HTMLCanvasElement) => {
    const g = c.getContext('2d')!;
    const at = (fx: number) => g.getImageData(Math.floor(c.width * fx), Math.floor(c.height / 2), 1, 1).data[1];
    // 화면 RGB = (Y − 16) × 255/219, Y = 22 + 13d → RGB ≈ 7 + 15.14d
    const d = (v: number) => Math.round((v - 7) / 15.14);
    return d(at(1 / 6)) + 16 * d(at(0.5)) + 256 * d(at(5 / 6));
  });
  expect(await read()).toBe(35);

  // 재생: 미리 렌더 파일에서 그린 프레임이 있다
  await setPlayhead(page, '00:00:00:00');
  await page.getByTestId('program-play').click();
  await page.waitForTimeout(2500);
  await page.getByTestId('program-play').click();
  const stats = page.getByTestId('program-stats');
  const rendered = Number(await stats.getAttribute('data-rendered'));
  const preview = Number(await stats.getAttribute('data-preview'));
  console.log(`[H1] 미리 렌더 재생: 그린 프레임 ${rendered}, 그중 미리 렌더 ${preview}, 떨어뜨린 프레임 ${await stats.getAttribute('data-dropped')}`);
  expect(preview).toBeGreaterThan(30);
  expect(preview).toBe(rendered);

  // V2 트랙을 숨기면 화면이 바뀐 [30,90)만 무효. 바뀌지 않은 [0,30)은 계속 미리 렌더에서 읽는다
  await tab(page, '타임라인');
  await page.locator('[data-testid="track-header"][data-track="V2"]').getByTestId('track-hide').click();
  await expect(page.locator('[data-testid="render-seg"]')).toHaveCount(1); // 경계가 사라져 [0,120) 한 구간
  await expect(page.locator('[data-testid="render-seg"]').first()).not.toHaveAttribute('data-state', 'rendered');
  await setPlayhead(page, '00:00:00:10');
  await expect(canvas).toHaveAttribute('data-frame', '10');
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  await expect(canvas).toHaveAttribute('data-from', 'preview');
  await setPlayhead(page, '00:00:01:10');
  await expect(canvas).toHaveAttribute('data-frame', '40');
  await expect(canvas).toHaveAttribute('data-ready', 'true');
  await expect(canvas).toHaveAttribute('data-from', 'live');
  expect(await read()).toBe(40); // V1만 보인다
  // 되돌리면 다시 렌더된 상태
  await page.keyboard.press('Control+Z');
  for (const f of [0, 30, 90]) await expect(seg(f)).toHaveAttribute('data-state', 'rendered');
});
