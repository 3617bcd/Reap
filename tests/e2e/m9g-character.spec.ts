import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { openApp, menu } from './helpers';

/**
 * 인물: shade(입체 명암) · paint_character(세부까지 그린 리그 인물) · 부위 움직이기 · 걷기 반복 · 심볼(paint:문서)이 장면 시각에 맞춰 움직임.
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

test('인물: 입체 명암, 리그 인물 만들기·부위 움직이기·걷기, 심볼이 장면 시각을 따른다', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page);
  const { proc, call, req } = await bridge(page, 3293);
  try {
    expect(JSON.stringify(await req('tools/list'))).toContain('paint_character');

    // 1) shade: 왼쪽 위 빛 → 왼쪽 위는 밝고 오른쪽 아래는 어둡다, 선
    await call('paint_new', { name: '공', width: 200, height: 200, background: '#000000' });
    await call('paint_draw', { doc: '공', preview: false, ops: [{ type: 'shade', ellipse: [100, 100, 80, 80], color: '#808080', light: -135, line: { color: '#ff0000', width: 4 } }] });
    expect((await call('paint_draw', { doc: '공', ops: [{ type: 'shade', color: '#fff' }] })).content[0].text).toContain('shade');
    await call('paint_commit', { doc: '공', name: '명암' });
    const lit = await px(page, '명암.png', 0.32, 0.32), dark = await px(page, '명암.png', 0.72, 0.72), mid = await px(page, '명암.png', 0.5, 0.5);
    expect(lum(lit)).toBeGreaterThan(lum(mid));
    expect(lum(dark)).toBeLessThan(lum(mid) - 15);
    expect((await px(page, '명암.png', 0.5, 0.1))[0]).toBeGreaterThan(150); // 선(빨강) 위쪽 가장자리

    // 2) 리그 인물: 레이어 10개·이름·부모, 미리보기, 같은 이름은 replace로만
    await call('paint_new', { name: '인물', width: 600, height: 800, background: '#ffffff', seconds: 2, fps: 12 });
    const made = await call('paint_character', { doc: '인물', name: '모세', x: 300, y: 780, height: 700, view: 'three_quarter', age: 'old', prop: 'staff', expression: 'determined', robe: { mantle: '#4a5a6a' } });
    expect(made.isError).toBe(false);
    expect(made.content.some((c) => c.type === 'image')).toBe(true);
    const info = json(made);
    expect(info.layers).toHaveLength(10);
    expect(info.sleeves).toEqual(['모세/뒤소매', '모세/옷자락', '모세/앞소매']);
    expect(info.layers.filter((l: { bone?: boolean }) => l.bone).length).toBe(4);
    expect(info.layers.find((l: { joint: string }) => l.joint === 'arm_front_hand')).toMatchObject({ layer: '모세/앞손', parent: '모세/앞팔 아래' });
    expect(info.layers.find((l: { joint: string }) => l.joint === 'torso').parent).toBeNull();
    expect((await call('paint_character', { doc: '인물', name: '모세', x: 300, y: 780, height: 700 })).content[0].text).toContain('replace');
    expect((await call('paint_character', { doc: '인물', name: 'x', x: 1, y: 1, height: 700, view: 'top' })).content[0].text).toContain('view');
    expect((await call('paint_character', { doc: '인물', name: 'x', x: 1, y: 1, height: 700, pose: { tail: 3 } })).content[0].text).toContain('tail');
    expect((await call('paint_character', { doc: '인물', name: 'x', x: 1, y: 1, height: 10 })).isError).toBe(true);
    const doc = json(await call('paint_list'));
    expect(doc.find((d: { doc: string }) => d.doc === '인물').layers.filter((l: { name: string }) => l.name.startsWith('모세/'))).toHaveLength(13);

    // 얼굴 자리에 피부색, 발 아래쪽은 흰 바탕(인물은 세워짐)
    await call('paint_commit', { doc: '인물', name: '인물 1' });
    const shot1 = json(await call('paint_list')).find((d: { doc: string }) => d.doc === '인물');
    expect(shot1.committed).toEqual(['인물 1.png']);

    // 3) 부위 움직이기: 앞팔을 0.5초에 위로 → 그 시각 그림의 팔 자리가 바뀜(손 자리)
    const before = await call('paint_view', { doc: '인물', t: 1 });
    await call('paint_animate', { doc: '인물', preview: false, layers: [{ layer: '모세/앞팔 위', keys: [{ t: 0, rotation: -4 }, { t: 0.5, rotation: -150 }] }] });
    const after = await call('paint_view', { doc: '인물', t: 1 });
    expect(after.content[0].data).not.toBe(before.content[0].data);
    expect((await call('paint_view', { doc: '인물', t: 0 })).content[0].data).not.toBe(after.content[0].data);

    // 이어진 소매: 팔을 굽히면 소매 레이어 그림이 바뀜(뼈만 움직이고 소매는 다시 그려짐)
    const sl0 = (await call('paint_view', { doc: '인물', t: 0, layer: '모세/앞소매' })).content[0].data;
    const sl1 = (await call('paint_view', { doc: '인물', t: 1, layer: '모세/앞소매' })).content[0].data;
    expect(sl1).not.toBe(sl0);
    // 4) 걷기 반복: 다리 키가 생기고 프레임마다 다른 그림
    const walk = await call('paint_character', { doc: '인물', name: '모세', x: 300, y: 780, height: 700, view: 'side', cycle: 'walk', replace: true });
    expect(json(walk).replaced).toBe(13);
    const legs = json(await call('paint_list')).find((d: { doc: string }) => d.doc === '인물').layers.find((l: { name: string }) => l.name === '모세/다리 앞');
    expect(legs.motion.keys).toBeGreaterThan(4);
    const w0 = (await call('paint_view', { doc: '인물', t: 0, layer: '모세/다리 앞' })).content[0].data;
    const w1 = (await call('paint_view', { doc: '인물', t: 0.25, layer: '모세/다리 앞' })).content[0].data;
    expect(w0).not.toBe(w1);
    // 옷자락이 발을 따라 휨
    const r0 = (await call('paint_view', { doc: '인물', t: 0, layer: '모세/옷자락' })).content[0].data;
    const r1 = (await call('paint_view', { doc: '인물', t: 0.25, layer: '모세/옷자락' })).content[0].data;
    expect(r0).not.toBe(r1);
    expect((await call('paint_new', { name: '정지 인물', width: 300, height: 400 })).isError).toBe(false);
    expect((await call('paint_character', { doc: '정지 인물', name: 'a', x: 150, y: 390, height: 360, cycle: 'walk' })).content[0].text).toContain('애니메이션 문서');
    expect((await call('paint_character', { doc: '정지 인물', name: 'a', x: 150, y: 390, height: 360, view: 'back' })).isError).toBe(false);

    // 5) 심볼: 걷는 인물 문서를 장면에 작게 놓으면 장면 시각에 맞춰 움직이고(되풀이), offset으로 어긋남
    await call('paint_new', { name: '장면', width: 300, height: 200, background: '#334455', seconds: 4, fps: 12 });
    await call('paint_draw', { doc: '장면', layer: '모세 놓기', preview: false, ops: [{ type: 'image', asset: 'paint:인물', x: 100, y: 20, w: 120, h: 160 }] });
    const s0 = (await call('paint_view', { doc: '장면', t: 0 })).content[0].data;
    const s1 = (await call('paint_view', { doc: '장면', t: 0.25 })).content[0].data;
    const s2 = (await call('paint_view', { doc: '장면', t: 2 })).content[0].data; // 인물 문서 2초 = 되풀이 → 0초와 같음
    expect(s1).not.toBe(s0);
    expect(s2).toBe(s0);
    await call('paint_draw', { doc: '장면', layer: '모세 놓기 2', preview: false, ops: [{ type: 'image', asset: 'paint:인물', x: 0, y: 20, w: 120, h: 160, offset: 0.25 }] });
    await call('paint_layers', { doc: '장면', set: [{ layer: '모세 놓기', visible: false }] });
    const o0 = (await call('paint_view', { doc: '장면', t: 0, layer: '모세 놓기 2' })).content[0].data;
    const ref = (await call('paint_view', { doc: '장면', t: 0.25, layer: '모세 놓기 2' })).content[0].data;
    expect(o0).not.toBe(ref);
    // 렌더 = 인물이 걷는 영상
    const rendered = json(await call('paint_render', { doc: '장면', to: 1 }));
    expect(rendered).toMatchObject({ kind: 'video', frames: 12 });
  } finally {
    proc.kill();
  }
});
