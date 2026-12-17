/** OPFS: 앱이 만든 파일(프록시, 자료 라이브러리)만 둔다. 사용자 원본은 여기에 복사하지 않는다. */
async function dirFor(path: string, create: boolean) {
  const parts = path.split('/');
  const name = parts.pop()!;
  let dir = await navigator.storage.getDirectory();
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
  return { dir, name };
}

export async function opfsWritable(path: string) {
  const { dir, name } = await dirFor(path, true);
  const fh = await dir.getFileHandle(name, { create: true });
  return fh.createWritable();
}

/** 파일 손잡이(H5 출처 정보를 넣고 다시 쓸 때) */
export async function opfsFileHandle(path: string) {
  const { dir, name } = await dirFor(path, true);
  return dir.getFileHandle(name, { create: true });
}

export async function opfsWrite(path: string, data: Blob) {
  const w = await opfsWritable(path);
  await w.write(data);
  await w.close();
}

export async function opfsRead(path: string): Promise<File | null> {
  try {
    const { dir, name } = await dirFor(path, false);
    return await (await dir.getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}

export async function opfsRemove(path: string) {
  try {
    const { dir, name } = await dirFor(path, false);
    await dir.removeEntry(name);
  } catch {
    /* 없으면 그대로 */
  }
}
