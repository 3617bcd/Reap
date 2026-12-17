'use client';
import { useEffect, useRef, useState } from 'react';
import { APP_NAME } from '@/appInfo';

export interface MenuItem {
  id: string;
  label: string;
  hint?: string;
  disabled?: boolean;
  checked?: boolean;
  run: () => void;
}
export interface MenuGroup { id: string; label: string; items: (MenuItem | 'sep')[] }

export function MenuBar({ groups, right }: { groups: MenuGroup[]; right?: React.ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, []);
  /**
   * K6 키보드: 메뉴 막대(F10으로 들어옴)에서 왼쪽·오른쪽 = 다른 메뉴, 아래·Enter·Space = 열고 첫 항목,
   * 열린 메뉴에서 위·아래 = 항목 이동, Home·End, Esc = 닫고 메뉴 이름으로, Tab = 닫기
   */
  const focusIn = (gid: string, which: 'first' | 'last' | 'button') => requestAnimationFrame(() => {
    const root = ref.current;
    if (!root) return;
    if (which === 'button') { (root.querySelector(`[data-testid="menu-${gid}"]`) as HTMLElement | null)?.focus(); return; }
    const items = [...root.querySelectorAll<HTMLButtonElement>(`[data-menu="${gid}"] [role="menuitem"]:not(:disabled)`)];
    (which === 'first' ? items[0] : items[items.length - 1])?.focus();
  });
  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const ids = groups.map((g) => g.id);
    const inItem = t.getAttribute('role') === 'menuitem';
    const gid = inItem ? t.closest('[data-menu]')?.getAttribute('data-menu') : t.dataset.testid?.replace(/^menu-/, '');
    if (!gid || !ids.includes(gid)) return;
    const i = ids.indexOf(gid);
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowLeft') {
      const n = ids[(i + (k === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length];
      if (open) { setOpen(n); focusIn(n, 'first'); } else focusIn(n, 'button');
    } else if (!inItem && (k === 'ArrowDown' || k === 'Enter' || k === ' ')) { setOpen(gid); focusIn(gid, 'first'); }
    else if (!inItem && k === 'ArrowUp') { setOpen(gid); focusIn(gid, 'last'); }
    else if (inItem && (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Home' || k === 'End')) {
      const items = [...(t.closest('[data-menu]')?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
      const j = items.indexOf(t as HTMLButtonElement);
      const to = k === 'Home' ? 0 : k === 'End' ? items.length - 1 : (j + (k === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[to]?.focus();
    } else if (k === 'Escape') { setOpen(null); focusIn(gid, 'button'); }
    else if (k === 'Tab') { setOpen(null); return; }
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div className="menubar" ref={ref}>
      <span className="brand" title="임시 이름(OD-1)">{APP_NAME}</span>
      <nav data-tour="menubar" role="menubar" aria-label="메뉴" onKeyDown={onKey}>
        {groups.map((g) => (
          <div key={g.id} className="menu">
            <button data-testid={`menu-${g.id}`} aria-haspopup="menu" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? null : g.id)} onMouseEnter={() => open && setOpen(g.id)}>
              {g.label}
            </button>
            {open === g.id && (
              <ul role="menu" data-menu={g.id} aria-label={g.label}>
                {g.items.map((it, i) =>
                  it === 'sep' ? <li key={`s${i}`} className="sep" role="separator" /> : (
                    <li key={it.id} role="none">
                      <button role="menuitem" data-testid={`menuitem-${it.id}`} disabled={it.disabled} aria-checked={it.checked} onClick={() => { setOpen(null); it.run(); }}>
                        <span>{it.checked !== undefined ? (it.checked ? '✓ ' : '   ') : ''}{it.label}</span>
                        {it.hint && <kbd>{it.hint}</kbd>}
                      </button>
                    </li>
                  ),
                )}
              </ul>
            )}
          </div>
        ))}
      </nav>
      <div className="menubar-right">{right}</div>
    </div>
  );
}
