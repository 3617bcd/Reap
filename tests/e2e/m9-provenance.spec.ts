import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { menu, openApp } from './helpers';
import { importFiles } from './media-helpers';
import { setSourceRange, tab } from './edit-helpers';
import { tc } from './fx-helpers';
import { openExport, saveDownload } from './export-helpers';

/**
 * H5 완료 기준: 내보낸 MP4에 C2PA 출처 정보가 들어가고, 표준 읽기 도구(c2pa-rs, python c2pa)가
 * 해시·서명이 맞다고 읽는다. 이 컴퓨터가 만든 인증서라 "신뢰 목록에 없음" 하나만 남는다.
 */
const COMPOSITE = 'http://cv.iptc.org/newscodes/digitalsourcetype/compositeCapture';

function c2paRead(file: string) {
  const out = execFileSync('python3', ['-c', `import c2pa,sys;print(c2pa.Reader('video/mp4', open(sys.argv[1],'rb')).json())`, file], { encoding: 'utf8' });
  return JSON.parse(out) as {
    active_manifest: string; validation_state?: string; validation_status?: { code: string }[];
    manifests: Record<string, { title: string; assertions: { label: string; data: Record<string, unknown> }[]; signature_info?: { common_name?: string } }>;
  };
}

test('H5 출처 정보: 작성자를 정하고 MP4로 내보내면 C2PA가 들어가고 표준 도구가 확인한다', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page);
  // 작성자 이름
  await menu(page, 'file', 'provenance');
  await expect(page.getByTestId('prov-identity')).toContainText('지문');
  await page.getByTestId('prov-author').fill('샘');
  await page.getByTestId('dialog-close').click();

  await importFiles(page, ['frames.mp4']);
  await page.getByTestId('sequence-add').click();
  await setSourceRange(page, 'frames.mp4', tc(0), tc(59));
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  await openExport(page);
  await expect(page.getByTestId('export-provenance')).toBeChecked();
  await page.getByTestId('export-name').fill('prov-test');
  const dl = page.waitForEvent('download', { timeout: 90_000 });
  await page.getByTestId('export-start').click();
  const file = await saveDownload(await dl);
  await expect(page.getByTestId('queue-job').first()).toHaveAttribute('data-provenance', 'true');
  await expect(page.getByTestId('queue-provenance')).toBeVisible();

  // 영상은 그대로 풀린다
  const frames = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim();
  expect(Number(frames)).toBe(60);
  // 표준 도구
  const j = c2paRead(file);
  expect(j.validation_state).toBe('Valid');
  expect((j.validation_status ?? []).map((x) => x.code)).toEqual(['signingCredential.untrusted']);
  const m = j.manifests[j.active_manifest];
  expect(m.title).toBe('prov-test.mp4');
  expect(m.signature_info?.common_name).toContain('이 컴퓨터');
  const actions = m.assertions.find((a) => a.label === 'c2pa.actions.v2')!.data.actions as { action: string; digitalSourceType: string; softwareAgent: { name: string } }[];
  expect(actions[0]).toMatchObject({ action: 'c2pa.created', digitalSourceType: COMPOSITE });
  expect(actions[0].softwareAgent.name).toContain('편집기');
  expect(m.assertions.find((a) => a.label === 'c2pa.hash.bmff.v3')).toBeTruthy();
  const cw = m.assertions.find((a) => a.label === 'stds.schema-org.CreativeWork')!.data as { author: { name: string }[] };
  expect(cw.author[0].name).toBe('샘');

  // 편집기 안 확인: 같은 파일을 골라 해시·서명 확인
  await menu(page, 'file', 'provenance');
  await page.getByTestId('prov-check-input').setInputFiles(file);
  const rep = page.getByTestId('prov-report');
  await expect(rep).toHaveAttribute('data-found', 'true', { timeout: 20_000 });
  await expect(rep).toHaveAttribute('data-hash', 'true');
  await expect(rep).toHaveAttribute('data-signature', 'true');
  await expect(rep).toContainText('작성자: 샘');
  await expect(page.getByTestId('prov-action').first()).toHaveAttribute('data-source', COMPOSITE);
});

test('H5 출처 정보를 끄면 넣지 않는다', async ({ page }) => {
  test.setTimeout(90_000);
  await openApp(page);
  await importFiles(page, ['frames.mp4']);
  await page.getByTestId('sequence-add').click();
  await setSourceRange(page, 'frames.mp4', tc(0), tc(29));
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
  await openExport(page);
  await page.getByTestId('export-provenance').uncheck();
  const dl = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByTestId('export-start').click();
  const file = await saveDownload(await dl);
  await expect(page.getByTestId('queue-job').first()).toHaveAttribute('data-provenance', '');
  expect(() => c2paRead(file)).toThrow();
});
