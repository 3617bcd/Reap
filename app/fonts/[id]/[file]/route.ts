/**
 * D7 웹 글꼴 파일 내주기: node_modules/@fontsource/<id>/ 의 woff2·unicode.json.
 * 목록(`fontList.ts`)에 있는 글꼴만 내준다. 로컬 실행 전용(OD-2 배포 안 함).
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fontPathOk } from '@/engine/fontList';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const { id, file } = await params;
  if (!fontPathOk(id, file)) return new Response('글꼴을 찾지 못했습니다.', { status: 404 });
  const dir = path.join(process.cwd(), 'node_modules', '@fontsource', id);
  try {
    const data = await readFile(file === 'unicode.json' ? path.join(dir, 'unicode.json') : path.join(dir, 'files', file));
    return new Response(new Uint8Array(data), {
      headers: {
        'content-type': file.endsWith('.json') ? 'application/json' : 'font/woff2',
        'cache-control': 'public, max-age=31536000, immutable',
      },
    });
  } catch {
    return new Response('글꼴을 찾지 못했습니다.', { status: 404 });
  }
}
