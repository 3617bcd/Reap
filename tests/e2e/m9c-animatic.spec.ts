import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { openApp, menu, waitSaved } from './helpers';
import { importFiles, asset, FIX } from './media-helpers';
import { clipEl } from './edit-helpers';
import { expectPx, programPx, tc } from './fx-helpers';
import { setPlayhead } from './edit-helpers';

type P = { assets: { id: string; name: string; generated?: { provider: string } }[]; sequences: { id: string; name: string; markers?: { frame: number; label: string }[]; clips: { start: number; duration: number; trackId: string; source: { type: string; assetId?: string }; shot?: { name: string; status: string } }[]; tracks: { id: string; kind: string }[] }[] };
const project = (page: Page) => page.evaluate(() => (window as unknown as { __reaProject: () => P }).__reaProject());
const animatic = async (page: Page) => (await project(page)).sequences.find((s) => s.name === '애니메틱')!;
const row = (s: P['sequences'][number]) => s.clips.map((c) => [s.tracks.find((t) => t.id === c.trackId)!.kind, c.start, c.duration, c.source.type, c.shot?.status ?? '']).sort((a, b) => String(a[0]).localeCompare(String(b[0])) || Number(a[1]) - Number(b[1]));

test('P4 애니메틱: 고른 그림을 컷 길이만큼 깔고, 고른 샷을 영상으로 바꾼다(되돌리기 한 번)', async ({ page }) => {
  await openApp(page);
  await importFiles(page, ['red.png', 'blue.png', 'greenscreen.png', 'clip-h264.mp4']);
  await asset(page, 'red.png').click();
  await asset(page, 'blue.png').click({ modifiers: ['ControlOrMeta'] });
  await asset(page, 'greenscreen.png').click({ modifiers: ['ControlOrMeta'] });
  await menu(page, 'sequence', 'createAnimatic');
  await expect(page.getByTestId('animatic-count')).toContainText('고른 그림 3개');
  await page.getByTestId('animatic-seconds').fill('2');
  await page.getByTestId('animatic-ok').click();
  await expect(page.getByTestId('a11y-live')).toContainText('샷 3개');
  let s = await animatic(page);
  expect(row(s)).toEqual([['video', 0, 60, 'graphic', 'board'], ['video', 60, 60, 'graphic', 'board'], ['video', 120, 60, 'graphic', 'board']]);
  expect(s.markers!.map((m) => [m.frame, m.label])).toEqual([[0, '샷 1'], [60, '샷 2'], [120, '샷 3']]);
  // 프로그램 화면 = 그 샷의 그림
  await expectPx(page, 10, 0.5, 0.3, [253, 0, 0], 12);
  await expectPx(page, 70, 0.5, 0.3, [0, 0, 254], 12);

  // 샷 2를 고르고 영상(3초)으로 바꾸기 → 컷 길이 60프레임으로 잘림, 소리도 같은 자리
  await clipEl(page, 'V1', 60).click();
  await asset(page, 'clip-h264.mp4').click();
  await menu(page, 'sequence', 'replaceShot');
  await expect(page.getByTestId('a11y-live')).toContainText('바꿨습니다');
  s = await animatic(page);
  expect(row(s)).toEqual([['audio', 60, 60, 'asset', ''], ['video', 0, 60, 'graphic', 'board'], ['video', 60, 60, 'asset', 'generated'], ['video', 120, 60, 'graphic', 'board']]);
  await setPlayhead(page, tc(70));
  await expect.poll(async () => (await programPx(page, 0.5, 0.3))[2], { timeout: 10_000 }).toBeLessThan(200);
  await waitSaved(page);
  await page.keyboard.press('Control+z');
  expect(row(await animatic(page))).toEqual([['video', 0, 60, 'graphic', 'board'], ['video', 60, 60, 'graphic', 'board'], ['video', 120, 60, 'graphic', 'board']]);
});

test('P4 에이전트가 MCP로 애니메틱을 만들고, 파일을 가져와 샷을 바꾼다', async ({ page }) => {
  const port = 3298;
  const proc = spawn(process.execPath, [path.join(__dirname, '..', '..', 'scripts', 'mcp-bridge.mjs')], { env: { ...process.env, REA_MCP_PORT: String(port) } });
  let next = 1;
  const waits = new Map<number, (v: { result: { content: { type: string; text?: string }[]; isError: boolean } }) => void>();
  readline.createInterface({ input: proc.stdout }).on('line', (l) => { const m = JSON.parse(l); waits.get(m.id)?.(m); });
  const req = (method: string, params: unknown = {}) => new Promise<{ result: { content: { type: string; text?: string }[]; isError: boolean } }>((r) => {
    const id = next++;
    waits.set(id, r);
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const call = async (name: string, args: Record<string, unknown> = {}) => (await req('tools/call', { name, arguments: args })).result;
  try {
    await new Promise((r) => proc.stderr.once('data', r));
    await req('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    await openApp(page);
    await importFiles(page, ['red.png', 'blue.png']);
    await menu(page, 'ai', 'mcp');
    await page.getByTestId('mcp-port').fill(String(port));
    await page.getByTestId('mcp-port').blur();
    await page.getByTestId('mcp-enabled').check();
    await expect(page.getByTestId('mcp-state')).toHaveAttribute('data-state', 'on', { timeout: 10_000 });
    await page.getByTestId('dialog-close').click();

    const made = await call('make_animatic', { name: '애니메틱', shots: [
      { asset: 'red', seconds: 1, name: '오프닝', prompt: '붉은 새벽' },
      { asset: 'blue.png', seconds: 2, name: '바다', caption: '파도가 친다' },
      { asset: '없는 그림' },
    ] });
    expect(made.content[0].text).toContain('샷 2개');
    expect(made.content[0].text).toContain('찾지 못한 그림: 없는 그림');
    const shots = JSON.parse((await call('list_shots')).content[0].text!);
    expect(shots.shots.map((x: { name: string; start: number; seconds: number; status: string; prompt?: string }) => [x.name, x.start, x.seconds, x.status, x.prompt ?? ''])).toEqual([['오프닝', 0, 1, 'board', '붉은 새벽'], ['바다', 30, 2, 'board', '']]);

    // 에이전트가 만든 영상 파일(이 컴퓨터 경로)을 가져와 "바다" 자리에 넣는다
    const imp = await call('import_file', { path: FIX('frames.mp4'), generated: true, prompt: '파도', model: 'test-model' });
    expect(imp.isError).toBe(false);
    const info = JSON.parse(imp.content[0].text!);
    expect(info).toMatchObject({ name: 'frames.mp4', kind: 'video', seconds: 4 });
    expect((await project(page)).assets.find((a) => a.id === info.id)?.generated?.provider).toBe('agent');
    expect((await call('import_file', { path: '/etc/passwd' })).isError).toBe(true);

    const rep = await call('replace_shot', { shot: '2', asset: info.name });
    expect(rep.content[0].text).toContain('바꿨습니다');
    const after = JSON.parse((await call('list_shots')).content[0].text!);
    expect(after.shots[1]).toMatchObject({ name: '바다', start: 30, seconds: 2, status: 'generated', assets: ['frames.mp4'] });
    // 4초 영상이 2초 컷에 맞게 잘림
    const s = await animatic(page);
    expect(row(s).filter((r) => r[3] === 'asset')).toEqual([['audio', 30, 60, 'asset', ''], ['video', 30, 60, 'asset', 'generated']]);
    const frame = await call('get_frame', { frame: 40 });
    expect(frame.content[0].type).toBe('image');
    // 되돌리기 한 번 = 바꾸기 전 보드
    expect((await call('undo')).content[0].text).toContain('replace_shot');
    expect(JSON.parse((await call('list_shots')).content[0].text!).shots[1].status).toBe('board');
  } finally {
    proc.kill();
  }
});
