/**
 * J6 편집기 쪽 MCP 다리 연결. `scripts/mcp-bridge.mjs`가 연 이 컴퓨터의 WebSocket에 붙어 도구 목록을 알리고,
 * 에이전트의 호출을 명령 버스로 실행한다(되돌리기 가능). 도구 = 어시스턴트 도구 + 프로젝트 보기·고르기·재생 헤드·되돌리기·화면 한 장·파일 가져오기·그림 만들기(create_image)·직접 그리기(paint_*, `src/paint/`).
 */
import { create } from 'zustand';
import { toolSchemas, toolByName } from './assistant';
import { kv } from '@/storage/db';
import { useEditor } from '@/model/store';
import { useApp } from '@/ui/appStore';
import { playheadOf, useTimeline } from '@/ui/timelineStore';
import { runCalls } from '@/ui/aiActions';
import { seqDuration } from '@/model/timeline';
import { framesToTimecode } from '@/model/time';
import { uid } from '@/model/uid';
import { opfsWrite } from '@/storage/opfs';
import { importGenerated, rootId, useMedia } from '@/media/mediaStore';
import { genConfig } from '@/ui/aiActions';
import { runGeneration, IMAGE_SIZES, MAX_IMAGE_REFS } from './providers/generate';
import { PAINT_TOOLS } from '@/paint/tools';

export interface McpSettings { enabled: boolean; port: number }
export const DEFAULT_MCP: McpSettings = { enabled: false, port: 3199 };

interface McpUi { settings: McpSettings; state: 'off' | 'connecting' | 'on' | 'error'; calls: number; last: string | null }
export const useMcp = create<McpUi>(() => ({ settings: DEFAULT_MCP, state: 'off', calls: 0, last: null }));

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
interface Tool { name: string; description: string; input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] }; run: (input: Record<string, unknown>) => Promise<{ content: Content[]; isError?: boolean }> }

const text = (t: string, isError = false) => ({ content: [{ type: 'text' as const, text: t }], isError });

/** SVG 글 → PNG. 크기는 인자 > SVG width·height > viewBox 비율(가로 1920) 순. 바깥 파일·스크립트는 그림 안에서 막힌다(브라우저 SVG 그림 모드) */
export async function rasterSvg(svg: string, w = 0, h = 0): Promise<Blob> {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName !== 'svg' || doc.getElementsByTagName('parsererror').length) throw new Error('SVG 문서가 아닙니다(<svg>로 시작하는 올바른 글이어야 합니다).');
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const vb = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const aw = parseFloat(root.getAttribute('width') ?? '') || (vb.length === 4 ? vb[2] : 0);
  const ah = parseFloat(root.getAttribute('height') ?? '') || (vb.length === 4 ? vb[3] : 0);
  const ratio = aw > 0 && ah > 0 ? ah / aw : 9 / 16;
  const W = Math.round(Math.min(4096, w || (h ? h / ratio : 1920)));
  const H = Math.round(Math.min(4096, h || W * ratio));
  if (!(W >= 16 && H >= 16)) throw new Error('그림 크기가 너무 작습니다.');
  root.setAttribute('width', String(W));
  root.setAttribute('height', String(H));
  if (!root.getAttribute('viewBox') && aw > 0 && ah > 0) root.setAttribute('viewBox', `0 0 ${aw} ${ah}`);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error('SVG를 그리지 못했습니다(문법을 확인하세요).'); });
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    c.getContext('2d')!.drawImage(img, 0, 0, W, H);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG로 바꾸지 못했습니다.'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
const ed = () => useEditor.getState();

function summary() {
  const p = ed().project;
  if (!p) return null;
  const tl = useTimeline.getState();
  const app = useApp.getState();
  return {
    project: { id: p.id, name: p.name },
    readOnly: ed().readOnly,
    activeSequenceId: tl.activeSeqId,
    playhead: playheadOf(tl.activeSeqId),
    selectedAssetIds: app.selectedAssetIds,
    selectedClipIds: tl.selectedClipIds,
    bins: p.bins.map((b) => ({ id: b.id, name: b.name, parentId: b.parentId })),
    assets: p.assets.map((a) => ({ id: a.id, name: a.name, kind: a.kind, binId: a.binId, seconds: Math.round(a.info.durationSec * 100) / 100, scene: a.meta.scene || undefined, hasTranscript: !!a.transcript })),
    sequences: p.sequences.map((s) => ({
      id: s.id, name: s.name, fps: s.fps, size: `${s.width}x${s.height}`, duration: framesToTimecode(seqDuration(s), s.fps), clips: s.clips.length,
      markers: (s.markers ?? []).map((m) => ({ frame: m.frame, tc: framesToTimecode(m.frame, s.fps), label: m.label, note: m.note || undefined })),
    })),
  };
}

const EXTRA: Tool[] = [
  {
    name: 'get_project',
    description: '지금 연 프로젝트 요약(빈·자산·시퀀스·마커·고른 것·재생 헤드)을 JSON으로 준다. 다른 도구를 쓰기 전에 먼저 본다.',
    input_schema: { type: 'object', properties: {} },
    async run() { const s = summary(); return s ? text(JSON.stringify(s, null, 2)) : text('열린 프로젝트가 없습니다.', true); },
  },
  {
    name: 'select_assets',
    description: '프로젝트 패널에서 자산을 고른다(이름 또는 id). source = selected 인 도구는 이 고름을 쓴다.',
    input_schema: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' } }, ids: { type: 'array', items: { type: 'string' } } } },
    async run(input) {
      const p = ed().project;
      if (!p) return text('열린 프로젝트가 없습니다.', true);
      const names = (input.names as string[] | undefined) ?? [];
      const ids = new Set((input.ids as string[] | undefined) ?? []);
      const pick = p.assets.filter((a) => ids.has(a.id) || names.includes(a.name));
      useApp.getState().set({ selectedAssetIds: pick.map((a) => a.id) });
      return text(`${pick.length}개 고름: ${pick.map((a) => a.name).join(', ') || '(없음)'}`, pick.length === 0);
    },
  },
  {
    name: 'open_sequence',
    description: '시퀀스를 타임라인에 열고(이름 또는 id) 재생 헤드를 옮긴다(frame, 선택).',
    input_schema: { type: 'object', properties: { name: { type: 'string' }, id: { type: 'string' }, frame: { type: 'number' } } },
    async run(input) {
      const p = ed().project;
      const s = p?.sequences.find((x) => x.id === input.id || x.name === input.name) ?? p?.sequences.find((x) => x.id === useTimeline.getState().activeSeqId);
      if (!s) return text('시퀀스를 찾지 못했습니다.', true);
      useTimeline.getState().openSeq(s.id);
      if (Number.isFinite(Number(input.frame))) useTimeline.getState().setPlayhead(Number(input.frame), s.id);
      return text(`"${s.name}" 열림 · 재생 헤드 ${framesToTimecode(playheadOf(s.id), s.fps)}`);
    },
  },
  {
    name: 'get_frame',
    description: '프로그램 모니터의 지금 화면을 PNG로 준다(바꾼 결과를 눈으로 확인할 때). frame을 주면 그 프레임으로 옮긴 뒤 찍는다.',
    input_schema: { type: 'object', properties: { frame: { type: 'number' }, maxWidth: { type: 'number' } } },
    async run(input) {
      const tl = useTimeline.getState();
      if (Number.isFinite(Number(input.frame)) && tl.activeSeqId) {
        tl.setPlayhead(Number(input.frame), tl.activeSeqId);
        await new Promise((r) => setTimeout(r, 400));
      }
      const c = document.querySelector('[data-panel="program"] canvas') as HTMLCanvasElement | null;
      if (!c || !c.width) return text('프로그램 모니터가 열려 있지 않습니다.', true);
      const maxW = Math.max(64, Math.min(1920, Number(input.maxWidth) || 640));
      const k = Math.min(1, maxW / c.width);
      const out = document.createElement('canvas');
      out.width = Math.round(c.width * k);
      out.height = Math.round(c.height * k);
      out.getContext('2d')!.drawImage(c, 0, 0, out.width, out.height);
      const data = out.toDataURL('image/png').split(',')[1];
      const s = ed().project?.sequences.find((x) => x.id === useTimeline.getState().activeSeqId);
      return { content: [{ type: 'image', data, mimeType: 'image/png' }, { type: 'text', text: s ? `${s.name} ${framesToTimecode(playheadOf(s.id), s.fps)}` : '' }] };
    },
  },
  {
    name: 'import_file',
    description: '이 컴퓨터의 미디어 파일(path: 생성한 영상·그림·소리, 촬영본)을 프로젝트로 가져온다. 다리가 읽어 보내고 앱 저장소에 사본을 둔다(300 MB까지). generated = true면 생성형 AI로 만든 것으로 기록한다(출처 정보 C2PA에 반영). 돌려주는 자산 이름으로 replace_shot 등에 쓴다.',
    input_schema: { type: 'object', properties: { path: { type: 'string' }, name: { type: 'string' }, generated: { type: 'boolean' }, prompt: { type: 'string' }, model: { type: 'string' } }, required: ['path'] },
    async run(input) {
      if (!ed().project) return text('열린 프로젝트가 없습니다.', true);
      if (ed().readOnly) return text(ed().readOnly!, true);
      if (typeof input.data !== 'string') return text('파일 내용이 오지 않았습니다(다리 프로그램이 읽어 보냅니다).', true);
      const bin = Uint8Array.from(atob(input.data), (c) => c.charCodeAt(0));
      const name = String(input.name ?? 'agent-file').replace(/[\\/]/g, '_');
      const file = new File([bin], name, { type: String(input.mime ?? ''), lastModified: Date.now() });
      const path = `agent/${uid()}-${name.replace(/[^\p{L}\p{N} ._-]/gu, '_')}`;
      try {
        await opfsWrite(path, file);
        const extra = input.generated ? { generated: { provider: 'agent', model: String(input.model ?? ''), prompt: String(input.prompt ?? ''), kind: file.type.split('/')[0], createdAt: Date.now() } } : {};
        const a = await importGenerated(file, path, useApp.getState().currentBinId, extra);
        return text(JSON.stringify({ id: a.id, name: a.name, kind: a.kind, seconds: Math.round(a.info.durationSec * 100) / 100, width: a.info.width, height: a.info.height }));
      } catch (e) {
        return text(`가져오지 못했습니다: ${e instanceof Error ? e.message : String(e)}`, true);
      }
    },
  },
  {
    name: 'create_image',
    description: '그림(스토리보드·컨셉아트·배경)을 만들어 프로젝트에 그림 자산으로 넣는다. 세 가지 방법. (1) prompt = 그림 설명으로 Gemini 이미지 모델이 그림(고품질, API 키·비용 상한 적용, 생성형 AI로 기록). references에 그림 자산을 주면 인물·사물·화풍을 그 그림에 맞춘다(장면마다 같은 인물 유지). (2) edit = 고칠 그림 자산 + prompt = 고칠 내용(예: 하늘을 저녁으로, 인물을 왼쪽으로) → 새 그림, 원본은 그대로. (3) svg = 에이전트가 쓴 SVG 글을 PNG로 굳힘(키·비용 없음, 글자는 넣지 말고 caption으로). shot·caption·prompt는 자산 정보(샷·설명·메모)에 남아 고른 그림으로 make_animatic 할 때 샷 이름·화면 글·생성용 글이 된다(edit이면 원본 정보를 이어받음). 샷의 그림을 바꿀 때는 새 그림으로 replace_shot.',
    input_schema: { type: 'object', properties: {
      name: { type: 'string', description: '자산 이름(확장자 없이 써도 됨). edit이면 생략 시 "원본 이름 수정"' },
      prompt: { type: 'string', description: '만들 그림 설명 또는 고칠 내용. 구도·빛·화풍·색을 구체적으로 쓸수록 좋다' },
      references: { type: 'array', items: { type: 'string' }, description: '참고 그림 자산 이름 또는 id(14장까지). 인물·사물·화풍 맞추기' },
      edit: { type: 'string', description: '고칠 그림 자산 이름 또는 id' },
      size: { type: 'string', enum: ['1K', '2K', '4K'], description: '생성 해상도(기본 1K, 클수록 비쌈)' },
      aspect: { type: 'string', enum: ['16:9', '9:16', '1:1'], description: '생성 그림 비율(기본 16:9)' },
      svg: { type: 'string', description: '직접 그린 SVG 문서 글(prompt 대신). width·height 또는 viewBox가 있으면 그 비율' },
      width: { type: 'number', description: 'svg PNG 가로(기본 1920, SVG 비율 따라 세로 맞춤)' },
      height: { type: 'number' },
      shot: { type: 'string' }, caption: { type: 'string' },
    } },
    async run(input) {
      if (!ed().project) return text('열린 프로젝트가 없습니다.', true);
      if (ed().readOnly) return text(ed().readOnly!, true);
      const svg = typeof input.svg === 'string' ? input.svg.trim() : '';
      const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
      if (!svg && !prompt) return text('prompt(만들 그림 설명·고칠 내용) 또는 svg(직접 그린 그림) 중 하나가 필요합니다.', true);
      const p = ed().project!;
      const find = (k: unknown) => p.assets.find((a) => a.id === k || a.name === k || a.name.replace(/\.[^.]+$/, '') === k);
      const editOf = input.edit ? find(input.edit) : undefined;
      if (input.edit && (!editOf || editOf.kind !== 'image')) return text(`고칠 그림을 찾지 못했습니다: ${String(input.edit)}`, true);
      const refKeys = Array.isArray(input.references) ? (input.references as unknown[]) : [];
      const refAssets = refKeys.map(find);
      const missing = refKeys.filter((_, i) => !refAssets[i] || refAssets[i]!.kind !== 'image');
      if (missing.length) return text(`참고 그림을 찾지 못했습니다: ${missing.join(', ')}`, true);
      const useRefs = [...(editOf ? [editOf] : []), ...refAssets.filter((a) => a && a.id !== editOf?.id)] as typeof p.assets;
      if (!svg && useRefs.length > MAX_IMAGE_REFS) return text(`참고 그림은 고칠 그림 포함 ${MAX_IMAGE_REFS}장까지입니다.`, true);
      const fallback = editOf ? `${editOf.name.replace(/\.[^.]+$/, '')} 수정` : '그림';
      const base = String(input.name ?? fallback).replace(/[\\/]/g, '_').replace(/\.(png|jpe?g|svg)$/i, '').trim() || fallback;
      const meta = {
        description: String(input.caption ?? editOf?.meta.description ?? ''), scene: editOf?.meta.scene ?? '',
        shot: String(input.shot ?? editOf?.meta.shot ?? ''), note: editOf ? editOf.meta.note || prompt : prompt, custom: {},
      };
      try {
        let blob: Blob;
        let extra: Record<string, unknown> = {};
        if (svg) {
          blob = await rasterSvg(svg, Number(input.width) || 0, Number(input.height) || 0);
        } else {
          const refs: Blob[] = [];
          for (const a of useRefs) {
            const f = useMedia.getState().files[rootId(a)];
            if (!f) return text(`참고 그림 파일이 연결돼 있지 않습니다: ${a.name}(프로젝트 패널에서 다시 연결)`, true);
            refs.push(f);
          }
          const cfg = genConfig(useApp.getState().prefs);
          const aspect = (['16:9', '9:16', '1:1'] as const).find((x) => x === input.aspect) ?? '16:9';
          const size = IMAGE_SIZES.find((x) => x === input.size) ?? '1K';
          const r = await runGeneration(cfg, { kind: 'image', prompt, aspect, size, refs }, () => {});
          blob = r.blob;
          extra = { generated: { provider: r.provider, model: r.model, prompt, kind: 'image', createdAt: Date.now(), ...(useRefs.length ? { refs: useRefs.map((a) => a.name) } : {}), ...(editOf ? { editOf: editOf.name } : {}) } };
        }
        const ext = blob.type.includes('jpeg') ? 'jpg' : 'png';
        const name = `${base}.${ext}`;
        const file = new File([blob], name, { type: blob.type || 'image/png', lastModified: Date.now() });
        const path = `${svg ? 'drawn' : 'generated'}/${uid()}.${ext}`;
        await opfsWrite(path, file);
        const a = await importGenerated(file, path, useApp.getState().currentBinId, { ...extra, meta });
        return text(JSON.stringify({ id: a.id, name: a.name, kind: a.kind, width: a.info.width, height: a.info.height, made: svg ? 'svg' : editOf ? 'edited' : 'generated', ...(useRefs.length && !svg ? { references: useRefs.map((x) => x.name) } : {}) }));
      } catch (e) {
        return text(`그림을 만들지 못했습니다: ${e instanceof Error ? e.message : String(e)}`, true);
      }
    },
  },
  {
    name: 'undo',
    description: '마지막 작업 하나를 되돌린다(에이전트가 한 호출 하나 = 작업 하나).',
    input_schema: { type: 'object', properties: {} },
    async run() {
      const h = ed().history.past;
      if (!h.length) return text('되돌릴 작업이 없습니다.', true);
      const label = h[h.length - 1].label;
      ed().undo();
      return ed().history.past.length < h.length ? text(`되돌림: ${label}`) : text(ed().readOnly ?? '되돌리지 못했습니다.', true);
    },
  },
  {
    name: 'redo',
    description: '되돌린 작업 하나를 다시 한다.',
    input_schema: { type: 'object', properties: {} },
    async run() {
      const n = ed().history.future.length;
      if (!n) return text('다시 할 작업이 없습니다.', true);
      ed().redo();
      return ed().history.future.length < n ? text('다시 함') : text(ed().readOnly ?? '다시 하지 못했습니다.', true);
    },
  },
];

// 직접 그리기(paint_*): 에이전트가 레이어·붓·빛으로 그림을 그린다
EXTRA.push(...PAINT_TOOLS);

/** 다리에 알리는 도구 목록(MCP 형식으로는 다리가 바꾼다) */
export const mcpTools = () => [...toolSchemas(), ...EXTRA.map(({ name, description, input_schema }) => ({ name, description, input_schema }))];

export async function callTool(name: string, input: Record<string, unknown>): Promise<{ content: Content[]; isError?: boolean }> {
  const extra = EXTRA.find((t) => t.name === name);
  if (extra) return extra.run(input);
  if (!toolByName(name)) return text(`모르는 도구: ${name}`, true);
  if (ed().readOnly) return text(ed().readOnly!, true);
  const r = await runCalls([{ name, input }], `에이전트: ${name}`);
  const lines = r.outcomes.map((o) => o.summary);
  const hits = r.outcomes.flatMap((o) => o.hits ?? []);
  if (hits.length) lines.push(JSON.stringify(hits.slice(0, 20)));
  return text(lines.join('\n') || '바뀐 것이 없습니다.', !r.outcomes.length);
}

// ---------- 연결 ----------
let ws: WebSocket | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;

function connect() {
  const { settings } = useMcp.getState();
  if (!settings.enabled || ws) return;
  useMcp.setState({ state: 'connecting' });
  let sock: WebSocket;
  try { sock = new WebSocket(`ws://127.0.0.1:${settings.port}/rea`); } catch { schedule(); return; }
  ws = sock;
  sock.onopen = () => {
    useMcp.setState({ state: 'on' });
    sock.send(JSON.stringify({ type: 'hello', app: 'rea-editor', project: ed().project?.name ?? null, tools: mcpTools() }));
  };
  sock.onmessage = async (ev) => {
    let m: { id: number; type: string; name?: string; input?: Record<string, unknown> };
    try { m = JSON.parse(String(ev.data)); } catch { return; }
    if (m.type !== 'call' || !m.name) return;
    useMcp.setState((s) => ({ calls: s.calls + 1, last: m.name! }));
    try {
      const result = await callTool(m.name, m.input ?? {});
      sock.send(JSON.stringify({ id: m.id, ok: true, result }));
    } catch (e) {
      sock.send(JSON.stringify({ id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) }));
    }
  };
  sock.onclose = () => { if (ws === sock) ws = null; useMcp.setState({ state: useMcp.getState().settings.enabled ? 'error' : 'off' }); schedule(); };
  sock.onerror = () => { /* onclose가 뒤따른다 */ };
}

function schedule() {
  if (retry) clearTimeout(retry);
  if (!useMcp.getState().settings.enabled) return;
  retry = setTimeout(() => { retry = null; connect(); }, 2000);
}

export async function loadMcp() {
  const s = { ...DEFAULT_MCP, ...((await kv.get<Partial<McpSettings>>('mcp')) ?? {}) };
  useMcp.setState({ settings: s });
  if (s.enabled) connect();
}

export async function setMcp(patch: Partial<McpSettings>) {
  const s = { ...useMcp.getState().settings, ...patch };
  useMcp.setState({ settings: s });
  await kv.set('mcp', s);
  if (retry) { clearTimeout(retry); retry = null; }
  ws?.close();
  ws = null;
  if (s.enabled) connect(); else useMcp.setState({ state: 'off' });
}

/** 프로젝트가 바뀌면 다리에 알린다(rea_status 표시용) */
export function notifyProject() {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'status', project: ed().project?.name ?? null }));
}
