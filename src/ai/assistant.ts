/**
 * J3 AI 어시스턴트. 앱 명령을 도구로 내보이고(이름·설명·입력 형식), 한 번의 요청을 하나의 명령으로 묶어
 * 명령 버스에 넣는다(되돌리기 한 번이면 요청 전체가 돌아간다).
 * 계획 세우기 두 가지: 이 컴퓨터의 규칙(기본, 키 없음) · Claude 도구 호출(키가 있을 때, OD-3).
 * 같은 도구 목록은 나중에 MCP 도구로 내보일 수 있게 JSON 형식으로 둔다(캡슐 P4).
 */
import type { Asset, AssetAnalysis, Command, LabelColor, Project } from '@/model/types';
import { SEQUENCE_PRESETS, sequenceFromAssets, type SequencePresetId } from '@/model/commands';
import * as an from '@/model/animatic';
import * as ai from '@/model/ai';
import { seqDuration } from '@/model/timeline';
import { searchProject, type SearchHit } from './search';
import { ANTHROPIC_URL } from './providers/translate';

export interface AsstCtx {
  project: Project;
  selectedAssetIds: string[];
  selectedClipIds: string[];
  activeSeqId: string | null;
  playhead: number;
  currentBinId: string | null;
  preset: SequencePresetId;
  sampleRate: number;
  /** 자산의 소리 나는 구간(자산 프레임). 소리가 없으면 null */
  soundingOf: (a: Asset) => Promise<{ from: number; to: number }[] | null>;
  /** 화면 분석(없으면 만든다) */
  analysisOf: (a: Asset) => Promise<AssetAnalysis | null>;
}

export interface ToolCall { name: string; input: Record<string, unknown> }
export interface ToolOutcome { summary: string; cmds?: Command[]; openNewSeq?: boolean; hits?: SearchHit[] }

export interface ToolDef {
  name: string;
  description: string;
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  run: (input: Record<string, unknown>, ctx: AsstCtx) => Promise<ToolOutcome>;
}

const SOURCE = { type: 'string', enum: ['selected', 'bin', 'all'], description: 'selected = 프로젝트 패널에서 고른 자산, bin = 지금 보는 빈, all = 모든 자산' };

function pickAssets(ctx: AsstCtx, source: unknown, kinds: Asset['kind'][] = ['video', 'image', 'audio']): Asset[] {
  const p = ctx.project;
  const sel = ctx.selectedAssetIds.map((id) => p.assets.find((a) => a.id === id)).filter((a): a is Asset => !!a);
  const list = source === 'selected' ? sel : source === 'bin' ? p.assets.filter((a) => a.binId === ctx.currentBinId) : source === 'all' ? p.assets : sel.length ? sel : p.assets.filter((a) => a.binId === ctx.currentBinId);
  return list.filter((a) => kinds.includes(a.kind));
}

function order(list: Asset[], how: unknown): Asset[] {
  const c = [...list];
  if (how === 'name') c.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  else if (how === 'imported') c.sort((a, b) => a.importedAt - b.importedAt);
  else if (how === 'scene') c.sort((a, b) => (ai.binKeyOf(a, 'scene') ?? '~').localeCompare(ai.binKeyOf(b, 'scene') ?? '~', 'ko', { numeric: true }) || a.name.localeCompare(b.name, 'ko', { numeric: true }));
  return c;
}

const COLORS: LabelColor[] = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'pink'];

export const TOOLS: ToolDef[] = [
  {
    name: 'organize_bins',
    description: '프로젝트 자산을 기준(장면·샷·종류·레이블)별 빈으로 정리한다. 장면은 메타데이터 장면 칸 또는 이름(S01·sc2·장면3)에서 읽는다.',
    input_schema: { type: 'object', properties: { by: { type: 'string', enum: ['scene', 'shot', 'kind', 'label'] } }, required: ['by'] },
    async run(input, ctx) {
      const by = (['scene', 'shot', 'kind', 'label'].includes(String(input.by)) ? input.by : 'scene') as ai.BinKey;
      const o = ai.organizeBins(by, null);
      const pv = o.preview(ctx.project);
      const names = Object.entries(pv.bins).sort(([a], [b]) => a.localeCompare(b, 'ko', { numeric: true }));
      if (!names.length) return { summary: '기준에 맞는 자산이 없어 빈을 만들지 않았습니다.' };
      return { summary: `빈 ${names.length}개로 정리: ${names.map(([k, n]) => `${k}(${n})`).join(', ')}${pv.skipped ? ` · 기준이 없는 자산 ${pv.skipped}개는 그대로` : ''}`, cmds: [o.cmd] };
    },
  },
  {
    name: 'add_markers',
    description: '지금 시퀀스에 마커를 단다. playhead = 재생 헤드에 하나, interval = seconds마다, scene_cuts = 클립 안 장면 전환마다, clip_starts = 비디오 클립 시작마다.',
    input_schema: {
      type: 'object',
      properties: { mode: { type: 'string', enum: ['playhead', 'interval', 'scene_cuts', 'clip_starts'] }, seconds: { type: 'number' }, label: { type: 'string' }, color: { type: 'string', enum: COLORS } },
      required: ['mode'],
    },
    async run(input, ctx) {
      const s = ctx.project.sequences.find((x) => x.id === ctx.activeSeqId);
      if (!s) return { summary: '열린 시퀀스가 없어 마커를 달지 못했습니다.' };
      const mode = (['playhead', 'interval', 'scene_cuts', 'clip_starts'].includes(String(input.mode)) ? input.mode : 'playhead') as ai.MarkerMode;
      let p = ctx.project;
      if (mode === 'scene_cuts') {
        // 분석이 없는 자산은 먼저 분석한다(같은 명령에 넣는다)
        const pre: Command[] = [];
        for (const c of s.clips) {
          if (c.source.type !== 'asset') continue;
          const id = c.source.assetId;
          const a = p.assets.find((x) => x.id === id);
          if (!a || a.kind !== 'video' || a.analysis || a.subclip) continue;
          const an = await ctx.analysisOf(a);
          if (an) { const cmd = ai.setAnalysis(a.id, an); pre.push(cmd); p = cmd.run(p); }
        }
        const frames = ai.markerFrames(p, s, mode, { playhead: ctx.playhead });
        if (!frames.length) return { summary: '장면 전환을 찾지 못해 마커를 달지 않았습니다.', cmds: pre };
        return { summary: `장면 전환마다 마커 ${frames.length}개`, cmds: [...pre, ai.addSeqMarkers(s.id, frames, String(input.label ?? '장면 {n}'), (input.color as LabelColor) ?? 'yellow')] };
      }
      const seconds = Number(input.seconds) > 0 ? Number(input.seconds) : 10;
      const frames = ai.markerFrames(p, s, mode, { playhead: ctx.playhead, seconds });
      if (!frames.length) return { summary: '마커를 달 곳이 없습니다(시퀀스가 비어 있습니다).' };
      const what = mode === 'interval' ? `${seconds}초마다` : mode === 'clip_starts' ? '클립 시작마다' : '재생 헤드에';
      return { summary: `${what} 마커 ${frames.length}개`, cmds: [ai.addSeqMarkers(s.id, frames, String(input.label ?? (mode === 'playhead' ? '마커' : '{n}')), (input.color as LabelColor) ?? 'green')] };
    },
  },
  {
    name: 'make_stringout',
    description: '자산을 차례로 이어 붙인 새 시퀀스(스트링아웃, 초벌 이음)를 만든다.',
    input_schema: { type: 'object', properties: { source: SOURCE, order: { type: 'string', enum: ['as_is', 'name', 'scene', 'imported'] }, name: { type: 'string' } } },
    async run(input, ctx) {
      const list = order(pickAssets(ctx, input.source, ['video', 'image']), input.order);
      const use = list.length ? list : order(pickAssets(ctx, input.source, ['audio']), input.order);
      if (!use.length) return { summary: '이어 붙일 자산이 없습니다. 프로젝트 패널에서 클립을 고르고 다시 말해 주세요.' };
      const name = String(input.name ?? `스트링아웃 ${use.length}개`);
      return { summary: `"${name}" 시퀀스: ${use.map((a) => a.name).join(' → ')}`, cmds: [sequenceFromAssets(name, use, ctx.preset, ctx.sampleRate)], openNewSeq: true };
    },
  },
  {
    name: 'rough_cut',
    description: '자산에서 말·소리가 있는 구간만 골라 이어 붙인 러프컷 시퀀스를 만든다(min_silence_sec보다 긴 침묵을 뺀다).',
    input_schema: { type: 'object', properties: { source: SOURCE, min_silence_sec: { type: 'number' }, pad_sec: { type: 'number' }, name: { type: 'string' } } },
    async run(input, ctx) {
      const list = order(pickAssets(ctx, input.source, ['video', 'audio']), 'as_is');
      if (!list.length) return { summary: '러프컷을 만들 자산이 없습니다. 프로젝트 패널에서 클립을 고르고 다시 말해 주세요.' };
      const minGapSec = Number(input.min_silence_sec) > 0 ? Number(input.min_silence_sec) : 1;
      const padSec = Number(input.pad_sec) >= 0 && input.pad_sec !== undefined ? Number(input.pad_sec) : 0.15;
      const parts: { asset: Asset; from: number; to: number }[] = [];
      let cutSec = 0;
      for (const a of list) {
        const tb = a.info.timebase;
        const lo = a.subclip?.inFrame ?? 0;
        const hi = a.subclip ? a.subclip.outFrame + 1 : a.info.durationFrames;
        const snd = await ctx.soundingOf(a);
        if (!snd) { parts.push({ asset: a, from: lo, to: hi }); continue; }
        const rs = ai.roughRanges(snd.map((r) => ({ from: Math.max(lo, r.from), to: Math.min(hi, r.to) })).filter((r) => r.to > r.from), hi, Math.round(minGapSec * tb), Math.round(padSec * tb));
        const kept = rs.reduce((s, r) => s + r.to - r.from, 0);
        cutSec += (hi - lo - kept) / tb;
        for (const r of rs) parts.push({ asset: a, ...r });
      }
      if (!parts.length) return { summary: '소리가 있는 구간을 찾지 못했습니다.' };
      const name = String(input.name ?? '러프컷');
      return { summary: `"${name}" 시퀀스: 구간 ${parts.length}개, 침묵 ${cutSec.toFixed(1)}초 뺌`, cmds: [ai.sequenceFromRanges(name, parts, ctx.preset, ctx.sampleRate)], openNewSeq: true };
    },
  },
  {
    name: 'find_media',
    description: '자연어로 자산·구간을 찾는다(이름·메타데이터·대사·화면 색·밝기·움직임). 프로젝트는 바꾸지 않는다.',
    input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    async run(input, ctx) {
      const q = String(input.query ?? '').trim();
      const hits = searchProject(ctx.project, q, 20);
      return { summary: hits.length ? `"${q}" ${hits.length}곳 찾음` : `"${q}"에 맞는 곳을 찾지 못했습니다.`, hits };
    },
  },
  {
    name: 'split_scenes',
    description: '장면 전환을 찾아 고른 타임라인 클립을 자르거나(cut), 고른 자산을 장면별 서브클립(subclips)·마커(markers)로 만든다.',
    input_schema: { type: 'object', properties: { mode: { type: 'string', enum: ['cut', 'subclips', 'markers'] } }, required: ['mode'] },
    async run(input, ctx) {
      const mode = ['cut', 'subclips', 'markers'].includes(String(input.mode)) ? String(input.mode) : 'cut';
      const p0 = ctx.project;
      const cmds: Command[] = [];
      const cuts = new Map<string, number[]>();
      const need: Asset[] = [];
      if (mode === 'cut') {
        const s = p0.sequences.find((x) => x.id === ctx.activeSeqId);
        if (!s || !ctx.selectedClipIds.length) return { summary: '타임라인에서 자를 클립을 고르고 다시 말해 주세요.' };
        for (const id of ctx.selectedClipIds) {
          const c = s.clips.find((x) => x.id === id);
          if (c?.source.type === 'asset') { const aid = c.source.assetId; const a = p0.assets.find((x) => x.id === aid); if (a?.kind === 'video' && !need.includes(a)) need.push(a); }
        }
      } else need.push(...pickAssets(ctx, 'selected', ['video']));
      if (!need.length) return { summary: '장면을 찾을 영상이 없습니다.' };
      for (const a of need) {
        const an = a.analysis ?? await ctx.analysisOf(a);
        if (!an) continue;
        if (!a.analysis) cmds.push(ai.setAnalysis(a.id, an));
        cuts.set(a.id, an.cuts);
      }
      const total = [...cuts.values()].reduce((s, c) => s + c.length, 0);
      if (mode === 'cut') cmds.push(ai.splitClipsAtCuts(ctx.activeSeqId!, ctx.selectedClipIds, (id) => cuts.get(id)));
      else for (const a of need) { const c = cuts.get(a.id) ?? []; cmds.push(mode === 'subclips' ? ai.subclipsFromCuts(a, c) : ai.markersFromCuts(a.id, c)); }
      return { summary: `장면 전환 ${total}곳 → ${mode === 'cut' ? '클립 자르기' : mode === 'subclips' ? '서브클립' : '마커'}`, cmds };
    },
  },  // ---------- P4 (d) 애니메틱: 컨셉아트 → 컷 타이밍 → 생성 클립으로 바꾸기 ----------
  {
    name: 'make_animatic',
    description: '그림(컨셉아트·스토리보드)을 컷 길이만큼 이어 새 애니메틱 시퀀스를 만든다. shots를 주면 샷마다 그림·길이(초)·이름·화면 아래 설명·생성용 글(prompt)을 정하고, 없으면 source의 그림을 seconds씩 잇는다. 정하지 않은 샷 이름·설명·생성용 글은 그림 자산 정보(샷·설명·메모, create_image의 shot·caption·prompt)에서 가져온다. 샷 시작마다 마커가 생긴다.',
    input_schema: {
      type: 'object',
      properties: {
        shots: {
          type: 'array',
          items: { type: 'object', properties: { asset: { type: 'string', description: '그림 자산 이름 또는 id' }, seconds: { type: 'number' }, name: { type: 'string' }, caption: { type: 'string' }, prompt: { type: 'string' } }, required: ['asset'] },
        },
        source: SOURCE,
        seconds: { type: 'number', description: '샷 하나의 기본 길이(초, 기본 3)' },
        name: { type: 'string' },
      },
    },
    async run(input, ctx) {
      const byKey = (k: unknown) => ctx.project.assets.find((a) => a.id === k || a.name === k || a.name.replace(/\.[^.]+$/, '') === k);
      const seconds = Number(input.seconds) > 0 ? Number(input.seconds) : 3;
      // 자산 정보(샷·설명·메모) = 샷 이름·화면 글·생성용 글 기본값(메뉴 대화상자와 같음). shots에 준 값이 이긴다
      const fromMeta = (a: { meta: { shot: string; description: string; note: string } }) => ({ name: a.meta.shot || undefined, caption: a.meta.description || undefined, prompt: a.meta.note || undefined });
      const raw = Array.isArray(input.shots) ? (input.shots as Record<string, unknown>[]) : null;
      const specs: an.ShotSpec[] = raw
        ? raw.flatMap((x) => { const a = byKey(x.asset); return a && a.kind === 'image' ? [{ ...fromMeta(a), assetId: a.id, seconds: Number(x.seconds) > 0 ? Number(x.seconds) : seconds, ...(x.name ? { name: String(x.name) } : {}), ...(x.caption ? { caption: String(x.caption) } : {}), ...(x.prompt ? { prompt: String(x.prompt) } : {}) }] : []; })
        : order(pickAssets(ctx, input.source, ['image']), 'as_is').map((a) => ({ ...fromMeta(a), assetId: a.id, seconds }));
      const missing = raw ? raw.filter((x) => { const a = byKey(x.asset); return !a || a.kind !== 'image'; }).map((x) => String(x.asset)) : [];
      if (!specs.length) return { summary: `애니메틱에 놓을 그림이 없습니다${missing.length ? `(찾지 못함: ${missing.join(', ')})` : '. 프로젝트 패널에서 그림을 고르세요'}.` };
      const pr = SEQUENCE_PRESETS[ctx.preset];
      const name = String(input.name ?? `애니메틱 ${specs.length}샷`);
      const { cmd } = an.makeAnimatic(specs, { name, fps: pr.fps, width: pr.width, height: pr.height, sampleRate: ctx.sampleRate, defaultSeconds: seconds });
      const total = specs.reduce((n, x) => n + (x.seconds ?? seconds), 0);
      return { summary: `"${name}": 샷 ${specs.length}개 · ${Math.round(total * 10) / 10}초${missing.length ? ` · 찾지 못한 그림: ${missing.join(', ')}` : ''}`, cmds: [cmd], openNewSeq: true };
    },
  },
  {
    name: 'list_shots',
    description: '지금 시퀀스(또는 sequence 이름·id)의 애니메틱 샷 목록: 이름·시작·길이(초)·상태(board = 그림, generated = 바꿈)·생성용 글·자산.',
    input_schema: { type: 'object', properties: { sequence: { type: 'string' } } },
    async run(input, ctx) {
      const s = ctx.project.sequences.find((x) => x.id === input.sequence || x.name === input.sequence) ?? ctx.project.sequences.find((x) => x.id === ctx.activeSeqId);
      if (!s) return { summary: '시퀀스가 없습니다.' };
      const names = new Map(ctx.project.assets.map((a) => [a.id, a.name]));
      const rows = an.listShots(s).map((r, i) => ({ no: i + 1, id: r.id, name: r.name, start: r.start, seconds: Math.round((r.duration / s.fps) * 100) / 100, status: r.status, prompt: r.prompt, assets: r.assetIds.map((id) => names.get(id) ?? id) }));
      if (!rows.length) return { summary: `"${s.name}"에는 애니메틱 샷이 없습니다.` };
      return { summary: JSON.stringify({ sequence: s.name, fps: s.fps, shots: rows }) };
    },
  },
  {
    name: 'replace_shot',
    description: '애니메틱 샷 자리(shot = 이름·번호·id)를 자산(asset = 생성 영상·촬영본·새 그림의 이름 또는 id)으로 바꾼다. 컷 시작·길이는 그대로, 긴 영상은 잘리고 짧으면 남은 자리에 보드 그림이 이어진다.',
    input_schema: { type: 'object', properties: { shot: { type: 'string' }, asset: { type: 'string' }, sequence: { type: 'string' } }, required: ['shot', 'asset'] },
    async run(input, ctx) {
      const s = ctx.project.sequences.find((x) => x.id === input.sequence || x.name === input.sequence) ?? ctx.project.sequences.find((x) => x.id === ctx.activeSeqId);
      const a = ctx.project.assets.find((x) => x.id === input.asset || x.name === input.asset || x.name.replace(/\.[^.]+$/, '') === input.asset);
      if (!s) return { summary: '시퀀스가 없습니다.' };
      if (!a) return { summary: `자산을 찾지 못했습니다: ${String(input.asset)}` };
      const r = an.planReplace(ctx.project, s.id, String(input.shot), a);
      return r.cmd ? { summary: r.message, cmds: [r.cmd] } : { summary: r.message };
    },
  },
];

export const toolByName = (n: string) => TOOLS.find((t) => t.name === n);

/** 도구 설명(MCP·Claude 도구 형식) */
export const toolSchemas = () => TOOLS.map(({ name, description, input_schema }) => ({ name, description, input_schema }));

// ---------- 계획: 이 컴퓨터의 규칙 ----------

const num = (s: string) => {
  const m = s.match(/(\d+(?:\.\d+)?)\s*(초|분|s\b|sec|min)/i);
  if (!m) return undefined;
  return Number(m[1]) * (/분|min/i.test(m[2]) ? 60 : 1);
};
const quoted = (s: string) => s.match(/["“”'‘’\u300C]([^"“”'‘’\u300D]+)["“”'‘’\u300D]/)?.[1];

/** 규칙으로 요청을 도구 호출로 바꾼다. 알아듣지 못하면 빈 배열 */
export function planLocal(text: string): ToolCall[] {
  const t = text.trim();
  const out: ToolCall[] = [];
  const source = /(고른|선택|선택한|골라 둔)/.test(t) ? 'selected' : /(모든|전부|전체)/.test(t) ? 'all' : /(빈|폴더)\s*(안|의|에)/.test(t) ? 'bin' : undefined;
  const sel = source ? { source } : {};
  if (/빈|폴더|bin/i.test(t) && /(정리|나눠|나누|분류|모아|organize)/i.test(t)) {
    const by = /(샷|shot|앵글)/i.test(t) ? 'shot' : /(종류|유형|형식|kind)/i.test(t) ? 'kind' : /(레이블|라벨|색깔별|label)/i.test(t) ? 'label' : 'scene';
    out.push({ name: 'organize_bins', input: { by } });
  }
  if (/스트링\s*아웃|stringout|이어\s*붙|줄줄이|차례로\s*붙/i.test(t)) out.push({ name: 'make_stringout', input: { ...sel, order: /이름\s*(순|차례)/.test(t) ? 'name' : /장면\s*(순|차례)/.test(t) ? 'scene' : /가져온\s*(순|차례)/.test(t) ? 'imported' : 'as_is', ...(quoted(t) ? { name: quoted(t) } : {}) } });
  else if (/애니메틱|animatic|스토리보드\s*(영상|시퀀스)/i.test(t)) out.push({ name: 'make_animatic', input: { ...sel, ...(num(t) ? { seconds: num(t) } : {}), ...(quoted(t) ? { name: quoted(t) } : {}) } });
  else if (/러프\s*컷|rough\s*cut|초벌\s*편집|가편/i.test(t)) out.push({ name: 'rough_cut', input: { ...sel, ...(num(t) ? { min_silence_sec: num(t) } : {}), ...(quoted(t) ? { name: quoted(t) } : {}) } });
  if (/마커|marker/i.test(t) && /(달|추가|넣|찍|표시|add)/i.test(t)) {
    const label = quoted(t);
    const color = /빨간|빨강/.test(t) ? 'red' : /파란|파랑/.test(t) ? 'blue' : /노란|노랑/.test(t) ? 'yellow' : undefined;
    const extra = { ...(label ? { label } : {}), ...(color ? { color } : {}) };
    if (/(마다|간격|every)/i.test(t) && num(t)) out.push({ name: 'add_markers', input: { mode: 'interval', seconds: num(t), ...extra } });
    else if (/(장면|컷|씬)/.test(t)) out.push({ name: 'add_markers', input: { mode: 'scene_cuts', ...extra } });
    else if (/클립/.test(t)) out.push({ name: 'add_markers', input: { mode: 'clip_starts', ...extra } });
    else out.push({ name: 'add_markers', input: { mode: 'playhead', ...extra } });
  } else if (/(장면|씬|컷)\s*(전환|바뀌는|마다)?/.test(t) && /(자르|잘라|나눠|나누|분할|서브\s*클립|split)/i.test(t) && !out.some((c) => c.name === 'organize_bins')) {
    out.push({ name: 'split_scenes', input: { mode: /서브\s*클립/.test(t) ? 'subclips' : 'cut' } });
  }
  if (!out.length && /(찾아|검색|어디|보여|find|search)/i.test(t)) {
    const q = t.replace(/(을|를)?\s*(찾아\s*줘|찾아|검색해\s*줘|검색|보여\s*줘|보여|어디\s*있어\??|어디야\??)/g, ' ').trim();
    if (q) out.push({ name: 'find_media', input: { query: q } });
  }
  return out;
}

export const LOCAL_EXAMPLES = [
  '장면별로 빈 정리해줘',
  '선택한 클립으로 스트링아웃 만들어줘',
  '고른 그림으로 애니메틱 만들어줘 (샷마다 2초)',
  '고른 클립으로 러프컷 만들어줘 (1초 넘는 침묵 빼기)',
  '10초마다 마커 달아줘',
  '장면 전환마다 마커 추가',
  '고른 클립을 장면 전환에서 잘라줘',
  '파란 화면 찾아줘',
];

// ---------- 계획: Claude 도구 호출 ----------

export interface ClaudeCfg { apiKey: string; model: string }

function contextText(ctx: AsstCtx): string {
  const p = ctx.project;
  const bin = (id: string | null) => (id ? p.bins.find((b) => b.id === id)?.name ?? '?' : '(맨 위)');
  const lines = [
    `프로젝트 "${p.name}": 자산 ${p.assets.length}개, 빈 ${p.bins.length}개, 시퀀스 ${p.sequences.length}개.`,
    `지금 보는 빈: ${bin(ctx.currentBinId)}. 고른 자산: ${ctx.selectedAssetIds.map((id) => p.assets.find((a) => a.id === id)?.name).filter(Boolean).join(', ') || '없음'}.`,
    `열린 시퀀스: ${p.sequences.find((s) => s.id === ctx.activeSeqId)?.name ?? '없음'}${ctx.activeSeqId ? ` (길이 ${seqDuration(p.sequences.find((s) => s.id === ctx.activeSeqId)!)}프레임, 고른 클립 ${ctx.selectedClipIds.length}개)` : ''}.`,
    '자산 목록(이름 | 종류 | 빈 | 장면 칸 | 길이 초):',
    ...p.assets.slice(0, 200).map((a) => `- ${a.name} | ${a.kind} | ${bin(a.binId)} | ${a.meta.scene || '-'} | ${a.info.durationSec.toFixed(1)}`),
  ];
  return lines.join('\n');
}

/** Claude에게 도구 목록과 프로젝트 요약을 주고 도구 호출을 받는다(한 번 왕복, 실행은 이 앱이 한다) */
export async function planWithClaude(text: string, ctx: AsstCtx, cfg: ClaudeCfg, signal?: AbortSignal): Promise<{ calls: ToolCall[]; reply: string }> {
  const res = await fetch(ANTHROPIC_URL, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: 1500,
      system: '너는 영상 편집기 안의 도우미다. 사용자의 요청을 주어진 도구 호출로 바꾼다. 필요한 도구를 모두 한 번에 부르고, 짧은 한국어로 무엇을 할지 한 문장 말한다. 도구로 할 수 없으면 도구를 부르지 말고 이유를 말한다.\n\n' + contextText(ctx),
      tools: toolSchemas(),
      messages: [{ role: 'user', content: text }],
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`어시스턴트 요청이 실패했습니다(${res.status}). ${body.slice(0, 200)}`);
  }
  const j = await res.json() as { content?: ({ type: 'text'; text: string } | { type: 'tool_use'; name: string; input: Record<string, unknown> })[] };
  const calls: ToolCall[] = [];
  let reply = '';
  for (const c of j.content ?? []) {
    if (c.type === 'text') reply += c.text;
    else if (c.type === 'tool_use' && toolByName(c.name)) calls.push({ name: c.name, input: c.input ?? {} });
  }
  return { calls, reply: reply.trim() };
}

/** 도구 호출을 차례로 준비하고 한 명령으로 묶는다(앞 도구의 결과를 뒤 도구가 보도록 미리 적용해 본다) */
export async function prepare(calls: ToolCall[], ctx: AsstCtx, label: string): Promise<{ cmd: Command | null; outcomes: (ToolOutcome & { tool: string })[] }> {
  const outcomes: (ToolOutcome & { tool: string })[] = [];
  const cmds: Command[] = [];
  let p = ctx.project;
  for (const call of calls) {
    const t = toolByName(call.name);
    if (!t) continue;
    const o = await t.run(call.input, { ...ctx, project: p });
    outcomes.push({ ...o, tool: call.name });
    for (const c of o.cmds ?? []) { cmds.push(c); p = c.run(p); }
  }
  if (!cmds.length) return { cmd: null, outcomes };
  return { cmd: { label: `어시스턴트: ${label.slice(0, 40)}`, run: (q) => cmds.reduce((acc, c) => c.run(acc), q) }, outcomes };
}
