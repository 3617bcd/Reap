import { expect, type Download, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { menu } from './helpers';
import { setPlayhead, setSourceRange, tab } from './edit-helpers';
import { importFiles } from './media-helpers';

export const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'rea-m3-'));

export async function saveDownload(d: Download): Promise<string> {
  const p = path.join(OUT, `${Date.now()}-${d.suggestedFilename()}`);
  await d.saveAs(p);
  return p;
}

export interface StreamInfo { color_range?: string; codec_type: string; codec_name: string; width?: number; height?: number; nb_read_frames?: string; duration?: string; r_frame_rate?: string; sample_rate?: string }

/** ffprobe로 스트림 정보(프레임 수는 실제로 풀어서 센다) */
export function probe(file: string): { streams: StreamInfo[]; format: { duration: string; format_name: string } } {
  const out = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file], { maxBuffer: 64 << 20 }).toString();
  return JSON.parse(out);
}

/** n번째 프레임의 밝기(Y) 평면을 꺼낸다. 전체 범위(pc)로 표시된 파일도 제한 범위(16~235)로 맞춰 읽는다 */
export function grayFrame(file: string, n: number): { w: number; h: number; px: Buffer; full: boolean } {
  const s = probe(file).streams.find((x) => x.codec_type === 'video')!;
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${n}),scale=out_range=tv`, '-vsync', '0', '-frames:v', '1', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-'], { maxBuffer: 64 << 20 });
  return { w: s.width!, h: s.height!, px: raw.subarray(0, s.width! * s.height!), full: false };
}

/**
 * count1080.mp4 밝기 Y = 22 + 13 × 자리값(제한 범위). 전체 범위(pc)로 표시된 파일(VP9 등)은
 * Y' = (Y − 16) × 255/219 ≈ 7 + 15.14 × 자리값.
 */
export const digit = (y: number, full = false) => (full ? Math.round((y - 7) / 15.14) : Math.round((y - 22) / 13));

/**
 * count1080.mp4 프레임 번호 읽기. 화면을 가로 셋으로 나눠 Y = 22 + 13 × 16진 자리값(왼쪽부터 1·16·256 자리).
 * rect = 내용이 놓인 사각형(비율이 달라 띠가 생겼을 때)
 */
export function countFrameAt(file: string, n: number, rect?: { x: number; y: number; w: number; h: number }) {
  const { w, h, px, full } = grayFrame(file, n);
  const r = rect ?? { x: 0, y: 0, w, h };
  const at = (fx: number, fy = 0.5) => px[Math.floor(r.y + r.h * fy) * w + Math.floor(r.x + r.w * fx)];
  return digit(at(1 / 6), full) + 16 * digit(at(0.5), full) + 256 * digit(at(5 / 6), full);
}

export function grayAt(file: string, n: number, fx: number, fy: number) {
  const { w, h, px } = grayFrame(file, n);
  return px[Math.floor(h * fy) * w + Math.floor(w * fx)];
}

/** count1080.mp4를 가져와 새 시퀀스 V1·A1에 [inTc, outTc]를 놓는다 */
export async function setupCount(page: Page, inTc = '00:00:00:00', outTc = '00:01:59:29') {
  await importFiles(page, ['count1080.mp4']);
  await page.getByTestId('sequence-add').click();
  await tab(page, '타임라인');
  await setSourceRange(page, 'count1080.mp4', inTc, outTc);
  await tab(page, '타임라인');
  await setPlayhead(page, '00:00:00:00');
  await page.getByTestId('source-overwrite').click();
  await tab(page, '타임라인');
}

/** 프로그램 모니터에서 시퀀스 인·아웃을 지정한다(아웃 포함) */
export async function setSeqInOut(page: Page, inTc: string, outTc: string) {
  await tab(page, '프로그램 모니터');
  const tc = page.getByTestId('program-tc');
  await tc.fill(inTc);
  await tc.press('Enter');
  await page.getByTestId('program-in').click();
  await tc.fill(outTc);
  await tc.press('Enter');
  await page.getByTestId('program-out').click();
}

export async function openExport(page: Page) {
  await menu(page, 'file', 'exportMedia');
  await expect(page.getByTestId('export-dialog')).toBeVisible();
}

/** OpenTimelineIO(EDL·FCP XML 읽기 라이브러리)로 파일을 읽어 트랙별 클립 목록을 돌려준다 */
export function otioRead(file: string, adapter: 'cmx_3600' | 'fcp_xml', rate = 30) {
  const py = `
import sys, json, opentimelineio as otio
tl = otio.adapters.read_from_file(sys.argv[1], adapter_name=sys.argv[2]${adapter === 'cmx_3600' ? ', rate=float(sys.argv[3])' : ''})
out = []
for t in tl.tracks:
    clips = []
    for c in t.find_clips(shallow_search=True) if hasattr(t, 'find_clips') else t.each_clip():
        rp = c.range_in_parent()
        sr = c.source_range
        clips.append({'name': c.name, 'start': round(rp.start_time.to_frames(${rate})), 'duration': round(rp.duration.to_frames(${rate})), 'srcIn': round(sr.start_time.to_frames(${rate})) if sr else None})
    out.append({'kind': t.kind, 'name': t.name, 'clips': clips})
print(json.dumps(out))
`;
  return JSON.parse(execFileSync('python3', ['-c', py, file, adapter, String(rate)]).toString()) as { kind: string; name: string; clips: { name: string; start: number; duration: number; srcIn: number | null }[] }[];
}

export function unzipList(file: string): string[] {
  return execFileSync('python3', ['-c', 'import sys,zipfile;print("\\n".join(zipfile.ZipFile(sys.argv[1]).namelist()))', file]).toString().trim().split('\n');
}

export function unzipRead(file: string, name: string): string {
  return execFileSync('python3', ['-c', 'import sys,zipfile;sys.stdout.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]).decode())', file, name]).toString();
}

export function unzipTest(file: string): string {
  return execFileSync('python3', ['-c', 'import sys,zipfile;print(zipfile.ZipFile(sys.argv[1]).testzip())', file]).toString().trim();
}
