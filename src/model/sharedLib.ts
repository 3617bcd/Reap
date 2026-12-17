/**
 * I3 공용 라이브러리: 모든 프로젝트에서 쓰는 색·텍스트 모양·미디어. 그래픽은 D5 템플릿이 이미 모든 프로젝트 공용이라
 * 라이브러리 파일(.rea-library.json)을 주고받을 때 템플릿도 함께 담는다(다른 사람과 공유).
 * 미디어는 자산을 같은 id로 넣어 원본 연결(파일 핸들·앱 저장소 파일)을 그대로 쓴다. 순수 함수.
 */
import type { Asset, Command, GfxLayer, Project, TextLayer } from './types';
import { uid } from './uid';

export type TextStyle = Pick<TextLayer, 'font' | 'size' | 'color' | 'bold' | 'italic' | 'align' | 'stroke' | 'shadow' | 'background'>;

interface Base { id: string; name: string; createdAt: number; from?: string }
export type LibItem =
  | (Base & { kind: 'color'; color: string })
  | (Base & { kind: 'textStyle'; style: TextStyle })
  | (Base & { kind: 'media'; asset: Asset });

export interface LibraryFile {
  format: 'rea-library';
  version: 1;
  items: LibItem[];
  templates?: unknown[];
}

export const isHex = (c: string) => /^#[0-9a-f]{6}$/i.test(c);

export function colorItem(color: string, from?: string): LibItem {
  return { id: uid(), kind: 'color', name: color.toLowerCase(), color: color.toLowerCase(), createdAt: Date.now(), from };
}

export function styleOf(l: TextLayer): TextStyle {
  const { font, size, color, bold, italic, align, stroke, shadow, background } = structuredClone(l);
  return { font, size, color, bold, italic, align, stroke, shadow, background };
}

export function styleItem(l: TextLayer, from?: string): LibItem {
  return { id: uid(), kind: 'textStyle', name: `${l.font} ${l.size}${l.bold ? ' 굵게' : ''}`, style: styleOf(l), createdAt: Date.now(), from };
}

/** 미디어 항목: 자산 그대로(서브클립은 부모까지 함께 넣어야 해서 받지 않는다) */
export function mediaItem(a: Asset, from?: string): LibItem | null {
  if (a.subclip) return null;
  const asset = { ...structuredClone(a), binId: null, markers: [], inFrame: undefined, outFrame: undefined, freePos: undefined };
  return { id: uid(), kind: 'media', name: a.name, asset, createdAt: Date.now(), from };
}

/** 같은 색·같은 자산을 두 번 넣지 않는다 */
export function addItems(list: LibItem[], add: LibItem[]): LibItem[] {
  const key = (x: LibItem) => (x.kind === 'color' ? `c:${x.color}` : x.kind === 'media' ? `m:${x.asset.id}` : `t:${JSON.stringify(x.style)}`);
  const have = new Set(list.map(key));
  const out = [...list];
  for (const x of add) {
    const k = key(x);
    if (have.has(k)) continue;
    have.add(k);
    out.push(x);
  }
  return out;
}

/** 미디어 항목을 프로젝트에 넣는다. 이미 같은 자산(id)이 있으면 바꾸지 않는다 */
export function placeMedia(items: LibItem[], binId: string | null): Command {
  const assets = items.flatMap((x) => (x.kind === 'media' ? [x.asset] : []));
  return {
    label: `공용 라이브러리에서 ${assets.length}개 넣기`,
    run: (p: Project) => {
      const have = new Set(p.assets.map((a) => a.id));
      const add = assets.filter((a) => !have.has(a.id)).map((a) => ({ ...structuredClone(a), binId, importedAt: Date.now() }));
      return add.length ? { ...p, updatedAt: Date.now(), assets: [...p.assets, ...add] } : p;
    },
  };
}

/** 색을 레이어에 칠한다: 텍스트는 글자색, 도형은 채우기(채우기 켬) */
export function colorPatch(l: GfxLayer, color: string): Partial<GfxLayer> | null {
  if (l.kind === 'text') return { color };
  if (l.kind === 'shape') return { fill: color, fillOn: true };
  return null;
}

export function parseLibrary(raw: unknown): LibraryFile | null {
  const f = raw as Partial<LibraryFile>;
  if (f?.format !== 'rea-library' || !Array.isArray(f.items)) return null;
  const items = f.items.filter((x): x is LibItem =>
    !!x && typeof x.id === 'string' && ((x.kind === 'color' && isHex(x.color)) || (x.kind === 'textStyle' && !!x.style) || (x.kind === 'media' && !!x.asset?.id)));
  return { format: 'rea-library', version: 1, items, templates: Array.isArray(f.templates) ? f.templates : [] };
}
