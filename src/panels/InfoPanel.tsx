'use client';
import { useState } from 'react';
import { useEditor } from '@/model/store';
import { useApp } from '@/ui/appStore';
import { renameAsset, updateAssetMeta, updateSubclip } from '@/model/commands';
import { framesToTimecode, parseTimecode } from '@/model/time';
import type { Asset, AssetMeta } from '@/model/types';
import { assetDurationFrames, formatBytes } from '@/media/probe-utils';
import { useAssetLink } from '@/media/mediaStore';

const fmt = (t: number) => new Date(t).toLocaleString('ko-KR');

/** 정보 패널: 자산을 고르면 A6 메타데이터, 아니면 프로젝트 요약. */
export function InfoPanel() {
  const p = useEditor((s) => s.project);
  const sel = useApp((s) => s.selectedAssetIds);
  if (!p) return null;
  const asset = sel.length === 1 ? p.assets.find((a) => a.id === sel[0]) : undefined;
  if (asset) return <AssetInfo key={asset.id} asset={asset} />;
  return (
    <div className="panel" data-panel="info">
      <dl className="kv">
        <dt>이름</dt><dd>{p.name}</dd>
        <dt>만든 시각</dt><dd>{fmt(p.createdAt)}</dd>
        <dt>마지막 수정</dt><dd>{fmt(p.updatedAt)}</dd>
        <dt>빈</dt><dd>{p.bins.length}</dd>
        <dt>시퀀스</dt><dd>{p.sequences.length}</dd>
        <dt>미디어</dt><dd>{p.assets.length}</dd>
      </dl>
      {sel.length > 1 && <p className="muted">{sel.length}개를 골랐습니다. 하나만 고르면 속성을 고칠 수 있습니다.</p>}
    </div>
  );
}

const FIELDS: [keyof Omit<AssetMeta, 'custom'>, string][] = [['description', '설명'], ['scene', '장면'], ['shot', '샷'], ['note', '메모']];

function AssetInfo({ asset }: { asset: Asset }) {
  const exec = useEditor((s) => s.exec);
  const { status } = useAssetLink(asset);
  const [key, setKey] = useState('');
  const [val, setVal] = useState('');
  const i = asset.info;
  const tc = (f: number) => framesToTimecode(f, i.timebase);
  const commit = (k: keyof AssetMeta, label: string) => (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.target.value !== asset.meta[k]) exec(updateAssetMeta(asset.id, { [k]: e.target.value }, label));
  };
  const subEdit = (which: 'in' | 'out') => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || !asset.subclip) return;
    const f = parseTimecode(e.currentTarget.value, i.timebase);
    if (f === null) return;
    const max = i.durationFrames - 1;
    const inF = which === 'in' ? Math.min(Math.max(0, f), asset.subclip.outFrame - 1) : asset.subclip.inFrame;
    const outF = which === 'out' ? Math.max(Math.min(max, f), asset.subclip.inFrame + 1) : asset.subclip.outFrame;
    exec(updateSubclip(asset.id, inF, outF));
    e.currentTarget.value = tc(which === 'in' ? inF : outF);
  };
  return (
    <div className="panel" data-panel="info">
      <label className="field compact"><span>이름</span>
        <input defaultValue={asset.name} onBlur={(e) => e.target.value.trim() && e.target.value !== asset.name && exec(renameAsset(asset.id, e.target.value.trim()))} />
      </label>
      <dl className="kv">
        <dt>종류</dt><dd>{{ video: '영상', audio: '오디오', image: '이미지' }[asset.kind]}{asset.subclip ? ' (서브클립)' : ''}</dd>
        <dt>파일</dt><dd title={asset.relPath}>{asset.fileName}</dd>
        <dt>연결</dt><dd>{status === 'online' ? '연결됨' : status === 'offline' ? '끊김' : '권한 필요'} · {asset.fileRef.type === 'opfs' ? '앱 저장소' : asset.fileRef.type === 'handle' ? '원본 참조(권한 유지)' : '원본 참조'}</dd>
        <dt>형식</dt><dd>{i.container}</dd>
        <dt>코덱</dt><dd data-testid="meta-codec">{[i.videoCodec, i.audioCodec].filter(Boolean).join(' / ') || '없음'}</dd>
        {i.width && <><dt>크기</dt><dd>{i.width}×{i.height}</dd></>}
        {i.fps && <><dt>프레임</dt><dd>{i.fps}fps</dd></>}
        {i.sampleRate && <><dt>오디오</dt><dd>{i.sampleRate}Hz · {i.channels}ch</dd></>}
        <dt>길이</dt><dd className="mono">{tc(assetDurationFrames(asset))}</dd>
        <dt>용량</dt><dd>{formatBytes(i.sizeBytes)}</dd>
        <dt>마커</dt><dd>{asset.markers.length}</dd>
      </dl>

      {asset.subclip && (
        <div className="row gap">
          <label className="field compact"><span>서브클립 인</span><input data-testid="subclip-in" className="mono" defaultValue={tc(asset.subclip.inFrame)} onKeyDown={subEdit('in')} /></label>
          <label className="field compact"><span>서브클립 아웃</span><input data-testid="subclip-out" className="mono" defaultValue={tc(asset.subclip.outFrame)} onKeyDown={subEdit('out')} /></label>
        </div>
      )}

      <h3 className="mt">메타데이터</h3>
      {FIELDS.map(([k, label]) => (
        <label key={k} className="field compact"><span>{label}</span>
          <input data-testid={`meta-${k}`} defaultValue={asset.meta[k]} onBlur={commit(k, label)} />
        </label>
      ))}
      <h3 className="mt">사용자 필드</h3>
      <ul className="list">
        {Object.entries(asset.meta.custom).map(([k, v]) => (
          <li key={k} data-testid="meta-custom-row" className="row">
            <span className="muted">{k}</span><span className="grow">{v}</span>
            <button className="icon" aria-label={`${k} 지우기`} onClick={() => {
              const { [k]: _gone, ...rest } = asset.meta.custom;
              void _gone;
              exec(updateAssetMeta(asset.id, { custom: rest }, `${k} 지우기`));
            }}>✕</button>
          </li>
        ))}
      </ul>
      <div className="row gap">
        <input data-testid="meta-custom-key" placeholder="필드 이름" value={key} onChange={(e) => setKey(e.target.value)} />
        <input data-testid="meta-custom-value" className="grow" placeholder="값" value={val} onChange={(e) => setVal(e.target.value)} />
        <button data-testid="meta-custom-add" disabled={!key.trim()} onClick={() => {
          exec(updateAssetMeta(asset.id, { custom: { ...asset.meta.custom, [key.trim()]: val } }, key.trim()));
          setKey(''); setVal('');
        }}>추가</button>
      </div>
    </div>
  );
}
