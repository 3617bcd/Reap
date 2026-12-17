'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '@/model/store';
import { useApp } from '@/ui/appStore';
import { addMarker, createSubclip, removeMarker, setInOut, updateMarker } from '@/model/commands';
import { framesToTimecode, parseTimecode } from '@/model/time';
import { LABEL_COLORS, type Asset } from '@/model/types';
import { createProxy, regrantPermission, relink, rootId, useAssetLink } from '@/media/mediaStore';
import { resolveSource } from '@/media/resolve';
import { LABEL_NAMES } from './ProjectPanel';
import { Waveform } from './Waveform';
import { sourceBus, sourceSeek } from './sourceBus';
import { useTimeline } from '@/ui/timelineStore';
import { sourceToTimeline } from '@/ui/editActions';

function useObjectUrl(file: File | undefined) {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : undefined), [file]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return url;
}

/** 선택한 자산을 미리 보는 모니터. 프레임 단위 편집 엔진은 M2에서 붙고, 여기서는 HTML 미디어 요소로 본다. */
export function SourceMonitor() {
  const project = useEditor((s) => s.project);
  const sel = useApp((s) => s.selectedAssetIds);
  const asset = project?.assets.find((a) => a.id === sel[0]);
  if (!asset) {
    return (
      <div className="panel stub" data-panel="source">
        <div className="monitor"><span>00:00:00:00</span></div>
        <p className="muted">프로젝트 패널에서 클립을 고르면 여기서 봅니다.</p>
      </div>
    );
  }
  return <Viewer key={asset.id} asset={asset} />;
}

/** 클립을 고르면 단축키(재생·프레임 이동)가 소스 모니터로 향한다 */
function useSourceFocus(assetId: string) {
  useEffect(() => { useTimeline.getState().set({ activeMonitor: 'source' }); }, [assetId]);
}

function Viewer({ asset }: { asset: Asset }) {
  const exec = useEditor((s) => s.exec);
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const { status, file, derived } = useAssetLink(asset);
  useSourceFocus(asset.id);
  const proxyReady = derived?.proxy?.status === 'ready';
  const source = resolveSource({ purpose: 'edit', proxyReady, useProxies: prefs.media.useProxies });
  const playFile = source === 'proxy' ? derived?.proxy?.file : file;
  const url = useObjectUrl(playFile);
  const mediaRef = useRef<HTMLVideoElement & HTMLAudioElement>(null);

  const tb = asset.info.timebase;
  const fps = asset.info.fps ?? tb;
  const first = asset.subclip?.inFrame ?? 0;
  const last = asset.subclip ? asset.subclip.outFrame : Math.max(0, asset.info.durationFrames - 1);
  const [frame, setFrameState] = useState(() => {
    if (sourceSeek.assetId !== asset.id || sourceSeek.frame === undefined) return first;
    return Math.min(last, Math.max(first, Math.round(sourceSeek.frame)));
  });
  const [tcText, setTcText] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [res, setRes] = useState('');
  const [relinkMsg, setRelinkMsg] = useState<string | null>(null);
  const tc = (f: number) => framesToTimecode(f, tb);
  const clamp = (f: number) => Math.min(last, Math.max(first, Math.round(f)));

  const setFrame = (f: number) => {
    const v = clamp(f);
    setFrameState(v);
    const m = mediaRef.current;
    if (m && asset.kind !== 'image') m.currentTime = (v + 0.5) / fps;
  };

  // 재생 중에는 미디어 시계를 따라 프레임을 갱신하고, 구간 끝에서 멈춘다
  useEffect(() => {
    const m = mediaRef.current;
    if (!m || !playing) return;
    let raf = 0;
    const tick = () => {
      const f = Math.floor(m.currentTime * fps + 1e-6);
      if (f >= last) { m.pause(); setPlaying(false); setFrameState(last); return; }
      setFrameState(Math.max(first, f));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, fps, first, last]);

  const playPause = () => {
    const m = mediaRef.current;
    if (!m || asset.kind === 'image') return;
    if (m.paused) { if (frame >= last) setFrame(first); void m.play(); setPlaying(true); } else { m.pause(); setPlaying(false); }
  };
  const markIn = () => exec(setInOut(asset.id, frame, asset.outFrame !== undefined && asset.outFrame < frame ? undefined : asset.outFrame));
  const markOut = () => exec(setInOut(asset.id, asset.inFrame !== undefined && asset.inFrame > frame ? undefined : asset.inFrame, frame));
  const marker = () => exec(addMarker({ kind: 'asset', id: asset.id }, frame));

  // A10 검색 결과로 열렸으면 그 프레임으로(미디어 요소가 생긴 뒤 한 번)
  useEffect(() => {
    if (sourceSeek.assetId === asset.id && sourceSeek.frame !== undefined) {
      const f = sourceSeek.frame;
      sourceSeek.assetId = undefined; sourceSeek.frame = undefined;
      setFrame(f);
    }
  }); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    Object.assign(sourceBus, { playPause, markIn, markOut, addMarker: marker, stepBack: () => setFrame(frame - 1), stepFwd: () => setFrame(frame + 1) });
    return () => { for (const k of Object.keys(sourceBus)) delete sourceBus[k as keyof typeof sourceBus]; };
  });

  const canSub = asset.inFrame !== undefined && asset.outFrame !== undefined && asset.outFrame > asset.inFrame;
  const makeSub = () => {
    if (!canSub) return;
    const n = (useEditor.getState().project?.assets.filter((a) => a.subclip?.parentId === rootId(asset)).length ?? 0) + 1;
    exec(createSubclip(asset, asset.inFrame!, asset.outFrame!, `${asset.name.replace(/ 서브클립 \d+$/, '')} 서브클립 ${n}`));
  };

  const mediaProps = {
    ref: mediaRef,
    'data-testid': 'source-media',
    'data-source': source,
    'data-resolution': res,
    src: url,
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLVideoElement>) => {
      const v = e.currentTarget;
      if (v.videoWidth) setRes(`${v.videoWidth}x${v.videoHeight}`);
      v.currentTime = (frame + 0.5) / fps;
    },
    onPause: () => setPlaying(false),
  };

  return (
    <div className="panel source" data-panel="source" tabIndex={-1} aria-label="소스 모니터" onPointerDown={() => useTimeline.getState().set({ activeMonitor: 'source' })} onFocus={() => useTimeline.getState().set({ activeMonitor: 'source' })}>
      <div className="source-head">
        <b className="grow">{asset.name}</b>
        {asset.kind === 'video' && (
          <>
            <span className="muted">{proxyReady ? '프록시 준비됨' : derived?.proxy?.status === 'making' ? `프록시 ${Math.round((derived.proxy.progress ?? 0) * 100)}%` : derived?.proxy?.status === 'error' ? `프록시 실패: ${derived.proxy.error}` : '프록시 없음'}</span>
            {!proxyReady && derived?.proxy?.status !== 'making' && status === 'online' && <button onClick={() => void createProxy(asset)}>프록시 만들기</button>}
            <button data-testid="proxy-toggle" aria-pressed={prefs.media.useProxies} onClick={() => setPrefs({ ...prefs, media: { ...prefs.media, useProxies: !prefs.media.useProxies } })} title="편집할 때 프록시를 쓸지 정합니다. 내보내기는 언제나 원본입니다.">
              프록시로 편집 {prefs.media.useProxies ? '켬' : '끔'}
            </button>
            <span className="muted">내보내기: <b data-testid="export-source">{resolveSource({ purpose: 'export', proxyReady, useProxies: prefs.media.useProxies }) === 'original' ? '원본' : '프록시'}</b></span>
          </>
        )}
      </div>

      {status !== 'online' && !(source === 'proxy' && playFile) && (
        <div className="offline">
          {status === 'needs-permission' ? (
            <>
              <p>이 파일을 다시 읽으려면 권한이 필요합니다.</p>
              <button className="primary" onClick={() => void regrantPermission(asset)}>권한 다시 허용</button>
            </>
          ) : (
            <>
              <p>원본 파일과 연결이 끊겼습니다(새로고침하면 파일 선택 창으로 가져온 파일은 다시 연결해야 합니다). 같은 파일을 고르세요: <b>{asset.fileName}</b></p>
              <input data-testid="relink-input" type="file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setRelinkMsg(await relink(asset, f)); e.target.value = ''; }} />
              {relinkMsg && <p className="warn">{relinkMsg}</p>}
            </>
          )}
        </div>
      )}

      <div className="monitor live">
        {asset.kind === 'video' && <video {...mediaProps} playsInline />}
        {asset.kind === 'audio' && <audio {...mediaProps} />}
        {asset.kind === 'image' && url && <img data-testid="source-media" data-source={source} src={url} alt="" />}
        {asset.kind === 'audio' && <div className="audio-art">🔊</div>}
      </div>

      {asset.kind !== 'image' && <Waveform peaks={derived?.peaks} position={(frame - first) / Math.max(1, last - first)} height={asset.kind === 'audio' ? 64 : 32} />}

      <div className="transport">
        <button data-testid="source-step-back" onClick={() => setFrame(frame - 1)} title="한 프레임 뒤로">◀︎|</button>
        <button onClick={playPause} disabled={asset.kind === 'image' || !url}>{playing ? '❚❚' : '▶︎'}</button>
        <button data-testid="source-step-fwd" onClick={() => setFrame(frame + 1)} title="한 프레임 앞으로">|▶︎</button>
        <input
          data-testid="source-tc"
          className="mono tc"
          value={tcText ?? tc(frame)}
          onChange={(e) => setTcText(e.target.value)}
          onBlur={() => setTcText(null)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            const f = parseTimecode((e.target as HTMLInputElement).value, tb);
            if (f !== null) setFrame(f);
            setTcText(null);
          }}
          title="타임코드나 프레임 수를 넣고 Enter"
        />
        <span className="muted mono">/ {tc(last)}</span>
        <span className="sep" />
        <button data-testid="source-in" onClick={markIn} title="인 지정 (I)">인</button>
        <button data-testid="source-out" onClick={markOut} title="아웃 지정 (O)">아웃</button>
        <span data-testid="source-inout" className="mono muted">
          {asset.inFrame !== undefined || asset.outFrame !== undefined
            ? `${asset.inFrame !== undefined ? tc(asset.inFrame) : '처음'} ~ ${asset.outFrame !== undefined ? tc(asset.outFrame) : '끝'}`
            : '인·아웃 없음'}
        </span>
        <button onClick={() => exec(setInOut(asset.id, undefined, undefined))} disabled={asset.inFrame === undefined && asset.outFrame === undefined}>지우기</button>
        <span className="sep" />
        <button data-testid="source-marker" onClick={marker} title="마커 추가 (M)">마커</button>
        <button data-testid="subclip-make" onClick={makeSub} disabled={!canSub} title="인~아웃 구간을 서브클립으로">서브클립</button>
        <span className="sep" />
        <button data-testid="source-insert" onClick={() => sourceToTimeline('insert')} title="재생 헤드에 삽입, 뒤를 민다 (,)">삽입</button>
        <button data-testid="source-overwrite" onClick={() => sourceToTimeline('overwrite')} title="재생 헤드부터 덮어쓰기 (.)">덮어쓰기</button>
      </div>

      {asset.markers.length > 0 && (
        <ul className="list markers">
          {asset.markers.map((m) => {
            const t = { kind: 'asset' as const, id: asset.id };
            return (
              <li key={m.id} data-testid="marker-item" className={`row label-${m.color}`}>
                <span className="label-dot" />
                <button className="link mono" onClick={() => setFrame(m.frame)}>{tc(m.frame)}</button>
                <select className="mini" value={m.color} onChange={(e) => exec(updateMarker(t, m.id, { color: e.target.value as typeof m.color }))}>
                  {LABEL_COLORS.filter((c) => c !== 'none').map((c) => <option key={c} value={c}>{LABEL_NAMES[c]}</option>)}
                </select>
                <input className="grow" placeholder="이름" defaultValue={m.label} onBlur={(e) => e.target.value !== m.label && exec(updateMarker(t, m.id, { label: e.target.value }))} />
                <input className="grow" placeholder="메모" defaultValue={m.note} onBlur={(e) => e.target.value !== m.note && exec(updateMarker(t, m.id, { note: e.target.value }))} />
                <button className="icon" aria-label="마커 지우기" onClick={() => exec(removeMarker(t, m.id))}>✕</button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
