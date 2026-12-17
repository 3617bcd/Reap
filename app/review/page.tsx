'use client';
/**
 * I2 검토 페이지(검토 링크가 여는 곳). 편집기가 내준 검토 묶음(.rea-review.json)과 내보낸 영상을 열고,
 * 재생 위치마다 타임코드 댓글을 단 뒤 같은 형식의 파일로 돌려준다. 서버 없이 이 브라우저 안에서만 돈다(OD-2).
 */
import { useEffect, useRef, useState } from 'react';
import { framesToTimecode } from '@/model/time';
import { parseReview, type ReviewComment, type ReviewPackage } from '@/model/review';
import { uid } from '@/model/uid';

type Pkg = Omit<ReviewPackage, 'comments'>;
const FPS_CHOICES = [24, 25, 30, 50, 60];

export default function ReviewPage() {
  const video = useRef<HTMLVideoElement>(null);
  const [pkg, setPkg] = useState<Pkg | null>(null);
  const [fps, setFps] = useState(30);
  const [src, setSrc] = useState<string | null>(null);
  const [videoName, setVideoName] = useState('');
  const [ready, setReady] = useState(false);
  const [frame, setFrame] = useState(0);
  const [author, setAuthor] = useState('');
  const [text, setText] = useState('');
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    document.title = '검토';
    try { setAuthor(localStorage.getItem('rea-review-author') ?? ''); } catch { /* 저장소 없음 */ }
  }, []);
  useEffect(() => { try { localStorage.setItem('rea-review-author', author); } catch { /* 없음 */ } }, [author]);

  // 재생 위치 → 프레임(묶음 fps). 재생 중에는 화면 갱신마다, 멈춰 있으면 옮길 때마다
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    let raf = 0;
    const upd = () => setFrame(Math.round(v.currentTime * fps));
    const loop = () => { upd(); if (!v.paused) raf = requestAnimationFrame(loop); };
    const play = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); };
    v.addEventListener('seeked', upd);
    v.addEventListener('timeupdate', upd);
    v.addEventListener('play', play);
    return () => { cancelAnimationFrame(raf); v.removeEventListener('seeked', upd); v.removeEventListener('timeupdate', upd); v.removeEventListener('play', play); };
  }, [fps, src]);

  const add = () => {
    const body = text.trim();
    if (!body) return;
    video.current?.pause();
    setComments((cs) => [...cs, { id: uid(), frame, author: author.trim(), text: body, createdAt: Date.now() }].sort((a, b) => a.frame - b.frame));
    setText('');
  };

  const exportFile = () => {
    const out: ReviewPackage = {
      ...(pkg ?? { format: 'rea-review', version: 1, title: videoName || '검토', fps, startFrame: 0 }),
      format: 'rea-review', version: 1, fps, comments,
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
    a.download = `${(pkg?.title ?? videoName ?? 'review').replace(/[^\p{L}\p{N} _.-]/gu, '').trim() || 'review'} 댓글.rea-review.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <main className="review-page" data-testid="review-page">
      <header className="row gap">
        <h1>검토</h1>
        <span className="muted grow">{pkg ? `${pkg.title} · ${pkg.fps}fps` : '검토 묶음 없이 영상만 열어도 됩니다'}</span>
      </header>
      <section className="row gap wrap">
        <label className="field"><span>검토 묶음(.rea-review.json, 있으면)</span>
          <input data-testid="review-package-input" type="file" accept=".json,application/json" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const r = parseReview(await f.text(), fps);
            if (typeof r === 'string' || !r.pkg) { setErr(typeof r === 'string' ? r : '검토 묶음이 아닙니다.'); return; }
            setErr(null);
            setPkg(r.pkg);
            setFps(r.pkg.fps);
            if (r.comments.length) setComments(r.comments);
          }} />
        </label>
        <label className="field"><span>내보낸 영상</span>
          <input data-testid="review-video-input" type="file" accept="video/*" onChange={(e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            if (src) URL.revokeObjectURL(src);
            setReady(false);
            setVideoName(f.name.replace(/\.[^.]+$/, ''));
            setSrc(URL.createObjectURL(f));
          }} />
        </label>
        <label className="field"><span>fps</span>
          <select data-testid="review-fps" value={fps} disabled={!!pkg} onChange={(e) => setFps(Number(e.target.value))}>
            {FPS_CHOICES.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
      </section>
      {err && <p className="warn">{err}</p>}
      <div className="review-body">
        <div className="review-player">
          <video ref={video} data-testid="review-video" data-ready={String(ready)} src={src ?? undefined} controls playsInline preload="auto"
            onLoadedMetadata={() => setReady(true)} aria-label="검토할 영상" />
          <div className="row gap mt">
            <code data-testid="review-tc" aria-live="off">{framesToTimecode(frame, fps)}</code>
            <input data-testid="review-author" placeholder="이름" value={author} onChange={(e) => setAuthor(e.target.value)} style={{ width: 120 }} aria-label="이름" />
            <input data-testid="review-text" className="grow" placeholder="이 위치에 댓글 (Enter로 달기)" value={text} disabled={!src}
              onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) add(); }} aria-label="댓글" />
            <button data-testid="review-add" className="primary" disabled={!src || !text.trim()} onClick={add}>달기</button>
          </div>
        </div>
        <aside className="review-list">
          <div className="row gap">
            <h2 className="grow">댓글 {comments.length}</h2>
            <button data-testid="review-export" disabled={!comments.length} onClick={exportFile}>댓글 파일 내려받기</button>
          </div>
          <ul className="list">
            {comments.map((c) => (
              <li key={c.id} data-testid="review-comment" className="row gap">
                <button className="ghost" title="이 위치로" onClick={() => { if (video.current) video.current.currentTime = c.frame / fps + 0.0001; }}>{framesToTimecode(c.frame, fps)}</button>
                <span className="grow">{c.author && <b>{c.author}: </b>}{c.text}</span>
                <button className="ghost" aria-label="댓글 지우기" onClick={() => setComments((cs) => cs.filter((x) => x.id !== c.id))}>✕</button>
              </li>
            ))}
            {!comments.length && <li className="empty">영상을 원하는 곳에 두고 댓글을 다세요.</li>}
          </ul>
          <p className="muted small">다 달았으면 댓글 파일을 편집자에게 돌려주세요. 편집기의 파일 &gt; 검토 댓글 가져오기로 마커가 됩니다.</p>
        </aside>
      </div>
    </main>
  );
}
