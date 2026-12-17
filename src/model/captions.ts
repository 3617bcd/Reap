/**
 * C4~C7 자막: 전사문으로 자막 만들기, 모양 기본값, SRT·VTT 주고받기, 화면에 보일 자막 찾기(순수 함수).
 */
import type { CaptionItem, CaptionStyle, CaptionTrack, Frames, Sequence } from './types';
import type { SeqWord } from './transcript';
import { uid } from './uid';

export const defaultCaptionStyle = (): CaptionStyle => ({
  font: 'Noto Sans KR', size: 54, color: '#ffffff', bold: true,
  bg: '#000000', bgOpacity: 60, outline: 0, outlineColor: '#000000',
  y: 86, maxWidth: 80, highlight: '#ffd400', anim: 'none',
});

/** C6 번역 대상 언어(코드, 이름) */
export const CAPTION_LANGS: [string, string][] = [
  ['ko', '한국어'], ['en', '영어'], ['ja', '일본어'], ['zh', '중국어(간체)'], ['zh-TW', '중국어(번체)'], ['es', '스페인어'],
  ['fr', '프랑스어'], ['de', '독일어'], ['it', '이탈리아어'], ['pt', '포르투갈어'], ['ru', '러시아어'], ['vi', '베트남어'],
  ['th', '태국어'], ['id', '인도네시아어'], ['ms', '말레이어'], ['hi', '힌디어'], ['ar', '아랍어'], ['tr', '튀르키예어'],
  ['nl', '네덜란드어'], ['pl', '폴란드어'], ['sv', '스웨덴어'], ['da', '덴마크어'], ['no', '노르웨이어'], ['fi', '핀란드어'],
  ['cs', '체코어'], ['el', '그리스어'], ['he', '히브리어'], ['uk', '우크라이나어'],
];
export const langName = (code: string) => CAPTION_LANGS.find(([c]) => c === code)?.[1] ?? code;

export interface CaptionOpts {
  /** 한 자막 최대 글자 수(공백 포함) */
  maxChars: number;
  /** 한 자막 최대 길이(초) */
  maxSec: number;
  /** 이 이상 쉬면 새 자막(초) */
  gapSec: number;
}
export const DEFAULT_CAPTION_OPTS: CaptionOpts = { maxChars: 32, maxSec: 6, gapSec: 0.8 };

const ENDS = /[.?!。？！…]["'”’)]*$/;

/**
 * C4 시퀀스 단어로 자막을 만든다. 문장(화자) 바뀜·문장 끝·긴 쉼·글자 수·길이에서 끊는다.
 * 끝은 마지막 단어 끝 + 0.3초(다음 자막 시작을 넘지 않게).
 */
export function captionsFromWords(words: SeqWord[], fps: number, speakers: (n: number) => string, o: CaptionOpts = DEFAULT_CAPTION_OPTS): CaptionItem[] {
  const groups: SeqWord[][] = [];
  let cur: SeqWord[] = [];
  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (prev) {
      const text = [...cur, w].map((x) => x.text).join(' ');
      const split = w.segId !== prev.segId && (w.speaker !== prev.speaker || ENDS.test(prev.text))
        || ENDS.test(prev.text) && text.length > o.maxChars / 2
        || w.start - prev.end > o.gapSec * fps
        || text.length > o.maxChars
        || w.end - cur[0].start > o.maxSec * fps;
      if (split) { groups.push(cur); cur = []; }
    }
    cur.push(w);
  }
  if (cur.length) groups.push(cur);
  const items: CaptionItem[] = groups.map((g) => ({
    id: uid(),
    start: Math.round(g[0].start),
    end: Math.round(g[g.length - 1].end + 0.3 * fps),
    text: g.map((w) => w.text).join(' '),
    words: g.map((w) => ({ text: w.text, start: Math.round(w.start), end: Math.max(Math.round(w.start) + 1, Math.round(w.end)) })),
    speaker: speakers(g[0].speaker),
  }));
  for (let i = 0; i < items.length; i++) {
    const next = items[i + 1];
    if (next && items[i].end > next.start) items[i].end = next.start;
    if (items[i].end <= items[i].start) items[i].end = items[i].start + 1;
  }
  return items;
}

export function newCaptionTrack(name: string, lang: string, items: CaptionItem[], style = defaultCaptionStyle()): CaptionTrack {
  return { id: uid(), name, lang, visible: true, style, items };
}

/** 시각 frame에 보일 자막(트랙 안에서는 겹치지 않게 만든다. 겹치면 늦게 시작한 것) */
export function captionAt(t: CaptionTrack, frame: Frames): CaptionItem | null {
  const xs = t.items;
  let lo = 0;
  let hi = xs.length - 1;
  let hit = -1;
  // 시작 순 정렬 가정: frame 이하에서 시작하는 마지막 항목
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (xs[m].start <= frame) { hit = m; lo = m + 1; } else hi = m - 1;
  }
  for (let i = hit; i >= 0 && i >= hit - 3; i--) if (xs[i].start <= frame && xs[i].end > frame) return xs[i];
  return null;
}

export const sortItems = (items: CaptionItem[]) => [...items].sort((a, b) => a.start - b.start);

/** 보이는 자막 트랙들 */
export const visibleCaptionTracks = (s: Sequence) => (s.captions ?? []).filter((t) => t.visible && t.items.length);

// ---------- C7 SRT·VTT ----------
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
function stamp(frame: number, fps: number, sep: ',' | '.') {
  const ms = Math.round((frame / fps) * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`;
}

/** 자막 줄 나누기: 글자 수가 maxLine을 넘으면 가운데 가까운 띄어쓰기에서 두 줄로 */
export function twoLines(text: string, maxLine = 20): string {
  if (text.length <= maxLine || text.includes('\n')) return text;
  const mid = text.length / 2;
  let best = -1;
  for (let i = 0; i < text.length; i++) if (text[i] === ' ' && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
  return best < 0 ? text : `${text.slice(0, best)}\n${text.slice(best + 1)}`;
}

export function formatSrt(items: CaptionItem[], fps: number): string {
  return sortItems(items).map((it, i) => `${i + 1}\n${stamp(it.start, fps, ',')} --> ${stamp(it.end, fps, ',')}\n${twoLines(it.text)}\n`).join('\n');
}

export function formatVtt(items: CaptionItem[], fps: number): string {
  return `WEBVTT\n\n${sortItems(items).map((it) => `${stamp(it.start, fps, '.')} --> ${stamp(it.end, fps, '.')}\n${twoLines(it.text)}\n`).join('\n')}`;
}

const TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})/;
function parseStamp(s: string): number | null {
  const m = TIME.exec(s);
  if (!m) return null;
  return (Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + Number(m[4].padEnd(3, '0'));
}

/**
 * C7 SRT·VTT 읽기. 번호 줄·VTT 머리·NOTE·STYLE 블록과 태그(<b> 등)는 버린다. 시각은 시퀀스 프레임으로 반올림.
 * 읽을 자막이 없으면 빈 목록.
 */
export function parseSubtitles(text: string, fps: number): CaptionItem[] {
  const blocks = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '').split(/\n\s*\n/);
  const out: CaptionItem[] = [];
  for (const b of blocks) {
    const lines = b.split('\n').filter((l) => l.trim() !== '');
    const ti = lines.findIndex((l) => l.includes('-->'));
    if (ti < 0) continue;
    const [a, z] = lines[ti].split('-->');
    const t0 = parseStamp(a);
    const t1 = parseStamp(z);
    if (t0 === null || t1 === null || t1 <= t0) continue;
    const body = lines.slice(ti + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
    if (!body) continue;
    const start = Math.round((t0 / 1000) * fps);
    out.push({ id: uid(), start, end: Math.max(start + 1, Math.round((t1 / 1000) * fps)), text: body });
  }
  return sortItems(out);
}

/** C6 번역 결과로 같은 시각의 새 트랙(단어 시각은 없으므로 단어 강조는 자막 통째로) */
export function translatedTrack(src: CaptionTrack, lang: string, texts: string[], name: string): CaptionTrack {
  const items = src.items.map((it, i) => ({ id: uid(), start: it.start, end: it.end, text: (texts[i] ?? '').trim() || it.text, speaker: it.speaker }));
  return { id: uid(), name, lang, visible: true, style: { ...src.style }, items };
}
