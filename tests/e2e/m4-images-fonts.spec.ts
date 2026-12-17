import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openApp, reloadApp, menu } from './helpers';
import { FIX, asset, importFiles } from './media-helpers';
import { clipEl, setPlayhead, tab } from './edit-helpers';
import { openExport, probe, saveDownload } from './export-helpers';
import { expectPx, programHash, tabExact, tc } from './fx-helpers';

test.describe.configure({ timeout: 300_000 });

async function setNum(page: Page, id: string, v: number | string) {
  const el = page.getByTestId(id);
  await el.fill(String(v));
  await el.press('Enter');
}

/** 시퀀스 1920×1080 좌표(가운데 기준 dx, dy) → 화면 비율 */
const at = (dx: number, dy = 0): [number, number] => [0.5 + dx / 1920, 0.5 + dy / 1080];

/** 내보낸 파일 n번째 프레임의 RGB(전체 크기) */
function rgbFrame(file: string, n: number) {
  const s = probe(file).streams.find((x) => x.codec_type === 'video')!;
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${n})`, '-vsync', '0', '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 64 << 20 });
  const w = s.width!;
  const h = s.height!;
  return {
    w, h,
    px: (fx: number, fy: number) => { const i = (Math.floor(h * fy) * w + Math.floor(w * fx)) * 3; return [raw[i], raw[i + 1], raw[i + 2]]; },
    /** 사각형(비율) 안 조건에 맞는 화소 비율 */
    frac: (b: [number, number, number, number], f: (r: number, g: number, bl: number) => boolean) => {
      let n0 = 0; let all = 0;
      for (let y = Math.floor(h * b[1]); y < Math.floor(h * b[3]); y++) for (let x = Math.floor(w * b[0]); x < Math.floor(w * b[2]); x++) { const i = (y * w + x) * 3; all++; if (f(raw[i], raw[i + 1], raw[i + 2])) n0++; }
      return n0 / all;
    },
  };
}

const near = (a: number[], b: number[], tol = 40) => a.every((x, i) => Math.abs(x - b[i]) <= tol);

/** 프로그램 모니터 사각형(비율) 안 흰 화소 비율 */
async function whiteFrac(page: Page, b: [number, number, number, number]) {
  const c = page.getByTestId('program-canvas');
  await expect(c).toHaveAttribute('data-ready', 'true');
  return c.evaluate((el: HTMLCanvasElement, box) => {
    const [x0, y0, x1, y1] = box as number[];
    const X = Math.floor(el.width * x0); const Y = Math.floor(el.height * y0);
    const d = el.getContext('2d')!.getImageData(X, Y, Math.floor(el.width * (x1 - x0)), Math.floor(el.height * (y1 - y0))).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) n++;
    return n / (d.length / 4);
  }, b);
}

async function exportSeq(page: Page, name: string) {
  await openExport(page);
  await page.getByTestId('export-name').fill(name);
  const dl = page.waitForEvent('download', { timeout: 240_000 });
  await page.getByTestId('export-start').click();
  return saveDownload(await dl);
}

/** 완료 기준: PNG·SVG·PSD 그림을 그래픽에 넣고 움직이고, 새로고침·내보내기·템플릿에서도 같다 */
test('D6 그림 삽입: SVG·PSD 가져오기(PNG로 굳힘), 그림 레이어 변형·투명, 새로고침 유지, 내보내기, 템플릿에 담기', async ({ page }) => {
  await openApp(page);
  // 프로젝트 패널로도 SVG·PSD를 가져온다(정지 화상 자산)
  await importFiles(page, ['logo.svg', 'layers.psd']);
  await expect(asset(page, 'logo.svg')).toHaveAttribute('data-kind', 'image');
  await expect(asset(page, 'layers.psd')).toHaveAttribute('data-kind', 'image');

  await page.getByTestId('sequence-add').click();
  await tab(page, '타임라인');
  await menu(page, 'clip', 'newTextGraphic');
  await tabExact(page, '속성');
  await setNum(page, 'prop-input-gfx-y', 400);

  // 파일에서 그림 레이어: SVG(400×200, 가운데 반지름 80 초록 원, 나머지 투명)
  await page.getByTestId('gfx-image-input').setInputFiles(FIX('logo.svg'));
  await expect(page.getByTestId('gfx-layer')).toHaveCount(2);
  await expect(page.getByTestId('gfx-props')).toHaveAttribute('data-kind', 'image');
  await expect(page.getByTestId('gfx-image-size')).toHaveText('400 × 200');
  await expectPx(page, 5, ...at(0), [0, 255, 0]);
  await expectPx(page, 5, ...at(180, 90), [0, 0, 0]); // 그림 안이지만 투명한 곳
  // 크기 200%: 반지름 160 → 가운데에서 120px도 초록
  await setNum(page, 'prop-input-gfx-scale', 200);
  await expectPx(page, 5, ...at(120), [0, 255, 0]);
  await setNum(page, 'prop-input-gfx-scale', 100);
  // 위치 키프레임: 0→30프레임에 x 0→600
  await setPlayhead(page, tc(0));
  await page.getByTestId('kf-toggle-gfx-x').click();
  await setPlayhead(page, tc(30));
  await setNum(page, 'prop-input-gfx-x', 600);
  await expectPx(page, 30, ...at(600), [0, 255, 0]);
  await expectPx(page, 15, ...at(300), [0, 255, 0]);
  await expectPx(page, 30, ...at(0), [0, 0, 0]);

  // 프로젝트에 있는 그림에서 레이어: PSD(200×100, 왼쪽 빨강·오른쪽 파랑, 테두리 10px 투명)
  await page.getByTestId('gfx-image-asset').selectOption({ label: 'layers.psd' });
  await expect(page.getByTestId('gfx-layer')).toHaveCount(3);
  await expect(page.getByTestId('gfx-image-size')).toHaveText('200 × 100');
  await expectPx(page, 30, ...at(-50), [255, 0, 0]);
  await expectPx(page, 30, ...at(50), [0, 0, 255]);
  await expectPx(page, 30, ...at(-95), [0, 0, 0]);

  // 새로고침: 굳힌 PNG는 앱 저장소에 있어 다시 연결하지 않아도 그대로
  await reloadApp(page);
  await tab(page, '타임라인');
  await expectPx(page, 30, ...at(-50), [255, 0, 0]);
  await expectPx(page, 30, ...at(600), [0, 255, 0]);

  // 내보내기(워커): 같은 그림이 나온다
  const file = await exportSeq(page, 'd6-images');
  const f30 = rgbFrame(file, 30);
  expect(near(f30.px(...at(-50)), [255, 0, 0]), `빨강 ${f30.px(...at(-50))}`).toBe(true);
  expect(near(f30.px(...at(50)), [0, 0, 255]), `파랑 ${f30.px(...at(50))}`).toBe(true);
  expect(near(f30.px(...at(600)), [0, 255, 0]), `초록 ${f30.px(...at(600))}`).toBe(true);
  expect(near(f30.px(...at(-95)), [0, 0, 0]), `투명 ${f30.px(...at(-95))}`).toBe(true);

  // 템플릿: 그림을 품고 저장 → 파일에 PNG가 들어 있다 → 다른 시각에 놓아도 그림이 보인다
  await tab(page, '타임라인');
  await clipEl(page, 'V1', 0).click();
  await tabExact(page, '속성');
  await page.getByTestId('tpl-name').fill('logo tpl');
  await page.getByTestId('tpl-save').click();
  await expect(page.getByTestId('tpl-saved')).toContainText('logo tpl');
  await tabExact(page, '템플릿');
  const dl = page.waitForEvent('download');
  await page.getByTestId('tpl-export').click();
  const json = JSON.parse(fs.readFileSync(await saveDownload(await dl), 'utf8'));
  expect(Object.values(json.images as Record<string, { data: string }>).map((x) => x.data.slice(0, 22))).toEqual(['data:image/png;base64,', 'data:image/png;base64,']);
  await setPlayhead(page, tc(300));
  await page.getByTestId('tpl-apply').click();
  await expect(clipEl(page, 'V1', 300)).toHaveAttribute('data-source-type', 'graphic');
  await expectPx(page, 300, ...at(-50), [255, 0, 0]);

  // 다른 프로젝트(그림 자산이 없음)에 놓으면 템플릿에 담긴 PNG로 자산을 만들어 그린다. 두 번 놓아도 자산은 한 번만
  await menu(page, 'file', 'newProject');
  await page.getByTestId('new-project-name').fill('템플릿 받는 쪽');
  await page.getByTestId('new-project-ok').click();
  await expect(page.getByTestId('project-name')).toHaveValue('템플릿 받는 쪽');
  await tab(page, '프로젝트');
  await expect(page.getByTestId('asset-item')).toHaveCount(0);
  await page.getByTestId('sequence-add').click();
  await tabExact(page, '템플릿');
  await setPlayhead(page, tc(0));
  await page.getByTestId('tpl-apply').click();
  await expect(clipEl(page, 'V1', 0)).toHaveAttribute('data-source-type', 'graphic');
  await expectPx(page, 10, ...at(-50), [255, 0, 0]);
  await expectPx(page, 30, ...at(600), [0, 255, 0]);
  await setPlayhead(page, tc(400));
  await page.getByTestId('tpl-apply').click();
  await expect(clipEl(page, 'V1', 400)).toHaveAttribute('data-source-type', 'graphic');
  await tab(page, '프로젝트');
  await expect(page.getByTestId('asset-item')).toHaveCount(2);
  // 새로고침해도 템플릿에서 만든 그림은 앱 저장소에 있어 그대로
  await reloadApp(page);
  await tab(page, '타임라인');
  await expectPx(page, 410, ...at(50), [0, 0, 255]);
});

/** 클립 메뉴 "새 그림 그래픽…": 파일을 고르면 재생 헤드에 그림 그래픽 클립 */
test('D6 새 그림 그래픽: 클립 메뉴에서 파일 고르기, 큰 그림은 화면에 맞춤, 깨진 파일은 이유를 알린다', async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rea-d6-'));
  const wide = path.join(dir, 'wide.svg'); // 3840×1080: 화면보다 넓다
  fs.writeFileSync(wide, '<svg xmlns="http://www.w3.org/2000/svg" width="3840" height="1080"><rect width="3840" height="1080" fill="#0000ff"/></svg>');
  await openApp(page);
  await page.getByTestId('sequence-add').click();
  await tab(page, '타임라인');
  await setPlayhead(page, tc(60));
  const chooser = page.waitForEvent('filechooser');
  await menu(page, 'clip', 'newImageGraphic');
  await (await chooser).setFiles(wide);
  await expect(clipEl(page, 'V1', 60)).toHaveAttribute('data-source-type', 'graphic');
  await tabExact(page, '속성');
  await expect(page.getByTestId('gfx-props')).toHaveAttribute('data-kind', 'image');
  await expect(page.getByTestId('gfx-image-size')).toHaveText('3840 × 1080');
  await expect(page.getByTestId('prop-input-gfx-scale')).toHaveValue('50'); // 화면에 맞춤
  await expectPx(page, 70, 0.5, 0.2, [0, 0, 0]); // 위아래 띠
  await expectPx(page, 70, 0.5, 0.5, [0, 0, 255]);
  // 화면 채우기(100%) → 위쪽도 파랑, 원래 크기와 같다
  await page.getByTestId('gfx-image-fill').click();
  await expect(page.getByTestId('prop-input-gfx-scale')).toHaveValue('100');
  await expectPx(page, 70, 0.5, 0.05, [0, 0, 255]);
  await page.getByTestId('gfx-image-fit').click();
  await expectPx(page, 70, 0.5, 0.2, [0, 0, 0]);
  // 깨진 PSD: 이유를 알리고 레이어는 그대로
  const bad = path.join(dir, 'broken.psd');
  fs.writeFileSync(bad, 'not a psd');
  await page.getByTestId('gfx-image-input').setInputFiles(bad);
  await expect(page.getByTestId('gfx-image-error')).toContainText('PSD');
  await expect(page.getByTestId('gfx-layer')).toHaveCount(1);
});

/** 완료 기준: 웹 글꼴로 한글·영문 텍스트, 필요한 조각만 받고, 새로고침·내보내기에서도 같은 글꼴 */
test('D7 웹 글꼴: 글꼴 목록·찾기, 한글 웹 글꼴 적용(필요한 조각만), 새로고침 유지, 내보내기 워커도 같은 글꼴', async ({ page }) => {
  const fontReqs: string[] = [];
  page.on('response', (r) => { if (r.url().includes('/fonts/') && r.status() === 200) fontReqs.push(new URL(r.url()).pathname); });
  await openApp(page);
  await page.getByTestId('sequence-add').click();
  await tab(page, '타임라인');
  await menu(page, 'clip', 'newTextGraphic');
  await tabExact(page, '속성');
  await page.getByTestId('gfx-text').fill('가나다 Abc');
  await page.getByTestId('gfx-text').press('Enter');
  await setNum(page, 'prop-input-gfx-size', 160);

  // 목록: 시스템 8 + 웹 글꼴(한글·영문)
  await expect(page.locator('[data-testid="gfx-font"] optgroup[data-group="system"] option')).toHaveCount(8);
  expect(await page.locator('[data-testid="gfx-font"] optgroup[data-group="ko"] option').count()).toBeGreaterThanOrEqual(8);
  expect(await page.locator('[data-testid="gfx-font"] optgroup[data-group="en"] option').count()).toBeGreaterThanOrEqual(6);
  // 찾기: 이름 일부로 거른다(지금 글꼴은 늘 남는다)
  await page.getByTestId('gfx-font-search').fill('nanum');
  await expect(page.locator('[data-testid="gfx-font"] option')).toHaveCount(4); // 지금 글꼴 + 나눔 3종
  await page.getByTestId('gfx-font-search').fill('');

  const box: [number, number, number, number] = [0.2, 0.35, 0.8, 0.65];
  await setPlayhead(page, tc(10));
  const sys = await whiteFrac(page, box);
  const h0 = await programHash(page);
  expect(fontReqs).toHaveLength(0); // 웹 글꼴을 고르기 전에는 받지 않는다

  await page.getByTestId('gfx-font').selectOption('Black Han Sans');
  await expect.poll(() => programHash(page)).not.toBe(h0);
  expect(await page.evaluate(() => document.fonts.check('400 160px "Black Han Sans"', '가나다'))).toBe(true);
  const web = await whiteFrac(page, box);
  console.log(`[D7] 흰 화소 비율 system-ui ${sys.toFixed(4)} → Black Han Sans ${web.toFixed(4)}`);
  expect(Math.abs(web - sys) / sys).toBeGreaterThan(0.1);
  // 필요한 유니코드 조각만 받는다(이 글꼴은 88조각)
  const woff = fontReqs.filter((u) => u.endsWith('.woff2'));
  console.log(`[D7] 받은 조각 ${woff.length}개: ${woff.map((u) => u.split('/').pop()).join(', ')}`);
  expect(woff.length).toBeGreaterThan(0);
  expect(woff.length).toBeLessThanOrEqual(6);

  // 영문 기울임: 기울임이 있는 글꼴(Roboto)은 기울임 글꼴 파일을 받는다
  await page.getByTestId('gfx-font').selectOption('Roboto');
  await page.getByTestId('gfx-italic').check();
  await expect.poll(() => fontReqs.some((u) => /roboto-latin-700-italic\.woff2$/.test(u))).toBe(true);
  await page.getByTestId('gfx-italic').uncheck();
  await page.getByTestId('gfx-font').selectOption('Black Han Sans');
  await expect.poll(() => whiteFrac(page, box)).toBeCloseTo(web, 3);

  // 새로고침해도 같은 글꼴로 그린다
  await reloadApp(page);
  await tab(page, '타임라인');
  await setPlayhead(page, tc(10));
  await expect.poll(() => whiteFrac(page, box)).toBeCloseTo(web, 3);

  // 내보내기 워커도 같은 글꼴: 같은 영역 흰 화소 비율이 화면과 5% 안(대체 글꼴이면 40% 넘게 다르다)
  const file = await exportSeq(page, 'd7-font');
  const ex = rgbFrame(file, 10).frac(box, (r, g, b) => r > 200 && g > 200 && b > 200);
  console.log(`[D7] 내보내기 흰 화소 비율 ${ex.toFixed(4)} (화면 ${web.toFixed(4)})`);
  expect(Math.abs(ex - web) / web).toBeLessThan(0.05);
});
