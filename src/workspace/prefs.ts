export interface Prefs {
  general: { openLastProject: boolean; showTourOnFirstRun: boolean };
  appearance: { theme: 'dark' | 'light'; uiScale: number };
  autosave: { enabled: boolean; intervalMin: number; maxVersions: number };
  audio: { sampleRate: 44100 | 48000 };
  playback: { prerollFrames: number; postrollFrames: number };
  timeline: { defaultPreset: '1080p30' | '1080p24' | 'vertical'; showTimecode: boolean; autoCreateTracks: boolean };
  trim: { smallStep: number; largeStep: number };
  /** C1 전사: 언어·모델(base·small)·가져올 때 자동 전사·화자 수(0 = 자동) */
  transcription: { language: 'ko' | 'en' | 'ja' | 'zh'; model: 'base' | 'small'; autoOnImport: boolean; speakers: number };
  /** C6 번역 등 API 기능(OD-3: 키가 있을 때만 켠다). 키는 이 브라우저에만 저장한다 */
  ai: { provider: 'anthropic'; apiKey: string; model: string; assistant: 'local' | 'claude' };
  /**
   * J1·J2·J4·F9 생성(OD-3: API, 키가 있을 때만). 키는 이 브라우저에만 저장한다.
   * 단가는 호출 전 비용 어림에만 쓴다(제공자 요금표를 보고 고친다). capUsd = 1회 상한
   */
  gen: {
    googleKey: string; elevenKey: string;
    videoModel: string; imageModel: string; sfxModel: string; musicModel: string;
    videoPerSec: number; imageEach: number; sfxPerSec: number; musicPerSec: number; capUsd: number;
  };
  /** J5 로컬 모델 파일 위치: app = 프로젝트 models/ 폴더(npm run models), browser = 처음 쓸 때 인터넷에서 받아 브라우저 저장소에 */
  models: { location: 'app' | 'browser' };
  media: { useProxies: boolean; autoProxy: boolean };
  /** H5 내보낸 MP4에 출처 정보(C2PA) 넣기 기본값과 작성자 이름 */
  provenance: { enabled: boolean; author: string };
}

export const defaultPrefs = (): Prefs => ({
  general: { openLastProject: true, showTourOnFirstRun: true },
  appearance: { theme: 'dark', uiScale: 100 },
  autosave: { enabled: true, intervalMin: 5, maxVersions: 20 },
  audio: { sampleRate: 48000 },
  playback: { prerollFrames: 60, postrollFrames: 60 },
  timeline: { defaultPreset: '1080p30', showTimecode: true, autoCreateTracks: true },
  trim: { smallStep: 1, largeStep: 5 },
  transcription: { language: 'ko', model: 'base', autoOnImport: false, speakers: 0 },
  ai: { provider: 'anthropic', apiKey: '', model: 'claude-haiku-5-5', assistant: 'local' },
  gen: {
    googleKey: '', elevenKey: '',
    videoModel: 'veo-3.1-fast-generate-preview', imageModel: 'gemini-3.1-flash-image', sfxModel: 'eleven_text_to_sound_v2', musicModel: 'music_v1',
    videoPerSec: 0.15, imageEach: 0.067, sfxPerSec: 0.01, musicPerSec: 0.01, capUsd: 3,
  },
  models: { location: 'app' },
  media: { useProxies: true, autoProxy: false },
  provenance: { enabled: true, author: '' },
});

/** 저장본에 없는 키는 기본값으로 채운다(버전이 올라가도 깨지지 않게). */
export function mergePrefs(saved: Partial<Prefs> | undefined): Prefs {
  const d = defaultPrefs();
  if (!saved) return d;
  const out = { ...d } as Record<string, unknown>;
  for (const k of Object.keys(d) as (keyof Prefs)[]) out[k] = { ...d[k], ...(saved[k] ?? {}) };
  // Imagen은 2026-08-17에 Gemini API에서 종료: 예전 기본값을 저장한 사람은 새 기본 모델·단가로 옮긴다
  const g = out.gen as Prefs['gen'];
  if (/^imagen-/i.test(g.imageModel)) out.gen = { ...g, imageModel: d.gen.imageModel, imageEach: g.imageEach === 0.02 ? d.gen.imageEach : g.imageEach };
  return out as unknown as Prefs;
}
