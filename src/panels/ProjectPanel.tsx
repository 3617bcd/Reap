'use client';
import { useMemo, useRef, useState } from 'react';
import { useEditor } from '@/model/store';
import {
  addBin, moveAssets, removeAssets, removeBin, removeSequence, renameBin, renameProject, setFreePos, setLabel,
} from '@/model/commands';
import { LABEL_COLORS, type Asset, type Bin, type LabelColor } from '@/model/types';
import { useApp, type SortKey, type ViewMode } from '@/ui/appStore';
import { createProxy, importMedia, useMedia, type ImportEntry } from '@/media/mediaStore';
import { ACCEPT, assetDurationSec } from '@/media/probe-utils';
import { AssetItem } from './AssetItem';
import { panelBus } from '@/ui/panelBus';
import { useTimeline } from '@/ui/timelineStore';
import { newSequence, sequenceFromSelection } from '@/ui/editActions';

export const LABEL_NAMES: Record<LabelColor, string> = {
  none: '없음', red: '빨강', orange: '주황', yellow: '노랑', green: '초록', cyan: '청록', blue: '파랑', violet: '보라', pink: '분홍',
};
const SORTS: Record<SortKey, string> = { imported: '가져온 순', name: '이름', kind: '종류', duration: '길이' };
const VIEWS: Record<ViewMode, string> = { list: '목록', icon: '아이콘', free: '자유형' };

type PickerWindow = Window & {
  showOpenFilePicker?: (o: object) => Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle & { values: () => AsyncIterable<FileSystemHandle> }>;
};

async function walkDir(dir: FileSystemDirectoryHandle & { values: () => AsyncIterable<FileSystemHandle> }, prefix: string, out: ImportEntry[]) {
  for await (const h of dir.values()) {
    if (h.kind === 'file') {
      const fh = h as FileSystemFileHandle;
      out.push({ file: await fh.getFile(), handle: fh, relPath: `${prefix}/${h.name}` });
    } else await walkDir(h as typeof dir, `${prefix}/${h.name}`, out);
  }
}

/** 끌어다 놓은 항목에서 폴더까지 펼친다. */
async function entriesFromDrop(dt: DataTransfer): Promise<ImportEntry[]> {
  const out: ImportEntry[] = [];
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
      out.push({ file, relPath: prefix ? `${prefix}/${file.name}` : undefined });
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      let batch: FileSystemEntry[];
      do {
        batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        for (const e of batch) await walk(e, prefix ? `${prefix}/${entry.name}` : entry.name);
      } while (batch.length);
    }
  };
  const items = [...dt.items].map((i) => i.webkitGetAsEntry()).filter(Boolean) as FileSystemEntry[];
  for (const e of items) await walk(e, '');
  return out;
}

export async function pickAndImport(binId: string | null, folder = false) {
  const w = window as PickerWindow;
  try {
    if (folder && w.showDirectoryPicker) {
      const dir = await w.showDirectoryPicker();
      const out: ImportEntry[] = [];
      await walkDir(dir, dir.name, out);
      return importMedia(out, binId);
    }
    if (!folder && w.showOpenFilePicker) {
      const hs = await w.showOpenFilePicker({ multiple: true });
      return importMedia(await Promise.all(hs.map(async (handle) => ({ file: await handle.getFile(), handle }))), binId);
    }
  } catch (e) {
    if ((e as DOMException)?.name === 'AbortError') return;
    throw e;
  }
  document.querySelector<HTMLInputElement>(folder ? '[data-testid="folder-input"]' : '[data-testid="media-input"]')?.click();
}

/** A1·A2·A4·A5 프로젝트 패널: 빈 탐색, 가져오기, 레이블, 정렬·필터, 보기 3종. 변경은 전부 명령 버스로. */
export function ProjectPanel() {
  const project = useEditor((s) => s.project);
  const exec = useEditor((s) => s.exec);
  const app = useApp();
  const importing = useMedia((s) => s.importing);
  const errors = useMedia((s) => s.errors);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const lastClicked = useRef<string | null>(null);
  const { currentBinId: binId, selectedAssetIds: sel, projectView: pv } = app;

  const bins = useMemo(() => (project?.bins ?? []).filter((b) => b.parentId === binId), [project?.bins, binId]);
  const assets = useMemo(() => {
    if (!project) return [];
    const text = pv.filterText.trim().toLowerCase();
    const filtering = !!text || pv.filterLabel !== 'all';
    // 필터를 걸면 지금 빈과 그 아래를 모두 찾는다
    const inScope = (a: Asset) => {
      if (!filtering) return a.binId === binId;
      let b = a.binId;
      while (b !== null) { if (b === binId) return true; b = project.bins.find((x) => x.id === b)?.parentId ?? null; }
      return binId === null;
    };
    const list = project.assets.filter((a) => inScope(a)
      && (!text || a.name.toLowerCase().includes(text) || a.meta.description.toLowerCase().includes(text))
      && (pv.filterLabel === 'all' || a.label === pv.filterLabel));
    const cmp: Record<SortKey, (a: Asset, b: Asset) => number> = {
      imported: (a, b) => a.importedAt - b.importedAt,
      name: (a, b) => a.name.localeCompare(b.name, 'ko'),
      kind: (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, 'ko'),
      duration: (a, b) => assetDurationSec(a) - assetDurationSec(b) || a.name.localeCompare(b.name, 'ko'),
    };
    return [...list].sort(cmp[pv.sort]);
  }, [project, binId, pv]);

  if (!project) return null;
  const binPath = (id: string | null): Bin[] => {
    const out: Bin[] = [];
    let cur = id;
    while (cur) { const b = project.bins.find((x) => x.id === cur); if (!b) break; out.unshift(b); cur = b.parentId; }
    return out;
  };
  const selectedAssets = project.assets.filter((a) => sel.includes(a.id));

  const onSelect = (a: Asset) => (e: React.MouseEvent) => {
    if (e.shiftKey && lastClicked.current) {
      const ids = assets.map((x) => x.id);
      const [i, j] = [ids.indexOf(lastClicked.current), ids.indexOf(a.id)].sort((x, y) => x - y);
      if (i >= 0) return app.select(ids.slice(i, j + 1));
    }
    lastClicked.current = a.id;
    if (e.metaKey || e.ctrlKey) app.select(sel.includes(a.id) ? sel.filter((x) => x !== a.id) : [...sel, a.id]);
    else app.select([a.id]);
  };

  /** K6 키보드: 위·아래(왼쪽·오른쪽) = 앞뒤 미디어, Shift = 범위 넓히기, Home·End, Mod+A = 모두, Enter = 소스 모니터로 */
  const onListKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget || !assets.length) return;
    const ids = assets.map((x) => x.id);
    const cur = sel.length ? ids.indexOf(sel[sel.length - 1]) : -1;
    const go = (i: number) => {
      const j = Math.max(0, Math.min(ids.length - 1, i));
      if (e.shiftKey && lastClicked.current) {
        const k = ids.indexOf(lastClicked.current);
        const [a, b] = [k, j].sort((x, y) => x - y);
        const range = ids.slice(a, b + 1);
        app.select(j < k ? range.reverse() : range);
      } else { lastClicked.current = ids[j]; app.select([ids[j]]); }
      document.getElementById(`asset-opt-${ids[j]}`)?.scrollIntoView({ block: 'nearest' });
    };
    const k = e.key;
    // 목록 보기는 위·아래만(왼쪽·오른쪽은 모니터 한 프레임 이동으로 남긴다), 아이콘 보기는 네 방향
    const grid = pv.view !== 'list';
    let handled = true;
    if (k === 'ArrowDown' || (grid && k === 'ArrowRight')) go(cur + 1);
    else if (k === 'ArrowUp' || (grid && k === 'ArrowLeft')) go(cur < 0 ? 0 : cur - 1);
    else if (k === 'Home') go(0);
    else if (k === 'End') go(ids.length - 1);
    else if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === 'a') app.select(ids);
    else if (k === 'Enter' && sel.length) {
      // 소스 모니터를 앞으로 꺼내고 초점을 옮긴다(인·아웃·한 프레임 이동 키가 소스 모니터로 간다)
      useTimeline.getState().set({ activeMonitor: 'source' });
      panelBus.open?.('source');
      requestAnimationFrame(() => (document.querySelector('[data-panel="source"]') as HTMLElement | null)?.focus());
    }
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  };

  const commitName = () => {
    if (nameDraft !== null && nameDraft.trim() && nameDraft !== project.name) exec(renameProject(nameDraft.trim()));
    setNameDraft(null);
  };

  const onFiles = (files: FileList | null, folder: boolean) => {
    if (!files?.length) return;
    void importMedia([...files].map((file) => ({ file, relPath: folder ? (file as File & { webkitRelativePath: string }).webkitRelativePath : undefined })), binId);
  };

  return (
    <div
      className={`panel project ${dropping ? 'dropping' : ''}`}
      data-panel="project"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={() => setDropping(false)}
      onDrop={async (e) => {
        setDropping(false);
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        void importMedia(await entriesFromDrop(e.dataTransfer), binId);
      }}
    >
      <label className="field compact">
        <span>프로젝트</span>
        <input
          data-testid="project-name"
          value={nameDraft ?? project.name}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
        />
      </label>

      <div className="toolbar">
        <button className="primary" onClick={() => void pickAndImport(binId)} title="파일 가져오기 (원본은 복사하지 않고 연결만 합니다)">가져오기</button>
        <button onClick={() => void pickAndImport(binId, true)}>폴더</button>
        <button data-testid="bin-add" onClick={() => exec(addBin(`빈 ${project.bins.length + 1}`, binId))}>+ 새 빈</button>
        <span className="sep" />
        {(Object.keys(VIEWS) as ViewMode[]).map((v) => (
          <button key={v} data-testid={`view-${v}`} aria-pressed={pv.view === v} onClick={() => app.setProjectView({ view: v })}>{VIEWS[v]}</button>
        ))}
        <input data-testid="media-input" type="file" multiple accept={ACCEPT} hidden onChange={(e) => { onFiles(e.target.files, false); e.target.value = ''; }} />
        <input data-testid="folder-input" type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={(e) => { onFiles(e.target.files, true); e.target.value = ''; }} />
      </div>
      <div className="toolbar">
        <input data-testid="filter-text" className="grow" placeholder="이름·설명으로 찾기" value={pv.filterText} onChange={(e) => app.setProjectView({ filterText: e.target.value })} />
        <select data-testid="filter-label" value={pv.filterLabel} onChange={(e) => app.setProjectView({ filterLabel: e.target.value })} title="레이블로 거르기">
          <option value="all">모든 레이블</option>
          {LABEL_COLORS.map((c) => <option key={c} value={c}>{LABEL_NAMES[c]}</option>)}
        </select>
        <select data-testid="sort-select" value={pv.sort} onChange={(e) => app.setProjectView({ sort: e.target.value as SortKey })} title="정렬">
          {(Object.keys(SORTS) as SortKey[]).map((k) => <option key={k} value={k}>{SORTS[k]}</option>)}
        </select>
      </div>

      {selectedAssets.length > 0 && (
        <div className="toolbar selection">
          <span className="muted">{selectedAssets.length}개 선택</span>
          <select
            data-testid="move-to-bin"
            value=""
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return;
              const target = v === '__root' ? null : v;
              exec(moveAssets(sel, target, target ? project.bins.find((b) => b.id === target)!.name : '최상위'));
              app.select([]);
            }}
          >
            <option value="">빈으로 옮기기…</option>
            <option value="__root">최상위</option>
            {project.bins.map((b) => <option key={b.id} value={b.id}>{binPath(b.id).map((x) => x.name).join(' / ')}</option>)}
          </select>
          <select data-testid="label-select" value={selectedAssets.length === 1 ? selectedAssets[0].label : ''} onChange={(e) => exec(setLabel({ assets: sel }, e.target.value as LabelColor))}>
            {selectedAssets.length > 1 && <option value="">레이블…</option>}
            {LABEL_COLORS.map((c) => <option key={c} value={c}>{LABEL_NAMES[c]}</option>)}
          </select>
          {selectedAssets.some((a) => a.kind === 'video') && (
            <button data-testid="proxy-make" onClick={() => selectedAssets.filter((a) => a.kind === 'video').forEach((a) => void createProxy(a))}>프록시 만들기</button>
          )}
          <button onClick={() => { exec(removeAssets(sel)); app.select([]); }}>지우기</button>
        </div>
      )}

      <div className="crumbs">
        {binId !== null && <button data-testid="bin-up" className="icon" onClick={() => app.set({ currentBinId: binPath(binId).at(-2)?.id ?? null, selectedAssetIds: [] })}>↑</button>}
        <button className="link" onClick={() => app.set({ currentBinId: null, selectedAssetIds: [] })}>{project.name}</button>
        {binPath(binId).map((b) => (
          <span key={b.id}> / <button className="link" onClick={() => app.set({ currentBinId: b.id, selectedAssetIds: [] })}>{b.name}</button></span>
        ))}
      </div>

      {importing > 0 && <p data-testid="import-busy" className="muted">가져오는 중…</p>}
      {errors.map((e, i) => <p key={i} data-testid="import-error" className="warn">가져오지 못함: {e.name} ({e.reason})</p>)}

      <div
        data-testid="asset-view" data-view={pv.view} className={`asset-view ${pv.view}`} onClick={(e) => e.target === e.currentTarget && app.select([])}
        role="listbox" aria-label="미디어" aria-multiselectable tabIndex={0} data-focus-target
        aria-activedescendant={sel.length ? `asset-opt-${sel[sel.length - 1]}` : undefined}
        onKeyDown={onListKey}
      >
        {bins.map((b) => (
          <BinRow key={b.id} bin={b} onOpen={() => app.set({ currentBinId: b.id, selectedAssetIds: [] })} view={pv.view} />
        ))}
        {pv.view === 'free'
          ? <FreeView assets={assets} sel={sel} onSelect={onSelect} />
          : assets.map((a) => <AssetItem key={a.id} asset={a} view={pv.view} selected={sel.includes(a.id)} onSelect={onSelect(a)} />)}
        {assets.length === 0 && bins.length === 0 && importing === 0 && (
          <p className="empty">미디어 파일이나 폴더를 여기로 끌어 놓거나 가져오기를 누르세요.</p>
        )}
      </div>

      <div className="section-head">
        <h3>시퀀스 <small>{project.sequences.length}</small></h3>
        <button data-testid="sequence-from-selection" disabled={!sel.length} onClick={sequenceFromSelection} title="고른 미디어를 고른 순서대로 이어 붙인 새 시퀀스">고른 순서로 시퀀스</button>
        <button data-testid="sequence-add" onClick={newSequence}>+ 새 시퀀스</button>
      </div>
      <ul className="list">
        {project.sequences.map((s) => (
          <li key={s.id} data-testid="sequence-item" className="row" onDoubleClick={() => useTimeline.getState().openSeq(s.id)}>
            <span className="grow">🎬 {s.name}</span>
            <button data-testid="sequence-open" onClick={() => useTimeline.getState().openSeq(s.id)}>열기</button>
            <small className="muted">{s.width}×{s.height} · {s.fps}fps</small>
            <button className="icon" aria-label={`${s.name} 지우기`} onClick={() => exec(removeSequence(s.id, s.name))}>✕</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function BinRow({ bin, onOpen, view }: { bin: Bin; onOpen: () => void; view: ViewMode }) {
  const exec = useEditor((s) => s.exec);
  const sel = useApp((s) => s.selectedAssetIds);
  const [editing, setEditing] = useState(false);
  const [over, setOver] = useState(false);
  return (
    <div
      data-testid="bin-item"
      className={`bin ${view} label-${bin.label ?? 'none'} ${over ? 'over' : ''}`}
      onDoubleClick={onOpen}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-rea-asset')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const id = e.dataTransfer.getData('application/x-rea-asset');
        if (!id) return;
        e.preventDefault();
        exec(moveAssets(sel.includes(id) ? sel : [id], bin.id, bin.name));
      }}
      title="두 번 눌러 열기, 자산을 끌어 놓아 옮기기"
    >
      <span className="label-dot" />
      {editing ? (
        <input
          autoFocus
          defaultValue={bin.name}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== bin.name) exec(renameBin(bin.id, v)); setEditing(false); }}
          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
        />
      ) : (
        <span className="grow">📁 {bin.name}</span>
      )}
      <select
        className="mini"
        aria-label={`${bin.name} 레이블`}
        value={bin.label ?? 'none'}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => exec(setLabel({ bins: [bin.id] }, e.target.value as LabelColor))}
      >
        {LABEL_COLORS.map((c) => <option key={c} value={c}>{LABEL_NAMES[c]}</option>)}
      </select>
      <button className="icon" aria-label={`${bin.name} 이름 바꾸기`} onClick={(e) => { e.stopPropagation(); setEditing(true); }}>✎</button>
      <button className="icon" aria-label={`${bin.name} 지우기`} onClick={(e) => { e.stopPropagation(); exec(removeBin(bin.id, bin.name)); }}>✕</button>
    </div>
  );
}

/** A5 자유형 보기: 카드를 끌어 놓은 자리를 자산에 저장한다(되돌리기 가능). */
function FreeView({ assets, sel, onSelect }: { assets: Asset[]; sel: string[]; onSelect: (a: Asset) => (e: React.MouseEvent) => void }) {
  const exec = useEditor((s) => s.exec);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; sx: number; sy: number; moved: boolean } | null>(null);
  const pos = (a: Asset, i: number) => a.freePos ?? { x: 8 + (i % 4) * 180, y: 8 + Math.floor(i / 4) * 170 };
  const height = Math.max(200, ...assets.map((a, i) => pos(a, i).y + 170));
  return (
    <div
      className="free-board"
      style={{ height }}
      onPointerMove={(e) => drag && setDrag({ ...drag, dx: e.clientX - drag.sx, dy: e.clientY - drag.sy, moved: drag.moved || Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 3 })}
      onPointerUp={() => {
        if (drag?.moved) {
          const i = assets.findIndex((a) => a.id === drag.id);
          const p = pos(assets[i], i);
          exec(setFreePos(drag.id, { x: Math.max(0, Math.round(p.x + drag.dx)), y: Math.max(0, Math.round(p.y + drag.dy)) }));
        }
        setDrag(null);
      }}
    >
      {assets.map((a, i) => {
        const p = pos(a, i);
        const d = drag?.id === a.id ? drag : null;
        return (
          <AssetItem
            key={a.id}
            asset={a}
            view="free"
            selected={sel.includes(a.id)}
            onSelect={onSelect(a)}
            style={{ left: p.x + (d?.dx ?? 0), top: p.y + (d?.dy ?? 0) }}
            onPointerDown={(e) => {
              (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
              setDrag({ id: a.id, dx: 0, dy: 0, sx: e.clientX, sy: e.clientY, moved: false });
            }}
          />
        );
      })}
    </div>
  );
}
