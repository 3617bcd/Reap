import { test, expect, type Page, type Route } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openApp, menu, reloadApp } from './helpers';
import { FIX, asset, importFiles } from './media-helpers';
import { clipEl, clips, tab } from './edit-helpers';
import { tabExact, tc } from './fx-helpers';

/**
 * M8 전반부 완료 기준: 자연어 검색으로 클립 찾기(A10) / 장면 전환 자동 분할(B9) / 잡음 제거(F8) /
 * 어시스턴트가 "장면별로 빈 정리"·"선택 클립으로 스트링아웃"을 명령 버스로 실행하고 되돌리기(J3) /
 * 생성 기능은 제공자 키가 없으면 비활성 안내(J1·J2·J4·F9), 키가 있으면 요청 → 상태 확인 → 결과(외부 API는 가짜 응답) / AI 모델 설정(J5).
 */
test.describe.configure({ timeout: 300_000 });

/* eslint-disable @typescript-eslint/no-explicit-any */
type Proj = any;
const proj = (page: Page): Promise<Proj> => page.evaluate(() => (window as any).__reaProject());
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rea-m8-'));

async function placeOnNewSequence(page: Page, name: string) {
  await page.getByTestId('sequence-add').click();
  await asset(page, name).first().click();
  await tab(page, '소스 모니터');
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
}

async function searchFor(page: Page, q: string, ms = 30_000) {
  await page.getByTestId('search-input').fill(q);
  await page.getByTestId('search-run').click();
  await expect(page.getByTestId('search-results')).toBeVisible({ timeout: ms });
  return page.getByTestId('search-hit').evaluateAll((els) => els.map((e) => {
    const d = (e as HTMLElement).dataset;
    return { asset: d.asset!, from: Number(d.from), to: Number(d.to), score: Number(d.score), text: e.textContent ?? '' };
  }));
}

async function ask(page: Page, text: string) {
  const before = await page.getByTestId('asst-entry').count();
  await page.getByTestId('asst-input').fill(text);
  await page.getByTestId('asst-send').click();
  await expect(page.getByTestId('asst-entry')).toHaveCount(before + 1);
  await expect(page.getByTestId('asst-send')).not.toHaveText('하는 중…', { timeout: 60_000 });
  return page.getByTestId('asst-entry').last();
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST' };
async function fake(route: Route, body: unknown, status = 200, contentType = 'application/json') {
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
  return route.fulfill({ status, headers: CORS, contentType, body: typeof body === 'string' || Buffer.isBuffer(body) ? body as string : JSON.stringify(body) });
}

async function setKeys(page: Page, o: { google?: string; eleven?: string; cap?: number }) {
  await menu(page, 'edit', 'openPrefs');
  await page.getByTestId('prefs-tab-ai').click();
  if (o.google !== undefined) await page.getByTestId('prefs-gen-google').fill(o.google);
  if (o.eleven !== undefined) await page.getByTestId('prefs-gen-eleven').fill(o.eleven);
  if (o.cap !== undefined) await page.getByTestId('prefs-gen-cap').fill(String(o.cap));
  await page.getByTestId('dialog-close').click();
}

/** 10 ms가 아니라 100 ms 창 RMS(dB)에서: 앞 침묵(0.2~1.3초) 바닥, 말 구간(2~15초) 위쪽 30% 평균 */
async function mixLevels(page: Page, toFrame: number) {
  const r = await page.evaluate((to) => (window as any).__reaMix(0, to, 100), toFrame);
  const p = (db: number) => 10 ** (db / 10);
  const db = (x: number) => 10 * Math.log10(x);
  const l: number[] = r.l;
  const floor = db(l.slice(2, 13).map(p).reduce((a, b) => a + b, 0) / 11);
  const speech = l.slice(20, 150).sort((a, b) => b - a).slice(0, 39);
  const loud = db(speech.map(p).reduce((a, b) => a + b, 0) / speech.length);
  return { floor, loud };
}

test('A10 자연어 검색: 화면 색·움직임·대사로 클립과 구간을 찾고, 누르면 그 자리를 소스 모니터에 연다', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['red.png', 'blue.png', 'scenes.mp4', 'interview-ko.mp4']);
  // 인터뷰 전사문(M7에서 이 앱이 만든 것)
  await asset(page, 'interview-ko.mp4').click();
  await tabExact(page, '전사문');
  await page.getByTestId('tr-mode-src').click();
  await page.getByTestId('tr-import').setInputFiles(FIX('interview-ko.transcript.json'));
  await expect(page.getByTestId('tr-text')).toBeVisible();

  await menu(page, 'ai', 'openSearch');
  // 첫 검색은 분석이 없는 영상·그림 4개를 먼저 분석한다(10분 인터뷰 포함)
  const t0 = Date.now();
  let hits = await searchFor(page, '파란 화면', 280_000);
  const analyzeSec = (Date.now() - t0) / 1000;
  console.log(`[A10] 화면 분석 4개(10분 영상 포함) + 첫 검색: ${analyzeSec.toFixed(1)}초`);
  // 온통 파란 그림과 온통 파란 장면(270~359)이 맨 위 둘
  expect(hits.slice(0, 2).map((h) => h.asset).sort()).toEqual(['blue.png', 'scenes.mp4']);
  const blueScene = hits.slice(0, 2).find((h) => h.asset === 'scenes.mp4')!;
  expect(blueScene.from).toBeGreaterThanOrEqual(255);
  expect(blueScene.from).toBeLessThanOrEqual(285);
  expect(blueScene.to).toBe(360);
  expect(hits.some((h) => h.asset === 'red.png' || h.asset === 'interview-ko.mp4')).toBe(false);

  hits = await searchFor(page, '빨간');
  expect(hits[0].asset).toBe('red.png');
  const red = hits.find((h) => h.asset === 'scenes.mp4');
  // 빨간 장면은 컷(90)에서 시작한다. 다음 장면 앞부분(시험 무늬의 붉은 띠)까지 이어질 수 있다
  expect(red && red.from >= 75 && red.from <= 105 && red.to <= 210, `빨간 장면 90~164: ${JSON.stringify(red)}`).toBe(true);

  hits = await searchFor(page, '움직이는 영상');
  expect(hits.every((h) => h.asset !== 'red.png' && h.asset !== 'blue.png')).toBe(true);
  expect(hits.some((h) => h.asset === 'scenes.mp4' && h.from < 240 && h.to > 180), '빠르게 팬하는 장면(165~269)').toBe(true);
  expect(hits.some((h) => h.asset === 'interview-ko.mp4')).toBe(false); // 회색 정지 화면

  // 대사: "커피"가 든 문장 → 그 단어 시각
  const T = JSON.parse(fs.readFileSync(FIX('interview-ko.transcript.json'), 'utf8'));
  const w = T.segments.flatMap((s: any) => s.words).find((x: any) => x.text.includes('커피'));
  hits = await searchFor(page, '커피 이야기');
  const coffee = hits.find((h) => h.asset === 'interview-ko.mp4')!;
  expect(coffee).toBeTruthy();
  expect(Math.abs(coffee.from - Math.floor((w.t0 / 16000) * 30))).toBeLessThanOrEqual(1);
  expect(coffee.text).toContain('커피');
  await page.getByTestId('search-hit').filter({ hasText: 'interview-ko.mp4' }).first().getByRole('button').click();
  await expect(page.getByTestId('source-tc')).toHaveValue(tc(coffee.from));

  // 따옴표 구절·없는 말
  hits = await searchFor(page, '"전해지기 위해서는"');
  expect(hits[0].asset).toBe('interview-ko.mp4');
  hits = await searchFor(page, '우주선');
  expect(hits).toHaveLength(0);
  // 분석은 자산에 저장되어 다시 하지 않는다
  const p = await proj(page);
  expect(p.assets.filter((a: any) => a.analysis).length).toBe(4);
  expect(p.assets.find((a: any) => a.name === 'scenes.mp4').analysis.cuts).toEqual([90, 165, 270]);
});

test('B9 장면 전환: 고른 클립을 컷마다 정확히 자르고, 서브클립·마커로도 만들며, 되돌리기 한 번', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['scenes.mp4']);
  await placeOnNewSequence(page, 'scenes.mp4');
  await expect(page.getByTestId('timeline-clip')).toHaveCount(1);
  await clipEl(page, 'V1', 0).click();
  await tabExact(page, '검색');
  await page.getByTestId('scene-cut').click();
  await expect(page.getByTestId('scene-msg')).toContainText('3곳', { timeout: 60_000 });
  await tab(page, '타임라인');
  expect((await clips(page, 'V1')).map((c) => [c.start, c.duration, c.srcIn])).toEqual([[0, 90, 0], [90, 75, 90], [165, 105, 165], [270, 90, 270]]);
  await menu(page, 'edit', 'undo');
  expect((await clips(page, 'V1')).map((c) => [c.start, c.duration])).toEqual([[0, 360]]);
  // 서브클립: 프로젝트에서 고른 영상
  await tab(page, '프로젝트');
  await asset(page, 'scenes.mp4').first().click();
  await tabExact(page, '검색');
  await page.getByTestId('scene-subclips').click();
  await expect(page.getByTestId('scene-msg')).toContainText('서브클립');
  await expect(asset(page, 'scenes.mp4 장면')).toHaveCount(4);
  const p = await proj(page);
  expect(p.assets.filter((a: any) => a.subclip).map((a: any) => [a.subclip.inFrame, a.subclip.outFrame])).toEqual([[0, 89], [90, 164], [165, 269], [270, 359]]);
  // 마커(AI 메뉴)
  await tab(page, '프로젝트');
  await asset(page, 'scenes.mp4').first().click();
  await menu(page, 'ai', 'sceneMarkers');
  await expect.poll(async () => (await proj(page)).assets.find((a: any) => a.name === 'scenes.mp4').markers.map((m: any) => m.frame)).toEqual([90, 165, 270]);
});

test('F8 잡음 제거: 고른 오디오 클립의 잡음 바닥이 15 dB 넘게 내려가고 말소리는 남으며, 되돌리기 한 번이면 원래 소리', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['talk-noisy.wav']);
  await placeOnNewSequence(page, 'talk-noisy.wav');
  const [c] = await clips(page, 'A1');
  const end = c.start + c.duration;
  const before = await mixLevels(page, end);
  await clipEl(page, 'A1', 0).click();
  await tabExact(page, '생성');
  const t0 = Date.now();
  await page.getByTestId('enhance-run').click();
  await expect(page.getByTestId('enhance-msg')).toContainText('클립 1개', { timeout: 120_000 });
  console.log(`[F8] 18초 소리 향상: ${((Date.now() - t0) / 1000).toFixed(1)}초`);
  await tab(page, '타임라인');
  expect((await clips(page, 'A1')).map((x) => [x.start, x.duration, x.name])).toEqual([[0, c.duration, 'talk-noisy (음성 향상).wav']]);
  const after = await mixLevels(page, end);
  console.log(`[F8] 바닥 ${before.floor.toFixed(1)} → ${after.floor.toFixed(1)} dB, 말 ${before.loud.toFixed(1)} → ${after.loud.toFixed(1)} dB`);
  expect(before.floor - after.floor).toBeGreaterThan(15);
  expect((after.loud - after.floor) - (before.loud - before.floor)).toBeGreaterThan(15);
  expect(after.loud).toBeGreaterThan(-30);
  await menu(page, 'edit', 'undo');
  expect((await clips(page, 'A1'))[0].name).toBe('talk-noisy.wav');
  const back = await mixLevels(page, end);
  expect(Math.abs(back.floor - before.floor)).toBeLessThan(0.5);
  // 원본 자산은 그대로, 새 자산은 프로젝트에 남는다
  await expect(asset(page, 'talk-noisy (음성 향상).wav')).toHaveCount(1);
});

test('J3 어시스턴트(이 컴퓨터): 장면별 빈 정리·선택 스트링아웃·마커·러프컷을 명령 버스로 실행하고 한 번에 되돌린다', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['scene-set/sc01-wide.webm', 'scene-set/sc01-close.mov', 'scene-set/sc02-wide.mp4', 'talk-clean.wav']);
  await menu(page, 'ai', 'openAssistant');
  await expect(page.getByTestId('asst-engine')).toContainText('이 컴퓨터');
  let e = await ask(page, '장면별로 빈 정리해줘');
  await expect(e).toHaveAttribute('data-executed', 'true');
  await expect(e.getByTestId('asst-outcome')).toContainText('장면 1(2), 장면 2(1)');
  let p = await proj(page);
  expect(p.bins.map((b: any) => b.name)).toEqual(['장면 1', '장면 2']);
  const binOf = (n: string) => p.bins.find((b: any) => b.id === p.assets.find((a: any) => a.name === n).binId)?.name ?? null;
  expect([binOf('sc01-wide.webm'), binOf('sc01-close.mov'), binOf('sc02-wide.mp4'), binOf('talk-clean.wav')]).toEqual(['장면 1', '장면 1', '장면 2', null]);
  await tab(page, '프로젝트');
  await expect(page.getByTestId('bin-item')).toHaveCount(2);
  // 되돌리기 한 번 = 요청 전체
  await tabExact(page, '어시스턴트');
  await page.getByTestId('asst-undo').click();
  p = await proj(page);
  expect(p.bins).toEqual([]);
  expect(p.assets.every((a: any) => a.binId === null)).toBe(true);

  // 선택 스트링아웃: 고른 순서대로
  await tab(page, '프로젝트');
  await asset(page, 'sc02-wide.mp4').click();
  await asset(page, 'sc01-wide.webm').click({ modifiers: ['ControlOrMeta'] });
  await tabExact(page, '어시스턴트');
  e = await ask(page, '선택한 클립으로 스트링아웃 만들어줘');
  await expect(e).toHaveAttribute('data-executed', 'true');
  await tab(page, '타임라인');
  const v = await clips(page, 'V1');
  expect(v.map((x) => x.name)).toEqual(['sc02-wide.mp4', 'sc01-wide.webm']);
  expect(v[1].start).toBe(v[0].duration);
  const dur = v[1].start + v[1].duration;
  // 마커 일괄
  await tabExact(page, '어시스턴트');
  e = await ask(page, '2초마다 마커 달아줘');
  await expect(e.getByTestId('asst-outcome')).toContainText(`마커 ${Math.ceil(dur / 60)}개`);
  await expect(page.getByTestId('seq-marker-item')).toHaveCount(Math.ceil(dur / 60));
  await menu(page, 'edit', 'undo');
  await expect(page.getByTestId('seq-marker-item')).toHaveCount(0);
  await menu(page, 'edit', 'undo');
  expect((await proj(page)).sequences).toHaveLength(0);

  // 러프컷: 0.5초 넘는 침묵을 뺀다(앞 2.1초 침묵·가운데 0.9초 쉼·끝)
  await tab(page, '프로젝트');
  await asset(page, 'talk-clean.wav').click();
  await tabExact(page, '어시스턴트');
  e = await ask(page, '고른 클립으로 러프컷 만들어줘 0.5초 넘는 침묵 빼고');
  await expect(e).toHaveAttribute('data-executed', 'true');
  p = await proj(page);
  const rc = p.sequences[0];
  const a1 = rc.clips.filter((x: any) => x.trackId === rc.tracks.find((t: any) => t.kind === 'audio').id).sort((x: any, y: any) => x.start - y.start);
  expect(a1.length).toBe(2);
  expect(a1[0].srcIn).toBeGreaterThan(50); // 앞 침묵(약 2.1초 = 63프레임)에서 여유 4프레임만 남김
  expect(a1[0].srcIn).toBeLessThan(63);
  const total = a1.reduce((s: number, x: any) => s + x.duration, 0);
  expect(total).toBeLessThan(537 - 60);
  expect(a1[1].start).toBe(a1[0].duration);

  // 모르는 말
  e = await ask(page, '오늘 날씨 어때');
  await expect(e).toHaveAttribute('data-executed', 'false');
  await expect(e.getByTestId('asst-reply')).toContainText('알아듣지 못했습니다');
});

test('J3 어시스턴트(Claude): 도구 목록·프로젝트 요약을 보내고, 받은 도구 호출을 한 명령으로 실행한다', async ({ page }) => {
  const calls: any[] = [];
  await page.route('https://api.anthropic.com/v1/messages', async (route) => {
    if (route.request().method() !== 'OPTIONS') calls.push({ headers: route.request().headers(), body: route.request().postDataJSON() });
    await fake(route, { content: [
      { type: 'text', text: '장면별로 빈을 만들고 이름 순서로 이어 붙이겠습니다.' },
      { type: 'tool_use', id: 't1', name: 'organize_bins', input: { by: 'scene' } },
      { type: 'tool_use', id: 't2', name: 'make_stringout', input: { source: 'all', order: 'name', name: '초벌' } },
      { type: 'tool_use', id: 't3', name: 'no_such_tool', input: {} },
    ] });
  });
  await openApp(page);
  await importFiles(page, ['scene-set/sc01-wide.webm', 'scene-set/sc01-close.mov', 'scene-set/sc02-wide.mp4', 'talk-clean.wav']);
  await menu(page, 'edit', 'openPrefs');
  await page.getByTestId('prefs-tab-ai').click();
  await page.getByTestId('prefs-ai-key').fill('test-key-123');
  await page.getByTestId('prefs-asst-engine').selectOption('claude');
  await page.getByTestId('dialog-close').click();
  await menu(page, 'ai', 'openAssistant');
  await expect(page.getByTestId('asst-engine')).toContainText('Claude');
  const e = await ask(page, '촬영본 정리하고 초벌 하나 만들어줘');
  await expect(e).toHaveAttribute('data-engine', 'claude');
  await expect(e.getByTestId('asst-reply')).toContainText('이어 붙이겠습니다');
  await expect(e.getByTestId('asst-outcome')).toHaveCount(2);
  expect(calls).toHaveLength(1);
  expect(calls[0].headers['x-api-key']).toBe('test-key-123');
  expect(calls[0].body.tools.map((t: any) => t.name)).toEqual(['organize_bins', 'add_markers', 'make_stringout', 'rough_cut', 'find_media', 'split_scenes', 'make_animatic', 'list_shots', 'replace_shot']);
  expect(calls[0].body.system).toContain('sc02-wide.mp4');
  expect(calls[0].body.messages[0].content).toBe('촬영본 정리하고 초벌 하나 만들어줘');
  let p = await proj(page);
  expect(p.bins.map((b: any) => b.name)).toEqual(['장면 1', '장면 2']);
  const s = p.sequences[0];
  expect(s.name).toBe('초벌');
  expect(s.clips.filter((c: any) => c.trackId === s.tracks[0].id).sort((a: any, b: any) => a.start - b.start).map((c: any) => c.name)).toEqual(['sc01-close.mov', 'sc01-wide.webm', 'sc02-wide.mp4']);
  await page.getByTestId('asst-undo').click();
  p = await proj(page);
  expect([p.bins.length, p.sequences.length]).toEqual([0, 0]);
});

test('J2·J4·F9 생성: 키가 없으면 끄고 안내, 키가 있으면 비용을 보이고 요청 → 상태 확인 → 결과를 "생성" 빈과 타임라인에 넣는다', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['scenes.mp4']);
  await placeOnNewSequence(page, 'scenes.mp4');
  await menu(page, 'ai', 'openGenerate');
  // 키 없음: 종류마다 안내, 버튼 꺼짐
  for (const [k, who] of [['image', 'Google'], ['video', 'Google'], ['sfx', 'ElevenLabs'], ['music', 'ElevenLabs']] as const) {
    await page.getByTestId(`gen-kind-${k}`).click();
    await expect(page.getByTestId('gen-need-key')).toContainText(who);
    await page.getByTestId('gen-prompt').fill('무엇이든');
    await expect(page.getByTestId('gen-start')).toBeDisabled();
  }
  await expect(page.getByTestId('gen-extend')).toBeDisabled();
  await page.getByTestId('gen-open-prefs').click();
  await expect(page.getByTestId('prefs-tab-general')).toBeVisible();
  await page.getByTestId('dialog-close').click();
  await setKeys(page, { google: 'g-key', eleven: 'e-key' });
  await page.evaluate(() => { (window as any).__reaGenPollMs = 100; });

  // J4 스티커 이미지
  const img: any[] = [];
  const png = fs.readFileSync(FIX('gen-sticker.png')).toString('base64');
  await page.route('https://generativelanguage.googleapis.com/v1beta/interactions', async (route) => {
    if (route.request().method() !== 'OPTIONS') img.push({ headers: route.request().headers(), body: route.request().postDataJSON() });
    await fake(route, { id: 'i-1', output_image: { data: png, mime_type: 'image/png' } });
  });
  await tabExact(page, '생성');
  await page.getByTestId('gen-kind-image').click();
  await expect(page.getByTestId('gen-need-key')).toHaveCount(0);
  await page.getByTestId('gen-prompt').fill('웃는 빨간 공 스티커');
  await page.getByTestId('gen-sticker').check();
  await expect(page.getByTestId('gen-estimate')).toHaveAttribute('data-usd', '0.067');
  await page.getByTestId('gen-start').click();
  await expect(page.getByTestId('gen-job').first()).toHaveAttribute('data-status', 'done', { timeout: 30_000 });
  expect(img[0].headers['x-goog-api-key']).toBe('g-key');
  expect(img[0].body.input[0]).toEqual({ type: 'text', text: '웃는 빨간 공 스티커' });
  expect(img[0].body).toMatchObject({ model: 'gemini-3.1-flash-image', response_format: { type: 'image', image_size: '1K' } });
  const stickerName = '이미지 웃는 빨간 공 스티커.png';
  expect(await page.evaluate((n) => (window as any).__reaAssetPixel(n, 0.02, 0.02), stickerName)).toEqual([0, 0, 0, 0]);
  const mid = await page.evaluate((n) => (window as any).__reaAssetPixel(n, 0.5, 0.5), stickerName);
  expect(mid[3]).toBe(255);
  expect(mid[0]).toBeGreaterThan(180);
  let p = await proj(page);
  const gen = p.bins.find((b: any) => b.name === '생성');
  const st = p.assets.find((a: any) => a.name === stickerName);
  expect(st.binId).toBe(gen.id);
  expect(st.generated).toMatchObject({ provider: 'google', model: 'gemini-3.1-flash-image', prompt: '웃는 빨간 공 스티커', kind: 'image' });
  const seq = p.sequences[0];
  const sc = seq.clips.find((c: any) => c.source.assetId === st.id);
  expect(seq.tracks.filter((t: any) => t.kind === 'video').findIndex((t: any) => t.id === sc.trackId)).toBe(1); // 영상 위 트랙
  expect(sc.transform.scale).toBe(45);

  // J2 영상: 오래 걸리는 작업(작업 이름 → 상태 확인 2번 → 주소 → 내려받기)
  const vid: any[] = [];
  let polls = 0;
  await page.route('https://generativelanguage.googleapis.com/v1beta/models/veo-3.1-fast-generate-preview:predictLongRunning', async (route) => {
    if (route.request().method() !== 'OPTIONS') vid.push(route.request().postDataJSON());
    await fake(route, { name: 'operations/op-1' });
  });
  await page.route('https://generativelanguage.googleapis.com/v1beta/operations/op-1', async (route) => {
    if (route.request().method() !== 'OPTIONS') polls++;
    await fake(route, polls < 3 ? { name: 'operations/op-1', done: false } : { name: 'operations/op-1', done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri: 'https://generativelanguage.googleapis.com/v1beta/files/v1:download?alt=media' } }] } } });
  });
  await page.route('https://generativelanguage.googleapis.com/v1beta/files/v1:download?alt=media', (route) => fake(route, fs.readFileSync(FIX('clip-h264.mp4')), 200, 'video/mp4'));
  await page.getByTestId('gen-kind-video').click();
  await page.getByTestId('gen-prompt').fill('해 질 녘 바닷가');
  await page.getByTestId('gen-seconds').fill('3');
  await page.getByTestId('gen-place').uncheck();
  await expect(page.getByTestId('gen-estimate')).toContainText('4초');
  await expect(page.getByTestId('gen-estimate')).toHaveAttribute('data-usd', '0.6');
  await page.getByTestId('gen-start').click();
  await expect(page.getByTestId('gen-job').first()).toHaveAttribute('data-status', 'done', { timeout: 30_000 });
  expect(polls).toBe(3);
  expect(vid[0].parameters).toMatchObject({ durationSeconds: '4', aspectRatio: '16:9' });
  expect(vid[0].instances[0].image).toBeUndefined();
  p = await proj(page);
  const va = p.assets.find((a: any) => a.generated?.kind === 'video');
  expect([va.kind, va.binId, va.info.durationFrames]).toEqual(['video', gen.id, 90]);
  expect(p.sequences[0].clips.some((c: any) => c.source.assetId === va.id)).toBe(false); // 넣기 끔

  // F9 효과음: 재생 헤드의 빈 오디오 트랙
  const sfx: any[] = [];
  await page.route('https://api.elevenlabs.io/v1/sound-generation', async (route) => {
    if (route.request().method() !== 'OPTIONS') sfx.push({ headers: route.request().headers(), body: route.request().postDataJSON() });
    await fake(route, fs.readFileSync(FIX('tone.mp3')), 200, 'audio/mpeg');
  });
  await page.getByTestId('gen-kind-sfx').click();
  await page.getByTestId('gen-prompt').fill('나무 문이 삐걱 열리는 소리');
  await page.getByTestId('gen-seconds').fill('2');
  await page.getByTestId('gen-place').check();
  await page.getByTestId('gen-start').click();
  await expect(page.getByTestId('gen-job').first()).toHaveAttribute('data-status', 'done', { timeout: 30_000 });
  expect(sfx[0].headers['xi-api-key']).toBe('e-key');
  expect(sfx[0].body).toMatchObject({ text: '나무 문이 삐걱 열리는 소리', duration_seconds: 2 });
  p = await proj(page);
  const sa = p.assets.find((a: any) => a.generated?.kind === 'sfx');
  expect(sa.kind).toBe('audio');
  const sClip = p.sequences[0].clips.find((c: any) => c.source.assetId === sa.id);
  expect(p.sequences[0].tracks.find((t: any) => t.id === sClip.trackId).kind).toBe('audio');

  // 1회 상한: 넘으면 보내지 않는다
  await setKeys(page, { cap: 0.5 });
  await tabExact(page, '생성');
  await page.getByTestId('gen-kind-video').click();
  await page.getByTestId('gen-seconds').fill('8');
  await expect(page.getByTestId('gen-estimate')).toHaveAttribute('data-over', 'true');
  await expect(page.getByTestId('gen-start')).toBeDisabled();
  // 제공자 오류는 작업에 남는다
  await setKeys(page, { cap: 3 });
  await page.unroute('https://generativelanguage.googleapis.com/v1beta/interactions');
  await page.route('https://generativelanguage.googleapis.com/v1beta/interactions', (route) => fake(route, { error: { message: 'quota' } }, 429));
  await tabExact(page, '생성');
  await page.getByTestId('gen-kind-image').click();
  await page.getByTestId('gen-prompt').fill('실패할 그림');
  await page.getByTestId('gen-start').click();
  await expect(page.getByTestId('gen-job').first()).toHaveAttribute('data-status', 'error', { timeout: 30_000 });
  await expect(page.getByTestId('gen-job').first()).toContainText('429');
});

test('J1 생성형 확장: 클립 마지막 프레임을 첫 프레임으로 보내고, 받은 영상을 요청 길이만큼 바로 뒤에 끼운다(뒤는 민다)', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['clip-h264.mp4']);
  await placeOnNewSequence(page, 'clip-h264.mp4');
  await tab(page, '소스 모니터');
  await page.getByTestId('source-overwrite').click(); // 두 번째 사본이 90~179
  await tab(page, '타임라인');
  expect((await clips(page, 'V1')).map((c) => c.start)).toEqual([0, 90]);
  await setKeys(page, { google: 'g-key' });
  await page.evaluate(() => { (window as any).__reaGenPollMs = 50; });
  const vid: any[] = [];
  let polls = 0;
  await page.route('https://generativelanguage.googleapis.com/v1beta/models/veo-3.1-fast-generate-preview:predictLongRunning', async (route) => {
    if (route.request().method() !== 'OPTIONS') vid.push(route.request().postDataJSON());
    await fake(route, { name: 'operations/op-x' });
  });
  await page.route('https://generativelanguage.googleapis.com/v1beta/operations/op-x', async (route) => {
    if (route.request().method() !== 'OPTIONS') polls++;
    await fake(route, polls < 2 ? { done: false } : { done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri: 'https://generativelanguage.googleapis.com/v1beta/files/x:download?alt=media' } }] } } });
  });
  await page.route('https://generativelanguage.googleapis.com/v1beta/files/x:download?alt=media', (route) => fake(route, fs.readFileSync(FIX('clip-h264.mp4')), 200, 'video/mp4'));
  await clipEl(page, 'V1', 0).click();
  await menu(page, 'ai', 'openGenerate');
  await page.getByTestId('gen-extend-sec').fill('2');
  await page.getByTestId('gen-extend').click();
  await expect(page.getByTestId('gen-job').first()).toHaveAttribute('data-status', 'done', { timeout: 60_000 });
  // 보낸 첫 프레임 = 원본 클립의 마지막 프레임(89)
  const sent = path.join(TMP, 'first.png');
  fs.writeFileSync(sent, Buffer.from(vid[0].instances[0].image.inlineData.data, 'base64'));
  // 색 변환(브라우저 화면 vs ffmpeg)이 달라 절댓값 대신 "어느 프레임과 가장 닮았나"로 본다
  const gray = (args: string[]) => execFileSync('ffmpeg', ['-v', 'error', ...args, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
  const a = gray(['-i', sent, '-vf', 'scale=64:36,format=gray', '-frames:v', '1']);
  const all = gray(['-i', FIX('clip-h264.mp4'), '-vf', 'scale=64:36,format=gray']);
  const n = 64 * 36;
  const dist = (k: number) => { let d = 0; for (let i = 0; i < n; i++) d += Math.abs(a[i] - all[k * n + i]); return d / n; };
  const ds = Array.from({ length: all.length / n }, (_, k) => dist(k));
  expect(ds.indexOf(Math.min(...ds))).toBe(89);
  expect(vid[0].instances[0].prompt).toContain('이어지는');
  expect(vid[0].parameters.durationSeconds).toBe('4');
  await tab(page, '타임라인');
  expect((await clips(page, 'V1')).map((c) => [c.start, c.duration, c.srcIn])).toEqual([[0, 90, 0], [90, 60, 0], [150, 90, 0]]);
  expect((await clips(page, 'A1')).map((c) => [c.start, c.duration])).toEqual([[0, 90], [90, 60], [150, 90]]);
  expect((await clips(page, 'V1'))[1].name).toContain('영상');
  await menu(page, 'edit', 'undo');
  expect((await clips(page, 'V1')).map((c) => c.start)).toEqual([0, 90]);
});

test('J5 AI 모델 설정: 모델 파일 위치를 고르고(새로고침 뒤 유지) 모델마다 상태를 확인한다', async ({ page }) => {
  await openApp(page);
  await menu(page, 'ai', 'aiSettings');
  await expect(page.getByTestId('prefs-ai-key')).toBeVisible(); // AI 연결 탭으로 열린다
  await page.getByTestId('prefs-tab-models').click();
  await expect(page.getByTestId('prefs-model-location')).toHaveValue('app');
  await page.getByTestId('prefs-model-location').selectOption('browser');
  await page.getByTestId('prefs-model-check').click();
  await expect(page.getByTestId('model-state-base')).toContainText('앱 폴더에');
  await expect(page.getByTestId('prefs-model-cache')).toContainText('MB');
  await page.getByTestId('dialog-close').click();
  await reloadApp(page);
  await menu(page, 'edit', 'openPrefs');
  await page.getByTestId('prefs-tab-models').click();
  await expect(page.getByTestId('prefs-model-location')).toHaveValue('browser');
  await page.getByTestId('prefs-tab-ai').click();
  await expect(page.getByTestId('prefs-asst-engine')).toHaveValue('local');
});
