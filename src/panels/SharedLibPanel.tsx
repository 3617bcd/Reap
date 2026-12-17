'use client';
/** I3 공용 라이브러리 패널: 모든 프로젝트에서 쓰는 색·텍스트 모양·미디어(그래픽은 템플릿 패널, 파일로 주고받을 때 함께) */
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import * as sl from '@/model/sharedLib';
import * as gx from '@/model/graphics';
import { listSharedLib, saveSharedLib } from '@/storage/db';
import { useEditor } from '@/model/store';
import { useApp } from '@/ui/appStore';
import { useTimeline } from '@/ui/timelineStore';
import { activeSeq } from '@/ui/editActions';
import { installTemplate, loadTemplates, useGfx } from '@/ui/gfxActions';
import type { GfxLayer, TextLayer } from '@/model/types';
import { seqCmd } from '@/model/commands';

export const useSharedLib = create<{ items: sl.LibItem[]; loaded: boolean }>(() => ({ items: [], loaded: false }));

export async function loadSharedLib() {
  if (useSharedLib.getState().loaded) return;
  useSharedLib.setState({ items: await listSharedLib(), loaded: true });
}
async function saveItems(items: sl.LibItem[]) {
  useSharedLib.setState({ items });
  await saveSharedLib(items);
}
export async function addToLib(add: sl.LibItem[]) {
  await loadSharedLib();
  await saveItems(sl.addItems(useSharedLib.getState().items, add));
}
const removeItem = (id: string) => saveItems(useSharedLib.getState().items.filter((x) => x.id !== id));

/** 고른 그래픽 클립과 그 안 고른 레이어 */
function pickedLayers(): { seqId: string; clipId: string; layers: GfxLayer[] } | null {
  const seq = activeSeq();
  const clip = seq?.clips.find((c) => c.id === useTimeline.getState().selectedClipIds[0]);
  if (!seq || !clip || clip.source.type !== 'graphic') return null;
  const ids = useGfx.getState().layerIds;
  const layers = clip.source.layers.filter((l) => ids.includes(l.id));
  return { seqId: seq.id, clipId: clip.id, layers: layers.length ? layers : clip.source.layers };
}

function patchLayers(label: string, fn: (l: GfxLayer) => Partial<GfxLayer> | null): string {
  const pk = pickedLayers();
  if (!pk) return '타임라인에서 그래픽 클립을 고르세요.';
  const targets = pk.layers.filter((l) => fn(l));
  if (!targets.length) return '고른 레이어에 쓸 수 없습니다.';
  useEditor.getState().exec(seqCmd(pk.seqId, label, (s) => targets.reduce((acc, l) => gx.updateLayer(acc, pk.clipId, l.id, fn(l) as never) ?? acc, s)));
  return `레이어 ${targets.length}개에 적용했습니다.`;
}

export function SharedLibPanel() {
  const items = useSharedLib((s) => s.items);
  const project = useEditor((s) => s.project);
  const selectedAssetIds = useApp((s) => s.selectedAssetIds);
  const templates = useGfx((s) => s.templates);
  const [color, setColor] = useState('#ff5a36');
  const [note, setNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { void loadSharedLib(); void loadTemplates(); }, []);
  const from = project?.name;
  const say = (m: string) => setNote(m);

  const addStyle = () => {
    const pk = pickedLayers();
    const t = pk?.layers.find((l): l is TextLayer => l.kind === 'text');
    if (!t) return say('텍스트 레이어가 든 그래픽 클립을 고르세요.');
    void addToLib([sl.styleItem(t, from)]).then(() => say(`텍스트 모양 "${t.font} ${t.size}"을 넣었습니다.`));
  };
  const addMedia = () => {
    const assets = (project?.assets ?? []).filter((a) => selectedAssetIds.includes(a.id));
    const its = assets.map((a) => sl.mediaItem(a, from)).filter((x): x is sl.LibItem => !!x);
    if (!its.length) return say('프로젝트 패널에서 미디어를 고르세요(서브클립 제외).');
    void addToLib(its).then(() => say(`미디어 ${its.length}개를 넣었습니다.`));
  };
  const exportLib = () => {
    const f: sl.LibraryFile = { format: 'rea-library', version: 1, items, templates };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(f, null, 2)], { type: 'application/json' }));
    a.download = '공용 라이브러리.rea-library.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  const importLib = async (file: File) => {
    let raw: unknown;
    try { raw = JSON.parse(await file.text()); } catch { return say('JSON을 읽지 못했습니다.'); }
    const f = sl.parseLibrary(raw);
    if (!f) return say('공용 라이브러리 파일(.rea-library.json)이 아닙니다.');
    await addToLib(f.items);
    let tpl = 0;
    for (const t of f.templates ?? []) if (!(await installTemplate(t))) tpl++;
    say(`항목 ${f.items.length}개${tpl ? `, 템플릿 ${tpl}개` : ''}를 받았습니다.`);
  };

  const colors = items.filter((x): x is Extract<sl.LibItem, { kind: 'color' }> => x.kind === 'color');
  const styles = items.filter((x): x is Extract<sl.LibItem, { kind: 'textStyle' }> => x.kind === 'textStyle');
  const media = items.filter((x): x is Extract<sl.LibItem, { kind: 'media' }> => x.kind === 'media');
  const inProject = new Set(project?.assets.map((a) => a.id));
  return (
    <div className="panel" data-panel="sharedLib">
      <p className="muted small">모든 프로젝트에서 같이 쓰는 자료입니다. 파일로 내보내 다른 사람과 주고받을 수 있습니다(그래픽 템플릿 {templates.length}개 포함).</p>
      <div className="row gap">
        <button data-testid="shared-export" onClick={exportLib}>내보내기</button>
        <button data-testid="shared-import" onClick={() => fileRef.current?.click()}>가져오기</button>
        <input ref={fileRef} data-testid="shared-import-input" type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importLib(f); e.target.value = ''; }} />
      </div>
      {note && <p data-testid="shared-note" className="note" role="status">{note}</p>}

      <h3>색 {colors.length}</h3>
      <div className="row gap">
        <input data-testid="shared-color-input" type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="넣을 색" />
        <button data-testid="shared-color-add" onClick={() => void addToLib([sl.colorItem(color, from)])}>색 넣기</button>
      </div>
      <ul className="swatches" aria-label="공용 색">
        {colors.map((c) => (
          <li key={c.id} data-testid="shared-color" data-color={c.color} className="row">
            <button className="swatch" style={{ background: c.color }} title={`${c.color} 고른 레이어에 칠하기`} aria-label={`${c.color} 칠하기`}
              onClick={() => say(patchLayers(`색 ${c.color}`, (l) => sl.colorPatch(l, c.color)))} />
            <code className="grow">{c.color}</code>
            <button className="ghost" aria-label={`${c.color} 라이브러리에서 지우기`} onClick={() => void removeItem(c.id)}>✕</button>
          </li>
        ))}
      </ul>

      <h3>텍스트 모양 {styles.length}</h3>
      <button data-testid="shared-style-add" onClick={addStyle}>고른 텍스트 레이어 모양 넣기</button>
      <ul className="list">
        {styles.map((s) => (
          <li key={s.id} data-testid="shared-style" className="row gap">
            <span className="grow" style={{ fontFamily: s.style.font, color: s.style.color, fontWeight: s.style.bold ? 700 : 400 }}>{s.name}</span>
            <button data-testid="shared-style-apply" onClick={() => say(patchLayers('텍스트 모양', (l) => (l.kind === 'text' ? { ...structuredClone(s.style) } : null)))}>적용</button>
            <button className="ghost" aria-label="지우기" onClick={() => void removeItem(s.id)}>✕</button>
          </li>
        ))}
      </ul>

      <h3>미디어 {media.length}</h3>
      <button data-testid="shared-media-add" onClick={addMedia}>고른 미디어 넣기</button>
      <ul className="list">
        {media.map((m) => (
          <li key={m.id} data-testid="shared-media" className="row gap">
            <span className="grow">{m.asset.kind === 'audio' ? '🔊' : m.asset.kind === 'image' ? '🖼' : '🎞'} {m.name} {m.from && <small className="muted">({m.from})</small>}</span>
            <button data-testid="shared-media-place" disabled={inProject.has(m.asset.id)} onClick={() => {
              useEditor.getState().exec(sl.placeMedia([m], useApp.getState().currentBinId));
              say(`"${m.name}"을 이 프로젝트에 넣었습니다.`);
            }}>{inProject.has(m.asset.id) ? '들어 있음' : '프로젝트에 넣기'}</button>
            <button className="ghost" aria-label="지우기" onClick={() => void removeItem(m.id)}>✕</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

