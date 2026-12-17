import { test, expect, type Page } from '@playwright/test';
import { menu, openApp, reloadApp } from './helpers';
import { asset, importFiles } from './media-helpers';
import { setPlayhead, tab } from './edit-helpers';
import { tc } from './fx-helpers';

/**
 * B8 멀티캠 완료 기준: 카메라 4대 영상을 소리로 맞춰 멀티캠을 만들고, 4앵글 사이를 전환한다.
 * 시험 자료 mc-cam1~4.mp4: 회색 밝기 60·110·160·210으로 앵글 구분, 같은 현장 소리를 카메라마다 0.5초씩 늦게 녹음
 * (= 카메라 k가 0.5초씩 늦게 녹화를 시작) → 맞춘 시작은 0·15·30·45프레임.
 */
const GRAY = [60, 110, 160, 210];

async function v1(page: Page) {
  return page.locator('[data-testid="timeline-clip"][data-track="V1"]').evaluateAll((els) => els
    .map((e) => { const d = (e as HTMLElement).dataset; return { start: Number(d.start), duration: Number(d.duration), angle: d.angle === '' ? -1 : Number(d.angle) }; })
    .sort((a, b) => a.start - b.start));
}

/** 프로그램 모니터 가운데 회색 값 */
async function programGray(page: Page, frame: number) {
  await setPlayhead(page, tc(frame));
  const c = page.getByTestId('program-canvas');
  await expect(c).toHaveAttribute('data-frame', String(frame));
  await expect(c).toHaveAttribute('data-ready', 'true');
  return c.evaluate((el: HTMLCanvasElement) => el.getContext('2d')!.getImageData(el.width >> 1, el.height >> 1, 1, 1).data[1]);
}
const angleOfGray = (g: number) => GRAY.findIndex((x) => Math.abs(x - g) <= 14);

async function makeMulticam(page: Page) {
  await importFiles(page, ['mc-cam1.mp4', 'mc-cam2.mp4', 'mc-cam3.mp4', 'mc-cam4.mp4']);
  await asset(page, 'mc-cam1.mp4').click();
  await asset(page, 'mc-cam4.mp4').click({ modifiers: ['Shift'] });
  await menu(page, 'sequence', 'createMulticam');
  await expect(page.getByTestId('mc-sync')).toHaveValue('audio');
  await page.getByTestId('mc-name').fill('인터뷰');
  await page.getByTestId('mc-create').click();
  await expect(page.getByTestId('mc-create')).toHaveCount(0, { timeout: 30_000 });
  await tab(page, '타임라인');
  await expect(page.locator('[data-testid="timeline-clip"][data-track="V1"]')).toHaveCount(1);
}

test('B8 멀티캠: 소리로 맞춰 4앵글 소스 시퀀스를 만든다', async ({ page }) => {
  await openApp(page);
  await makeMulticam(page);
  const p = await page.evaluate(() => (window as unknown as { __reaProject: () => { sequences: { name: string; multicam?: { angles: { video: string; audio?: string }[]; sync: string }; clips: { trackId: string; start: number }[]; tracks: { id: string; hidden: boolean }[] }[] } }).__reaProject());
  const src = p.sequences.find((s) => s.multicam)!;
  expect(src.name).toBe('인터뷰');
  expect(src.multicam!.sync).toBe('audio');
  const starts = src.multicam!.angles.map((a) => src.clips.find((c) => c.trackId === a.video)!.start);
  // 카메라마다 0.5초(15프레임) 늦게 시작, 오차 1프레임 이하
  [0, 15, 30, 45].forEach((want, i) => expect(Math.abs(starts[i] - want)).toBeLessThanOrEqual(1));
  // 들리는 앵글은 하나(첫 앵글)
  const hidden = src.multicam!.angles.map((a) => src.tracks.find((t) => t.id === a.audio)!.hidden);
  expect(hidden).toEqual([false, true, true, true]);
  // 편집 시퀀스 클립은 처음에 앵글 1(0번)
  expect((await v1(page))[0].angle).toBe(0);
});

test('B8 멀티캠: 앵글 격자, 멈춰서 바꾸기, 재생하며 4앵글 전환, 되돌리기', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page);
  await makeMulticam(page);
  await tab(page, '프로그램 모니터');
  await page.getByTestId('program-multicam').click();
  await setPlayhead(page, tc(60));
  const grid = page.getByTestId('mc-grid');
  await expect(grid).toHaveAttribute('data-angles', '4');
  await expect(grid).toHaveAttribute('data-active', '0');
  // 격자 칸마다 그 카메라 화면
  await expect.poll(async () => {
    const v = await page.getByTestId('mc-angle').locator('canvas').evaluateAll((cs) => cs.map((c) => { const el = c as HTMLCanvasElement; return el.getContext('2d')!.getImageData(el.width >> 1, el.height >> 1, 1, 1).data[1]; }));
    return v.map((g) => GRAY.findIndex((x) => Math.abs(x - g) <= 14)).join(',');
  }, { timeout: 15_000 }).toBe('0,1,2,3');
  expect(angleOfGray(await programGray(page, 60))).toBe(0);

  // 멈춘 상태: 숫자 키 2 = 재생 헤드 아래 조각을 앵글 2로(자르지 않음)
  await page.getByTestId('program-canvas').click();
  await page.keyboard.press('2');
  await expect(grid).toHaveAttribute('data-active', '1');
  expect(await v1(page)).toEqual([{ start: 0, duration: 285, angle: 1 }]);
  expect(angleOfGray(await programGray(page, 60))).toBe(1);
  // 격자 칸을 눌러도 바뀐다
  await page.getByTestId('mc-angle').nth(2).click();
  await expect(grid).toHaveAttribute('data-active', '2');
  await page.keyboard.press('Control+z');
  await expect(grid).toHaveAttribute('data-active', '1');

  // 재생하며 3 → 4 → 1 (재생 중에는 화면만 바뀌고, 멈추면 명령 하나로 들어간다)
  await setPlayhead(page, tc(50));
  await page.getByTestId('program-canvas').click();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('program-stats')).toHaveAttribute('data-playing', 'true');
  for (const k of ['3', '4', '1']) {
    await page.waitForTimeout(900);
    await page.keyboard.press(k);
  }
  await page.waitForTimeout(700);
  await page.keyboard.press('Space');
  await expect(page.getByTestId('program-stats')).toHaveAttribute('data-playing', 'false');
  await expect.poll(async () => (await v1(page)).length).toBe(4);
  const cl = await v1(page);
  expect(cl.map((c) => c.angle)).toEqual([1, 2, 3, 0]);
  expect(cl[0].start).toBe(0);
  // 조각이 빈틈 없이 이어진다
  for (let i = 1; i < 4; i++) expect(cl[i].start).toBe(cl[i - 1].start + cl[i - 1].duration);
  // 조각마다 그 앵글 화면
  for (const c of cl.slice(1)) expect(angleOfGray(await programGray(page, c.start + Math.floor(Math.min(c.duration, 20) / 2)))).toBe(c.angle);
  // 소리도 같은 자리에서 잘렸다(링크)
  await expect(page.locator('[data-testid="timeline-clip"][data-track="A1"]')).toHaveCount(4);
  // 되돌리기 한 번에 전환 세 번이 함께 사라진다
  await page.getByTestId('program-canvas').click();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await v1(page)).map((c) => c.angle)).toEqual([1]);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await v1(page)).map((c) => c.angle)).toEqual([1, 2, 3, 0]);
  // 들리는 앵글 바꾸기(소스 시퀀스 오디오 트랙 하나만 켠다)
  await tab(page, '프로그램 모니터');
  await page.getByTestId('mc-audio').selectOption('2');
  await expect.poll(async () => page.evaluate(() => {
    const p = (window as unknown as { __reaProject: () => { sequences: { multicam?: { audioAngle: number; angles: { audio?: string }[] }; tracks: { id: string; hidden: boolean }[] }[] } }).__reaProject();
    const s = p.sequences.find((x) => x.multicam)!;
    return [s.multicam!.audioAngle, s.multicam!.angles.map((a) => s.tracks.find((t) => t.id === a.audio)!.hidden).join(',')];
  })).toEqual([2, 'true,true,false,true']);
  // 새로고침해도 남는다
  await reloadApp(page);
  await tab(page, '타임라인');
  await expect.poll(async () => (await v1(page)).map((c) => c.angle)).toEqual([1, 2, 3, 0]);
});
