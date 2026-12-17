/**
 * A7 프록시 규칙의 단일 정본. 편집(재생·미리보기)은 프록시가 준비됐고 켜져 있으면 프록시,
 * 내보내기는 언제나 원본이다. M3 내보내기는 purpose: 'export'로만 부른다.
 */
export function resolveSource(o: { purpose: 'edit' | 'export'; proxyReady: boolean; useProxies: boolean }): 'proxy' | 'original' {
  if (o.purpose === 'export') return 'original';
  return o.proxyReady && o.useProxies ? 'proxy' : 'original';
}
