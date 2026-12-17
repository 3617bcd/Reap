'use client';
import { useState } from 'react';
import { Dialog } from './Dialog';
import { useApp } from './appStore';
import type { Prefs } from '@/workspace/prefs';
import { SEQUENCE_PRESETS } from '@/model/commands';
import { ASR_MODELS, SAM_MODEL } from '@/ai/models';

const TABS = [
  ['general', '일반'], ['appearance', '모양'], ['autosave', '자동 저장'], ['audio', '오디오'],
  ['playback', '재생'], ['timeline', '타임라인'], ['trim', '트림'], ['transcription', '전사'], ['ai', 'AI 연결'], ['models', 'AI 모델'],
] as const;

/** K4 환경설정. 재생·트림·전사 값은 해당 마일스톤에서 읽어 쓴다. */
export function PrefsDialog() {
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>(() => {
    const want = useApp.getState().prefsTab;
    if (want) useApp.getState().set({ prefsTab: null });
    return (TABS.find(([id]) => id === want)?.[0] ?? 'general');
  });
  const upd = <K extends keyof Prefs>(k: K, patch: Partial<Prefs[K]>) => setPrefs({ ...prefs, [k]: { ...prefs[k], ...patch } });
  const num = (v: string, min: number, max: number) => Math.min(max, Math.max(min, Number(v) || min));

  return (
    <Dialog title="환경설정" width={640}>
      <div className="prefs">
        <nav>
          {TABS.map(([id, label]) => (
            <button key={id} data-testid={`prefs-tab-${id}`} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>
          ))}
        </nav>
        <section>
          {tab === 'general' && (
            <>
              <Check label="시작할 때 마지막 프로젝트 열기" v={prefs.general.openLastProject} on={(v) => upd('general', { openLastProject: v })} />
              <Check label="처음 실행 때 둘러보기 보이기" v={prefs.general.showTourOnFirstRun} on={(v) => upd('general', { showTourOnFirstRun: v })} />
            </>
          )}
          {tab === 'appearance' && (
            <>
              <label className="field"><span>밝기</span>
                <select data-testid="pref-theme" value={prefs.appearance.theme} onChange={(e) => upd('appearance', { theme: e.target.value as 'dark' | 'light' })}>
                  <option value="dark">어둡게</option><option value="light">밝게</option>
                </select>
              </label>
              <label className="field"><span>화면 글자 크기 (%)</span>
                <input type="number" min={80} max={140} step={10} value={prefs.appearance.uiScale} onChange={(e) => upd('appearance', { uiScale: num(e.target.value, 80, 140) })} />
              </label>
            </>
          )}
          {tab === 'autosave' && (
            <>
              <Check label="자동 저장 켜기" v={prefs.autosave.enabled} on={(v) => upd('autosave', { enabled: v })} />
              <label className="field"><span>버전 저장 주기 (분)</span>
                <input data-testid="pref-autosave-interval" type="number" min={1} max={120} value={prefs.autosave.intervalMin} onChange={(e) => upd('autosave', { intervalMin: num(e.target.value, 1, 120) })} />
              </label>
              <label className="field"><span>보관할 버전 수</span>
                <input type="number" min={1} max={200} value={prefs.autosave.maxVersions} onChange={(e) => upd('autosave', { maxVersions: num(e.target.value, 1, 200) })} />
              </label>
              <p className="muted">변경 내용은 바로 저장되고, 버전은 위 주기마다 따로 남습니다.</p>
            </>
          )}
          {tab === 'audio' && (
            <label className="field"><span>기본 샘플레이트</span>
              <select value={prefs.audio.sampleRate} onChange={(e) => upd('audio', { sampleRate: Number(e.target.value) as 44100 | 48000 })}>
                <option value={48000}>48,000 Hz</option><option value={44100}>44,100 Hz</option>
              </select>
            </label>
          )}
          {tab === 'playback' && (
            <>
              <label className="field"><span>앞 여유 (프레임)</span><input type="number" min={0} max={600} value={prefs.playback.prerollFrames} onChange={(e) => upd('playback', { prerollFrames: num(e.target.value, 0, 600) })} /></label>
              <label className="field"><span>뒤 여유 (프레임)</span><input type="number" min={0} max={600} value={prefs.playback.postrollFrames} onChange={(e) => upd('playback', { postrollFrames: num(e.target.value, 0, 600) })} /></label>
            </>
          )}
          {tab === 'timeline' && (
            <>
              <label className="field"><span>새 시퀀스 기본값</span>
                <select value={prefs.timeline.defaultPreset} onChange={(e) => upd('timeline', { defaultPreset: e.target.value as Prefs['timeline']['defaultPreset'] })}>
                  {Object.entries(SEQUENCE_PRESETS).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
                </select>
              </label>
              <Check label="타임코드 표시" v={prefs.timeline.showTimecode} on={(v) => upd('timeline', { showTimecode: v })} />
              <Check id="pref-auto-tracks" label="클립을 넣을 때 트랙이 모자라면 자동으로 만들기" v={prefs.timeline.autoCreateTracks} on={(v) => upd('timeline', { autoCreateTracks: v })} />
            </>
          )}
          {tab === 'trim' && (
            <>
              <label className="field"><span>작은 트림 (프레임)</span><input type="number" min={1} max={100} value={prefs.trim.smallStep} onChange={(e) => upd('trim', { smallStep: num(e.target.value, 1, 100) })} /></label>
              <label className="field"><span>큰 트림 (프레임)</span><input type="number" min={1} max={100} value={prefs.trim.largeStep} onChange={(e) => upd('trim', { largeStep: num(e.target.value, 1, 100) })} /></label>
            </>
          )}
          {tab === 'transcription' && (
            <>
              <label className="field"><span>전사 언어</span>
                <select data-testid="prefs-tr-lang" value={prefs.transcription.language} onChange={(e) => upd('transcription', { language: e.target.value as Prefs['transcription']['language'] })}>
                  <option value="ko">한국어</option><option value="en">영어</option><option value="ja">일본어</option><option value="zh">중국어</option>
                </select>
              </label>
              <label className="field"><span>전사 모델(이 컴퓨터에서 실행)</span>
                <select data-testid="prefs-tr-model" value={prefs.transcription.model} onChange={(e) => upd('transcription', { model: e.target.value as Prefs['transcription']['model'] })}>
                  {ASR_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label} · {m.sizeMb} MB</option>)}
                </select>
              </label>
              <label className="field"><span>화자 수</span>
                <select data-testid="prefs-tr-speakers" value={prefs.transcription.speakers} onChange={(e) => upd('transcription', { speakers: Number(e.target.value) })}>
                  <option value={0}>자동</option>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}명</option>)}
                </select>
              </label>
              <Check id="prefs-tr-auto" label="가져올 때 자동으로 전사" v={prefs.transcription.autoOnImport} on={(v) => upd('transcription', { autoOnImport: v })} />
              <p className="muted small">모델 파일은 처음 한 번 프로젝트 폴더에서 <code>npm run models</code>로 받습니다. 소리는 밖으로 보내지 않습니다.</p>
            </>
          )}
          {tab === 'ai' && (
            <>
              <h4>번역·어시스턴트 (Anthropic)</h4>
              <p className="muted small">자막 번역과 Claude 어시스턴트가 씁니다. 키를 넣었을 때만 켜지고, 키는 이 브라우저에만 저장합니다.</p>
              <label className="field"><span>제공자</span><select value={prefs.ai.provider} disabled><option value="anthropic">Anthropic (Claude)</option></select></label>
              <label className="field"><span>API 키</span><input data-testid="prefs-ai-key" type="password" autoComplete="off" value={prefs.ai.apiKey} onChange={(e) => upd('ai', { apiKey: e.target.value.trim() })} /></label>
              <label className="field"><span>모델</span><input data-testid="prefs-ai-model" value={prefs.ai.model} onChange={(e) => upd('ai', { model: e.target.value.trim() })} /></label>
              <label className="field"><span>어시스턴트 계획</span>
                <select data-testid="prefs-asst-engine" value={prefs.ai.assistant} onChange={(e) => upd('ai', { assistant: e.target.value as Prefs['ai']['assistant'] })}>
                  <option value="local">이 컴퓨터(정해진 말만, 키 없음)</option>
                  <option value="claude">Claude(자유롭게 말하기, 키 필요)</option>
                </select>
              </label>
              <h4>생성 (영상·이미지·효과음·음악)</h4>
              <p className="muted small">생성은 외부 API를 씁니다(키가 있을 때만). 비용은 아래 단가로 어림해 보내기 전에 보이고, 1회 상한을 넘으면 보내지 않습니다. 단가는 제공자 요금표를 보고 고치세요.</p>
              <label className="field"><span>Google API 키 (Veo·Gemini 이미지)</span><input data-testid="prefs-gen-google" type="password" autoComplete="off" value={prefs.gen.googleKey} onChange={(e) => upd('gen', { googleKey: e.target.value.trim() })} /></label>
              <label className="field"><span>ElevenLabs API 키 (효과음·음악)</span><input data-testid="prefs-gen-eleven" type="password" autoComplete="off" value={prefs.gen.elevenKey} onChange={(e) => upd('gen', { elevenKey: e.target.value.trim() })} /></label>
              <label className="field"><span>영상 모델</span><input data-testid="prefs-gen-video-model" value={prefs.gen.videoModel} onChange={(e) => upd('gen', { videoModel: e.target.value.trim() })} /></label>
              <label className="field" title="gemini-3.1-flash-image(기본, 빠름) 또는 gemini-3-pro-image(고품질·글자·인물 유지)"><span>이미지 모델</span><input data-testid="prefs-gen-image-model" value={prefs.gen.imageModel} onChange={(e) => upd('gen', { imageModel: e.target.value.trim() })} /></label>
              <label className="field"><span>효과음 모델</span><input value={prefs.gen.sfxModel} onChange={(e) => upd('gen', { sfxModel: e.target.value.trim() })} /></label>
              <label className="field"><span>음악 모델</span><input value={prefs.gen.musicModel} onChange={(e) => upd('gen', { musicModel: e.target.value.trim() })} /></label>
              <div className="row gap wrap">
                <Price label="영상 $/초" v={prefs.gen.videoPerSec} on={(v) => upd('gen', { videoPerSec: v })} />
                <Price label="이미지 $/장" v={prefs.gen.imageEach} on={(v) => upd('gen', { imageEach: v })} />
                <Price label="효과음 $/초" v={prefs.gen.sfxPerSec} on={(v) => upd('gen', { sfxPerSec: v })} />
                <Price label="음악 $/초" v={prefs.gen.musicPerSec} on={(v) => upd('gen', { musicPerSec: v })} />
                <Price id="prefs-gen-cap" label="1회 상한 $" v={prefs.gen.capUsd} on={(v) => upd('gen', { capUsd: v })} />
              </div>
            </>
          )}
          {tab === 'models' && <ModelsTab location={prefs.models.location} onLocation={(v) => upd('models', { location: v })} />}
        </section>
      </div>
    </Dialog>
  );
}

function Price({ label, v, on, id }: { label: string; v: number; on: (v: number) => void; id?: string }) {
  return (
    <label className="field inline"><span>{label}</span><input data-testid={id} type="number" min={0} step={0.01} value={v} onChange={(e) => on(Math.max(0, Number(e.target.value) || 0))} style={{ width: 80 }} /></label>
  );
}

/** J5 로컬 모델: 파일 위치 고르기, 모델마다 있는지 확인, 브라우저 저장소 비우기 */
function ModelsTab({ location, onLocation }: { location: Prefs['models']['location']; onLocation: (v: Prefs['models']['location']) => void }) {
  const [state, setState] = useState<Record<string, string>>({});
  const [cache, setCache] = useState<string | null>(null);
  const check = async () => {
    const out: Record<string, string> = {};
    for (const m of [...ASR_MODELS, SAM_MODEL]) {
      const r = await fetch(`/models/${m.repo}/config.json`, { method: 'HEAD' }).catch(() => null);
      out[m.id] = r?.ok ? '앱 폴더에 있음' : '앱 폴더에 없음';
    }
    let bytes = 0;
    try {
      if ('caches' in window) for (const k of await caches.keys()) if (k.includes('transformers')) { const c = await caches.open(k); for (const req of await c.keys()) { const res = await c.match(req); bytes += Number(res?.headers.get('content-length') ?? 0); } }
    } catch { /* 저장소를 못 쓰는 환경 */ }
    setState(out);
    setCache(`${(bytes / 1e6).toFixed(0)} MB`);
  };
  const clear = async () => {
    try { if ('caches' in window) for (const k of await caches.keys()) if (k.includes('transformers')) await caches.delete(k); } catch { /* 무시 */ }
    await check();
  };
  return (
    <>
      <p className="muted small">전사·개체 분할 같은 로컬 AI는 이 컴퓨터에서 돌고 소리·화면을 밖으로 보내지 않습니다. 모델 파일을 어디서 읽을지 고릅니다.</p>
      <label className="field"><span>모델 파일 위치</span>
        <select data-testid="prefs-model-location" value={location} onChange={(e) => onLocation(e.target.value as Prefs['models']['location'])}>
          <option value="app">앱 폴더(models/, npm run models로 받아 둠)</option>
          <option value="browser">브라우저 저장소(처음 쓸 때 인터넷에서 받음)</option>
        </select>
      </label>
      <table className="small" data-testid="prefs-model-table">
        <thead><tr><th>작업</th><th>모델</th><th>크기</th><th>상태</th></tr></thead>
        <tbody>
          {ASR_MODELS.map((m) => <tr key={m.id}><td>전사</td><td>{m.label}</td><td>{m.sizeMb} MB</td><td data-testid={`model-state-${m.id}`}>{state[m.id] ?? '-'}</td></tr>)}
          <tr><td>개체 마스크·배경 제거</td><td>{SAM_MODEL.label}</td><td>{SAM_MODEL.sizeMb} MB</td><td data-testid="model-state-sam">{state.sam ?? '-'}</td></tr>
          <tr><td>마스크 추적·손떨림 보정</td><td>점 추적(모델 없음)</td><td>0</td><td>항상 사용 가능</td></tr>
          <tr><td>장면 전환·화면 분석</td><td>규칙(모델 없음)</td><td>0</td><td>항상 사용 가능</td></tr>
          <tr><td>음성 향상</td><td>스펙트럼 잡음 줄이기(모델 없음)</td><td>0</td><td>항상 사용 가능</td></tr>
          <tr><td>어시스턴트</td><td>규칙 또는 Claude</td><td>0</td><td>AI 연결 탭에서 고름</td></tr>
        </tbody>
      </table>
      <div className="row gap">
        <button data-testid="prefs-model-check" onClick={() => void check()}>상태 확인</button>
        <button onClick={() => void clear()}>브라우저 저장소의 모델 지우기</button>
        {cache && <span className="muted small" data-testid="prefs-model-cache">브라우저 저장소: {cache}</span>}
      </div>
    </>
  );
}

function Check({ label, v, on, id }: { label: string; v: boolean; on: (v: boolean) => void; id?: string }) {
  return (
    <label className="check"><input data-testid={id} type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} /> {label}</label>
  );
}
