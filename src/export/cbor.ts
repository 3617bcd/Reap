/**
 * H5 출처 정보에 쓰는 작은 CBOR(RFC 8949) 부호기·해독기. 정해진 순서대로 쓴다(넣은 순서 = 쓰는 순서).
 * 지원: 정수, 바이트열, 글, 배열, 맵(글·정수 키), 태그, true·false·null.
 */
export class Tagged { constructor(public tag: number, public value: unknown) {} }

function head(major: number, n: number | bigint, out: number[]) {
  const v = BigInt(n);
  if (v < 24n) out.push((major << 5) | Number(v));
  else if (v < 0x100n) out.push((major << 5) | 24, Number(v));
  else if (v < 0x10000n) out.push((major << 5) | 25, Number(v >> 8n) & 255, Number(v) & 255);
  else if (v < 0x100000000n) out.push((major << 5) | 26, ...[24n, 16n, 8n, 0n].map((s) => Number((v >> s) & 255n)));
  else out.push((major << 5) | 27, ...[56n, 48n, 40n, 32n, 24n, 16n, 8n, 0n].map((s) => Number((v >> s) & 255n)));
}

function enc(v: unknown, out: number[]) {
  if (v === null || v === undefined) { out.push(0xf6); return; }
  if (v === true) { out.push(0xf5); return; }
  if (v === false) { out.push(0xf4); return; }
  if (typeof v === 'number' || typeof v === 'bigint') {
    if (typeof v === 'number' && !Number.isInteger(v)) throw new Error('CBOR: 소수는 쓰지 않는다');
    const b = BigInt(v);
    if (b >= 0n) head(0, b, out); else head(1, -1n - b, out);
    return;
  }
  if (typeof v === 'string') {
    const b = new TextEncoder().encode(v);
    head(3, b.length, out);
    for (const x of b) out.push(x);
    return;
  }
  if (v instanceof Uint8Array) {
    head(2, v.length, out);
    for (let i = 0; i < v.length; i++) out.push(v[i]);
    return;
  }
  if (v instanceof Tagged) { head(6, v.tag, out); enc(v.value, out); return; }
  if (Array.isArray(v)) { head(4, v.length, out); for (const x of v) enc(x, out); return; }
  if (v instanceof Map) {
    head(5, v.size, out);
    for (const [k, x] of v) { enc(k, out); enc(x, out); }
    return;
  }
  if (typeof v === 'object') {
    const ents = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    head(5, ents.length, out);
    for (const [k, x] of ents) { enc(k, out); enc(x, out); }
    return;
  }
  throw new Error(`CBOR: 쓸 수 없는 값 ${typeof v}`);
}

export function cborEncode(v: unknown): Uint8Array {
  const out: number[] = [];
  enc(v, out);
  return Uint8Array.from(out);
}

/** 해독(확인·시험용). 맵은 키가 글이면 객체, 아니면 Map */
export function cborDecode(b: Uint8Array): unknown {
  let i = 0;
  const len = (ai: number): number => {
    if (ai < 24) return ai;
    if (ai === 24) return b[i++];
    if (ai === 25) { const v = (b[i] << 8) | b[i + 1]; i += 2; return v; }
    if (ai === 26) { const v = ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]; i += 4; return v; }
    if (ai === 27) { let v = 0; for (let k = 0; k < 8; k++) v = v * 256 + b[i + k]; i += 8; return v; }
    throw new Error('CBOR: 길이 형식');
  };
  const item = (): unknown => {
    const ib = b[i++];
    const major = ib >> 5;
    const ai = ib & 31;
    switch (major) {
      case 0: return len(ai);
      case 1: return -1 - len(ai);
      case 2: { const n = len(ai); const v = b.slice(i, i + n); i += n; return v; }
      case 3: { const n = len(ai); const v = new TextDecoder().decode(b.subarray(i, i + n)); i += n; return v; }
      case 4: { const n = len(ai); return Array.from({ length: n }, item); }
      case 5: {
        const n = len(ai);
        const m = new Map<unknown, unknown>();
        for (let k = 0; k < n; k++) { const key = item(); m.set(key, item()); }
        return [...m.keys()].every((k) => typeof k === 'string') ? Object.fromEntries(m) : m;
      }
      case 6: { const t = len(ai); return new Tagged(t, item()); }
      case 7: return ai === 20 ? false : ai === 21 ? true : null;
    }
    throw new Error('CBOR: 알 수 없는 형식');
  };
  return item();
}
