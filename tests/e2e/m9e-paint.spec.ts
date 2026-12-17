import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { openApp, menu, reloadApp } from './helpers';

/**
 * 직접 그리기(paint_*): 에이전트가 MCP로 그림 문서에 레이어·붓·빛 명령을 쌓아 그리고,
 * 그릴 때마다 화면을 받아 보고, 되돌리고, 그림 자산으로 굳힌다. 문서는 새로고침 뒤에도 남는다.
 */
type R = { content: { type: string; text?: string; data?: string }[]; isError: boolean };
const px = (page: Page, name: string, fx: number, fy: number) => page.evaluate(([n, x, y]) => (window as any).__reaAssetPixel(n, x, y), [name, fx, fy] as const) as Promise<number[]>;
const near = (a: number[], b: number[], tol = 12) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= tol);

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
const json = (r: R) => JSON.parse(r.content.find((c) => c.type === 'text')!.text!);

test('직접 그리기: 레이어·붓·빛으로 그리고 화면을 받아 보고, 되돌리고, 그림 자산으로 굳힌다', async ({ page }) => {
  await openApp(page);
  const { proc, call, req } = await bridge(page, 3295);
  try {
    const names = JSON.stringify(await req('tools/list'));
    for (const t of ['paint_new', 'paint_draw', 'paint_view', 'paint_layers', 'paint_undo', 'paint_commit', 'paint_list']) expect(names).toContain(t);

    // 새 문서: 400x200, 바탕 = 위 파랑 → 아래 빨강
    const made = await call('paint_new', { name: '장면', width: 400, height: 200, background: { linear: { x0: 0, y0: 0, x1: 0, y1: 200, stops: [[0, '#0000ff'], [1, '#ff0000']] } } });
    expect(json(made)).toMatchObject({ doc: '장면', size: '400x200', layers: [{ name: '바탕', ops: 1 }] });
    expect((await call('paint_new', { name: '장면' })).isError).toBe(true);

    // 그리기: 앞 레이어에 초록 사각 + 흰 붓질 + 흩뿌리기, 화면(PNG)이 돌아온다
    const drew = await call('paint_draw', { layer: '앞', ops: [
      { type: 'rect', x: 300, y: 0, w: 100, h: 100, fill: '#00ff00' },
      { type: 'stroke', brush: 'round', size: 20, color: '#ffffff', points: [[20, 150], [180, 150]] },
      { type: 'scatter', area: { rect: [200, 120, 80, 60] }, count: 30, shape: 'blade', size: [10, 20], colors: ['#226622'] },
      { type: 'glow', cx: 50, cy: 40, r: 40, color: '#ffff00' },
    ] });
    expect(drew.isError).toBe(false);
    expect(drew.content.some((c) => c.type === 'image')).toBe(true);
    expect(json(drew)).toMatchObject({ layers: [{ name: '바탕' }, { name: '앞', ops: 4 }], drew: { layer: '앞', ops: 4 } });

    // 잘못된 명령은 그리지 않고 이유를 알린다
    const bad = await call('paint_draw', { ops: [{ type: 'stroke', brush: 'magic', size: 3, color: '#000', points: [[0, 0]] }] });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('brush');
    expect((await call('paint_draw', { ops: [{ type: 'rect', x: 1 }] })).content[0].text).toContain('숫자');

    // 잘라 그리기(group clip): 원 안에만 검정 → 원 밖 사각은 초록 그대로
    await call('paint_draw', { layer: '앞', preview: false, ops: [{ type: 'group', clip: { ellipse: [350, 50, 20, 20] }, ops: [{ type: 'fill', paint: '#000000' }] }] });
    // 붓질 하나 더 그리고 되돌리기 = 그 붓질만 사라짐
    await call('paint_draw', { layer: '앞', preview: false, ops: [{ type: 'rect', x: 0, y: 0, w: 400, h: 200, fill: '#ff00ff' }] });
    const und = await call('paint_undo', {});
    expect(json(und)).toMatchObject({ undone: 1, layers: [{ name: '바탕' }, { name: '앞', ops: 5 }] });

    // 부분 확대 보기 · 레이어만 보기
    expect((await call('paint_view', { region: [300, 0, 100, 100], max_width: 200 })).content[0].type).toBe('image');
    expect((await call('paint_view', { layer: '없는 레이어' })).isError).toBe(true);

    // 굳히기 → 그림 자산 + 자산 정보
    const c1 = await call('paint_commit', { name: '장면 1', shot: '첫 장면', caption: '파란 하늘', prompt: 'blue sky' });
    expect(json(c1)).toMatchObject({ name: '장면 1.png', kind: 'image', width: 400, height: 200 });
    expect(near(await px(page, '장면 1.png', 0.5, 0.02), [0, 0, 255], 20)).toBe(true); // 위 = 파랑
    expect(near(await px(page, '장면 1.png', 0.5, 0.98), [255, 0, 0], 20)).toBe(true); // 아래 = 빨강
    expect(near(await px(page, '장면 1.png', 0.76, 0.05), [0, 255, 0])).toBe(true); // 사각(원 밖) = 초록
    expect(near(await px(page, '장면 1.png', 0.875, 0.25), [0, 0, 0])).toBe(true); // 원 안 = 검정
    expect(near(await px(page, '장면 1.png', 0.25, 0.75), [255, 255, 255])).toBe(true); // 붓질 = 흰색
    const a = (await page.evaluate(() => (window as any).__reaProject().assets)).find((x: { name: string }) => x.name === '장면 1.png');
    expect(a.meta).toMatchObject({ shot: '첫 장면', description: '파란 하늘', note: 'blue sky' });

    // 레이어 숨기기 → 다시 굳히면 앞 레이어 없이(새 자산, 이름 번호)
    expect(json(await call('paint_layers', { set: [{ layer: '앞', visible: false }] })).layers[1]).toMatchObject({ name: '앞', visible: false });
    expect(json(await call('paint_commit', { name: '장면 1' })).name).toBe('장면 1 2.png');
    expect(near(await px(page, '장면 1 2.png', 0.76, 0.05), [0, 0, 255], 40)).toBe(true); // 앞 레이어 없음 = 하늘
    expect(near(await px(page, '장면 1 2.png', 0.25, 0.75), [255, 255, 255])).toBe(false);
    await call('paint_undo', {}); // 다시 보이게

    // 다른 문서를 그림처럼 놓기(paint:문서) : 따로 그린 인물을 장면에
    await call('paint_new', { name: '인물', width: 100, height: 100 });
    await call('paint_draw', { doc: '인물', preview: false, ops: [{ type: 'ellipse', cx: 50, cy: 50, rx: 50, ry: 50, fill: '#ffff00' }] });
    const placed = await call('paint_draw', { doc: '장면', layer: '인물 놓기', preview: false, ops: [{ type: 'image', asset: 'paint:인물', x: 0, y: 0, w: 100, h: 100 }, { type: 'image', asset: '없는 그림', x: 0, y: 0 }] });
    expect(json(placed).warnings).toEqual(['그림을 찾지 못함: 없는 그림']);
    await call('paint_commit', { doc: '장면', name: '장면 2' });
    expect(near(await px(page, '장면 2.png', 0.125, 0.25), [255, 255, 0])).toBe(true);

    // 굳힌 그림으로 애니메틱
    expect((await call('make_animatic', { shots: [{ asset: '장면 1.png', seconds: 1 }, { asset: '장면 2.png', seconds: 1 }] })).content[0].text).toContain('샷 2개');
    const shots = json(await call('list_shots'));
    expect(shots.shots.map((s: { name: string }) => s.name)).toEqual(['첫 장면', '샷 2']);

    // 문서 목록 · 새로고침 뒤에도 남음
    const list = json(await call('paint_list'));
    expect(list.map((d: { doc: string }) => d.doc).sort()).toEqual(['인물', '장면']);
    expect(list.find((d: { doc: string }) => d.doc === '장면').committed).toEqual(['장면 1.png', '장면 1 2.png', '장면 2.png']);
    await reloadApp(page);
    await expect.poll(async () => (await call('paint_list')).isError === false && json(await call('paint_list')).length, { timeout: 15_000 }).toBe(2);
    // 다시 연 뒤에도 같은 그림(명령으로 다시 그림)
    await call('paint_commit', { doc: '장면', name: '다시 연 장면' });
    expect(near(await px(page, '다시 연 장면.png', 0.76, 0.05), [0, 255, 0])).toBe(true);
    expect(near(await px(page, '다시 연 장면.png', 0.125, 0.25), [255, 255, 0])).toBe(true);
  } finally {
    proc.kill();
  }
});
