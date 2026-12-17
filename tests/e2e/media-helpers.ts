import { expect, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

export const FIX = (name: string) => path.join(__dirname, '..', 'fixtures', name);
export const ALL_FORMATS = ['clip-h264.mp4', 'clip.mov', 'clip.webm', 'clip.mkv', 'tone.mp3', 'tone.wav', 'still.png'];

export async function importFiles(page: Page, names: string[]) {
  await page.getByTestId('media-input').setInputFiles(names.map(FIX));
  await expect(page.getByTestId('import-busy')).toHaveCount(0, { timeout: 30_000 });
}

export function asset(page: Page, name: string) {
  return page.getByTestId('asset-item').filter({ hasText: name });
}

/**
 * 1GB 짜리 MP4. 앞은 진짜 영상(moov 앞쪽), 뒤에 1GB free 박스를 성기게(sparse) 붙인다.
 * 디스크는 거의 쓰지 않지만 파일 크기는 1GB를 넘는다.
 */
export function makeHugeMp4(): string {
  const out = path.join(os.tmpdir(), 'rea-huge-1gb.mp4');
  const head = fs.readFileSync(FIX('clip-h264.mp4'));
  const boxSize = 1024 * 1024 * 1024;
  const fd = fs.openSync(out, 'w');
  fs.writeSync(fd, head, 0, head.length, 0);
  const hdr = Buffer.alloc(8);
  hdr.writeUInt32BE(boxSize, 0);
  hdr.write('free', 4, 'ascii');
  fs.writeSync(fd, hdr, 0, 8, head.length);
  fs.ftruncateSync(fd, head.length + boxSize);
  fs.closeSync(fd);
  return out;
}
