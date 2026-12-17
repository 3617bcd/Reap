/**
 * 시험용 창 함수(완료 기준 테스트가 소리 섞기 결과를 숫자로 확인한다). 화면·데이터는 바꾸지 않는다.
 * window.__reaMix(from, to, winMs) → 내보내기와 같은 섞기(원본 파일) 결과를 winMs 창마다 왼쪽·오른쪽 RMS(dBFS)로.
 */
import { useEditor } from '@/model/store';
import { setSeqInOut } from '@/model/commands';
import { mixSequenceAudio } from '@/export/audioMix';
import { collectOriginals } from '@/export/queue';
import { activeSeq } from './editActions';
import { useTimeline } from './timelineStore';
import { transcribeFile } from '@/ai/transcribe';
import { useMedia } from '@/media/mediaStore';

const rmsDb = (x: Float32Array, a: number, b: number) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  const r = Math.sqrt(s / Math.max(1, b - a));
  return r <= 1e-6 ? -120 : 20 * Math.log10(r);
};

export function installTestHooks() {
  if (typeof window === 'undefined') return;
  (window as unknown as Record<string, unknown>).__reaMix = async (from: number, to: number, winMs = 100) => {
    const p = useEditor.getState().project;
    const seq = activeSeq();
    if (!p || !seq) return null;
    const { files } = collectOriginals(p, seq.id, { from, to });
    const r = await mixSequenceAudio(p, seq, { from, to }, files);
    if (!r) return null;
    const win = Math.round((r.sampleRate * winMs) / 1000);
    const n = Math.floor(r.channels[0].length / win);
    const l: number[] = []; const rr: number[] = [];
    for (let i = 0; i < n; i++) { l.push(rmsDb(r.channels[0], i * win, (i + 1) * win)); rr.push(rmsDb(r.channels[1], i * win, (i + 1) * win)); }
    return { sampleRate: r.sampleRate, winMs, l, r: rr };
  };
  // C1 측정용: 자산 파일을 바로 전사해 걸린 시간만 돌려준다(프로젝트는 바꾸지 않는다)
  (window as unknown as Record<string, unknown>).__reaTranscribeRaw = async (assetId: string, model = 'base') => {
    const a = useEditor.getState().project?.assets.find((x) => x.id === assetId || x.name === assetId);
    const f = a && useMedia.getState().files[a.id];
    if (!f) return null;
    const r = await transcribeFile(f, { model, lang: 'ko', speakers: 0 }, () => {});
    return { stats: r.stats, segments: r.transcript.segments.length, text: r.transcript.segments.map((s) => s.words.map((w) => w.text).join(' ')).join('\n') };
  };
  // M9 확인용: 타임라인 화면 상태(읽기만)
  (window as unknown as Record<string, unknown>).__reaUi = () => { const t = useTimeline.getState(); return { activeMonitor: t.activeMonitor, activeSeqId: t.activeSeqId, playheads: t.playheads, selected: t.selectedClipIds, focus: document.activeElement?.closest('[data-panel]')?.getAttribute('data-panel') ?? null }; };
  // M8 확인용: 프로젝트 상태(읽기만)와 자산 그림의 한 화소 RGBA(fx, fy = 0~1)
  (window as unknown as Record<string, unknown>).__reaSetSeqIn = (f: number) => {
    const id = useTimeline.getState().activeSeqId ?? useEditor.getState().project?.sequences[0]?.id;
    if (id) useEditor.getState().exec(setSeqInOut(id, { inFrame: f }));
  };
  (window as unknown as Record<string, unknown>).__reaProject = () => JSON.parse(JSON.stringify(useEditor.getState().project));
  (window as unknown as Record<string, unknown>).__reaAssetPixel = async (name: string, fx: number, fy: number) => {
    const a = useEditor.getState().project?.assets.find((x) => x.name === name || x.id === name);
    const f = a && useMedia.getState().files[a.id];
    if (!f) return null;
    const bmp = await createImageBitmap(f);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d')!;
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(Math.min(bmp.width - 1, Math.floor(fx * bmp.width)), Math.min(bmp.height - 1, Math.floor(fy * bmp.height)), 1, 1).data;
    bmp.close();
    return [d[0], d[1], d[2], d[3]];
  };
}
