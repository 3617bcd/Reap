import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { openApp, menu } from './helpers';

/**
 * 배우(메시 변형 리그): paint_actor 로 극장판 셀 풍 인물을 레이어 하나로 넣고, 동작 타임라인(걷기·멈춤·지팡이 들기)이
 * 프레임마다 다른 그림을 내고, 걷는 만큼 앞으로 나아가고, 잘못된 입력은 거절하고, 영상으로 굳는다.
 */
type R = { content: { type: string; text?: string; data?: string }[]; isError: boolean };
const px = (page: Page, name: string, fx: number, fy: number) => page.evaluate(([n, x, y]) => (window as any).__reaAssetPixel(n, x, y), [name, fx, fy] as const) as Promise<number[]>;
const json = (r: R) => JSON.parse(r.content.find((c) => c.type === 'text')!.text!);
const lum = (p: number[]) => p[0] * 0.3 + p[1] * 0.59 + p[2] * 0.11;

async function bridge(page: Page, port: number) {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', '..', 'scripts', 'mcp-bridge.mjs')], { env: { ...process.env, REA_MCP_PORT: String(port) } });
  let next = 1;
  const waits = new Map<number, (v: { result: R }) => void>();
  readline.createInterface({ input: proc.stdout }).on('line', (l) => { const m = JSON.parse(l); waits.get(m.id)?.(m); });
  const req = (method: string, params: unknown = {}) => new Promise<{ result: R }>((r) => { const id = next++; waits.set(id, r); proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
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

test('배우: 메시 리그 인물이 동작 타임라인대로 움직이고 영상이 된다', async ({ page }) => {
  test.setTimeout(150_000);
  await openApp(page);
  const { proc, call, req } = await bridge(page, 3297);
  try {
    expect(JSON.stringify(await req('tools/list'))).toContain('paint_actor');
    expect((await call('paint_new', { name: '배우 장면', width: 800, height: 450, background: '#e8dcc4', seconds: 3, fps: 24 })).isError).toBe(false);
    const made = await call('paint_actor', { doc: '배우 장면', name: '모세', x: 160, y: 430, height: 380, expression: 'calm', actions: [{ type: 'walk', t: 0 }, { type: 'stand', t: 1.6 }, { type: 'raise_staff', t: 2, expr: 'determined' }] });
    expect(made.isError).toBe(false);
    const info = json(made);
    expect(info.layer).toBe('모세');
    expect(info.travel).toBeGreaterThan(150);
    expect(info.order.indexOf('foot_f')).toBeLessThan(info.order.indexOf('robe'));
    expect(made.content.some((c) => c.type === 'image')).toBe(true);

    // 프레임마다 다른 그림, 걷는 동안 오른쪽으로 나아감
    const v = async (t: number) => (await call('paint_view', { doc: '배우 장면', t, layer: '모세' })).content[0].data;
    const a0 = await v(0), a1 = await v(0.5), a2 = await v(2.8);
    expect(a1).not.toBe(a0);
    expect(a2).not.toBe(a1);
    // 같은 프레임은 늘 같은 그림(결정적)
    expect(await v(0.5)).toBe(a1);

    // 잘못된 입력은 거절
    expect((await call('paint_actor', { doc: '배우 장면', name: '모세', x: 1, y: 1, height: 300 })).content[0].text).toContain('replace');
    expect((await call('paint_actor', { doc: '배우 장면', name: 'x', x: 1, y: 1, height: 300, actions: [{ type: 'dance' }] })).content[0].text).toContain('dance');
    expect((await call('paint_actor', { doc: '배우 장면', name: 'x', x: 1, y: 1, height: 300, expression: 'bored' })).isError).toBe(true);
    expect((await call('paint_actor', { doc: '배우 장면', name: 'x', x: 1, y: 1, height: 20 })).isError).toBe(true);
    expect((await call('paint_actor', { doc: '배우 장면', name: 'x', x: 1, y: 1, height: 300, stack: [{ part: 'tail', over: 'robe' }] })).content[0].text).toContain('tail');
    // 겹침 고치기: 먼 손을 옷 앞으로
    const st = json(await call('paint_actor', { doc: '배우 장면', name: '모세 2', x: 400, y: 430, height: 300, stack: [{ part: 'hand_b', over: 'robe' }] }));
    expect(st.order.indexOf('hand_b')).toBe(st.order.indexOf('robe') + 1);
    await call('paint_layers', { doc: '배우 장면', remove: ['모세 2'] });

    // 왼쪽을 보고 걸으면 왼쪽으로
    const left = json(await call('paint_actor', { doc: '배우 장면', name: '모세', x: 700, y: 430, height: 380, facing: 'left', actions: [{ type: 'walk', t: 0 }], replace: true }));
    expect(left.travel).toBeLessThan(-150);

    // 영상으로 굳힘
    const r = await call('paint_render', { doc: '배우 장면', name: '배우 걷기' });
    expect(r.isError).toBe(false);
    expect(json(r).frames).toBe(72);
  } finally {
    proc.kill();
  }
});
