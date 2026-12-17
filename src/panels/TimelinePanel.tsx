'use client';
import { audioTransitionDef, isAudioTransition } from '@/model/audio';
import { addAudioFx, setTrackMix } from '@/ui/audioActions';
import { useEffect, useRef, useState } from 'react';
import { useEditor } from '@/model/store';
import { useApp } from '@/ui/appStore';
import { framesToTimecode, parseTimecode } from '@/model/time';
import type { CaptionTrack, Clip, Project, Sequence, Track } from '@/model/types';
import { showCaptionTrack } from '@/ui/textActions';
import * as tl from '@/model/timeline';
import { addMarker, addTextClip, placeAssets, removeMarker, seqCmd } from '@/model/commands';
import { playheadOf, useTimeline } from '@/ui/timelineStore';
import { makeVerticalCopy, newSequence, zoomBy } from '@/ui/editActions';
import { segmentStates, usePreviews } from '@/engine/preview';
import { applyEffect, transitionAtCut } from '@/ui/fxActions';
import { transitionDef } from '@/model/effects';

const HEADER_W = 156;
const TRACK_H = 48;

/** B3 타임라인 */
export function TimelinePanel() {
  const project = useEditor((s) => s.project);
  const openIds = useTimeline((s) => s.openSeqIds);
  const activeId = useTimeline((s) => s.activeSeqId);
  const ui = useTimeline();
  const app = useApp();

  // 프로젝트를 열면 마지막 시퀀스를 연다. 지운 시퀀스 탭은 닫는다.
  const projectId = project?.id;
  useEffect(() => {
    const p = useEditor.getState().project;
    const last = p?.sequences[p.sequences.length - 1];
    useTimeline.getState().set({ openSeqIds: last ? [last.id] : [], activeSeqId: last?.id ?? null, selectedClipIds: [], playheads: {} });
  }, [projectId]);
  const seqKey = project?.sequences.map((s) => s.id).join(',');
  useEffect(() => {
    const ids = new Set(useEditor.getState().project?.sequences.map((s) => s.id) ?? []);
    const st = useTimeline.getState();
    const valid = st.openSeqIds.filter((id) => ids.has(id));
    if (valid.length !== st.openSeqIds.length) st.set({ openSeqIds: valid, activeSeqId: valid.includes(st.activeSeqId ?? '') ? st.activeSeqId : valid[valid.length - 1] ?? null });
  }, [seqKey]);

  const seq = project?.sequences.find((s) => s.id === activeId) ?? null;
  const playhead = useTimeline((s) => (activeId ? s.playheads[activeId] ?? 0 : 0));
  const [tcText, setTcText] = useState<string | null>(null);
  const [zoomText, setZoomText] = useState<string | null>(null);

  if (!project) return null;
  if (!seq) {
    return (
      <div className="panel" data-panel="timeline" data-testid="timeline-empty">
        <p className="empty">열린 시퀀스가 없습니다.</p>
        <div className="row gap">
          <button onClick={newSequence}>+ 새 시퀀스</button>
          {project.sequences.map((s) => <button key={s.id} onClick={() => ui.openSeq(s.id)}>{s.name} 열기</button>)}
        </div>
      </div>
    );
  }

  return (
    <div className="panel timeline" data-panel="timeline" data-testid="timeline" data-seq-id={seq.id} tabIndex={-1} aria-label={`타임라인: ${seq.name}`} onPointerDown={() => ui.set({ activeMonitor: 'program' })} onFocus={() => useTimeline.getState().activeMonitor !== 'program' && ui.set({ activeMonitor: 'program' })}>
      <div className="tl-tabs">
        {openIds.map((id) => {
          const s = project.sequences.find((x) => x.id === id);
          if (!s) return null;
          return (
            <span key={id} className={`tl-tab ${id === activeId ? 'on' : ''}`}>
              <button data-testid="timeline-tab" data-seq-id={id} aria-pressed={id === activeId} onClick={() => ui.openSeq(id)}>{s.name}</button>
              <button className="icon" aria-label={`${s.name} 닫기`} onClick={() => ui.closeSeq(id)}>✕</button>
            </span>
          );
        })}
      </div>
      <div className="tl-head">
        <input
          data-testid="timeline-tc" className="mono tc big" value={tcText ?? framesToTimecode(playhead, seq.fps)}
          onChange={(e) => setTcText(e.target.value)} onBlur={() => setTcText(null)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            const f = parseTimecode((e.target as HTMLInputElement).value, seq.fps);
            if (f !== null) ui.setPlayhead(f);
            setTcText(null);
            (e.target as HTMLInputElement).blur();
          }}
          title="재생 헤드 타임코드. 넣고 Enter"
        />
        <span className="muted">{seq.width}×{seq.height} · {seq.fps}fps</span>
        <span className="sep" />
        <button data-testid="timeline-zoom-out" onClick={() => zoomBy(1 / 1.5)} title="축소 (-)">−</button>
        <input
          data-testid="timeline-zoom" className="mono num" value={zoomText ?? String(ui.zoom)} title="1프레임당 픽셀"
          onChange={(e) => setZoomText(e.target.value)} onBlur={() => setZoomText(null)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            const z = Number((e.target as HTMLInputElement).value);
            if (z > 0) ui.set({ zoom: Math.min(60, Math.max(0.05, z)) });
            setZoomText(null);
          }}
        />
        <button data-testid="timeline-zoom-in" onClick={() => zoomBy(1.5)} title="확대 (=)">＋</button>
        <button data-testid="timeline-snap" aria-pressed={ui.snap} onClick={() => ui.set({ snap: !ui.snap })} title="스냅 (S)">스냅</button>
        <span className="sep" />
        <button data-testid="track-add-video" onClick={() => useEditor.getState().exec(seqCmd(seq.id, '비디오 트랙 추가', (s) => tl.addTrack(s, 'video')))}>+ 비디오 트랙</button>
        <button data-testid="track-add-audio" onClick={() => useEditor.getState().exec(seqCmd(seq.id, '오디오 트랙 추가', (s) => tl.addTrack(s, 'audio')))}>+ 오디오 트랙</button>
        <span className="sep" />
        <button data-testid="seq-settings" onClick={() => app.setDialog('seqSettings')}>시퀀스 설정</button>
        <button data-testid="seq-vertical-copy" onClick={makeVerticalCopy} title="9:16 세로 사본을 만들고 화면을 채우도록 키운다">세로 사본</button>
      </div>
      <TimelineBody project={project} seq={seq} />
      <SequenceMarkers seqId={seq.id} fps={seq.fps} />
    </div>
  );
}

type Op = 'move' | 'trim' | 'ripple' | 'roll' | 'slip' | 'slide';
interface Drag { op: Op; clipId: string; edge: tl.Edge; x0: number; delta: number; trackDelta: number; preview: Sequence | null; moved: boolean }

const OP_LABEL: Record<Op, string> = { move: '클립 옮기기', trim: '트림', ripple: '리플 트림', roll: '롤 트림', slip: '슬립', slide: '슬라이드' };

function applyOp(s: Sequence, ctx: tl.EditCtx, d: Pick<Drag, 'op' | 'clipId' | 'edge' | 'delta' | 'trackDelta'>, ids: string[]): Sequence | null {
  switch (d.op) {
    case 'move': return tl.moveClips(s, ids, d.delta, d.trackDelta, ctx);
    case 'trim': return tl.trimEdge(s, d.clipId, d.edge, d.delta, ctx);
    case 'ripple': return tl.rippleTrim(s, d.clipId, d.edge, d.delta, ctx);
    case 'roll': return tl.rollTrim(s, d.clipId, d.edge, d.delta, ctx);
    case 'slip': return tl.slip(s, d.clipId, d.delta, ctx);
    case 'slide': return tl.slide(s, d.clipId, d.delta, ctx);
  }
}

function TimelineBody({ project, seq }: { project: Project; seq: Sequence }) {
  const ui = useTimeline();
  const exec = useEditor((s) => s.exec);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  // K7 터치: 닿은 손가락들(두 개 = 벌리고 오므려 확대·축소, 함께 옮겨 이동)
  const gesture = useRef<{ pointers: Map<number, { x: number; y: number }>; start: { d: number; mx: number; my: number; zoom: number; sl: number; st: number; frame: number } | null }>({ pointers: new Map(), start: null });
  const shown = drag?.preview ?? seq;
  const zoom = ui.zoom;
  const fps = seq.fps;
  const dur = tl.seqDuration(shown);
  const width = HEADER_W + Math.max(dur + fps * 30, 600) * zoom;
  const selected = new Set(tl.linkedIds(seq, ui.selectedClipIds));
  const videoTracks = tl.tracksOf(shown, 'video');
  const audioTracks = tl.tracksOf(shown, 'audio');

  const frameAt = (clientX: number) => (clientX - contentRef.current!.getBoundingClientRect().left - HEADER_W) / zoom;
  const laneAt = (x: number, y: number): Track | undefined => {
    const el = document.elementFromPoint(x, y)?.closest('[data-testid="track-lane"]') as HTMLElement | null;
    return el ? seq.tracks.find((t) => t.id === el.dataset.trackId) : undefined;
  };

  /** 스냅: 다른 클립 가장자리·재생 헤드·0 중 가까운 곳(8픽셀 안) */
  const snapFrame = (pos: number, exclude: Set<string>) => {
    if (!ui.snap) return pos;
    const thr = 8 / zoom;
    let best = pos;
    let bd = thr;
    const cands = [0, playheadOf(seq.id)];
    for (const c of seq.clips) if (!exclude.has(c.id)) cands.push(c.start, tl.clipEnd(c));
    for (const c of cands) if (Math.abs(c - pos) < bd) { bd = Math.abs(c - pos); best = c; }
    return best;
  };

  const select = (c: Clip, e: React.PointerEvent) => {
    const cur = ui.selectedClipIds;
    if (e.shiftKey || e.metaKey || e.ctrlKey) ui.set({ selectedClipIds: cur.includes(c.id) ? cur.filter((x) => x !== c.id) : [...cur, c.id] });
    else if (!selected.has(c.id)) ui.set({ selectedClipIds: [c.id] });
  };

  const beginClip = (e: React.PointerEvent, c: Clip, part: 'in' | 'out' | 'body') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (e.pointerType === 'touch' && gesture.current.pointers.size > 1) return;
    const tool = ui.tool;
    const ctx = tl.makeCtx(project, seq);
    const f = frameAt(e.clientX);
    if (tool === 'razor') {
      const at = Math.floor(f);
      exec(seqCmd(seq.id, '자르기', (s, cx) => tl.razor(s, at, cx, e.shiftKey ? {} : { clipId: c.id })));
      return;
    }
    if (tool === 'pen') {
      exec(seqCmd(seq.id, '속도 키 추가', (s) => tl.addRemapKey(s, c.id, Math.floor(f) - c.start)));
      return;
    }
    if (tool === 'track') {
      const from = c.start;
      const ids = seq.clips.filter((x) => x.start >= from && (!e.shiftKey || x.trackId === c.trackId)).map((x) => x.id);
      ui.set({ selectedClipIds: ids });
      return;
    }
    if (tool === 'hand' || tool === 'text') return;
    // K7 터치는 누르는 순간 고르지 않는다(길게 누르기로 더하기·끌기 시작·뗄 때 고르기)
    const isTouch = e.pointerType === 'touch';
    if (!isTouch) select(c, e);
    let op: Op | null = null;
    if (tool === 'select') op = part === 'body' ? 'move' : 'trim';
    else if (tool === 'ripple' && part !== 'body') op = 'ripple';
    else if (tool === 'roll' && part !== 'body') op = 'roll';
    else if (tool === 'slip') op = 'slip';
    else if (tool === 'slide') op = 'slide';
    if (!op) return;
    const edge: tl.Edge = part === 'in' ? 'in' : 'out';
    const ids = ui.selectedClipIds.includes(c.id) || e.shiftKey ? [...new Set([...ui.selectedClipIds, c.id])] : [c.id];
    const moving = new Set(tl.linkedIds(seq, op === 'move' ? ids : [c.id]));
    const kind = tl.trackOf(seq, c)!.kind;
    const list = tl.tracksOf(seq, kind);
    const startIdx = list.findIndex((t) => t.id === c.trackId);
    const x0 = e.clientX;
    const mods = e.shiftKey || e.metaKey || e.ctrlKey;
    let last: Drag = { op, clipId: c.id, edge, x0, delta: 0, trackDelta: 0, preview: null, moved: false };
    setDrag(last);
    // K7 길게 누르기(터치) = 고른 클립에 더하기·빼기(키보드 없이 여러 개 고르기). 두 손가락이 닿으면 끌기를 그만둔다
    let longPressed = false;
    const lp = e.pointerType === 'touch' ? window.setTimeout(() => {
      if (last.moved) return;
      longPressed = true;
      const cur = useTimeline.getState().selectedClipIds;
      useTimeline.getState().set({ selectedClipIds: cur.includes(c.id) && cur.length > 1 ? cur.filter((x) => x !== c.id) : [...new Set([...cur, c.id])] });
      (navigator as Navigator & { vibrate?: (n: number) => void }).vibrate?.(15);
    }, 550) : 0;
    const abort = () => {
      window.clearTimeout(lp);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDrag(null);
    };

    const onMove = (ev: PointerEvent) => {
      if (gesture.current.pointers.size > 1 || longPressed) { abort(); return; }
      if (ev.pointerId !== e.pointerId) return;
      let delta = Math.round((ev.clientX - x0) / zoom);
      if (op === 'move' || op === 'slide') {
        const ns = snapFrame(c.start + (ev.clientX - x0) / zoom, moving);
        const ne = snapFrame(tl.clipEnd(c) + (ev.clientX - x0) / zoom, moving);
        if (ns !== c.start + (ev.clientX - x0) / zoom) delta = Math.round(ns - c.start);
        else if (ne !== tl.clipEnd(c) + (ev.clientX - x0) / zoom) delta = Math.round(ne - tl.clipEnd(c));
      } else if (op !== 'slip') {
        const pos = (edge === 'in' ? c.start : tl.clipEnd(c)) + (ev.clientX - x0) / zoom;
        const sn = snapFrame(pos, moving);
        if (sn !== pos) delta = Math.round(sn - (edge === 'in' ? c.start : tl.clipEnd(c)));
      }
      let trackDelta = last.trackDelta;
      if (op === 'move') {
        const lane = laneAt(ev.clientX, ev.clientY);
        if (lane && lane.kind === kind) trackDelta = list.findIndex((t) => t.id === lane.id) - startIdx;
      }
      const moved = last.moved || Math.abs(ev.clientX - x0) > (ev.pointerType === 'touch' ? 8 : 2) || trackDelta !== 0;
      if (moved) window.clearTimeout(lp);
      if (delta === last.delta && trackDelta === last.trackDelta && moved === last.moved) return;
      const next = { ...last, delta, trackDelta, moved };
      const pv = applyOp(seq, ctx, next, ids);
      last = pv || (!delta && !trackDelta) ? { ...next, preview: pv } : { ...last, moved };
      setDrag(last);
    };
    const onUp = (ev?: PointerEvent) => {
      if (ev && ev.pointerId !== e.pointerId) return;
      abort();
      if (longPressed || ev?.type === 'pointercancel') return;
      if (isTouch && !last.moved) { useTimeline.getState().set({ selectedClipIds: [c.id] }); return; }
      if (last.moved && (last.delta || last.trackDelta) && last.preview) {
        const d = last;
        exec(seqCmd(seq.id, OP_LABEL[d.op], (s, cx) => applyOp(s, cx, d, ids)));
      } else if (!last.moved && op === 'move' && !mods && ui.selectedClipIds.length > 1) {
        // 여럿 고른 상태에서 끌지 않고 누르기만 하면 그 클립 하나만 고른다
        useTimeline.getState().set({ selectedClipIds: [c.id] });
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const beginLane = (e: React.PointerEvent, track: Track) => {
    if (e.button !== 0) return;
    // K7 빈 트랙을 한 손가락으로 끌면 손 도구처럼 타임라인을 옮긴다(가로·세로)
    if (ui.tool === 'hand' || e.pointerType === 'touch') {
      if (e.pointerType === 'touch') {
        const sx = e.clientX; const sy = e.clientY;
        const s0 = scrollRef.current!.scrollLeft; const t0 = scrollRef.current!.scrollTop;
        let moved = false;
        const mv = (ev: PointerEvent) => {
          if (ev.pointerId !== e.pointerId || gesture.current.pointers.size > 1) return;
          if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 8) moved = true;
          scrollRef.current!.scrollLeft = s0 - (ev.clientX - sx);
          scrollRef.current!.scrollTop = t0 - (ev.clientY - sy);
        };
        const up = (ev: PointerEvent) => {
          if (ev.pointerId !== e.pointerId) return;
          window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
          if (!moved && ui.tool !== 'hand') ui.set({ selectedClipIds: [] }); // 톡 누르기 = 고르기 풀기
        };
        window.addEventListener('pointermove', mv);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
        return;
      }
      const sx = e.clientX;
      const s0 = scrollRef.current!.scrollLeft;
      const mv = (ev: PointerEvent) => { scrollRef.current!.scrollLeft = s0 - (ev.clientX - sx); };
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
      return;
    }
    if (ui.tool === 'text' && track.kind === 'video') {
      const text = window.prompt('텍스트', '제목');
      if (text) exec(addTextClip(seq.id, track.id, Math.max(0, Math.floor(frameAt(e.clientX))), text, fps));
      return;
    }
    ui.set({ selectedClipIds: [] });
  };

  const scrub = (e: React.PointerEvent) => {
    const setAt = (x: number) => ui.setPlayhead(Math.max(0, Math.round(frameAt(x))));
    setAt(e.clientX);
    const mv = (ev: PointerEvent) => setAt(ev.clientX);
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };

  /** 프로젝트 패널에서 끌어 놓기. 비디오 트랙에 놓으면 같은 번호 오디오 트랙에 소리가 간다. */
  const drop = (e: React.DragEvent, kind: Track['kind'], index: number, track?: Track) => {
    // E1·E4 효과 목록에서 끌어 온 효과(클립 위) · 전환(가까운 편집점)
    const fxKind = e.dataTransfer.getData('application/x-rea-effect');
    const afxKind = e.dataTransfer.getData('application/x-rea-afx');
    const trAll = e.dataTransfer.getData('application/x-rea-transition');
    // 비디오 전환은 비디오 트랙에, 오디오 전환(크로스페이드)은 오디오 트랙에만
    const trKind = trAll && isAudioTransition(trAll) === (track?.kind === 'audio') ? trAll : '';
    const fxOk = track?.kind === 'video' ? fxKind : afxKind;
    if ((fxKind || afxKind || trAll) && track) {
      e.preventDefault();
      const f = frameAt(e.clientX);
      const onClip = seq.clips.find((c) => c.trackId === track.id && c.start <= f && tl.clipEnd(c) > f);
      if (fxOk && onClip) { if (track.kind === 'video') applyEffect(fxOk, [onClip.id]); else addAudioFx(fxOk, [onClip.id]); ui.set({ selectedClipIds: [onClip.id] }); }
      if (trKind) {
        const edges = seq.clips.filter((c) => c.trackId === track.id).flatMap((c) => [c.start, tl.clipEnd(c)]);
        const at = edges.sort((a, b) => Math.abs(a - f) - Math.abs(b - f))[0];
        if (at !== undefined && Math.abs(at - f) * zoom <= 60) transitionAtCut(track.id, at, trKind);
      }
      return;
    }
    const id = e.dataTransfer.getData('application/x-rea-asset');
    if (!id) return;
    e.preventDefault();
    const sel = useApp.getState().selectedAssetIds;
    const ids = sel.includes(id) ? sel : [id];
    const at = Math.max(0, Math.floor(frameAt(e.clientX)));
    exec(placeAssets(seq.id, ids, at, e.ctrlKey || e.metaKey ? 'insert' : 'overwrite', {
      videoIndex: kind === 'video' ? index : ui.targetVideo,
      audioIndex: kind === 'audio' ? index : index,
      autoCreate: useApp.getState().prefs.timeline.autoCreateTracks,
    }, false));
  };
  const allowDrop = (e: React.DragEvent) => {
    const ty = e.dataTransfer.types;
    if (ty.includes('application/x-rea-asset') || ty.includes('application/x-rea-effect') || ty.includes('application/x-rea-afx') || ty.includes('application/x-rea-transition')) e.preventDefault();
  };

  const row = (t: Track) => {
    const list = tl.tracksOf(shown, t.kind);
    const index = list.findIndex((x) => x.id === t.id);
    const isTarget = (t.kind === 'video' ? ui.targetVideo : ui.targetAudio) === index;
    return (
      <div key={t.id} className={`tl-row ${t.kind} ${t.locked ? 'locked' : ''}`} style={{ height: TRACK_H }}>
        <div className="tl-hdr" data-testid="track-header" data-track={t.name} data-kind={t.kind}>
          <button data-testid="track-target" aria-pressed={isTarget} title="소스를 넣을 대상 트랙" onClick={() => ui.set(t.kind === 'video' ? { targetVideo: index } : { targetAudio: index })}>{t.name}</button>
          <button data-testid="track-lock" className="icon" aria-pressed={t.locked} title={t.locked ? '잠금 풀기' : '잠그기'} onClick={() => exec(seqCmd(seq.id, t.locked ? '트랙 잠금 풀기' : '트랙 잠그기', (s) => tl.setTrackFlag(s, t.id, 'locked', !t.locked)))}>{t.locked ? '🔒' : '🔓'}</button>
          <button data-testid="track-hide" className="icon" aria-pressed={t.hidden} title={t.kind === 'video' ? '숨기기' : '음소거'} onClick={() => exec(seqCmd(seq.id, t.kind === 'video' ? '트랙 숨기기' : '트랙 음소거', (s) => tl.setTrackFlag(s, t.id, 'hidden', !t.hidden)))}>{t.kind === 'video' ? (t.hidden ? '◌' : '◉') : (t.hidden ? '🔇' : '🔈')}</button>
          {t.kind === 'audio' && <button data-testid="track-solo" className="icon solo" aria-pressed={!!t.solo} title={t.solo ? '솔로 끄기' : '솔로(이 트랙만 듣기)'} onClick={() => setTrackMix(t.id, { solo: !t.solo || undefined }, t.solo ? `${t.name} 솔로 끄기` : `${t.name} 솔로`)}>S</button>}
          {list.length > 1 && !shown.clips.some((c) => c.trackId === t.id) && (
            <button className="icon" aria-label={`${t.name} 트랙 지우기`} onClick={() => exec(seqCmd(seq.id, '트랙 지우기', (s) => tl.removeTrack(s, t.id)))}>✕</button>
          )}
        </div>
        <div
          className="tl-lane" data-testid="track-lane" data-track={t.name} data-track-id={t.id}
          onPointerDown={(e) => beginLane(e, t)} onDragOver={allowDrop} onDrop={(e) => drop(e, t.kind, index, t)}
        >
          {shown.clips.filter((c) => c.trackId === t.id).map((c) => (
            <ClipView key={c.id} clip={c} track={t} zoom={zoom} selected={selected.has(c.id)} onBegin={beginClip} project={project} />
          ))}
          {tl.transitionWindows(shown, t.id).filter((w) => isAudioTransition(w.spec.kind) === (t.kind === 'audio')).map((w) => {
            const st = ui.selectedTransition;
            const on = st?.clipId === w.owner.id && st.side === w.side;
            return (
              <div key={`${w.owner.id}-${w.side}`} className={`tl-trans ${on ? 'sel' : ''} ${w.a && w.b ? 'both' : 'one'}`}
                data-testid="timeline-transition" data-from={w.from} data-to={w.to} data-kind={w.spec.kind} data-side={w.side} data-track={t.name}
                title={(transitionDef(w.spec.kind) ?? audioTransitionDef(w.spec.kind))?.name ?? w.spec.kind}
                style={{ left: w.from * zoom, width: Math.max(4, (w.to - w.from) * zoom) }}
                onPointerDown={(e) => { e.stopPropagation(); ui.set({ selectedClipIds: [], selectedTransition: { clipId: w.owner.id, side: w.side } }); }}
              >{(transitionDef(w.spec.kind) ?? audioTransitionDef(w.spec.kind))?.name ?? ''}</div>
            );
          })}
        </div>
      </div>
    );
  };

  const gDist = (m: Map<number, { x: number; y: number }>) => { const [a, b] = [...m.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; };
  const onTouchDown = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    const g = gesture.current;
    g.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.pointers.size === 2) {
      const { d, mx, my } = gDist(g.pointers);
      const el = scrollRef.current!;
      const left = el.getBoundingClientRect().left;
      g.start = { d: Math.max(1, d), mx, my, zoom: ui.zoom, sl: el.scrollLeft, st: el.scrollTop, frame: (mx - left + el.scrollLeft - HEADER_W) / ui.zoom };
      setDrag(null);
    }
  };
  const onTouchMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (e.pointerType !== 'touch' || !g.pointers.has(e.pointerId)) return;
    g.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.pointers.size !== 2 || !g.start) return;
    const { d, mx, my } = gDist(g.pointers);
    const el = scrollRef.current!;
    const left = el.getBoundingClientRect().left;
    const z = Math.max(0.05, Math.min(64, g.start.zoom * (d / g.start.d)));
    if (Math.abs(z - useTimeline.getState().zoom) > 1e-3) useTimeline.getState().set({ zoom: z });
    // 두 손가락 가운데 아래 프레임이 그대로 있게(옮긴 만큼 함께 이동)
    requestAnimationFrame(() => {
      el.scrollLeft = g.start ? g.start.frame * z + HEADER_W - (mx - left) : el.scrollLeft;
      if (g.start) el.scrollTop = g.start.st - (my - g.start.my);
    });
  };
  const onTouchUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (e.pointerType !== 'touch') return;
    g.pointers.delete(e.pointerId);
    if (g.pointers.size < 2) g.start = null;
  };

  return (
    <div className={`tl-scroll tool-${ui.tool}`} ref={scrollRef} data-testid="timeline-scroll" data-zoom={zoom}
      onPointerDownCapture={onTouchDown} onPointerMoveCapture={onTouchMove} onPointerUpCapture={onTouchUp} onPointerCancelCapture={onTouchUp}>
      <div className="tl-content" ref={contentRef} style={{ width }}>
        <div className="tl-row ruler-row">
          <div className="tl-hdr corner" />
          <Ruler fps={fps} zoom={zoom} width={width - HEADER_W} onPointerDown={scrub} seq={seq} project={project} />
        </div>
        {(shown.captions ?? []).map((ct) => <CaptionRow key={ct.id} seqId={seq.id} track={ct} zoom={zoom} />)}
        <div className="tl-row new-row">
          <div className="tl-hdr" />
          <div className="tl-drop" data-testid="track-new-video" onDragOver={allowDrop} onDrop={(e) => drop(e, 'video', videoTracks.length)}>여기에 놓으면 새 비디오 트랙</div>
        </div>
        {[...videoTracks].reverse().map(row)}
        <div className="tl-divider" />
        {audioTracks.map(row)}
        <div className="tl-row new-row">
          <div className="tl-hdr" />
          <div className="tl-drop" data-testid="track-new-audio" onDragOver={allowDrop} onDrop={(e) => drop(e, 'audio', audioTracks.length)}>여기에 놓으면 새 오디오 트랙</div>
        </div>
        <Playhead seqId={seq.id} zoom={zoom} />
      </div>
    </div>
  );
}

function Playhead({ seqId, zoom }: { seqId: string; zoom: number }) {
  const f = useTimeline((s) => s.playheads[seqId] ?? 0);
  return <div className="tl-playhead" data-testid="timeline-playhead" data-frame={f} style={{ left: HEADER_W + f * zoom }} />;
}

function Ruler({ fps, zoom, width, onPointerDown, seq, project }: { fps: number; zoom: number; width: number; onPointerDown: (e: React.PointerEvent) => void; seq: Sequence; project: Project }) {
  usePreviews((s) => s.files); // 미리 렌더가 생기거나 지워지면 막대를 다시 그린다
  const segs = segmentStates(project, seq).filter((x) => x.state !== 'empty');
  const hasInOut = seq.inFrame !== undefined || seq.outFrame !== undefined;
  const inF = seq.inFrame ?? 0;
  const outF = seq.outFrame !== undefined ? seq.outFrame + 1 : tl.seqDuration(seq);
  // 눈금 간격: 타임코드 글자가 겹치지 않는 110픽셀 이상 중 가장 작은 단위
  const steps = [1, 2, 5, 10, fps / 2, fps, fps * 2, fps * 5, fps * 10, fps * 30, fps * 60, fps * 300, fps * 600];
  const step = steps.find((s) => s * zoom >= 110) ?? fps * 600;
  const ticks: number[] = [];
  for (let f = 0; f * zoom < width; f += step) ticks.push(f);
  return (
    <div className="tl-ruler" data-testid="timeline-ruler" onPointerDown={onPointerDown}>
      {hasInOut && <div className="tl-inout" data-testid="seq-inout" data-in={inF} data-out={outF} style={{ left: inF * zoom, width: Math.max(1, (outF - inF) * zoom) }} />}
      {ticks.map((f) => <span key={f} className="tick" style={{ left: f * zoom }}>{framesToTimecode(f, fps)}</span>)}
      <div className="tl-renderbar" data-testid="render-bar">
        {segs.map((x) => (
          <span key={`${x.from}-${x.to}`} className={`rseg ${x.state}`} data-testid="render-seg" data-from={x.from} data-to={x.to} data-state={x.state}
            style={{ left: x.from * zoom, width: Math.max(1, (x.to - x.from) * zoom) }}
            title={x.state === 'rendered' ? '미리 렌더됨' : x.state === 'heavy' ? '무거운 구간: 미리 렌더 권장' : '실시간 재생 구간'} />
        ))}
      </div>
    </div>
  );
}

function ClipView({ clip: c, track, zoom, selected, onBegin, project }: {
  clip: Clip; track: Track; zoom: number; selected: boolean; project: Project;
  onBegin: (e: React.PointerEvent, c: Clip, part: 'in' | 'out' | 'body') => void;
}) {
  const ui = useTimeline();
  const open = () => {
    if (c.source.type === 'sequence') ui.openSeq(c.source.sequenceId);
    else if (c.source.type === 'asset' && project.assets.some((a) => a.id === (c.source as { assetId: string }).assetId)) {
      useApp.getState().select([c.source.assetId]);
      ui.set({ activeMonitor: 'source' });
    }
  };
  const angle = c.source.type === 'sequence' && c.source.angle !== undefined ? ` 앵글 ${c.source.angle + 1}` : '';
  const label = `${c.name}${angle}${c.speed !== 1 && !c.remap ? ` ${Math.round(c.speed * 100)}%` : ''}${c.reverse ? ' (역)' : ''}${c.remap ? ' (리매핑)' : ''}`;
  const seqFps = project.sequences.find((s) => s.clips.includes(c))?.fps ?? 30;
  /** K6 키보드: Enter·Space = 고르기(Shift·Mod = 더하기·빼기), 왼쪽·오른쪽 = 같은 트랙 앞뒤 클립으로 */
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const cur = useTimeline.getState().selectedClipIds;
      if (e.shiftKey || e.metaKey || e.ctrlKey) ui.set({ selectedClipIds: cur.includes(c.id) ? cur.filter((x) => x !== c.id) : [...cur, c.id] });
      else ui.set({ selectedClipIds: [c.id] });
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey && !e.metaKey && !e.ctrlKey) {
      const lane = e.currentTarget.parentElement;
      const sibs = [...(lane?.querySelectorAll<HTMLElement>('[data-testid="timeline-clip"]') ?? [])].sort((a, b) => Number(a.dataset.start) - Number(b.dataset.start));
      const i = sibs.indexOf(e.currentTarget);
      const nx = sibs[i + (e.key === 'ArrowLeft' ? -1 : 1)];
      if (nx) { nx.focus(); nx.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div
      role="button" tabIndex={0} aria-pressed={selected}
      aria-label={`${track.name} ${label}, ${framesToTimecode(c.start, seqFps)}부터 ${framesToTimecode(c.duration, seqFps)}`}
      onKeyDown={onKey}
      data-testid="timeline-clip" data-track={track.name} data-start={c.start} data-duration={c.duration} data-src-in={c.srcIn}
      data-speed={c.speed} data-reverse={String(c.reverse)} data-source-type={c.source.type} data-name={c.name} data-selected={String(selected)} data-angle={c.source.type === 'sequence' ? c.source.angle ?? '' : ''}
      className={`tl-clip ${track.kind} src-${c.source.type} ${selected ? 'sel' : ''} ${c.linkId ? 'linked' : ''}`}
      style={{ left: c.start * zoom, width: Math.max(2, c.duration * zoom) }}
      onPointerDown={(e) => onBegin(e, c, 'body')}
      onDoubleClick={open}
      title={label}
    >
      <div className="edge in" data-testid="clip-edge-in" onPointerDown={(e) => onBegin(e, c, 'in')} />
      {(c.effects?.length || c.keys || c.opacity !== undefined || c.blend) && <span className="fx-badge" data-testid="clip-fx-badge" title="효과·속성이 바뀐 클립">fx</span>}
      <span className="nm">{label}</span>
      {c.remap?.slice(1).map((k) => <span key={k.t} className="remap-key" style={{ left: k.t * zoom }} />)}
      <div className="edge out" data-testid="clip-edge-out" onPointerDown={(e) => onBegin(e, c, 'out')} />
    </div>
  );
}

/** A8 시퀀스 마커. 타임코드를 넣거나(기본값 = 재생 헤드) 바로 추가한다. */
function SequenceMarkers({ seqId, fps }: { seqId: string; fps: number }) {
  const markers = useEditor((s) => s.project?.sequences.find((x) => x.id === seqId)?.markers ?? []);
  const exec = useEditor((s) => s.exec);
  const [tc, setTc] = useState('00:00:00:00');
  const t = { kind: 'sequence' as const, id: seqId };
  const add = () => {
    const f = parseTimecode(tc, fps);
    if (f !== null) exec(addMarker(t, f));
  };
  return (
    <div className="seq-markers">
      <div className="row gap">
        <span className="muted">시퀀스 마커</span>
        <input data-testid="seq-marker-tc" className="mono tc" value={tc} onChange={(e) => setTc(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button data-testid="seq-marker-add" onClick={add}>추가</button>
        <button onClick={() => exec(addMarker(t, playheadOf(seqId)))}>재생 헤드에 추가</button>
        {markers.map((m) => (
          <span key={m.id} data-testid="seq-marker-item" className={`chip label-${m.color}`}>
            <button className="link mono" onClick={() => useTimeline.getState().setPlayhead(m.frame)}>{framesToTimecode(m.frame, fps)}</button>
            <button className="icon" aria-label="마커 지우기" onClick={() => exec(removeMarker(t, m.id))}>✕</button>
          </span>
        ))}
      </div>
    </div>
  );
}

/** C4 자막 트랙 줄: 자막 덩어리를 시간대로 보여 주고, 누르면 그 자막 처음으로 간다 */
function CaptionRow({ seqId, track, zoom }: { seqId: string; track: CaptionTrack; zoom: number }) {
  return (
    <div className={`tl-row caption ${track.visible ? '' : 'off'}`} style={{ height: 26 }}>
      <div className="tl-hdr" data-testid="caption-header" data-lang={track.lang}>
        <button className="icon" data-testid="caption-visible" aria-pressed={track.visible} title={track.visible ? '자막 숨기기' : '이 자막 보이기'} onClick={() => showCaptionTrack(track.id, !track.visible)}>{track.visible ? '◉' : '◌'}</button>
        <span className="grow small" title={track.name}>{track.name}</span>
      </div>
      <div className="tl-lane" data-testid="caption-lane" data-lang={track.lang} data-count={track.items.length}>
        {track.items.map((it) => (
          <div key={it.id} className="tl-cap" data-testid="caption-block" data-start={it.start} data-end={it.end} title={it.text}
            style={{ left: it.start * zoom, width: Math.max(2, (it.end - it.start) * zoom) }}
            onPointerDown={(e) => { e.stopPropagation(); useTimeline.getState().setPlayhead(it.start, seqId); }}>{it.text}</div>
        ))}
      </div>
    </div>
  );
}
