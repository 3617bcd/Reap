'use client';
import { useEffect, useMemo, useState } from 'react';
import { Dialog } from './Dialog';
import { useApp } from './appStore';
import { ACTIONS, PRESETS, displayKey, effectiveBindings, findAction, keyFromEvent, type ActionId } from '@/workspace/shortcuts';

const isMac = () => typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

/** K3 단축키 사용자화: 프리셋 선택 + 동작별 재지정 + 충돌 확인. */
export function ShortcutsDialog() {
  const settings = useApp((s) => s.shortcuts);
  const setShortcuts = useApp((s) => s.setShortcuts);
  const [editing, setEditing] = useState<ActionId | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const bindings = useMemo(() => effectiveBindings(settings), [settings]);
  const mac = isMac();

  useEffect(() => {
    if (useApp.getState().capturingKeys !== (editing !== null)) useApp.getState().set({ capturingKeys: editing !== null });
  }, [editing]);

  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return setEditing(null);
      const k = keyFromEvent(e);
      if (!k) return;
      const owner = findAction(bindings, k);
      if (owner && owner !== editing) {
        setConflict(`${displayKey(k, mac)} 는 이미 "${ACTIONS.find((a) => a.id === owner)?.label}"에 쓰고 있습니다.`);
        setEditing(null);
        return;
      }
      setConflict(null);
      setShortcuts({ ...settings, overrides: { ...settings.overrides, [editing]: [k] } });
      setEditing(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editing, bindings, settings, setShortcuts, mac]);

  useEffect(() => () => useApp.getState().set({ capturingKeys: false }), []);

  return (
    <Dialog title="단축키" width={620}>
      <div className="row gap">
        <label className="field inline">
          <span>프리셋</span>
          <select
            data-testid="shortcut-preset"
            value={settings.preset}
            onChange={(e) => {
              setConflict(null);
              setShortcuts({ preset: e.target.value, overrides: {} });
            }}
          >
            {Object.entries(PRESETS).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
          </select>
        </label>
        <button onClick={() => setShortcuts({ ...settings, overrides: {} })}>프리셋 값으로 되돌리기</button>
      </div>
      {conflict && <p data-testid="shortcut-conflict" className="warn">{conflict}</p>}
      <table className="shortcuts">
        <tbody>
          {ACTIONS.map((a) => (
            <tr key={a.id} data-action={a.id}>
              <td className="muted">{a.group}</td>
              <td>{a.label}</td>
              <td data-testid={`shortcut-keys-${a.id}`} className="mono">
                {editing === a.id ? '키를 누르세요… (Esc 취소)' : (bindings[a.id] ?? []).map((k) => displayKey(k, mac)).join(', ')}
              </td>
              <td><button data-testid={`shortcut-edit-${a.id}`} onClick={() => { setConflict(null); setEditing(a.id); }}>변경</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}
