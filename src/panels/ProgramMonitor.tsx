'use client';
import { onlyMixChanged } from '@/model/audio';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '@/model/store';
import { clipStateAt } from '@/model/animate';
import { clipMapper, sourceSize } from '@/model/graphics';
import { measureText } from '@/engine/draw2d';
import { setProp } from '@/model/clipfx';
import * as gx from '@/model/graphics';
import { addMaskPoint, useGfx } from '@/ui/gfxActions';
import type { Mask, Sequence } from '@/model/types';
import { useMedia } from '@/media/mediaStore';
import { framesToTimecode, parseTimecode } from '@/model/time';
import { makeCtx, seqDuration, srcFrameAt, videoLayersAt } from '@/model/timeline';
import { stabWarp } from '@/model/vision';
import { segmentAt, useVision } from '@/ui/visionActions';
import { addTextClip, seqCmd } from '@/model/commands';
import { Player, usePlayer } from '@/engine/player';
import { renderClipSource } from '@/engine/render';
import { editFile } from '@/engine/sources';
import { programBus, useTimeline, type Quality } from '@/ui/timelineStore';
import { activeSeq } from '@/ui/editActions';
import { usePreviews } from '@/engine/preview';
import { emitProgramFrame } from '@/ui/colorActions';
import { clearSeqInOut, markSeqIn, markSeqOut, renderInOut } from '@/ui/outputActions';
import { applyAngleCuts, angleOf } from '@/model/multicam';
import { commitAngleCuts, multicamAtPlayhead, setAudioAngle, switchAngleAtPlayhead } from '@/ui/multicamActions';
import { announce } from '@/ui/a11y';
import { closeOutput, mirrorProgramFrame, openOutput, useOutput } from '@/ui/outputWindow';
import type { Clip, Project } from '@/model/types';

/** B2 프로그램 모니터: 시퀀스 재생, 표시 품질, L2 안전 영역, B13 원본 비교 */
export function ProgramMonitor() {
  const project = useEditor((s) => s.project);
  const seqId = useTimeline((s) => s.activeSeqId);
  const seq = project?.sequences.find((s) => s.id === seqId) ?? null;
  const playhead = useTimeline((s) => (seqId ? s.playheads[seqId] ?? 0 : 0));
  const quality = useTimeline((s) => s.quality);
  const safe = useTimeline((s) => s.safeArea);
  const compare = useTimeline((s) => s.compare);
  const mcOn = useTimeline((s) => s.multicam);
  const outOpen = useOutput((s) => s.open);
  const tool = useTimeline((s) => s.tool);
  const set = useTimeline((s) => s.set);
  const stats = usePlayer();
  // 파일이 연결되거나 프록시가 생기면 다시 그린다
  const mediaFiles = useMedia((s) => s.files);
  const mediaDerived = useMedia((s) => s.derived);
  const previewFiles = usePreviews((s) => s.files);
  const previewJob = usePreviews((s) => s.job);
  const previewError = usePreviews((s) => s.error);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState({ frame: -1, layers: 0, ready: false, preview: false });
  const [tcText, setTcText] = useState<string | null>(null);
  const live = useRef({ project, seq, quality });
  live.current = { project, seq, quality };
  // B8 재생 중 누른 앵글 전환(멈출 때 명령 하나로 넣는다)과 그것을 반영한 미리 보기
  const mcCuts = useRef<{ frame: number; angle: number }[]>([]);
  const mcLive = useRef<{ project: Project; seq: Sequence } | null>(null);
  const [mcPending, setMcPending] = useState<{ frame: number; angle: number }[]>([]);

  const player = useMemo(() => new Player({
    canvas: () => canvasRef.current,
    project: () => live.current.project,
    seq: () => live.current.seq,
    quality: () => live.current.quality,
    onFrame: (frame, layers, preview) => { setShown((s) => ({ ...s, frame, layers, preview })); emitProgramFrame(canvasRef.current); const sq = live.current.seq; mirrorProgramFrame(canvasRef.current, frame, sq ? framesToTimecode(frame, sq.fps) : ''); },
    onPlayhead: (f) => useTimeline.getState().setPlayhead(f),
    live: () => mcLive.current,
  }), []);
  useEffect(() => () => player.dispose(), [player]);

  const W = seq ? Math.max(1, Math.round(seq.width / quality)) : 1;
  const H = seq ? Math.max(1, Math.round(seq.height / quality)) : 1;

  useEffect(() => {
    if (!seq || stats.playing) return;
    let alive = true;
    setShown((s) => ({ ...s, ready: false }));
    void player.show(playhead).then((ok) => { if (alive) setShown((s) => ({ ...s, ready: ok })); });
    return () => { alive = false; };
  }, [player, project, seq, playhead, quality, W, H, stats.playing, mediaFiles, mediaDerived, previewFiles]);

  // 시퀀스를 바꾸거나 편집하면 재생을 멈춘다
  // 편집하면 멈춘다. 믹서 값만 바뀌면(F5) 멈추지 않고 재생 중인 소리에 바로 반영한다(player가 구독)
  const lastProject = useRef(project);
  useEffect(() => {
    const prev = lastProject.current;
    lastProject.current = project;
    if (prev && project && prev !== project && onlyMixChanged(prev, project)) return;
    player.stop();
  }, [player, seqId, project]);

  const end = seq ? seqDuration(seq) : 0;
  const go = (f: number) => { player.stop(); useTimeline.getState().setPlayhead(Math.max(0, Math.min(Math.max(0, end), f))); };
  const playPause = () => (usePlayer.getState().playing ? player.stop(useTimeline.getState().playheads[seqId ?? ''] ?? 0) : void player.play(playhead));

  // B8 멈추면 재생 중 누른 전환을 명령 하나로 넣는다
  useEffect(() => {
    if (stats.playing || !seqId) return;
    const cuts = mcCuts.current;
    mcCuts.current = [];
    mcLive.current = null;
    setMcPending([]);
    if (cuts.length) commitAngleCuts(seqId, cuts);
  }, [stats.playing, seqId]);

  /** B8 앵글 전환: 재생 중이면 지금 프레임에 전환을 기록하고 화면에 바로 보이게, 멈춰 있으면 재생 헤드 아래 조각의 앵글을 바꾼다 */
  const camera = (angle: number) => {
    const p = live.current.project;
    const s = live.current.seq;
    if (!p || !s) return;
    if (!usePlayer.getState().playing) { switchAngleAtPlayhead(angle); return; }
    const frame = useTimeline.getState().playheads[s.id] ?? 0;
    const hit = multicamAtPlayhead(p, s);
    if (!hit || angle >= hit.src.multicam!.angles.length) return;
    mcCuts.current = [...mcCuts.current.filter((c) => c.frame !== frame), { frame, angle }];
    setMcPending(mcCuts.current);
    const ns = applyAngleCuts(s, p, mcCuts.current);
    mcLive.current = ns ? { project: { ...p, sequences: p.sequences.map((x) => (x.id === s.id ? ns : x)) }, seq: ns } : null;
    announce(`앵글 ${angle + 1}`);
  };

  useEffect(() => {
    // 키를 빠르게 여러 번 눌러도 다시 그리기 전의 값이 아니라 지금 재생 헤드에서 옮긴다
    const now = () => useTimeline.getState().playheads[seqId ?? ''] ?? 0;
    Object.assign(programBus, { playPause, stepBack: () => go(now() - 1), stepFwd: () => go(now() + 1), goStart: () => go(0), goEnd: () => go(end), camera });
  });

  if (!seq) {
    return (
      <div className="panel stub" data-panel="program">
        <div className="monitor"><span>00:00:00:00</span></div>
        <p className="muted">시퀀스를 열면 여기서 재생합니다.</p>
      </div>
    );
  }

  const onCanvasClick = () => {
    if (tool !== 'text') return;
    const t = useTimeline.getState();
    const vt = seq.tracks.filter((x) => x.kind === 'video')[t.targetVideo] ?? seq.tracks.find((x) => x.kind === 'video');
    const text = window.prompt('텍스트', '제목');
    if (text && vt) useEditor.getState().exec(addTextClip(seq.id, vt.id, playhead, text, seq.fps));
  };

  return (
    <div className="panel program" data-panel="program" tabIndex={-1} aria-label="프로그램 모니터" onPointerDown={() => set({ activeMonitor: 'program' })} onFocus={() => set({ activeMonitor: 'program' })}>
      <div className="source-head">
        <b className="grow">{seq.name}</b>
        <label className="muted">표시 품질{' '}
          <select data-testid="program-quality" value={quality} onChange={(e) => set({ quality: Number(e.target.value) as Quality })}>
            <option value={1}>전체</option><option value={2}>1/2</option><option value={4}>1/4</option>
          </select>
        </label>
        <button data-testid="program-safe" aria-pressed={safe} onClick={() => set({ safeArea: !safe })} title="동작·자막 안전 영역 표시">안전 영역</button>
        <button data-testid="program-compare" aria-pressed={compare} onClick={() => set({ compare: !compare })} title="편집본과 원본 클립을 나란히">원본 비교</button>
        <button data-testid="program-output" aria-pressed={outOpen} onClick={() => (outOpen ? closeOutput() : void openOutput())} title="프로그램 화면을 따로 띄운 창(두 번째 모니터)에 비추기">출력 창</button>
        <button data-testid="program-multicam" aria-pressed={mcOn} onClick={() => set({ multicam: !mcOn })} title="멀티캠 앵글을 나란히 보고 숫자 키(1~9)로 전환">멀티캠</button>
      </div>
      <div className={`monitor live program-view ${compare || mcOn ? 'split' : ''}`}>
        {mcOn && <MulticamView seq={seq} frame={playhead} playing={stats.playing} pending={mcPending} onPick={camera} />}
        <div className="frame-box" style={{ aspectRatio: `${seq.width} / ${seq.height}` }}>
          <canvas
            ref={canvasRef}
            data-testid="program-canvas"
            data-frame={shown.frame}
            data-ready={String(shown.ready && shown.frame === playhead && !stats.playing)}
            data-layers={shown.layers}
            data-from={shown.preview ? 'preview' : 'live'}
            data-size={`${W}x${H}`}
            data-quality={quality}
            width={W}
            height={H}
            onClick={onCanvasClick}
            style={{ cursor: tool === 'text' ? 'text' : undefined }}
          />
          <MaskOverlay seq={seq} playhead={playhead} />
          {safe && (
            <div data-testid="safe-area" className="safe-area">
              <div className="safe action" /><div className="safe title" />
            </div>
          )}
        </div>
        {compare && <CompareView seqId={seq.id} frame={playhead} quality={quality} />}
      </div>
      <div className="transport">
        <button onClick={() => go(0)} title="처음으로 (Home)">|◀︎</button>
        <button onClick={() => go(playhead - 1)} title="한 프레임 뒤로">◀︎|</button>
        <button data-testid="program-play" onClick={playPause} title="재생·멈춤 (Space)">{stats.playing ? '❚❚' : '▶︎'}</button>
        <button onClick={() => go(playhead + 1)} title="한 프레임 앞으로">|▶︎</button>
        <button onClick={() => go(end)} title="끝으로 (End)">▶︎|</button>
        <input
          data-testid="program-tc" className="mono tc" value={tcText ?? framesToTimecode(playhead, seq.fps)}
          onChange={(e) => setTcText(e.target.value)} onBlur={() => setTcText(null)}
          onKeyDown={(e) => { if (e.key === 'Enter') { const f = parseTimecode((e.target as HTMLInputElement).value, seq.fps); if (f !== null) go(f); setTcText(null); } }}
        />
        <span className="muted mono">/ {framesToTimecode(end, seq.fps)}</span>
        <span className="sep" />
        <button data-testid="program-in" onClick={markSeqIn} title="시퀀스 인 지정 (I)">{'{'}</button>
        <button data-testid="program-out" onClick={markSeqOut} title="시퀀스 아웃 지정 (O)">{'}'}</button>
        <span data-testid="program-inout" className="muted mono" data-in={seq.inFrame ?? ''} data-out={seq.outFrame ?? ''}>
          {seq.inFrame !== undefined || seq.outFrame !== undefined ? `${seq.inFrame !== undefined ? framesToTimecode(seq.inFrame, seq.fps) : '처음'} ~ ${seq.outFrame !== undefined ? framesToTimecode(seq.outFrame, seq.fps) : '끝'}` : ''}
        </span>
        {(seq.inFrame !== undefined || seq.outFrame !== undefined) && <button data-testid="program-clear-inout" onClick={clearSeqInOut} title="인·아웃 지우기">✕</button>}
        <button data-testid="program-render" disabled={!!previewJob} onClick={() => void renderInOut()} title="인·아웃(없으면 전체)을 미리 렌더 (Enter)">
          {previewJob ? `렌더 중 ${Math.round((previewJob.done / Math.max(1, previewJob.total)) * 100)}%` : '미리 렌더'}
        </button>
        {previewError && <span className="warn small" data-testid="program-render-error">{previewError}</span>}
        <span className="sep" />
        <span data-testid="program-stats" className="muted" data-playing={stats.playing} data-rendered={stats.rendered} data-dropped={stats.dropped} data-audio={stats.audio} data-preview={stats.preview}>
          {stats.playing || stats.rendered ? `그린 프레임 ${stats.rendered} · 떨어뜨린 프레임 ${stats.dropped}${stats.preview ? ` · 미리 렌더 ${stats.preview}` : ''}` : ''}
        </span>
      </div>
    </div>
  );
}

/**
 * B8 멀티캠 보기: 재생 헤드 아래 멀티캠 클립의 앵글을 격자로 보여 준다. 빨간 테두리 = 지금 앵글.
 * 누르거나 숫자 키(1~9)로 전환한다. 재생 중에는 1/4 크기로, 앞 그림이 끝나지 않았으면 건너뛰며 그린다.
 */
function MulticamView({ seq, frame, playing, pending, onPick }: { seq: Sequence; frame: number; playing: boolean; pending: { frame: number; angle: number }[]; onPick: (angle: number) => void }) {
  const project = useEditor((s) => s.project);
  const hit = multicamAtPlayhead(project, seq);
  const angles = hit?.src.multicam?.angles ?? [];
  // 재생 중 기록한 전환이 있으면 지금 프레임까지의 마지막 전환이 지금 앵글
  const recorded = [...pending].filter((c) => c.frame <= frame).sort((a, b) => a.frame - b.frame).pop();
  const active = recorded && playing ? recorded.angle : hit ? angleOf(hit.clip) : -1;
  const cols = angles.length <= 1 ? 1 : angles.length <= 4 ? 2 : 3;
  const refs = useRef<(HTMLCanvasElement | null)[]>([]);
  const busy = useRef(false);
  const last = useRef<{ key: string; project: Project | null }>({ key: '', project: null });
  const [drawn, setDrawn] = useState(0);
  const key = hit ? `${hit.clip.id}|${hit.src.id}|${frame}|${playing}` : '';
  useEffect(() => {
    if (!project || !hit || busy.current) return;
    if (last.current.key === key && last.current.project === project) return;
    last.current = { key, project };
    const srcFrame = srcFrameAt(hit.clip, frame, makeCtx(project, seq));
    busy.current = true;
    void Promise.all(angles.map(async (_, i) => {
      const c = refs.current[i];
      if (!c) return;
      const clip: Clip = { ...hit.clip, source: { ...(hit.clip.source as { type: 'sequence'; sequenceId: string }), angle: i } };
      const g = c.getContext('2d')!;
      g.fillStyle = '#000';
      g.fillRect(0, 0, c.width, c.height);
      await renderClipSource(g, project, seq, clip, srcFrame, playing ? 4 : 2, editFile);
    })).finally(() => { busy.current = false; setDrawn((n) => n + 1); });
  }, [project, key, drawn]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!hit) return <div className="mc-wrap mc-grid empty" data-testid="mc-grid" data-angles={0}><span className="muted">재생 헤드 아래에 멀티캠 클립이 없습니다</span></div>;
  const W = Math.round(seq.width / 4);
  const H = Math.round(seq.height / 4);
  const mc = hit.src.multicam!;
  return (
    <div className="mc-wrap">
      <div className="mc-grid" data-testid="mc-grid" data-angles={angles.length} data-active={active} role="group" aria-label="멀티캠 앵글"
        style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
        {angles.map((a, i) => (
          <button key={a.video} className={`mc-angle ${i === active ? 'active' : ''}`} data-testid="mc-angle" data-angle={i} data-active={String(i === active)}
            aria-pressed={i === active} aria-label={`앵글 ${i + 1}: ${a.name}`} title={`${i + 1}: ${a.name}`} onClick={() => onPick(i)}>
            <canvas ref={(el) => { refs.current[i] = el; }} width={W} height={H} style={{ aspectRatio: `${seq.width} / ${seq.height}` }} />
            <span className="mc-label">{i + 1} {a.name}</span>
          </button>
        ))}
      </div>
      <label className="muted small mc-audio">소리
        <select data-testid="mc-audio" value={mc.audioAngle} onChange={(e) => setAudioAngle(hit.src.id, Number(e.target.value))}>
          {mc.angles.map((a, i) => <option key={a.video} value={i} disabled={!a.audio}>{i + 1} {a.name}</option>)}
        </select>
      </label>
    </div>
  );
}

/** B13: 재생 헤드 아래 맨 위 비디오 클립의 원본 프레임(변형 없이) */
function CompareView({ seqId, frame, quality }: { seqId: string; frame: number; quality: number }) {
  const project = useEditor((s) => s.project);
  const ref = useRef<HTMLCanvasElement>(null);
  const seq = project?.sequences.find((s) => s.id === seqId);
  const layers = project && seq ? videoLayersAt(project, seq, frame) : [];
  const top = layers[layers.length - 1];
  const W = seq ? Math.round(seq.width / quality) : 1;
  const H = seq ? Math.round(seq.height / quality) : 1;
  useEffect(() => {
    const c = ref.current;
    if (!c || !project || !seq || !top) return;
    void renderClipSource(c.getContext('2d')!, project, seq, top.clip, top.srcFrame, quality, editFile);
  }, [project, seq, top?.clip, top?.srcFrame, quality]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="frame-box compare" style={{ aspectRatio: seq ? `${seq.width} / ${seq.height}` : undefined }}>
      <canvas ref={ref} data-testid="compare-canvas" data-src-frame={top?.srcFrame ?? ''} width={W} height={H} />
      <span className="compare-label">{top ? `원본: ${top.clip.name} · ${top.srcFrame}` : '클립 없음'}</span>
    </div>
  );
}


/**
 * E6 고른 클립의 마스크 윤곽과 펜 마스크 점 찍기(누른 곳을 클립 원본 비율 좌표로 바꿔 넣는다).
 * 점 찍기가 아닐 때는 손잡이로 편집한다: 사각·타원 = 몸통 끌기(가운데)·모서리 끌기(크기), 펜 = 점 끌기.
 * 그래픽 클립이면 레이어 상자를 눌러 고르고 끌어 옮긴다(D1·D2). 끌기는 놓을 때 한 번만 명령으로 남는다.
 */
function MaskOverlay({ seq, playhead }: { seq: Sequence; playhead: number }) {
  const project = useEditor((s) => s.project);
  const selId = useTimeline((s) => s.selectedClipIds[0]);
  const drawing = useGfx((s) => s.drawingMask);
  const layerIds = useGfx((s) => s.layerIds);
  const [preview, setPreview] = useState<{ key: string; pts: { x: number; y: number }[] } | null>(null);
  const picking = useVision((s) => s.picking);
  const clip = seq.clips.find((c) => c.id === selId);
  const isGfx = clip?.source.type === 'graphic' && clip.start <= playhead && clip.start + clip.duration > playhead;
  const isPicking = !!clip && picking?.clipId === clip.id;
  if (!project || !clip || (!clip.masks?.length && !isGfx && !isPicking)) return null;
  const off = Math.max(0, Math.min(clip.duration - 1, playhead - clip.start));
  const st = clipStateAt(clip, off);
  const src = sourceSize(project, seq, clip);
  const base0 = clipMapper(src, seq, st.transform);
  // E10 보정이 걸린 클립: 원본 좌표 → 보정된 그림 → 화면(마스크는 원본 좌표에 있고 보정이 그 위에 걸린다)
  const sw = clip.stab ? stabWarp(clip, srcFrameAt(clip, clip.start + off, makeCtx(project, seq)), src) : null;
  const map = sw ? {
    toSeq: (u: number, v: number) => { const q = sw.fwd(u, v); return base0.toSeq(q.u, q.v); },
    toSrc: (X: number, Y: number) => { const q = base0.toSrc(X, Y); return sw.inv(q.u, q.v); },
  } : base0;
  const outline = (m: Mask) => {
    if (m.shape === 'pen') return (m.points ?? []).map((p) => map.toSeq(p.x, p.y));
    const n = m.shape === 'rect' ? 4 : 48;
    return Array.from({ length: n }, (_, i) => {
      if (m.shape === 'rect') { const sx = i === 1 || i === 2 ? 1 : -1; const sy = i >= 2 ? 1 : -1; return map.toSeq(m.cx + (sx * m.w) / 2, m.cy + (sy * m.h) / 2); }
      const a = (i / n) * Math.PI * 2;
      return map.toSeq(m.cx + (Math.cos(a) * m.w) / 2, m.cy + (Math.sin(a) * m.h) / 2);
    });
  };
  const drawingMask = clip.masks?.find((m) => m.id === drawing);
  const toSeqPt = (e: { clientX: number; clientY: number }, el: Element) => {
    const r = (el.closest('svg') as SVGSVGElement).getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * seq.width, y: ((e.clientY - r.top) / r.height) * seq.height };
  };
  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (isPicking) {
      // E8 개체 고르기: 누른 곳(원본 비율)의 개체를 마스크로. Shift = 더하기, Alt = 빼기
      e.stopPropagation();
      e.preventDefault();
      const q0 = toSeqPt(e, e.currentTarget);
      const q = map.toSrc(q0.x, q0.y);
      if (q.u >= 0 && q.v >= 0 && q.u <= 1 && q.v <= 1) void segmentAt(clip.id, q.u, q.v, { add: e.shiftKey, sub: e.altKey });
      return;
    }
    if (!drawingMask) return;
    e.stopPropagation();
    const q0 = toSeqPt(e, e.currentTarget);
    const q = map.toSrc(q0.x, q0.y);
    addMaskPoint(clip.id, drawingMask.id, { x: Math.round(q.u * 10000) / 10000, y: Math.round(q.v * 10000) / 10000 });
  };
  /** 끌기 공통: 시작점에서 움직인 만큼 화면 점들을 바꿔 보여 주고, 놓으면 commit */
  const drag = (e: React.PointerEvent, key: string, base: { x: number; y: number }[], move: (b: { x: number; y: number }[], dx: number, dy: number) => { x: number; y: number }[], commit: (pts: { x: number; y: number }[]) => void) => {
    if (drawingMask || isPicking) return;
    e.stopPropagation();
    e.preventDefault();
    const el = e.currentTarget;
    const p0 = toSeqPt(e, el);
    let cur = base;
    const mv = (ev: PointerEvent) => { const p = toSeqPt(ev, el); cur = move(base, p.x - p0.x, p.y - p0.y); setPreview({ key, pts: cur }); };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); setPreview(null); if (cur !== base) commit(cur); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  const exec = useEditor.getState().exec;
  const setMany = (label: string, vals: [string, number][]) =>
    exec(seqCmd(seq.id, label, (s) => { let q: Sequence | null = s; for (const [path, v] of vals) q = setProp(q!, clip.id, path, v, off) ?? q; return q === s ? null : q; }));
  const r4 = (v: number) => Math.round(v * 10000) / 10000;

  const maskHandles = (m: Mask) => {
    if (m.shape === 'pen') {
      // 추적·배경 제거로 모양 키가 있으면 점 손잡이를 감춘다(키마다 모양이 달라 한 점을 옮길 수 없다)
      if (clip.masks?.find((x) => x.id === m.id)?.shapeKeys?.length) return null;
      const base = (m.points ?? []).map((p) => map.toSeq(p.x, p.y));
      const pts = preview?.key === m.id ? preview.pts : base;
      return pts.map((p, i) => (
        <circle key={i} data-testid="mask-handle-pt" data-i={i} cx={p.x} cy={p.y} r={10} className="ov-handle"
          onPointerDown={(e) => drag(e, m.id, base, (b, dx, dy) => b.map((q, j) => (j === i ? { x: q.x + dx, y: q.y + dy } : q)),
            (np) => exec(seqCmd(seq.id, '마스크 점 옮기기', (s) => gx.updateMask(s, clip.id, m.id, { points: np.map((q) => { const u = map.toSrc(q.x, q.y); return { x: r4(u.u), y: r4(u.v) }; }) }))))} />
      ));
    }
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => map.toSeq(m.cx + (sx * m.w) / 2, m.cy + (sy * m.h) / 2));
    const center = map.toSeq(m.cx, m.cy);
    const base = [center, ...corners];
    const pts = preview?.key === m.id ? preview.pts : base;
    const commitFrom = (np: { x: number; y: number }[]) => {
      const c = map.toSrc(np[0].x, np[0].y);
      const k = map.toSrc(np[3].x, np[3].y); // 오른쪽 아래 모서리
      setMany('마스크 옮기기', [[`mask.${m.id}.cx`, r4(c.u)], [`mask.${m.id}.cy`, r4(c.v)], [`mask.${m.id}.w`, r4(Math.abs(k.u - c.u) * 2)], [`mask.${m.id}.h`, r4(Math.abs(k.v - c.v) * 2)]]);
    };
    // 모서리를 끌면 가운데는 그대로 두고 크기만(원본 좌표에서 계산해 회전에도 맞게)
    const resize = (i: number) => (b: { x: number; y: number }[], dx: number, dy: number) => {
      const c = map.toSrc(b[0].x, b[0].y);
      const q = map.toSrc(b[i + 1].x + dx, b[i + 1].y + dy);
      const hw = Math.abs(q.u - c.u);
      const hh = Math.abs(q.v - c.v);
      return [b[0], ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => map.toSeq(c.u + sx * hw, c.v + sy * hh))];
    };
    return (
      <g key={`h-${m.id}`}>
        <path data-testid="mask-handle-body" d={`M${pts.slice(1).map((p) => `${p.x},${p.y}`).join(' L')} Z`} className="ov-body"
          onPointerDown={(e) => drag(e, m.id, base, (b, dx, dy) => b.map((q) => ({ x: q.x + dx, y: q.y + dy })), commitFrom)} />
        {pts.slice(1).map((p, i) => (
          <rect key={i} data-testid="mask-handle-corner" data-i={i} x={p.x - 9} y={p.y - 9} width={18} height={18} className="ov-handle"
            onPointerDown={(e) => drag(e, m.id, base, resize(i), commitFrom)} />
        ))}
      </g>
    );
  };

  // D1·D2 그래픽 레이어 상자: 레이어 가운데 = (W/2 + x, H/2 + y), 그래픽 원본 크기 = 시퀀스 크기
  const layerBoxes = isGfx ? st.gfx ?? [] : [];
  const gfxHandles = layerBoxes.map((l) => {
    const b = gx.layerBox(l, measureText);
    const cxp = src.w / 2 + l.x;
    const cyp = src.h / 2 + l.y;
    const base = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => map.toSeq((cxp + (sx * b.w) / 2) / src.w, (cyp + (sy * b.h) / 2) / src.h));
    const pts = preview && preview.key === l.id ? preview.pts : base;
    const sel = layerIds.includes(l.id);
    return (
      <path key={l.id} data-testid="gfx-layer-box" data-layer={l.id} data-selected={String(sel)} className={`ov-layer ${sel ? 'sel' : ''}`}
        d={`M${pts.map((p) => `${p.x},${p.y}`).join(' L')} Z`}
        onPointerDown={(e) => {
          useGfx.getState().set({ layerIds: [l.id] });
          drag(e, l.id, base, (bb, dx, dy) => bb.map((q) => ({ x: q.x + dx, y: q.y + dy })), (np) => {
            const a = map.toSrc(base[0].x, base[0].y);
            const z = map.toSrc(np[0].x, np[0].y);
            const dxs = Math.round((z.u - a.u) * src.w);
            const dys = Math.round((z.v - a.v) * src.h);
            if (dxs || dys) setMany('레이어 옮기기', [[gx.gfxPath(l.id, 'x'), l.x + dxs], [gx.gfxPath(l.id, 'y'), l.y + dys]]);
          });
        }} />
    );
  });

  return (
    <svg className={`monitor-overlay ${drawingMask || isPicking ? 'drawing' : ''}`} data-testid="mask-overlay" data-drawing={drawingMask ? 'true' : 'false'} data-picking={isPicking ? 'true' : 'false'}
      viewBox={`0 0 ${seq.width} ${seq.height}`} preserveAspectRatio="none" onPointerDown={onDown}>
      {gfxHandles}
      {st.masks.map((m) => {
        const pts = outline(m);
        return (
          <g key={m.id}>
            {pts.length > 1 && <polygon className="mask-line" points={pts.map((p) => `${p.x},${p.y}`).join(' ')} />}
            {m.shape === 'pen' && drawingMask && pts.map((p, i) => <circle key={i} className="mask-pt" cx={p.x} cy={p.y} r={6} />)}
            {!drawingMask && !isPicking && maskHandles(m)}
          </g>
        );
      })}
    </svg>
  );
}
