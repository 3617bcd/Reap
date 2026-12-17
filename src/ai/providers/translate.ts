/**
 * C6 자막 번역 제공자(OD-3: 번역은 API, 키가 있을 때만). 지금은 Anthropic Messages API 하나.
 * 자막 글을 번호 순서 그대로 JSON 배열로 돌려받는다. 줄 수가 다르면 실패로 본다.
 */
import { langName } from '@/model/captions';

export interface TranslateConfig { provider: 'anthropic'; apiKey: string; model: string }

export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const BATCH = 60;

const LANG_EN: Record<string, string> = {
  ko: 'Korean', en: 'English', ja: 'Japanese', zh: 'Simplified Chinese', 'zh-TW': 'Traditional Chinese', es: 'Spanish', fr: 'French',
  de: 'German', it: 'Italian', pt: 'Portuguese', ru: 'Russian', vi: 'Vietnamese', th: 'Thai', id: 'Indonesian', ms: 'Malay',
  hi: 'Hindi', ar: 'Arabic', tr: 'Turkish', nl: 'Dutch', pl: 'Polish', sv: 'Swedish', da: 'Danish', no: 'Norwegian',
  fi: 'Finnish', cs: 'Czech', el: 'Greek', he: 'Hebrew', uk: 'Ukrainian',
};

export const translateReady = (c: TranslateConfig) => !!c.apiKey;

function prompt(lines: string[], from: string, to: string) {
  return [
    `Translate these video subtitle lines from ${LANG_EN[from] ?? from} to ${LANG_EN[to] ?? to}.`,
    'Keep each line short and natural for subtitles. Keep the same number of lines in the same order.',
    'Reply with only a JSON array of strings, nothing else.',
    JSON.stringify(lines),
  ].join('\n');
}

/** 응답 글에서 JSON 배열을 꺼낸다(코드 블록으로 감싸도 된다) */
export function parseLines(text: string, n: number): string[] {
  const a = text.indexOf('[');
  const b = text.lastIndexOf(']');
  if (a < 0 || b < a) throw new Error('번역 응답에서 목록을 찾지 못했습니다.');
  const arr = JSON.parse(text.slice(a, b + 1)) as unknown;
  if (!Array.isArray(arr) || arr.length !== n || arr.some((x) => typeof x !== 'string')) throw new Error(`번역 줄 수가 맞지 않습니다(${Array.isArray(arr) ? arr.length : 0}/${n}).`);
  return arr as string[];
}

export async function translateLines(lines: string[], from: string, to: string, cfg: TranslateConfig, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<string[]> {
  if (!translateReady(cfg)) throw new Error('번역 API 키가 없습니다. 환경설정 > AI 연결에서 넣으세요.');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += BATCH) {
    const part = lines.slice(i, i + BATCH);
    const res = await fetch(ANTHROPIC_URL, {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({ model: cfg.model, max_tokens: 8000, messages: [{ role: 'user', content: prompt(part, from, to) }] }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`번역 요청이 실패했습니다(${res.status}). ${body.slice(0, 200)}`);
    }
    const j = await res.json() as { content?: { type: string; text?: string }[] };
    const text = (j.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
    out.push(...parseLines(text, part.length));
    onProgress?.(Math.min(lines.length, i + BATCH), lines.length);
  }
  return out;
}

export const targetLabel = (code: string) => langName(code);
