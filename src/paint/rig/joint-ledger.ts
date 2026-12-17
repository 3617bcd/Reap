/**
 * 관절 원장(코드판): 메시 리그가 잡은 관절마다 자연스러운 2D 각도 범위.
 * 글 원장(근거·보기별 몸 방향·동작별 측정) = docs/rig/joint-ledger.md. 테스트 rig-ledger가 모든 보기 × 동작 × 프레임을 검사하고,
 * 빈손 손목은 동작 중에 이 범위로 맞춘다(actions.ts clampFreeWrist).
 *
 * 재는 법(화면 좌표, 시계 방향 +, 각도 = 자식 뼈 - 부모 뼈)
 * - free  : 쉬는 자세(원화)에서 벗어난 각. 2D에서 부호가 보기·좌우 뒤집기에 따라 바뀌는 관절은 범위를 대칭으로 둠
 * - hinge : 굽은 정도 = 각 × (쉬는 자세가 굽은 쪽 부호, 원화가 곧으면(2도 미만) +1). 음수 = 반대로 꺾임(과신전)
 * - grip  : 지팡이 쥔 주먹 그림의 손목 방향과 실제 아래팔이 어긋난 각(두 주먹 grip·grip_up 중 맞는 쪽)
 */
import type { View } from './types';

/** 빠른 동작 프레임: 아래팔이 한 프레임(1/24초)에 이 각도 넘게 돎(초당 240도) */
export const FAST_DEG = 10;

export type JointKind = 'free' | 'hinge' | 'grip';
export interface JointRule {
  id: string;
  kind: JointKind;
  parent: string; child: string;
  /** free = 편차 [최소, 최대], hinge = 굽은 정도 [최소, 최대], grip = [0, 최대] (도) */
  range: [number, number];
  /** grip: 아래팔이 한 프레임에 FAST_DEG도 넘게 도는 빠른 동작 프레임의 최대(모션 블러 구간) */
  fast?: number;
  /** 해부학 가동 범위(근거) */
  anatomy: string;
  note: string;
}

const LEGS = (s: 'f' | 'b'): JointRule[] => [
  { id: `J-엉덩이-${s}`, kind: 'free', parent: 'root', child: `thigh_${s}`, range: [-45, 15], anatomy: '굽힘 100~120 · 젖힘 20~30', note: '걷기 앞다리 약 30~40 굽힘, 뒷다리 10 안팎 젖힘' },
  { id: `J-무릎-${s}`, kind: 'hinge', parent: `thigh_${s}`, child: `shin_${s}`, range: [-5, 65], anatomy: '굽힘 140~150 · 젖힘 0', note: '서기 0~15, 걷기 디딤 15~20·흔들기 최대 60 안팎. 다리 IK는 soft 0.99(0.94면 무릎이 20도 아래로 안 펴짐)' },
  { id: `J-발목-${s}`, kind: 'free', parent: `shin_${s}`, child: `foot_${s}`, range: [-45, 35], anatomy: '발등 굽힘 20~30 · 발바닥 굽힘 40~50', note: '걷기 발끝 떼기·뒤꿈치 닿기에서 크게 씀' },
];

export const JOINT_LEDGER: JointRule[] = [
  { id: 'J-목', kind: 'free', parent: 'chest', child: 'neck', range: [-20, 20], anatomy: '굽힘 45~60 · 젖힘 55~75', note: '노인 자세는 ±20 안' },
  { id: 'J-머리', kind: 'free', parent: 'neck', child: 'head', range: [-30, 20], anatomy: '목과 합쳐 위 표', note: '올려다보기(음수)는 목·머리 합쳐 45까지' },
  { id: 'J-어깨-지팡이', kind: 'free', parent: 'chest', child: 'upper_f', range: [-165, 165], anatomy: '굽힘 180 · 벌림 180 · 젖힘 50', note: '지팡이 들기만 크게 씀. 2D 부호가 보기마다 달라 크기만 봄' },
  { id: 'J-팔꿈치-지팡이', kind: 'hinge', parent: 'upper_f', child: 'fore_f', range: [-10, 140], anatomy: '굽힘 140 · 젖힘 0', note: 'IK 굽는 쪽(bendF)이 원화의 굽은 쪽과 같아야 함. 다르면 팔꿈치가 뒤집혀 손목이 35~78도 꺾임(3/4·정면에서 있었음)' },
  { id: 'J-손목-지팡이', kind: 'grip', parent: 'fore_f', child: 'hand_f', range: [0, 40], fast: 60, anatomy: '굽힘·젖힘 각 60 · 노뼈 쪽 20 · 자뼈 쪽 30', note: '손은 지팡이와 한 덩어리라 아래팔이 돌면 그림을 바꿔 맞춤(grip = 아래팔이 위에서, grip_up = 아래에서)' },
  { id: 'J-어깨-빈손', kind: 'free', parent: 'chest', child: 'upper_b', range: [-95, 95], anatomy: '굽힘 180 · 벌림 180', note: '가리키기는 앞으로 90 가까이. 정면 왼팔은 좌우 뒤집은 그림이라 부호가 반대' },
  { id: 'J-팔꿈치-빈손', kind: 'hinge', parent: 'upper_b', child: 'fore_b', range: [-10, 140], anatomy: '굽힘 140 · 젖힘 0', note: '손을 가슴에 얹을 때 100~130' },
  { id: 'J-손목-빈손', kind: 'free', parent: 'fore_b', child: 'hand_b', range: [-45, 45], anatomy: '굽힘·젖힘 각 60', note: '가리키기·기도가 손을 세계 각도로 돌려도 이 범위로 맞춤(전에는 81~160도 꺾임)' },
  ...LEGS('f'), ...LEGS('b'),
];

/** 빈손 손목 맞춤 범위 */
export const FREE_WRIST = JOINT_LEDGER.find((j) => j.id === 'J-손목-빈손')!.range;

/** 보기별 몸 방향(원장 글의 표와 같음) */
export const VIEW_BODY: Record<View, string> = {
  side: '오른쪽을 봄. 가까운 팔(f) = 오른팔·지팡이, 먼 팔(b) = 왼팔. 팔·다리 굽힘이 화면 평면에 있어 각도가 그대로 보임',
  three_quarter: '오른쪽 앞을 봄(몸이 보는 사람 쪽으로 반쯤 돎). 지팡이 오른팔은 화면 왼쪽 몸 옆, 왼팔은 몸 뒤 오른쪽. 앞뒤 움직임은 가로 0.7배',
  front: '마주 봄. 오른팔(지팡이) = 화면 왼쪽, 왼팔 = 화면 오른쪽(오른팔 그림을 뒤집음). 다리 앞뒤 굽힘은 화면 깊이라 2D 각이 작음',
  back: '(원화 없음)',
};
