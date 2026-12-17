import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { openApp, menu } from './helpers';

/**
 * 직접 그리기 애니메이션: 키프레임(감속)·부모 연결(컷아웃 리깅)·카메라 시차·프레임별 셀·flicker를
 * MCP로 만들고, 시각별 한 장(paint_commit t)의 화소로 확인하고, 영상(paint_render)으로 굳혀 애니메틱 샷에 넣는다.
 */
type R = { content: { type: string; text?: string; data?: string }[]; isError: boolean };
const px = (page: Page, name: string, fx: number, fy: number) => page.evaluate(([n, x, y]) => (window as any).__reaAssetPixel(n, x, y), [name, fx, fy] as const) as Promise<number[]>;
const near = (a: number[], b: number[], tol = 14) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= tol);
const json = (r: R) => JSON.parse(r.content.find((c) => c.type === 'text')!.text!);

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

test('직접 그리기 애니메이션: 키프레임·부모 연결·카메라 시차·셀·flicker를 만들고 영상으로 굳힌다', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page);
  const { proc, call, req } = await bridge(page, 3294);
  // 시각 t의 한 장을 굳혀 화소를 본다
  let shot = 0;
  const at = async (t: number, doc = '공') => { const n = `${doc}-${++shot}`; expect((await call('paint_commit', { doc, name: n, t })).isError).toBe(false); return `${n}.png`; };
  try {
    const names = JSON.stringify(await req('tools/list'));
    expect(names).toContain('paint_animate');
    expect(names).toContain('paint_render');

    // 2초·10fps·여백 100, 바탕 검정
    expect(json(await call('paint_new', { name: '공', width: 320, height: 180, seconds: 2, fps: 10, margin: 100, background: '#000000' }))).toMatchObject({ fps: 10, frames: 20, seconds: 2, margin: 100 });

    // 1) 키프레임: 빨간 공(중심 40,90) → 1초에 x 280, 선형
    await call('paint_draw', { layer: '공', preview: false, ops: [{ type: 'ellipse', cx: 40, cy: 90, rx: 20, ry: 20, fill: '#ff0000' }] });
    const an = await call('paint_animate', { layers: [{ layer: '공', anchor: [40, 90], keys: [{ t: 0, x: 40, ease: 'linear' }, { t: 1, x: 280 }] }] });
    expect(an.content.some((c) => c.type === 'image')).toBe(true); // 움직임 한 장(strip)
    let n = await at(0);
    expect(near(await px(page, n, 40 / 320, 0.5), [255, 0, 0])).toBe(true);
    n = await at(0.5);
    expect(near(await px(page, n, 160 / 320, 0.5), [255, 0, 0])).toBe(true); // 가운데
    expect(near(await px(page, n, 40 / 320, 0.5), [0, 0, 0])).toBe(true); // 처음 자리는 비었음
    n = await at(1.5);
    expect(near(await px(page, n, 280 / 320, 0.5), [255, 0, 0])).toBe(true); // 마지막 키 뒤는 그 자리

    // 2) 부모 연결: 초록 막대(공 위)를 공에 잇고 막대만 90도 돌림(관절 = 공 중심)
    await call('paint_draw', { layer: '막대', preview: false, ops: [{ type: 'rect', x: 36, y: 30, w: 8, h: 40, fill: '#00ff00' }] });
    await call('paint_animate', { preview: false, layers: [{ layer: '막대', parent: '공', anchor: [40, 90], keys: [{ t: 0, rotation: 0 }, { t: 0.5, rotation: 90, ease: 'linear' }] }] });
    n = await at(0);
    expect(near(await px(page, n, 40 / 320, 50 / 180), [0, 255, 0])).toBe(true); // 공 위
    n = await at(0.5); // 공은 160, 막대는 90도 = 공 왼쪽(중심 기준 위 → 왼쪽... 시계 방향 90도면 오른쪽)
    expect(near(await px(page, n, (160 + 40) / 320, 90 / 180), [0, 255, 0])).toBe(true);
    // 고리·잘못된 값은 바꾸지 않음
    const loop = await call('paint_animate', { layers: [{ layer: '공', parent: '막대' }] });
    expect(loop.isError).toBe(true);
    expect(loop.content[0].text).toContain('고리');
    expect((await call('paint_animate', { layers: [{ layer: '공', keys: [{ t: 1, x: 5, ease: 'wobble' }] }] })).content[0].text).toContain('ease');

    // 3) 카메라 시차: 파란 점(화면 고정 depth 0)과 노란 점(depth 1). 카메라가 오른쪽으로 100 → 노란 점만 왼쪽으로 100
    await call('paint_draw', { layer: '고정', preview: false, ops: [{ type: 'rect', x: 150, y: 150, w: 20, h: 20, fill: '#0000ff' }] });
    await call('paint_draw', { layer: '배경 점', preview: false, ops: [{ type: 'rect', x: 250, y: 150, w: 20, h: 20, fill: '#ffff00' }] });
    await call('paint_animate', { preview: false, camera: [{ t: 0, x: 160 }, { t: 1, x: 260, ease: 'linear' }], layers: [{ layer: '고정', depth: 0 }] });
    // t 1.5: 노란 점(250~270)은 왼쪽으로 100 → 150~170 = 파란 점 자리. 노랑이 위 레이어라 노랑, 원래 자리는 빔
    n = await at(1.5);
    expect(near(await px(page, n, 160 / 320, 160 / 180), [255, 255, 0])).toBe(true);
    expect(near(await px(page, n, 260 / 320, 160 / 180), [0, 0, 0])).toBe(true);
    // 노란 점 레이어를 바탕 바로 위(파랑 아래)로 → 같은 자리에 파랑 = 파란 점은 화면 고정
    await call('paint_layers', { set: [{ layer: '배경 점', index: 1 }] });
    n = await at(1.5);
    expect(near(await px(page, n, 160 / 320, 160 / 180), [0, 0, 255])).toBe(true);
    n = await at(0);
    expect(near(await px(page, n, 260 / 320, 160 / 180), [255, 255, 0])).toBe(true); // 카메라 전 = 제자리

    // 4) 셀(프레임별 그림): 프레임 0 = 흰, 프레임 10 = 자홍 (같은 자리)
    await call('paint_draw', { layer: '셀', cel: 0, preview: false, ops: [{ type: 'rect', x: 0, y: 0, w: 30, h: 30, fill: '#ffffff' }] });
    const cel = await call('paint_draw', { layer: '셀', cel_t: 1, ops: [{ type: 'rect', x: 0, y: 0, w: 30, h: 30, fill: '#ff00ff' }] });
    expect(json(cel).layers.find((l: { name: string }) => l.name === '셀').cels).toEqual([0, 10]);
    expect(json(cel).drew.cel).toBe(10);
    await call('paint_animate', { preview: false, layers: [{ layer: '셀', depth: 0 }] }); // 카메라와 상관없이 화면 왼쪽 위
    n = await at(0.9);
    expect(near(await px(page, n, 10 / 320, 10 / 180), [255, 255, 255])).toBe(true);
    n = await at(1.0);
    expect(near(await px(page, n, 10 / 320, 10 / 180), [255, 0, 255])).toBe(true);
    expect((await call('paint_draw', { layer: '셀', cel: 99, ops: [{ type: 'fill', paint: '#fff' }] })).isError).toBe(true);

    // 5) flicker: 프레임마다 다른 흩뿌리기, 아니면 같은 그림
    await call('paint_new', { name: '불', width: 160, height: 90, seconds: 1, fps: 10 });
    await call('paint_draw', { doc: '불', layer: 'f', preview: false, ops: [{ type: 'scatter', area: { rect: [0, 0, 160, 90] }, count: 40, shape: 'dot', size: [6, 10], colors: ['#ffffff'], flicker: true }] });
    await call('paint_draw', { doc: '불', layer: 's', preview: false, ops: [{ type: 'scatter', area: { rect: [0, 0, 160, 90] }, count: 40, shape: 'dot', size: [6, 10], colors: ['#ff0000'] }] });
    const v = async (layer: string, t: number) => (await call('paint_view', { doc: '불', layer, t })).content[0].data;
    expect(await v('f', 0)).not.toBe(await v('f', 0.5));
    expect(await v('s', 0)).toBe(await v('s', 0.5));
    expect(await v('f', 0.3)).toBe(await v('f', 0.3)); // 같은 프레임은 같은 그림

    // 보기: strip·onion
    const strip = await call('paint_view', { doc: '공', strip: { from: 0, to: 2, count: 6 } });
    expect(json(strip).strip).toEqual([0, 4, 8, 11, 15, 19]);
    expect((await call('paint_view', { doc: '공', t: 0.5, onion: { before: 2, after: 2 } })).content[0].type).toBe('image');

    // 되돌리기 = 카메라 전으로
    await call('paint_animate', { doc: '공', preview: false, camera: [{ t: 0, zoom: 3 }] });
    expect(json(await call('paint_undo', { doc: '공' }))).toMatchObject({ undone: 1, camera_keys: 2 });

    // 6) 영상으로: 2초 = 20프레임 → 영상 자산, 애니메틱 샷 바꾸기
    const rendered = await call('paint_render', { doc: '공', name: '공 굴리기', shot: '공', caption: '공이 굴러간다' });
    const info = json(rendered);
    expect(rendered.content.some((c) => c.type === 'image')).toBe(true);
    expect(info).toMatchObject({ name: expect.stringMatching(/^공 굴리기\.(mp4|webm)$/), kind: 'video', frames: 20, fps: 10 });
    expect(info.seconds).toBeGreaterThan(1.8);
    expect(info.seconds).toBeLessThan(2.2);
    const a = (await page.evaluate(() => (window as any).__reaProject().assets)).find((x: { name: string }) => x.name === info.name);
    expect(a.meta).toMatchObject({ shot: '공', description: '공이 굴러간다' });
    expect((await call('make_animatic', { shots: [{ asset: n, seconds: 2, name: '공' }] })).content[0].text).toContain('샷 1개');
    expect((await call('replace_shot', { shot: '공', asset: info.name })).content[0].text).toContain('바꿨습니다');
    expect((await call('paint_render', { doc: '불', from: 0.5 })).isError).toBe(false);
    expect((await call('paint_new', { name: '정지', width: 64, height: 64 })).isError).toBe(false);
    expect((await call('paint_render', { doc: '정지' })).content[0].text).toContain('애니메이션 문서가 아닙니다');
  } finally {
    proc.kill();
  }
});
