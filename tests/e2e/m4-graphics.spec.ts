import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { menu, openApp, reloadApp } from './helpers';
import { importFiles } from './media-helpers';
import { clipEl, setPlayhead, tab } from './edit-helpers';
import { saveDownload } from './export-helpers';
import { expectPx, placeStill, programHash, programPx, tabExact, tc } from './fx-helpers';

test.describe.configure({ timeout: 240_000 });

async function setNum(page: Page, id: string, v: number | string) {
  const el = page.getByTestId(id);
  await el.fill(String(v));
  await el.press('Enter');
}

/** 프로그램 모니터 사각형 영역(비율) 안에서 조건에 맞는 화소 수 */
async function countPx(page: Page, frame: number, box: [number, number, number, number], test: string) {
  await setPlayhead(page, tc(frame));
  const c = page.getByTestId('program-canvas');
  await expect(c).toHaveAttribute('data-frame', String(frame));
  await expect(c).toHaveAttribute('data-ready', 'true');
  return c.evaluate((el: HTMLCanvasElement, [b, t]) => {
    const [x0, y0, x1, y1] = b as number[];
    const X = Math.floor(el.width * x0);
    const Y = Math.floor(el.height * y0);
    const d = el.getContext('2d')!.getImageData(X, Y, Math.max(1, Math.floor(el.width * (x1 - x0))), Math.max(1, Math.floor(el.height * (y1 - y0)))).data;
    const f = new Function('r', 'g', 'b', `return ${t}`) as (r: number, g: number, b: number) => boolean;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (f(d[i], d[i + 1], d[i + 2])) n++;
    return n;
  }, [box, test] as const);
}

/** 완료 기준: 도형 마스크 깃털·반전 */
test('E6 도형 마스크: 사각·깃털·반전·타원·펜 점 찍기·키프레임', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['red.png']);
  await page.getByTestId('sequence-add').click();
  await placeStill(page, 'red.png', 'V1', 0, 30);
  await clipEl(page, 'V1', 0).click();
  await tabExact(page, '효과 컨트롤');

  // 사각 마스크(가운데 50% × 50%): 안은 빨강, 밖은 검정
  await page.getByTestId('mask-add-rect').click();
  await expect(page.getByTestId('ec-mask')).toHaveCount(1);
  await expect(page.locator('[data-testid="mask-overlay"] polygon')).toHaveCount(1);
  await setNum(page, 'prop-input-mask0-feather', 0);
  await expectPx(page, 5, 0.5, 0.5, [255, 0, 0]);
  await expectPx(page, 5, 0.1, 0.1, [0, 0, 0]);
  await expectPx(page, 5, 0.26, 0.5, [255, 0, 0]);
  await expectPx(page, 5, 0.24, 0.5, [0, 0, 0]);
  // 깃털: 가장자리(x = 25%)가 반쯤 비친다
  await setNum(page, 'prop-input-mask0-feather', 200);
  await setPlayhead(page, tc(5));
  await expect.poll(async () => (await programPx(page, 0.25, 0.5))[0]).toBeGreaterThan(70);
  expect((await programPx(page, 0.25, 0.5))[0]).toBeLessThan(190);
  // 반전: 가운데가 비고 바깥이 보인다
  await setNum(page, 'prop-input-mask0-feather', 0);
  await page.getByTestId('mask-invert-0').check();
  await expectPx(page, 5, 0.5, 0.5, [0, 0, 0]);
  await expectPx(page, 5, 0.1, 0.1, [255, 0, 0]);
  await page.getByTestId('mask-invert-0').uncheck();
  // 확장: 너비를 바깥으로 100px 늘리면 x = 24%(460px)도 안
  await setNum(page, 'prop-input-mask0-expansion', 100);
  await expectPx(page, 5, 0.24, 0.5, [255, 0, 0]);
  await setNum(page, 'prop-input-mask0-expansion', 0);

  // 마스크 키프레임: 가운데 X를 0→20프레임에 50%→80%
  await setPlayhead(page, tc(0));
  await page.getByTestId('kf-toggle-mask0-cx').click();
  await setPlayhead(page, tc(20));
  await setNum(page, 'prop-input-mask0-cx', 80);
  await expectPx(page, 20, 0.9, 0.5, [255, 0, 0]);
  await expectPx(page, 20, 0.4, 0.5, [0, 0, 0]);
  await expectPx(page, 0, 0.4, 0.5, [255, 0, 0]);
  await page.getByTestId('mask-remove-0').click();
  await expectPx(page, 5, 0.1, 0.1, [255, 0, 0]);

  // 타원: 바운딩 상자 모서리 근처는 밖
  await page.getByTestId('mask-add-ellipse').click();
  await setNum(page, 'prop-input-mask0-feather', 0);
  await expectPx(page, 5, 0.5, 0.5, [255, 0, 0]);
  await expectPx(page, 5, 0.28, 0.28, [0, 0, 0]);
  await page.getByTestId('mask-remove-0').click();

  // 펜: 프로그램 모니터를 세 번 눌러 삼각형
  await page.getByTestId('mask-add-pen').click();
  await expect(page.getByTestId('mask-overlay')).toHaveAttribute('data-drawing', 'true');
  const ov = (await page.getByTestId('mask-overlay').boundingBox())!;
  for (const [x, y] of [[0.5, 0.2], [0.85, 0.85], [0.15, 0.85]]) await page.mouse.click(ov.x + ov.width * x, ov.y + ov.height * y);
  await expect(page.getByTestId('mask-points-0')).toHaveAttribute('data-count', '3');
  await page.getByTestId('mask-draw-0').click();
  await expect(page.getByTestId('mask-overlay')).toHaveAttribute('data-drawing', 'false');
  await setNum(page, 'prop-input-mask0-feather', 0);
  await expectPx(page, 5, 0.5, 0.65, [255, 0, 0]);
  await expectPx(page, 5, 0.2, 0.3, [0, 0, 0]);
  await expectPx(page, 5, 0.8, 0.3, [0, 0, 0]);
});

/** 완료 기준: 텍스트·도형 레이어 애니메이션(+ D3 정렬, D4 속성 패널) */
test('D1·D2·D3·D4 그래픽: 텍스트·도형 레이어, 꾸미기, 정렬, 레이어 애니메이션, 속성 패널', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['red.png']);
  await page.getByTestId('sequence-add').click();
  await tab(page, '타임라인');
  await menu(page, 'clip', 'newTextGraphic');
  await expect(clipEl(page, 'V1', 0)).toHaveAttribute('data-source-type', 'graphic');
  await tabExact(page, '속성');
  await expect(page.getByTestId('gfx-props')).toHaveAttribute('data-kind', 'text');
  const text = page.getByTestId('gfx-text');
  await text.fill('가나다라');
  await text.press('Enter');
  await expect(page.locator('[data-testid="gfx-layer"][data-kind="text"]')).toHaveAttribute('data-name', '가나다라');
  const white = 'r > 200 && g > 200 && b > 200';
  const area: [number, number, number, number] = [0.3, 0.4, 0.7, 0.6];
  expect(await countPx(page, 10, area, white)).toBeGreaterThan(500);
  // 글자 크기를 키프레임으로 0→30프레임에 96→192: 흰 화소가 늘어난다
  await setPlayhead(page, tc(0));
  await page.getByTestId('kf-toggle-gfx-size').click();
  await setPlayhead(page, tc(30));
  await setNum(page, 'prop-input-gfx-size', 192);
  const small = await countPx(page, 0, [0.2, 0.3, 0.8, 0.7], white);
  const big = await countPx(page, 30, [0.2, 0.3, 0.8, 0.7], white);
  expect(big).toBeGreaterThan(small * 2.5);
  // 배경 상자(빨강)·외곽선·그림자
  await page.getByTestId('gfx-bg-on').check();
  await page.getByTestId('gfx-bg-color').fill('#ff0000');
  await setNum(page, 'gfx-bg-opacity', 100);
  expect(await countPx(page, 0, area, 'r > 200 && g < 40 && b < 40')).toBeGreaterThan(1000);
  const h0 = await programHash(page);
  await page.getByTestId('gfx-stroke-on').check();
  await expect.poll(() => programHash(page)).not.toBe(h0);
  const h1 = await programHash(page);
  await page.getByTestId('gfx-shadow-on').check();
  await expect.poll(() => programHash(page)).not.toBe(h1);

  // 도형 레이어: 파란 사각형(400×200) 가운데
  await page.getByTestId('gfx-add-rect').click();
  await expect(page.getByTestId('gfx-layer')).toHaveCount(2);
  await expect(page.getByTestId('gfx-props')).toHaveAttribute('data-kind', 'shape');
  await page.getByTestId('gfx-fill').fill('#0000ff');
  await expectPx(page, 0, 0.5, 0.5, [0, 0, 255]);
  // D3 정렬: 화면 왼쪽(x = -760) → 왼쪽 10%가 파랑, 가운데는 아님
  await page.getByTestId('align-left').click();
  await expect(page.getByTestId('prop-input-gfx-x')).toHaveValue('-760');
  await expectPx(page, 0, 0.1, 0.5, [0, 0, 255]);
  // 도형 애니메이션: x를 0→30프레임에 -760→760, 15프레임은 가운데
  await setPlayhead(page, tc(0));
  await page.getByTestId('kf-toggle-gfx-x').click();
  await setPlayhead(page, tc(30));
  await setNum(page, 'prop-input-gfx-x', 760);
  await expectPx(page, 30, 0.9, 0.5, [0, 0, 255]);
  await expectPx(page, 15, 0.5, 0.5, [0, 0, 255]);
  await expect(page.getByTestId('kf-key')).toHaveCount(2);
  // 회전 90°: 세로로 서면 가운데 위쪽(y = 35%)도 파랑
  await setNum(page, 'prop-input-gfx-rotation', 90);
  await expectPx(page, 15, 0.5, 0.35, [0, 0, 255]);
  // 레이어 순서: 사각형을 아래로 → 위쪽 레이어가 바뀌어도 레이어 수는 그대로
  await page.locator('[data-testid="gfx-layer"][data-kind="shape"]').getByLabel('아래로').click();
  await expect(page.getByTestId('gfx-layer').first()).toHaveAttribute('data-kind', 'text');
  // 되돌리기
  await page.locator('[data-testid="gfx-layer"]').first().click();
  await page.keyboard.press('Control+Z');
  await expect(page.getByTestId('gfx-layer').first()).toHaveAttribute('data-kind', 'shape');

  // D4 일반 클립: 자주 쓰는 속성(크기 50% → 모서리가 비어 검정)
  await placeStill(page, 'red.png', 'V2', 200, 30);
  await clipEl(page, 'V2', 200).click();
  await tabExact(page, '속성');
  await setNum(page, 'prop-input-clip-scale', 50);
  await expectPx(page, 210, 0.1, 0.1, [0, 0, 0]);
  await expectPx(page, 210, 0.5, 0.5, [255, 0, 0]);

  // 저장 후 다시 열어도 그래픽·키프레임이 남는다(그래픽은 미디어가 없어 화면도 그대로)
  await reloadApp(page);
  await tab(page, '타임라인');
  await expectPx(page, 15, 0.5, 0.35, [0, 0, 255]);
});

/** 완료 기준: 템플릿 저장·재사용 */
test('D5 템플릿: 변수 지정·저장·놓기·변수 편집·파일 내보내기·설치·새로고침 유지', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('sequence-add').click();
  await tab(page, '타임라인');
  await menu(page, 'clip', 'newTextGraphic');
  await tabExact(page, '속성');
  await page.getByTestId('gfx-text').fill('하단 자막');
  await page.getByTestId('gfx-text').press('Enter');
  await setNum(page, 'gfx-variable', '제목');
  await page.getByTestId('gfx-add-rect').click();
  await setNum(page, 'gfx-variable', '바탕');
  await page.locator('[data-testid="gfx-layer"][data-kind="shape"]').getByLabel('아래로').click();
  await expect(page.getByTestId('tpl-var')).toHaveCount(2);
  await page.getByTestId('tpl-name').fill('lower third');
  await page.getByTestId('tpl-save').click();
  await expect(page.getByTestId('tpl-saved')).toContainText('lower third');

  // 템플릿 패널에서 다른 시각에 놓기
  await tabExact(page, '템플릿');
  await expect(page.getByTestId('tpl-item')).toHaveCount(1);
  await setPlayhead(page, tc(200));
  await page.getByTestId('tpl-apply').click();
  await expect(clipEl(page, 'V1', 200)).toHaveAttribute('data-source-type', 'graphic');
  await tabExact(page, '속성');
  await expect(page.getByTestId('gfx-template-of')).toContainText('lower third');
  // 변수 편집: 새 클립만 바뀐다
  await setNum(page, 'tpl-var-제목', '다른 글');
  await expect(page.locator('[data-testid="gfx-layer"][data-kind="text"]')).toHaveAttribute('data-name', '다른 글');
  await page.getByTestId('tpl-var-바탕').fill('#00ff00');
  await expectPx(page, 210, 0.5, 0.585, [0, 255, 0]);
  await clipEl(page, 'V1', 0).click();
  await expect(page.getByTestId('gfx-text')).toHaveValue('하단 자막');
  await expectPx(page, 10, 0.5, 0.585, [61, 111, 214]);

  // 파일로 내보내기 → 지우기 → 파일에서 설치
  await tabExact(page, '템플릿');
  const dl = page.waitForEvent('download');
  await page.getByTestId('tpl-export').click();
  const file = await saveDownload(await dl);
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  expect(json.format).toBe('rea-template');
  expect(json.layers).toHaveLength(2);
  await page.getByTestId('tpl-delete').click();
  await expect(page.getByTestId('tpl-item')).toHaveCount(0);
  await page.getByTestId('tpl-install').setInputFiles(file);
  await expect(page.getByTestId('tpl-item')).toHaveCount(1);
  // 형식이 틀린 파일은 거절
  fs.writeFileSync(`${file}.bad.json`, '{"format":"x"}');
  await page.getByTestId('tpl-install').setInputFiles(`${file}.bad.json`);
  await expect(page.getByTestId('tpl-error')).toBeVisible();

  // 새로고침 뒤에도 템플릿(모든 프로젝트 공용)과 클립이 남는다
  await reloadApp(page);
  await tabExact(page, '템플릿');
  await expect(page.getByTestId('tpl-item')).toHaveCount(1);
  await tab(page, '타임라인');
  await expect(clipEl(page, 'V1', 200)).toHaveAttribute('data-source-type', 'graphic');
});
