'use client';
/** P4 (d) 애니메틱 만들기 대화상자와 "고른 샷 바꾸기" 동작(둘 다 어시스턴트 도구를 거쳐 명령 하나로) */
import { useState } from 'react';
import { Dialog } from './Dialog';
import { useApp } from './appStore';
import { useEditor } from '@/model/store';
import { runCalls } from './aiActions';
import { useTimeline } from './timelineStore';
import { announce } from './a11y';

export function AnimaticDialog() {
  const project = useEditor((s) => s.project);
  const selected = useApp((s) => s.selectedAssetIds);
  const images = selected.map((id) => project?.assets.find((a) => a.id === id)).filter((a) => a?.kind === 'image');
  const [seconds, setSeconds] = useState('3');
  const [name, setName] = useState('애니메틱');
  const [captions, setCaptions] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const ok = async () => {
    const sec = Math.max(0.1, Number(seconds) || 3);
    const shots = images.map((a, i) => ({
      asset: a!.id, seconds: sec, name: a!.meta.shot || `샷 ${i + 1}`,
      caption: captions ? a!.meta.description || undefined : undefined, prompt: a!.meta.note || undefined,
    }));
    const r = await runCalls([{ name: 'make_animatic', input: { shots, seconds: sec, name } }], `애니메틱: ${name}`);
    const text = r.outcomes.map((o) => o.summary).join(' ');
    if (r.executed) { announce(text); useApp.getState().setDialog(null); } else setMsg(text || '만들지 못했습니다.');
  };
  return (
    <Dialog title="애니메틱 만들기" width={520}>
      <p className="muted">프로젝트 패널에서 고른 그림(컨셉아트·스토리보드)을 고른 순서대로 컷 길이만큼 잇습니다. 샷마다 마커가 생기고, 나중에 생성·촬영 클립이 나오면 "고른 샷을 고른 미디어로 바꾸기"로 같은 자리에 넣습니다. 자산 정보의 샷 칸 = 샷 이름, 설명 칸 = 화면 아래 글, 메모 칸 = 생성용 글.</p>
      <p data-testid="animatic-count">고른 그림 {images.length}개{images.length !== selected.length ? ` (그림이 아닌 ${selected.length - images.length}개는 뺌)` : ''}</p>
      <div className="row gap">
        <label className="field grow"><span>이름</span><input data-testid="animatic-name" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field"><span>샷 길이(초)</span><input data-testid="animatic-seconds" type="number" min={0.1} step={0.5} value={seconds} onChange={(e) => setSeconds(e.target.value)} style={{ width: 90 }} /></label>
      </div>
      <label className="row"><input type="checkbox" data-testid="animatic-captions" checked={captions} onChange={(e) => setCaptions(e.target.checked)} /> 자산 설명을 화면 아래 글로 넣기</label>
      {msg && <p className="warn">{msg}</p>}
      <div className="actions"><button className="primary" data-testid="animatic-ok" disabled={!images.length} onClick={() => void ok()}>만들기</button></div>
    </Dialog>
  );
}

/** 타임라인에서 고른 샷 클립 자리를 프로젝트 패널에서 고른 자산으로 바꾼다 */
export async function replaceSelectedShot(): Promise<string> {
  const p = useEditor.getState().project;
  const tl = useTimeline.getState();
  const seq = p?.sequences.find((s) => s.id === tl.activeSeqId);
  const clip = seq?.clips.find((c) => tl.selectedClipIds.includes(c.id) && c.shot);
  const assetId = useApp.getState().selectedAssetIds[0];
  const msg = !clip ? '타임라인에서 애니메틱 샷 클립을 고르세요.' : !assetId ? '프로젝트 패널에서 바꿔 넣을 미디어를 고르세요.'
    : (await runCalls([{ name: 'replace_shot', input: { shot: clip.shot!.id, asset: assetId } }], `샷 바꾸기: ${clip.shot!.name}`)).outcomes.map((o) => o.summary).join(' ');
  announce(msg);
  return msg;
}
