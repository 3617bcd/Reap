import type { ChainDef } from './physics';
import type { BoneDef, V } from './skeleton';
import type { Palette } from './palette';

export type View = 'side' | 'three_quarter' | 'front' | 'back';
export type Expr = 'neutral' | 'determined' | 'joy' | 'sorrow' | 'surprise' | 'anger' | 'calm' | 'shout';
export type HandPose = 'grip' | 'relax' | 'open' | 'point' | 'fist';
/** 팔을 들었을 때 grip 대신 쓰는 주먹(원화에 있을 때만) */
export const GRIP_UP = 'grip_up';

export interface DrawOpts { pal: Palette; expr: Expr; lines: number }

export interface PartArt {
  name: string;
  bones: string[];
  /** 그림 좌표 범위 [x, y, w, h] */
  box: [number, number, number, number];
  step?: number;
  bias?: Record<string, number>;
  weightFn?: (p: V) => Record<string, number> | null;
  smooth?: number;
  /** 표정마다 그림이 다름 */
  byExpr?: boolean;
  /** 손 모양처럼 바꿔 끼우는 그림: 같은 slot 중 하나만 보임 */
  slot?: string; variant?: string;
  draw: (ctx: CanvasRenderingContext2D, o: DrawOpts) => void;
}

export interface ViewArt {
  view: View;
  bones: BoneDef[];
  parts: PartArt[];
  /** 그리는 순서(뒤 → 앞). slot 이름도 들어감 */
  order: string[];
  chains: ChainDef[];
  ground: number;
  /** 쉬는 자세의 지팡이 잡는 점·지팡이 끝(그림 좌표) */
  grip?: V; staffTip?: V;
  /** 발 길이(발목 → 발끝), 발목 높이 */
  foot: { len: number; ankle: number };
  /** 걷기 보폭의 화면 가로 배율(비스듬한 보기에서 앞뒤 움직임이 짧아 보임). 기본 1 */
  gait?: number;
  /** 지팡이 들기: 어깨 기준 높이 든 손 위치, outward = 몸 바깥쪽(뒤)으로 돌려 올림(앞 = 몸 앞을 지나감). 기본 { to: [92, -250] } */
  raise?: { to: V; outward?: boolean; path?: 'arc' | 'line'; bulge?: number; /** 팔꿈치 굽는 쪽(기본 -1) */ bend?: 1 | -1; };
  /** 지팡이 팔(f) 팔꿈치 굽는 쪽: 원화 쉬는 자세의 굽은 쪽과 같아야 함(다르면 팔꿈치가 뒤집혀 손목이 꺾임). 기본 -1(옆모습) */
  bendF?: 1 | -1;
  /** 든 손 주먹(grip_up) 그림에서 손목 → 팔꿈치 방향(쉬는 자세 그림 좌표, 도). 프레임마다 두 주먹 중 실제 아래팔과 더 잘 맞는 쪽을 씀 */
  gripUpForearm?: number;
  /** 먼 팔 동작 자리: pray = 어깨 기준 기도하는 손 위치(기본 [92, 120]), bendB = 먼 팔 팔꿈치 굽는 쪽(기본 -1) */
  pose?: { pray?: V; bendB?: 1 | -1; /** 가리키기·기도에서 먼 손을 아래팔 방향 그대로 둠(손목을 세계 각도로 돌리지 않음) */ handFollow?: boolean };
  /** 가까운 팔을 높이 들었을 때의 겹침 순서(없으면 order) */
  orderRaised?: string[];
}
