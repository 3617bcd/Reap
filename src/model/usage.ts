/** 시퀀스가 쓰는 자산·중첩 시퀀스를 모은다(H2 원본 확인, A1 사용 미디어 모으기 공용). 그래픽 안 그림(D6)도 센다. 순수 함수. */
import type { Project } from './types';

export function usedBy(p: Project, seqIds: string[], range?: { seqId: string; from: number; to: number }) {
  const seqs = new Set<string>();
  const assets = new Set<string>();
  const visit = (id: string, from = -Infinity, to = Infinity) => {
    const s = p.sequences.find((x) => x.id === id);
    if (!s) return;
    seqs.add(id);
    for (const c of s.clips) {
      if (c.start >= to || c.start + c.duration <= from) continue;
      if (c.source.type === 'asset') assets.add(c.source.assetId);
      else if (c.source.type === 'graphic') for (const l of c.source.layers) { if (l.kind === 'image') assets.add(l.assetId); }
      else if (c.source.type === 'sequence' && !seqs.has(c.source.sequenceId)) visit(c.source.sequenceId);
    }
  };
  for (const id of seqIds) {
    if (range && range.seqId === id) visit(id, range.from, range.to);
    else visit(id);
  }
  // 서브클립은 부모 파일을 읽는다
  const roots = new Set<string>();
  for (const id of assets) {
    const a = p.assets.find((x) => x.id === id);
    roots.add(a?.subclip?.parentId ?? id);
  }
  return { sequenceIds: [...seqs], assetIds: [...assets], rootAssetIds: [...roots] };
}
