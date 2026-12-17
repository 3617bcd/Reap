/**
 * C1 ONNX 실행기(WebAssembly) 파일을 같은 컴퓨터에서 내준다(외부 CDN을 쓰지 않는다). 로컬 실행 전용(OD-2).
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  if (!/^ort-wasm[\w.-]*\.(wasm|mjs)$/.test(file)) return new Response('없음', { status: 404 });
  try {
    const data = await readFile(path.join(process.cwd(), 'node_modules', 'onnxruntime-web', 'dist', file));
    return new Response(new Uint8Array(data), {
      headers: { 'content-type': file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript', 'cache-control': 'public, max-age=31536000, immutable' },
    });
  } catch {
    return new Response('없음', { status: 404 });
  }
}
