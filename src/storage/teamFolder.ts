/**
 * I1 팀 폴더 읽기·쓰기. 실제로는 File System Access 폴더 핸들(동기화 폴더·NAS), 시험에서는 같은 모양의 가짜 폴더
 * (`window.__reaTeamDir`)를 쓴다. 파일은 JSON 글 두 개뿐이다(project.rea-team.json · edit.lock.json).
 */
export interface TeamDir {
  name: string;
  read(file: string): Promise<string | null>;
  write(file: string, text: string): Promise<void>;
  remove(file: string): Promise<void>;
  /** 쓰기 권한 확인(필요하면 묻는다). 시험용 폴더는 늘 true */
  ensure?(): Promise<boolean>;
}

type Handle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>;
};

export function fromHandle(h: FileSystemDirectoryHandle): TeamDir {
  const d = h as Handle;
  return {
    name: h.name,
    async read(file) {
      try {
        const f = await (await h.getFileHandle(file)).getFile();
        return await f.text();
      } catch { return null; }
    },
    async write(file, text) {
      const fh = await h.getFileHandle(file, { create: true });
      const w = await fh.createWritable();
      await w.write(text);
      await w.close();
    },
    async remove(file) {
      try { await h.removeEntry(file); } catch { /* 이미 없음 */ }
    },
    async ensure() {
      if (!d.queryPermission) return true;
      if ((await d.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
      return (await d.requestPermission?.({ mode: 'readwrite' })) === 'granted';
    },
  };
}

type Win = Window & { __reaTeamDir?: TeamDir; showDirectoryPicker?: (o?: { mode?: 'readwrite'; id?: string }) => Promise<FileSystemDirectoryHandle> };

/** 시험용 가짜 폴더가 있으면 그것 */
export const testDir = (): TeamDir | null => (typeof window !== 'undefined' ? (window as Win).__reaTeamDir ?? null : null);

/** 폴더 고르기. 고른 핸들도 돌려준다(새로고침 뒤 다시 쓰려고 IndexedDB에 둔다) */
export async function pickTeamDir(): Promise<{ dir: TeamDir; handle?: FileSystemDirectoryHandle } | null> {
  const t = testDir();
  if (t) return { dir: t };
  const w = window as Win;
  if (!w.showDirectoryPicker) return null;
  try {
    const handle = await w.showDirectoryPicker({ mode: 'readwrite', id: 'rea-team' });
    return { dir: fromHandle(handle), handle };
  } catch { return null; }
}

export async function readJson(dir: TeamDir, file: string): Promise<unknown> {
  const t = await dir.read(file);
  if (t === null) return null;
  try { return JSON.parse(t); } catch { return null; }
}
