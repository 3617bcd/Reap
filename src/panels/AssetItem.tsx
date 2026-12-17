'use client';
import { useState } from 'react';
import type { Asset } from '@/model/types';
import { framesToTimecode } from '@/model/time';
import { assetDurationFrames, formatBytes } from '@/media/probe-utils';
import { useAssetLink } from '@/media/mediaStore';
import type { ViewMode } from '@/ui/appStore';

const KIND_ICON = { video: '🎞', audio: '🔊', image: '🖼' } as const;

export function formatLine(a: Asset): string {
  const i = a.info;
  if (a.kind === 'video') return [`${i.width}×${i.height}`, `${i.fps}fps`, i.videoCodec, i.audioCodec].filter(Boolean).join(' · ');
  if (a.kind === 'audio') return [i.sampleRate ? `${(i.sampleRate / 1000).toFixed(1)}kHz` : '', i.channels ? `${i.channels}ch` : '', i.audioCodec].filter(Boolean).join(' · ');
  return `${i.width}×${i.height} · ${i.container}`;
}

/** A5 썸네일: 마우스를 가로로 움직이면 그 위치의 프레임을 보여 준다. */
export function Thumb({ thumbs }: { thumbs: string[] }) {
  const [idx, setIdx] = useState(0);
  return (
    <div
      className="thumb"
      data-testid="asset-thumb"
      data-count={thumbs.length}
      data-index={idx}
      onMouseMove={(e) => {
        if (thumbs.length < 2) return;
        const r = e.currentTarget.getBoundingClientRect();
        setIdx(Math.min(thumbs.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * thumbs.length))));
      }}
      onMouseLeave={() => setIdx(0)}
    >
      {thumbs[idx] ? <img src={thumbs[idx]} alt="" draggable={false} /> : <span className="muted">…</span>}
    </div>
  );
}

export function MiniWave({ peaks }: { peaks?: number[] }) {
  if (!peaks?.length) return <div className="thumb audio"><span className="muted">🔊</span></div>;
  const n = 60;
  const step = peaks.length / n;
  return (
    <div className="thumb audio">
      <svg viewBox={`0 0 ${n} 20`} preserveAspectRatio="none">
        {Array.from({ length: n }, (_, i) => {
          const v = Math.max(...peaks.slice(Math.floor(i * step), Math.floor((i + 1) * step) || 1)) * 9 + 0.5;
          return <rect key={i} x={i + 0.15} y={10 - v} width={0.7} height={v * 2} />;
        })}
      </svg>
    </div>
  );
}

interface Props {
  asset: Asset;
  view: ViewMode;
  selected: boolean;
  onSelect: (e: React.MouseEvent) => void;
  style?: React.CSSProperties;
  onPointerDown?: (e: React.PointerEvent) => void;
}

export function AssetItem({ asset, view, selected, onSelect, style, onPointerDown }: Props) {
  const { status, derived } = useAssetLink(asset);
  const dur = framesToTimecode(assetDurationFrames(asset), asset.info.timebase);
  const proxy = derived?.proxy?.status ?? 'none';
  const common = {
    'data-testid': 'asset-item',
    id: `asset-opt-${asset.id}`,
    role: 'option',
    'aria-selected': selected,
    'aria-label': `${asset.name}, ${{ video: '영상', audio: '소리', image: '그림' }[asset.kind]}, ${dur}`,
    'data-kind': asset.kind,
    'data-label': asset.label,
    'data-status': status,
    'data-proxy': proxy,
    className: `asset ${view} ${selected ? 'selected' : ''} label-${asset.label}`,
    onClick: onSelect,
    draggable: view !== 'free',
    onDragStart: (e: React.DragEvent) => e.dataTransfer.setData('application/x-rea-asset', asset.id),
    style,
    onPointerDown,
    title: asset.relPath ?? asset.fileName,
  };
  const badges = (
    <>
      {asset.subclip && <span className="badge">서브클립</span>}
      {status !== 'online' && <span className="badge warn">{status === 'offline' ? '오프라인' : '권한 필요'}</span>}
      {proxy === 'ready' && <span className="badge ok">프록시</span>}
      {proxy === 'making' && <span className="badge">프록시 {Math.round((derived?.proxy?.progress ?? 0) * 100)}%</span>}
    </>
  );
  const visual = asset.kind === 'audio' ? <MiniWave peaks={derived?.peaks} /> : <Thumb thumbs={derived?.thumbs ?? []} />;

  if (view === 'list') {
    return (
      <div {...common}>
        <span className="label-dot" />
        <span className="kind">{KIND_ICON[asset.kind]}</span>
        <span className="grow name">{asset.name} {badges}</span>
        <span className="mono" data-testid="asset-duration">{dur}</span>
        <span className="muted fmt" data-testid="asset-format">{formatLine(asset)}</span>
        <span className="muted size" data-testid="asset-size">{formatBytes(asset.info.sizeBytes)}</span>
      </div>
    );
  }
  return (
    <div {...common}>
      {visual}
      <div className="card-meta">
        <span className="label-dot" />
        <span className="grow name">{asset.name}</span>
      </div>
      <div className="card-meta muted">
        <span className="mono" data-testid="asset-duration">{dur}</span>
        <span className="grow fmt" data-testid="asset-format">{formatLine(asset)}</span>
        <span data-testid="asset-size">{formatBytes(asset.info.sizeBytes)}</span>
      </div>
      <div className="card-badges">{badges}</div>
    </div>
  );
}
