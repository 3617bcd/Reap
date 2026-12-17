/**
 * A10 자연어 미디어 검색(로컬). 모델 없이 세 갈래를 합친다.
 * 1) 글: 자산 이름·파일 이름·메타데이터·빈 이름·마커 글 2) 대사: 전사문 단어(시각 포함)
 * 3) 화면: 화면 분석 표본(넓게 차지한 색·밝기·움직임). 사물·장소·카메라 각도는 알아보지 못한다(△).
 * 질의 낱말 사이는 "모두 만족"을 먼저, 일부만 맞는 자산은 아래에 둔다.
 */
import type { Asset, MediaKind, Project } from '@/model/types';
import { TR_RATE, transcriptOf } from '@/model/transcript';

export type VisualTerm =
  | { type: 'color'; color: string; word: string }
  | { type: 'bright'; word: string }
  | { type: 'dark'; word: string }
  | { type: 'moving'; word: string }
  | { type: 'still'; word: string };

export interface ParsedQuery {
  visual: VisualTerm[];
  kinds: MediaKind[];
  words: string[];
  phrase?: string;
}

const COLOR_WORDS: Record<string, string[]> = {
  red: ['빨강', '빨간', '붉은', '빨갛', '적색', '레드', 'red'],
  orange: ['주황', '오렌지', 'orange'],
  yellow: ['노랑', '노란', '노랗', '황색', '옐로', 'yellow'],
  green: ['초록', '녹색', '푸릇', '그린', 'green'],
  cyan: ['청록', '하늘색', '민트', 'cyan'],
  blue: ['파랑', '파란', '푸른', '파랗', '청색', '블루', 'blue'],
  purple: ['보라', '자주', '퍼플', 'purple', 'violet'],
  pink: ['분홍', '핑크', 'pink'],
  white: ['흰', '하얀', '하양', '하얗', '흰색', '화이트', 'white'],
  black: ['검은', '까만', '검정', '까맣', '블랙', 'black'],
  gray: ['회색', '잿빛', '그레이', 'gray', 'grey'],
};
export const COLOR_LABEL: Record<string, string> = {
  red: '빨강', orange: '주황', yellow: '노랑', green: '초록', cyan: '청록', blue: '파랑', purple: '보라', pink: '분홍', white: '흰색', black: '검정', gray: '회색',
};
const BRIGHT = ['밝은', '환한', '낮', '대낮', '밝게', 'bright', 'day', 'daytime'];
const DARK = ['어두운', '깜깜', '컴컴', '밤', '야간', '어둡게', 'dark', 'night'];
const MOVING = ['움직이는', '움직임', '빠른', '역동', '동적', '흔들리는', '팬', 'moving', 'motion', 'action', 'fast'];
const STILL = ['정지', '고정', '멈춘', '가만히', '정적', '조용한화면', 'still', 'static'];
const KIND_WORDS: Record<MediaKind, string[]> = {
  video: ['영상', '동영상', '비디오', 'video', 'clip'],
  audio: ['소리', '오디오', '음악', '음성', '녹음', 'audio', 'sound', 'music'],
  image: ['사진', '이미지', '그림', '스틸', 'image', 'photo', 'picture'],
};
const STOP = new Set([
  '장면', '클립', '찾아줘', '찾아', '찾기', '보여줘', '보여', '나오는', '나온', '있는', '하는', '곳', '부분', '것', '모두', '전부', '좀', '줘',
  '중', '중에', '중에서', '쪽', '색', '색깔', '말하는', '대사', '대사가', '화면', 'the', 'a', 'an', 'with', 'of', 'in', 'show', 'find', 'me', 'scene', 'scenes',
]);
const PARTICLES = ['에서는', '에서', '으로', '이랑', '하고', '처럼', '까지', '부터', '에게', '이라는', '라는', '이', '가', '은', '는', '을', '를', '에', '의', '와', '과', '로', '도', '만', '색'];

export function stripParticle(w: string): string {
  for (const p of PARTICLES) if (w.length > p.length + 1 && w.endsWith(p)) return w.slice(0, -p.length);
  return w;
}

const startsAny = (w: string, list: string[]) => list.some((x) => w === x || (x.length >= 2 && w.startsWith(x)));

export function parseQuery(q: string): ParsedQuery {
  const out: ParsedQuery = { visual: [], kinds: [], words: [] };
  const quoted = q.match(/["“”']([^"“”']+)["“”']/);
  if (quoted) out.phrase = quoted[1].trim();
  const rest = (quoted ? q.replace(quoted[0], ' ') : q).toLowerCase();
  for (const raw of rest.split(/[\s,.!?·]+/).filter(Boolean)) {
    const w = raw.trim();
    if (!w) continue;
    const color = Object.entries(COLOR_WORDS).find(([, list]) => startsAny(w, list));
    if (color) { out.visual.push({ type: 'color', color: color[0], word: w }); continue; }
    if (startsAny(w, BRIGHT) || /^(밝|환하)/.test(w)) { out.visual.push({ type: 'bright', word: w }); continue; }
    if (startsAny(w, DARK) || /^(어둡|어두|깜깜|컴컴)/.test(w)) { out.visual.push({ type: 'dark', word: w }); continue; }
    if (startsAny(w, MOVING) || /^움직/.test(w)) { out.visual.push({ type: 'moving', word: w }); continue; }
    if (startsAny(w, STILL)) { out.visual.push({ type: 'still', word: w }); continue; }
    const kind = (Object.keys(KIND_WORDS) as MediaKind[]).find((k) => KIND_WORDS[k].includes(stripParticle(w)));
    if (kind) { if (!out.kinds.includes(kind)) out.kinds.push(kind); continue; }
    if (STOP.has(w)) continue;
    const s = stripParticle(w);
    if (STOP.has(s) || s.length < 1) continue;
    out.words.push(s);
  }
  return out;
}

export interface SearchHit {
  assetId: string;
  /** 자산 프레임 구간 [from, to) */
  from: number;
  to: number;
  score: number;
  /** 맞은 이유(화면에 보인다) */
  why: string[];
  /** 대사로 맞았으면 그 문장 */
  quote?: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[\s.,?!…"'“”()[\]]/g, '');

/** 판정 기준(완료 기준 테스트와 같은 값) */
export const MOVING_MIN = 5;
export const STILL_MAX = 1.2;
export const BRIGHT_MIN = 165;
export const DARK_MAX = 70;
export const COLOR_MIN = 0.2;

function sampleOk(t: VisualTerm, s: { b: number; m: number; c: Record<string, number> }): number {
  switch (t.type) {
    case 'color': return (s.c[t.color] ?? 0) >= COLOR_MIN ? s.c[t.color] : 0;
    case 'bright': return s.b >= BRIGHT_MIN ? 0.5 + (s.b - BRIGHT_MIN) / 180 : 0;
    case 'dark': return s.b <= DARK_MAX ? 0.5 + (DARK_MAX - s.b) / 140 : 0;
    case 'moving': return s.m >= MOVING_MIN ? Math.min(1, 0.5 + s.m / 40) : 0;
    case 'still': return s.m <= STILL_MAX ? 0.8 : 0;
  }
}

const termLabel = (t: VisualTerm) =>
  t.type === 'color' ? `${COLOR_LABEL[t.color]} 화면` : t.type === 'bright' ? '밝은 화면' : t.type === 'dark' ? '어두운 화면' : t.type === 'moving' ? '움직임 많음' : '움직임 없음';

/** 화면 표본 중 모든 화면 조건을 만족하는 구간(이어진 표본끼리 묶음) */
function visualRuns(a: Asset, terms: VisualTerm[]): { from: number; to: number; score: number }[] {
  const an = a.analysis;
  if (!an || !terms.length) return [];
  const half = Math.max(1, Math.round(an.timebase / 2));
  const runs: { from: number; to: number; score: number; n: number }[] = [];
  for (let i = 0; i < an.samples.length; i++) {
    const s = an.samples[i];
    let sc = 0;
    let ok = true;
    for (const t of terms) {
      const v = sampleOk(t, s);
      if (!v) { ok = false; break; }
      sc += v;
    }
    if (!ok) continue;
    const end = a.kind === 'image' ? a.info.durationFrames : Math.min(an.frames, s.f + half);
    const last = runs[runs.length - 1];
    if (last && s.f <= last.to + 1) { last.to = Math.max(last.to, end); last.score += sc; last.n++; }
    else runs.push({ from: s.f, to: end, score: sc, n: 1 });
  }
  // 조건이 얼마나 강한가(평균)가 먼저, 길이는 거의 같을 때만 가른다
  return runs.map((r) => ({ from: r.from, to: r.to, score: r.score / r.n + 0.05 * Math.min(1, r.n / 6) }));
}

/** 이름·메타데이터·빈·마커 글 */
function textFields(p: Project, a: Asset): string[] {
  const bin = p.bins.find((b) => b.id === a.binId);
  return [a.name, a.fileName, a.relPath ?? '', bin?.name ?? '', a.meta.description, a.meta.scene, a.meta.shot, a.meta.note, ...Object.values(a.meta.custom),
    ...a.markers.flatMap((m) => [m.label, m.note]), a.generated?.prompt ?? ''].filter(Boolean);
}

export function searchProject(p: Project, q: string, limit = 50): SearchHit[] {
  const pq = parseQuery(q);
  const words = pq.words.map(norm).filter(Boolean);
  const phrase = pq.phrase ? norm(pq.phrase) : '';
  if (!words.length && !pq.visual.length && !pq.kinds.length && !phrase) return [];
  const hits: SearchHit[] = [];
  for (const a of p.assets) {
    if (pq.kinds.length && !pq.kinds.includes(a.kind)) continue;
    const tb = a.info.timebase;
    const whole = { from: a.subclip?.inFrame ?? 0, to: a.subclip ? a.subclip.outFrame + 1 : a.info.durationFrames };
    // 1) 글
    const fields = textFields(p, a).map(norm);
    const textWords = words.filter((w) => fields.some((f) => f.includes(w)));
    // 2) 대사: 한 문장에 질의 낱말이 많이 들어갈수록 높게
    const tr = transcriptOf(p, a);
    const speech: SearchHit[] = [];
    if (tr && (words.length || phrase)) {
      for (const seg of tr.segments) {
        const segText = norm(seg.words.map((w) => w.text).join(''));
        const inSeg = words.filter((w) => segText.includes(w));
        const phraseOk = phrase && segText.includes(phrase);
        if (!inSeg.length && !phraseOk) continue;
        // 맞은 첫 단어의 시각부터 문장 끝까지
        const firstWord = seg.words.find((w) => words.some((q2) => norm(w.text).includes(q2) || (q2.includes(norm(w.text)) && norm(w.text).length >= 2))) ?? seg.words[0];
        let from = Math.floor((firstWord.t0 / TR_RATE) * tb);
        let to = Math.ceil((seg.t1 / TR_RATE) * tb);
        if (a.subclip) { if (to <= whole.from || from >= whole.to) continue; from = Math.max(from, whole.from); to = Math.min(to, whole.to); }
        speech.push({
          assetId: a.id, from, to, score: 4 + 2 * inSeg.length + (phraseOk ? 4 : 0) + (inSeg.length === words.length ? 2 : 0),
          why: [phraseOk ? `대사 "${pq.phrase}"` : `대사: ${inSeg.join(', ')}`], quote: seg.words.map((w) => w.text).join(' '),
        });
      }
    }
    // 3) 화면
    const runs = pq.visual.length ? visualRuns(a, pq.visual).filter((r) => r.to > whole.from && r.from < whole.to) : [];
    const visualWhy = pq.visual.map(termLabel);
    const needWords = words.length > 0 || !!phrase;
    const needVisual = pq.visual.length > 0;
    // 글이 맞은 자산: 화면 조건이 있으면 그 구간, 없으면 자산 전체
    if (textWords.length || (!needWords && !needVisual && pq.kinds.length)) {
      const allWords = textWords.length === words.length;
      if (needVisual) {
        for (const r of runs) hits.push({ assetId: a.id, from: Math.max(r.from, whole.from), to: Math.min(r.to, whole.to), score: 3 * textWords.length + 3 * r.score + (allWords ? 3 : 0), why: [`이름·정보: ${textWords.join(', ')}`, ...visualWhy] });
        if (!runs.length) hits.push({ assetId: a.id, ...whole, score: 1.5 * textWords.length, why: [`이름·정보: ${textWords.join(', ')}`] });
      } else hits.push({ assetId: a.id, ...whole, score: textWords.length ? 3 * textWords.length + (allWords ? 3 : 0) : 1, why: textWords.length ? [`이름·정보: ${textWords.join(', ')}`] : ['종류'] });
    }
    if (speech.length) {
      if (needVisual && a.analysis) {
        // 대사 구간 중 화면 조건과 겹치는 곳을 위로
        for (const h of speech) {
          const ov = runs.some((r) => r.from < h.to && r.to > h.from);
          hits.push(ov ? { ...h, score: h.score + 4, why: [...h.why, ...visualWhy] } : { ...h, score: h.score / 2 });
        }
      } else hits.push(...speech);
    }
    // 화면만 맞은 경우(글 조건이 없을 때 또는 글이 다른 곳에서 안 맞을 때 낮게)
    if (needVisual && !textWords.length && !speech.length) {
      for (const r of runs) hits.push({ assetId: a.id, from: Math.max(r.from, whole.from), to: Math.min(r.to, whole.to), score: needWords ? r.score : 3 * r.score + 2, why: visualWhy });
    }
  }
  hits.sort((x, y) => y.score - x.score || x.from - y.from);
  return hits.slice(0, limit).map((h) => ({ ...h, score: Math.round(h.score * 10) / 10 }));
}

/** 분석이 없는 영상·그림(검색 전에 화면 분석이 필요한 자산) */
export const needsAnalysis = (p: Project) => p.assets.filter((a) => !a.subclip && (a.kind === 'video' || a.kind === 'image') && !a.analysis);
