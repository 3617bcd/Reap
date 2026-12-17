/**
 * 에이전트가 직접 그리는 MCP 도구: paint_new · paint_draw · paint_view · paint_layers · paint_undo · paint_commit · paint_list
 * + 애니메이션: paint_animate(키프레임·부모 연결·흔들림·카메라·시차) · paint_render(영상 자산). paint_draw cel = 프레임별 그림.
 * + 인물: paint_character(세부까지 그린 리그 인물) · paint_actor(극장판 셀 풍 메시 변형 리그 배우 + 동작 타임라인) · shade 명령(입체 명암) · paint: 심볼(장면 시각에 맞춰 움직이는 인물 문서).
 * 그림 문서에 레이어를 쌓아 명령으로 그리고, 그릴 때마다 작은 화면을 돌려받아 보면서 고친다. 다 되면 commit = 그림 자산.
 */
import { useEditor } from '@/model/store';
import { useApp } from '@/ui/appStore';
import { importGenerated, rootId, useMedia } from '@/media/mediaStore';
import { opfsWrite } from '@/storage/opfs';
import { uid } from '@/model/uid';
import { BLENDS, BRUSHES, OP_TYPES, SCATTER, checkOp, type Blend, type Op, type RenderEnv } from './engine';
import * as D from './docs';
import { EASES, toFrame, type CamKey, type Key, type Motion } from './motion';
import { ACTIONS, type ActionSpec } from './rig/actions';
import { applyStack, artFor, viewsReady, type StackRule } from './rig/actor';
import { buildCharacter, cycleKeys, motionFor, EXPRESSIONS, JOINTS, POSES, VIEWS, type CharSpec, type Joint } from './character';

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export interface PaintTool { name: string; description: string; input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] }; run: (input: Record<string, unknown>) => Promise<{ content: Content[]; isError?: boolean }> }

const text = (t: string, isError = false) => ({ content: [{ type: 'text' as const, text: t }], isError });
const ed = () => useEditor.getState();

async function ready(): Promise<string | null> {
  const p = ed().project;
  if (!p) return '열린 프로젝트가 없습니다.';
  await D.openProject(p.id);
  return null;
}

function env(warns: string[], depth = 0): RenderEnv {
  return {
    warn: (m) => warns.push(m),
    async loadImage(key, at) {
      if (key.startsWith('paint:')) {
        // 다른 그림 문서를 그림처럼 놓기(심볼: 따로 크게 그린 인물을 장면마다). 애니메이션 문서면 장면 시각에 맞춰
        const d = D.findDoc(key.slice(6));
        if (!d || depth > 3) return null;
        let frame = 0;
        if (D.isAnimated(d) && at) {
          const n = d.frames!;
          frame = at.frame + Math.round((at.offset ?? 0) * D.fpsOf(d));
          frame = at.loop === false ? Math.max(0, Math.min(n - 1, frame)) : ((frame % n) + n) % n;
        }
        return D.render(d, env(warns, depth + 1), { frame });
      }
      const a = ed().project?.assets.find((x) => x.id === key || x.name === key || x.name.replace(/\.[^.]+$/, '') === key);
      if (!a || a.kind !== 'image') return null;
      const f = useMedia.getState().files[rootId(a)];
      return f ? createImageBitmap(f) : null;
    },
  };
}

function docInfo(d: D.PaintDoc) {
  const fps = D.fpsOf(d);
  const pname = (id?: string) => d.layers.find((x) => x.id === id)?.name;
  return {
    doc: d.name, id: d.id, size: `${d.width}x${d.height}`,
    ...(D.isAnimated(d) ? { fps, frames: d.frames, seconds: Math.round(((d.frames ?? 0) / fps) * 100) / 100, camera_keys: d.camera?.length ?? 0 } : {}),
    ...(d.margin ? { margin: d.margin } : {}),
    layers: d.layers.map((l) => ({
      name: l.name, ops: l.ops.length, opacity: l.opacity, blend: l.blend, visible: l.visible,
      ...(l.cels?.length ? { cels: l.cels.map((c) => c.at) } : {}),
      ...(l.skin ? { skin: l.skin.bones.map((b) => pname(b)) } : {}),
      ...(l.motion ? { motion: { keys: l.motion.keys?.length ?? 0, anchor: l.motion.anchor, parent: pname(l.motion.parent), depth: l.motion.depth, wiggle: l.motion.wiggle ? true : undefined, follow: l.motion.follow } } : {}),
    })),
    undo: D.canUndo(d),
  };
}

async function preview(d: D.PaintDoc, warns: string[], maxWidth = 768, region?: number[], only?: string, frame = 0): Promise<Content> {
  let c = await D.render(d, env(warns), region ? { only, frame } : { maxWidth, only, frame });
  if (region && region.length === 4) {
    const [x, y, w, h] = region.map(Number);
    const k = Math.min(1, maxWidth / Math.max(1, w));
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(w * k));
    out.height = Math.max(1, Math.round(h * k));
    out.getContext('2d')!.drawImage(c, x, y, w, h, 0, 0, out.width, out.height);
    c = out;
  }
  return { type: 'image', data: await D.b64Of(await D.pngOf(c)), mimeType: 'image/png' };
}

const DOC = { type: 'string', description: '그림 문서 이름 또는 id(생략 = 마지막으로 고친 문서)' };

const OPS_HELP = `ops = 그리기 명령 목록(차례로 그림, 좌표는 문서 화소, 왼쪽 위 0,0). 모든 명령 공통: opacity(0~1), blend(${BLENDS.join('|')}, erase = 지우개), soft(가장자리 흐림 화소), seed(난수 씨앗), flicker(true = 프레임마다 난수를 바꿔 다시 그림: 불꽃·불티·풀·빗줄기가 살아 움직임).
paint = "#rrggbb"·"rgba(..)" 또는 {"linear":{"x0","y0","x1","y1","stops":[[0,"#..."],[1,"#..."]]}} 또는 {"radial":{"cx","cy","r","stops":[...]}}.
- fill {paint}: 레이어 전체 칠(하늘 그러데이션 등)
- rect {x,y,w,h,r?,fill?,stroke?{color,width}} · ellipse {cx,cy,rx,ry,rotate?,fill?,stroke?} · polygon {points[[x,y]...],smooth?(곡선으로),closed?,fill?,stroke?} · path {d(SVG 패스, 절대 좌표 권장),fill?,stroke?}
- stroke {points[[x,y,누름0~1]...], brush(${BRUSHES.join('|')}), size, color, taper?(끝 가늘게 0~0.5), jitter?}: 붓질. soft = 번지는 붓, airbrush = 아주 옅게 쌓임, chalk = 거친 숯, oil = 여러 가닥 유화 붓질, ink = 끝이 가는 펜, pencil = 연필
- scatter {area{rect[x,y,w,h]|ellipse[cx,cy,rx,ry]|path"d"|line[[x,y]...]+width}, count, shape(${SCATTER.join('|')}), size[min,max], colors[...], angle[min,max](도), alpha[min,max], stretch?}: 풀·잎·별·비·구름·돌·물감 자국 흩뿌리기
- glow {cx,cy,r,color,intensity?}: 빛 번짐(기본 screen) · rays {cx,cy,angle(도, 0 = 오른쪽, 90 = 아래),spread?,count?,length,color,width?}: 빛줄기
- haze {y0,y1,color,from?,to?}: 위아래 안개·공기 원근(y0에서 from 투명도 → y1에서 to) · vignette {strength?,color?} · grain {amount?,size?,mono?}: 질감 · blur {radius}: 지금까지 그린 이 레이어 전체 흐림
- text {text,x,y,size,font?(Noto Sans KR·Noto Serif KR·Nanum Myeongjo·Black Han Sans·Jua 등 앱 글꼴),weight?,color?,align?,stroke?}
- image {asset(그림 자산 이름 또는 "paint:문서 이름"),x,y,w?,h?,rotate?,offset?(초),loop?}: 그림·다른 그림 문서를 놓기(심볼: 인물을 따로 크게 그려 장면마다. 애니메이션 문서면 장면 시각에 맞춰 움직이고 기본 되풀이)
- shade {d(패스) 또는 ellipse[cx,cy,rx,ry], color, light?(빛이 오는 방향 각도, 기본 -130 = 왼쪽 위), shadow?, highlight?, rim?(null = 없음), strength?, line?{color,width}}: 입체 명암 한 번에(그림자 초승달·밝은 면·테두리 빛·선). 얼굴·몸·옷·바위 같은 덩어리를 그릴 때 기본으로
- group {clip?("d" 또는 {rect}|{ellipse}), ops[...]}: 잘라 그리기(모양 안에만 명암·질감)
요령: 뒤(하늘·먼 산) → 앞 순서로 레이어를 나누고, 넓은 면을 먼저 칠한 뒤 group clip으로 명암, soft·haze로 공기, glow·rays로 빛, scatter로 풀·잎, 마지막에 grain·vignette. 그릴 때마다 돌려받는 화면을 보고 고친다.`;

export const PAINT_TOOLS: PaintTool[] = [
  {
    name: 'paint_new',
    description: '직접 그릴 그림 문서를 새로 만든다(그리기 도구의 시작). 크기(기본 1920x1080)·바탕(paint)·밑그림(base = 그림 자산). seconds를 주면 애니메이션 문서(fps 기본 24): 레이어를 paint_animate로 움직이고(키프레임·부모 연결·카메라), paint_draw cel로 프레임별 그림을 그리고, paint_render로 영상이 된다. 카메라 이동·시차가 있으면 margin(화면 밖 여백 화소, 예 400)을 주어 화면 밖까지 그린다(좌표 -margin까지).',
    input_schema: { type: 'object', properties: { name: { type: 'string' }, width: { type: 'number' }, height: { type: 'number' }, background: { description: '바탕 paint(색 글 또는 그러데이션). 생략 = 투명' }, base: { type: 'string', description: '밑그림 그림 자산 이름(문서 크기에 맞춰 깖)' }, seconds: { type: 'number', description: '애니메이션 길이(초)' }, fps: { type: 'number', description: '초당 프레임(기본 24)' }, margin: { type: 'number', description: '화면 밖 여백(화소, 0~2000)' } }, required: ['name'] },
    async run(input) {
      const why = await ready(); if (why) return text(why, true);
      const name = String(input.name).trim() || '그림';
      if (D.listDocs().some((d) => d.name === name)) return text(`같은 이름의 그림 문서가 있습니다: ${name}(다른 이름이나 그 문서를 이어서)`, true);
      const W = Math.round(Number(input.width) || 1920), H = Math.round(Number(input.height) || 1080);
      if (!(W >= 16 && H >= 16 && W <= 4096 && H <= 4096)) return text('크기는 16~4096 화소입니다.', true);
      const fps = Math.round(Number(input.fps) || 24);
      const secs = Number(input.seconds) || 0;
      const margin = Math.round(Math.min(2000, Math.max(0, Number(input.margin) || 0)));
      if (fps < 1 || fps > 60) return text('fps는 1~60입니다.', true);
      if (secs < 0 || secs > 120) return text('seconds는 0~120초입니다.', true);
      const d = D.newDoc(name, W, H, { ...(secs ? { fps, frames: Math.max(2, Math.round(secs * fps)) } : {}), ...(margin ? { margin } : {}) });
      const layers: D.PaintLayer[] = [];
      if (input.base) layers.push(D.newLayer('밑그림', { ops: [{ type: 'image', asset: String(input.base), x: 0, y: 0, w: W, h: H }] }));
      if (input.background !== undefined) layers.unshift(D.newLayer('바탕', { ops: [{ type: 'fill', paint: input.background as never }] }));
      if (layers.length) D.setLayers(d, layers);
      const warns: string[] = [];
      const img = layers.length ? [await preview(d, warns, 512)] : [];
      return { content: [{ type: 'text', text: JSON.stringify({ ...docInfo(d), warnings: warns.length ? warns : undefined }) }, ...img] };
    },
  },
  {
    name: 'paint_draw',
    description: `그림 문서의 레이어에 그리기 명령을 더한다(없는 레이어 이름이면 맨 위에 새로 만듦). 한 번 부를 때 명령 여러 개, 한 번 = 되돌리기 하나. 그린 뒤 화면(PNG, preview_width 기본 768)을 돌려준다.\n${OPS_HELP}`,
    input_schema: {
      type: 'object',
      properties: {
        doc: DOC,
        layer: { type: 'string', description: '레이어 이름(기본 "그림")' },
        cel: { type: 'number', description: '애니메이션: 이 프레임의 셀(프레임별 그림)에 그림. 다음 셀이 나올 때까지 보임. cel_t = 초' },
        cel_t: { type: 'number' },
        view_t: { type: 'number', description: '돌려받을 화면의 시각(초, 기본 = 셀 시각 또는 0)' },
        layer_opacity: { type: 'number' }, layer_blend: { type: 'string', enum: BLENDS },
        ops: { type: 'array', items: { type: 'object', properties: { type: { type: 'string', enum: OP_TYPES } }, required: ['type'] } },
        preview: { type: 'boolean', description: '그린 뒤 화면을 돌려받기(기본 true)' },
        preview_width: { type: 'number' },
      },
      required: ['ops'],
    },
    async run(input) {
      const why = await ready(); if (why) return text(why, true);
      const d = D.findDoc(input.doc);
      if (!d) return text(input.doc ? `그림 문서를 찾지 못했습니다: ${String(input.doc)}` : '그림 문서가 없습니다. paint_new로 먼저 만드세요.', true);
      const ops = Array.isArray(input.ops) ? (input.ops as unknown[]) : [];
      if (!ops.length) return text('ops가 비었습니다.', true);
      if (ops.length > 2000) return text('한 번에 명령은 2000개까지입니다.', true);
      for (let i = 0; i < ops.length; i++) { const e = checkOp(ops[i], `ops[${i}]`); if (e) return text(`그리지 않았습니다. ${e}`, true); }
      const lname = String(input.layer ?? '그림');
      const old = D.layerByName(d, lname);
      const fps = D.fpsOf(d);
      const celF = input.cel !== undefined || input.cel_t !== undefined ? toFrame({ f: input.cel, t: input.cel_t }, fps) : null;
      if (celF !== null && !D.isAnimated(d)) return text('셀은 애니메이션 문서에서만 그립니다(paint_new seconds 또는 paint_animate seconds).', true);
      if (celF !== null && (celF < 0 || celF >= (d.frames ?? 0))) return text(`셀 프레임은 0~${(d.frames ?? 1) - 1}입니다.`, true);
      const addTo = (l: D.PaintLayer): D.PaintLayer => {
        if (celF === null) return { ...l, ops: [...l.ops, ...(ops as Op[])] };
        const cels = l.cels ?? [];
        const hit = cels.find((c) => c.at === celF);
        return { ...l, cels: hit ? cels.map((c) => (c === hit ? { at: c.at, ops: [...c.ops, ...(ops as Op[])] } : c)) : [...cels, { at: celF, ops: ops as Op[] }].sort((a, b) => a.at - b.at) };
      };
      const patch: Partial<D.PaintLayer> = {};
      if (Number.isFinite(Number(input.layer_opacity))) patch.opacity = Math.min(1, Math.max(0, Number(input.layer_opacity)));
      if (BLENDS.includes(input.layer_blend as Blend)) patch.blend = input.layer_blend as Blend;
      const layers = old
        ? d.layers.map((l) => (l === old ? addTo({ ...l, ...patch }) : l))
        : [...d.layers, addTo(D.newLayer(lname, patch))];
      D.setLayers(d, layers);
      const warns: string[] = [];
      const t0 = performance.now();
      const vf = toFrame({ t: input.view_t }, fps) ?? celF ?? 0;
      const img = input.preview === false ? null : await preview(d, warns, Number(input.preview_width) || 768, undefined, undefined, vf);
      if (!img) await D.render(d, env(warns), { maxWidth: 64, frame: vf });
      const ms = Math.round(performance.now() - t0);
      const info = { ...docInfo(d), drew: { layer: lname, ops: ops.length, ...(celF !== null ? { cel: celF } : {}), ms }, warnings: warns.length ? warns : undefined };
      return { content: [{ type: 'text', text: JSON.stringify(info) }, ...(img ? [img] : [])] };
    },
  },
  {
    name: 'paint_view',
    description: '그림 문서를 PNG로 본다. region [x,y,w,h] = 그 부분 확대(세부 확인), layer = 그 레이어만. 애니메이션: t(초)·frame = 그 시각, onion {before, after} = 앞뒤 프레임을 빨강·초록으로 겹쳐(움직임 간격 확인), strip {from, to, count} = 여러 프레임을 한 장에 격자로(움직임 전체를 한눈에, 초 단위). max_width 기본 1024.',
    input_schema: { type: 'object', properties: { doc: DOC, region: { type: 'array', items: { type: 'number' } }, layer: { type: 'string' }, max_width: { type: 'number' }, t: { type: 'number' }, frame: { type: 'number' }, onion: { type: 'object', properties: { before: { type: 'number' }, after: { type: 'number' }, step: { type: 'number' } } }, strip: { type: 'object', properties: { from: { type: 'number' }, to: { type: 'number' }, count: { type: 'number' } } } } },
    async run(input) {
      const why = await ready(); if (why) return text(why, true);
      const d = D.findDoc(input.doc);
      if (!d) return text('그림 문서를 찾지 못했습니다.', true);
      const only = input.layer ? D.layerByName(d, String(input.layer)) : undefined;
      if (input.layer && !only) return text(`레이어를 찾지 못했습니다: ${String(input.layer)}`, true);
      const warns: string[] = [];
      const fps = D.fpsOf(d), last = Math.max(0, (d.frames ?? 1) - 1);
      const clampF = (x: number) => Math.max(0, Math.min(last, x));
      const f = clampF(toFrame({ t: input.t, f: input.frame }, fps) ?? 0);
      const maxW = Number(input.max_width) || 1024;
      const strip = input.strip as { from?: number; to?: number; count?: number } | undefined;
      if (strip) {
        if (!D.isAnimated(d)) return text('strip은 애니메이션 문서에서만 씁니다.', true);
        const n = Math.max(2, Math.min(24, Math.round(Number(strip.count) || 8)));
        const f0 = clampF(Math.round((Number(strip.from) || 0) * fps)), f1 = clampF(strip.to !== undefined ? Math.round(Number(strip.to) * fps) : last);
        const cols = Math.min(4, n), rows = Math.ceil(n / cols);
        const tw = Math.min(480, Math.floor(Math.max(maxW, 1280) / cols)), th = Math.round((tw * d.height) / d.width);
        const sheet = document.createElement('canvas');
        sheet.width = tw * cols; sheet.height = th * rows;
        const g = sheet.getContext('2d')!;
        g.fillStyle = '#111'; g.fillRect(0, 0, sheet.width, sheet.height);
        const frames: number[] = [];
        for (let i = 0; i < n; i++) {
          const fr = Math.round(f0 + ((f1 - f0) * i) / (n - 1));
          frames.push(fr);
          const c = await D.render(d, env(warns), { maxWidth: tw, frame: fr, only: only?.id });
          const x = (i % cols) * tw, y = Math.floor(i / cols) * th;
          g.drawImage(c, x, y, tw, th);
          g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(x, y, 112, 22);
          g.fillStyle = '#fff'; g.font = '14px sans-serif'; g.fillText(`f${fr} · ${(fr / fps).toFixed(2)}s`, x + 6, y + 16);
          g.strokeStyle = '#000'; g.strokeRect(x + 0.5, y + 0.5, tw - 1, th - 1);
        }
        return { content: [{ type: 'image', data: await D.b64Of(await D.pngOf(sheet)), mimeType: 'image/png' }, { type: 'text', text: JSON.stringify({ strip: frames, ...docInfo(d), warnings: warns.length ? warns : undefined }) }] };
      }
      const onion = input.onion as { before?: number; after?: number; step?: number } | undefined;
      if (onion) {
        if (!D.isAnimated(d)) return text('onion은 애니메이션 문서에서만 씁니다.', true);
        const k = Math.min(1, maxW / d.width);
        const out = document.createElement('canvas');
        out.width = Math.round(d.width * k); out.height = Math.round(d.height * k);
        const g = out.getContext('2d')!;
        const step = Math.max(1, Math.round(Number(onion.step) || 2));
        const ghost = async (fr: number, color: string, a: number) => {
          const c = await D.render(d, env(warns), { maxWidth: maxW, frame: fr, only: only?.id });
          const cg = c.getContext('2d')!;
          cg.globalCompositeOperation = 'source-atop'; cg.fillStyle = color; cg.globalAlpha = 0.55; cg.fillRect(0, 0, c.width, c.height);
          g.globalAlpha = a; g.drawImage(c, 0, 0); g.globalAlpha = 1;
        };
        const nb = Math.min(5, Math.max(0, Math.round(Number(onion.before ?? 2)))), na = Math.min(5, Math.max(0, Math.round(Number(onion.after ?? 2))));
        for (let i = nb; i >= 1; i--) if (f - i * step >= 0) await ghost(f - i * step, '#ff3030', 0.45 / i);
        for (let i = na; i >= 1; i--) if (f + i * step <= last) await ghost(f + i * step, '#30d050', 0.45 / i);
        g.globalAlpha = only ? 0.9 : 0.75;
        g.drawImage(await D.render(d, env(warns), { maxWidth: maxW, frame: f, only: only?.id }), 0, 0);
        return { content: [{ type: 'image', data: await D.b64Of(await D.pngOf(out)), mimeType: 'image/png' }, { type: 'text', text: JSON.stringify({ frame: f, onion: { before: nb, after: na, step }, ...docInfo(d) }) }] };
      }
      const img = await preview(d, warns, maxW, Array.isArray(input.region) ? (input.region as number[]) : undefined, only?.id, f);
      return { content: [img, { type: 'text', text: JSON.stringify({ ...(D.isAnimated(d) ? { frame: f } : {}), ...docInfo(d), warnings: warns.length ? warns : undefined }) }] };
    },
  },
  {
    name: 'paint_layers',
    description: '레이어 관리: set [{layer, name?, opacity?, blend?, visible?, index?(0 = 맨 아래)}] · add [이름] · clear [레이어](명령 비우기) · remove [레이어] · duplicate [{layer, name}]. 한 번 = 되돌리기 하나. 결과 레이어 목록을 준다.',
    input_schema: { type: 'object', properties: { doc: DOC, set: { type: 'array', items: { type: 'object' } }, add: { type: 'array', items: { type: 'string' } }, clear: { type: 'array', items: { type: 'string' } }, remove: { type: 'array', items: { type: 'string' } }, duplicate: { type: 'array', items: { type: 'object' } } } },
    async run(input) {
      const why = await ready(); if (why) return text(why, true);
      const d = D.findDoc(input.doc);
      if (!d) return text('그림 문서를 찾지 못했습니다.', true);
      let layers = d.layers.slice();
      const find = (k: unknown) => layers.find((l) => l.id === k || l.name === k);
      const miss: string[] = [];
      for (const n of (input.add as string[] | undefined) ?? []) if (!find(n)) layers.push(D.newLayer(String(n)));
      for (const x of (input.duplicate as { layer: string; name?: string }[] | undefined) ?? []) { const l = find(x.layer); if (!l) { miss.push(String(x.layer)); continue; } layers.splice(layers.indexOf(l) + 1, 0, D.newLayer(x.name ?? `${l.name} 복사`, { opacity: l.opacity, blend: l.blend, visible: l.visible, ops: l.ops, cels: l.cels, motion: l.motion ? { ...l.motion } : undefined })); }
      for (const k of (input.clear as string[] | undefined) ?? []) { const l = find(k); if (!l) { miss.push(String(k)); continue; } layers = layers.map((x) => (x === l ? { ...x, ops: [] } : x)); }
      for (const s of (input.set as Record<string, unknown>[] | undefined) ?? []) {
        const l = find(s.layer);
        if (!l) { miss.push(String(s.layer)); continue; }
        const n: D.PaintLayer = { ...l };
        if (typeof s.name === 'string' && s.name.trim()) n.name = s.name.trim();
        if (Number.isFinite(Number(s.opacity))) n.opacity = Math.min(1, Math.max(0, Number(s.opacity)));
        if (BLENDS.includes(s.blend as Blend)) n.blend = s.blend as Blend;
        if (typeof s.visible === 'boolean') n.visible = s.visible;
        layers = layers.map((x) => (x === l ? n : x));
        if (Number.isFinite(Number(s.index))) { layers = layers.filter((x) => x !== n); layers.splice(Math.max(0, Math.min(layers.length, Number(s.index))), 0, n); }
      }
      for (const k of (input.remove as string[] | undefined) ?? []) { const l = find(k); if (!l) { miss.push(String(k)); continue; } layers = layers.filter((x) => x !== l); }
      D.setLayers(d, layers);
      return text(JSON.stringify({ ...docInfo(d), notFound: miss.length ? miss : undefined }), false);
    },
  },
  {
    name: 'paint_undo',
    description: '그림 문서의 마지막 paint_draw·paint_layers를 되돌린다(steps개, 기본 1). 되돌린 뒤 화면을 준다.',
    input_schema: { type: 'object', properties: { doc: DOC, steps: { type: 'number' } } },
    async run(input) {
      const why = await ready(); if (why) return text(why, true);
      const d = D.findDoc(input.doc);
      if (!d) return text('그림 문서를 찾지 못했습니다.', true);
      const n = D.undo(d, Math.max(1, Math.round(Number(input.steps) || 1)));
      if (!n) return text('되돌릴 것이 없습니다.', true);
      const warns: string[] = [];
      return { content: [{ type: 'text', text: JSON.stringify({ undone: n, ...docInfo(d) }) }, await preview(d, warns, 768)] };
    },
  },
  {
    name: 'paint_commit',
    description: '그림 문서를 실제 크기 PNG로 굳혀 프로젝트 그림 자산으로 넣는다(문서는 남아 계속 고칠 수 있고, 다시 commit하면 새 자산). shot·caption·prompt는 자산 정보(샷·설명·메모)가 되어 make_animatic에 쓰인다. 샷의 그림을 바꿀 때는 이 자산으로 replace_shot.',
    input_schema: { type: 'object', properties: { doc: DOC, name: { type: 'string', description: '자산 이름(기본 = 문서 이름, 이미 있으면 뒤에 번호)' }, t: { type: 'number', description: '애니메이션 문서: 이 시각(초)의 한 장' }, shot: { type: 'string' }, caption: { type: 'string' }, prompt: { type: 'string' } } },
    async run(input) {
      const why = await ready(); if (why) return text(why, true);
      if (ed().readOnly) return text(ed().readOnly!, true);
      const d = D.findDoc(input.doc);
      if (!d) return text('그림 문서를 찾지 못했습니다.', true);
      if (!d.layers.some((l) => l.visible && (l.ops.length || l.cels?.length))) return text('그린 것이 없습니다.', true);
      const warns: string[] = [];
      const blob = await D.pngOf(await D.render(d, env(warns), { frame: Math.max(0, Math.min((d.frames ?? 1) - 1, toFrame({ t: input.t }, D.fpsOf(d)) ?? 0)) }));
      const p = ed().project!;
      const base = String(input.name ?? d.name).replace(/[\\/]/g, '_').replace(/\.png$/i, '').trim() || d.name;
      let name = `${base}.png`;
      for (let k = 2; p.assets.some((a) => a.name === name); k++) name = `${base} ${k}.png`;
      const file = new File([blob], name, { type: 'image/png', lastModified: Date.now() });
      const path = `painted/${uid()}.png`;
      await opfsWrite(path, file);
      const meta = { description: String(input.caption ?? ''), scene: '', shot: String(input.shot ?? ''), note: String(input.prompt ?? ''), custom: {} };
      const a = await importGenerated(file, path, useApp.getState().currentBinId, { meta });
      d.assets = [...(d.assets ?? []), a.id];
      await D.flush();
      return text(JSON.stringify({ id: a.id, name: a.name, kind: a.kind, width: a.info.width, height: a.info.height, doc: d.name, warnings: warns.length ? warns : undefined }));
    },
  },
  {
    name: 'paint_animate',
    description: `애니메이션: 시간·카메라·레이어 움직임을 정한다(한 번 = 되돌리기 하나).
- seconds·fps: 문서 길이(정지 그림 문서도 여기서 애니메이션이 됨)
- camera [{t(초) 또는 f(프레임), x, y(화면 가운데에 올 문서 좌표, 기본 화면 가운데), zoom(1 = 그대로), rotation(도), ease}]: 패닝·줌·기울기
- layers [{layer, follow(0~1, 따라 움직이기: 부모가 돌면 lag 프레임 늦게 따라 흔들림 = 오버랩. 아래팔·손·머리·옷자락에), lag, anchor [x,y](회전·크기 중심 = 관절), parent(부모 레이어 이름, null = 끊기: 부모가 움직이면 같이 = 컷아웃 리깅. 팔은 몸에, 손은 팔에), depth(카메라 시차: 1 기본, 0 = 화면 고정, 0.2~0.5 = 먼 배경, 1.3~2 = 가까운 앞), wiggle {pos(화소), rot(도), scale, freq(초당), seed} 또는 null(손떨림·불안·바람에 흔들림), keys [{t 또는 f, x, y(중심이 갈 곳, 기본 = anchor), scale, sx, sy, rotation, opacity, ease}], keys_mode(merge 기본 = 같은 프레임은 값 합침 | replace)}]
ease(이 키에서 다음 키로): ${EASES.join('|')} (기본 inout). 걷기·숨쉬기 같은 반복은 키를 여러 번 적는다.
요령: 움직일 부분을 레이어로 나눠 그린 뒤(paint_draw layer), 관절을 anchor로, parent로 잇고, keys로 포즈를 잡고, paint_view strip으로 전체 움직임, onion으로 간격을 본다.`,
    input_schema: {
      type: 'object',
      properties: {
        doc: DOC, seconds: { type: 'number' }, fps: { type: 'number' },
        camera: { type: 'array', items: { type: 'object' } }, camera_mode: { type: 'string', enum: ['merge', 'replace'] },
        layers: { type: 'array', items: { type: 'object', properties: { layer: { type: 'string' }, anchor: { type: 'array', items: { type: 'number' } }, parent: { type: ['string', 'null'] }, depth: { type: 'number' }, wiggle: { type: ['object', 'null'] }, follow: { type: 'number' }, lag: { type: 'number' }, keys: { type: 'array', items: { type: 'object' } }, keys_mode: { type: 'string', enum: ['merge', 'replace'] } }, required: ['layer'] } },
        preview: { type: 'boolean', description: '바꾼 뒤 움직임 한 장(strip 8칸)을 돌려받기(기본 true)' },
      },
    },
    async run(input) {
      const why = await ready(); if (why) return text(why, true);
      const d = D.findDoc(input.doc);
      if (!d) return text('그림 문서를 찾지 못했습니다.', true);
      let fps = D.fpsOf(d), frames = d.frames;
      if (input.fps !== undefined) { fps = Math.round(Number(input.fps)); if (!(fps >= 1 && fps <= 60)) return text('fps는 1~60입니다.', true); }
      if (input.seconds !== undefined) { const s = Number(input.seconds); if (!(s > 0 && s <= 120)) return text('seconds는 0~120초입니다.', true); frames = Math.max(2, Math.round(s * fps)); }
      else if (input.fps !== undefined && d.frames) frames = Math.max(2, Math.round((d.frames / D.fpsOf(d)) * fps));
      if (!frames || frames < 2) return text('애니메이션 길이가 없습니다. seconds를 주세요.', true);
      const bad: string[] = [];
      const num = (v: unknown) => (v === undefined ? undefined : Number.isFinite(Number(v)) ? Number(v) : NaN);
      const PROPS = ['x', 'y', 'scale', 'sx', 'sy', 'rotation', 'opacity'] as const;
      const keyOf = (o: Record<string, unknown>, props: readonly string[], where: string): (Key & CamKey) | null => {
        const f = toFrame(o as { t?: unknown; f?: unknown }, fps);
        if (f === null) { bad.push(`${where}: t(초) 또는 f(프레임)가 필요합니다`); return null; }
        const k: Record<string, unknown> = { f };
        for (const p of props) { const v = num(o[p]); if (v === undefined) continue; if (Number.isNaN(v)) { bad.push(`${where}: ${p}가 숫자가 아닙니다`); return null; } k[p] = v; }
        if (o.ease !== undefined) { if (!EASES.includes(o.ease as never)) { bad.push(`${where}: 모르는 ease "${String(o.ease)}" (${EASES.join(', ')})`); return null; } k.ease = o.ease; }
        return k as unknown as Key & CamKey;
      };
      const mergeKeys = <K extends { f: number }>(old: K[], add: K[], mode: unknown): K[] => {
        if (mode === 'replace') return [...add].sort((a, b) => a.f - b.f);
        const m = new Map(old.map((k) => [k.f, { ...k }]));
        for (const k of add) m.set(k.f, { ...(m.get(k.f) ?? {}), ...k } as K);
        return [...m.values()].sort((a, b) => a.f - b.f);
      };
      let camera = d.camera;
      if (Array.isArray(input.camera)) {
        const ks = (input.camera as Record<string, unknown>[]).map((o, i) => keyOf(o, ['x', 'y', 'zoom', 'rotation'], `camera[${i}]`)).filter((k): k is Key & CamKey => !!k);
        camera = mergeKeys(input.camera_mode === 'replace' ? [] : d.camera ?? [], ks as CamKey[], input.camera_mode);
      }
      let layers = d.layers.slice();
      const find = (k: unknown) => layers.find((l) => l.id === k || l.name === k);
      for (const [i, raw] of ((input.layers as Record<string, unknown>[] | undefined) ?? []).entries()) {
        const l = find(raw.layer);
        if (!l) { bad.push(`layers[${i}]: 레이어를 찾지 못했습니다: ${String(raw.layer)}`); continue; }
        const mo: Motion = { ...(l.motion ?? {}) };
        if (raw.anchor !== undefined) { const a = raw.anchor as number[]; if (!Array.isArray(a) || a.length !== 2 || !a.every((v) => Number.isFinite(Number(v)))) bad.push(`layers[${i}]: anchor는 [x, y]`); else mo.anchor = [Number(a[0]), Number(a[1])]; }
        if (raw.parent === null) delete mo.parent;
        else if (raw.parent !== undefined) {
          const p = find(raw.parent);
          if (!p) bad.push(`layers[${i}]: 부모 레이어를 찾지 못했습니다: ${String(raw.parent)}`);
          else {
            // 부모 사슬에 자기가 있으면 고리
            let c: D.PaintLayer | undefined = p, loop = false;
            for (let n = 0; c && n < 32; n++) { if (c.id === l.id) { loop = true; break; } c = c.motion?.parent ? layers.find((x) => x.id === c!.motion!.parent) : undefined; }
            if (loop) bad.push(`layers[${i}]: 부모 연결이 고리가 됩니다(${l.name} → ${p.name})`); else mo.parent = p.id;
          }
        }
        if (raw.depth !== undefined) { const v = Number(raw.depth); if (!Number.isFinite(v) || v < 0 || v > 5) bad.push(`layers[${i}]: depth는 0~5`); else mo.depth = v; }
        if (raw.wiggle === null) delete mo.wiggle; else if (raw.wiggle && typeof raw.wiggle === 'object') mo.wiggle = { ...(raw.wiggle as object) };
        if (raw.follow !== undefined) { const v = Number(raw.follow); if (!Number.isFinite(v) || v < 0 || v > 1) bad.push(`layers[${i}]: follow는 0~1`); else if (v === 0) delete mo.follow; else mo.follow = v; }
        if (raw.lag !== undefined) { const v = Number(raw.lag); if (!Number.isFinite(v) || v < 1 || v > 30) bad.push(`layers[${i}]: lag는 1~30 프레임`); else mo.lag = Math.round(v); }
        if (Array.isArray(raw.keys)) {
          const ks = (raw.keys as Record<string, unknown>[]).map((o, j) => keyOf(o, PROPS, `layers[${i}].keys[${j}]`)).filter((k): k is Key & CamKey => !!k);
          mo.keys = mergeKeys(raw.keys_mode === 'replace' ? [] : mo.keys ?? [], ks as Key[], raw.keys_mode);
        }
        layers = layers.map((x) => (x === l ? { ...l, motion: mo } : x));
      }
      if (bad.length) return text(`바꾸지 않았습니다.\n${bad.join('\n')}`, true);
      D.change(d, { fps, frames, camera, layers });
      const warns: string[] = [];
      const content: Content[] = [{ type: 'text', text: JSON.stringify(docInfo(d)) }];
      if (input.preview !== false) {
        const n = 8, last = d.frames! - 1, tw = 320, th = Math.round((tw * d.height) / d.width);
        const sheet = document.createElement('canvas');
        sheet.width = tw * 4; sheet.height = th * 2;
        const g = sheet.getContext('2d')!;
        for (let i2 = 0; i2 < n; i2++) {
          const fr = Math.round((last * i2) / (n - 1));
          g.drawImage(await D.render(d, env(warns), { maxWidth: tw, frame: fr }), (i2 % 4) * tw, Math.floor(i2 / 4) * th, tw, th);
          g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect((i2 % 4) * tw, Math.floor(i2 / 4) * th, 70, 20);
          g.fillStyle = '#fff'; g.font = '13px sans-serif'; g.fillText(`${(fr / fps).toFixed(2)}s`, (i2 % 4) * tw + 6, Math.floor(i2 / 4) * th + 14);
        }
        content.push({ type: 'image', data: await D.b64Of(await D.pngOf(sheet)), mimeType: 'image/png' });
      }
      return { content };
    },
  },
  {
    name: 'paint_render',
    description: '애니메이션 문서를 영상(MP4 H.264, 안 되면 WebM VP9)으로 만들어 프로젝트 영상 자산으로 넣는다(from·to 초로 일부만). shot·caption·prompt는 자산 정보가 된다. 애니메틱 샷에 넣을 때는 replace_shot. 결과 영상의 프레임 몇 장(strip)을 돌려준다.',
    input_schema: { type: 'object', properties: { doc: DOC, name: { type: 'string' }, from: { type: 'number' }, to: { type: 'number' }, shot: { type: 'string' }, caption: { type: 'string' }, prompt: { type: 'string' } } },
    async run(input) {
      const why = await ready(); if (why) return text(why, true);
      if (ed().readOnly) return text(ed().readOnly!, true);
      const d = D.findDoc(input.doc);
      if (!d) return text('그림 문서를 찾지 못했습니다.', true);
      if (!D.isAnimated(d)) return text('애니메이션 문서가 아닙니다(paint_animate seconds로 길이를 주세요). 정지 그림은 paint_commit.', true);
      const fps = D.fpsOf(d), last = d.frames! - 1;
      const f0 = Math.max(0, Math.min(last, Math.round((Number(input.from) || 0) * fps)));
      const f1 = Math.max(f0, Math.min(last, input.to !== undefined ? Math.round(Number(input.to) * fps) - 1 : last));
      const warns: string[] = [];
      const t0 = performance.now();
      const mb = await import('mediabunny');
      const W = d.width - (d.width % 2), H = d.height - (d.height % 2);
      const useAvc = await mb.canEncodeVideo('avc', { width: W, height: H }).catch(() => false);
      const codec = useAvc ? 'avc' : 'vp9';
      const target = new mb.BufferTarget();
      const output = new mb.Output({ format: useAvc ? new mb.Mp4OutputFormat() : new mb.WebMOutputFormat(), target });
      const frame = document.createElement('canvas');
      frame.width = W; frame.height = H;
      const fg = frame.getContext('2d')!;
      const src = new mb.CanvasSource(frame, { codec, bitrate: mb.QUALITY_HIGH, keyFrameInterval: 2 });
      output.addVideoTrack(src, { frameRate: fps });
      await output.start();
      const thumbs: HTMLCanvasElement[] = [];
      const pick = new Set(Array.from({ length: 6 }, (_, i) => Math.round(f0 + ((f1 - f0) * i) / 5)));
      for (let f = f0; f <= f1; f++) {
        const c = await D.render(d, env(warns), { frame: f });
        fg.clearRect(0, 0, W, H);
        fg.drawImage(c, 0, 0, W, H);
        await src.add((f - f0) / fps, 1 / fps);
        if (pick.has(f)) { const t = document.createElement('canvas'); t.width = 320; t.height = Math.round((320 * H) / W); t.getContext('2d')!.drawImage(frame, 0, 0, t.width, t.height); thumbs.push(t); }
      }
      await output.finalize();
      const ext = useAvc ? 'mp4' : 'webm';
      const blob = new Blob([target.buffer!], { type: useAvc ? 'video/mp4' : 'video/webm' });
      const p = ed().project!;
      const base = String(input.name ?? d.name).replace(/[\\/]/g, '_').replace(/\.(mp4|webm)$/i, '').trim() || d.name;
      let name = `${base}.${ext}`;
      for (let k = 2; p.assets.some((a) => a.name === name); k++) name = `${base} ${k}.${ext}`;
      const file = new File([blob], name, { type: blob.type, lastModified: Date.now() });
      const path = `painted/${uid()}.${ext}`;
      await opfsWrite(path, file);
      const meta = { description: String(input.caption ?? ''), scene: '', shot: String(input.shot ?? ''), note: String(input.prompt ?? ''), custom: {} };
      const a = await importGenerated(file, path, useApp.getState().currentBinId, { meta });
      d.assets = [...(d.assets ?? []), a.id];
      await D.flush();
      const sheet = document.createElement('canvas');
      sheet.width = 320 * 3; sheet.height = thumbs[0].height * 2;
      thumbs.forEach((t, i) => sheet.getContext('2d')!.drawImage(t, (i % 3) * 320, Math.floor(i / 3) * t.height));
      return { content: [
        { type: 'text', text: JSON.stringify({ id: a.id, name: a.name, kind: a.kind, seconds: Math.round(a.info.durationSec * 100) / 100, frames: f1 - f0 + 1, fps, codec, width: W, height: H, ms: Math.round(performance.now() - t0), warnings: warns.length ? [...new Set(warns)] : undefined }) },
        { type: 'image', data: await D.b64Of(await D.pngOf(sheet)), mimeType: 'image/png' },
      ] };
    },
  },
  {
    name: 'paint_character',
    description: `세부까지 그린 인물을 몸 부위 레이어로 만든다(관절·부모 연결이 걸린 컷아웃 리그 = paint_animate로 바로 움직임).
얼굴(눈: 흰자·홍채·동공·반사광·눈꺼풀·속눈썹, 눈썹, 코, 입, 표정, 나이 주름), 머리카락 결·수염 결·두건(접힌 주름·이마 끈), 긴 옷(입체 명암·주름·단 장식·허리띠 매듭)·망토, 소매, 손가락, 샌들, 소품(지팡이·돌판)을 shade(입체 명암)와 잉크 선으로 그린다.
- 위치: x,y = 발 가운데, height = 키(화소). 세부를 살리려면 큰 문서(예 1600x2000)에 크게 그려 장면에는 image {asset:"paint:문서"}로 작게 놓는다(심볼)
- view: ${VIEWS.join('|')} · facing: right|left · age: child|young|adult|old · build: slim|average|heavy
- skin·eyes(색), hair {style short|long|bald|curly, color}, beard {length 0~1, color} 또는 null, headwrap {color, band} 또는 null, robe {color, trim, sash, mantle(망토 색)}
- expression: ${EXPRESSIONS.join('|')} · pose: ${POSES.join('|')} 또는 관절 각도 {${JOINTS.join(', ')}}(도, 양수 = 시계 방향) · prop: staff|tablets|none · light(빛 방향 각도, 기본 -130) · lines(잉크 선, 기본 true)
- cycle: walk|idle|none(애니메이션 문서면 걷기·숨쉬기 반복 키)
만든 레이어 이름 = "{name}/{부위}"(몸·옷자락·머리·앞팔 위·앞팔 아래·앞손·앞소매·뒤팔 위·뒤팔 아래·뒤손·뒤소매·다리 앞·다리 뒤). 팔 위·아래는 뼈(보이지 않음)이고 소매는 뼈 관절을 따라 매 프레임 한 덩어리로 그려져 팔꿈치가 자연스럽게 휜다(굽힌 안쪽 주름·처지는 소매 끝). 옷자락(치마·띠·망토)도 몸과 두 발을 따라 매 프레임 휘어 걸을 때 자락이 함께 흔들린다. 아래팔·손·머리는 기본으로 따라 움직이기(follow)가 걸려 있다. 몸이 뿌리(관절 = 엉덩이), 머리·팔·다리가 몸에, 아래팔이 위팔에, 손이 아래팔에 붙는다. 고칠 부위는 paint_draw layer "{name}/머리" 등에 덧그리고, 움직임은 paint_animate layers [{layer:"{name}/앞팔 위", keys:[{t, rotation}]}].`,
    input_schema: {
      type: 'object',
      properties: {
        doc: DOC, name: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, height: { type: 'number' },
        view: { type: 'string', enum: VIEWS }, facing: { type: 'string', enum: ['right', 'left'] }, age: { type: 'string', enum: ['child', 'young', 'adult', 'old'] }, build: { type: 'string', enum: ['slim', 'average', 'heavy'] },
        skin: { type: 'string' }, eyes: { type: 'string' }, hair: { type: 'object' }, beard: { type: ['object', 'null'] }, headwrap: { type: ['object', 'null'] }, robe: { type: 'object' },
        expression: { type: 'string', enum: EXPRESSIONS }, pose: { description: '자세 이름 또는 관절 각도 객체' }, prop: { type: 'string', enum: ['staff', 'tablets', 'none'] },
        light: { type: 'number' }, lines: { type: 'boolean' }, cycle: { type: 'string', enum: ['walk', 'idle', 'none'] }, replace: { type: 'boolean', description: '같은 이름의 인물 레이어가 있으면 지우고 새로' },
      },
      required: ['name', 'x', 'y', 'height'],
    },
    async run(input) {
      const why = await ready(); if (why) return text(why, true);
      const d = D.findDoc(input.doc);
      if (!d) return text('그림 문서를 찾지 못했습니다. paint_new로 먼저 만드세요.', true);
      const name = String(input.name).trim().replace(/\//g, ' ');
      if (!name) return text('name이 필요합니다.', true);
      for (const k of ['x', 'y', 'height'] as const) if (!Number.isFinite(Number(input[k]))) return text(`${k} 숫자가 필요합니다.`, true);
      if (Number(input.height) < 40) return text('height는 40화소 이상입니다(세부는 300 이상에서 잘 보입니다).', true);
      const bad = (k: string, list: readonly string[]) => input[k] !== undefined && !list.includes(String(input[k])) ? `${k}: "${String(input[k])}" (${list.join(', ')})` : null;
      const errs = [bad('view', VIEWS), bad('expression', EXPRESSIONS), bad('prop', ['staff', 'tablets', 'none']), bad('facing', ['right', 'left']), typeof input.pose === 'string' ? bad('pose', POSES) : null].filter(Boolean);
      if (input.pose && typeof input.pose === 'object') for (const j of Object.keys(input.pose as object)) if (!JOINTS.includes(j as Joint)) errs.push(`pose: 모르는 관절 "${j}" (${JOINTS.join(', ')})`);
      if (errs.length) return text(`만들지 않았습니다.\n${errs.join('\n')}`, true);
      const prefix = `${name}/`;
      const had = d.layers.filter((l) => l.name.startsWith(prefix));
      if (had.length && !input.replace) return text(`이미 "${name}" 인물 레이어가 있습니다(replace: true로 새로, 또는 다른 이름).`, true);
      const spec = { ...(input as unknown as CharSpec), name, x: Number(input.x), y: Number(input.y), height: Number(input.height) };
      const out = buildCharacter(spec);
      const ids = new Map<Joint, string>();
      const made: { p: (typeof out.parts)[number]; l: D.PaintLayer }[] = [];
      const skins: D.PaintLayer[] = [];
      const ordered: D.PaintLayer[] = [];
      for (const j of out.order) {
        const p = out.parts.find((x) => x.joint === j)!;
        const l = D.newLayer(`${prefix}${p.layer}`, { ops: p.ops });
        ids.set(j, l.id);
        made.push({ p, l });
        ordered.push(l);
        if (out.robe.after === j) {
          const rk = D.newLayer(`${prefix}${out.robe.layer}`, { skin: { kind: 'robe', bones: [ids.get('torso')!, ids.get('leg_front')!, ids.get('leg_back')!], rest: out.robe.rest, style: out.robe.style } });
          skins.push(rk);
          ordered.push(rk);
        }
        for (const sl of out.sleeves.filter((x) => x.after === j)) {
          const sk = D.newLayer(`${prefix}${sl.layer}`, { skin: { kind: 'sleeve', bones: sl.bones.map((b) => ids.get(b)!) as [string, string, string], style: sl.style } });
          skins.push(sk);
          ordered.push(sk);
        }
      }
      const cyc = input.cycle === 'walk' || input.cycle === 'idle' ? (D.isAnimated(d) ? cycleKeys(input.cycle, D.fpsOf(d), d.frames!, spec.height, Object.fromEntries(out.parts.flatMap((p) => p.keys.filter((k) => k.f === 0 && k.rotation !== undefined).map((k) => [p.joint, k.rotation!]))), out.hipY) : null) : undefined;
      if (cyc === null) return text('cycle은 애니메이션 문서에서만 씁니다(paint_new seconds 또는 paint_animate seconds).', true);
      for (const { p, l } of made) {
        const mo: Motion = { ...motionFor(p, (j) => ids.get(j)!), ...(p.follow ? { follow: p.follow, lag: 3 } : {}) };
        const ck = cyc?.[p.joint];
        if (ck?.length) { const base = (mo.keys ?? []).filter((k) => k.rotation === undefined || k.f !== 0); mo.keys = [...base.filter((k) => k.sx !== undefined).map((k) => ({ f: k.f, sx: k.sx })), ...ck].sort((a, b) => a.f - b.f); }
        l.motion = mo;
      }
      const keep = d.layers.filter((l) => !l.name.startsWith(prefix));
      D.setLayers(d, [...keep, ...ordered]);
      const warns: string[] = [];
      const [bx, by, bw, bh] = out.bounds;
      const img = await preview(d, warns, 640, [Math.max(0, bx), Math.max(0, by), bw, bh]);
      return { content: [{ type: 'text', text: JSON.stringify({ character: name, layers: made.map((m) => ({ layer: m.l.name, joint: m.p.joint, anchor: m.p.anchor.map((v) => Math.round(v)), parent: m.p.parent ? `${prefix}${out.parts.find((x) => x.joint === m.p.parent)!.layer}` : null, ...(m.p.ops.length ? {} : { bone: true }), ...(m.p.follow ? { follow: m.p.follow } : {}) })), sleeves: skins.map((x) => x.name), replaced: had.length || undefined }) }, img] };
    },
  },
  {
    name: 'paint_actor',
    description: `극장판 2D 셀 풍 배우(메시 변형 리그)를 레이어 하나로 넣는다. 원화(선 굵기 변화·2단 명암·역광 빛)를 질감으로 그려 두고, 매 프레임 뼈 자세 → 그물 변형으로 그려서 관절이 종이 인형처럼 끊기지 않고 천처럼 휜다.
- 동작 타임라인 actions: [{type, t(초) 또는 f(프레임), expr, stride, pace}] 차례로 이어지고 바뀌는 곳은 6프레임 섞는다.
  type = ${ACTIONS.join('|')}. walk = 발이 땅에 고정되어 미끄러지지 않는 걷기(접지 → 내려앉음 → 교차 → 올라감, 발뒤꿈치 굴림, 걸음마다 지팡이 짚기, 옷자락이 다리에 밀림), raise_staff = 준비 동작 → 휘둘러 올림 → 넘침 → 가라앉음, point·look·pray·stand(숨쉬기).
  stride = 보폭 배율(기본 1), pace = 빠르기 배율(기본 1). 걷는 만큼 앞으로 나아간다(facing 쪽).
- 2차 움직임(수염·두건 자락·망토·소매 끝)은 몸을 늦게 따라와 넘치고 가라앉는다(용수철, 늘 같은 결과).
- 위치 x,y = 시작할 때 발 가운데, height = 키(화소). facing right|left. view: ${viewsReady().join('|')}(side = 옆모습, three_quarter = 3/4: 몸이 보는 사람 쪽으로 반쯤 돌고 지팡이는 몸 옆, 걷기 앞뒤 움직임은 가로 0.7배, front = 정면: 마주 봄, 걷기는 제자리 걸음).
- colors {skin, robe, mantle, sash, trim, wrap(두건), band, hair(머리·수염), staff, eyes} · expression(기본 표정): neutral|determined|joy|sorrow|surprise|anger|calm|shout
- 겹침 순서(뒤 → 앞) 기본: side = ${artFor('side').order.join(' < ')} / three_quarter = ${artFor('three_quarter').order.join(' < ')}(두건 자락이 가까운 팔을 덮음) / front = ${artFor('front').order.join(' < ')}(망토는 몸 뒤, 두 팔은 두건 아래). 발은 옷자락 뒤라 옷단 아래로 나온 곳만 보인다. 어색하게 겹치면 stack [{part, under 또는 over}]로 고친다(예 {part:"hand_b", over:"robe"} = 먼 손을 옷 앞으로). 결과에 지금 순서가 돌아온다.
- 레이어 하나라 paint_animate로 통째로 옮기거나(키·부모 연결·시차) paint_render로 영상이 된다.`,
    input_schema: {
      type: 'object',
      properties: {
        doc: DOC, name: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, height: { type: 'number' },
        facing: { type: 'string', enum: ['right', 'left'] }, view: { type: 'string', enum: viewsReady() }, colors: { type: 'object' },
        expression: { type: 'string', enum: ['neutral', 'determined', 'joy', 'sorrow', 'surprise', 'anger', 'calm', 'shout'] },
        actions: { type: 'array', items: { type: 'object', properties: { type: { type: 'string', enum: ACTIONS }, t: { type: 'number' }, f: { type: 'number' }, expr: { type: 'string' }, stride: { type: 'number' }, pace: { type: 'number' } }, required: ['type'] } },
        lines: { type: 'number' }, replace: { type: 'boolean', description: '같은 이름 레이어가 있으면 바꿈' },
        stack: { type: 'array', description: '겹침 순서 고치기', items: { type: 'object', properties: { part: { type: 'string' }, under: { type: 'string' }, over: { type: 'string' } }, required: ['part'] } },
      },
      required: ['name', 'x', 'y', 'height'],
    },
    async run(input) {
      const why = await ready(); if (why) return text(why, true);
      const d = D.findDoc(input.doc);
      if (!d) return text('그림 문서를 찾지 못했습니다. paint_new로 먼저 만드세요.', true);
      const name = String(input.name ?? '').trim();
      if (!name) return text('name이 필요합니다.', true);
      for (const k of ['x', 'y', 'height'] as const) if (!Number.isFinite(Number(input[k]))) return text(`${k} 숫자가 필요합니다.`, true);
      const height = Number(input.height);
      if (height < 60) return text('height는 60화소 이상입니다.', true);
      const fps = D.fpsOf(d);
      const exprs = ['neutral', 'determined', 'joy', 'sorrow', 'surprise', 'anger', 'calm', 'shout'];
      const errs: string[] = [];
      if (input.expression !== undefined && !exprs.includes(String(input.expression))) errs.push(`expression: "${String(input.expression)}" (${exprs.join(', ')})`);
      if (input.view !== undefined && !viewsReady().includes(input.view as never)) errs.push(`view: "${String(input.view)}" (${viewsReady().join(', ')})`);
      const acts: ActionSpec[] = [];
      for (const [i, a] of (Array.isArray(input.actions) ? input.actions : []).entries()) {
        const o = a as Record<string, unknown>;
        if (!ACTIONS.includes(o.type as never)) { errs.push(`actions[${i}].type: "${String(o.type)}" (${ACTIONS.join(', ')})`); continue; }
        if (o.expr !== undefined && !exprs.includes(String(o.expr))) errs.push(`actions[${i}].expr: "${String(o.expr)}"`);
        const f = toFrame(o, fps) ?? 0;
        acts.push({ type: o.type as ActionSpec['type'], from: Math.max(0, f), ...(o.expr ? { expr: o.expr as never } : input.expression ? { expr: input.expression as never } : {}), ...(Number.isFinite(Number(o.stride)) ? { stride: Math.max(0.3, Math.min(2, Number(o.stride))) } : {}), ...(Number.isFinite(Number(o.pace)) ? { pace: Math.max(0.4, Math.min(2.5, Number(o.pace))) } : {}) });
      }
      const stack = (Array.isArray(input.stack) ? input.stack : []) as StackRule[];
      const baseOrder = artFor(viewsReady().includes(input.view as never) ? (input.view as never) : 'side').order;
      const st = applyStack(baseOrder, stack);
      if (st.bad.length) errs.push(`stack: 모르는 부위 또는 기준 ${st.bad.join(', ')} (부위: ${baseOrder.join(', ')})`);
      if (errs.length) return text(`넣지 않았습니다.\n${errs.join('\n')}`, true);
      if (!acts.length) acts.push({ type: 'stand', from: 0, ...(input.expression ? { expr: input.expression as never } : {}) });
      const had = d.layers.find((l) => l.name === name);
      if (had && !input.replace) return text(`이미 "${name}" 레이어가 있습니다(replace: true로 바꾸기).`, true);
      const spec = {
        height, x: Number(input.x), y: Number(input.y), facing: input.facing === 'left' ? 'left' as const : 'right' as const,
        view: (input.view as never) ?? 'side', ...(input.colors && typeof input.colors === 'object' ? { colors: input.colors as Record<string, string> } : {}),
        ...(input.expression ? { expr: input.expression as never } : {}), actions: acts, ...(Number.isFinite(Number(input.lines)) ? { lines: Number(input.lines) } : {}), ...(stack.length ? { stack } : {}),
      };
      const layer = had ? { ...had, actor: spec, ops: [] } : D.newLayer(name, { actor: spec });
      D.setLayers(d, had ? d.layers.map((l) => (l.id === had.id ? layer : l)) : [...d.layers, layer]);
      // 미리 보기: 이 레이어만, 몇 프레임을 옆으로 이어 붙임
      const n = D.isAnimated(d) ? d.frames! : 1;
      const picks = n > 1 ? [0, Math.round(n * 0.25), Math.round(n * 0.5), Math.round(n * 0.75)] : [0];
      const actor = D.actorOf(d, layer);
      const travel = actor.tl.at(n - 1).travel * (height / 1000) * (spec.facing === 'left' ? -1 : 1);
      const bx = Math.max(0, Math.min(spec.x, spec.x + travel) - height * 0.32), by = Math.max(0, spec.y - height * 1.12);
      const bw = Math.min(d.width - bx, Math.abs(travel) + height * 0.64), bh = Math.min(d.height - by, height * 1.16);
      const warns: string[] = [];
      const cell = Math.min(320, Math.max(80, Math.round((bw / bh) * 260)));
      const sheet = document.createElement('canvas');
      sheet.width = cell * picks.length; sheet.height = Math.round((bh / bw) * cell);
      const sc = sheet.getContext('2d')!;
      sc.fillStyle = '#ffffff'; sc.fillRect(0, 0, sheet.width, sheet.height);
      for (const [i, f] of picks.entries()) {
        const c = await D.render(d, env(warns), { only: layer.id, frame: f });
        sc.drawImage(c, bx, by, bw, bh, i * cell, 0, cell, sheet.height);
      }
      return { content: [{ type: 'text', text: JSON.stringify({ actor: name, layer: layer.name, view: spec.view, actions: acts.map((a) => ({ type: a.type, f: a.from, expr: a.expr })), frames: picks, travel: Math.round(travel), order: st.order, replaced: had ? true : undefined }) }, { type: 'image', data: await D.b64Of(await D.pngOf(sheet)), mimeType: 'image/png' }] };
    },
  },
  {
    name: 'paint_list',
    description: '이 프로젝트의 그림 문서 목록(이름·크기·레이어·명령 수·굳힌 자산).',
    input_schema: { type: 'object', properties: {} },
    async run() {
      const why = await ready(); if (why) return text(why, true);
      const names = new Map((ed().project?.assets ?? []).map((a) => [a.id, a.name]));
      return text(JSON.stringify(D.listDocs().map((d) => ({ ...docInfo(d), committed: (d.assets ?? []).map((id) => names.get(id) ?? id) }))));
    },
  },
];
