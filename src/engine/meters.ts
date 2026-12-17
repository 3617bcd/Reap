/** F1·F5 레벨 미터 값(dBFS 피크). 재생 중 화면마다 갱신하고 멈추면 바닥(-90)으로 돌아간다 */
import { create } from 'zustand';
import type { MeterLevels } from './mix';

export const SILENT: MeterLevels = { tracks: {}, master: [-90, -90] };
export const useMeters = create<MeterLevels>(() => SILENT);

/** 미터 막대 높이(0~1): -60 dB ~ 0 dB */
export const meterFill = (db: number) => Math.max(0, Math.min(1, (db + 60) / 60));
