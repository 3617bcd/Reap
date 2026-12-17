/**
 * H5 내보내기에 넣을 출처 내용을 정하고(무엇을 썼는가), 서명 신원을 이 브라우저에 보관한다.
 * 내용 정하기는 순수 함수(provenanceFor), 신원·넣기는 브라우저 저장소(IndexedDB)를 쓴다.
 */
import type { Clip, Project, Sequence } from '@/model/types';
import { usedBy } from '@/model/usage';
import { APP_NAME } from '@/appInfo';
import { kv } from '@/storage/db';
import { createIdentity, type SigningIdentity } from './x509';
import { embedC2pa, type ProvenanceInfo } from './c2pa';

export const APP_VERSION = '0.1.0';

/** 구간 안에서 쓴 클립(중첩 시퀀스 안까지) */
function clipsIn(p: Project, s: Sequence, from: number, to: number, seen = new Set<string>()): Clip[] {
  if (seen.has(s.id)) return [];
  seen.add(s.id);
  const out: Clip[] = [];
  for (const c of s.clips) {
    if (c.start >= to || c.start + c.duration <= from) continue;
    out.push(c);
    if (c.source.type === 'sequence') {
      const inner = p.sequences.find((x) => x.id === (c.source as { sequenceId: string }).sequenceId);
      if (inner) out.push(...clipsIn(p, inner, -Infinity, Infinity, seen));
    }
  }
  return out;
}

/** 내보낼 구간이 무엇으로 만들어졌는가: 원본 미디어, 생성형 AI 미디어, 쓴 AI 기능 */
export function provenanceFor(p: Project, s: Sequence, range: { from: number; to: number }, o: { title: string; author: string }): ProvenanceInfo {
  const used = usedBy(p, [s.id], { seqId: s.id, ...range });
  const assets = used.assetIds.map((id) => p.assets.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a);
  const generated = assets.filter((a) => a.generated);
  const features = new Set<string>();
  for (const a of generated) features.add(`생성형 AI 미디어: ${a.name}`);
  if (assets.some((a) => a.enhancedFrom)) features.add('음성 향상');
  for (const c of clipsIn(p, s, range.from, range.to)) {
    for (const m of c.masks ?? []) {
      if (m.origin === 'background') features.add('배경 제거');
      else if (m.origin === 'object') features.add('개체 마스크');
    }
  }
  return {
    title: o.title,
    generator: { name: APP_NAME, version: APP_VERSION },
    author: o.author.trim() || undefined,
    usesGenerated: generated.length > 0,
    aiFeatures: [...features],
    ingredients: [...new Set(assets.map((a) => a.name))],
    when: new Date().toISOString(),
  };
}

const KEY = 'c2paIdentity';

/** 서명 신원(없으면 만든다) */
export async function signingIdentity(): Promise<SigningIdentity> {
  const saved = await kv.get<SigningIdentity>(KEY);
  if (saved?.key && saved.chain?.length) return saved;
  const id = await createIdentity(`${APP_NAME} 이 컴퓨터`);
  await kv.set(KEY, id);
  return id;
}

export async function savedIdentity(): Promise<SigningIdentity | undefined> {
  return kv.get<SigningIdentity>(KEY);
}

export async function setIdentity(id: SigningIdentity | null) {
  await kv.set(KEY, id ?? undefined);
}

/** 내보낸 MP4 파일에 출처 정보를 넣은 새 Blob */
export async function signExport(file: Blob, info: ProvenanceInfo, onProgress?: (p: number) => void) {
  const id = await signingIdentity();
  return embedC2pa(file, info, id, onProgress);
}
