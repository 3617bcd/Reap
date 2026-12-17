import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { menu, openApp } from './helpers';
import { clipEl, clips, programSrcFrame, setPlayhead, setSourceRange, tab, threeClips, timelineScale } from './edit-helpers';
import { asset, FIX, importFiles } from './media-helpers';
import { otioRead, saveDownload, unzipList, unzipRead, unzipTest } from './export-helpers';

/**
 * 완료 기준(plan.md 4장 M3): EDL·FCP XML 내보내기를 다른 편집기에서 열어 컷 위치 일치.
 * 이 환경에는 상용 편집기가 없어서, 편집기들이 쓰는 공개 교환 라이브러리 OpenTimelineIO(cmx_3600·fcp_xml 읽기)로 열어 컷 위치를 대조한다.
 */

async function exportXchg(page: import('@playwright/test').Page, fmt: 'edl' | 'xml') {
  await menu(page, 'file', fmt === 'edl' ? 'exportEdl' : 'exportXml');
  await expect(page.getByTestId('xchg-format')).toHaveValue(fmt);
  const dl = page.waitForEvent('download');
  await page.getByTestId('xchg-export').click();
  return saveDownload(await dl);
}

test('H3 EDL·FCP XML: 다른 도구(OpenTimelineIO)로 열어 컷 위치·원본 구간 일치', async ({ page }) => {
  test.setTimeout(180_000);
  await openApp(page);
  await threeClips(page); // V1: [0,30)=원본 0, [30,60)=원본 60, [60,90)=원본 30 (+ 링크된 A1)
  await timelineScale(page, 10);
  // V2: 원본 3초(90)부터 10프레임을 20프레임 위치에
  await page.locator('[data-testid="track-header"][data-track="V2"]').getByTestId('track-target').click();
  await page.locator('[data-testid="track-header"][data-track="A2"]').getByTestId('track-target').click();
  await setSourceRange(page, 'frames.mp4', '00:00:03:00', '00:00:03:09');
  await tab(page, '타임라인');
  await setPlayhead(page, '00:00:00:20');
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');

  const v1 = await clips(page, 'V1');
  const v2 = await clips(page, 'V2');
  const a1 = await clips(page, 'A1');
  expect(v1.map((c) => [c.start, c.duration, c.srcIn])).toEqual([[0, 30, 0], [30, 30, 60], [60, 30, 30]]);
  expect(v2.map((c) => [c.start, c.duration, c.srcIn])).toEqual([[20, 10, 90]]);

  // EDL: V1 + A1~A2
  const edl = await exportXchg(page, 'edl');
  const edlText = fs.readFileSync(edl, 'utf8');
  expect(edlText).toMatch(/^TITLE: /);
  expect(edlText).toContain('FCM: NON-DROP FRAME');
  expect(edlText).toContain('* FROM CLIP NAME: frames.mp4');
  const eTracks = otioRead(edl, 'cmx_3600');
  const eVideo = eTracks.find((t) => t.kind === 'Video')!;
  expect(eVideo.clips.map((c) => [c.start, c.duration, c.srcIn])).toEqual(v1.map((c) => [c.start, c.duration, c.srcIn]));
  const eAudio = eTracks.filter((t) => t.kind === 'Audio');
  expect(eAudio.length).toBeGreaterThanOrEqual(1);
  expect(eAudio[0].clips.map((c) => [c.start, c.duration])).toEqual(a1.map((c) => [c.start, c.duration]));


  // FCP XML: 모든 트랙
  const xml = await exportXchg(page, 'xml');
  const xTracks = otioRead(xml, 'fcp_xml');
  const xVideo = xTracks.filter((t) => t.kind === 'Video');
  expect(xVideo).toHaveLength(3);
  expect(xVideo[0].clips.map((c) => [c.start, c.duration, c.srcIn])).toEqual(v1.map((c) => [c.start, c.duration, c.srcIn]));
  expect(xVideo[1].clips.map((c) => [c.start, c.duration, c.srcIn])).toEqual(v2.map((c) => [c.start, c.duration, c.srcIn]));
  const xAudio = xTracks.filter((t) => t.kind === 'Audio');
  expect(xAudio[0].clips.map((c) => [c.start, c.duration, c.srcIn])).toEqual(a1.map((c) => [c.start, c.duration, c.srcIn]));
  expect(xVideo[0].clips.every((c) => c.name === 'frames.mp4')).toBe(true);
});

test('H3 속도 200% 클립: EDL M2 줄·FCP XML 속도 효과, 기록 위치 일치', async ({ page }) => {
  await openApp(page);
  await threeClips(page);
  await timelineScale(page, 10);
  await page.getByTestId('tool-select').click();
  await clipEl(page, 'V1', 30).click();
  await tab(page, '효과 컨트롤');
  await page.getByTestId('speed-input').fill('200');
  await page.getByTestId('speed-ripple').check();
  await page.getByTestId('speed-apply').click();
  await tab(page, '타임라인');
  const v1 = await clips(page, 'V1');
  expect(v1.map((c) => [c.start, c.duration, c.srcIn])).toEqual([[0, 30, 0], [30, 15, 60], [45, 30, 30]]);

  const edl = await exportXchg(page, 'edl');
  const text = fs.readFileSync(edl, 'utf8');
  expect(text).toMatch(/^M2 {3}AX {7}060\.0 {16}00:00:02:00\r?$/m);
  const eVideo = otioRead(edl, 'cmx_3600').find((t) => t.kind === 'Video')!;
  expect(eVideo.clips.map((c) => [c.start, c.duration])).toEqual(v1.map((c) => [c.start, c.duration]));
  expect(eVideo.clips.map((c) => c.srcIn)).toEqual([0, 60, 30]);

  const xml = await exportXchg(page, 'xml');
  expect(fs.readFileSync(xml, 'utf8')).toContain('<effectid>timeremap</effectid>');
  const xVideo = otioRead(xml, 'fcp_xml').filter((t) => t.kind === 'Video')[0];
  expect(xVideo.clips.map((c) => [c.start, c.duration])).toEqual(v1.map((c) => [c.start, c.duration]));
  expect(xVideo.clips.map((c) => c.srcIn)).toEqual([0, 60, 30]);
});

test('A1 사용 미디어만 모으기(.rea.zip) 후 가져오면 미디어가 연결된 채로 열린다', async ({ page }) => {
  test.setTimeout(180_000);
  await openApp(page);
  // 헤드리스 테스트 브라우저는 한글 내려받기 이름을 "download"로 바꾸므로 영문 이름을 쓴다
  await page.getByTestId('project-name').fill('collect-test');
  await page.getByTestId('project-name').press('Enter');
  await importFiles(page, ['frames.mp4', 'tone.wav', 'still.png']);
  await page.getByTestId('sequence-add').click();
  await tab(page, '타임라인');
  await setSourceRange(page, 'frames.mp4', '00:00:01:00', '00:00:01:29');
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  expect(await clips(page, 'V1')).toHaveLength(1);

  await menu(page, 'file', 'collectMedia');
  const sum = page.getByTestId('collect-summary');
  await expect(sum).toHaveAttribute('data-files', '1');
  await expect(sum).toHaveAttribute('data-assets', '1');
  // 쓰지 않는 자산도 넣으면 3개
  await page.getByTestId('collect-unused').check();
  await expect(sum).toHaveAttribute('data-files', '3');
  await page.getByTestId('collect-unused').uncheck();
  const dl = page.waitForEvent('download');
  await page.getByTestId('collect-run').click();
  const zip = await saveDownload(await dl);
  expect(zip.endsWith('collect-test.rea.zip')).toBe(true);

  // 다른 도구(파이썬 zipfile)로 열어 확인
  expect(unzipTest(zip)).toBe('None'); // CRC 이상 없음
  expect(unzipList(zip).sort()).toEqual(['media/frames.mp4', 'project.rea.json']);
  const meta = JSON.parse(unzipRead(zip, 'project.rea.json'));
  expect(meta.format).toBe('rea-editor-archive');
  expect(meta.project.assets.map((a: { name: string }) => a.name)).toEqual(['frames.mp4']);
  expect(meta.project.sequences).toHaveLength(1);
  const md5 = (f: string, inner?: string) => execFileSync('python3', ['-c', inner
    ? 'import sys,zipfile,hashlib;print(hashlib.md5(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2])).hexdigest())'
    : 'import sys,hashlib;print(hashlib.md5(open(sys.argv[1],"rb").read()).hexdigest())', f, ...(inner ? [inner] : [])]).toString().trim();
  expect(md5(zip, 'media/frames.mp4')).toBe(md5(FIX('frames.mp4')));

  // 가져오기: 새 프로젝트로 열리고, 미디어가 연결되어 바로 재생된다
  await menu(page, 'file', 'importArchive');
  await page.getByTestId('archive-input').setInputFiles(zip);
  await expect(asset(page, 'frames.mp4')).toHaveCount(1);
  await expect(asset(page, 'tone.wav')).toHaveCount(0);
  await expect(asset(page, 'frames.mp4')).toHaveAttribute('data-status', 'online');
  await tab(page, '타임라인');
  expect((await clips(page, 'V1')).map((c) => [c.start, c.duration, c.srcIn])).toEqual([[0, 30, 30]]);
  await setPlayhead(page, '00:00:00:05');
  expect(await programSrcFrame(page, 5)).toBe(35);
});
