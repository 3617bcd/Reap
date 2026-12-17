/**
 * I2 검토 공유(OD-2 로컬 실행, 서버 없음). 편집기는 검토 묶음(.rea-review.json: 시퀀스 이름·fps·시작 프레임)을 내주고,
 * 검토자는 같은 앱의 /review 페이지에서 내보낸 영상과 묶음을 열어 타임코드 댓글을 단 뒤 같은 형식으로 돌려준다.
 * 편집기는 댓글을 시퀀스 마커로 가져온다(명령 하나, 같은 댓글은 다시 넣지 않는다). 순수 함수.
 * 글 형식(한 줄에 "타임코드 [이름:] 댓글")과 CSV(타임코드·이름·댓글)도 읽는다.
 */
import type { Command, LabelColor, Marker, Project, Sequence } from './types';
import { uid } from './uid';
import { framesToTimecode, parseTimecode } from './time';

export interface ReviewComment {
  id: string;
  /** 영상 처음부터 센 프레임(묶음 fps 기준) */
  frame: number;
  author: string;
  text: string;
  color?: LabelColor;
  createdAt: number;
}

export interface ReviewPackage {
  format: 'rea-review';
  version: 1;
  title: string;
  fps: number;
  /** 영상 0초가 시퀀스의 몇 프레임인가(내보낸 구간의 시작) */
  startFrame: number;
  sequenceId?: string;
  projectId?: string;
  durationFrames?: number;
  comments: ReviewComment[];
}

export function makePackage(p: Project, s: Sequence): ReviewPackage {
  const from = s.inFrame ?? 0;
  const dur = Math.max(0, ...s.clips.map((c) => c.start + c.duration));
  const to = s.outFrame !== undefined ? s.outFrame + 1 : dur;
  return {
    format: 'rea-review', version: 1, title: `${p.name} / ${s.name}`, fps: s.fps, startFrame: from,
    sequenceId: s.id, projectId: p.id, durationFrames: Math.max(0, to - from), comments: [],
  };
}

export interface ParsedReview {
  pkg: Omit<ReviewPackage, 'comments'> | null;
  comments: ReviewComment[];
  /** 읽지 못한 줄 수(글·CSV) */
  skipped: number;
}

/** "1:23" = 분:초, "1:23:10" = 시:분:초, "00:01:23:10" = 시:분:초:프레임, "1.5" = 초 */
function looseTc(t: string, fps: number): number | null {
  const s = t.trim().replace(/;/g, ':');
  if (/^\d+(\.\d+)?s?$/.test(s)) return Math.round(parseFloat(s) * fps);
  const parts = s.split(':');
  if (parts.length === 4) return parseTimecode(s, fps);
  if (parts.length === 2 || parts.length === 3) {
    if (!parts.every((x) => /^\d+(\.\d+)?$/.test(x))) return null;
    const n = parts.map(Number);
    const sec = parts.length === 2 ? n[0] * 60 + n[1] : n[0] * 3600 + n[1] * 60 + n[2];
    return Math.round(sec * fps);
  }
  return null;
}

const TC_RE = /^\s*\[?((?:\d+[:;])*\d+(?:\.\d+)?s?)\]?\s*[-\u2013,]?\s*(.*)$/;

function parseLine(line: string, fps: number): ReviewComment | null {
  const m = line.match(TC_RE);
  if (!m || !/[:;]|s$|\./.test(m[1])) return null;
  const frame = looseTc(m[1], fps);
  if (frame === null || !m[2].trim()) return null;
  // "이름: 댓글"(이름은 20자까지, 공백 하나쯤은 허용)
  const who = m[2].match(/^([^:：]{1,20}?)\s*[:：]\s+(.+)$/);
  return { id: uid(), frame, author: who ? who[1].trim() : '', text: (who ? who[2] : m[2]).trim(), createdAt: Date.now() };
}

function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/** 파일 내용을 읽는다. fps = 글·CSV에 fps 정보가 없을 때 쓸 값(대상 시퀀스 fps) */
export function parseReview(text: string, fps: number): ParsedReview | string {
  const t = text.replace(/^﻿/, '');
  if (/^\s*\{/.test(t)) {
    let data: Partial<ReviewPackage>;
    try { data = JSON.parse(t); } catch { return 'JSON을 읽지 못했습니다.'; }
    if (data?.format !== 'rea-review' || !Number.isFinite(data.fps)) return '검토 묶음(.rea-review.json) 형식이 아닙니다.';
    const { comments = [], ...pkg } = data as ReviewPackage;
    const ok = comments.filter((c) => Number.isFinite(c?.frame) && typeof c.text === 'string' && c.text.trim());
    return { pkg: { ...pkg, startFrame: pkg.startFrame ?? 0 }, comments: ok.map((c) => ({ ...c, author: c.author ?? '', id: c.id ?? uid() })), skipped: comments.length - ok.length };
  }
  const lines = t.split(/\r?\n/).filter((l) => l.trim());
  const comments: ReviewComment[] = [];
  let skipped = 0;
  const head = lines[0] ? splitCsv(lines[0]).map((x) => x.toLowerCase()) : [];
  const col = (...names: string[]) => head.findIndex((h) => names.some((n) => h.includes(n)));
  const tcCol = col('timecode', '타임코드', 'time', '시간');
  const textCol = col('comment', '댓글', 'note', '내용');
  if (lines.length && tcCol >= 0 && textCol >= 0) {
    const whoCol = col('author', 'name', '이름', '작성자');
    for (const l of lines.slice(1)) {
      const r = splitCsv(l);
      const frame = looseTc(r[tcCol] ?? '', fps);
      const body = (r[textCol] ?? '').trim();
      if (frame === null || !body) { skipped++; continue; }
      comments.push({ id: uid(), frame, author: whoCol >= 0 ? r[whoCol] ?? '' : '', text: body, createdAt: Date.now() });
    }
    return { pkg: null, comments, skipped };
  }
  for (const l of lines) {
    const c = parseLine(l, fps);
    if (c) comments.push(c); else skipped++;
  }
  return { pkg: null, comments, skipped };
}

export interface MarkerPlan { frame: number; marker: Marker; duplicate: boolean }

/** 댓글 → 시퀀스 마커 계획. fps가 다르면 시간으로 바꿔 맞추고 시작 프레임을 더한다 */
export function planMarkers(seq: Sequence, parsed: ParsedReview, opts: { offset?: number; color?: LabelColor } = {}): MarkerPlan[] {
  const srcFps = parsed.pkg?.fps ?? seq.fps;
  const offset = opts.offset ?? parsed.pkg?.startFrame ?? 0;
  const have = new Set((seq.markers ?? []).map((m) => `${m.frame}|${m.note}`));
  const seen = new Set<string>();
  return [...parsed.comments].sort((a, b) => a.frame - b.frame).map((c) => {
    const frame = Math.max(0, Math.round((c.frame * seq.fps) / srcFps) + offset);
    const key = `${frame}|${c.text}`;
    const duplicate = have.has(key) || seen.has(key);
    seen.add(key);
    return { frame, duplicate, marker: { id: uid(), frame, durationFrames: 0, color: c.color ?? opts.color ?? 'yellow', label: c.author, note: c.text } };
  });
}

export function importMarkers(seqId: string, plan: MarkerPlan[]): Command {
  const add = plan.filter((x) => !x.duplicate).map((x) => x.marker);
  return {
    label: `검토 댓글 ${add.length}개 가져오기`,
    run: (p) => (add.length ? {
      ...p, updatedAt: Date.now(),
      sequences: p.sequences.map((s) => (s.id === seqId ? { ...s, markers: [...(s.markers ?? []), ...add].sort((a, b) => a.frame - b.frame) } : s)),
    } : p),
  };
}

/** 마커 → 글 형식 한 줄(검토 댓글을 다시 내보낼 때 · 표시) */
export const commentLine = (c: Pick<ReviewComment, 'frame' | 'author' | 'text'>, fps: number) =>
  `${framesToTimecode(c.frame, fps)} ${c.author ? `${c.author}: ` : ''}${c.text}`;
