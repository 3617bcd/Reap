import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openApp, menu, reloadApp } from './helpers';
import { FIX, asset, importFiles } from './media-helpers';
import { clips, setPlayhead, tab } from './edit-helpers';
import { OUT, openExport, saveDownload, setSeqInOut } from './export-helpers';
import { tabExact, tc } from './fx-helpers';

/**
 * M7 완료 기준: 10분 한국어 인터뷰 전사 / 문장 삭제 → 타임라인 컷 반영 / 침묵 일괄 삭제 / 자막 트랙 스타일·단어 강조 / SRT 왕복 / 영어 번역 자막.
 * 인터뷰 = Zeroth-Korean 시험 문장(CC BY 4.0) 두 사람 목소리를 번갈아 이은 600초(interview-ko.ref.json에 정답 글·시각·화자).
 * C2 이후 테스트는 C1 테스트가 만든 전사문(interview-ko.transcript.json, 같은 앱이 내보낸 것)을 가져와 쓴다.
 */
test.describe.configure({ timeout: 300_000 });

interface Ref { duration: number; utterances: { speaker: 'Q' | 'A'; t0: number; t1: number; text: string }[]; longSilences: [number, number][] }
const REF: Ref = JSON.parse(fs.readFileSync(FIX('interview-ko.ref.json'), 'utf8'));
const NAME = 'interview-ko.mp4';

async function captionsWs(page: Page) {
  await page.getByTestId('ws-tab-captions').click();
  await expect(page.getByTestId('app-ready')).toHaveAttribute('data-workspace', 'captions');
}

async function downloadOf(page: Page, click: () => Promise<void>) {
  const [d] = await Promise.all([page.waitForEvent('download'), click()]);
  return saveDownload(d);
}

/** 인터뷰를 가져와(전사문 가져오기 포함) 새 시퀀스 V1·A1 처음에 통째로 놓고 자막 워크스페이스로 */
async function setupInterview(page: Page, transcript = true) {
  await openApp(page);
  await importFiles(page, [NAME]);
  await page.getByTestId('sequence-add').click();
  await asset(page, NAME).click();
  await tab(page, '소스 모니터');
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  await expect(page.getByTestId('timeline-clip')).toHaveCount(2);
  await captionsWs(page);
  if (transcript) {
    await tabExact(page, '전사문');
    await page.getByTestId('tr-mode-src').click();
    await page.getByTestId('tr-import').setInputFiles(FIX('interview-ko.transcript.json'));
    await expect(page.getByTestId('tr-text')).toBeVisible();
    await page.getByTestId('tr-mode-seq').click();
    await expect(page.getByTestId('tr-seq-text')).toBeVisible();
  }
}

/** 전사가 끝날 때까지 기다리며 30초마다 진행 상태를 남긴다(멈추면 어느 단계인지 보이게) */
async function waitTranscribed(page: Page, ms: number) {
  const t0 = Date.now();
  let lastLog = 0;
  while (Date.now() - t0 < ms) {
    if (await page.getByTestId('tr-text').count()) return;
    const err = page.getByTestId('tr-error');
    if (await err.count()) throw new Error(`전사 오류: ${await err.textContent()}`);
    if (Date.now() - lastLog > 30_000) {
      lastLog = Date.now();
      const p = page.getByTestId('tr-progress');
      const vis = await page.evaluate(() => document.visibilityState);
      console.log(`[C1 진행] ${Math.round((Date.now() - t0) / 1000)}초(${vis}): ${(await p.count()) ? await p.textContent() : '진행 표시 없음'}`);
    }
    await page.waitForTimeout(1000);
  }
  throw new Error('전사가 제한 시간 안에 끝나지 않았습니다');
}

async function seqDur(page: Page) {
  return Math.max(...(await clips(page)).map((c) => c.start + c.duration));
}

const norm = (s: string) => s.replace(/[\s.,?!…"'“”]/g, '');
function lev(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

interface TJson { rate: number; speakers: string[]; segments: { speaker: number; t0: number; t1: number; words: { text: string; t0: number; t1: number }[] }[] }

/** 전사문을 정답과 대조: 글자 오류율·단어 시각·화자 */
function score(t: TJson) {
  const R = t.rate;
  const hypText = t.segments.map((s) => s.words.map((w) => w.text).join('')).join('');
  const refText = REF.utterances.map((u) => u.text).join('');
  const cer = lev(norm(hypText), norm(refText)) / norm(refText).length;
  const words = t.segments.flatMap((s) => s.words);
  const inside = words.filter((w) => { const m = (w.t0 + w.t1) / 2 / R; return REF.utterances.some((u) => m >= u.t0 - 0.3 && m <= u.t1 + 0.3); }).length / words.length;
  // 정답 문장마다 그 시간 안 단어로 글자 오류율(시각이 맞아야 낮다)
  const per = REF.utterances.map((u) => {
    const h = words.filter((w) => { const m = (w.t0 + w.t1) / 2 / R; return m >= u.t0 - 0.3 && m <= u.t1 + 0.3; }).map((w) => w.text).join('');
    return lev(norm(h), norm(u.text)) / norm(u.text).length;
  }).sort((a, b) => a - b);
  // 화자: 문장마다 가장 많이 겹치는 정답 화자와 비교(두 가지 짝 중 좋은 쪽), 길이 가중
  let tot = 0; let same = 0; let swapped = 0;
  for (const s of t.segments) {
    const a = s.t0 / R; const b = s.t1 / R;
    let best: Ref['utterances'][number] | null = null; let ov = 0;
    for (const u of REF.utterances) { const o = Math.min(b, u.t1) - Math.max(a, u.t0); if (o > ov) { ov = o; best = u; } }
    if (!best) continue;
    const d = b - a;
    tot += d;
    if ((s.speaker === 0) === (best.speaker === REF.utterances[0].speaker)) same += d; else swapped += d;
  }
  return { cer, inside, medianSentenceCer: per[per.length >> 1], speakerAcc: Math.max(same, swapped) / tot, speakers: t.speakers.length };
}

test.describe('C1 전사(로컬 Whisper)', () => {
  test.describe.configure({ timeout: 30 * 60_000 });
  test('C1 10분 한국어 인터뷰: 글자 오류율·단어 시각·화자 2명, 전사문 내보내기·가져오기', async ({ page }) => {
    page.on('console', (m) => { if (/\[transcribe\]/.test(m.text())) console.log('[console]', m.text()); });
    await openApp(page);
    await importFiles(page, [NAME]);
    await captionsWs(page);
    await tab(page, '프로젝트');
    await asset(page, NAME).click();
    await tabExact(page, '전사문');
    await page.getByTestId('tr-mode-src').click();
    await expect(page.getByTestId('tr-none')).toBeVisible();
    await page.getByTestId('tr-run').click();
    await expect(page.getByTestId('tr-progress')).toBeVisible();
    await waitTranscribed(page, 25 * 60_000);
    const st = page.getByTestId('tr-stats');
    const ms = Number(await st.getAttribute('data-ms'));
    const audio = Number(await st.getAttribute('data-audio-sec'));
    console.log(`[C1] 소리 ${audio}초 → ${(ms / 1000).toFixed(0)}초(실시간의 ${(ms / 1000 / audio).toFixed(2)}배), 스레드 ${await st.getAttribute('data-threads')}`);
    expect(audio).toBeCloseTo(600, 0);
    const file = await downloadOf(page, () => page.getByTestId('tr-export').click());
    const t = JSON.parse(fs.readFileSync(file, 'utf8')) as TJson;
    const s = score(t);
    console.log(`[C1] 글자 오류율 ${(s.cer * 100).toFixed(1)}% · 정답 문장 안 단어 ${(s.inside * 100).toFixed(1)}% · 문장별 오류율 가운데값 ${(s.medianSentenceCer * 100).toFixed(1)}% · 화자 ${s.speakers}명 정확도 ${(s.speakerAcc * 100).toFixed(1)}%`);
    fs.copyFileSync(file, test.info().outputPath('interview-ko.transcript.json'));
    expect(s.cer).toBeLessThan(0.25);
    expect(s.inside).toBeGreaterThan(0.97);
    expect(s.medianSentenceCer).toBeLessThan(0.25);
    expect(s.speakers).toBe(2);
    expect(s.speakerAcc).toBeGreaterThan(0.9);
    // 화면: 문단에 화자 이름, 이름 바꾸기
    await expect(page.getByTestId('tr-par').first()).toContainText('화자 1');
    await page.getByTestId('tr-speaker-name').first().fill('기자');
    await page.getByTestId('tr-speaker-name').first().press('Enter');
    await expect(page.getByTestId('tr-par').first()).toContainText('기자');
    // 새로고침 뒤에도 남는다(프로젝트에 저장)
    await reloadApp(page);
    await tab(page, '프로젝트');
    await asset(page, NAME).click();
    await tabExact(page, '전사문');
    await page.getByTestId('tr-mode-src').click();
    await expect(page.getByTestId('tr-par').first()).toContainText('기자');
    await expect(page.getByTestId('tr-word')).toHaveCount(t.segments.reduce((n, x) => n + x.words.length, 0));
  });

  test('C1 가져올 때 자동 전사(설정), 잘못된 전사문 파일 거절', async ({ page }) => {
    page.on('console', (m) => { if (/\[transcribe\]/.test(m.text())) console.log('[console]', m.text()); });
    await openApp(page);
    await menu(page, 'edit', 'openPrefs');
    await page.getByTestId('prefs-tab-transcription').click();
    await page.getByTestId('prefs-tr-auto').check();
    await page.getByTestId('dialog-close').click();
    await importFiles(page, ['talk-ko-16s.mp3']);
    await captionsWs(page);
    await tab(page, '프로젝트');
    await asset(page, 'talk-ko-16s.mp3').click();
    await tabExact(page, '전사문');
    await page.getByTestId('tr-mode-src').click();
    await waitTranscribed(page, 150_000);
    const n = await page.getByTestId('tr-word').count();
    expect(n).toBeGreaterThan(20);
    // 첫 두 문장(정답의 앞 두 문장) 글자 오류율
    const text = (await page.getByTestId('tr-word').allTextContents()).join('');
    const ref = REF.utterances.filter((u) => u.t1 <= 16).map((u) => u.text).join('');
    expect(lev(norm(text), norm(ref)) / norm(ref).length).toBeLessThan(0.3);
    // 작업 내역에 한 줄
    await tabExact(page, '작업 내역');
    await expect(page.getByTestId('history-entry').filter({ hasText: '전사: talk-ko-16s.mp3' })).toHaveCount(1);
    await tabExact(page, '전사문');
    // 한글이 든 경로의 파일은 Playwright가 제대로 넘기지 못한다(영문 임시 폴더에)
    const bad = path.join(OUT, 'bad-transcript.json');
    fs.writeFileSync(bad, '{"rate": 44100}');
    await page.getByTestId('tr-import').setInputFiles(bad);
    await expect(page.getByTestId('tr-import-error')).toBeVisible();
    await expect(page.getByTestId('tr-word')).toHaveCount(n);
  });
});

test('C2 문장을 지우면 타임라인이 그 구간만큼 잘리고 뒤가 당겨진다, 되돌리기', async ({ page }) => {
  await setupInterview(page);
  const box = page.getByTestId('tr-seq-text');
  const words = box.getByTestId('tr-word');
  const n0 = await words.count();
  const d0 = await seqDur(page);
  expect(d0).toBe(18000);
  const par = box.getByTestId('tr-par').nth(4);
  const pw = par.getByTestId('tr-word');
  const k = await pw.count();
  const sentence = (await pw.allTextContents()).join('').trim();
  const first = Number(await pw.first().getAttribute('data-start'));
  const nextPar = box.getByTestId('tr-par').nth(5);
  const nextText = (await nextPar.getByTestId('tr-word').allTextContents()).join('');
  const nextStart = Number(await nextPar.getByTestId('tr-word').first().getAttribute('data-start'));
  await pw.first().click();
  await pw.last().click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('tr-seq-count')).toContainText(`${k}단어 고름`);
  await page.getByTestId('tr-delete').click();
  await expect(words).toHaveCount(n0 - k);
  const d1 = await seqDur(page);
  const cut = d0 - d1;
  console.log(`[C2] "${sentence.slice(0, 30)}…" ${k}단어 → ${cut}프레임 잘림`);
  expect(cut).toBeGreaterThan(0);
  expect(cut).toBeLessThanOrEqual(nextStart - first + 2);
  // 지운 문장은 없고, 다음 문장은 그만큼 앞으로
  const all = (await words.allTextContents()).join('');
  expect(all).not.toContain(sentence);
  expect(all).toContain(nextText);
  const moved = box.getByTestId('tr-word').filter({ hasText: nextText.split(' ')[0] }).first();
  expect(Math.abs(Number(await moved.getAttribute('data-start')) - (nextStart - cut))).toBeLessThanOrEqual(1);
  // 비디오·오디오 둘 다 두 조각, 둘째 조각 원본 위치 = 잘라 낸 끝
  const v = await clips(page, 'V1');
  const a = await clips(page, 'A1');
  expect(v).toHaveLength(2);
  expect(a.map((c) => [c.start, c.srcIn])).toEqual(v.map((c) => [c.start, c.srcIn]));
  expect(v[1].srcIn - v[0].duration).toBe(cut);
  // 되돌리기 한 번 = 원래대로
  await page.keyboard.press('Control+z');
  await expect(words).toHaveCount(n0);
  expect(await seqDur(page)).toBe(d0);
  // 단어를 누르면 재생 헤드가 그 단어로
  await words.nth(30).click();
  await expect(page.getByTestId('timeline-playhead')).toHaveAttribute('data-frame', String(await words.nth(30).getAttribute('data-start')));
  await expect(words.nth(30)).toHaveAttribute('data-now', 'true');
  // Delete 키로도 지운다
  await words.nth(30).click({ modifiers: ['Shift'] });
  await box.press('Delete');
  await expect(words).toHaveCount(n0 - 1);
});

test('C2 소스 전사문에서 고른 글을 시퀀스에 덮어쓰기(인·아웃 = 그 글)', async ({ page }) => {
  await setupInterview(page);
  const t = JSON.parse(fs.readFileSync(FIX('interview-ko.transcript.json'), 'utf8')) as TJson;
  // 빈 새 시퀀스
  await tab(page, '프로젝트');
  await page.getByTestId('sequence-add').click();
  await asset(page, NAME).click();
  await tabExact(page, '전사문');
  await page.getByTestId('tr-mode-src').click();
  const seg = t.segments[2];
  const par = page.getByTestId('tr-text').getByTestId('tr-par').nth(2);
  await par.getByTestId('tr-word').first().click();
  await par.getByTestId('tr-word').last().click({ modifiers: ['Shift'] });
  await page.getByTestId('tr-src-overwrite').click();
  const v = await clips(page, 'V1');
  expect(v).toHaveLength(1);
  const inF = Math.floor((seg.t0 / t.rate) * 30);
  const outF = Math.ceil((seg.words[seg.words.length - 1].t1 / t.rate) * 30);
  expect(v[0].srcIn).toBe(inF);
  expect(v[0].duration).toBe(outF - inF + 1);
  // 시퀀스 전사문 = 그 문장
  await page.getByTestId('tr-mode-seq').click();
  await expect(page.getByTestId('tr-seq-text').getByTestId('tr-word')).toHaveCount(seg.words.length);
});

test('C3 침묵 일괄 삭제: 긴 쉼 6곳 + 끝 침묵을 찾아 한 번에 지운다(말은 그대로)', async ({ page }) => {
  await setupInterview(page);
  const words = page.getByTestId('tr-seq-text').getByTestId('tr-word');
  const n0 = await words.count();
  const text0 = (await words.allTextContents()).join('');
  await page.getByTestId('tr-pause-find').click();
  const res = page.getByTestId('tr-pause-result');
  await expect(res).toBeVisible({ timeout: 60_000 });
  const ranges = JSON.parse((await res.getAttribute('data-ranges'))!) as { from: number; to: number }[];
  console.log(`[C3] 찾은 구간 ${JSON.stringify(ranges)}`);
  expect(Number(await res.getAttribute('data-fillers'))).toBe(0);
  expect(ranges).toHaveLength(REF.longSilences.length + 1);
  // 정답 긴 쉼(3초) 안쪽에 있고, 2초 넘게 잡는다
  REF.longSilences.forEach(([a, b], i) => {
    expect(ranges[i].from).toBeGreaterThanOrEqual(Math.floor(a * 30) - 3);
    expect(ranges[i].to).toBeLessThanOrEqual(Math.ceil(b * 30) + 3);
    expect(ranges[i].to - ranges[i].from).toBeGreaterThan(60);
  });
  expect(ranges[ranges.length - 1].to).toBe(18000);
  const frames = Number(await res.getAttribute('data-frames'));
  await page.getByTestId('tr-pause-apply').click();
  expect(await seqDur(page)).toBe(18000 - frames);
  // 말은 하나도 잘리지 않았다
  const after = await words.allTextContents();
  if (after.length !== n0) console.log(`[C3] 사라진 단어: ${JSON.stringify((await words.allTextContents()).length)} / ${n0}`, text0.length, after.join('').length);
  await expect(words).toHaveCount(n0);
  expect((await words.allTextContents()).join('')).toBe(text0);
  expect((await clips(page, 'V1')).length).toBe(REF.longSilences.length + 1);
  // 작업 내역 한 줄로 되돌린다
  await page.keyboard.press('Control+z');
  expect(await seqDur(page)).toBe(18000);
});

/** 프로그램 모니터에서 세로 [y0, y1] 띠의 화소 수(조건별) */
async function band(page: Page, y0: number, y1: number) {
  const c = page.getByTestId('program-canvas');
  await expect(c).toHaveAttribute('data-ready', 'true');
  return c.evaluate((el: HTMLCanvasElement, [a, b]) => {
    const g = el.getContext('2d')!;
    const top = Math.floor(el.height * a);
    const d = g.getImageData(0, top, el.width, Math.floor(el.height * b) - top).data;
    let white = 0; let red = 0; let yellow = 0; let dark = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]; const gg = d[i + 1]; const bb = d[i + 2];
      if (r > 200 && gg > 200 && bb > 200) white++;
      if (r > 200 && gg < 60 && bb < 60) red++;
      if (r > 200 && gg > 170 && bb < 90) yellow++;
      if (r < 25 && gg < 25 && bb < 25) dark++;
    }
    return { white, red, yellow, dark };
  }, [y0, y1]);
}

async function goFrame(page: Page, f: number) {
  await tab(page, '타임라인');
  await setPlayhead(page, tc(f));
  await expect(page.getByTestId('program-canvas')).toHaveAttribute('data-frame', String(f));
}

test('C4·C5 자막 만들기: 타임라인 자막 줄, 화면 자막, 모양(배경·위치)·단어 강조·나타나기, 내보내기에 새김', async ({ page }) => {
  await setupInterview(page);
  await tabExact(page, '자막');
  await page.getByTestId('cap-make').click();
  const items = page.getByTestId('cap-item');
  const n = Number(await page.getByTestId('cap-items').getAttribute('data-count'));
  console.log(`[C4] 자막 ${n}개`);
  expect(n).toBeGreaterThan(80);
  await expect(page.getByTestId('caption-block')).toHaveCount(n);
  await expect(page.getByTestId('caption-lane')).toHaveAttribute('data-lang', 'ko');
  // 겹치지 않고, 글자 수 제한(32)
  const spans = await items.evaluateAll((els) => els.map((e) => [Number((e as HTMLElement).dataset.start), Number((e as HTMLElement).dataset.end)]));
  for (let i = 1; i < spans.length; i++) expect(spans[i - 1][1]).toBeLessThanOrEqual(spans[i][0]);
  const texts = await page.getByTestId('cap-item-text').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  expect(texts.every((x) => x.length <= 32 || !x.includes(' '))).toBe(true);
  // 화면: 자막 안 프레임에는 아래쪽에 흰 글과 어두운 배경, 자막 밖(첫 자막 전)은 없음
  const [s3, e3] = spans[3];
  const mid = Math.round((s3 + e3) / 2);
  await goFrame(page, mid);
  const on = await band(page, 0.78, 0.95);
  expect(on.white).toBeGreaterThan(300);
  expect(on.dark).toBeGreaterThan(5000);
  await goFrame(page, Math.max(0, spans[0][0] - 5));
  expect((await band(page, 0.78, 0.95)).white).toBe(0);
  // 모양: 배경 빨강 100%, 위치 위로
  await goFrame(page, mid);
  await tabExact(page, '자막');
  await page.getByTestId('cap-style-bg').fill('#ff0000');
  const op = page.getByTestId('cap-style-bgOpacity');
  await op.fill('100');
  await op.press('Enter');
  await expect.poll(async () => (await band(page, 0.78, 0.95)).red, { timeout: 10_000 }).toBeGreaterThan(5000);
  const y = page.getByTestId('cap-style-y');
  await y.fill('15');
  await y.press('Enter');
  await expect.poll(async () => (await band(page, 0.05, 0.25)).red, { timeout: 10_000 }).toBeGreaterThan(5000);
  expect((await band(page, 0.78, 0.95)).red).toBe(0);
  // C5 단어 강조: 지금 말하는 단어만 강조 색
  await page.getByTestId('cap-style-anim').selectOption('highlight');
  await expect.poll(async () => (await band(page, 0.05, 0.25)).yellow, { timeout: 10_000 }).toBeGreaterThan(50);
  const hl = await band(page, 0.05, 0.25);
  expect(hl.white).toBeGreaterThan(hl.yellow); // 나머지 단어는 흰색
  // 한 단어씩 나타나기: 자막 처음엔 글이 적고 끝으로 갈수록 많다
  await tabExact(page, '자막');
  await page.getByTestId('cap-style-anim').selectOption('reveal');
  await goFrame(page, s3 + 1);
  const early = (await band(page, 0.05, 0.25)).white;
  await goFrame(page, e3 - 2);
  const late = (await band(page, 0.05, 0.25)).white;
  console.log(`[C5] 한 단어씩: 처음 ${early} → 끝 ${late} 화소`);
  expect(late).toBeGreaterThan(early * 1.5);
  // 내보내기(새로고침 전: 파일 선택 창으로 가져온 원본은 새로고침하면 연결이 끊긴다). 자막 하나 구간(1초)만, 새긴 파일은 위쪽에 빨간 상자
  await tabExact(page, '자막');
  await page.getByTestId('cap-style-anim').selectOption('none');
  await setSeqInOut(page, tc(mid - 15), tc(mid + 14));
  const files: string[] = [];
  page.on('download', (d) => { void saveDownload(d).then((f) => files.push(f)); });
  const exportOnce = async (burn: boolean, name: string) => {
    await openExport(page);
    await page.getByTestId('export-range').selectOption('inout');
    await page.getByTestId('export-width').fill('640');
    await page.getByTestId('export-height').fill('360');
    const cb = page.getByTestId('export-captions');
    if (burn) await cb.check(); else await cb.uncheck();
    await page.getByTestId('export-name').fill(name);
    await page.getByTestId('export-start').click();
  };
  await exportOnce(true, 'm7-burn');
  await expect.poll(() => files.length, { timeout: 120_000 }).toBe(1);
  await exportOnce(false, 'm7-clean');
  await expect.poll(() => files.length, { timeout: 120_000 }).toBe(2);
  const redIn = (f: string) => {
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', 'select=eq(n\\,15),scale=64:36:flags=area', '-vsync', '0', '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    let n2 = 0;
    for (let yy = 2; yy < 9; yy++) for (let x = 0; x < 64; x++) { const i = (yy * 64 + x) * 3; if (raw[i] > 180 && raw[i + 1] < 80 && raw[i + 2] < 80) n2++; }
    return n2;
  };
  const burned = files.find((f) => f.includes('m7-burn'))!;
  const clean = files.find((f) => f.includes('m7-clean'))!;
  console.log(`[C4] 내보낸 파일 위쪽 빨간 칸: 새김 ${redIn(burned)} · 안 새김 ${redIn(clean)}`);
  expect(redIn(burned)).toBeGreaterThan(20);
  expect(redIn(clean)).toBe(0);
  // 자막 글 고치기 → 화면·타임라인 반영, 새로고침 뒤 유지
  await tabExact(page, '자막');
  await page.getByTestId('cap-style-anim').selectOption('none');
  const it3 = page.getByTestId('cap-item-text').nth(3);
  await it3.fill('고친 자막');
  await it3.press('Enter');
  await expect(page.getByTestId('caption-block').nth(3)).toHaveText('고친 자막');
  await reloadApp(page);
  await tab(page, '타임라인');
  await expect(page.getByTestId('caption-block').nth(3)).toHaveText('고친 자막');
});

test('C7 SRT·VTT 내보내기 → 가져오기 왕복(시각 1프레임 이내·글 같음), 문장 삭제 뒤 자막도 당겨짐', async ({ page }) => {
  await setupInterview(page);
  await tabExact(page, '자막');
  await page.getByTestId('cap-make').click();
  const items = page.getByTestId('cap-item');
  const read = () => items.evaluateAll((els) => els.map((e) => [Number((e as HTMLElement).dataset.start), Number((e as HTMLElement).dataset.end)]));
  const base = await read();
  const baseText = await page.getByTestId('cap-item-text').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  const srt = await downloadOf(page, () => page.getByTestId('cap-export-srt').click());
  const body = fs.readFileSync(srt, 'utf8');
  expect(body.split(/\n\n/).filter((b) => b.includes('-->')).length).toBe(base.length);
  expect(body).toMatch(/^1\n\d\d:\d\d:\d\d,\d\d\d --> \d\d:\d\d:\d\d,\d\d\d\n/);
  const vtt = await downloadOf(page, () => page.getByTestId('cap-export-vtt').click());
  expect(fs.readFileSync(vtt, 'utf8').startsWith('WEBVTT')).toBe(true);
  for (const f of [srt, vtt]) {
    await page.getByTestId('cap-import').setInputFiles(f);
    await expect(page.getByTestId('cap-items')).toHaveAttribute('data-count', String(base.length));
    const back = await read();
    back.forEach(([a, b], i) => { expect(Math.abs(a - base[i][0])).toBeLessThanOrEqual(1); expect(Math.abs(b - base[i][1])).toBeLessThanOrEqual(1); });
    const txt = await page.getByTestId('cap-item-text').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    expect(txt).toEqual(baseText);
  }
  // 트랙 3개(만든 것·SRT·VTT), 화면에는 하나만
  await expect(page.getByTestId('caption-lane')).toHaveCount(3);
  await expect(page.getByTestId('caption-visible').and(page.locator('[aria-pressed="true"]'))).toHaveCount(1);
  // 글 지우기(리플) → 보이는 자막 트랙도 같이 당겨진다
  await tabExact(page, '전사문');
  const box = page.getByTestId('tr-seq-text');
  const par = box.getByTestId('tr-par').nth(1);
  await par.getByTestId('tr-word').first().click();
  await par.getByTestId('tr-word').last().click({ modifiers: ['Shift'] });
  const d0 = await seqDur(page);
  await page.getByTestId('tr-delete').click();
  const cut = d0 - (await seqDur(page));
  expect(cut).toBeGreaterThan(0);
  await tabExact(page, '자막');
  const after = await read();
  expect(Math.abs(after[after.length - 1][0] - (base[base.length - 1][0] - cut))).toBeLessThanOrEqual(1);
});

test('C6 영어 번역 자막: 키가 없으면 안내, 키가 있으면 같은 시각으로 번역 트랙(외부 API는 가짜 응답)', async ({ page }) => {
  const calls: { headers: Record<string, string>; body: { model: string; messages: { content: string }[] } }[] = [];
  await page.route('https://api.anthropic.com/v1/messages', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' } });
      return;
    }
    const body = JSON.parse(req.postData()!);
    calls.push({ headers: req.headers(), body });
    const lines = JSON.parse(body.messages[0].content.split('\n').pop()!) as string[];
    const out = lines.map((_, i) => `EN ${calls.length}-${i + 1}`);
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(out) }] }) });
  });
  await setupInterview(page);
  await tabExact(page, '자막');
  await page.getByTestId('cap-make').click();
  const n = Number(await page.getByTestId('cap-items').getAttribute('data-count'));
  await expect(page.getByTestId('cap-tr-nokey')).toBeVisible();
  await menu(page, 'edit', 'openPrefs');
  await page.getByTestId('prefs-tab-ai').click();
  await page.getByTestId('prefs-ai-key').fill('test-key-123');
  await page.getByTestId('dialog-close').click();
  await tabExact(page, '자막');
  await page.getByTestId('cap-tr-lang').selectOption('en');
  await page.getByTestId('cap-translate').click();
  await expect(page.getByTestId('cap-track')).toContainText('자막 (영어)');
  await expect(page.getByTestId('cap-items')).toHaveAttribute('data-count', String(n));
  expect(calls).toHaveLength(Math.ceil(n / 60));
  expect(calls[0].headers['x-api-key']).toBe('test-key-123');
  expect(calls[0].body.model).toBe('claude-haiku-5-5');
  expect(calls[0].body.messages[0].content).toContain('to English');
  await expect(page.getByTestId('cap-item-text').first()).toHaveValue('EN 1-1');
  // 번역 트랙 시각 = 원래 트랙 시각, 화면에는 번역 트랙만
  const ko = page.locator('[data-testid="caption-lane"][data-lang="ko"]').getByTestId('caption-block');
  const enb = page.locator('[data-testid="caption-lane"][data-lang="en"]').getByTestId('caption-block');
  expect(await enb.evaluateAll((e) => e.map((x) => (x as HTMLElement).dataset.start))).toEqual(await ko.evaluateAll((e) => e.map((x) => (x as HTMLElement).dataset.start)));
  await expect(page.locator('[data-testid="caption-header"][data-lang="en"]').getByTestId('caption-visible')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-testid="caption-header"][data-lang="ko"]').getByTestId('caption-visible')).toHaveAttribute('aria-pressed', 'false');
  // 화면에 번역 자막
  const first = await enb.first().getAttribute('data-start');
  await goFrame(page, Number(first) + 3);
  await expect.poll(async () => (await band(page, 0.78, 0.95)).white, { timeout: 10_000 }).toBeGreaterThan(100);
  // 응답 줄 수가 틀리면 오류를 알리고 트랙을 만들지 않는다
  await page.unroute('https://api.anthropic.com/v1/messages');
  await page.route('https://api.anthropic.com/v1/messages', (route) => route.fulfill(route.request().method() === 'OPTIONS'
    ? { status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' } }
    : { status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ content: [{ type: 'text', text: '["only one"]' }] }) }));
  await tabExact(page, '자막');
  await page.getByTestId('cap-tr-lang').selectOption('ja');
  await page.getByTestId('cap-translate').click();
  await expect(page.getByTestId('cap-tr-error')).toContainText('줄 수');
  await expect(page.getByTestId('caption-lane')).toHaveCount(2);
});
