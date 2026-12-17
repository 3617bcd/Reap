import { describe, it, expect } from 'vitest';
import { emptyHistory, push, undo, redo, jumpTo } from '@/model/history';
import { createProject } from '@/model/project';
import { addBin } from '@/model/commands';
import { framesToTimecode } from '@/model/time';
import { keyFromEvent } from '@/workspace/shortcuts';

describe('B10 history', () => {
  it('100회 되돌리기·다시 하기', () => {
    let p = createProject('t');
    let h = emptyHistory();
    for (let i = 0; i < 100; i++) {
      const cmd = addBin(`빈 ${i}`);
      const next = cmd.run(p);
      h = push(h, { label: cmd.label, before: p, after: next });
      p = next;
    }
    expect(p.bins).toHaveLength(100);
    for (let i = 0; i < 100; i++) ({ history: h, project: p } = undo(h, p));
    expect(p.bins).toHaveLength(0);
    expect(undo(h, p).project).toBe(p); // 더 없으면 그대로
    for (let i = 0; i < 100; i++) ({ history: h, project: p } = redo(h, p));
    expect(p.bins).toHaveLength(100);
    ({ history: h, project: p } = jumpTo(h, p, 49));
    expect(p.bins).toHaveLength(50);
    expect(h.past).toHaveLength(50);
    expect(h.future).toHaveLength(50);
  });
});

describe('OD-4 time', () => {
  it('프레임 정수를 타임코드로 표시만 한다', () => {
    expect(framesToTimecode(0, 30)).toBe('00:00:00:00');
    expect(framesToTimecode(30 * 61 + 5, 30)).toBe('00:01:01:05');
    expect(framesToTimecode(24 * 3600, 24)).toBe('01:00:00:00');
  });
});

describe('K3 keys', () => {
  it('Ctrl과 Cmd를 Mod로 합치고 code 기준으로 읽는다', () => {
    expect(keyFromEvent({ key: 'z', code: 'KeyZ', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })).toBe('Mod+Z');
    expect(keyFromEvent({ key: 'Z', code: 'KeyZ', ctrlKey: false, metaKey: true, altKey: false, shiftKey: true })).toBe('Mod+Shift+Z');
    expect(keyFromEvent({ key: '∫', code: 'KeyB', ctrlKey: false, metaKey: false, altKey: true, shiftKey: false })).toBe('Alt+B');
    expect(keyFromEvent({ key: 'Shift', code: 'ShiftLeft', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true })).toBeNull();
  });
});

import { parseTimecode } from '@/model/time';
describe('OD-4 timecode 입력', () => {
  it('타임코드·프레임 수를 정수 프레임으로 읽는다', () => {
    expect(parseTimecode('00:00:01:00', 30)).toBe(30);
    expect(parseTimecode('01:02:03:04', 24)).toBe(((3600 + 120 + 3) * 24) + 4);
    expect(parseTimecode('45', 30)).toBe(45);
    expect(parseTimecode('1:10', 30)).toBe(40);
    expect(parseTimecode('xx', 30)).toBeNull();
  });
});
