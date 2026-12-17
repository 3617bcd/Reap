'use client';
import { useState } from 'react';
import { EFFECTS, TRANSITIONS, DEFAULT_TRANSITION } from '@/model/effects';
import { useTimeline } from '@/ui/timelineStore';
import { applyEffect, applyTransition } from '@/ui/fxActions';
import { AUDIO_EFFECTS, AUDIO_TRANSITIONS, DEFAULT_AUDIO_TRANSITION } from '@/model/audio';
import { addAudioFx, applyAudioTransition } from '@/ui/audioActions';

/**
 * E1·E4·E5 효과 목록 패널: 찾기, 묶음별 목록, 끌어서 타임라인 클립(효과)·편집점(전환)에 놓기,
 * 또는 "적용" 버튼으로 고른 클립에 바로 넣기.
 */
export function EffectsPanel() {
  const [q, setQ] = useState('');
  const sel = useTimeline((s) => s.selectedClipIds);
  const match = (name: string) => !q || name.toLowerCase().includes(q.toLowerCase());
  const groups = [...new Set(EFFECTS.map((e) => e.group))];
  const trs = TRANSITIONS.filter((t) => match(t.name));
  const atrs = AUDIO_TRANSITIONS.filter((t) => match(t.name));
  const afx = AUDIO_EFFECTS.filter((e) => match(e.name));
  return (
    <div className="panel fx-browser" data-panel="effects">
      <input data-testid="fx-search" placeholder="효과·전환 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
      <p className="muted">끌어서 클립(효과)이나 편집점(전환)에 놓거나, 클립을 고르고 적용을 누르세요.</p>
      <details open>
        <summary>비디오 전환 ({trs.length})</summary>
        {trs.map((t) => (
          <div key={t.id} className="fx-item" data-testid="tr-item" data-kind={t.id} draggable
            onDragStart={(e) => { e.dataTransfer.setData('application/x-rea-transition', t.id); e.dataTransfer.effectAllowed = 'copy'; }}>
            <span className="nm">{t.name}{t.id === DEFAULT_TRANSITION ? ' (기본)' : ''}</span>
            <button data-testid={`tr-apply-${t.id}`} disabled={!sel.length} onClick={() => applyTransition(t.id)}>적용</button>
          </div>
        ))}
      </details>
      <details open>
        <summary>오디오 전환 ({atrs.length})</summary>
        {atrs.map((t) => (
          <div key={t.id} className="fx-item" data-testid="atr-item" data-kind={t.id} draggable
            onDragStart={(e) => { e.dataTransfer.setData('application/x-rea-transition', t.id); e.dataTransfer.effectAllowed = 'copy'; }}>
            <span className="nm">{t.name}{t.id === DEFAULT_AUDIO_TRANSITION ? ' (기본)' : ''}</span>
            <button data-testid={`atr-apply-${t.id}`} disabled={!sel.length} onClick={() => applyAudioTransition(t.id)}>적용</button>
          </div>
        ))}
      </details>
      <details open>
        <summary>오디오 효과 ({afx.length})</summary>
        {afx.map((e) => (
          <div key={e.id} className="fx-item" data-testid="afx-item" data-kind={e.id} draggable
            onDragStart={(ev) => { ev.dataTransfer.setData('application/x-rea-afx', e.id); ev.dataTransfer.effectAllowed = 'copy'; }}>
            <span className="nm">{e.name}</span>
            <button data-testid={`afx-apply-${e.id}`} disabled={!sel.length} onClick={() => addAudioFx(e.id)}>적용</button>
          </div>
        ))}
      </details>
      {groups.map((g) => {
        const list = EFFECTS.filter((e) => e.group === g && match(e.name));
        if (!list.length) return null;
        return (
          <details key={g} open>
            <summary>{g} ({list.length})</summary>
            {list.map((e) => (
              <div key={e.id} className="fx-item" data-testid="fx-item" data-kind={e.id} draggable
                onDragStart={(ev) => { ev.dataTransfer.setData('application/x-rea-effect', e.id); ev.dataTransfer.effectAllowed = 'copy'; }}>
                <span className="nm">{e.name}</span>
                <button data-testid={`fx-apply-${e.id}`} disabled={!sel.length} onClick={() => applyEffect(e.id)}>적용</button>
              </div>
            ))}
          </details>
        );
      })}
    </div>
  );
}
