import { describe, it, expect } from 'vitest';
import { resolveSource } from '@/media/resolve';
import { kindFromName, formatBytes, assetDurationFrames } from '@/media/probe-utils';
import type { Asset } from '@/model/types';

const base = { proxyReady: true, useProxies: true };
describe('A7 프록시 규칙', () => {
  it('편집은 프록시, 내보내기는 항상 원본', () => {
    expect(resolveSource({ ...base, purpose: 'edit' })).toBe('proxy');
    expect(resolveSource({ ...base, purpose: 'export' })).toBe('original');
    expect(resolveSource({ ...base, useProxies: false, purpose: 'edit' })).toBe('original');
    expect(resolveSource({ ...base, proxyReady: false, purpose: 'edit' })).toBe('original');
  });
});
describe('A2 형식 판별', () => {
  it('확장자로 종류를 고른다', () => {
    expect(kindFromName('a.MKV', '')).toBe('video');
    expect(kindFromName('a.mp3', '')).toBe('audio');
    expect(kindFromName('a.png', 'image/png')).toBe('image');
    expect(kindFromName('a.txt', 'text/plain')).toBeNull();
    expect(formatBytes(1024 ** 3 + 300000)).toBe('1.0 GB');
  });
  it('서브클립 길이 = 아웃 - 인 + 1', () => {
    const a = { kind: 'video', info: { durationFrames: 90 }, subclip: { parentId: 'p', inFrame: 30, outFrame: 61 } } as unknown as Asset;
    expect(assetDurationFrames(a)).toBe(32);
  });
});
