'use client';
/**
 * M7 텍스트 화면: 전사문 패널(C1 전사·C2 글로 편집·C3 침묵·군말 정리), 자막 패널(C4 만들기·모양, C5 움직임, C6 번역, C7 SRT·VTT).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '@/model/store';
import { useApp } from '@/ui/appStore';
import { useTimeline } from '@/ui/timelineStore';
import { sourceToTimeline } from '@/ui/editActions';
import * as ta from '@/ui/textActions';
import * as tr from '@/model/transcript';
import * as cap from '@/model/captions';
import { CAPTION_ANIMS, type Asset, type CaptionStyle, type CaptionTrack, type Sequence, type Transcript } from '@/model/types';
import { STAGE_LABEL } from '@/ai/transcribe';
import { asrModel } from '@/ai/models';
import { WEB_FONTS, SYSTEM_FONTS } from '@/engine/fontList';
import { framesToTimecode as formatTimecode } from '@/model/time';

function useActiveSeq(): Sequence | undefined {
  const project = useEditor((s) => s.project);
  const seqId = useTimeline((s) => s.activeSeqId);
  return project?.sequences.find((s) => s.id === seqId);
}

const sec = (frames: number, fps: number) => (frames / fps).toFixed(1);

/** 단어 고르기: 누르고 끌기·Shift 누르기. 고른 구간 [a, b] (포함) */
function useWordSelection(count: number) {
  // 고른 때의 단어 수를 함께 둔다. 단어 목록이 바뀌면(지우기·되돌리기) 고름은 저절로 풀린다(효과 타이밍에 기대지 않는다)
  const [raw, setRaw] = useState<{ a: number; b: number; n: number } | null>(null);
  const drag = useRef<number | null>(null);
  useEffect(() => {
    const up = () => { drag.current = null; };
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);
  const sel = raw && raw.n === count ? raw : null;
  const range = sel ? { a: Math.min(sel.a, sel.b), b: Math.max(sel.a, sel.b) } : null;
  const setSel = (v: { a: number; b: number } | null) => setRaw(v ? { ...v, n: count } : null);
  const handlers = (i: number) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      if (e.shiftKey && sel) setSel({ a: sel.a, b: i });
      else { setSel({ a: i, b: i }); drag.current = i; }
    },
    onPointerEnter: (e: React.PointerEvent) => { if (drag.current !== null && e.buttons & 1) setSel({ a: drag.current, b: i }); },
  });
  return { range, setSel, handlers };
}

function TranscribeBox({ asset }: { asset: Asset }) {
  const job = useTranscribe(asset.id);
  const stats = ta.useTranscribe((s) => s.stats[asset.id]);
  const model = useApp((s) => s.prefs.transcription.model);
  const busy = job && !job.error;
  return (
    <div className="tr-run">
      <div className="toolbar">
        <button className="primary" data-testid="tr-run" disabled={!!busy} onClick={() => void ta.transcribeAsset(asset.id)}>{asset.transcript ? '다시 전사' : '전사하기'}</button>
        <span className="muted small">모델: {asrModel(model).label}(이 컴퓨터에서 실행)</span>
      </div>
      {busy && (
        <div data-testid="tr-progress" data-stage={job.stage}>
          <progress max={1} value={job.p} className="full" />
          <span className="muted small">{job.stage === 'wait' ? '기다리는 중' : STAGE_LABEL[job.stage]} {job.note ?? `${Math.round(job.p * 100)}%`}</span>
        </div>
      )}
      {job?.error && <p className="warn" data-testid="tr-error">{job.error}</p>}
      {stats && !busy && (
        <p className="muted small" data-testid="tr-stats" data-audio-sec={stats.audioSec.toFixed(1)} data-ms={stats.ms} data-threads={stats.threads}>
          소리 {Math.round(stats.audioSec)}초를 {Math.round(stats.ms / 1000)}초에 받아씀(조각 {stats.chunks}개 · 스레드 {stats.threads}개)
        </p>
      )}
    </div>
  );
}

function useTranscribe(assetId: string) {
  return ta.useTranscribe((s) => s.jobs[assetId]);
}

/** 전사문 JSON 내보내기·가져오기 */
function TranscriptFile({ asset }: { asset: Asset }) {
  const exec = useEditor((s) => s.exec);
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="row gap">
      {asset.transcript && <button data-testid="tr-export" onClick={() => ta.download(new Blob([JSON.stringify(asset.transcript)], { type: 'application/json' }), `${asset.name.replace(/\.[^.]+$/, '')}.transcript.json`)}>전사문 내보내기</button>}
      <label className="btn">전사문 가져오기
        <input data-testid="tr-import" type="file" accept=".json,application/json" hidden onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          const t = tr.parseTranscriptJson(await f.text());
          setErr(t ? null : '전사문 파일 형식이 아닙니다.');
          if (t) exec(ta.setTranscript(asset.id, { ...t, model: t.model || 'import' }, `전사문 가져오기: ${asset.name}`));
        }} />
      </label>
      {err && <span className="warn" data-testid="tr-import-error">{err}</span>}
    </span>
  );
}

function Speakers({ asset, t }: { asset: Asset; t: Transcript }) {
  const exec = useEditor((s) => s.exec);
  return (
    <div className="tr-speakers" data-testid="tr-speakers" data-count={t.speakers.length}>
      {t.speakers.map((name, i) => (
        <label key={i} className={`spk spk-${i % 6}`}>
          <input data-testid="tr-speaker-name" defaultValue={name} key={name}
            onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== name) exec(ta.renameSpeaker(asset.id, i, v)); }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        </label>
      ))}
    </div>
  );
}

/** 소스(자산) 전사문: 읽기·고르기 → 인·아웃·삽입·덮어쓰기 */
function SourceTranscript({ asset, t }: { asset: Asset; t: Transcript }) {
  const exec = useEditor((s) => s.exec);
  const words = useMemo(() => t.segments.flatMap((s) => s.words.map((w, wi) => ({ ...w, seg: s, wi }))), [t]);
  const { range, handlers } = useWordSelection(words.length);
  const [editing, setEditing] = useState<string | null>(null);
  let k = 0;
  const pick = () => { if (range) exec(ta.wordsToInOut(asset, words[range.a].t0, words[range.b].t1)); };
  return (
    <>
      <Speakers asset={asset} t={t} />
      <div className="toolbar">
        <button data-testid="tr-src-inout" disabled={!range} onClick={pick}>고른 글을 인·아웃으로</button>
        <button data-testid="tr-src-insert" disabled={!range} onClick={() => { pick(); sourceToTimeline('insert'); }}>시퀀스에 삽입</button>
        <button data-testid="tr-src-overwrite" disabled={!range} onClick={() => { pick(); sourceToTimeline('overwrite'); }}>덮어쓰기</button>
      </div>
      <div className="tr-text" data-testid="tr-text" data-words={words.length}>
        {t.segments.map((s) => (
          <p key={s.id} className="tr-par" data-testid="tr-par" data-speaker={s.speaker}>
            <span className={`spk-tag spk-${s.speaker % 6}`}>{ta.speakerName(t, s.speaker)} · {(s.t0 / tr.TR_RATE).toFixed(1)}초</span>
            {editing === s.id ? (
              <input className="full" data-testid="tr-seg-edit" autoFocus defaultValue={tr.segmentText(s)}
                onBlur={(e) => { exec(ta.editSegmentText(asset.id, s.id, e.target.value)); setEditing(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditing(null); }} />
            ) : s.words.map((w) => {
              const i = k++;
              const on = range && i >= range.a && i <= range.b;
              return <span key={i} className={`tr-w ${on ? 'sel' : ''}`} data-testid="tr-word" data-i={i} onDoubleClick={() => setEditing(s.id)} {...handlers(i)}>{w.text} </span>;
            })}
          </p>
        ))}
      </div>
    </>
  );
}

/** 시퀀스 전사문: 글을 지우면 영상도 잘린다(C2), 침묵·군말 정리(C3) */
function SequenceTranscript({ seq }: { seq: Sequence }) {
  const project = useEditor((s) => s.project)!;
  const words = useMemo(() => ta.seqWordsOf(project, seq), [project, seq]);
  const pars = useMemo(() => tr.seqParagraphs(words), [words]);
  const playhead = useTimeline((s) => s.playheads[seq.id] ?? 0);
  const { range, setSel, handlers } = useWordSelection(words.length);
  const tOf = useMemo(() => new Map(project.assets.map((a) => [a.id, tr.transcriptOf(project, a)])), [project]);
  const nowIdx = useMemo(() => {
    let lo = 0; let hi = words.length - 1; let hit = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (words[m].start <= playhead + 0.5) { hit = m; lo = m + 1; } else hi = m - 1; }
    return hit >= 0 && words[hit].end + 2 > playhead ? hit : -1;
  }, [words, playhead]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (nowIdx < 0 || !box.current) return;
    const el = box.current.querySelector(`[data-i="${nowIdx}"]`) as HTMLElement | null;
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }, [nowIdx]);

  if (!words.length) return <p className="empty" data-testid="tr-seq-empty">이 시퀀스에는 전사문이 있는 클립이 없습니다. 프로젝트에서 클립을 골라 전사하세요.</p>;
  const del = () => { if (range && ta.deleteWords(range.a, range.b)) setSel(null); };
  return (
    <>
      <div className="toolbar">
        <button data-testid="tr-delete" disabled={!range} onClick={del} title="고른 글과 그 구간 영상·소리를 지우고 뒤를 당깁니다(Delete)">고른 글 지우기</button>
        <span className="muted small" data-testid="tr-seq-count" data-words={words.length}>{range ? `${range.b - range.a + 1}단어 고름 · ${sec(words[range.b].end - words[range.a].start, seq.fps)}초` : `${words.length}단어`}</span>
      </div>
      <div className="tr-text" data-testid="tr-seq-text" ref={box} tabIndex={0}
        onKeyDown={(e) => { if ((e.key === 'Delete' || e.key === 'Backspace') && range) { e.preventDefault(); e.stopPropagation(); del(); } }}>
        {pars.map((p) => {
          const w0 = words[p.from];
          return (
            <p key={`${p.segId}-${p.from}`} className="tr-par" data-testid="tr-par" data-speaker={p.speaker}>
              <span className={`spk-tag spk-${p.speaker % 6}`}>{ta.speakerName(tOf.get(w0.assetId), p.speaker)} · {formatTimecode(Math.round(w0.start), seq.fps)}</span>
              {words.slice(p.from, p.to + 1).map((w, k) => {
                const i = p.from + k;
                const on = range && i >= range.a && i <= range.b;
                const h = handlers(i);
                return (
                  <span key={w.key} className={`tr-w ${on ? 'sel' : ''} ${i === nowIdx ? 'now' : ''}`} data-testid="tr-word" data-i={i} data-start={Math.round(w.start)}
                    data-now={i === nowIdx ? 'true' : undefined}
                    onPointerDown={h.onPointerDown} onPointerEnter={h.onPointerEnter}
                    onClick={(e) => { if (!e.shiftKey) useTimeline.getState().setPlayhead(Math.round(w.start), seq.id); }}>{w.text} </span>
                );
              })}
            </p>
          );
        })}
      </div>
      <PauseCleanup seq={seq} />
    </>
  );
}

function PauseCleanup({ seq }: { seq: Sequence }) {
  const [o, setO] = useState(ta.DEFAULT_PAUSE_OPTS);
  const [found, setFound] = useState<ta.PauseFind | null>(null);
  const [busy, setBusy] = useState(false);
  const project = useEditor((s) => s.project);
  useEffect(() => { setFound(null); }, [project]);
  const ranges = found ? tr.mergeRanges([...found.silences, ...found.fillers]) : [];
  const frames = ranges.reduce((s, r) => s + r.to - r.from, 0);
  return (
    <details className="tr-pause" data-testid="tr-pause" open>
      <summary>침묵·군말 정리</summary>
      <div className="row gap wrap">
        <label className="field inline"><span>조용함 기준(dB)</span><input className="num" type="number" data-testid="tr-pause-db" value={o.thresholdDb} onChange={(e) => setO({ ...o, thresholdDb: Number(e.target.value) || -42 })} /></label>
        <label className="field inline"><span>최소 길이(초)</span><input className="num" type="number" step="0.1" data-testid="tr-pause-min" value={o.minSec} onChange={(e) => setO({ ...o, minSec: Math.max(0.2, Number(e.target.value) || 1) })} /></label>
        <label className="field inline"><span>앞뒤 남김(초)</span><input className="num" type="number" step="0.05" data-testid="tr-pause-pad" value={o.padSec} onChange={(e) => setO({ ...o, padSec: Math.max(0, Number(e.target.value) || 0) })} /></label>
        <label className="check"><input type="checkbox" data-testid="tr-pause-fillers" checked={o.fillers} onChange={(e) => setO({ ...o, fillers: e.target.checked })} /> 군말</label>
        <input className="grow" data-testid="tr-pause-words" title="군말로 볼 말(쉼표로 구분)" value={o.fillerWords.join(', ')} onChange={(e) => setO({ ...o, fillerWords: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
      </div>
      <div className="toolbar">
        <button data-testid="tr-pause-find" disabled={busy} onClick={async () => { setBusy(true); setFound(await ta.findPauses(o)); setBusy(false); }}>{busy ? '찾는 중…' : '찾기'}</button>
        {found && (
          <span data-testid="tr-pause-result" data-silences={found.silences.length} data-fillers={found.fillers.length} data-frames={frames} data-ranges={JSON.stringify(ranges)} className="muted small">
            {found.error ?? `침묵 ${found.silences.length}곳 · 군말 ${found.fillers.length}곳 · 모두 ${sec(frames, seq.fps)}초`}
          </span>
        )}
        <button className="primary" data-testid="tr-pause-apply" disabled={!ranges.length} onClick={() => { if (ta.removeRanges(ranges, `침묵·군말 정리 ${ranges.length}곳`)) setFound(null); }}>모두 지우기</button>
      </div>
    </details>
  );
}

export function TranscriptPanel() {
  const project = useEditor((s) => s.project);
  const selected = useApp((s) => s.selectedAssetIds[0]);
  const seq = useActiveSeq();
  const [mode, setMode] = useState<'seq' | 'src'>('src');
  useEffect(() => { if (seq) setMode('seq'); }, [seq?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const a = project?.assets.find((x) => x.id === selected);
  const root = a?.subclip ? project?.assets.find((x) => x.id === a.subclip!.parentId) : a;
  const t = project && root ? tr.transcriptOf(project, root) : undefined;
  return (
    <div className="panel transcript-panel" data-panel="transcript">
      <div className="toolbar">
        <button data-testid="tr-mode-src" aria-pressed={mode === 'src'} onClick={() => setMode('src')}>소스</button>
        <button data-testid="tr-mode-seq" aria-pressed={mode === 'seq'} onClick={() => setMode('seq')}>시퀀스</button>
        <span className="grow muted small">{mode === 'src' ? root?.name ?? '' : seq?.name ?? ''}</span>
      </div>
      {mode === 'src' && (!root ? <p className="empty">프로젝트에서 영상·소리 클립을 고르세요.</p> : (
        <>
          {(root.kind === 'video' || root.kind === 'audio') && <TranscribeBox asset={root} />}
          <div className="toolbar"><TranscriptFile asset={root} /></div>
          {t ? <SourceTranscript asset={root} t={t} /> : <p className="empty" data-testid="tr-none">전사문이 없습니다.</p>}
        </>
      ))}
      {mode === 'seq' && (seq ? <SequenceTranscript seq={seq} /> : <p className="empty">시퀀스를 여세요.</p>)}
    </div>
  );
}

// ---------- 자막 패널 ----------
const FONTS = [...WEB_FONTS.map((f) => f.family), ...SYSTEM_FONTS];

function StyleEditor({ track }: { track: CaptionTrack }) {
  const st = track.style;
  const set = (patch: Partial<CaptionStyle>, label?: string) => ta.setCaptionStyle(track.id, patch, label);
  const num = (key: keyof CaptionStyle, label: string, min: number, max: number, step = 1) => (
    <label className="field inline"><span>{label}</span>
      <input className="num" type="number" min={min} max={max} step={step} data-testid={`cap-style-${key}`} defaultValue={st[key] as number} key={`${key}-${st[key]}`}
        onBlur={(e) => { const v = Math.min(max, Math.max(min, Number(e.target.value))); if (Number.isFinite(v) && v !== st[key]) set({ [key]: v } as Partial<CaptionStyle>); }}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
    </label>
  );
  const color = (key: keyof CaptionStyle, label: string) => (
    <label className="field inline"><span>{label}</span>
      <input type="color" data-testid={`cap-style-${key}`} value={st[key] as string} onChange={(e) => set({ [key]: e.target.value } as Partial<CaptionStyle>)} />
    </label>
  );
  return (
    <div className="cap-style" data-testid="cap-style">
      <div className="row gap wrap">
        <label className="field inline"><span>글꼴</span>
          <select data-testid="cap-style-font" value={st.font} onChange={(e) => set({ font: e.target.value })}>{FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select>
        </label>
        {num('size', '크기', 12, 200)}
        <label className="check"><input type="checkbox" data-testid="cap-style-bold" checked={st.bold} onChange={(e) => set({ bold: e.target.checked })} /> 굵게</label>
        {color('color', '글 색')}
      </div>
      <div className="row gap wrap">
        {color('bg', '배경')}
        {num('bgOpacity', '배경 불투명도(%)', 0, 100)}
        {num('outline', '외곽선', 0, 20)}
        {color('outlineColor', '외곽선 색')}
      </div>
      <div className="row gap wrap">
        {num('y', '세로 위치(%)', 5, 95)}
        {num('maxWidth', '최대 폭(%)', 20, 100)}
        <label className="field inline"><span>움직임</span>
          <select data-testid="cap-style-anim" value={st.anim} onChange={(e) => set({ anim: e.target.value as CaptionStyle['anim'] })}>
            {CAPTION_ANIMS.map((a) => <option key={a} value={a}>{ANIM_LABEL[a]}</option>)}
          </select>
        </label>
        {color('highlight', '강조 색')}
      </div>
    </div>
  );
}

const ANIM_LABEL: Record<CaptionStyle['anim'], string> = { none: '없음', highlight: '말하는 단어 강조', fade: '서서히 나타남', pop: '튀어나옴', reveal: '한 단어씩 나타남' };

function Translate({ track }: { track: CaptionTrack }) {
  const key = useApp((s) => s.prefs.ai.apiKey);
  const st = ta.useTranslate();
  const [to, setTo] = useState(track.lang === 'en' ? 'ja' : 'en');
  if (!key) return <p className="muted small" data-testid="cap-tr-nokey">번역은 API 키가 있을 때만 켜집니다. 환경설정의 AI 연결에서 키를 넣으세요.</p>;
  return (
    <div className="toolbar">
      <select data-testid="cap-tr-lang" value={to} onChange={(e) => setTo(e.target.value)}>
        {cap.CAPTION_LANGS.filter(([c]) => c !== track.lang).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
      </select>
      <button data-testid="cap-translate" disabled={st.busy} onClick={() => void ta.translateTrack(track.id, to)}>{st.busy ? `번역 중 ${st.done}/${st.total}` : '번역 자막 만들기'}</button>
      {st.error && <span className="warn" data-testid="cap-tr-error">{st.error}</span>}
    </div>
  );
}

export function CaptionsPanel() {
  const seq = useActiveSeq();
  const [trackId, setTrackId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [opts, setOpts] = useState(cap.DEFAULT_CAPTION_OPTS);
  const playhead = useTimeline((s) => (seq ? s.playheads[seq.id] ?? 0 : 0));
  if (!seq) return <div className="panel" data-panel="captions"><p className="empty">시퀀스를 여세요.</p></div>;
  const tracks = seq.captions ?? [];
  const track = tracks.find((t) => t.id === trackId) ?? tracks.find((t) => t.visible) ?? tracks[0];
  const cur = track ? cap.captionAt(track, playhead) : null;
  return (
    <div className="panel captions-panel" data-panel="captions">
      <div className="toolbar">
        <button className="primary" data-testid="cap-make" onClick={() => setErr(ta.makeCaptions(opts))}>전사문으로 자막 만들기</button>
        <label className="field inline"><span>최대 글자</span><input className="num" type="number" data-testid="cap-opt-chars" value={opts.maxChars} onChange={(e) => setOpts({ ...opts, maxChars: Math.max(8, Number(e.target.value) || 32) })} /></label>
        <label className="field inline"><span>최대 길이(초)</span><input className="num" type="number" data-testid="cap-opt-sec" value={opts.maxSec} onChange={(e) => setOpts({ ...opts, maxSec: Math.max(1, Number(e.target.value) || 6) })} /></label>
        <label className="btn">SRT·VTT 가져오기
          <input data-testid="cap-import" type="file" accept=".srt,.vtt,text/vtt" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) setErr(ta.importSubtitles(await f.text(), f.name));
          }} />
        </label>
      </div>
      {err && <p className="warn" data-testid="cap-error">{err}</p>}
      {!track ? <p className="empty" data-testid="cap-none">자막 트랙이 없습니다.</p> : (
        <>
          <div className="toolbar">
            <select data-testid="cap-track" value={track.id} onChange={(e) => setTrackId(e.target.value)}>
              {tracks.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.items.length}개{t.visible ? ' · 보임' : ''}</option>)}
            </select>
            <label className="check"><input type="checkbox" data-testid="cap-visible" checked={track.visible} onChange={(e) => ta.showCaptionTrack(track.id, e.target.checked)} /> 화면에 보이기</label>
            <button data-testid="cap-export-srt" onClick={() => ta.download(ta.subtitleFile(track, seq.fps, 'srt'), `${seq.name}.${track.lang}.srt`)}>SRT 내보내기</button>
            <button data-testid="cap-export-vtt" onClick={() => ta.download(ta.subtitleFile(track, seq.fps, 'vtt'), `${seq.name}.${track.lang}.vtt`)}>VTT 내보내기</button>
            <button className="icon" data-testid="cap-remove-track" title="자막 트랙 지우기" onClick={() => ta.removeCaptionTrack(track.id)}>✕</button>
          </div>
          <StyleEditor track={track} />
          <Translate track={track} />
          <ol className="cap-items" data-testid="cap-items" data-count={track.items.length}>
            {track.items.map((it) => (
              <li key={it.id} className={`row ${cur?.id === it.id ? 'cur' : ''}`} data-testid="cap-item" data-start={it.start} data-end={it.end}>
                <button className="mono small" onClick={() => useTimeline.getState().setPlayhead(it.start, seq.id)}>{formatTimecode(it.start, seq.fps)}</button>
                <input className="grow" data-testid="cap-item-text" defaultValue={it.text} key={it.text}
                  onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== it.text) ta.updateCaption(track.id, it.id, { text: v }); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
                <button className="icon" title="이 자막 지우기" onClick={() => ta.removeCaption(track.id, it.id)}>✕</button>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
