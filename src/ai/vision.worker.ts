/// <reference lib="webworker" />
/**
 * M8 후반부 화면 워커(로컬, 화면을 밖으로 보내지 않는다).
 * - segment(E8): 한 프레임을 SlimSAM으로 나누고 누른 점의 개체를 펜 마스크 다각형으로
 * - track(E7): 마스크 안 점을 프레임마다 따라가 쌓인 닮음 변환
 * - stabilize(E10): 화면 전체 움직임 → 경로 평활 → 프레임마다 보정 변환
 * - removeBg(E11): 첫 프레임 개체를 나눈 뒤 추적하며 몇 프레임마다 SAM으로 모양을 다시 맞춘다
 * 모델·실행기 파일은 같은 컴퓨터(`/models`·`/ort`) 또는 브라우저 저장소(J5 설정).
 */
import { env, SamModel, AutoProcessor, RawImage } from '@huggingface/transformers';
import {
  applyAffine, centerAffine, chooseCandidate, compose, frameMotion, grayFromRgba, interiorPoints, iou, maskToPolygon, pyramid,
  rasterPolygon, resamplePolygon, salience, stabilize, IDENTITY, nextProbe, type Affine, type Pt, type Pyramid,
} from './vision';
import { SAM_REPO } from './models';

export type VisionPoint = { x: number; y: number; label: 0 | 1 };
type Src = { file: Blob; kind: 'video' | 'image'; timebase: number; key: string; location?: 'app' | 'browser' };
export type VisionRequest =
  | ({ op: 'segment'; id: number; srcFrame: number; points: VisionPoint[]; mode: 'whole' | 'part' } & Src)
  | ({ op: 'track'; id: number; frames: number[]; polygon: Pt[] } & Src)
  | ({ op: 'stabilize'; id: number; from: number; to: number; smooth: number; mode: 'smooth' | 'tripod'; maxZoom: number } & Src)
  | ({ op: 'removeBg'; id: number; frames: number[]; points?: VisionPoint[]; polygon?: Pt[]; interval: number } & Src)
  | { op: 'cancel'; id: number };
export type VisionMessage =
  | { id: number; type: 'progress'; stage: 'load' | 'embed' | 'scan' | 'refine'; p: number; note?: string }
  | { id: number; type: 'segment'; polygon: Pt[]; score: number; area: number; ms: number; size: { w: number; h: number } }
  | { id: number; type: 'track'; frames: number[]; transforms: Affine[]; lost: number; ms: number }
  | { id: number; type: 'stabilize'; from: number; corr: { a: number; s: number; x: number; y: number }[]; zoom: number; aw: number; ah: number; ms: number }
  | { id: number; type: 'removeBg'; frames: number[]; polygons: Pt[][]; refined: number; ms: number }
  | { id: number; type: 'error'; message: string };

env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = '/models/';
env.useBrowserCache = false;
const wasm = env.backends.onnx.wasm!;
wasm.wasmPaths = '/ort/';
wasm.numThreads = 1;

const post = (m: VisionMessage) => (self as unknown as Worker).postMessage(m);
const cancelled = new Set<number>();
const check = (id: number) => { if (cancelled.has(id)) throw new Error('취소했습니다.'); };

/** 추적·분석 그림 너비(가로세로 비율은 원본대로) */
const AW = 480;
/** 분할 그림의 긴 변 */
const SEG_LONG = 1024;

// ---------- 모델 ----------
type Sam = { model: Awaited<ReturnType<typeof SamModel.from_pretrained>>; proc: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>> };
let samP: Promise<Sam> | null = null;
let samLoc = '';
function loadSam(id: number, location: 'app' | 'browser' = 'app'): Promise<Sam> {
  if (samP && samLoc === location) return samP;
  const remote = location === 'browser';
  env.allowLocalModels = !remote;
  env.allowRemoteModels = remote;
  env.useBrowserCache = remote;
  samLoc = location;
  post({ id, type: 'progress', stage: 'load', p: 0, note: '분할 모델 여는 중' });
  samP = (async () => {
    const model = await SamModel.from_pretrained(SAM_REPO, { dtype: 'q8', device: 'wasm' });
    const proc = await AutoProcessor.from_pretrained(SAM_REPO);
    return { model, proc };
  })();
  samP.catch(() => { samP = null; });
  return samP.catch((e) => {
    throw new Error(`분할 모델을 열지 못했습니다. 프로젝트 폴더에서 \`npm run models\`로 모델을 받으세요. (${(e as Error).message})`);
  });
}

type Embed = { key: string; inputs: Record<string, unknown> & { original_sizes: unknown; reshaped_input_sizes: unknown }; emb: Record<string, unknown>; w: number; h: number };
let lastEmbed: Embed | null = null;

async function embed(sam: Sam, key: string, rgba: Uint8ClampedArray, w: number, h: number): Promise<Embed> {
  if (lastEmbed?.key === key) return lastEmbed;
  const img = new RawImage(rgba, w, h, 4);
  const inputs = await (sam.proc as unknown as (i: RawImage) => Promise<Embed['inputs']>)(img);
  const emb = await (sam.model as unknown as { get_image_embeddings: (x: unknown) => Promise<Record<string, unknown>> }).get_image_embeddings(inputs);
  lastEmbed = { key, inputs, emb, w, h };
  return lastEmbed;
}

/** 점(그림 화소)으로 후보 3개를 받는다: 0/1 칸(그림 크기), 점수, 면적 */
async function decode(sam: Sam, e: Embed, pts: VisionPoint[]): Promise<{ masks: Uint8Array[]; scores: number[]; areas: number[] }> {
  const ip = sam.proc as unknown as {
    image_processor: { reshape_input_points: (p: unknown, o: unknown, r: unknown) => { dims: number[] }; add_input_labels: (l: unknown, p: unknown) => unknown };
    post_process_masks: (m: unknown, o: unknown, r: unknown) => Promise<{ data: Uint8Array | boolean[]; dims: number[] }[]>;
  };
  const input_points = ip.image_processor.reshape_input_points([[pts.map((p) => [p.x, p.y])]], e.inputs.original_sizes, e.inputs.reshaped_input_sizes);
  const input_labels = ip.image_processor.add_input_labels([[pts.map((p) => p.label)]], input_points);
  const out = await (sam.model as unknown as (x: unknown) => Promise<{ pred_masks: unknown; iou_scores: { data: Float32Array } }>)({ ...e.emb, input_points, input_labels });
  const pm = (await ip.post_process_masks(out.pred_masks, e.inputs.original_sizes, e.inputs.reshaped_input_sizes))[0];
  const N = e.w * e.h;
  const n = pm.dims[1];
  const masks: Uint8Array[] = [], areas: number[] = [];
  for (let k = 0; k < n; k++) {
    const m = new Uint8Array(N);
    let a = 0;
    for (let i = 0; i < N; i++) if (pm.data[k * N + i]) { m[i] = 1; a++; }
    masks.push(m); areas.push(a);
  }
  return { masks, scores: Array.from(out.iou_scores.data).slice(0, n), areas };
}

// ---------- 프레임 읽기 ----------

function segSize(w: number, h: number) {
  const k = Math.min(1, SEG_LONG / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** 그림 자산 한 장 또는 영상 한 프레임을 RGBA로(긴 변 SEG_LONG 이하) */
async function readFrame(src: Src, frame: number): Promise<{ rgba: Uint8ClampedArray; w: number; h: number }> {
  if (src.kind === 'image') {
    const bmp = await createImageBitmap(src.file);
    const s = segSize(bmp.width, bmp.height);
    const c = new OffscreenCanvas(s.w, s.h);
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0, s.w, s.h);
    bmp.close();
    return { rgba: g.getImageData(0, 0, s.w, s.h).data, ...s };
  }
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(src.file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error('이 영상은 읽을 수 없습니다.');
    const s = segSize(track.displayWidth, track.displayHeight);
    const t0 = await track.getFirstTimestamp();
    const sink = new CanvasSink(track, { width: s.w, height: s.h, fit: 'fill', poolSize: 1 });
    for await (const wc of sink.canvasesAtTimestamps([t0 + (frame + 0.5) / src.timebase])) {
      if (!wc) continue;
      const g = (wc.canvas as OffscreenCanvas).getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
      return { rgba: g.getImageData(0, 0, s.w, s.h).data, ...s };
    }
    throw new Error('프레임을 읽지 못했습니다.');
  } finally {
    input.dispose();
  }
}

/**
 * 영상의 프레임 from..to(원본 프레임)를 차례로 넘긴다. 분석 크기(AW 너비) 밝기 그림과, hi = true면 분할 크기 RGBA도.
 */
async function scanFrames(src: Src, from: number, to: number, hi: (f: number) => boolean, each: (f: number, g: Pyramid, rgba: { rgba: Uint8ClampedArray; w: number; h: number } | null) => Promise<void> | void, onP: (p: number) => void) {
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(src.file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error('이 영상은 읽을 수 없습니다.');
    const s = segSize(track.displayWidth, track.displayHeight);
    const aw = Math.min(AW, s.w), ah = Math.max(1, Math.round((s.h * aw) / s.w));
    const t0 = await track.getFirstTimestamp();
    const sink = new CanvasSink(track, { width: s.w, height: s.h, fit: 'fill', poolSize: 2 });
    const small = new OffscreenCanvas(aw, ah);
    const sg = small.getContext('2d', { willReadFrequently: true })!;
    let last = -1;
    for await (const wc of sink.canvases(t0 + from / src.timebase, t0 + (to + 1) / src.timebase)) {
      const f = Math.round((wc.timestamp - t0) * src.timebase);
      if (f < from || f > to || f <= last) continue;
      last = f;
      sg.drawImage(wc.canvas, 0, 0, aw, ah);
      const g = grayFromRgba(sg.getImageData(0, 0, aw, ah).data, aw, ah);
      let big: { rgba: Uint8ClampedArray; w: number; h: number } | null = null;
      if (hi(f)) {
        const bg = (wc.canvas as OffscreenCanvas).getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
        big = { rgba: bg.getImageData(0, 0, s.w, s.h).data, ...s };
      }
      await each(f, pyramid(g), big);
      onP((f - from + 1) / Math.max(1, to - from + 1));
    }
  } finally {
    input.dispose();
  }
}

/** 영상 원본 크기 → 분석 그림 크기 */
async function analysisSize(src: Src): Promise<{ aw: number; ah: number }> {
  const { ALL_FORMATS, BlobSource, Input } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(src.file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('영상 트랙이 없습니다.');
    const s = segSize(track.displayWidth, track.displayHeight);
    const aw = Math.min(AW, s.w);
    return { aw, ah: Math.max(1, Math.round((s.h * aw) / s.w)) };
  } finally {
    input.dispose();
  }
}

// ---------- 작업 ----------

async function segment(req: Extract<VisionRequest, { op: 'segment' }>) {
  const t0 = performance.now();
  const sam = await loadSam(req.id, req.location);
  check(req.id);
  const fr = await readFrame(req, req.srcFrame);
  post({ id: req.id, type: 'progress', stage: 'embed', p: 0, note: '화면 읽는 중' });
  const e = await embed(sam, `${req.key}:${req.srcFrame}`, fr.rgba, fr.w, fr.h);
  check(req.id);
  const pts = req.points.map((p) => ({ x: p.x * fr.w, y: p.y * fr.h, label: p.label }));
  const r = await decode(sam, e, pts);
  const k = chooseCandidate(r.scores, r.areas, fr.w * fr.h, req.mode);
  const seed = pts.find((p) => p.label === 1);
  const polygon = maskToPolygon(r.masks[k], fr.w, fr.h, seed, 0.8);
  if (polygon.length < 3) throw new Error('누른 곳에서 개체를 찾지 못했습니다. 개체 안쪽을 눌러 보세요.');
  post({ id: req.id, type: 'segment', polygon, score: r.scores[k], area: r.areas[k] / (fr.w * fr.h), ms: Math.round(performance.now() - t0), size: { w: fr.w, h: fr.h } });
}

async function track(req: Extract<VisionRequest, { op: 'track' }>) {
  const t0 = performance.now();
  const frames = [...new Set(req.frames)].sort((a, b) => a - b);
  const want = new Set(frames);
  const { aw, ah } = await analysisSize(req);
  let poly = req.polygon.map((p) => ({ x: p.x * aw, y: p.y * ah }));
  let total: Affine = IDENTITY;
  let prev: Pyramid | null = null;
  let lost = 0;
  const out = new Map<number, Affine>();
  await scanFrames(req, frames[0], frames[frames.length - 1], () => false, (f, cur) => {
    check(req.id);
    if (prev) {
      const r = frameMotion(prev, cur, { region: rasterPolygon(poly, aw, ah) });
      if (r) { total = compose(r.m, total); poly = poly.map((p) => applyAffine(r.m, p)); } else lost++;
    }
    prev = cur;
    if (want.has(f)) out.set(f, total);
  }, (p) => post({ id: req.id, type: 'progress', stage: 'scan', p }));
  // 분석 화소 → 원본 비율 좌표로 바꾸기 쉽게 "원본 비율 × 분석 크기" 그대로 둔다(창에서 원본 크기로 맞춘다)
  const got = frames.filter((f) => out.has(f));
  post({ id: req.id, type: 'track', frames: got, transforms: got.map((f) => toUnit(out.get(f)!, aw, ah)), lost, ms: Math.round(performance.now() - t0) });
}

/** 분석 화소 변환 → 원본 비율 기준(가로 1 = 원본 너비)의 "정사각 화소" 변환: 가로 aw로 나눠 맞춘다 */
function toUnit(m: Affine, aw: number, _ah: number): Affine {
  void _ah;
  return [m[0], m[1], m[2] / aw, m[3], m[4], m[5] / aw];
}

async function stab(req: Extract<VisionRequest, { op: 'stabilize' }>) {
  const t0 = performance.now();
  const { aw, ah } = await analysisSize(req);
  const motions: Affine[] = [];
  let prev: Pyramid | null = null;
  await scanFrames(req, req.from, req.to, () => false, (_f, cur) => {
    check(req.id);
    if (!prev) motions.push(IDENTITY);
    else {
      const r = frameMotion(prev, cur);
      motions.push(r ? centerAffine(r.m, aw, ah) : IDENTITY);
    }
    prev = cur;
  }, (p) => post({ id: req.id, type: 'progress', stage: 'scan', p }));
  if (motions.length < 2) throw new Error('보정할 프레임이 모자랍니다.');
  const r = stabilize(motions, aw, ah, { smooth: req.smooth, mode: req.mode, maxZoom: req.maxZoom });
  post({ id: req.id, type: 'stabilize', from: req.from, corr: r.corr, zoom: r.zoom, aw, ah, ms: Math.round(performance.now() - t0) });
}

/**
 * 두드러진 개체(배경이 아닌 것)의 다각형(그림 화소)을 고른다. 가운데부터 눌러 보고, 받은 후보를 "본 곳"으로 칠한 뒤
 * 남은 곳 중 가장 깊은 점을 다음에 누른다(최대 16번).
 */
async function findSalient(id: number, sam: Sam, e: Embed): Promise<Pt[]> {
  let best: { poly: Pt[]; v: number } | null = null;
  const seen = new Uint8Array(e.w * e.h);
  let gp: Pt | null = { x: e.w / 2, y: e.h / 2 };
  for (let n = 0; n < 16 && gp; n++) {
    check(id);
    const r = await decode(sam, e, [{ ...gp, label: 1 }]);
    const k = chooseCandidate(r.scores, r.areas, e.w * e.h, 'whole');
    const mk = r.masks[k];
    for (let i = 0; i < mk.length; i++) if (mk[i]) seen[i] = 1;
    // 빈 후보여도 같은 곳을 다시 누르지 않게 그 둘레를 본 곳으로
    const rr = Math.max(8, Math.round(e.w / 48));
    for (let y = Math.max(0, gp.y - rr); y < Math.min(e.h, gp.y + rr); y++) for (let x = Math.max(0, gp.x - rr); x < Math.min(e.w, gp.x + rr); x++) seen[Math.floor(y) * e.w + Math.floor(x)] = 1;
    const v = salience({ mask: mk, w: e.w, h: e.h, score: r.scores[k] });
    if (v > 0 && (!best || v > best.v)) {
      const np = maskToPolygon(mk, e.w, e.h, gp, 1.2);
      if (np.length >= 3) best = { poly: np.map((p) => ({ x: p.x * e.w, y: p.y * e.h })), v };
    }
    gp = nextProbe(seen, e.w, e.h);
  }
  if (!best) throw new Error('두드러진 개체를 찾지 못했습니다. 먼저 "✦ 개체"로 인물을 눌러 고른 뒤 배경 제거를 누르세요.');
  return best.poly;
}

async function removeBg(req: Extract<VisionRequest, { op: 'removeBg' }>) {
  const t0 = performance.now();
  if (req.kind === 'image') {
    const sam = await loadSam(req.id, req.location);
    const fr = await readFrame(req, 0);
    post({ id: req.id, type: 'progress', stage: 'embed', p: 0 });
    const e = await embed(sam, `${req.key}:0`, fr.rgba, fr.w, fr.h);
    const poly = resamplePolygon(await findSalient(req.id, sam, e), 64).map((p) => ({ x: Math.round((p.x / fr.w) * 10000) / 10000, y: Math.round((p.y / fr.h) * 10000) / 10000 }));
    post({ id: req.id, type: 'removeBg', frames: [0], polygons: [poly], refined: 1, ms: Math.round(performance.now() - t0) });
    return;
  }
  const frames = [...new Set(req.frames)].sort((a, b) => a - b);
  const want = new Set(frames);
  const sam = await loadSam(req.id, req.location);
  const { aw, ah } = await analysisSize(req);
  const N = 64;
  let poly: Pt[] = []; // 분석 화소
  let prev: Pyramid | null = null;
  let since = 0, refined = 0;
  const out = new Map<number, Pt[]>();
  const first = frames[0];
  const toA = (p: Pt) => ({ x: p.x * aw, y: p.y * ah });
  await scanFrames(req, first, frames[frames.length - 1], (f) => f === first || (f - first) % req.interval === 0, async (f, cur, big) => {
    check(req.id);
    if (prev && poly.length) {
      const r = frameMotion(prev, cur, { region: rasterPolygon(poly, aw, ah) });
      if (r) poly = poly.map((p) => applyAffine(r.m, p));
    }
    prev = cur;
    since++;
    if (big && (f === first || since >= req.interval)) {
      since = 0;
      post({ id: req.id, type: 'progress', stage: 'refine', p: (f - first) / Math.max(1, frames[frames.length - 1] - first), note: `모양 맞추기 ${refined + 1}` });
      const e = await embed(sam, `${req.key}:${f}`, big.rgba, big.w, big.h);
      check(req.id);
      let pts: VisionPoint[];
      if (f === first && !req.polygon?.length && !req.points?.length) {
        poly = (await findSalient(req.id, sam, e)).map((p) => ({ x: (p.x / big.w) * aw, y: (p.y / big.h) * ah }));
        refined++;
        pts = [];
      } else if (f === first && !req.polygon?.length) pts = req.points!.map((p) => ({ x: p.x * big.w, y: p.y * big.h, label: p.label }));
      else {
        if (f === first) poly = req.polygon!.map(toA);
        pts = interiorPoints(poly, aw, ah).map((p) => ({ x: (p.x / aw) * big.w, y: (p.y / ah) * big.h, label: 1 as const }));
      }
      if (pts.length) {
        const r = await decode(sam, e, pts);
        let k: number;
        if (f === first && !req.polygon?.length) k = chooseCandidate(r.scores, r.areas, big.w * big.h, 'whole'); // 사용자가 누른 점
        else {
          // 추적으로 예상한 모양과 가장 많이 겹치는 후보
          const pred = rasterPolygon(poly.map((p) => ({ x: (p.x / aw) * big.w, y: (p.y / ah) * big.h })), big.w, big.h);
          const ious = r.masks.map((m) => iou(m, pred));
          k = ious.indexOf(Math.max(...ious));
          if (ious[k] < 0.5) k = -1;
        }
        if (k >= 0) {
          const seed = pts[0];
          const np = maskToPolygon(r.masks[k], big.w, big.h, seed, 1.2).map(toA);
          if (np.length >= 3) { poly = np; refined++; }
        }
      }
    }
    if (want.has(f) && poly.length >= 3) out.set(f, resamplePolygon(poly, N).map((p) => ({ x: Math.round((p.x / aw) * 10000) / 10000, y: Math.round((p.y / ah) * 10000) / 10000 })));
  }, (p) => post({ id: req.id, type: 'progress', stage: 'scan', p }));
  if (!out.size) throw new Error('개체를 찾지 못했습니다.');
  const got = frames.filter((f) => out.has(f));
  post({ id: req.id, type: 'removeBg', frames: got, polygons: got.map((f) => out.get(f)!), refined, ms: Math.round(performance.now() - t0) });
}

self.onmessage = async (e: MessageEvent<VisionRequest>) => {
  const req = e.data;
  if (req.op === 'cancel') { cancelled.add(req.id); return; }
  try {
    if (req.op === 'segment') await segment(req);
    else if (req.op === 'track') await track(req);
    else if (req.op === 'stabilize') await stab(req);
    else if (req.op === 'removeBg') await removeBg(req);
  } catch (err) {
    post({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) });
  } finally {
    cancelled.delete(req.id);
  }
};
