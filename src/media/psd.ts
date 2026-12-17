/**
 * D6 PSD 평면화: 파일 끝의 "합쳐진 그림"(composite, 모든 레이어를 합친 결과)만 읽는다. 레이어는 읽지 않는다.
 * 지원: PSD(버전 1)·PSB(버전 2, 큰 문서), 8·16비트, RGB·회색조·CMYK, 압축 없음·RLE(PackBits).
 * RGB에 네 번째 채널(회색조는 두 번째)이 있으면 투명도로 쓴다.
 * 한계: 저장할 때 "호환성 최대화"를 끈 파일은 합쳐진 그림이 비어 있을 수 있다. 32비트·Lab·색인 색은 거절한다.
 * 순수 함수(창·워커·Node 공용).
 */
export interface PsdImage { width: number; height: number; data: Uint8ClampedArray }

export function parsePsd(buf: ArrayBuffer): PsdImage {
  const v = new DataView(buf);
  if (buf.byteLength < 26 || v.getUint32(0) !== 0x38425053) throw new Error('PSD 파일이 아닙니다.');
  const version = v.getUint16(4);
  if (version !== 1 && version !== 2) throw new Error(`알 수 없는 PSD 버전(${version})입니다.`);
  const psb = version === 2;
  const channels = v.getUint16(12);
  const height = v.getUint32(14);
  const width = v.getUint32(18);
  const depth = v.getUint16(22);
  const mode = v.getUint16(24);
  const base = mode === 3 ? 3 : mode === 1 ? 1 : mode === 4 ? 4 : 0;
  if (!base) throw new Error(`지원하지 않는 색 모드입니다(${mode}). RGB·회색조·CMYK만 읽습니다.`);
  if (depth !== 8 && depth !== 16) throw new Error(`지원하지 않는 비트 깊이입니다(${depth}비트). 8·16비트만 읽습니다.`);
  if (channels < base) throw new Error('채널 수가 색 모드보다 적습니다.');
  if (!width || !height || width * height > 16384 * 16384) throw new Error('그림 크기가 올바르지 않습니다.');

  let o = 26;
  const skip32 = () => { o += 4 + v.getUint32(o); };
  skip32(); // 색 모드 데이터
  skip32(); // 이미지 리소스
  if (psb) o += 8 + Number(v.getBigUint64(o)); // 레이어·마스크 정보
  else skip32();
  if (o + 2 > buf.byteLength) throw new Error('합쳐진 그림이 없습니다.');
  const compression = v.getUint16(o);
  o += 2;

  const bpc = depth / 8;
  const rowBytes = width * bpc;
  const used = Math.min(channels, base + 1);
  const planes: Uint8Array[] = [];
  const bytes = new Uint8Array(buf);
  if (compression === 0) {
    for (let c = 0; c < used; c++) {
      const start = o + c * rowBytes * height;
      if (start + rowBytes * height > buf.byteLength) throw new Error('그림 데이터가 잘렸습니다.');
      planes.push(bytes.subarray(start, start + rowBytes * height));
    }
  } else if (compression === 1) {
    const cnt = psb ? 4 : 2;
    const counts: number[] = [];
    for (let i = 0; i < channels * height; i++) counts.push(psb ? v.getUint32(o + i * cnt) : v.getUint16(o + i * cnt));
    let p = o + channels * height * cnt;
    for (let c = 0; c < used; c++) {
      const out = new Uint8Array(rowBytes * height);
      for (let y = 0; y < height; y++) {
        const len = counts[c * height + y];
        unpackBits(bytes, p, p + len, out, y * rowBytes, rowBytes);
        p += len;
      }
      planes.push(out);
    }
  } else {
    throw new Error(`지원하지 않는 압축 방식입니다(${compression}).`);
  }

  const n = width * height;
  const data = new Uint8ClampedArray(n * 4);
  const at = (c: number, i: number) => planes[c][i * bpc]; // 16비트는 위 바이트
  const alpha = channels > base;
  for (let i = 0; i < n; i++) {
    let r: number; let g: number; let b: number;
    if (base === 3) { r = at(0, i); g = at(1, i); b = at(2, i); }
    else if (base === 1) { r = g = b = at(0, i); }
    else {
      // CMYK는 반전 저장(255 = 잉크 없음): R = C'·K'/255
      const k = at(3, i);
      r = (at(0, i) * k) / 255; g = (at(1, i) * k) / 255; b = (at(2, i) * k) / 255;
    }
    data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b;
    data[i * 4 + 3] = alpha ? at(base, i) : 255;
  }
  return { width, height, data };
}

/** PackBits 한 줄 풀기 */
function unpackBits(src: Uint8Array, from: number, to: number, out: Uint8Array, at: number, len: number) {
  let i = from;
  let j = at;
  const end = at + len;
  while (i < to && j < end) {
    const n = src[i++];
    if (n < 128) { const c = Math.min(n + 1, end - j); out.set(src.subarray(i, i + c), j); i += n + 1; j += c; }
    else if (n > 128) { const c = Math.min(257 - n, end - j); out.fill(src[i++], j, j + c); j += c; }
    // 128 = 건너뛴다
  }
}
