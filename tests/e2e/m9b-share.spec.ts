import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { openApp, reloadApp, menu, waitSaved } from './helpers';

const FIX = path.join(__dirname, '..', 'fixtures');
// 한글 경로는 setInputFiles로 넘어가지 않는다(캡슐 함정) → 영문 임시 폴더
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rea-share-'));

async function newProject(page: Page, name: string) {
  await menu(page, 'file', 'newProject');
  await page.getByTestId('new-project-name').fill(name);
  await page.getByTestId('new-project-ok').click();
  await expect(page.getByTestId('project-name')).toHaveValue(name);
  await waitSaved(page);
}

const markersOf = (page: Page) => page.evaluate(() => {
  const p = (window as unknown as { __reaProject: () => { sequences: { name: string; markers?: { frame: number; label: string; note: string; color: string }[] }[] } }).__reaProject();
  return p.sequences.map((s) => ({ name: s.name, markers: (s.markers ?? []).map((m) => ({ frame: m.frame, label: m.label, note: m.note, color: m.color })) }));
});

// ---------- I4 프로덕션 ----------
test('I4 프로덕션으로 프로젝트 3개 묶기: 순서·열기·새로고침 뒤 유지', async ({ page }) => {
  await openApp(page);
  await newProject(page, '1화');
  await newProject(page, '2화');
  await newProject(page, '3화');

  await menu(page, 'file', 'productions');
  await page.getByTestId('production-name').fill('시즌 1');
  await page.getByTestId('production-create').click();
  const card = page.getByTestId('production-card').filter({ hasText: '시즌 1' });
  await expect(card).toHaveCount(1);
  for (const n of ['1화', '2화', '3화']) {
    await card.getByTestId('production-add-select').selectOption({ label: n });
    await card.getByTestId('production-add').click();
  }
  await expect(card.getByTestId('production-project')).toHaveText([/1화/, /2화/, /3화/]);
  // 3화를 맨 위로
  await card.getByTestId('production-project').filter({ hasText: '3화' }).getByTestId('production-move-up').click();
  await card.getByTestId('production-project').filter({ hasText: '3화' }).getByTestId('production-move-up').click();
  await expect(card.getByTestId('production-project')).toHaveText([/3화/, /1화/, /2화/]);
  // 프로덕션에서 1화 열기 → 상태 표시줄에 프로덕션 이름
  await card.getByTestId('production-project').filter({ hasText: '1화' }).getByTestId('production-open').click();
  await expect(page.getByTestId('project-name')).toHaveValue('1화');
  await expect(page.getByTestId('status-production')).toHaveText(/시즌 1/);

  await reloadApp(page);
  await expect(page.getByTestId('status-production')).toHaveText(/시즌 1/);
  await menu(page, 'file', 'productions');
  await expect(page.getByTestId('production-card').filter({ hasText: '시즌 1' }).getByTestId('production-project')).toHaveText([/3화/, /1화/, /2화/]);
});

test('I4 같은 프로덕션 안 다른 프로젝트의 시퀀스를 가져온다(자산은 같은 id로 공유)', async ({ page }) => {
  await openApp(page);
  await newProject(page, '예고편');
  await page.getByTestId('media-input').setInputFiles(path.join(FIX, 'clip-h264.mp4'));
  await expect(page.getByTestId('asset-item')).toHaveCount(1);
  await page.getByTestId('asset-item').first().click();
  await menu(page, 'sequence', 'sequenceFromSelection');
  await waitSaved(page);
  const src = await page.evaluate(() => (window as unknown as { __reaProject: () => { assets: { id: string }[]; sequences: { name: string }[] } }).__reaProject());
  await newProject(page, '본편');

  await menu(page, 'file', 'productions');
  await page.getByTestId('production-name').fill('영화');
  await page.getByTestId('production-create').click();
  const card = page.getByTestId('production-card').filter({ hasText: '영화' });
  for (const n of ['예고편', '본편']) {
    await card.getByTestId('production-add-select').selectOption({ label: n });
    await card.getByTestId('production-add').click();
  }
  await card.getByTestId('production-seq-select').selectOption({ label: `예고편 / ${src.sequences[0].name}` });
  await card.getByTestId('production-seq-import').click();
  await expect(page.getByTestId('production-note')).toContainText('가져왔습니다');
  const dst = await page.evaluate(() => (window as unknown as { __reaProject: () => { name: string; assets: { id: string }[]; sequences: { name: string; clips: unknown[] }[] } }).__reaProject());
  expect(dst.name).toBe('본편');
  expect(dst.sequences.map((s) => s.name)).toEqual([src.sequences[0].name]);
  expect(dst.sequences[0].clips.length).toBeGreaterThan(0);
  expect(dst.assets.map((a) => a.id)).toEqual(src.assets.map((a) => a.id));
  // 되돌리기 한 번이면 가져오기 전체가 돌아간다
  await page.getByTestId('dialog-close').click();
  await page.keyboard.press('Control+z');
  const undone = await page.evaluate(() => (window as unknown as { __reaProject: () => { assets: unknown[]; sequences: unknown[] } }).__reaProject());
  expect(undone.sequences.length + undone.assets.length).toBe(0);
});

// ---------- I2 검토 공유 ----------
test('I2 검토 링크에서 타임코드 댓글 → 마커로 가져오기', async ({ page, context }) => {
  await openApp(page);
  await page.getByTestId('sequence-add').click();
  await waitSaved(page);
  // 시퀀스 인을 2초(60프레임)에 둔다: 내보낸 영상의 0초 = 시퀀스 60프레임
  await page.evaluate(() => (window as unknown as { __reaSetSeqIn: (f: number) => void }).__reaSetSeqIn(60));

  // 편집기: 검토 링크 만들기 → 검토 묶음(.rea-review.json) 내려받기
  await menu(page, 'file', 'reviewLink');
  const dl = page.waitForEvent('download');
  await page.getByTestId('review-package-download').click();
  const pkgPath = path.join(TMP, 'review.rea-review.json');
  await (await dl).saveAs(pkgPath);
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  expect(pkg).toMatchObject({ format: 'rea-review', fps: 30, startFrame: 60 });
  await expect(page.getByTestId('review-link')).toHaveAttribute('href', /\/review/);
  await page.getByTestId('dialog-close').click();

  // 검토자: 검토 페이지(같은 앱의 /review)에서 영상과 묶음을 열고 댓글 2개
  const r = await context.newPage();
  await r.goto('/review');
  await r.getByTestId('review-package-input').setInputFiles(pkgPath);
  await r.getByTestId('review-video-input').setInputFiles(path.join(FIX, 'count1080.mp4'));
  await expect(r.getByTestId('review-video')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
  await r.getByTestId('review-author').fill('김검토');
  await r.evaluate(() => { (document.querySelector('[data-testid="review-video"]') as HTMLVideoElement).currentTime = 1.5; });
  await expect(r.getByTestId('review-tc')).toHaveText('00:00:01:15');
  await r.getByTestId('review-text').fill('여기 색이 어둡습니다');
  await r.getByTestId('review-add').click();
  await r.evaluate(() => { (document.querySelector('[data-testid="review-video"]') as HTMLVideoElement).currentTime = 3; });
  await expect(r.getByTestId('review-tc')).toHaveText('00:00:03:00');
  await r.getByTestId('review-text').fill('컷이 너무 빠름');
  await r.getByTestId('review-text').press('Enter');
  await expect(r.getByTestId('review-comment')).toHaveCount(2);
  await expect(r.getByTestId('review-comment').first()).toContainText('00:00:01:15');
  const dl2 = r.waitForEvent('download');
  await r.getByTestId('review-export').click();
  const outPath = path.join(TMP, 'comments.rea-review.json');
  await (await dl2).saveAs(outPath);
  await r.close();

  // 편집기: 검토 댓글 가져오기 → 시퀀스 마커(시작 프레임 60을 더함)
  await menu(page, 'file', 'importReview');
  await page.getByTestId('review-file-input').setInputFiles(outPath);
  await expect(page.getByTestId('review-preview-row')).toHaveCount(2);
  await page.getByTestId('review-import-ok').click();
  const ms = (await markersOf(page))[0].markers;
  expect(ms.map((m) => m.frame)).toEqual([105, 150]);
  expect(ms[0]).toMatchObject({ label: '김검토', note: '여기 색이 어둡습니다' });
  expect(ms[1].note).toBe('컷이 너무 빠름');

  // 같은 파일을 다시 가져와도 겹치지 않는다
  await menu(page, 'file', 'importReview');
  await page.getByTestId('review-file-input').setInputFiles(outPath);
  await expect(page.getByTestId('review-preview-note')).toContainText('이미 있는 댓글 2개');
  await page.getByTestId('dialog-close').click();
  // 되돌리기 한 번이면 가져온 마커가 모두 빠진다
  await page.keyboard.press('Control+z');
  expect((await markersOf(page))[0].markers).toHaveLength(0);
});

test('I2 글 형식 댓글(타임코드 줄)도 마커로 가져온다', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('sequence-add').click();
  await waitSaved(page);
  const txt = path.join(TMP, 'notes.txt');
  fs.writeFileSync(txt, '00:00:02:00 박PD: 자막 오타\n0:04 음악 크게\n잘못된 줄\n');
  await menu(page, 'file', 'importReview');
  await page.getByTestId('review-file-input').setInputFiles(txt);
  await expect(page.getByTestId('review-preview-row')).toHaveCount(2);
  await expect(page.getByTestId('review-preview-note')).toContainText('읽지 못한 줄 1개');
  await page.getByTestId('review-import-ok').click();
  const ms = (await markersOf(page))[0].markers;
  expect(ms).toEqual([
    expect.objectContaining({ frame: 60, label: '박PD', note: '자막 오타' }),
    expect.objectContaining({ frame: 120, note: '음악 크게' }),
  ]);
});
