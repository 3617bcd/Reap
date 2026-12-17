'use client';
import { useState } from 'react';
import { libraryFile, searchLibrary } from '@/media/library';
import { importGenerated } from '@/media/mediaStore';
import { useApp } from '@/ui/appStore';

/** A11 자료 라이브러리: 검색해서 바로 프로젝트에 넣는다. */
export function LibraryPanel() {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const items = searchLibrary(q);
  return (
    <div className="panel" data-panel="library">
      <input data-testid="library-search" className="full" placeholder="자료 찾기 (예: 톤, 배경, 막대)" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="list mt">
        {items.map((it) => (
          <li key={it.id} data-testid="library-item" className="row">
            <span>{it.kind === 'audio' ? '🔊' : '🖼'}</span>
            <span className="grow">{it.name} <small className="muted">{it.tags.join(' · ')}</small></span>
            <button disabled={busy !== null} onClick={async () => {
              setBusy(it.id);
              try {
                const { file, path } = await libraryFile(it);
                await importGenerated(file, path, useApp.getState().currentBinId);
              } finally { setBusy(null); }
            }}>{busy === it.id ? '만드는 중…' : '넣기'}</button>
          </li>
        ))}
        {items.length === 0 && <li className="empty">찾는 자료가 없습니다.</li>}
      </ul>
      <p className="muted small">앱이 직접 만드는 기본 자료입니다. 외부 무료 자료 서비스는 API 키를 넣는 방식으로 나중에 붙입니다.</p>
    </div>
  );
}
