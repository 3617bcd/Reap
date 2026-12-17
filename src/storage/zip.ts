/**
 * 압축 없는(저장 방식) ZIP 쓰기·읽기. A1 "사용 미디어 모으기" 묶음 파일용.
 * 미디어는 이미 압축된 형식이라 다시 압축하지 않는다. 파일 내용은 Blob 조각으로 이어 붙여 메모리에 복사하지 않는다(CRC 계산만 스트림으로 읽는다).
 * ZIP64는 쓰지 않으므로 파일 하나·묶음 전체가 4GB를 넘으면 거절한다.
 */
const LIMIT = 0xffffffff;

let table: Uint32Array | null = null;
function crcTable() {
  if (table) return table;
  table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}

export function crc32(data: Uint8Array, crc = 0): number {
  const t = crcTable();
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < data.length; i++) c = t[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function crcOfBlob(b: Blob, onBytes?: (n: number) => void): Promise<number> {
  let crc = 0;
  const reader = b.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    crc = crc32(value, crc);
    onBytes?.(value.length);
  }
  return crc;
}

const enc = new TextEncoder();

function dosTime(d: Date) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

export interface ZipInput { name: string; data: Blob }

export async function makeZip(entries: ZipInput[], onProgress?: (done: number, total: number) => void): Promise<Blob> {
  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  const total = entries.reduce((n, e) => n + e.data.size, 0);
  let read = 0;
  const { time, date } = dosTime(new Date());
  for (const e of entries) {
    if (e.data.size >= LIMIT) throw new Error(`${e.name}: 4GB가 넘는 파일은 묶지 못합니다.`);
    const name = new Uint8Array(enc.encode(e.name));
    const crc = await crcOfBlob(e.data, (n) => { read += n; onProgress?.(read, total); });
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // 이름은 UTF-8
    local.setUint16(8, 0, true); // 저장 방식
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, e.data.size, true);
    local.setUint32(22, e.data.size, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(local.buffer, name, e.data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, time, true);
    cd.setUint16(14, date, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, e.data.size, true);
    cd.setUint32(24, e.data.size, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    const row = new Uint8Array(46 + name.length);
    row.set(new Uint8Array(cd.buffer), 0);
    row.set(name, 46);
    central.push(row);
    offset += 30 + name.length + e.data.size;
    if (offset >= LIMIT) throw new Error('묶음이 4GB를 넘습니다.');
  }
  const cdSize = central.reduce((n, r) => n + r.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

/** 저장 방식 ZIP의 항목을 Blob 조각으로 돌려준다(내용을 복사하지 않는다) */
export async function readZip(file: Blob): Promise<Map<string, Blob>> {
  const tailLen = Math.min(file.size, 22 + 0xffff);
  const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('ZIP 파일이 아닙니다.');
  const count = tail.getUint16(eocd + 10, true);
  const cdSize = tail.getUint32(eocd + 12, true);
  const cdOff = tail.getUint32(eocd + 16, true);
  const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const out = new Map<string, Blob>();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (cd.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP 목록이 깨졌습니다.');
    const method = cd.getUint16(p + 10, true);
    const size = cd.getUint32(p + 20, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    const local = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    if (method !== 0) throw new Error(`${name}: 압축된 항목은 읽지 못합니다(이 편집기가 만든 묶음만 읽습니다).`);
    const lh = new DataView(await file.slice(local, local + 30).arrayBuffer());
    const start = local + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    out.set(name, file.slice(start, start + size));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
