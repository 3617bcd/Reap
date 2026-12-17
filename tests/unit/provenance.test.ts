import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cborDecode, cborEncode, Tagged } from '@/export/cbor';
import { sha256, Sha256 } from '@/export/sha256';
import { createIdentity } from '@/export/x509';
import { embedC2pa, readC2pa, SOURCE_TYPE, topBoxes, type ProvenanceInfo } from '@/export/c2pa';
import { provenanceFor } from '@/export/provenance';
import type { Asset, Project, Sequence } from '@/model/types';
import { createProject, makeTracks } from '@/model/project';

const FIX = (n: string) => path.join(__dirname, '..', 'fixtures', n);
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

/** python c2pa 읽기(있을 때만). 결과 JSON */
function c2paRead(file: string): Record<string, unknown> | null {
  try {
    const out = execFileSync('python3', ['-c', `import c2pa,sys;print(c2pa.Reader('video/mp4', open(sys.argv[1],'rb')).json())`, file], { encoding: 'utf8' });
    return JSON.parse(out);
  } catch {
    return null;
  }
}

describe('H5 바탕: CBOR·SHA-256', () => {
  it('SHA-256: 알려진 값, 조각으로 나눠 넣어도 같다', () => {
    expect(hex(sha256(new TextEncoder().encode('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const big = new Uint8Array(1_000_003).map((_, i) => (i * 31) & 255);
    const h = new Sha256();
    for (let o = 0; o < big.length; o += 777) h.update(big.subarray(o, o + 777));
    expect(hex(h.digest())).toBe(hex(sha256(big)));
    const node = require('node:crypto').createHash('sha256').update(big).digest('hex');
    expect(hex(sha256(big))).toBe(node);
  });
  it('CBOR 왕복과 RFC 예시', () => {
    expect(hex(cborEncode(1000000))).toBe('1a000f4240');
    expect(hex(cborEncode(-7))).toBe('26');
    expect(hex(cborEncode([1, [2, 3]]))).toBe('8201820203');
    const v = { a: 'x', b: new Uint8Array([1, 2]), c: [true, null] };
    expect(cborDecode(cborEncode(v))).toEqual(v);
    const t = cborDecode(cborEncode(new Tagged(18, [1]))) as Tagged;
    expect(t.tag).toBe(18);
  });
});

const info = (over: Partial<ProvenanceInfo> = {}): ProvenanceInfo => ({
  title: 'out.mp4', generator: { name: 'REA 편집기', version: '0.1.0' }, author: '샘', usesGenerated: true,
  aiFeatures: ['배경 제거'], ingredients: ['mc-cam1.mp4'], when: '2026-12-15T00:00:00Z', ...over,
});

describe('H5 출처 정보(C2PA) 넣기', () => {
  it('넣은 뒤 영상 자리(청크 위치)가 맞고, 해시·서명이 맞고, 표준 읽기 도구가 읽는다', async () => {
    const id = await createIdentity('REA 시험');
    const src = new Blob([fs.readFileSync(FIX('mc-cam1.mp4'))], { type: 'video/mp4' });
    const r = await embedC2pa(src, info(), id);
    const out = new Uint8Array(await r.blob.arrayBuffer());
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rea-h5-')), 'out.mp4');
    fs.writeFileSync(file, out);
    const boxes = await topBoxes(r.blob);
    expect(boxes.map((b) => b.type).slice(0, 3)).toEqual(['ftyp', 'uuid', 'moov']);
    expect(r.blob.size).toBe(src.size + r.manifestBytes);
    // 영상이 그대로 풀리는가(청크 위치를 옮겼으므로)
    const frames = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim();
    expect(Number(frames)).toBe(240);
    const md5 = (f: string) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:v', '-f', 'md5', '-'], { encoding: 'utf8' }).trim();
    expect(md5(file)).toBe(md5(FIX('mc-cam1.mp4')));
    // 우리 확인기
    const rep = await readC2pa(r.blob);
    expect(rep).toMatchObject({ found: true, hashOk: true, signatureOk: true, signer: 'REA 시험', author: '샘' });
    expect(rep.actions?.[0]).toMatchObject({ action: 'c2pa.created', digitalSourceType: SOURCE_TYPE.compositeAi });
    expect(rep.actions?.[1]).toMatchObject({ action: 'c2pa.edited', description: '배경 제거' });
    // 바이트 하나를 바꾸면 해시가 깨진다
    const bad = out.slice();
    bad[bad.length - 100] ^= 0xff;
    expect((await readC2pa(new Blob([bad]))).hashOk).toBe(false);
    // 표준 읽기 도구(c2pa-rs)
    const j = c2paRead(file);
    if (j) {
      const codes = ((j.validation_status as { code: string }[]) ?? []).map((x) => x.code);
      expect(codes.filter((c) => c !== 'signingCredential.untrusted')).toEqual([]);
      const m = (j.manifests as Record<string, { assertions: { label: string; data: Record<string, unknown> }[] }>)[j.active_manifest as string];
      const act = m.assertions.find((a) => a.label === 'c2pa.actions.v2')!.data as { actions: { action: string; digitalSourceType: string }[] };
      expect(act.actions[0].digitalSourceType).toBe(SOURCE_TYPE.compositeAi);
    }
  }, 30_000);

  it('이미 들어 있으면 다시 넣지 않는다', async () => {
    const id = await createIdentity('REA 시험');
    const src = new Blob([fs.readFileSync(FIX('mc-cam2.mp4'))]);
    const r = await embedC2pa(src, info({ usesGenerated: false, aiFeatures: [] }), id);
    await expect(embedC2pa(r.blob, info(), id)).rejects.toThrow(/이미/);
  });
});

describe('H5 출처 내용 정하기', () => {
  function proj(gen: boolean): { p: Project; s: Sequence } {
    const a = (id: string, generated?: boolean): Asset => ({
      id, name: `${id}.mp4`, kind: 'video', binId: null, label: 'none', importedAt: 0, fileName: `${id}.mp4`, fileRef: { type: 'input' },
      info: { container: 'mp4', mime: 'video/mp4', sizeBytes: 1, lastModified: 0, timebase: 30, durationFrames: 300, durationSec: 10 },
      meta: { description: '', scene: '', shot: '', note: '', custom: {} }, markers: [],
      ...(generated ? { generated: { provider: 'google', model: 'veo', prompt: '바다', kind: 'video', createdAt: 0 } } : {}),
    });
    const tracks = makeTracks(2, 1);
    const s: Sequence = {
      id: 's', name: 's', fps: 30, width: 640, height: 360, sampleRate: 48000, tracks,
      clips: [
        { id: 'c1', trackId: tracks[0].id, name: 'cam', source: { type: 'asset', assetId: 'cam' }, start: 0, duration: 60, srcIn: 0, speed: 1, reverse: false, masks: [{ id: 'm', name: 'm', shape: 'pen', cx: 0, cy: 0, w: 0, h: 0, feather: 0, expansion: 0, opacity: 100, invert: false, mode: 'add', origin: 'background' }] },
        { id: 'c2', trackId: tracks[1].id, name: 'gen', source: { type: 'asset', assetId: 'gen' }, start: 0, duration: 30, srcIn: 0, speed: 1, reverse: false },
      ],
    };
    const p: Project = { ...createProject('p'), assets: [a('cam'), a('gen', gen)], sequences: [s] };
    return { p, s };
  }
  it('생성 미디어를 쓰면 AI 합성으로, 쓴 AI 기능을 적는다(구간 밖은 빼고)', () => {
    const { p, s } = proj(true);
    const i = provenanceFor(p, s, { from: 0, to: 60 }, { title: 'x.mp4', author: '' });
    expect(i.usesGenerated).toBe(true);
    expect(i.aiFeatures).toEqual(expect.arrayContaining(['생성형 AI 미디어: gen.mp4', '배경 제거']));
    expect(i.ingredients.sort()).toEqual(['cam.mp4', 'gen.mp4']);
    const later = provenanceFor(p, s, { from: 40, to: 60 }, { title: 'x.mp4', author: '' });
    expect(later.usesGenerated).toBe(false);
    expect(later.ingredients).toEqual(['cam.mp4']);
  });
  it('생성 미디어가 없으면 편집 합성', () => {
    const { p, s } = proj(false);
    expect(provenanceFor(p, s, { from: 0, to: 60 }, { title: 'x.mp4', author: '샘' }).usesGenerated).toBe(false);
  });
});
