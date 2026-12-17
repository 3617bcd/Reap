'use client';
/** B8 멀티캠 만들기: 프로젝트 패널에서 고른 영상(2~9개)을 맞출 방법과 이름을 정해 만든다 */
import { useState } from 'react';
import { Dialog } from './Dialog';
import { useApp } from './appStore';
import { createMulticamFromSelection, pickedVideos, useMulticam, type SyncMode } from './multicamActions';

export function MulticamDialog() {
  const vids = pickedVideos();
  const [mode, setMode] = useState<SyncMode>('audio');
  const [name, setName] = useState('');
  const st = useMulticam();
  const go = async () => {
    if (await createMulticamFromSelection(mode, name)) useApp.getState().setDialog(null);
  };
  return (
    <Dialog title="멀티캠 만들기">
      <p className="muted small">고른 영상 {vids.length}개: {vids.map((a) => a.name).join(', ') || '없음'}. 카메라마다 앵글 하나가 되고, 같은 순간끼리 맞춘 뒤 새 편집 시퀀스에 멀티캠 클립으로 놓습니다.</p>
      <label className="field">이름
        <input data-testid="mc-name" value={name} placeholder="멀티캠" onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">맞추는 방법
        <select data-testid="mc-sync" value={mode} onChange={(e) => setMode(e.target.value as SyncMode)}>
          <option value="audio">소리(같은 현장 소리를 찾아 맞춤)</option>
          <option value="in">인 지점(소스 모니터에서 지정한 인)</option>
          <option value="start">처음(모두 같은 때 녹화 시작)</option>
        </select>
      </label>
      {st.message && <p className="small" data-testid="mc-message" role="status">{st.message}</p>}
      <div className="row gap" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button onClick={() => useApp.getState().setDialog(null)}>닫기</button>
        <button className="primary" data-testid="mc-create" disabled={st.busy || vids.length < 2} onClick={() => void go()}>
          {st.busy ? '맞추는 중…' : '만들기'}
        </button>
      </div>
    </Dialog>
  );
}
