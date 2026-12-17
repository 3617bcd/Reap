/**
 * H5 서명용 인증서를 이 브라우저에서 만든다(ASN.1 DER을 직접 쓴다).
 * 뿌리 인증서(자기 서명, 인증서 발급용) 하나와 그것이 발급한 서명 인증서 하나. 키는 ECDSA P-256(WebCrypto).
 * 이 인증서는 이 컴퓨터가 만든 것이라 다른 프로그램에서는 "신뢰 목록에 없는 서명"으로 보인다(위조 여부·내용 확인은 된다).
 */
type Bytes = Uint8Array;

const cat = (...xs: Bytes[]) => {
  const out = new Uint8Array(xs.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of xs) { out.set(x, o); o += x.length; }
  return out;
};

function tlv(tag: number, body: Bytes): Bytes {
  const n = body.length;
  const len = n < 128 ? [n] : n < 256 ? [0x81, n] : n < 65536 ? [0x82, n >> 8, n & 255] : [0x83, n >> 16, (n >> 8) & 255, n & 255];
  return cat(Uint8Array.from([tag, ...len]), body);
}
const seq = (...xs: Bytes[]) => tlv(0x30, cat(...xs));
const set = (...xs: Bytes[]) => tlv(0x31, cat(...xs));
const octet = (b: Bytes) => tlv(0x04, b);
const utf8 = (s: string) => tlv(0x0c, new TextEncoder().encode(s));
const bool = (v: boolean) => tlv(0x01, Uint8Array.of(v ? 0xff : 0));
const explicit = (n: number, b: Bytes) => tlv(0xa0 + n, b);

function intBytes(b: Bytes): Bytes {
  let i = 0;
  while (i < b.length - 1 && b[i] === 0) i++;
  const v = b.subarray(i);
  return tlv(0x02, v[0] & 0x80 ? cat(Uint8Array.of(0), v) : v);
}
const int = (n: number) => intBytes(Uint8Array.from([n >> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]));

function oid(s: string): Bytes {
  const p = s.split('.').map(Number);
  const out = [40 * p[0] + p[1]];
  for (const v of p.slice(2)) {
    const tmp = [v & 0x7f];
    let x = v >> 7;
    while (x) { tmp.unshift((x & 0x7f) | 0x80); x >>= 7; }
    out.push(...tmp);
  }
  return tlv(0x06, Uint8Array.from(out));
}

function time(d: Date): Bytes {
  const p = (n: number) => String(n).padStart(2, '0');
  const y = d.getUTCFullYear();
  const s = `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return y < 2050 ? tlv(0x17, new TextEncoder().encode(`${p(y % 100)}${s}`)) : tlv(0x18, new TextEncoder().encode(`${y}${s}`));
}

const name = (cn: string, o: string) => seq(set(seq(oid('2.5.4.3'), utf8(cn))), set(seq(oid('2.5.4.10'), utf8(o))));
const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));
const ext = (id: string, critical: boolean, value: Bytes) => seq(oid(id), ...(critical ? [bool(true)] : []), octet(value));

/** WebCrypto의 r||s(64바이트) 서명 → X.509가 쓰는 DER SEQUENCE{r, s} */
export function rawToDer(sig: Bytes): Bytes {
  return seq(intBytes(sig.subarray(0, 32)), intBytes(sig.subarray(32)));
}

/** SPKI 안 공개 키 비트열(키 식별자 계산용) */
function spkiKeyBits(spki: Bytes): Bytes {
  // SubjectPublicKeyInfo = SEQ { SEQ alg, BIT STRING key }. P-256이면 맨 끝 65바이트가 키
  return spki.subarray(spki.length - 65);
}

async function sha1(b: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest('SHA-1', b as BufferSource));
}

async function signDer(key: CryptoKey, data: Bytes): Promise<Bytes> {
  const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, data as BufferSource));
  return rawToDer(raw);
}

interface CertSpec {
  serial: Bytes;
  issuer: Bytes;
  subject: Bytes;
  spki: Bytes;
  notBefore: Date;
  notAfter: Date;
  extensions: Bytes[];
}

async function makeCert(c: CertSpec, signer: CryptoKey): Promise<Bytes> {
  const tbs = seq(
    explicit(0, int(2)), intBytes(c.serial), ECDSA_SHA256, c.issuer, seq(time(c.notBefore), time(c.notAfter)), c.subject, c.spki,
    explicit(3, seq(...c.extensions)),
  );
  const sig = await signDer(signer, tbs);
  return seq(tbs, ECDSA_SHA256, tlv(0x03, cat(Uint8Array.of(0), sig)));
}

export interface SigningIdentity {
  /** 서명 키(내보낼 수 없음, IndexedDB에 그대로 저장) */
  key: CryptoKey;
  /** [서명 인증서, 뿌리 인증서] DER */
  chain: Bytes[];
  /** 서명 인증서 이름 */
  name: string;
  createdAt: number;
  /** 사용자가 가져온 인증서인가 */
  imported?: boolean;
}

const ecGen = () => crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as Promise<CryptoKeyPair>;

/** 뿌리·서명 인증서 한 벌을 새로 만든다 */
export async function createIdentity(label: string, org = 'REA local'): Promise<SigningIdentity> {
  const root = await ecGen();
  const leaf = await ecGen();
  const rootSpki = new Uint8Array(await crypto.subtle.exportKey('spki', root.publicKey));
  const leafSpki = new Uint8Array(await crypto.subtle.exportKey('spki', leaf.publicKey));
  const rootSki = await sha1(spkiKeyBits(rootSpki));
  const leafSki = await sha1(spkiKeyBits(leafSpki));
  const now = Date.now();
  const nb = new Date(now - 24 * 3600_000);
  const rootName = name(`${label} 뿌리`, org);
  const leafName = name(label, org);
  const serial = () => { const s = crypto.getRandomValues(new Uint8Array(16)); s[0] &= 0x7f; s[0] |= 0x10; return s; };
  const rootCert = await makeCert({
    serial: serial(), issuer: rootName, subject: rootName, spki: rootSpki, notBefore: nb, notAfter: new Date(now + 20 * 365 * 24 * 3600_000),
    extensions: [
      ext('2.5.29.19', true, seq(bool(true))),
      ext('2.5.29.15', true, tlv(0x03, Uint8Array.of(1, 0x06))), // keyCertSign, cRLSign
      ext('2.5.29.14', false, octet(rootSki)),
    ],
  }, root.privateKey);
  const leafCert = await makeCert({
    serial: serial(), issuer: rootName, subject: leafName, spki: leafSpki, notBefore: nb, notAfter: new Date(now + 10 * 365 * 24 * 3600_000),
    extensions: [
      ext('2.5.29.19', true, seq()),
      ext('2.5.29.15', true, tlv(0x03, Uint8Array.of(7, 0x80))), // digitalSignature
      ext('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.4'))), // emailProtection(C2PA 서명 용도로 허용)
      ext('2.5.29.14', false, octet(leafSki)),
      ext('2.5.29.35', false, seq(tlv(0x80, rootSki))),
    ],
  }, root.privateKey);
  // 서명 키는 내보낼 수 없게 다시 가져와 둔다(뿌리 키는 버린다: 더 발급하지 않는다)
  const pk8 = await crypto.subtle.exportKey('pkcs8', leaf.privateKey);
  const key = await crypto.subtle.importKey('pkcs8', pk8, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return { key, chain: [leafCert, rootCert], name: label, createdAt: now };
}

// ---------- PEM 가져오기(사용자 인증서) ----------
export function pemBlocks(text: string, label: string): Bytes[] {
  const re = new RegExp(`-----BEGIN ${label}-----([\\s\\S]*?)-----END ${label}-----`, 'g');
  const out: Bytes[] = [];
  for (const m of text.matchAll(re)) out.push(Uint8Array.from(atob(m[1].replace(/\s+/g, '')), (c) => c.charCodeAt(0)));
  return out;
}

/** 인증서 사슬(PEM, 서명 인증서 먼저)과 PKCS#8 개인 키(PEM)로 서명 신원을 만든다. P-256만 */
export async function importIdentity(chainPem: string, keyPem: string, label = '가져온 인증서'): Promise<SigningIdentity> {
  const chain = pemBlocks(chainPem, 'CERTIFICATE');
  const [pk] = pemBlocks(keyPem, 'PRIVATE KEY');
  if (!chain.length) throw new Error('인증서(BEGIN CERTIFICATE)를 찾지 못했습니다.');
  if (!pk) throw new Error('PKCS#8 개인 키(BEGIN PRIVATE KEY)를 찾지 못했습니다.');
  const key = await crypto.subtle.importKey('pkcs8', pk as BufferSource, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return { key, chain, name: label, createdAt: Date.now(), imported: true };
}

/** 인증서 지문(SHA-256 앞 8바이트, 표시용) */
export async function fingerprint(der: Bytes): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', der as BufferSource));
  return Array.from(h.subarray(0, 8), (x) => x.toString(16).padStart(2, '0')).join(':');
}
