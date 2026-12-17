/**
 * C1 로컬 전사 모델 파일 내주기: 프로젝트 `models/` 아래(`npm run models`로 받음). 로컬 실행 전용(OD-2).
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const TYPES: Record<string, string> = { '.json': 'application/json', '.txt': 'text/plain', '.onnx': 'application/octet-stream' };

export async function GET(_req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const parts = (await params).path;
  if (!parts.length || parts.some((p) => !/^[\w.@-]+$/.test(p) || p === '..')) return new Response('없음', { status: 404 });
  const root = path.join(process.cwd(), 'models');
  const file = path.join(root, ...parts);
  if (!file.startsWith(root + path.sep)) return new Response('없음', { status: 404 });
  try {
    const data = await readFile(file);
    return new Response(new Uint8Array(data), {
      headers: { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-length': String(data.length), 'cache-control': 'public, max-age=31536000, immutable' },
    });
  } catch {
    return new Response('모델 파일이 없습니다. `npm run models`로 받으세요.', { status: 404 });
  }
}
