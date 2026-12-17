import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { menu, openApp } from './helpers';
import { clipEl, clips, setPlayhead, setSourceRange, tab } from './edit-helpers';
import { importFiles } from './media-helpers';
import { tabExact, tc } from './fx-helpers';
import { openExport, saveDownload } from './export-helpers';

/**
 * M5 완료 기준: 트랙 믹서(음소거·솔로·전체 음소거) / 크로스페이드 / 오디오 키프레임 더킹 / 외부 녹음과 카메라 오디오 자동 동기화 오차 1프레임 이하.
 * 함께: F1 볼륨·패닝·레벨 미터, F2 오디오 효과, F3 용도 태그, F7 음악 길이 맞추기.
 * 소리 확인은 내보내기와 같은 섞기(window.__reaMix, 원본 파일·OfflineAudioContext)를 100ms 창 RMS로 읽는다. 한 번은 실제 MP4로 확인한다.
 */

const TONE_DB = 20 * Math.log10(0.5 / Math.SQRT2); // a-tone1k.wav: 진폭 0.5 사인 = -9.03 dBFS

interface Mix { l: number[]; r: number[]; winMs: number }
const mix = (page: Page, from: number, to: number): Promise<Mix> => page.evaluate(([a, b]) => (window as unknown as { __reaMix: (a: number, b: number) => Promise<Mix> }).__reaMix(a, b), [from, to]);
const avg = (xs: number[]) => 10 * Math.log10(xs.reduce((s, v) => s + 10 ** (v / 10), 0) / xs.length);

async function newSeq(page: Page, files: string[]) {
  await openApp(page);
  await importFiles(page, files);
  await page.getByTestId('sequence-add').click();
  await tab(page, '타임라인');
}

/** 소리 파일을 오디오 트랙 track의 start 프레임에 [srcIn, srcIn+len) 구간으로 놓는다 */
async function placeAudio(page: Page, name: string, track: string, start: number, len: number, srcIn = 0) {
  await tab(page, '프로젝트');
  await setSourceRange(page, name, tc(srcIn), tc(srcIn + len - 1));
  await tab(page, '타임라인');
  await page.locator(`[data-testid="track-header"][data-track="${track}"]`).getByTestId('track-target').click();
  await setPlayhead(page, tc(start));
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  await expect(clipEl(page, track, start)).toBeVisible();
}

async function selectClip(page: Page, track: string, start: number) {
  await tab(page, '타임라인');
  await clipEl(page, track, start).click();
  await tabExact(page, '효과 컨트롤');
}

async function fill(page: Page, testId: string, v: string) {
  const el = page.getByTestId(testId);
  await el.fill(v);
  await el.press('Enter');
}

test('F5 트랙 믹서: 볼륨·패닝·음소거·솔로·전체 음소거가 섞기와 내보낸 MP4에 그대로, 되돌리기 가능', async ({ page }) => {
  test.setTimeout(180_000);
  await newSeq(page, ['a-tone1k.wav']);
  await placeAudio(page, 'a-tone1k.wav', 'A1', 0, 90);
  let m = await mix(page, 0, 90);
  expect(avg(m.l.slice(1, -1))).toBeCloseTo(TONE_DB, 0);

  await page.getByTestId('ws-tab-audio').click();
  await expect(page.getByTestId('mix-strip')).toHaveCount(4); // A1~A3 + 마스터
  await fill(page, 'mix-vol-A1', '-6');
  m = await mix(page, 0, 90);
  expect(Math.abs(avg(m.l.slice(1, -1)) - (TONE_DB - 6))).toBeLessThan(0.3);

  await fill(page, 'mix-pan-A1', '-100');
  m = await mix(page, 0, 90);
  expect(Math.max(...m.r)).toBeLessThan(-80);
  expect(Math.abs(avg(m.l.slice(1, -1)) - (TONE_DB - 6 + 6.02))).toBeLessThan(0.3); // 오른쪽 소리가 왼쪽으로 모인다

  await page.getByTestId('mix-mute-A1').click();
  await expect(page.locator('[data-testid="track-header"][data-track="A1"]').getByTestId('track-hide')).toHaveAttribute('aria-pressed', 'true');
  expect(Math.max(...(await mix(page, 0, 90)).l)).toBeLessThan(-80);
  await page.getByTestId('mix-mute-A1').click();
  expect(avg((await mix(page, 0, 90)).l.slice(1, -1))).toBeGreaterThan(-20);

  // 솔로: 빈 A2만 솔로면 A1은 안 들린다. 타임라인 머리의 S와 같은 값
  await page.getByTestId('mix-solo-A2').click();
  await expect(page.locator('[data-testid="track-header"][data-track="A2"]').getByTestId('track-solo')).toHaveAttribute('aria-pressed', 'true');
  expect(Math.max(...(await mix(page, 0, 90)).l)).toBeLessThan(-80);
  await page.locator('[data-testid="track-header"][data-track="A1"]').getByTestId('track-solo').click();
  expect(avg((await mix(page, 0, 90)).l.slice(1, -1))).toBeGreaterThan(-20);
  await page.getByTestId('mix-solo-A2').click();
  await page.locator('[data-testid="track-header"][data-track="A1"]').getByTestId('track-solo').click();

  // 전체 음소거(믹서·미터 패널 둘 다)와 마스터 볼륨
  await page.getByTestId('mix-master-mute').click();
  await expect(page.getByTestId('meters-master-mute')).toHaveAttribute('aria-pressed', 'true');
  expect(Math.max(...(await mix(page, 0, 90)).l)).toBeLessThan(-80);
  await page.getByTestId('meters-master-mute').click();
  await fill(page, 'mix-master-vol', '-6');
  expect(Math.abs(avg((await mix(page, 0, 90)).l.slice(1, -1)) - (TONE_DB + 0.02 - 6))).toBeLessThan(0.3);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('mix-master-vol')).toHaveValue('0');

  // 실제 MP4: A1 -6 dB · 왼쪽 끝
  await openExport(page);
  await page.getByTestId('export-name').fill('m5-mixer');
  const dl = page.waitForEvent('download', { timeout: 120_000 });
  await page.getByTestId('export-start').click();
  const file = await saveDownload(await dl);
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'], { maxBuffer: 64 << 20 });
  const f = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
  let l = 0; let r = 0; let k = 0;
  for (let i = 48000 * 0.5 * 2; i < 48000 * 2.5 * 2; i += 2) { l += f[i] ** 2; r += f[i + 1] ** 2; k++; }
  const db = (x: number) => 10 * Math.log10(x / k + 1e-20);
  expect(Math.abs(db(l) - (TONE_DB - 6 + 6.02))).toBeLessThan(0.5);
  expect(db(r)).toBeLessThan(-60);
});

test('F1 레벨 미터: 재생 중 트랙·마스터 미터가 움직이고 재생 중 음소거가 바로 반영된다', async ({ page }) => {
  test.setTimeout(120_000);
  await newSeq(page, ['a-music.wav']);
  await placeAudio(page, 'a-music.wav', 'A1', 0, 600);
  await page.getByTestId('ws-tab-audio').click();
  await setPlayhead(page, tc(0));
  await page.getByTestId('program-play').click();
  const level = async (id: string) => Number(await page.getByTestId(id).getAttribute('data-level'));
  await expect.poll(() => level('mix-meter-A1'), { timeout: 5000 }).toBeGreaterThan(-30);
  await expect.poll(() => level('meter-master-l'), { timeout: 5000 }).toBeGreaterThan(-30);
  expect(await level('mix-meter-A2')).toBeLessThanOrEqual(-89);
  await page.getByTestId('mix-mute-A1').click();
  await expect.poll(() => level('meter-master-l'), { timeout: 3000 }).toBeLessThan(-80);
  // 믹서만 바꾸면 재생이 멈추지 않는다(트랙 미터는 음소거 전 소리를 그대로 보여 준다)
  await expect(page.getByTestId('program-stats')).toHaveAttribute('data-playing', 'true');
  await fill(page, 'mix-vol-A1', '-12');
  await expect(page.getByTestId('program-stats')).toHaveAttribute('data-playing', 'true');
  await page.getByTestId('mix-mute-A1').click();
  await expect.poll(() => level('meter-master-l'), { timeout: 3000 }).toBeGreaterThan(-42);
  await expect(page.getByTestId('program-stats')).toHaveAttribute('data-playing', 'true');
  await page.getByTestId('program-play').click();
  await expect.poll(() => level('meter-master-l'), { timeout: 3000 }).toBeLessThanOrEqual(-89);
});

test('F2 크로스페이드: 편집점 가운데 창, 이어지는 같은 소리는 일정 이득이면 평평·일정 출력이면 가운데 +3 dB, 한쪽 페이드는 곡선대로', async ({ page }) => {
  test.setTimeout(120_000);
  await newSeq(page, ['a-tone1k.wav']);
  await placeAudio(page, 'a-tone1k.wav', 'A1', 0, 120);
  await setPlayhead(page, tc(60));
  await clipEl(page, 'A1', 0).click();
  await menu(page, 'clip', 'razor');
  await expect(clipEl(page, 'A1', 60)).toBeVisible();

  // 효과 패널: 오디오 전환 3개·오디오 효과 7개. 두 클립을 함께 골라 적용 = 처음·편집점·끝
  await clipEl(page, 'A1', 0).click();
  await clipEl(page, 'A1', 60).click({ modifiers: ['Shift'] });
  await tabExact(page, '효과');
  await expect(page.getByTestId('atr-item')).toHaveCount(3);
  await expect(page.getByTestId('afx-item')).toHaveCount(7);
  await page.getByTestId('atr-apply-xfadeGain').click();
  const tr = page.locator('[data-testid="timeline-transition"][data-track="A1"]');
  await tab(page, '타임라인');
  await expect(tr).toHaveCount(3);
  const both = page.locator('[data-testid="timeline-transition"][data-track="A1"][data-from="45"]');
  await expect(both).toHaveAttribute('data-to', '75');
  await expect(both).toHaveAttribute('data-kind', 'xfadeGain');

  let m = await mix(page, 0, 120);
  // 1.0~2.0초(편집점 앞뒤 0.5초 포함) 레벨이 평평하다: 앞 클립은 손잡이로 늘고 뒤 클립은 앞당겨 시작
  for (let i = 12; i < 28; i++) expect(Math.abs(m.l[i] - TONE_DB)).toBeLessThan(0.3);
  // 끝 한쪽 페이드(일정 이득): 3.0~4.0초 이득 1 → 0
  const expectDb = (g2: number) => TONE_DB + 10 * Math.log10(g2);
  for (let i = 31; i < 38; i++) {
    let g2 = 0;
    for (let j = 0; j < 100; j++) { const t = (i * 100 + j + 0.5) / 1000; g2 += (1 - (t - 3)) ** 2 / 100; }
    expect(Math.abs(m.l[i] - expectDb(g2))).toBeLessThan(0.4);
  }

  // 종류를 일정 출력으로 바꾸면 가운데가 +3 dB
  await both.click();
  await tabExact(page, '효과 컨트롤');
  await page.getByTestId('tr-kind').selectOption('xfadePower');
  m = await mix(page, 0, 120);
  expect(Math.abs(m.l[19] + m.l[20] - 2 * (TONE_DB + 3.01))).toBeLessThan(0.6);
  expect(Math.abs(m.l[12] - TONE_DB)).toBeLessThan(0.5);
});

test('F2 오디오 효과: 고음 자르기·이득·리버브 꼬리가 섞기에 반영, 효과 끄기·지우기', async ({ page }) => {
  test.setTimeout(120_000);
  await newSeq(page, ['a-tone1k.wav']);
  await placeAudio(page, 'a-tone1k.wav', 'A1', 0, 30);
  await selectClip(page, 'A1', 0);
  await page.getByTestId('afx-add').selectOption('lowpass');
  await expect(page.getByTestId('ec-afx')).toHaveCount(1);
  await fill(page, 'prop-input-afx0-freq', '200');
  let m = await mix(page, 0, 30);
  expect(avg(m.l.slice(2, -1))).toBeLessThan(TONE_DB - 20);
  await page.getByTestId('afx-on-0').uncheck();
  m = await mix(page, 0, 30);
  expect(Math.abs(avg(m.l.slice(1, -1)) - TONE_DB)).toBeLessThan(0.3);
  await page.getByTestId('afx-remove-0').click();
  await page.getByTestId('afx-add').selectOption('gain');
  await fill(page, 'prop-input-afx0-gain', '-6');
  m = await mix(page, 0, 30);
  expect(Math.abs(avg(m.l.slice(1, -1)) - (TONE_DB - 6))).toBeLessThan(0.3);

  // 리버브: 클립이 끝난 뒤에도 소리가 남는다(꼬리). 섞기 범위는 클립보다 길게
  await page.getByTestId('afx-remove-0').click();
  await page.getByTestId('afx-add').selectOption('reverb');
  await fill(page, 'prop-input-afx0-mix', '60');
  await placeAudio(page, 'a-tone1k.wav', 'A2', 60, 1); // 섞기 범위를 늘리려고 뒤에 1프레임 둔다(A2 음소거)
  await page.locator('[data-testid="track-header"][data-track="A2"]').getByTestId('track-hide').click();
  m = await mix(page, 0, 60);
  expect(m.l[13]).toBeGreaterThan(-60); // 1.3초: 클립은 1초에 끝났다
  await selectClip(page, 'A1', 0);
  await page.getByTestId('afx-remove-0').click();
  m = await mix(page, 0, 60);
  expect(m.l[13]).toBeLessThan(-100);
});

test('F3 용도 태그 + F4 대화 따라 자동 낮추기(볼륨 키프레임), 되돌리기', async ({ page }) => {
  test.setTimeout(120_000);
  await newSeq(page, ['a-tone1k.wav', 'a-talk.wav']);
  await placeAudio(page, 'a-talk.wav', 'A1', 60, 60);
  await placeAudio(page, 'a-tone1k.wav', 'A2', 0, 180);

  await selectClip(page, 'A1', 60);
  await page.getByTestId('role-dialogue').click();
  await expect(page.getByTestId('role-dialogue')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('ec-afx')).toHaveCount(3);
  expect(await page.getByTestId('ec-afx').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.kind))).toEqual(['highpass', 'eq3', 'compressor']);

  await selectClip(page, 'A2', 0);
  await page.getByTestId('role-music').click();
  await expect(page.getByTestId('ec-volume')).toHaveValue('-6');
  await fill(page, 'duck-amount', '12');
  await page.getByTestId('duck-amount').fill('12');
  await page.getByTestId('duck-fade').fill('6');
  await page.getByTestId('duck-apply').click();
  await expect(page.getByTestId('duck-msg')).toHaveAttribute('data-ok', 'true');
  await expect(page.getByTestId('kf-toggle-au-vol')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('prop-au-vol').click();
  await expect(page.getByTestId('kf-key')).toHaveCount(4);

  // 대화 트랙을 끄고 음악만 잰다: 대화(2~4초) 동안 12 dB 낮다
  await page.locator('[data-testid="track-header"][data-track="A1"]').getByTestId('track-hide').click();
  const m = await mix(page, 0, 180);
  const music = TONE_DB - 6;
  expect(Math.abs(avg(m.l.slice(5, 15)) - music)).toBeLessThan(0.3);
  expect(Math.abs(avg(m.l.slice(22, 38)) - (music - 12))).toBeLessThan(0.3);
  expect(Math.abs(avg(m.l.slice(44, 58)) - music)).toBeLessThan(0.3);
  expect(m.l[19]).toBeLessThan(music - 3); // 1.8~2.0초 내려가는 중

  // 되돌리기 2번(트랙 끄기, 낮추기) → 키가 없어진다
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await selectClip(page, 'A2', 0);
  await expect(page.getByTestId('kf-toggle-au-vol')).toHaveAttribute('aria-pressed', 'false');
});

test('F6 카메라 소리와 외부 녹음을 파형으로 맞추기: 오차 1프레임 이하, 링크된 영상은 그대로', async ({ page }) => {
  test.setTimeout(120_000);
  await newSeq(page, ['sync-cam.mp4', 'sync-ext.wav']);
  // 카메라(영상+소리) V1·A1 60프레임, 외부 녹음 A2 0프레임
  await tab(page, '프로젝트');
  await setSourceRange(page, 'sync-cam.mp4', tc(0), tc(239));
  await tab(page, '타임라인');
  await setPlayhead(page, tc(60));
  await page.getByTestId('source-overwrite').click();
  await placeAudio(page, 'sync-ext.wav', 'A2', 0, 300);
  await tab(page, '타임라인');
  await clipEl(page, 'A2', 0).click();
  await clipEl(page, 'A1', 60).click({ modifiers: ['Shift'] });
  await menu(page, 'clip', 'syncByAudio');
  // 외부 녹음의 같은 소리는 카메라보다 1.45초 늦게 나온다 → A2 시작 = 60 - 43.5 = 16.5프레임
  await expect.poll(async () => (await clips(page, 'A2'))[0]?.start, { timeout: 15_000 }).not.toBe(0);
  const a2 = (await clips(page, 'A2'))[0];
  expect(Math.abs(a2.start - 16.5)).toBeLessThanOrEqual(1);
  expect((await clips(page, 'V1'))[0].start).toBe(60);
  expect((await clips(page, 'A1'))[0].start).toBe(60);
  // 다시 맞춰도 움직이지 않는다(이미 맞음)
  await tab(page, '타임라인');
  await clipEl(page, 'A2', a2.start).click();
  await clipEl(page, 'A1', 60).click({ modifiers: ['Shift'] });
  await menu(page, 'clip', 'syncByAudio');
  await page.waitForTimeout(1500);
  expect((await clips(page, 'A2'))[0].start).toBe(a2.start);
});

test('F7 음악 길이 맞추기: 20초 음악을 12초로, 박자 위치에서 잇고 이음매에 크로스페이드', async ({ page }) => {
  test.setTimeout(120_000);
  await newSeq(page, ['a-music.wav']);
  await placeAudio(page, 'a-music.wav', 'A1', 0, 600);
  await selectClip(page, 'A1', 0);
  await fill(page, 'remix-target', '12');
  await page.getByTestId('remix-apply').click();
  await expect(page.getByTestId('remix-msg')).toHaveAttribute('data-ok', 'true');
  const bpm = Number(await page.getByTestId('remix-msg').getAttribute('data-value'));
  expect(Math.abs(bpm - 120)).toBeLessThan(2);
  const cs = await clips(page, 'A1');
  expect(cs).toHaveLength(2);
  expect(cs[0].duration + cs[1].duration).toBe(360);
  expect(cs[1].start).toBe(cs[0].duration);
  // 앞 구간 끝·뒤 구간 시작 모두 박자(15프레임) 위
  const beatErr = (f: number) => Math.abs(f / 15 - Math.round(f / 15)) * 15;
  expect(beatErr(cs[0].duration)).toBeLessThanOrEqual(1);
  expect(beatErr(cs[1].srcIn)).toBeLessThanOrEqual(1);
  // 뒤 구간은 원본 끝(600)까지
  expect(Math.round(cs[1].srcIn + cs[1].duration)).toBe(600);
  await expect(page.locator('[data-testid="timeline-transition"][data-track="A1"]')).toHaveCount(1);
  const m = await mix(page, 0, 360);
  expect(m.l).toHaveLength(120);
  expect(Math.min(...m.l.slice(1, -1))).toBeGreaterThan(-40); // 이음매에 끊김(무음)이 없다
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await clips(page, 'A1')).length).toBe(1);
});
