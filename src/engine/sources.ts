import type { Asset } from '@/model/types';
import { rootId, useMedia } from '@/media/mediaStore';
import { resolveSource } from '@/media/resolve';
import { useApp } from '@/ui/appStore';

/** 편집용으로 읽을 파일(A7 규칙: 프록시가 있고 켜져 있으면 프록시). */
export function editFile(a: Asset): { file: File; kind: 'proxy' | 'original' } | null {
  const id = rootId(a);
  const m = useMedia.getState();
  const proxy = m.derived[id]?.proxy;
  const kind = resolveSource({ purpose: 'edit', proxyReady: proxy?.status === 'ready', useProxies: useApp.getState().prefs.media.useProxies });
  if (kind === 'proxy' && proxy?.file) return { file: proxy.file, kind };
  const f = m.files[id];
  if (f) return { file: f, kind: 'original' };
  if (proxy?.status === 'ready' && proxy.file) return { file: proxy.file, kind: 'proxy' };
  return null;
}
