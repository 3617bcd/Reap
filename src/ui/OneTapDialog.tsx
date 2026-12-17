'use client';
/**
 * L1 원탭 묶음: 고른 클립에 손떨림 보정(E10)·배경 제거(E11)·자막(C4)을 버튼 하나로.
 * 계산이 다 끝나면 명령 하나로 들어간다(되돌리기 한 번).
 */
import { useState } from 'react';
import { Dialog } from './Dialog';
import { useApp } from './appStore';
import { oneTap, cancelVision, useVision, type OneTapOpts } from './visionActions';

export function OneTapDialog() {
  const [o, setO] = useState<OneTapOpts>({ stabilize: true, background: true, captions: true });
  const v = useVision();
  const go = async () => {
    const r = await oneTap(o);
    if (r) useApp.getState().setDialog(null);
  };
  const box = (k: keyof OneTapOpts, label: string, note: string) => (
    <label className="check" style={{ display: 'block', margin: '6px 0' }}>
      <input data-testid={`onetap-${k}`} type="checkbox" checked={o[k]} disabled={!!v.busy} onChange={(e) => setO({ ...o, [k]: e.target.checked })} /> {label}
      <span className="muted small"> {note}</span>
    </label>
  );
  return (
    <Dialog title="원탭 묶음">
      <p className="muted small">타임라인에서 고른 클립에 한 번에 적용합니다. 모두 이 컴퓨터에서 계산하고, 끝나면 되돌리기 한 번으로 모두 되돌릴 수 있습니다.</p>
      {box('stabilize', '손떨림 보정', '흔들림을 고르게, 가장자리는 조금 확대해 가립니다')}
      {box('background', '배경 제거', '화면에서 두드러진 인물만 남깁니다(먼저 고른 개체가 있으면 그것)')}
      {box('captions', '자막', '소리를 전사해 자막 트랙을 만듭니다')}
      {v.busy && <p className="small" data-testid="onetap-progress">{v.busy}: {v.stage} {Math.round(v.p * 100)}% <button onClick={cancelVision}>취소</button></p>}
      {!v.busy && v.error && <p className="error small" data-testid="onetap-error">{v.error}</p>}
      <div className="row gap" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button onClick={() => useApp.getState().setDialog(null)}>닫기</button>
        <button className="primary" data-testid="onetap-run" disabled={!!v.busy} onClick={() => void go()}>적용</button>
      </div>
    </Dialog>
  );
}
