/**
 * H5 출처 정보(C2PA, Content Credentials). 내보낸 MP4에 서명한 출처 기록을 넣는다.
 *
 * 들어가는 것: 누가(서명 인증서·작성자), 무엇으로(이 편집기), 어떻게(만듦·AI 생성 미디어 사용 여부와 쓴 AI 기능).
 * 파일 모양(C2PA 2.x, BMFF):
 *   ftyp | uuid(C2PA, "manifest") | 나머지 상자(moov의 청크 위치는 uuid 크기만큼 민다)
 *   uuid 안 = JUMBF 매니페스트 저장소: c2pa > urn:c2pa:… > [c2pa.assertions > (c2pa.actions.v2, c2pa.hash.bmff.v3, …)], c2pa.claim.v2, c2pa.signature
 *   파일 해시(bmff v3) = SHA-256( 제외하지 않은 맨 위 상자마다 [8바이트 위치(빅엔디언) + 상자 바이트] ). 제외 = C2PA uuid·ftyp·mfra·free·skip
 *   서명 = COSE_Sign1(ES256, 분리 페이로드 = 클레임 CBOR), 보호 머리글에 인증서 사슬(x5chain)
 * 매니페스트 크기는 해시·서명 길이가 고정이라 미리 알 수 있다(빈 값으로 한 번 만들어 크기를 잰다).
 */
import { cborDecode, cborEncode, Tagged } from './cbor';
import { Sha256, sha256 } from './sha256';
import type { SigningIdentity } from './x509';

type Bytes = Uint8Array;

export const C2PA_UUID = Uint8Array.from([0xd8, 0xfe, 0xc3, 0xd6, 0x1b, 0x0e, 0x48, 0x3c, 0x92, 0x97, 0x58, 0x28, 0x87, 0x7e, 0xc4, 0x81]);
const JUMBF_UUID_SUFFIX = [0x00, 0x11, 0x00, 0x10, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71];
const jtype = (four: string) => Uint8Array.from([...new TextEncoder().encode(four), ...JUMBF_UUID_SUFFIX]);
const T = { store: jtype('c2pa'), manifest: jtype('c2ma'), assertions: jtype('c2as'), cbor: jtype('cbor'), claim: jtype('c2cl'), signature: jtype('c2cs') };

/** IPTC 디지털 출처 종류 */
export const SOURCE_TYPE = {
  composite: 'http://cv.iptc.org/newscodes/digitalsourcetype/compositeCapture',
  compositeAi: 'http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia',
  ai: 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia',
} as const;

const cat = (...xs: Bytes[]) => {
  const out = new Uint8Array(xs.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of xs) { out.set(x, o); o += x.length; }
  return out;
};
const be32 = (n: number) => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const be64 = (n: number) => cat(be32(Math.floor(n / 2 ** 32)), be32(n >>> 0));
const ascii = (s: string) => new TextEncoder().encode(s);
const box = (type: string, body: Bytes) => cat(be32(8 + body.length), ascii(type), body);

// ---------- JUMBF ----------
function jumd(type: Bytes, label: string): Bytes {
  return box('jumd', cat(type, Uint8Array.of(0x03), ascii(label), Uint8Array.of(0)));
}
const superbox = (type: Bytes, label: string, ...children: Bytes[]) => box('jumb', cat(jumd(type, label), ...children));

/** 단언(assertion) 상자와 그 해시(= 상자 내용, jumb 머리 8바이트를 뺀 부분의 SHA-256) */
function assertionBox(label: string, data: unknown): { box: Bytes; hash: Bytes } {
  const b = superbox(T.cbor, label, box('cbor', cborEncode(data)));
  return { box: b, hash: sha256(b.subarray(8)) };
}

// ---------- BMFF ----------
export interface TopBox { type: string; offset: number; size: number; header: number }

/** 맨 위 상자 목록(크기 0 = 파일 끝까지, 1 = 64비트 크기) */
export async function topBoxes(file: Blob): Promise<TopBox[]> {
  const out: TopBox[] = [];
  let off = 0;
  while (off + 8 <= file.size) {
    const h = new Uint8Array(await file.slice(off, off + 16).arrayBuffer());
    const dv = new DataView(h.buffer);
    let size = dv.getUint32(0);
    const type = String.fromCharCode(h[4], h[5], h[6], h[7]);
    let header = 8;
    if (size === 1) { size = dv.getUint32(8) * 2 ** 32 + dv.getUint32(12); header = 16; }
    else if (size === 0) size = file.size - off;
    if (size < header || off + size > file.size) throw new Error(`MP4 상자 구조가 깨졌습니다(${type} @${off})`);
    out.push({ type, offset: off, size, header });
    off += size;
  }
  return out;
}

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'udta', 'mvex', 'moof', 'traf']);

/** moov 안 stco·co64(청크 위치)를 모두 delta만큼 민다(제자리 변경) */
export function shiftChunkOffsets(moov: Bytes, delta: number) {
  const dv = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  const walk = (start: number, end: number) => {
    let o = start;
    while (o + 8 <= end) {
      let size = dv.getUint32(o);
      const type = String.fromCharCode(moov[o + 4], moov[o + 5], moov[o + 6], moov[o + 7]);
      let hdr = 8;
      if (size === 1) { size = dv.getUint32(o + 8) * 2 ** 32 + dv.getUint32(o + 12); hdr = 16; }
      else if (size === 0) size = end - o;
      if (size < hdr || o + size > end) return;
      if (CONTAINERS.has(type)) walk(o + hdr, o + size);
      else if (type === 'stco') {
        const n = dv.getUint32(o + hdr + 4);
        for (let i = 0; i < n; i++) {
          const p = o + hdr + 8 + i * 4;
          const v = dv.getUint32(p) + delta;
          if (v > 0xffffffff) throw new Error('파일이 4GB를 넘어 출처 정보를 넣지 못했습니다(stco)');
          dv.setUint32(p, v);
        }
      } else if (type === 'co64') {
        const n = dv.getUint32(o + hdr + 4);
        for (let i = 0; i < n; i++) {
          const p = o + hdr + 8 + i * 8;
          const v = dv.getUint32(p) * 2 ** 32 + dv.getUint32(p + 4) + delta;
          dv.setUint32(p, Math.floor(v / 2 ** 32));
          dv.setUint32(p + 4, v >>> 0);
        }
      }
      o += size;
    }
  };
  walk(8, moov.length);
}

const EXCLUDED = new Set(['ftyp', 'mfra', 'free', 'skip']);
const isC2paUuid = (head: Bytes) => C2PA_UUID.every((x, i) => head[8 + i] === x);

/** 조각(Blob 또는 바이트)을 차례로 읽어 해시에 넣는다 */
async function feed(h: Sha256, part: Blob | Bytes, onBytes?: (n: number) => void) {
  if (part instanceof Uint8Array) { h.update(part); onBytes?.(part.length); return; }
  const STEP = 8 << 20;
  for (let o = 0; o < part.size; o += STEP) {
    const b = new Uint8Array(await part.slice(o, Math.min(part.size, o + STEP)).arrayBuffer());
    h.update(b);
    onBytes?.(b.length);
  }
}

// ---------- 매니페스트 ----------
export interface ProvenanceInfo {
  title: string;
  /** 편집기 이름·버전 */
  generator: { name: string; version: string };
  /** 작성자(선택) */
  author?: string;
  /** 생성형 AI로 만든 미디어를 썼는가 */
  usesGenerated: boolean;
  /** 쓴 AI 기능(사람이 읽는 설명, 예: "배경 제거") */
  aiFeatures: string[];
  /** 쓴 원본 미디어 이름 */
  ingredients: string[];
  /** ISO 시각 */
  when: string;
}

/** c2pa.actions.v2 내용 */
export function actionsFor(info: ProvenanceInfo) {
  const agent = { name: info.generator.name, version: info.generator.version };
  const actions: Record<string, unknown>[] = [{
    action: 'c2pa.created',
    when: info.when,
    softwareAgent: agent,
    digitalSourceType: info.usesGenerated ? SOURCE_TYPE.compositeAi : SOURCE_TYPE.composite,
    description: `${info.ingredients.length}개 미디어를 편집해 만듦`,
  }];
  for (const f of info.aiFeatures) {
    actions.push({ action: 'c2pa.edited', when: info.when, softwareAgent: agent, digitalSourceType: SOURCE_TYPE.ai, description: f });
  }
  return { actions };
}

function buildStore(info: ProvenanceInfo, urn: string, fileHash: Bytes, sign: (claim: Bytes) => Bytes, chain: Bytes[]) {
  const assertions: { label: string; data: unknown }[] = [
    { label: 'c2pa.actions.v2', data: actionsFor(info) },
    {
      label: 'c2pa.hash.bmff.v3',
      data: {
        exclusions: [
          { xpath: '/uuid', data: [{ offset: 8, value: C2PA_UUID }] },
          { xpath: '/ftyp' }, { xpath: '/mfra' }, { xpath: '/free' }, { xpath: '/skip' },
        ],
        alg: 'sha256',
        hash: fileHash,
        name: 'jumbf manifest',
      },
    },
  ];
  if (info.author) {
    assertions.push({
      label: 'stds.schema-org.CreativeWork',
      data: { '@context': 'http://schema.org/', '@type': 'CreativeWork', author: [{ '@type': 'Person', name: info.author }] },
    });
  }
  const built = assertions.map((a) => ({ label: a.label, ...assertionBox(a.label, a.data) }));
  const claim = cborEncode({
    instanceID: `xmp:iid:${urn.slice('urn:c2pa:'.length)}`,
    claim_generator_info: { name: info.generator.name, version: info.generator.version },
    signature: `self#jumbf=/c2pa/${urn}/c2pa.signature`,
    created_assertions: built.map((b) => ({ url: `self#jumbf=c2pa.assertions/${b.label}`, hash: b.hash })),
    'dc:title': info.title,
    alg: 'sha256',
  });
  const prot = cborEncode(new Map<unknown, unknown>([[1, -7], [33, chain]]));
  const toSign = cborEncode(['Signature1', prot, new Uint8Array(0), claim]);
  const sig = sign(toSign);
  const cose = cborEncode(new Tagged(18, [prot, new Map(), null, sig]));
  const store = superbox(T.store, 'c2pa',
    superbox(T.manifest, urn,
      superbox(T.assertions, 'c2pa.assertions', ...built.map((b) => b.box)),
      superbox(T.claim, 'c2pa.claim.v2', box('cbor', claim)),
      superbox(T.signature, 'c2pa.signature', box('cbor', cose)),
    ));
  return { store, toSign };
}

/** C2PA uuid 상자(머리 + "manifest" + 0 + 8바이트 0 + JUMBF) */
const uuidBox = (store: Bytes) => box('uuid', cat(C2PA_UUID, Uint8Array.of(0, 0, 0, 0), ascii('manifest'), Uint8Array.of(0), new Uint8Array(8), store));

export interface EmbedResult { blob: Blob; manifestBytes: number; hash: Bytes; urn: string }

/**
 * MP4(BMFF) 파일에 출처 정보를 넣은 새 Blob을 만든다. 원래 파일은 바꾸지 않는다(새 Blob은 원래 파일 조각을 참조).
 * 이미 C2PA 상자가 있으면 거절한다(덧붙이는 이어 쓰기는 하지 않음).
 */
export async function embedC2pa(file: Blob, info: ProvenanceInfo, id: SigningIdentity, onProgress?: (p: number) => void): Promise<EmbedResult> {
  const boxes = await topBoxes(file);
  if (boxes[0]?.type !== 'ftyp') throw new Error('MP4 파일이 아닙니다(ftyp 없음)');
  for (const b of boxes) {
    if (b.type !== 'uuid') continue;
    const head = new Uint8Array(await file.slice(b.offset, b.offset + 24).arrayBuffer());
    if (isC2paUuid(head)) throw new Error('이미 출처 정보가 들어 있습니다');
  }
  const moovBox = boxes.find((b) => b.type === 'moov');
  if (!moovBox) throw new Error('MP4 moov 상자가 없습니다');
  if (boxes.some((b) => b.type === 'moof')) throw new Error('조각난(fragmented) MP4에는 아직 넣지 못합니다');
  const urn = `urn:c2pa:${crypto.randomUUID()}`;

  // 1) 빈 해시·빈 서명으로 크기를 잰다(길이가 같아서 실제 값으로 바꿔도 크기가 그대로다)
  const zeroSig = () => new Uint8Array(64);
  const probe = buildStore(info, urn, new Uint8Array(32), zeroSig, id.chain);
  const U = uuidBox(probe.store).length;
  const ftyp = boxes[0];
  const insertAt = ftyp.offset + ftyp.size;

  // 2) 새 배치: ftyp | uuid | (나머지, U만큼 뒤로). moov 청크 위치를 U만큼 민다
  const moov = new Uint8Array(await file.slice(moovBox.offset, moovBox.offset + moovBox.size).arrayBuffer());
  shiftChunkOffsets(moov, U);
  const rest = boxes.slice(1);
  const parts = (b: TopBox): Blob | Bytes => (b === moovBox ? moov : file.slice(b.offset, b.offset + b.size));

  // 3) 파일 해시(bmff v3)
  const h = new Sha256();
  const total = rest.reduce((n, b) => n + b.size, 0) || 1;
  let done = 0;
  for (const b of rest) {
    if (EXCLUDED.has(b.type)) continue;
    if (b.type === 'uuid') {
      const head = new Uint8Array(await file.slice(b.offset, b.offset + 24).arrayBuffer());
      if (isC2paUuid(head)) continue;
    }
    h.update(be64(b.offset + U));
    await feed(h, parts(b), (n) => { done += n; onProgress?.(done / total); });
  }
  const hash = h.digest();

  // 4) 서명. WebCrypto 서명은 비동기라 서명할 바이트를 먼저 만들고 서명한 뒤 같은 값으로 다시 만든다
  const first = buildStore(info, urn, hash, zeroSig, id.chain);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, id.key, first.toSign as BufferSource));
  const { store } = buildStore(info, urn, hash, () => sig, id.chain);
  const ub = uuidBox(store);
  if (ub.length !== U) throw new Error('출처 정보 크기가 달라졌습니다');
  const blob = new Blob([file.slice(0, insertAt), ub as BlobPart, ...rest.map((b) => parts(b) as BlobPart)], { type: file.type || 'video/mp4' });
  return { blob, manifestBytes: U, hash, urn };
}

// ---------- 읽기·확인(이 편집기가 넣은 모양) ----------
export interface ProvenanceReport {
  found: boolean;
  hashOk?: boolean;
  signatureOk?: boolean;
  signer?: string;
  title?: string;
  generator?: string;
  actions?: { action: string; digitalSourceType?: string; description?: string }[];
  author?: string;
  error?: string;
}

interface JBox { type: string; label?: string; body: Bytes; children?: JBox[]; content?: Bytes }

function parseJumbf(b: Bytes): JBox[] {
  const out: JBox[] = [];
  let o = 0;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  while (o + 8 <= b.length) {
    const size = dv.getUint32(o);
    const type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
    const body = b.subarray(o + 8, o + size);
    if (type === 'jumb') {
      const kids = parseJumbf(body);
      const d = kids[0];
      let label: string | undefined;
      if (d?.type === 'jumd' && d.body[16] & 2) {
        const s = d.body.subarray(17);
        label = new TextDecoder().decode(s.subarray(0, s.indexOf(0)));
      }
      out.push({ type, label, body, children: kids.slice(1) });
    } else out.push({ type, body, content: body });
    o += size;
    if (size < 8) break;
  }
  return out;
}

/** 인증서 DER에서 주체 CN(발급자 CN 다음에 나오므로 마지막 것, 표시용) */
function commonName(der: Bytes): string {
  const cn = [0x06, 0x03, 0x55, 0x04, 0x03];
  let found = '';
  for (let i = 0; i < der.length - 8; i++) {
    if (cn.every((x, k) => der[i + k] === x)) {
      const len = der[i + 6];
      found = new TextDecoder().decode(der.subarray(i + 7, i + 7 + len));
    }
  }
  return found;
}

/** DER로 된 SPKI를 서명 인증서에서 꺼낸다(간단한 TLV 걷기: tbs의 7번째 요소) */
function spkiOf(der: Bytes): Bytes {
  const read = (o: number) => {
    let len = der[o + 1];
    let hdr = 2;
    if (len & 0x80) { const n = len & 0x7f; len = 0; for (let k = 0; k < n; k++) len = len * 256 + der[o + 2 + k]; hdr = 2 + n; }
    return { start: o, hdr, len, end: o + hdr + len };
  };
  const cert = read(0);
  const tbs = read(cert.start + cert.hdr);
  let o = tbs.start + tbs.hdr;
  const items: { start: number; end: number; tag: number }[] = [];
  while (o < tbs.end) { const t = read(o); items.push({ start: o, end: t.end, tag: der[o] }); o = t.end; }
  const base = items[0]?.tag === 0xa0 ? 1 : 0; // [0] 버전
  const spki = items[base + 5];
  return der.slice(spki.start, spki.end);
}

/** 파일에서 출처 정보를 찾아 해시와 서명을 확인한다(신뢰 목록 확인은 하지 않는다) */
export async function readC2pa(file: Blob): Promise<ProvenanceReport> {
  try {
    const boxes = await topBoxes(file);
    let found: TopBox | undefined;
    for (const b of boxes) {
      if (b.type !== 'uuid') continue;
      const head = new Uint8Array(await file.slice(b.offset, b.offset + 24).arrayBuffer());
      if (isC2paUuid(head)) { found = b; break; }
    }
    if (!found) return { found: false };
    const raw = new Uint8Array(await file.slice(found.offset, found.offset + found.size).arrayBuffer());
    const after = raw.indexOf(0, 28); // "manifest" 끝
    const store = parseJumbf(raw.subarray(after + 1 + 8))[0];
    const man = store.children?.[store.children.length - 1];
    if (!man?.children) return { found: true, error: '매니페스트를 읽지 못했습니다' };
    const byLabel = (l: string) => man.children!.find((c) => c.label === l);
    const asr = byLabel('c2pa.assertions');
    const claimBox = byLabel('c2pa.claim.v2');
    const sigBox = byLabel('c2pa.signature');
    const content = (j?: JBox) => j?.children?.find((c) => c.type === 'cbor')?.content;
    const claimBytes = content(claimBox);
    const sigBytes = content(sigBox);
    if (!asr || !claimBytes || !sigBytes) return { found: true, error: '매니페스트 상자가 빠졌습니다' };
    const claim = cborDecode(claimBytes) as Record<string, unknown>;
    const cose = cborDecode(sigBytes) as Tagged;
    const [prot, , , sig] = cose.value as [Bytes, unknown, unknown, Bytes];
    const ph = cborDecode(prot) as Map<number, unknown>;
    const chain = (ph instanceof Map ? ph.get(33) : undefined) as Bytes[] | Bytes | undefined;
    const leaf = Array.isArray(chain) ? chain[0] : chain;
    let signatureOk = false;
    if (leaf) {
      const key = await crypto.subtle.importKey('spki', spkiOf(leaf) as BufferSource, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      signatureOk = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig as BufferSource, cborEncode(['Signature1', prot, new Uint8Array(0), claimBytes]) as BufferSource);
    }
    // 단언 해시와 파일 해시
    const asBoxes = asr.children ?? [];
    let hashOk = true;
    const created = (claim.created_assertions as { url: string; hash: Bytes }[]) ?? [];
    for (const ref of created) {
      const label = ref.url.split('/').pop();
      const a = asBoxes.find((x) => x.label === label);
      if (!a || !sha256(a.body).every((x, i) => x === ref.hash[i])) hashOk = false;
    }
    const get = (l: string) => { const a = asBoxes.find((x) => x.label === l); const c = a && content(a); return c ? (cborDecode(c) as Record<string, unknown>) : undefined; };
    const bm = get('c2pa.hash.bmff.v3');
    if (bm) {
      const h = new Sha256();
      for (const b of boxes) {
        if (EXCLUDED.has(b.type) || b === found) continue;
        if (b.type === 'uuid') {
          const head = new Uint8Array(await file.slice(b.offset, b.offset + 24).arrayBuffer());
          if (isC2paUuid(head)) continue;
        }
        h.update(be64(b.offset));
        await feed(h, file.slice(b.offset, b.offset + b.size));
      }
      const want = bm.hash as Bytes;
      if (!h.digest().every((x, i) => x === want[i])) hashOk = false;
    } else hashOk = false;
    const acts = get('c2pa.actions.v2') as { actions?: { action: string; digitalSourceType?: string; description?: string }[] } | undefined;
    const cw = get('stds.schema-org.CreativeWork') as { author?: { name: string }[] } | undefined;
    const gen = claim.claim_generator_info as { name?: string; version?: string } | undefined;
    return {
      found: true, hashOk, signatureOk, signer: leaf ? commonName(leaf) : undefined, title: claim['dc:title'] as string,
      generator: gen ? `${gen.name ?? ''} ${gen.version ?? ''}`.trim() : undefined,
      actions: acts?.actions?.map((a) => ({ action: a.action, digitalSourceType: a.digitalSourceType, description: a.description })),
      author: cw?.author?.[0]?.name,
    };
  } catch (e) {
    return { found: false, error: (e as Error).message };
  }
}
