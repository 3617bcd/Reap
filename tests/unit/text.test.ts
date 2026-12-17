import { describe, expect, it } from 'vitest';
import type { Asset, CaptionTrack, Clip, Project, Sequence, Transcript, TranscriptWord } from '@/model/types';
import * as tr from '@/model/transcript';
import * as cap from '@/model/captions';
import { makeCtx, seqDuration } from '@/model/timeline';
import { diarize, kmeans } from '@/ai/diarize';
import { chunkAtQuiet, resampleMono } from '@/ai/pcm';
import { parseLines } from '@/ai/providers/translate';

const S = tr.TR_RATE;
const w = (text: string, a: number, b: number): TranscriptWord => ({ text, t0: Math.round(a * S), t1: Math.round(b * S) });

function asset(t?: Transcript): Asset {
  return {
    id: 'a1', name: 'talk.mp4', kind: 'video', binId: null, label: 'none', importedAt: 0, fileName: 'talk.mp4', fileRef: { type: 'input' },
    info: { container: 'mp4', mime: 'video/mp4', sizeBytes: 1, lastModified: 0, timebase: 30, durationFrames: 30 * 60, durationSec: 60, audioCodec: 'aac', videoCodec: 'avc' },
    meta: { description: '', scene: '', shot: '', note: '', custom: {} }, markers: [], transcript: t,
  };
}
function transcript(): Transcript {
  const words = [w('안녕하세요.', 1, 2), w('오늘은', 3, 3.5), w('날씨가', 3.5, 4), w('좋네요.', 4, 5), w('음', 6, 6.4), w('그렇죠.', 7, 8)];
  const segs = tr.segmentWords(words);
  segs[1].speaker = 1;
  return { rate: 16000, lang: 'ko', model: 'test', createdAt: 0, speakers: ['화자 1', '화자 2'], segments: segs };
}
function seqWith(clips: Partial<Clip>[]): Sequence {
  return {
    id: 's', name: 's', fps: 30, width: 1920, height: 1080, sampleRate: 48000,
    tracks: [{ id: 'v1', kind: 'video', name: 'V1', locked: false, hidden: false }, { id: 'a1t', kind: 'audio', name: 'A1', locked: false, hidden: false }],
    clips: clips.map((c, i) => ({ id: `c${i}`, trackId: 'a1t', name: 'x', source: { type: 'asset', assetId: 'a1' }, start: 0, duration: 300, srcIn: 0, speed: 1, reverse: false, ...c })),
  };
}
const project = (seq: Sequence, t = transcript()): Project => ({ schema: 3, id: 'p', name: 'p', createdAt: 0, updatedAt: 0, bins: [], sequences: [seq], assets: [asset(t)] });

describe('C1 문장 나누기', () => {
  it('문장 끝 부호와 긴 쉼에서 끊는다', () => {
    const segs = tr.segmentWords([w('하나', 0, 0.5), w('둘.', 0.5, 1), w('셋', 1.1, 1.5), w('넷', 2.5, 3)]);
    expect(segs.map(tr.segmentText)).toEqual(['하나 둘.', '셋', '넷']);
    expect(segs[0].t0).toBe(0);
    expect(segs[2].t1).toBe(3 * S);
  });
  it('전사문 JSON 형식 검사', () => {
    expect(tr.parseTranscriptJson(JSON.stringify(transcript()))?.segments).toHaveLength(4);
    expect(tr.parseTranscriptJson('{"rate":44100,"segments":[]}')).toBeNull();
    expect(tr.parseTranscriptJson('not json')).toBeNull();
  });
});

describe('C2 시퀀스 전사문·글 지우기', () => {
  it('클립 원본 구간 안 단어만 시퀀스 시각으로 펼친다(속도 2배 포함)', () => {
    const seq = seqWith([{ start: 30, duration: 90, srcIn: 90 }, { start: 120, duration: 30, srcIn: 180, speed: 2 }]);
    const p = project(seq);
    const ws = tr.seqWords(p, seq, makeCtx(p, seq));
    // 첫 클립 = 원본 3~6초 → 오늘은 날씨가 좋네요. (3~5초) / 둘째 = 원본 6~8초(2배) → 음, 그렇죠.
    expect(ws.map((x) => x.text)).toEqual(['오늘은', '날씨가', '좋네요.', '음', '그렇죠.']);
    expect(ws[0].start).toBeCloseTo(30);
    expect(ws[2].end).toBeCloseTo(30 + 60);
    expect(ws[3].start).toBeCloseTo(120);
    expect(ws[4].start).toBeCloseTo(120 + 15);
    expect(ws[0].speaker).toBe(1);
  });
  it('링크된 비디오·오디오 짝은 한 번만 센다', () => {
    const seq = seqWith([{ linkId: 'L' }, { linkId: 'L', trackId: 'v1' }]);
    const p = project(seq);
    expect(tr.seqWords(p, seq, makeCtx(p, seq))).toHaveLength(6);
  });
  it('단어 구간: 앞 단어 끝·다음 단어 시작을 넘지 않는다', () => {
    const seq = seqWith([{}]);
    const p = project(seq);
    const ws = tr.seqWords(p, seq, makeCtx(p, seq));
    const r = tr.wordsRange(ws, 1, 3, 30);
    expect(r.from).toBe(Math.floor(90 - 0.06 * 30));
    expect(r.to).toBe(Math.ceil(150 + 0.25 * 30));
    const last = tr.wordsRange(ws, 5, 5, 30);
    expect(last.to).toBe(Math.ceil(240 + 7.5));
  });
  it('앞 단어와 붙은(또는 겹친) 단어도 시작 프레임부터 지운다', () => {
    const ws = [{ start: 90.2, end: 100.4 }, { start: 100.4, end: 110.7 }, { start: 108, end: 120 }].map((x, i) => ({ ...x, key: String(i), text: 'x', clipId: 'c', assetId: 'a', segId: 's', speaker: 0, wi: i }));
    const r = tr.wordsRange(ws, 1, 1, 30);
    expect(r.from).toBe(100);
    expect(r.to).toBe(108);
    const r2 = tr.wordsRange(ws, 2, 2, 30);
    expect(r2.from).toBe(108);
  });
  it('구간 리플 삭제: 모든 트랙을 자르고 뒤를 당기며 자막·마커도 옮긴다', () => {
    const seq: Sequence = {
      ...seqWith([{ linkId: 'L' }, { linkId: 'L', trackId: 'v1' }]),
      markers: [{ id: 'm1', frame: 100, durationFrames: 0, color: 'green', label: '', note: '' }, { id: 'm2', frame: 200, durationFrames: 0, color: 'green', label: '', note: '' }],
      captions: [{ id: 'ct', name: 'k', lang: 'ko', visible: true, style: cap.defaultCaptionStyle(), items: [
        { id: 'i1', start: 80, end: 160, text: '가 나 다', words: [{ text: '가', start: 80, end: 95 }, { text: '나', start: 100, end: 120 }, { text: '다', start: 130, end: 160 }] },
        { id: 'i2', start: 200, end: 230, text: '라' },
      ] } as CaptionTrack],
    };
    const p = project(seq);
    const out = tr.rippleDeleteRanges(seq, [{ from: 98, to: 125 }], makeCtx(p, seq))!;
    expect(seqDuration(out)).toBe(300 - 27);
    const a = out.clips.filter((c) => c.trackId === 'a1t').sort((x, y) => x.start - y.start);
    expect(a.map((c) => [c.start, c.duration, c.srcIn])).toEqual([[0, 98, 0], [98, 175, 125]]);
    expect(out.clips.filter((c) => c.trackId === 'v1')).toHaveLength(2);
    expect(out.markers!.map((m) => m.frame)).toEqual([173]);
    const it0 = out.captions![0].items[0];
    expect(it0.text).toBe('가 다');
    expect([it0.start, it0.end]).toEqual([80, 133]);
    expect(out.captions![0].items[1].start).toBe(173);
  });
  it('겹친 구간은 합치고 뒤에서부터 지운다', () => {
    const seq = seqWith([{}]);
    const p = project(seq);
    const out = tr.rippleDeleteRanges(seq, [{ from: 10, to: 20 }, { from: 15, to: 30 }, { from: 100, to: 110 }], makeCtx(p, seq))!;
    expect(seqDuration(out)).toBe(300 - 30);
    expect(out.clips.map((c) => [c.start, c.srcIn]).sort((x, y) => x[0] - y[0])).toEqual([[0, 0], [10, 30], [80, 110]]);
  });
});

describe('C3 침묵·군말', () => {
  it('군말 판정(늘인 소리 포함, 다른 말은 아님)', () => {
    expect(tr.isFiller('음')).toBe(true);
    expect(tr.isFiller('음음...')).toBe(true);
    expect(tr.isFiller('어어,')).toBe(true);
    expect(tr.isFiller('Um,')).toBe(true);
    expect(tr.isFiller('음식')).toBe(false);
    expect(tr.isFiller('어제')).toBe(false);
  });
  it('군말 단어 구간', () => {
    const seq = seqWith([{}]);
    const p = project(seq);
    const r = tr.fillerRanges(tr.seqWords(p, seq, makeCtx(p, seq)), 30);
    expect(r).toHaveLength(1);
    expect(r[0].from).toBeGreaterThanOrEqual(150);
    expect(r[0].to).toBeLessThanOrEqual(210);
  });
  it('조용한 구간 → 클립 소리 구간 → 시퀀스 침묵(앞뒤 남김)', () => {
    const lv = Array.from({ length: 1000 }, (_, i) => (i >= 300 && i < 500 ? -70 : -20)); // 10 ms 창: 3~5초 조용
    const q = tr.quietSpans(lv, 10, -42, 500);
    expect(q).toEqual([{ t0: 3000, t1: 5000 }]);
    const clip = { id: 'c', trackId: 'a', name: '', source: { type: 'asset', assetId: 'a1' }, start: 0, duration: 300, srcIn: 0, speed: 1, reverse: false } as Clip;
    const snd = tr.clipSounding(clip, q, 30, 30);
    expect(snd).toEqual([{ from: 0, to: 90 }, { from: 150, to: 300 }]);
    expect(tr.silentRanges(snd, 300, 45, 6)).toEqual([{ from: 96, to: 144 }]);
    // 다른 트랙이 그 사이에 소리를 내면 침묵이 아니다
    expect(tr.silentRanges([...snd, { from: 100, to: 140 }], 300, 45, 6)).toEqual([]);
    // 끝 침묵(뒤 남김 없음)
    expect(tr.silentRanges([{ from: 0, to: 200 }], 300, 45, 6)).toEqual([{ from: 206, to: 300 }]);
  });
});

describe('C4·C5 자막 만들기·찾기', () => {
  it('화자 바뀜·문장 끝·글자 수에서 끊고 단어 시각을 담는다', () => {
    const seq = seqWith([{}]);
    const p = project(seq);
    const ws = tr.seqWords(p, seq, makeCtx(p, seq));
    const items = cap.captionsFromWords(ws, 30, (n) => `화자 ${n + 1}`);
    expect(items.map((i) => i.text)).toEqual(['안녕하세요.', '오늘은 날씨가 좋네요.', '음 그렇죠.']); // 같은 화자 0.6초 쉼은 이어 붙인다
    expect(items[1].speaker).toBe('화자 2');
    expect(items[1].words!.map((x) => x.start)).toEqual([90, 105, 120]);
    for (let i = 1; i < items.length; i++) expect(items[i - 1].end).toBeLessThanOrEqual(items[i].start);
    const short = cap.captionsFromWords(ws, 30, () => '', { maxChars: 8, maxSec: 6, gapSec: 0.8 });
    expect(short.every((i) => i.text.length <= 8 || !i.text.includes(' '))).toBe(true);
    const t = cap.newCaptionTrack('k', 'ko', items);
    expect(cap.captionAt(t, 100)?.text).toBe('오늘은 날씨가 좋네요.');
    expect(cap.captionAt(t, 0)).toBeNull();
  });
});

describe('C7 SRT·VTT', () => {
  const items = [
    { id: 'a', start: 30, end: 75, text: '첫 줄' },
    { id: 'b', start: 3600 * 30 + 15, end: 3600 * 30 + 60, text: '한 시간 뒤 아주 긴 자막은 두 줄로 나눠서 씁니다' },
  ];
  it('SRT 쓰기·읽기 왕복', () => {
    const srt = cap.formatSrt(items, 30);
    expect(srt).toContain('1\n00:00:01,000 --> 00:00:02,500\n첫 줄');
    expect(srt).toContain('01:00:00,500 --> 01:00:02,000');
    const back = cap.parseSubtitles(srt, 30);
    expect(back.map((x) => [x.start, x.end, x.text])).toEqual(items.map((x) => [x.start, x.end, x.text]));
  });
  it('VTT 쓰기·읽기 왕복, 태그·NOTE·번호 없는 블록', () => {
    const vtt = cap.formatVtt(items, 30);
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    expect(cap.parseSubtitles(vtt, 30).map((x) => x.start)).toEqual([30, 108015]);
    const raw = 'WEBVTT\n\nNOTE 메모\n\n00:01.000 --> 00:02.000 align:center\n<b>굵은</b> 글\n\n2\n00:00:03,000 --> 00:00:02,000\n거꾸로\n';
    expect(cap.parseSubtitles(raw, 25).map((x) => [x.start, x.end, x.text])).toEqual([[25, 50, '굵은 글']]);
  });
});

describe('C6 번역 응답 읽기', () => {
  it('JSON 배열(코드 블록 포함)을 줄 수와 함께 확인한다', () => {
    expect(parseLines('```json\n["a","b"]\n```', 2)).toEqual(['a', 'b']);
    expect(() => parseLines('["a"]', 2)).toThrow(/줄 수/);
    expect(() => parseLines('no', 1)).toThrow();
  });
  it('번역 트랙은 시각을 그대로 쓴다', () => {
    const src = cap.newCaptionTrack('k', 'ko', [{ id: 'x', start: 5, end: 9, text: '가' }, { id: 'y', start: 10, end: 20, text: '나' }]);
    const t = cap.translatedTrack(src, 'en', ['A', ''], 'en');
    expect(t.items.map((i) => [i.start, i.end, i.text])).toEqual([[5, 9, 'A'], [10, 20, '나']]);
  });
});

describe('C1 소리 준비·화자 구분', () => {
  const voice = (f0: number, tilt: number, sec: number, seed: number) => {
    const n = Math.round(sec * S);
    const x = new Float32Array(n);
    let r = seed;
    for (let i = 0; i < n; i++) {
      r = (Math.imul(r, 1103515245) + 12345) >>> 0;
      let v = 0;
      for (let h = 1; h <= 20; h++) v += Math.sin((2 * Math.PI * f0 * h * i) / S) / h ** tilt;
      x[i] = 0.05 * v + 0.002 * ((r / 2 ** 32) - 0.5);
    }
    return x;
  };
  it('두 목소리를 문장 단위로 가른다(처음 말한 쪽 = 0)', () => {
    const parts = [voice(220, 1.6, 2, 1), voice(110, 0.9, 2.5, 2), voice(225, 1.6, 1.5, 3), voice(105, 0.9, 2, 4), voice(215, 1.6, 2, 5), voice(115, 0.9, 1.8, 6)];
    const gap = new Float32Array(S / 2);
    const all: Float32Array[] = [];
    const spans: { t0: number; t1: number }[] = [];
    let pos = 0;
    for (const p of parts) { spans.push({ t0: pos, t1: pos + p.length }); all.push(p, gap); pos += p.length + gap.length; }
    const x = new Float32Array(pos);
    let o = 0;
    for (const a of all) { x.set(a, o); o += a.length; }
    expect(diarize(x, spans, 0)).toEqual([0, 1, 0, 1, 0, 1]);
    expect(diarize(x, spans, 1)).toEqual([0, 0, 0, 0, 0, 0]);
  });
  it('k-평균은 같은 입력에 같은 답', () => {
    const xs = [[0, 0], [0.1, 0], [5, 5], [5.1, 5]];
    expect(kmeans(xs, 2)).toEqual(kmeans(xs, 2));
    expect(new Set(kmeans(xs, 2).slice(0, 2)).size).toBe(1);
  });
  it('48 kHz → 16 kHz 길이와 진폭', () => {
    const x = Float32Array.from({ length: 48000 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / 48000));
    const y = resampleMono(x, 48000);
    expect(y.length).toBe(16000);
    expect(Math.max(...y.slice(100, 15900))).toBeGreaterThan(0.9);
  });
  it('긴 소리는 조용한 곳에서 28초 이하로 나눈다', () => {
    const x = new Float32Array(70 * S);
    for (let i = 0; i < x.length; i++) x[i] = 0.1 * Math.sin(i / 3);
    x.fill(0, 22 * S, 22.5 * S);
    x.fill(0, 45 * S, 45.4 * S);
    const cs = chunkAtQuiet(x);
    expect(cs.length).toBe(3);
    expect(cs[0].b / S).toBeGreaterThan(22);
    expect(cs[0].b / S).toBeLessThan(22.5);
    expect(cs[1].b / S).toBeGreaterThan(45);
    expect(cs[1].b / S).toBeLessThan(45.4);
    expect(cs[2].b).toBe(x.length);
  });
});
