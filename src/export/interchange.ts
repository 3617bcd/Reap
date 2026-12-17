/**
 * H3 교환 형식: CMX3600 EDL, FCP XML(xmeml 5). 컷 위치를 다른 편집기로 넘기는 용도. 순수 함수.
 * 시간은 모두 시퀀스 프레임(비드롭)으로 적는다. 원본 경로는 브라우저가 알 수 없어 파일 이름만 적는다(받는 쪽에서 다시 연결).
 */
import type { Asset, Clip, Project, Sequence } from '@/model/types';
import { framesToTimecode } from '@/model/time';
import { makeCtx, srcSpan, tracksOf } from '@/model/timeline';
import { flattenSequence } from '@/model/multicam';

const asset = (p: Project, c: Clip): Asset | undefined =>
  c.source.type === 'asset' ? p.assets.find((a) => a.id === (c.source as { assetId: string }).assetId) : undefined;
const nested = (p: Project, c: Clip): Sequence | undefined =>
  c.source.type === 'sequence' ? p.sequences.find((s) => s.id === (c.source as { sequenceId: string }).sequenceId) : undefined;

/** 클립이 쓰는 원본 구간을 시퀀스 프레임으로: 처음 보이는 원본 위치, 쓰는 원본 길이, 원본 전체 길이 */
export function sourceFrames(p: Project, s: Sequence, c: Clip) {
  const ctx = makeCtx(p, s);
  const rate = ctx.rate(c);
  const k = s.fps / rate;
  const span = srcSpan(c, ctx); // 원본 프레임 수(원본 단위)
  const inSrc = Math.round(c.srcIn * k);
  const used = Math.max(1, Math.round(span * k));
  const a = asset(p, c);
  const n = nested(p, c);
  const total = a ? Math.round(a.info.durationFrames * (a.kind === 'image' ? 1 : k)) : n ? Math.round(n.clips.reduce((m, x) => Math.max(m, x.start + x.duration), 0) * k) : c.duration;
  const speed = (c.remap?.[0]?.speed ?? c.speed) * (c.reverse ? -1 : 1);
  return { inSrc, used, total: Math.max(total, inSrc + used), speed };
}

const clipLabel = (p: Project, c: Clip) =>
  c.source.type === 'text' ? c.source.text : c.source.type === 'graphic' ? gfxTitle(c.source.layers) : asset(p, c)?.name ?? nested(p, c)?.name ?? c.name;

/** 그래픽 클립 이름(첫 텍스트 레이어의 글, 없으면 "그래픽") */
const gfxTitle = (ls: { kind: string; text?: string }[]) => ls.find((l) => l.kind === 'text')?.text?.split('\n')[0] ?? '그래픽';

// ---------------- EDL ----------------

export interface EdlOptions {
  /** 비디오 트랙(0 = V1). CMX3600은 영상 트랙을 하나만 담는다 */
  videoTrack: number;
  /** 오디오 1~4 트랙을 함께 적는가 */
  audio: boolean;
}

const pad3 = (n: number) => String(n).padStart(3, '0');

export function toEdl(p: Project, s0: Sequence, o: EdlOptions = { videoTrack: 0, audio: true }): string {
  // B8 멀티캠 클립은 지금 앵글의 원본 클립으로 적는다
  const s = flattenSequence(p, s0) ?? s0;
  const tc = (f: number) => framesToTimecode(f, s.fps);
  const lines = [`TITLE: ${s.name.replace(/[\r\n]/g, ' ').slice(0, 70)}`, 'FCM: NON-DROP FRAME', ''];
  type Ev = { clip: Clip; chan: string };
  const events: Ev[] = [];
  const vt = tracksOf(s, 'video')[o.videoTrack];
  if (vt) for (const c of s.clips.filter((x) => x.trackId === vt.id)) events.push({ clip: c, chan: 'V' });
  if (o.audio) {
    tracksOf(s, 'audio').slice(0, 4).forEach((t, i) => {
      for (const c of s.clips.filter((x) => x.trackId === t.id)) events.push({ clip: c, chan: i === 0 ? 'A' : `A${i + 1}` });
    });
  }
  events.sort((a, b) => a.clip.start - b.clip.start || (a.chan === 'V' ? -1 : 1));
  let n = 0;
  const notes: string[] = [];
  for (const { clip: c, chan } of events) {
    n++;
    const isText = c.source.type === 'text' || c.source.type === 'graphic';
    const reel = isText ? 'BL' : 'AX';
    const f = sourceFrames(p, s, c);
    // 처음 보이는 원본 위치(역재생이면 구간 끝)
    const first = f.speed < 0 ? f.inSrc + f.used - 1 : f.inSrc;
    const srcIn = isText ? 0 : first;
    lines.push(`${pad3(n)}  ${reel.padEnd(8)} ${chan.padEnd(5)} ${'C'.padEnd(8)} ${tc(srcIn)} ${tc(srcIn + c.duration)} ${tc(c.start)} ${tc(c.start + c.duration)}`);
    if (!isText && f.speed !== 1) {
      const fpsSpeed = s.fps * f.speed;
      lines.push(`M2   ${reel.padEnd(8)} ${fpsSpeed < 0 ? '-' : ''}${Math.abs(fpsSpeed).toFixed(1).padStart(5, '0')}                ${tc(srcIn)}`);
      if (c.remap && c.remap.length > 1) notes.push(`${pad3(n)}: 시간 리매핑은 첫 구간 속도로 적었다`);
    }
    lines.push(`* FROM CLIP NAME: ${clipLabel(p, c)}`);
    const a = asset(p, c);
    if (a) lines.push(`* SOURCE FILE: ${a.relPath ?? a.fileName}`);
    lines.push('');
  }
  if (notes.length) lines.push(...notes.map((x) => `* NOTE ${x}`), '');
  return lines.join('\r\n');
}

// ---------------- FCP XML (xmeml 5) ----------------

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const rateXml = (fps: number) => `<rate><timebase>${Math.round(fps)}</timebase><ntsc>FALSE</ntsc></rate>`;

class XmlWriter {
  private out: string[] = [];
  private depth = 0;
  open(tag: string, attrs = '') { this.out.push(`${'  '.repeat(this.depth)}<${tag}${attrs}>`); this.depth++; }
  close(tag: string) { this.depth--; this.out.push(`${'  '.repeat(this.depth)}</${tag}>`); }
  leaf(tag: string, v: string | number) { this.out.push(`${'  '.repeat(this.depth)}<${tag}>${typeof v === 'string' ? esc(v) : v}</${tag}>`); }
  raw(x: string) { this.out.push(`${'  '.repeat(this.depth)}${x}`); }
  toString() { return this.out.join('\n'); }
}

export function toFcpXml(p: Project, root0: Sequence): string {
  const root = flattenSequence(p, root0) ?? root0;
  const w = new XmlWriter();
  const fileIds = new Map<string, string>();
  const seqIds = new Map<string, string>();
  let clipN = 0;

  const writeFile = (a: Asset) => {
    const seen = fileIds.get(a.id);
    if (seen) { w.raw(`<file id="${seen}"/>`); return; }
    const id = `file-${fileIds.size + 1}`;
    fileIds.set(a.id, id);
    w.open('file', ` id="${id}"`);
    w.leaf('name', a.fileName);
    w.leaf('pathurl', `file://localhost/${encodeURI(a.relPath ?? a.fileName)}`);
    w.raw(rateXml(a.info.timebase));
    w.leaf('duration', a.info.durationFrames);
    w.open('media');
    if (a.kind !== 'audio') {
      w.open('video');
      w.open('samplecharacteristics');
      w.raw(rateXml(a.info.timebase));
      w.leaf('width', a.info.width ?? root.width);
      w.leaf('height', a.info.height ?? root.height);
      w.close('samplecharacteristics');
      w.close('video');
    }
    if (a.kind === 'audio' || a.info.audioCodec) {
      w.open('audio');
      w.open('samplecharacteristics');
      w.leaf('depth', 16);
      w.leaf('samplerate', a.info.sampleRate ?? 48000);
      w.close('samplecharacteristics');
      w.leaf('channelcount', a.info.channels ?? 2);
      w.close('audio');
    }
    w.close('media');
    w.close('file');
  };

  const writeSpeed = (speed: number, kind: 'video' | 'audio') => {
    if (speed === 1) return;
    w.open('filter');
    w.open('effect');
    w.leaf('name', 'Time Remap');
    w.leaf('effectid', 'timeremap');
    w.leaf('effectcategory', 'motion');
    w.leaf('effecttype', 'motion');
    w.leaf('mediatype', kind);
    w.raw(`<parameter><parameterid>variablespeed</parameterid><name>variablespeed</name><value>0</value></parameter>`);
    w.raw(`<parameter><parameterid>speed</parameterid><name>speed</name><valuemin>-100000</valuemin><valuemax>100000</valuemax><value>${Math.round(Math.abs(speed) * 10000) / 100}</value></parameter>`);
    w.raw(`<parameter><parameterid>reverse</parameterid><name>reverse</name><value>${speed < 0 ? 'TRUE' : 'FALSE'}</value></parameter>`);
    w.close('effect');
    w.close('filter');
  };

  const writeSequence = (s: Sequence) => {
    const seen = seqIds.get(s.id);
    if (seen) { w.raw(`<sequence id="${seen}"/>`); return; }
    const sid = `sequence-${seqIds.size + 1}`;
    seqIds.set(s.id, sid);
    const dur = s.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
    w.open('sequence', ` id="${sid}"`);
    w.leaf('name', s.name);
    w.leaf('duration', dur);
    w.raw(rateXml(s.fps));
    w.raw(`<timecode>${rateXml(s.fps)}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>`);
    w.open('media');
    for (const kind of ['video', 'audio'] as const) {
      w.open(kind);
      if (kind === 'video') {
        w.raw(`<format><samplecharacteristics>${rateXml(s.fps)}<width>${s.width}</width><height>${s.height}</height><pixelaspectratio>square</pixelaspectratio><anamorphic>FALSE</anamorphic></samplecharacteristics></format>`);
      }
      tracksOf(s, kind).forEach((t) => {
        w.open('track');
        for (const c of s.clips.filter((x) => x.trackId === t.id).sort((a, b) => a.start - b.start)) writeClip(s, c, kind);
        w.leaf('enabled', t.hidden ? 'FALSE' : 'TRUE');
        w.leaf('locked', t.locked ? 'TRUE' : 'FALSE');
        w.close('track');
      });
      w.close(kind);
    }
    w.close('media');
    w.close('sequence');
  };

  const writeClip = (s: Sequence, c: Clip, kind: 'video' | 'audio') => {
    const id = `clipitem-${++clipN}`;
    if (c.source.type === 'text' || c.source.type === 'graphic') {
      const label = c.source.type === 'text' ? c.source.text : gfxTitle(c.source.layers);
      w.open('generatoritem', ` id="${id}"`);
      w.leaf('name', label);
      w.leaf('duration', c.duration);
      w.raw(rateXml(s.fps));
      w.leaf('start', c.start);
      w.leaf('end', c.start + c.duration);
      w.leaf('in', 0);
      w.leaf('out', c.duration);
      w.raw(`<effect><name>Text</name><effectid>Text</effectid><effectcategory>Text</effectcategory><effecttype>generator</effecttype><mediatype>video</mediatype><parameter><parameterid>str</parameterid><name>Text</name><value>${esc(label)}</value></parameter></effect>`);
      w.close('generatoritem');
      return;
    }
    const f = sourceFrames(p, s, c);
    const first = f.speed < 0 ? f.inSrc + f.used - 1 : f.inSrc;
    w.open('clipitem', ` id="${id}"`);
    w.leaf('name', clipLabel(p, c));
    w.leaf('enabled', 'TRUE');
    w.leaf('duration', f.total);
    w.raw(rateXml(s.fps));
    w.leaf('start', c.start);
    w.leaf('end', c.start + c.duration);
    w.leaf('in', f.speed < 0 ? first - c.duration + 1 : first);
    w.leaf('out', f.speed < 0 ? first + 1 : first + c.duration);
    const a = asset(p, c);
    const n = nested(p, c);
    if (a) writeFile(a);
    else if (n) writeSequence(n);
    if (kind === 'audio') w.raw('<sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>');
    writeSpeed(f.speed, kind);
    w.close('clipitem');
  };

  w.raw('<?xml version="1.0" encoding="UTF-8"?>');
  w.raw('<!DOCTYPE xmeml>');
  w.open('xmeml', ' version="5"');
  writeSequence(root);
  w.close('xmeml');
  return w.toString() + '\n';
}
