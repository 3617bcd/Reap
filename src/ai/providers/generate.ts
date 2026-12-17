/**
 * J1·J2·J4·F9 생성 제공자 계층(OD-3: 생성은 API, 키가 있을 때만). 제공자는 갈아 끼울 수 있다(캡슐 P4).
 * 모든 제공자는 같은 흐름: 요청 → (작업 이름) → 상태 확인 → 결과 파일. 결과에는 대표 그림을 붙일 수 있다.
 * 비용은 호출 전에 설정의 단가로 어림하고, 1회 상한을 넘으면 보내지 않는다.
 */

export type GenKind = 'video' | 'image' | 'sfx' | 'music';
export const GEN_KIND_LABEL: Record<GenKind, string> = { video: '영상', image: '이미지', sfx: '효과음', music: '음악' };

export interface GenRequest {
  kind: GenKind;
  prompt: string;
  /** 영상·소리 길이(초) */
  seconds?: number;
  aspect?: '16:9' | '9:16' | '1:1';
  /** 영상: 첫 프레임(J1 늘리기는 클립 마지막 프레임) PNG */
  firstFrame?: Blob;
  /** 이미지: 참고 그림(인물·사물·화풍 맞추기, 고칠 그림은 맨 앞). 14장까지 */
  refs?: Blob[];
  /** 이미지 해상도(기본 1K) */
  size?: ImageSize;
}

export type ImageSize = '1K' | '2K' | '4K';
export const IMAGE_SIZES: ImageSize[] = ['1K', '2K', '4K'];
/** 1K 값 대비 값 비율(Gemini 3.1 Flash Image 표: 0.067 · 0.101 · 0.151) */
const SIZE_PRICE: Record<ImageSize, number> = { '1K': 1, '2K': 1.5, '4K': 2.25 };
export const MAX_IMAGE_REFS = 14;
export const DEFAULT_IMAGE_MODEL = 'gemini-3.1-flash-image';

export interface GenKeys { google: string; elevenlabs: string }
export interface GenModels { video: string; image: string; sfx: string; music: string }
export interface GenPrices { videoPerSec: number; imageEach: number; sfxPerSec: number; musicPerSec: number }

export interface GenConfig {
  keys: GenKeys;
  models: GenModels;
  prices: GenPrices;
  /** 1회 비용 상한(USD) */
  capUsd: number;
  /** 종류별 제공자 id */
  providers: Record<GenKind, string>;
  /** 상태 확인 간격(ms) */
  pollMs?: number;
}

export interface GenResult { blob: Blob; ext: string; seconds?: number; model: string }
export type GenStatus = (note: string, p?: number) => void;

export interface GenProvider {
  id: string;
  label: string;
  keyName: keyof GenKeys;
  kinds: GenKind[];
  /** 이 제공자가 실제로 만드는 길이(초): 영상은 4·6·8초 중 요청 이상 가장 짧은 것 */
  actualSeconds(req: GenRequest): number | undefined;
  run(req: GenRequest, cfg: GenConfig, onStatus: GenStatus, signal?: AbortSignal): Promise<GenResult>;
}

export const GOOGLE_BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const ELEVEN_BASE = 'https://api.elevenlabs.io/v1';

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  const t = setTimeout(res, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); rej(new Error('취소했습니다.')); }, { once: true });
});

async function b64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(s: string, type: string): Blob {
  const bin = atob(s);
  const a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return new Blob([a], { type });
}

async function fail(res: Response, what: string): Promise<never> {
  const body = await res.text().catch(() => '');
  throw new Error(`${what} 요청이 실패했습니다(${res.status}). ${body.slice(0, 200)}`);
}

const VEO_SECONDS = [4, 6, 8];

/** Google Gemini API: 영상(Veo, 오래 걸리는 작업) · 이미지(Gemini 이미지 모델, Imagen은 2026-08-17 종료) */
export const googleProvider: GenProvider = {
  id: 'google',
  label: 'Google (Veo · Gemini 이미지)',
  keyName: 'google',
  kinds: ['video', 'image'],
  actualSeconds: (req) => (req.kind === 'video' ? VEO_SECONDS.find((s) => s >= (req.seconds ?? 4)) ?? 8 : undefined),
  async run(req, cfg, onStatus, signal) {
    const key = cfg.keys.google;
    const headers = { 'content-type': 'application/json', 'x-goog-api-key': key };
    if (req.kind === 'image') {
      const model = cfg.models.image;
      if (/^imagen-/i.test(model)) throw new Error(`Imagen은 2026-08-17에 Gemini API에서 종료됐습니다. 환경설정 > AI 연결의 이미지 모델을 ${DEFAULT_IMAGE_MODEL}(또는 gemini-3-pro-image)로 바꾸세요.`);
      const refs = (req.refs ?? []).slice(0, MAX_IMAGE_REFS);
      onStatus(refs.length ? `이미지 만드는 중(참고 그림 ${refs.length}장)` : '이미지 만드는 중');
      const input = [{ type: 'text', text: req.prompt }, ...await Promise.all(refs.map(async (b) => ({ type: 'image', mime_type: b.type || 'image/png', data: await b64(b) })))];
      // Gemini 이미지 모델(Interactions API): 글 + 참고 그림 → 그림 한 장
      const res = await fetch(`${GOOGLE_BASE}/interactions`, {
        method: 'POST', signal, headers,
        body: JSON.stringify({ model, input, response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: req.aspect ?? '16:9', image_size: req.size ?? '1K' } }),
      });
      if (!res.ok) await fail(res, '이미지 생성');
      const j = await res.json() as { output_image?: { data?: string; mime_type?: string }; steps?: { type?: string; content?: { type?: string; data?: string; mime_type?: string }[] }[] };
      const img = j.output_image?.data ? j.output_image
        : (j.steps ?? []).filter((x) => x.type === 'model_output').flatMap((x) => x.content ?? []).find((c) => c.type === 'image' && c.data);
      if (!img?.data) throw new Error('이미지가 오지 않았습니다(안전 필터에 걸렸거나 글만 돌아왔습니다). 설명을 바꿔 다시 해 보세요.');
      const type = img.mime_type ?? 'image/png';
      return { blob: fromB64(img.data, type), ext: type.includes('jpeg') ? 'jpg' : 'png', model };
    }
    // 영상: predictLongRunning → 작업 이름 → 상태 확인 → 파일 주소 내려받기
    const model = cfg.models.video;
    const seconds = this.actualSeconds(req)!;
    const instance: Record<string, unknown> = { prompt: req.prompt };
    if (req.firstFrame) instance.image = { inlineData: { mimeType: 'image/png', data: await b64(req.firstFrame) } };
    onStatus('영상 요청 보내는 중');
    const res = await fetch(`${GOOGLE_BASE}/models/${model}:predictLongRunning`, {
      method: 'POST', signal, headers,
      body: JSON.stringify({ instances: [instance], parameters: { aspectRatio: req.aspect === '9:16' ? '9:16' : '16:9', durationSeconds: String(seconds), resolution: '720p' } }),
    });
    if (!res.ok) await fail(res, '영상 생성');
    const op = await res.json() as { name?: string };
    if (!op.name) throw new Error('작업 이름이 오지 않았습니다.');
    const t0 = Date.now();
    for (let n = 0; ; n++) {
      await sleep(n === 0 ? 0 : cfg.pollMs ?? 10_000, signal);
      const st = await fetch(`${GOOGLE_BASE}/${op.name}`, { signal, headers: { 'x-goog-api-key': key } });
      if (!st.ok) await fail(st, '작업 상태');
      const j = await st.json() as { done?: boolean; error?: { message?: string }; response?: { generateVideoResponse?: { generatedSamples?: { video?: { uri?: string } }[] } } };
      if (j.error) throw new Error(`영상 생성 실패: ${j.error.message ?? ''}`);
      if (j.done) {
        const uri = j.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
        if (!uri) throw new Error('영상 주소가 오지 않았습니다(안전 필터에 걸렸을 수 있습니다).');
        onStatus('영상 받는 중');
        const v = await fetch(uri, { signal, headers: { 'x-goog-api-key': key } });
        if (!v.ok) await fail(v, '영상 받기');
        return { blob: new Blob([await v.arrayBuffer()], { type: 'video/mp4' }), ext: 'mp4', seconds, model };
      }
      onStatus(`영상 만드는 중 (${Math.round((Date.now() - t0) / 1000)}초)`);
    }
  },
};

/** ElevenLabs: 효과음(sound-generation) · 음악(music) */
export const elevenProvider: GenProvider = {
  id: 'elevenlabs',
  label: 'ElevenLabs (효과음 · 음악)',
  keyName: 'elevenlabs',
  kinds: ['sfx', 'music'],
  actualSeconds: (req) => (req.kind === 'sfx' ? Math.min(30, Math.max(0.5, req.seconds ?? 5)) : Math.min(300, Math.max(10, req.seconds ?? 30))),
  async run(req, cfg, onStatus, signal) {
    const headers = { 'content-type': 'application/json', 'xi-api-key': cfg.keys.elevenlabs, accept: 'audio/mpeg' };
    const seconds = this.actualSeconds(req)!;
    onStatus(req.kind === 'sfx' ? '효과음 만드는 중' : '음악 만드는 중');
    const res = req.kind === 'sfx'
      ? await fetch(`${ELEVEN_BASE}/sound-generation`, { method: 'POST', signal, headers, body: JSON.stringify({ text: req.prompt, duration_seconds: seconds, model_id: cfg.models.sfx }) })
      : await fetch(`${ELEVEN_BASE}/music`, { method: 'POST', signal, headers, body: JSON.stringify({ prompt: req.prompt, music_length_ms: Math.round(seconds * 1000), model_id: cfg.models.music }) });
    if (!res.ok) await fail(res, req.kind === 'sfx' ? '효과음 생성' : '음악 생성');
    return { blob: new Blob([await res.arrayBuffer()], { type: 'audio/mpeg' }), ext: 'mp3', seconds, model: req.kind === 'sfx' ? cfg.models.sfx : cfg.models.music };
  },
};

export const GEN_PROVIDERS: GenProvider[] = [googleProvider, elevenProvider];
export const providerFor = (cfg: GenConfig, kind: GenKind) => GEN_PROVIDERS.find((p) => p.id === cfg.providers[kind] && p.kinds.includes(kind)) ?? GEN_PROVIDERS.find((p) => p.kinds.includes(kind))!;

/** 이 종류를 쓸 수 있는가(키). 없으면 안내 글 */
export function genReady(cfg: GenConfig, kind: GenKind): { ok: boolean; why?: string } {
  const p = providerFor(cfg, kind);
  if (!cfg.keys[p.keyName]) return { ok: false, why: `${GEN_KIND_LABEL[kind]} 생성은 ${p.label} API 키가 있어야 켜집니다. 환경설정 > AI 연결에서 넣으세요.` };
  return { ok: true };
}

/** 호출 전 비용 어림(USD). 단가는 설정에서 고친다 */
export function estimateCost(cfg: GenConfig, req: GenRequest): { usd: number; seconds?: number; over: boolean } {
  const p = providerFor(cfg, req.kind);
  const s = p.actualSeconds(req);
  const usd = req.kind === 'image' ? cfg.prices.imageEach * SIZE_PRICE[req.size ?? '1K']
    : req.kind === 'video' ? (s ?? 0) * cfg.prices.videoPerSec
      : req.kind === 'sfx' ? (s ?? 0) * cfg.prices.sfxPerSec
        : (s ?? 0) * cfg.prices.musicPerSec;
  const r = Math.round(usd * 1000) / 1000;
  return { usd: r, seconds: s, over: r > cfg.capUsd };
}

/** 제공자 실행(키·상한 확인 포함) */
export async function runGeneration(cfg: GenConfig, req: GenRequest, onStatus: GenStatus, signal?: AbortSignal): Promise<GenResult & { provider: string }> {
  if (!req.prompt.trim()) throw new Error('무엇을 만들지 글로 적어 주세요.');
  const ready = genReady(cfg, req.kind);
  if (!ready.ok) throw new Error(ready.why);
  const est = estimateCost(cfg, req);
  if (est.over) throw new Error(`예상 비용 $${est.usd.toFixed(2)}이 1회 상한 $${cfg.capUsd.toFixed(2)}을 넘습니다. 길이를 줄이거나 환경설정에서 상한을 고치세요.`);
  const p = providerFor(cfg, req.kind);
  const r = await p.run(req, cfg, onStatus, signal);
  return { ...r, provider: p.id };
}

/**
 * J4 스티커: 가장자리와 이어진 바탕색(네 귀퉁이 색과 비슷한 화소)을 투명하게. 가장자리는 1화소 부드럽게.
 * rgba를 제자리에서 바꾸고 지운 화소 비율을 돌려준다.
 */
export function cutBackground(rgba: Uint8ClampedArray, w: number, h: number, tol = 40): number {
  const corners = [0, w - 1, (h - 1) * w, h * w - 1].map((i) => [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]);
  const near = (i: number) => corners.some((c) => Math.abs(rgba[i * 4] - c[0]) + Math.abs(rgba[i * 4 + 1] - c[1]) + Math.abs(rgba[i * 4 + 2] - c[2]) <= tol);
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let x = 0; x < w; x++) { stack.push(x, (h - 1) * w + x); }
  for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
  let cleared = 0;
  while (stack.length) {
    const i = stack.pop()!;
    if (seen[i]) continue;
    seen[i] = 1;
    if (!near(i)) continue;
    rgba[i * 4 + 3] = 0;
    cleared++;
    const x = i % w, y = (i / w) | 0;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (y > 0) stack.push(i - w);
    if (y < h - 1) stack.push(i + w);
  }
  // 남은 화소 중 지운 곳과 맞닿은 가장자리는 반투명
  for (let i = 0; i < w * h; i++) {
    if (rgba[i * 4 + 3] === 0) continue;
    const x = i % w, y = (i / w) | 0;
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    if (nb.some((j) => j >= 0 && rgba[j * 4 + 3] === 0 && seen[j])) rgba[i * 4 + 3] = 160;
  }
  return cleared / (w * h);
}
