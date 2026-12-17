'use client';
/** H2 파일 내보내기 · H4 플랫폼 규격 프리셋 · H6 대기열 등록 */
import { useEffect, useMemo, useState } from 'react';
import { canEncodeVideo } from 'mediabunny';
import { useEditor } from '@/model/store';
import { seqWorkRange } from '@/model/commands';
import { framesToTimecode } from '@/model/time';
import {
  CODECS, CODEC_LABEL, EXPORT_PRESETS, estimateBytes, normalizeSettings, outputFps, settingsFromPreset,
  type ContainerId, type ExportSettings,
} from '@/export/settings';
import { enqueueExport, useQueue } from '@/export/queue';
import { activeSeq } from './editActions';
import { Dialog } from './Dialog';
import { useApp } from './appStore';
import { panelBus } from './panelBus';

const fmtBytes = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}GB` : `${(n / 1e6).toFixed(1)}MB`);

export function ExportDialog() {
  const project = useEditor((s) => s.project);
  const seq = activeSeq();
  const [presetId, setPresetId] = useState('match-high');
  const [st, setSt] = useState<ExportSettings | null>(() => (seq ? settingsFromPreset(EXPORT_PRESETS[0], seq) : null));
  const hasInOut = !!seq && (seq.inFrame !== undefined || seq.outFrame !== undefined);
  const [range, setRange] = useState<'all' | 'inout'>(hasInOut ? 'inout' : 'all');
  const [name, setName] = useState(seq?.name ?? 'export');
  const [dest, setDest] = useState<'download' | 'pick'>('download');
  const [err, setErr] = useState<string | null>(null);
  const [encodable, setEncodable] = useState<boolean | null>(null);
  const canPick = typeof window !== 'undefined' && 'showSaveFilePicker' in window;

  const r = useMemo(() => (seq ? seqWorkRange(seq, range === 'inout') : { from: 0, to: 0 }), [seq, range]);
  useEffect(() => {
    if (!st) return;
    let alive = true;
    setEncodable(null);
    void canEncodeVideo(st.videoCodec, { width: st.width, height: st.height, bitrate: st.videoBitrate }).then((ok) => alive && setEncodable(ok)).catch(() => alive && setEncodable(false));
    return () => { alive = false; };
  }, [st]);

  if (!seq || !st || !project) {
    return <Dialog title="미디어 내보내기"><p className="muted">내보낼 시퀀스를 타임라인에서 여세요.</p></Dialog>;
  }
  const fps = outputFps(seq.fps, st.maxFps);
  const frames = Math.round(((r.to - r.from) * fps) / seq.fps);
  const seconds = frames / fps;
  const aspectDiff = Math.abs(seq.width / seq.height - st.width / st.height) > 1e-3;
  const prov = useApp.getState().prefs.provenance;
  const upd = (p: Partial<ExportSettings>) => { setSt(normalizeSettings({ ...st, ...p })); setPresetId('custom'); };

  const submit = async (start: boolean) => {
    setErr(null);
    let handle: FileSystemFileHandle | undefined;
    if (dest === 'pick') {
      try {
        const ext = st.container === 'webm' ? '.webm' : '.mp4';
        handle = await (window as unknown as { showSaveFilePicker: (o: unknown) => Promise<FileSystemFileHandle> }).showSaveFilePicker({
          suggestedName: `${name}${ext}`,
          types: [{ description: st.container.toUpperCase(), accept: { [st.container === 'webm' ? 'video/webm' : 'video/mp4']: [ext] } }],
        });
      } catch { return; } // 사용자가 닫음
    }
    useQueue.getState().set({ autoStart: start });
    const settings: ExportSettings = { ...st, provenance: st.container === 'mp4' && (st.provenance ?? prov.enabled), author: prov.author };
    const res = enqueueExport({ project, seqId: seq.id, range: r, settings, fileName: name, handle });
    if (typeof res !== 'string') { setErr(res.error); return; }
    useApp.getState().setDialog(null);
    panelBus.open?.('queue');
  };

  return (
    <Dialog title="미디어 내보내기" width={560}>
      <div data-testid="export-dialog">
        <label className="field"><span>프리셋</span>
          <select data-testid="export-preset" value={presetId} onChange={(e) => {
            const p = EXPORT_PRESETS.find((x) => x.id === e.target.value);
            if (p) { setSt(settingsFromPreset(p, seq)); setPresetId(p.id); }
          }}>
            <optgroup label="일반">
              {EXPORT_PRESETS.filter((p) => p.group === 'general').map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </optgroup>
            <optgroup label="플랫폼 규격">
              {EXPORT_PRESETS.filter((p) => p.group === 'social').map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </optgroup>
            {presetId === 'custom' && <option value="custom">사용자 설정</option>}
          </select>
        </label>
        <div className="row gap">
          <label className="field"><span>형식</span>
            <select data-testid="export-container" value={st.container} onChange={(e) => upd({ container: e.target.value as ContainerId })}>
              <option value="mp4">MP4</option><option value="webm">WebM</option>
            </select>
          </label>
          <label className="field"><span>비디오 코덱</span>
            <select data-testid="export-vcodec" value={st.videoCodec} onChange={(e) => upd({ videoCodec: e.target.value as ExportSettings['videoCodec'] })}>
              {CODECS[st.container].video.map((c) => <option key={c} value={c}>{CODEC_LABEL[c]}</option>)}
            </select>
          </label>
          <label className="field"><span>가로</span><input data-testid="export-width" className="num" type="number" value={st.width} onChange={(e) => upd({ width: Number(e.target.value) || st.width })} /></label>
          <label className="field"><span>세로</span><input data-testid="export-height" className="num" type="number" value={st.height} onChange={(e) => upd({ height: Number(e.target.value) || st.height })} /></label>
          <label className="field"><span>비트레이트(Mbps)</span><input data-testid="export-mbps" className="num" type="number" step="0.5" value={st.videoBitrate / 1e6} onChange={(e) => upd({ videoBitrate: Math.max(0.2, Number(e.target.value) || 1) * 1e6 })} /></label>
        </div>
        <div className="row gap">
          {seq.captions?.some((t) => t.visible && t.items.length) && (
            <label className="field inline"><input data-testid="export-captions" type="checkbox" checked={st.captions !== false} onChange={(e) => upd({ captions: e.target.checked })} /><span>자막 화면에 새기기</span></label>
          )}
          {st.container === 'mp4' && (
            <label className="field inline" title="누가·무엇으로·생성형 AI를 썼는지 서명해 파일에 넣습니다(C2PA 공개 규격)">
              <input data-testid="export-provenance" type="checkbox" checked={st.provenance ?? prov.enabled} onChange={(e) => upd({ provenance: e.target.checked })} /><span>출처 정보(C2PA) 넣기</span>
            </label>
          )}
          <label className="field inline"><input data-testid="export-audio" type="checkbox" checked={st.audio} onChange={(e) => upd({ audio: e.target.checked })} /><span>소리 넣기</span></label>
          {st.audio && (
            <label className="field"><span>오디오 코덱</span>
              <select data-testid="export-acodec" value={st.audioCodec} onChange={(e) => upd({ audioCodec: e.target.value as ExportSettings['audioCodec'] })}>
                {CODECS[st.container].audio.map((c) => <option key={c} value={c}>{CODEC_LABEL[c]}</option>)}
              </select>
            </label>
          )}
          {aspectDiff && (
            <label className="field"><span>화면 비율이 다를 때</span>
              <select data-testid="export-fit" value={st.fit} onChange={(e) => upd({ fit: e.target.value as ExportSettings['fit'] })}>
                <option value="fit">맞춤(검은 띠)</option><option value="fill">채움(가장자리 잘림)</option>
              </select>
            </label>
          )}
        </div>
        <div className="row gap">
          <label className="field"><span>구간</span>
            <select data-testid="export-range" value={range} onChange={(e) => setRange(e.target.value as 'all' | 'inout')}>
              <option value="all">시퀀스 전체</option>
              <option value="inout" disabled={!hasInOut}>시퀀스 인·아웃</option>
            </select>
          </label>
          <label className="field grow"><span>파일 이름</span><input data-testid="export-name" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="field"><span>저장</span>
            <select data-testid="export-dest" value={dest} onChange={(e) => setDest(e.target.value as 'download' | 'pick')}>
              <option value="download">끝나면 내려받기</option>
              {canPick && <option value="pick">저장 위치 직접 고르기</option>}
            </select>
          </label>
        </div>
        <p data-testid="export-summary" className="muted" data-frames={frames} data-seconds={seconds} data-fps={fps}>
          {framesToTimecode(r.from, seq.fps)} ~ {framesToTimecode(r.to, seq.fps)} · {frames}프레임({seconds.toFixed(2)}초, {fps}fps) · {st.width}×{st.height} · 예상 {fmtBytes(estimateBytes(st, seconds))}
          {aspectDiff && ` · 시퀀스 ${seq.width}×${seq.height}와 비율이 달라 ${st.fit === 'fit' ? '검은 띠가 생깁니다' : '가장자리가 잘립니다'}`}
        </p>
        <p className="muted">내보내기는 프록시가 아닌 원본 파일을 씁니다. 등록한 뒤에 편집해도 등록 시점의 내용으로 만듭니다.</p>
        {encodable === false && <p className="warn" data-testid="export-unsupported">이 브라우저는 이 크기·코덱 조합을 인코딩하지 못합니다. 크기나 코덱을 바꾸세요.</p>}
        {err && <p className="warn" data-testid="export-error">{err}</p>}
        <div className="actions">
          <button data-testid="export-queue-only" disabled={!frames || encodable === false} onClick={() => void submit(false)}>대기열에만 넣기</button>
          <button className="primary" data-testid="export-start" disabled={!frames || encodable === false} onClick={() => void submit(true)}>내보내기</button>
        </div>
      </div>
    </Dialog>
  );
}
