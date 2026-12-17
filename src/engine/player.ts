/**
 * 재생 엔진: 시계(AudioContext) · 디코더 풀 · 합성기 · 오디오 그래프를 묶는다.
 * 멈춘 상태에서는 요청한 프레임을 정확히 그리고, 재생 중에는 시계를 따라가며 늦으면 프레임을 떨어뜨린다.
 */
import { create } from 'zustand';
import type { Project, Sequence } from '@/model/types';
import { seqDuration } from '@/model/timeline';
import { useEditor } from '@/model/store';
import { audioContext, loadBuffer } from './audio';
import { buildMix, busPlan, mixPlan, type MixHandle } from './mix';
import { useMeters, SILENT } from './meters';
import { drawSequenceFrame, prefetchAhead } from './preview';
import { editFile } from './sources';

/** preview = 미리 렌더 파일에서 그린 프레임 수(H1) */
export interface PlayerStats { playing: boolean; rendered: number; dropped: number; audio: number; preview: number }
export const usePlayer = create<PlayerStats>(() => ({ playing: false, rendered: 0, dropped: 0, audio: 0, preview: 0 }));

interface Host {
  canvas: () => HTMLCanvasElement | null;
  project: () => Project | null;
  seq: () => Sequence | null;
  quality: () => number;
  onFrame: (frame: number, layers: number, preview: boolean) => void;
  onPlayhead: (frame: number) => void;
  /** B8 재생 중 앵글 전환처럼 아직 명령으로 넣지 않은 바뀐 화면(있으면 그 프로젝트·시퀀스로 그린다. 소리는 그대로) */
  live?: () => { project: Project; seq: Sequence } | null;
}

const PREFETCH = 15;

export class Player {
  private gen = 0;
  private sched: MixHandle | null = null;
  private unsub: (() => void) | null = null;
  private raf = 0;
  private back: OffscreenCanvas | null = null;
  constructor(private host: Host) {}

  private backFor(c: HTMLCanvasElement) {
    if (!this.back || this.back.width !== c.width || this.back.height !== c.height) this.back = new OffscreenCanvas(c.width, c.height);
    return this.back;
  }

  /** 프레임 하나를 정확히 그린다(뒤 캔버스에 다 그린 뒤 한 번에 옮긴다). 더 새 요청이 오면 버린다. */
  async show(frame: number): Promise<boolean> {
    const my = ++this.gen;
    const c = this.host.canvas();
    const p = this.host.project();
    const s = this.host.seq();
    if (!c || !p || !s) return false;
    const back = this.backFor(c);
    const r = await drawSequenceFrame(back.getContext('2d')!, p, s, frame, { quality: this.host.quality(), wait: true, fileFor: editFile });
    if (my !== this.gen) return false;
    c.getContext('2d')!.drawImage(back, 0, 0);
    this.host.onFrame(frame, r.layers, r.preview);
    return r.complete;
  }

  get playing() { return usePlayer.getState().playing; }

  async play(from: number) {
    const p = this.host.project();
    const s = this.host.seq();
    const c = this.host.canvas();
    if (!p || !s || !c || this.playing) return;
    const end = seqDuration(s);
    if (end <= 0) return;
    const start = from >= end - 1 ? 0 : from;
    const my = ++this.gen;
    usePlayer.setState({ playing: true, rendered: 0, dropped: 0, audio: 0, preview: 0 });

    // 오디오 버퍼를 먼저 풀고 시계를 맞춘다
    const ac = audioContext();
    try { await ac?.resume(); } catch { /* 소리 없이 재생 */ }
    const plan = mixPlan(p, s);
    const bufs = new Map<string, AudioBuffer | null>();
    await Promise.all([...new Set(plan.segs.map((x) => x.seg.assetId))].map(async (id) => {
      const a = p.assets.find((x) => x.id === id);
      const f = a && editFile(a);
      bufs.set(id, f ? await loadBuffer(`${id}|${f.kind}|${f.file.size}`, f.file) : null);
    }));
    prefetchAhead(p, s, start, PREFETCH, this.host.quality(), editFile);
    if (my !== this.gen) return;
    const clock = () => (ac && ac.state === 'running' ? ac.currentTime : performance.now() / 1000);
    const t0 = clock() + 0.15;
    if (ac && ac.state === 'running') {
      this.sched = buildMix(ac, plan, start / s.fps, t0, (id) => bufs.get(id) ?? null, { meters: true });
      usePlayer.setState({ audio: this.sched.count });
      // F5 재생 중 믹서(음소거·솔로·볼륨·패닝·마스터)를 바로 반영한다
      const seqId = s.id;
      this.unsub = useEditor.subscribe((st, prev) => {
        if (st.project === prev.project) return;
        const q = st.project?.sequences.find((x) => x.id === seqId);
        if (q && this.sched) this.sched.update(busPlan(q));
      });
    }

    let last = start - 1;
    let busy = false;
    const back = this.backFor(c);
    const tick = () => {
      if (my !== this.gen) return;
      this.raf = requestAnimationFrame(tick);
      if (this.sched) useMeters.setState(this.sched.levels());
      if (busy) return;
      const target = start + Math.floor((clock() - t0) * s.fps);
      if (target <= last) return;
      if (target >= end) { this.stop(end - 1); return; }
      busy = true;
      // 미리 렌더 구간은 그 파일에서, 나머지는 원본에서 미리 푼다
      const lv = this.host.live?.();
      const pp = lv?.project ?? p;
      const ss = lv?.seq ?? s;
      prefetchAhead(pp, ss, target + 1, PREFETCH, this.host.quality(), editFile);
      void drawSequenceFrame(back.getContext('2d')!, pp, ss, target, { quality: this.host.quality(), wait: true, fileFor: editFile }).then((r) => {
        busy = false;
        if (my !== this.gen) return;
        c.getContext('2d')!.drawImage(back, 0, 0);
        const st = usePlayer.getState();
        usePlayer.setState({ rendered: st.rendered + 1, dropped: st.dropped + Math.max(0, target - last - 1), preview: st.preview + (r.preview ? 1 : 0) });
        last = target;
        this.host.onFrame(target, r.layers, r.preview);
        this.host.onPlayhead(target);
      });
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** 멈추고 at 프레임을 정확히 다시 그린다 */
  stop(at?: number) {
    if (!this.playing) return; // 멈춘 상태의 그리기 요청은 건드리지 않는다
    this.gen++;
    cancelAnimationFrame(this.raf);
    this.sched?.stop();
    this.sched = null;
    this.unsub?.();
    this.unsub = null;
    useMeters.setState(SILENT);
    usePlayer.setState({ playing: false });
    if (at !== undefined) this.host.onPlayhead(at);
  }

  dispose() { this.stop(); }
}
