import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';
import { openApp, menu, waitSaved } from './helpers';
import { tabExact } from './fx-helpers';

const FIX = path.join(__dirname, '..', 'fixtures');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rea-collab-'));
const project = (page: Page) => page.evaluate(() => (window as unknown as { __reaProject: () => {
  id: string; name: string; bins: { name: string }[]; assets: { id: string; name: string }[];
  sequences: { id: string; markers?: { frame: number }[]; clips: { id: string; source: { type: string; layers?: { kind: string; color?: string; font?: string; size?: number; bold?: boolean }[] } }[] }[];
} }).__reaProject());

// ---------- I1 팀 프로젝트(잠금 기반) ----------
/** 두 사람 = 저장소가 따로인 브라우저 문맥 둘. 공유 폴더 = 테스트 쪽 메모리(같은 폴더를 두 문맥이 본다) */
async function teamContext(browser: Browser, folder: Map<string, string>): Promise<BrowserContext> {
  const ctx = await browser.newContext({ baseURL: 'http://localhost:3100', viewport: { width: 1600, height: 900 } });
  await ctx.exposeBinding('__teamFs', (_src, op: string, name: string, text?: string) => {
    if (op === 'read') return folder.get(name) ?? null;
    if (op === 'write') { folder.set(name, text!); return null; }
    folder.delete(name);
    return null;
  });
  await ctx.addInitScript(() => {
    const call = (window as unknown as { __teamFs: (op: string, n: string, t?: string) => Promise<string | null> }).__teamFs;
    (window as unknown as Record<string, unknown>).__reaTeamDir = {
      name: '공유폴더',
      read: (n: string) => call('read', n),
      write: async (n: string, t: string) => { await call('write', n, t); },
      remove: async (n: string) => { await call('remove', n); },
    };
  });
  return ctx;
}

async function teamDialog(page: Page, user: string) {
  await menu(page, 'file', 'teamProject');
  await page.getByTestId('team-user').fill(user);
}
const closeDialog = (page: Page) => page.getByTestId('dialog-close').click();

test('I1 팀 프로젝트: 잠금을 가진 한 사람만 고치고, 올린 버전을 다른 사람이 받는다', async ({ browser }) => {
  const folder = new Map<string, string>();
  const ca = await teamContext(browser, folder);
  const cb = await teamContext(browser, folder);
  const a = await ca.newPage();
  const b = await cb.newPage();
  try {
    // 김편집: 프로젝트를 팀 폴더로 공유(v1, 잠금 가짐)
    await openApp(a);
    await a.getByTestId('project-name').fill('팀 영상');
    await a.getByTestId('project-name').press('Enter');
    await a.getByTestId('bin-add').click();
    await waitSaved(a);
    await teamDialog(a, '김편집');
    await a.getByTestId('team-share').click();
    await expect(a.getByTestId('team-message')).toContainText('v1');
    await expect(a.getByTestId('team-state')).toHaveAttribute('data-state', 'mine');
    await closeDialog(a);
    expect(JSON.parse(folder.get('edit.lock.json')!).user).toBe('김편집');

    // 이편집: 팀 폴더 열기 → 읽기 전용(고쳐도 바뀌지 않는다)
    await openApp(b);
    await teamDialog(b, '이편집');
    await b.getByTestId('team-open').click();
    await expect(b.getByTestId('project-name')).toHaveValue('팀 영상');
    await expect(b.getByTestId('team-state')).toHaveAttribute('data-state', 'other');
    await closeDialog(b);
    await expect(b.getByTestId('status-team')).toContainText('김편집 님 편집 중');
    await b.getByTestId('bin-add').click();
    await expect(b.getByTestId('bin-item')).toHaveCount(1);
    await expect(b.getByTestId('a11y-live')).toContainText('읽기 전용');
    expect((await project(b)).id).toBe((await project(a)).id);

    // 김편집이 고치고 올리면(잠금 유지) 이편집 쪽에 자동으로 들어온다
    await a.getByTestId('bin-add').click();
    await waitSaved(a);
    await a.getByTestId('status-team').click();
    await a.getByTestId('team-checkin').click();
    await expect(a.getByTestId('team-message')).toContainText('v2');
    await closeDialog(a);
    await expect(b.getByTestId('bin-item')).toHaveCount(2, { timeout: 10_000 });
    await expect(b.getByTestId('status-team')).toContainText('v2');

    // 이편집은 편집을 시작할 수 없다(잠금이 남의 것)
    await b.getByTestId('status-team').click();
    await expect(b.getByTestId('team-checkout')).toBeDisabled();

    // 김편집이 편집을 끝내면 이편집이 잠금을 가져와 고치고 올린다
    await a.getByTestId('status-team').click();
    await a.getByTestId('team-release').click();
    await expect(a.getByTestId('team-message')).toContainText('v3');
    await expect(a.getByTestId('team-state')).toHaveAttribute('data-state', 'free', { timeout: 5000 });
    await closeDialog(a);
    await expect(b.getByTestId('team-checkout')).toBeEnabled({ timeout: 10_000 });
    await b.getByTestId('team-checkout').click();
    await expect(b.getByTestId('team-state')).toHaveAttribute('data-state', 'mine');
    await closeDialog(b);
    await b.getByTestId('bin-add').click();
    await expect(b.getByTestId('bin-item')).toHaveCount(3);
    await waitSaved(b);
    await b.getByTestId('status-team').click();
    await b.getByTestId('team-release').click();
    await expect(b.getByTestId('team-message')).toContainText('v4');
    await closeDialog(b);

    // 김편집 쪽(읽기 전용)에 v4가 들어온다
    await expect(a.getByTestId('bin-item')).toHaveCount(3, { timeout: 10_000 });
    await expect(a.getByTestId('status-team')).toContainText('v4');
    expect(JSON.parse(folder.get('project.rea-team.json')!)).toMatchObject({ version: 4, savedBy: '이편집' });
    expect(folder.has('edit.lock.json')).toBe(false);

    // 새로고침해도 팀 연결이 이어진다
    await a.reload();
    await expect(a.getByTestId('app-ready')).toBeVisible({ timeout: 30_000 });
    await expect(a.getByTestId('status-team')).toContainText('v4', { timeout: 10_000 });
  } finally {
    await ca.close();
    await cb.close();
  }
});

// ---------- I3 공용 라이브러리 ----------
test('I3 공용 라이브러리: 색·텍스트 모양·미디어를 다른 프로젝트에서 쓴다', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('media-input').setInputFiles(path.join(FIX, 'red.png'));
  await expect(page.getByTestId('asset-item')).toHaveCount(1);
  await page.getByTestId('sequence-add').click();
  await page.getByTestId('sequence-item').first().dblclick();
  await menu(page, 'clip', 'newTextGraphic');
  await menu(page, 'window', 'panel-sharedLib');
  const lib = page.locator('[data-panel="sharedLib"]');
  await lib.getByTestId('shared-color-input').fill('#123456');
  await lib.getByTestId('shared-color-add').click();
  await lib.getByTestId('shared-color-add').click(); // 같은 색은 한 번만
  await expect(lib.getByTestId('shared-color')).toHaveCount(1);
  await lib.getByTestId('shared-style-add').click();
  await expect(lib.getByTestId('shared-style')).toHaveCount(1);
  await tabExact(page, '프로젝트');
  await page.locator('[data-panel="project"]').getByTestId('asset-item').first().click();
  await tabExact(page, '공용 라이브러리');
  await lib.getByTestId('shared-media-add').click();
  await expect(lib.getByTestId('shared-media')).toHaveCount(1);
  const first = await project(page);

  // 다른 프로젝트: 목록이 그대로 보이고, 미디어는 같은 자산(id)으로 들어온다
  await menu(page, 'file', 'newProject');
  await page.getByTestId('new-project-name').fill('다른 영상');
  await page.getByTestId('new-project-ok').click();
  await expect(page.getByTestId('project-name')).toHaveValue('다른 영상');
  await expect(lib.getByTestId('shared-color')).toHaveCount(1);
  await lib.getByTestId('shared-media-place').click();
  await expect(page.getByTestId('asset-item')).toHaveCount(1);
  expect((await project(page)).assets[0].id).toBe(first.assets[0].id);
  // 색 칠하기 · 텍스트 모양 적용(고른 그래픽 레이어)
  await tabExact(page, '프로젝트');
  await page.getByTestId('sequence-add').click();
  await page.getByTestId('sequence-item').first().dblclick();
  await menu(page, 'clip', 'newTextGraphic');
  await tabExact(page, '공용 라이브러리');
  await lib.getByTestId('shared-color').first().locator('button.swatch').click();
  await expect(lib.getByTestId('shared-note')).toContainText('적용');
  const layer = () => project(page).then((p) => p.sequences[0].clips.find((c) => c.source.type === 'graphic')!.source.layers![0]);
  expect((await layer()).color).toBe('#123456');
  await lib.getByTestId('shared-style-apply').click();
  expect((await layer()).color).toBe((first.sequences[0].clips.find((c) => c.source.type === 'graphic')!.source.layers![0]).color);

  // 라이브러리 파일로 내보내 다른 사람에게 → 비운 뒤 가져오기
  const dl = page.waitForEvent('download');
  await lib.getByTestId('shared-export').click();
  const file = path.join(TMP, 'lib.rea-library.json');
  await (await dl).saveAs(file);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  expect(data.format).toBe('rea-library');
  expect(data.items.map((x: { kind: string }) => x.kind).sort()).toEqual(['color', 'media', 'textStyle']);
  const del = lib.getByRole('button', { name: /지우기/ });
  while (await del.count()) await del.first().click();
  await expect(lib.getByTestId('shared-color')).toHaveCount(0);
  await lib.getByTestId('shared-import-input').setInputFiles(file);
  await expect(lib.getByTestId('shared-note')).toContainText('항목 3개');
  await expect(lib.getByTestId('shared-color')).toHaveCount(1);
});

// ---------- I5 다른 기기에서 이어 하기 ----------
test('I5 다른 기기에서 내보낸 묶음을 같은 프로젝트로 이어 하기', async ({ page, browser }) => {
  // 휴대폰(다른 기기) = 저장소가 따로인 문맥
  const phone = await browser.newContext({ baseURL: 'http://localhost:3100', viewport: { width: 900, height: 1000 }, hasTouch: true });
  const m = await phone.newPage();
  let file: string;
  let phoneId: string;
  try {
    await openApp(m);
    await m.getByTestId('project-name').fill('휴대폰 편집');
    await m.getByTestId('project-name').press('Enter');
    await m.getByTestId('bin-add').click();
    await m.getByTestId('bin-add').click();
    await waitSaved(m);
    phoneId = (await project(m)).id;
    const dl = m.waitForEvent('download');
    await menu(m, 'file', 'exportArchive');
    file = path.join(TMP, 'phone.rea.json');
    await (await dl).saveAs(file);
  } finally {
    await phone.close();
  }

  // 데스크톱: 이어 하기 → 같은 id로 열린다
  await openApp(page);
  await menu(page, 'file', 'importArchive');
  await page.getByTestId('archive-mode-continue').check();
  await page.getByTestId('archive-input').setInputFiles(file);
  await expect(page.getByTestId('archive-peek-local')).toContainText('이 컴퓨터에는 없는');
  await page.getByTestId('archive-continue-ok').click();
  await expect(page.getByTestId('project-name')).toHaveValue('휴대폰 편집');
  expect((await project(page)).id).toBe(phoneId);
  await expect(page.getByTestId('bin-item')).toHaveCount(2);

  // 데스크톱에서 더 고친 뒤 같은 묶음을 다시 이어 하면: 경고 + 지금 것은 버전 기록에
  await page.getByTestId('bin-add').click();
  await waitSaved(page);
  await menu(page, 'file', 'importArchive');
  await page.getByTestId('archive-mode-continue').check();
  await page.getByTestId('archive-input').setInputFiles(file);
  await expect(page.getByTestId('archive-peek-local')).toContainText('이 컴퓨터 것이 더 최근');
  await page.getByTestId('archive-continue-ok').click();
  await expect(page.getByTestId('bin-item')).toHaveCount(2);
  await menu(page, 'file', 'openVersions');
  await expect(page.getByTestId('version-item').filter({ hasText: '이어 하기 전' })).toHaveCount(1);
  await expect(page.getByTestId('version-item').filter({ hasText: '이어 하기 전' })).toContainText('빈 3');
});

// ---------- J6 외부 에이전트(MCP) ----------
class McpClient {
  private next = 1;
  private waits = new Map<number, (v: unknown) => void>();
  readonly notes: string[] = [];
  constructor(readonly proc: ChildProcessWithoutNullStreams) {
    readline.createInterface({ input: proc.stdout }).on('line', (l) => {
      const m = JSON.parse(l);
      if (m.id && this.waits.has(m.id)) { this.waits.get(m.id)!(m); this.waits.delete(m.id); } else if (m.method) this.notes.push(m.method);
    });
  }
  request(method: string, params: unknown = {}): Promise<{ result?: { [k: string]: unknown }; error?: unknown }> {
    const id = this.next++;
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return new Promise((r) => this.waits.set(id, r as (v: unknown) => void));
  }
  notify(method: string) { this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`); }
}

const upgrade = (port: number, origin: string) => new Promise<number>((resolve) => {
  const req = http.request({ host: '127.0.0.1', port, path: '/rea', headers: { Connection: 'Upgrade', Upgrade: 'websocket', Origin: origin, 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' } });
  req.on('upgrade', (res, sock) => { sock.destroy(); resolve(res.statusCode ?? 0); });
  req.on('response', (res) => resolve(res.statusCode ?? 0));
  req.on('error', () => resolve(-1));
  req.end();
});

test('J6 외부 에이전트가 MCP로 도구를 부르고, 결과는 되돌릴 수 있다', async ({ page }) => {
  const port = 3299;
  const proc = spawn(process.execPath, [path.join(__dirname, '..', '..', 'scripts', 'mcp-bridge.mjs')], { env: { ...process.env, REA_MCP_PORT: String(port) } });
  const client = new McpClient(proc);
  try {
    await new Promise((r) => proc.stderr.once('data', r));
    const init = await client.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(init.result).toMatchObject({ serverInfo: { name: 'rea-editor' }, capabilities: { tools: { listChanged: true } } });
    client.notify('notifications/initialized');
    // 편집기가 붙기 전: 상태 도구만, 부르면 안내
    expect(((await client.request('tools/list')).result!.tools as { name: string }[]).map((t) => t.name)).toEqual(['rea_status']);
    // 다른 출처는 거절한다
    expect(await upgrade(port, 'http://evil.example')).toBe(403);

    await openApp(page);
    await page.getByTestId('sequence-add').click();
    await page.getByTestId('sequence-item').first().dblclick();
    await waitSaved(page);
    await menu(page, 'ai', 'mcp');
    await page.getByTestId('mcp-port').fill(String(port));
    await page.getByTestId('mcp-port').blur();
    await page.getByTestId('mcp-enabled').check();
    await expect(page.getByTestId('mcp-state')).toHaveAttribute('data-state', 'on', { timeout: 10_000 });
    await expect.poll(() => client.notes.includes('notifications/tools/list_changed')).toBe(true);
    const names = ((await client.request('tools/list')).result!.tools as { name: string; inputSchema: { type: string } }[]);
    expect(names.map((t) => t.name)).toEqual(expect.arrayContaining(['organize_bins', 'add_markers', 'make_stringout', 'rough_cut', 'find_media', 'split_scenes', 'get_project', 'get_frame', 'undo']));
    expect(names.every((t) => t.inputSchema.type === 'object')).toBe(true);

    const call = async (name: string, args: Record<string, unknown> = {}) => (await client.request('tools/call', { name, arguments: args })).result as { content: { type: string; text?: string; data?: string }[]; isError: boolean };
    const r2 = await call('add_markers', { mode: 'playhead', label: '에이전트' });
    expect(r2.isError).toBe(false);
    expect(r2.content[0].text).toContain('마커 1개');
    expect((await project(page)).sequences[0].markers).toHaveLength(1);
    const summary = JSON.parse((await call('get_project')).content[0].text!);
    expect(summary.sequences[0].markers[0]).toMatchObject({ frame: 0, label: '에이전트' });
    const frame = await call('get_frame');
    expect(frame.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(Buffer.from(frame.content[0].data!, 'base64').subarray(1, 4).toString()).toBe('PNG');
    const u = await call('undo');
    expect(u.content[0].text).toContain('되돌림');
    expect((await project(page)).sequences[0].markers).toHaveLength(0);
    await expect(page.getByTestId('mcp-state')).toContainText('호출 4번');
    expect((await call('nope')).isError).toBe(true);
  } finally {
    proc.kill();
  }
});
