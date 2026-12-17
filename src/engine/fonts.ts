/**
 * D7 웹 글꼴 불러오기. 창(document.fonts)과 내보내기 워커(self.fonts) 공용.
 * 글꼴마다 유니코드 조각별 FontFace를 등록만 해 두고, 실제 파일은 그릴 글에 쓰인 글자의 조각만 받는다(fonts.load).
 */
import type { GfxLayer, TextLayer } from '@/model/types';
import { fontFiles, pickFace, webFont, type FontFaceSpec, type WebFont } from './fontList';
import { fontOf } from './draw2d';

const unicodeOf = new Map<string, Promise<Record<string, string>>>();
const registered = new Map<string, Promise<void>>();
/** 이미 받아 둔 (글꼴 지정, 글) */
const loaded = new Set<string>();

function fontSet(): FontFaceSet | null {
  const g = globalThis as unknown as { fonts?: FontFaceSet; document?: Document };
  return g.fonts ?? g.document?.fonts ?? null;
}

function unicode(id: string) {
  let p = unicodeOf.get(id);
  if (!p) {
    p = fetch(`/fonts/${id}/unicode.json`).then((r) => { if (!r.ok) throw new Error(`글꼴 목록을 받지 못했습니다(${id})`); return r.json(); });
    p.catch(() => unicodeOf.delete(id));
    unicodeOf.set(id, p);
  }
  return p;
}

function register(f: WebFont, face: FontFaceSpec): Promise<void> {
  const key = `${f.family}|${face.weight}|${face.style}`;
  let p = registered.get(key);
  if (!p) {
    p = unicode(f.id).then((uni) => {
      const set = fontSet();
      if (!set) return;
      for (const x of fontFiles(f, face, uni)) {
        set.add(new FontFace(f.family, `url(/fonts/${f.id}/${x.file}) format("woff2")`, { weight: String(face.weight), style: face.style, unicodeRange: x.range }));
      }
    });
    p.catch(() => registered.delete(key));
    registered.set(key, p);
  }
  return p;
}

/** 텍스트 레이어 하나의 웹 글꼴(쓰인 글자 조각)을 받는다. 웹 글꼴이 아니거나 이미 받았으면 null */
export function textFontPending(l: TextLayer): Promise<void> | null {
  const f = webFont(l.font);
  if (!f) return null;
  const spec = fontOf(l);
  const key = `${spec}\u0000${l.text}`;
  if (loaded.has(key)) return null;
  return register(f, pickFace(f, l.bold, l.italic))
    .then(() => fontSet()?.load(spec, l.text))
    .then(() => { loaded.add(key); })
    .catch((e) => { console.warn('[fonts] 글꼴을 받지 못해 대체 글꼴로 그립니다', l.font, e); loaded.add(key); });
}

/** 레이어들의 웹 글꼴 준비. 모두 준비됐으면 null */
export function fontsPending(layers: GfxLayer[]): Promise<void> | null {
  const jobs = layers.flatMap((l) => (l.kind === 'text' ? [textFontPending(l)] : [])).filter((p): p is Promise<void> => !!p);
  return jobs.length ? Promise.all(jobs).then(() => undefined) : null;
}

/** 그리기 도구(paint text) 등 텍스트 레이어 밖에서: 웹 글꼴이면 쓰인 글자 조각을 받는다. 아니면 null */
export function webFontPending(family: string, bold: boolean, spec: string, text: string): Promise<void> | null {
  const f = webFont(family);
  if (!f) return null;
  const key = `${spec}\u0000${text}`;
  if (loaded.has(key)) return null;
  return register(f, pickFace(f, bold, false))
    .then(() => fontSet()?.load(spec, text))
    .then(() => { loaded.add(key); })
    .catch(() => { loaded.add(key); });
}
