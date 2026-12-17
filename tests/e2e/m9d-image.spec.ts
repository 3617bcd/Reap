import { test, expect, type Page, type Route } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { openApp, menu } from './helpers';
import { FIX } from './media-helpers';

/**
 * P4 이미지 만들기: 에이전트가 MCP create_image로 그림을 만든다.
 * svg = 에이전트가 그린 SVG를 편집기가 PNG 자산으로 굳힘(키 없음) · prompt = 생성 제공자(키·상한).
 * shot·caption·prompt는 자산 정보에 남아 고른 그림으로 make_animatic 할 때 그대로 쓰인다.
 */
type A = { id: string; name: string; kind: string; info: { width: number; height: number }; meta: { shot: string; description: string; note: string }; generated?: { provider: string; prompt: string } };
const assets = (page: Page) => page.evaluate(() => (window as unknown as { __reaProject: () => { assets: A[] } }).__reaProject().assets);
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST' };
const fake = (route: Route, body: unknown) => (route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS }) : route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) }));

const board = (fill: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080"><rect width="1920" height="1080" fill="${fill}"/><circle cx="960" cy="540" r="200" fill="#ffffff"/></svg>`;

async function bridge(page: Page, port: number) {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', '..', 'scripts', 'mcp-bridge.mjs')], { env: { ...process.env, REA_MCP_PORT: String(port) } });
  let next = 1;
  const waits = new Map<number, (v: { result: { content: { type: string; text?: string }[]; isError: boolean } }) => void>();
  readline.createInterface({ input: proc.stdout }).on('line', (l) => { const m = JSON.parse(l); waits.get(m.id)?.(m); });
  const req = (method: string, params: unknown = {}) => new Promise<{ result: { content: { type: string; text?: string }[]; isError: boolean } }>((r) => {
    const id = next++;
    waits.set(id, r);
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  await new Promise((r) => proc.stderr.once('data', r));
  await req('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  await menu(page, 'ai', 'mcp');
  await page.getByTestId('mcp-port').fill(String(port));
  await page.getByTestId('mcp-port').blur();
  await page.getByTestId('mcp-enabled').check();
  await expect(page.getByTestId('mcp-state')).toHaveAttribute('data-state', 'on', { timeout: 10_000 });
  await page.getByTestId('dialog-close').click();
  const call = async (name: string, args: Record<string, unknown> = {}) => (await req('tools/call', { name, arguments: args })).result;
  return { proc, call, req };
}

test('P4 이미지: 에이전트가 SVG로 그림을 만들고, 그 그림으로 애니메틱을 만든다', async ({ page }) => {
  await openApp(page);
  const { proc, call, req } = await bridge(page, 3297);
  try {
    const list = await req('tools/list');
    expect(JSON.stringify(list)).toContain('create_image');

    const a = await call('create_image', { name: '바다', svg: board('#0000ff'), width: 1280, shot: '바다', caption: '파도가 친다', prompt: 'calm blue sea' });
    expect(a.isError).toBe(false);
    expect(JSON.parse(a.content[0].text!)).toMatchObject({ name: '바다.png', kind: 'image', width: 1280, height: 720, made: 'svg' });
    expect((await call('create_image', { name: '숲', svg: board('#00ff00'), shot: '숲' })).isError).toBe(false);
    const all = await assets(page);
    const sea = all.find((x) => x.name === '바다.png')!;
    expect(sea.meta).toMatchObject({ shot: '바다', description: '파도가 친다', note: 'calm blue sea' });
    expect(sea.generated).toBeUndefined();
    expect(all.find((x) => x.name === '숲.png')!.info).toMatchObject({ width: 1920, height: 1080 });
    // 그림 화소: 귀퉁이 = 바탕색, 가운데 = 흰 원
    const corner = await page.evaluate(() => (window as any).__reaAssetPixel('바다.png', 0.05, 0.05));
    expect(corner[2]).toBeGreaterThan(240);
    expect(corner[0]).toBeLessThan(15);
    const mid = await page.evaluate(() => (window as any).__reaAssetPixel('바다.png', 0.5, 0.5));
    expect(mid.slice(0, 3)).toEqual([255, 255, 255]);

    // 잘못된 입력은 알림
    expect((await call('create_image', { name: 'x' })).isError).toBe(true);
    const bad = await call('create_image', { name: 'x', svg: '<div>아님</div>' });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('SVG');
    const nokey = await call('create_image', { name: 'x', prompt: '붉은 사막' });
    expect(nokey.isError).toBe(true);
    expect(nokey.content[0].text).toContain('API 키');
    expect((await assets(page)).length).toBe(2);

    // 고른 그림으로 애니메틱 = 자산 정보(샷·설명·메모)가 샷 이름·화면 글·생성용 글로
    expect((await call('select_assets', { names: ['바다.png', '숲.png'] })).isError).toBe(false);
    expect((await call('make_animatic', { source: 'selected', seconds: 2, name: '그린 애니메틱' })).content[0].text).toContain('샷 2개');
    const shots = JSON.parse((await call('list_shots')).content[0].text!).shots;
    expect(shots.map((x: { name: string; start: number; prompt?: string }) => [x.name, x.start, x.prompt ?? ''])).toEqual([['바다', 0, 'calm blue sea'], ['숲', 60, '']]);
    expect((await call('get_frame', { frame: 10 })).content[0].type).toBe('image');
  } finally {
    proc.kill();
  }
});

test('P4 이미지: Gemini 이미지 모델로 그리고, 참고 그림으로 인물을 맞추고, 그림을 고친다', async ({ page }) => {
  await openApp(page);
  await menu(page, 'edit', 'openPrefs');
  await page.getByTestId('prefs-tab-ai').click();
  await page.getByTestId('prefs-gen-google').fill('g-key');
  await page.getByTestId('dialog-close').click();
  const sent: any[] = [];
  const out = [FIX('blue.png'), FIX('red.png'), FIX('greenscreen.png')].map((f) => fs.readFileSync(f).toString('base64'));
  await page.route('https://generativelanguage.googleapis.com/v1beta/interactions', async (route) => {
    if (route.request().method() !== 'OPTIONS') sent.push({ key: route.request().headers()['x-goog-api-key'], body: route.request().postDataJSON() });
    await fake(route, { id: `i-${sent.length}`, output_image: { data: out[(sent.length - 1) % 3], mime_type: 'image/png' } });
  });
  const { proc, call } = await bridge(page, 3296);
  try {
    // (1) 글로 그림
    const r = await call('create_image', { name: '양치기', prompt: 'a lone shepherd on a desert hill at dusk, painterly', shot: '언덕', caption: '광야의 양치기', size: '2K' });
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.content[0].text!)).toMatchObject({ name: '양치기.png', made: 'generated' });
    expect(sent[0].key).toBe('g-key');
    expect(sent[0].body).toMatchObject({ model: 'gemini-3.1-flash-image', response_format: { aspect_ratio: '16:9', image_size: '2K' } });
    expect(sent[0].body.input).toEqual([{ type: 'text', text: 'a lone shepherd on a desert hill at dusk, painterly' }]);
    let all = await assets(page);
    const first = all.find((x) => x.name === '양치기.png')!;
    expect(first.generated).toMatchObject({ provider: 'google', prompt: 'a lone shepherd on a desert hill at dusk, painterly' });
    expect(first.meta).toMatchObject({ shot: '언덕', description: '광야의 양치기' });

    // (2) 참고 그림 = 같은 인물로 다른 장면
    const r2 = await call('create_image', { name: '왕궁', prompt: 'the same shepherd standing before a throne', references: ['양치기'] });
    expect(JSON.parse(r2.content[0].text!)).toMatchObject({ name: '왕궁.png', made: 'generated', references: ['양치기.png'] });
    expect(sent[1].body.input.map((x: { type: string }) => x.type)).toEqual(['text', 'image']);
    expect(sent[1].body.input[1].data).toBe(out[0]); // 첫 그림(양치기.png) 바이트 그대로

    // (3) 고치기 = 고칠 그림이 맨 앞 참고 그림, 원본 정보 이어받음, 원본은 그대로
    const r3 = await call('create_image', { edit: '양치기.png', prompt: '하늘을 별이 뜬 밤으로' });
    expect(JSON.parse(r3.content[0].text!)).toMatchObject({ name: '양치기 수정.png', made: 'edited' });
    expect(sent[2].body.input[0].text).toBe('하늘을 별이 뜬 밤으로');
    expect(sent[2].body.input[1].data).toBe(out[0]);
    all = await assets(page);
    expect(all.find((x) => x.name === '양치기 수정.png')!.meta).toMatchObject({ shot: '언덕', description: '광야의 양치기', note: 'a lone shepherd on a desert hill at dusk, painterly' });
    expect(all.filter((x) => x.name === '양치기.png').length).toBe(1);

    // 찾지 못한 참고 그림·고칠 그림은 보내지 않고 알림
    expect((await call('create_image', { name: 'x', prompt: 'y', references: ['없는 그림'] })).content[0].text).toContain('찾지 못했습니다');
    expect((await call('create_image', { edit: '없는 그림', prompt: 'y' })).isError).toBe(true);
    expect(sent.length).toBe(3);
  } finally {
    proc.kill();
  }
});
