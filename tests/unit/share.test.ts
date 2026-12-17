import { describe, expect, it } from 'vitest';
import type { Asset, Project, Sequence } from '@/model/types';
import { createProject, makeTracks } from '@/model/project';
import * as rv from '@/model/review';
import * as pr from '@/model/production';
import * as tm from '@/model/team';
import * as sl from '@/model/sharedLib';

const seq = (over: Partial<Sequence> = {}): Sequence => ({
  id: 's1', name: '본편', fps: 30, width: 1920, height: 1080, sampleRate: 48000, tracks: makeTracks(1, 1), clips: [], markers: [], ...over,
});
const asset = (id: string, name = id): Asset => ({
  id, name, kind: 'video', binId: null, label: 'none', importedAt: 1, fileName: `${name}.mp4`, fileRef: { type: 'handle' },
  info: { container: 'mp4', mime: 'video/mp4', sizeBytes: 1, lastModified: 1, timebase: 30, durationFrames: 300, durationSec: 10 },
  meta: { description: '', scene: '', shot: '', note: '', custom: {} }, markers: [],
});

describe('I2 검토 댓글', () => {
  it('글 형식: 네 칸 타임코드·분:초·초, 이름 있는 줄과 없는 줄', () => {
    const r = rv.parseReview('00:00:01:15 김검토: 색이 어둡다\n0:04 음악 크게\n[00:00:10:00] - 컷 빠름\n2.5s 소리 튐\n2020년 회의\n그냥 글', 30);
    expect(typeof r).toBe('object');
    const p = r as rv.ParsedReview;
    expect(p.comments.map((c) => [c.frame, c.author, c.text])).toEqual([
      [45, '김검토', '색이 어둡다'], [120, '', '음악 크게'], [300, '', '컷 빠름'], [75, '', '소리 튐'],
    ]);
    expect(p.skipped).toBe(2);
  });

  it('CSV(머리줄·따옴표 칸)', () => {
    const p = rv.parseReview('Timecode,Name,Comment\n00:00:02:00,박PD,"자막 오타, 고칠 것"\n,,빈칸\n', 25) as rv.ParsedReview;
    expect(p.comments).toEqual([expect.objectContaining({ frame: 50, author: '박PD', text: '자막 오타, 고칠 것' })]);
    expect(p.skipped).toBe(1);
  });

  it('검토 묶음: fps가 다르면 시간으로 맞추고 시작 프레임을 더한다, 이미 있는 댓글은 뺀다', () => {
    const p = createProject('p');
    const s = seq({ fps: 30, inFrame: 60, markers: [{ id: 'm', frame: 105, durationFrames: 0, color: 'yellow', label: '', note: '이미' }] });
    const pkg = rv.makePackage(p, s);
    expect(pkg).toMatchObject({ fps: 30, startFrame: 60, sequenceId: 's1' });
    const json = JSON.stringify({ ...pkg, fps: 24, comments: [{ id: 'a', frame: 36, author: 'A', text: '이미', createdAt: 0 }, { id: 'b', frame: 48, author: 'B', text: '새로', createdAt: 0 }, { id: 'c', frame: 48, author: 'B', text: '새로', createdAt: 0 }] });
    const parsed = rv.parseReview(json, 30) as rv.ParsedReview;
    const plan = rv.planMarkers(s, parsed);
    expect(plan.map((x) => [x.frame, x.duplicate])).toEqual([[105, true], [120, false], [120, true]]);
    const out = rv.importMarkers(s.id, plan).run({ ...p, sequences: [s] });
    expect(out.sequences[0].markers!.map((m) => [m.frame, m.label, m.note])).toEqual([[105, '', '이미'], [120, 'B', '새로']]);
    // 넣을 것이 없으면 프로젝트가 그대로(작업 내역에 안 남음)
    const none = { ...p, sequences: [s] };
    expect(rv.importMarkers(s.id, plan.map((x) => ({ ...x, duplicate: true }))).run(none)).toBe(none);
  });

  it('다른 형식 JSON은 거절', () => {
    expect(rv.parseReview('{"format":"x"}', 30)).toMatch(/형식/);
  });
});

describe('I4 프로덕션', () => {
  it('넣기·옮기기·빼기, 프로젝트는 프로덕션 하나에만', () => {
    let l = [pr.createProduction('시즌 1'), pr.createProduction('시즌 2')];
    const [a, b] = l.map((x) => x.id);
    for (const id of ['p1', 'p2', 'p3']) l = pr.addProject(l, a, id);
    l = pr.moveProject(l, a, 'p3', -1);
    expect(l[0].projectIds).toEqual(['p1', 'p3', 'p2']);
    expect(pr.moveProject(l, a, 'p1', -1)[0].projectIds).toEqual(['p1', 'p3', 'p2']);
    l = pr.addProject(l, b, 'p3');
    expect(l[0].projectIds).toEqual(['p1', 'p2']);
    expect(pr.productionOf(l, 'p3')?.name).toBe('시즌 2');
    expect(pr.pruneMissing(l, new Set(['p1']))[0].projectIds).toEqual(['p1']);
  });

  it('다른 프로젝트 시퀀스 가져오기: 중첩까지 새 id, 자산은 같은 id(있으면 그대로), 새 빈', () => {
    const src = createProject('예고편');
    const inner = seq({ id: 'in', name: '안쪽' });
    inner.clips = [{ id: 'c0', trackId: inner.tracks[0].id, name: 'x', source: { type: 'asset', assetId: 'A' }, start: 0, duration: 30, srcIn: 0, speed: 1, reverse: false }];
    const outer = seq({ id: 'out', name: '본편' });
    outer.clips = [
      { id: 'c1', trackId: outer.tracks[0].id, name: '중첩', source: { type: 'sequence', sequenceId: 'in' }, start: 0, duration: 30, srcIn: 0, speed: 1, reverse: false, linkId: 'L' },
      { id: 'c2', trackId: outer.tracks[1].id, name: 'b', source: { type: 'asset', assetId: 'B' }, start: 0, duration: 30, srcIn: 0, speed: 1, reverse: false, linkId: 'L' },
    ];
    src.assets = [asset('A'), asset('B'), asset('C')];
    src.sequences = [inner, outer];
    const dst: Project = { ...createProject('본편 프로젝트'), assets: [asset('B')], sequences: [seq({ id: 'x', name: '본편' })] };
    const out = pr.importSequence(src, 'out').run(dst);
    expect(out.assets.map((a) => a.id)).toEqual(['B', 'A']);
    expect(out.bins.map((b) => b.name)).toEqual(['예고편 에서']);
    expect(out.assets[1].binId).toBe(out.bins[0].id);
    const [, ni, no] = out.sequences;
    expect(no.name).toBe('본편 (예고편)');
    expect(ni.id).not.toBe('in');
    expect(no.clips[0].source).toEqual({ type: 'sequence', sequenceId: ni.id });
    expect(no.clips[0].trackId).toBe(no.tracks[0].id);
    expect(no.clips[0].linkId).toBe(no.clips[1].linkId);
    expect(no.clips[0].linkId).not.toBe('L');
    expect(new Set(out.sequences.flatMap((s) => s.clips.map((c) => c.id))).size).toBe(3);
    // 원본은 그대로
    expect(src.sequences[1].clips[0].source).toEqual({ type: 'sequence', sequenceId: 'in' });
  });
});

describe('I1 팀 잠금', () => {
  it('잠금 상태와 올리기 판정', () => {
    const now = 1_000_000;
    const lock = tm.makeLock('김', 'A', now);
    expect(tm.lockState(null, 'A', now)).toBe('free');
    expect(tm.lockState(lock, 'A', now)).toBe('mine');
    expect(tm.lockState(lock, 'B', now + 1000)).toBe('other');
    expect(tm.lockState(lock, 'B', now + tm.STALE_MS + 1)).toBe('stale');
    expect(tm.canCheckIn(lock, 'A', 3, 3, now)).toEqual({ ok: true, version: 4 });
    expect(tm.canCheckIn(lock, 'A', 3, 4, now)).toMatchObject({ ok: false, reason: expect.stringContaining('더 새 버전') });
    expect(tm.canCheckIn(lock, 'B', 3, 3, now)).toMatchObject({ ok: false, reason: expect.stringContaining('김 님이 편집 중') });
    expect(tm.canCheckIn(null, 'A', 3, 3, now)).toMatchObject({ ok: false });
  });
  it('파일 읽기 검사', () => {
    const p = createProject('t');
    expect(tm.parseTeamFile(tm.makeTeamFile(p, 2, '김'))?.version).toBe(2);
    expect(tm.parseTeamFile({ format: 'rea-team', version: 1.5, project: p })).toBeNull();
    expect(tm.parseLock({ user: 'x' })).toBeNull();
  });
});

describe('I3 공용 라이브러리', () => {
  it('같은 색·같은 자산은 한 번만, 미디어는 같은 id로 넣고 있으면 그대로', () => {
    const a = asset('A', '로고');
    let l = sl.addItems([], [sl.colorItem('#AABBCC'), sl.colorItem('#aabbcc'), sl.mediaItem(a, 'p1')!]);
    l = sl.addItems(l, [sl.mediaItem({ ...a, name: '다른 이름' })!]);
    expect(l.map((x) => x.kind)).toEqual(['color', 'media']);
    expect(sl.mediaItem({ ...a, subclip: { parentId: 'P', inFrame: 0, outFrame: 1 } })).toBeNull();
    const p = createProject('p');
    const placed = sl.placeMedia(l, 'bin1').run(p);
    expect(placed.assets).toEqual([expect.objectContaining({ id: 'A', binId: 'bin1', markers: [] })]);
    expect(sl.placeMedia(l, null).run(placed)).toBe(placed);
  });
  it('색 칠하기·파일 검사', () => {
    expect(sl.colorPatch({ kind: 'shape' } as never, '#000000')).toEqual({ fill: '#000000', fillOn: true });
    expect(sl.colorPatch({ kind: 'image' } as never, '#000000')).toBeNull();
    const f = sl.parseLibrary({ format: 'rea-library', items: [{ id: '1', kind: 'color', color: '#zzzzzz' }, sl.colorItem('#010203')] });
    expect(f?.items).toHaveLength(1);
    expect(sl.parseLibrary({ items: [] })).toBeNull();
  });
});
