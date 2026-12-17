/**
 * E5 효과·전환 목록(메타데이터). 셰이더는 `engine/shaders.ts`가 같은 id로 갖는다.
 * 이름은 범용 영상 편집 용어로 새로 지었다(원본 효과 이름을 옮기지 않는다, REA 규칙).
 * 모든 매개변수는 숫자이고 키프레임으로 움직일 수 있다. 픽셀 단위는 시퀀스 해상도 기준.
 */
export interface ParamDef {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  def: number;
  unit?: string;
  /** 고르기 칸(값 = 0, 1, 2 …) */
  choices?: string[];
}

export interface EffectDef {
  id: string;
  name: string;
  group: string;
  params: ParamDef[];
}

const P = (key: string, label: string, min: number, max: number, def: number, unit?: string, step = 1): ParamDef => ({ key, label, min, max, def, unit, step });
const C = (key: string, label: string, choices: string[], def = 0): ParamDef => ({ key, label, min: 0, max: choices.length - 1, step: 1, def, choices });

export const EFFECTS: EffectDef[] = [
  // 색
  { id: 'brightContrast', name: '밝기·대비', group: '색', params: [P('brightness', '밝기', -100, 100, 0), P('contrast', '대비', -100, 100, 0)] },
  { id: 'hueSat', name: '색조·채도', group: '색', params: [P('hue', '색조', -180, 180, 0, '°'), P('saturation', '채도', 0, 200, 100, '%'), P('lightness', '명도', -100, 100, 0)] },
  { id: 'mono', name: '흑백', group: '색', params: [P('amount', '양', 0, 100, 100, '%')] },
  { id: 'sepia', name: '갈색 톤', group: '색', params: [P('amount', '양', 0, 100, 100, '%')] },
  { id: 'invert', name: '색 반전', group: '색', params: [P('amount', '양', 0, 100, 100, '%')] },
  { id: 'gamma', name: '감마', group: '색', params: [P('gamma', '감마', 0.1, 5, 1, undefined, 0.05)] },
  { id: 'levels', name: '레벨', group: '색', params: [P('inBlack', '입력 검정', 0, 255, 0), P('inWhite', '입력 흰색', 0, 255, 255), P('outBlack', '출력 검정', 0, 255, 0), P('outWhite', '출력 흰색', 0, 255, 255)] },
  { id: 'temperature', name: '색 온도', group: '색', params: [P('temp', '온도', -100, 100, 0), P('tint', '초록·자주', -100, 100, 0)] },
  { id: 'tint', name: '색 입히기', group: '색', params: [P('hue', '색', 0, 360, 30, '°'), P('amount', '양', 0, 100, 50, '%')] },
  { id: 'gradient', name: '그레이디언트 색', group: '색', params: [P('hueA', '시작 색', 0, 360, 200, '°'), P('hueB', '끝 색', 0, 360, 20, '°'), P('angle', '각도', -180, 180, 90, '°'), P('mix', '섞기', 0, 100, 50, '%')] },
  { id: 'posterize', name: '단계 줄이기', group: '색', params: [P('levels', '단계', 2, 32, 6)] },
  { id: 'threshold', name: '이진화', group: '색', params: [P('level', '기준', 0, 100, 50, '%')] },
  // 흐림·선명
  { id: 'blur', name: '흐림', group: '흐림·선명', params: [P('radius', '반경', 0, 100, 10, 'px')] },
  { id: 'dirBlur', name: '방향 흐림', group: '흐림·선명', params: [P('angle', '각도', -180, 180, 0, '°'), P('length', '길이', 0, 200, 20, 'px')] },
  { id: 'sharpen', name: '선명하게', group: '흐림·선명', params: [P('amount', '양', 0, 300, 80, '%')] },
  { id: 'glow', name: '빛 번짐', group: '흐림·선명', params: [P('threshold', '기준 밝기', 0, 100, 60, '%'), P('radius', '반경', 1, 100, 20, 'px'), P('intensity', '세기', 0, 300, 120, '%')] },
  // 스타일
  { id: 'mosaic', name: '모자이크', group: '스타일', params: [P('size', '칸 크기', 2, 200, 20, 'px')] },
  { id: 'edges', name: '윤곽선', group: '스타일', params: [P('amount', '양', 0, 100, 100, '%')] },
  { id: 'emboss', name: '돋을새김', group: '스타일', params: [P('amount', '양', 0, 100, 100, '%')] },
  { id: 'scanlines', name: '주사선', group: '스타일', params: [P('amount', '진하기', 0, 100, 40, '%'), P('spacing', '간격', 2, 20, 4, 'px')] },
  { id: 'vignette', name: '가장자리 어둡게', group: '스타일', params: [P('amount', '양', 0, 100, 50, '%'), P('size', '크기', 0, 100, 50, '%'), P('softness', '부드러움', 1, 100, 50, '%')] },
  { id: 'noise', name: '노이즈', group: '스타일', params: [P('amount', '양', 0, 100, 20, '%'), C('mono', '색', ['컬러', '흑백'])] },
  { id: 'glitch', name: '글리치', group: '스타일', params: [P('amount', '양', 0, 100, 50, '%'), P('block', '조각 높이', 4, 200, 40, 'px')] },
  { id: 'rgbSplit', name: '채널 어긋남', group: '스타일', params: [P('distance', '거리', 0, 100, 10, 'px'), P('angle', '각도', -180, 180, 0, '°')] },
  // 왜곡
  { id: 'mirror', name: '거울', group: '왜곡', params: [C('axis', '방향', ['왼쪽을 오른쪽에', '오른쪽을 왼쪽에', '위를 아래에', '아래를 위에'])] },
  { id: 'twirl', name: '소용돌이', group: '왜곡', params: [P('angle', '각도', -720, 720, 180, '°'), P('radius', '반경', 1, 100, 50, '%')] },
  { id: 'wave', name: '물결', group: '왜곡', params: [P('amplitude', '높이', 0, 100, 10, 'px'), P('wavelength', '파장', 4, 400, 60, 'px'), P('speed', '흐름', -10, 10, 1, '회/초', 0.1)] },
  { id: 'bulge', name: '볼록 렌즈', group: '왜곡', params: [P('amount', '양', -100, 100, 50, '%'), P('radius', '반경', 1, 100, 50, '%')] },
  // 키
  { id: 'chromaKey', name: '색 키', group: '키', params: [P('keyR', '키 색 R', 0, 255, 0), P('keyG', '키 색 G', 0, 255, 255), P('keyB', '키 색 B', 0, 255, 0), P('tolerance', '허용 범위', 0, 100, 30, '%'), P('softness', '부드러움', 0, 100, 10, '%'), P('spill', '번진 색 빼기', 0, 100, 50, '%')] },
  { id: 'lumaKey', name: '밝기 키', group: '키', params: [P('threshold', '기준', 0, 100, 20, '%'), P('softness', '부드러움', 0, 100, 10, '%'), C('invert', '빼는 쪽', ['어두운 곳', '밝은 곳'])] },
  // 통합(12-10 #4에서 옮김)
  { id: 'exposure', name: '노출', group: '색', params: [P('stops', '노출', -4, 4, 0, 'EV', 0.1)] },
  { id: 'colorBalance', name: '색 균형', group: '색', params: [P('r', '빨강', -100, 100, 0), P('g', '초록', -100, 100, 0), P('b', '파랑', -100, 100, 0)] },
  { id: 'channelBlur', name: '채널 흐림', group: '흐림·선명', params: [P('rr', '빨강 반경', 0, 60, 10, 'px'), P('gr', '초록 반경', 0, 60, 0, 'px'), P('br', '파랑 반경', 0, 60, 20, 'px')] },
  // M6 색 보정(색 패널과 효과 컨트롤이 같은 값을 고친다, G2·G8). 커브·LUT는 효과 자료(data)
  { id: 'grade', name: '색 보정', group: '색', params: [
    P('exposure', '노출', -4, 4, 0, 'EV', 0.1), P('contrast', '대비', -100, 100, 0), P('highlights', '밝은 영역', -100, 100, 0), P('shadows', '어두운 영역', -100, 100, 0),
    P('whites', '흰색 끝', -100, 100, 0), P('blacks', '검정 끝', -100, 100, 0), P('temp', '색 온도', -100, 100, 0), P('tint', '초록·자주', -100, 100, 0),
    P('saturation', '채도', 0, 200, 100, '%'), P('vibrance', '생동감', -100, 100, 0),
    P('shHue', '어두운 곳 색', 0, 360, 0, '°'), P('shAmt', '어두운 곳 색 세기', 0, 100, 0, '%'), P('shLum', '어두운 곳 밝기', -100, 100, 0),
    P('mdHue', '중간 색', 0, 360, 0, '°'), P('mdAmt', '중간 색 세기', 0, 100, 0, '%'), P('mdLum', '중간 밝기', -100, 100, 0),
    P('hiHue', '밝은 곳 색', 0, 360, 0, '°'), P('hiAmt', '밝은 곳 색 세기', 0, 100, 0, '%'), P('hiLum', '밝은 곳 밝기', -100, 100, 0),
    P('lutMix', 'LUT 세기', 0, 100, 100, '%'),
  ] },
  { id: 'flip', name: '뒤집기', group: '왜곡', params: [C('horizontal', '좌우', ['그대로', '뒤집기'], 1), C('vertical', '상하', ['그대로', '뒤집기'], 0)] },
];

export interface TransitionDef {
  id: string;
  name: string;
  params: ParamDef[];
}

const DIR = C('dir', '방향', ['왼쪽에서', '오른쪽에서', '위에서', '아래에서']);

export const TRANSITIONS: TransitionDef[] = [
  { id: 'dissolve', name: '겹쳐 바꾸기', params: [] },
  { id: 'dipBlack', name: '검정 거치기', params: [] },
  { id: 'dipWhite', name: '흰색 거치기', params: [] },
  { id: 'wipe', name: '닦아내기', params: [DIR, P('softness', '부드러움', 0, 200, 20, 'px')] },
  { id: 'push', name: '밀어내기', params: [DIR] },
  { id: 'slide', name: '덮기', params: [DIR] },
  { id: 'irisRound', name: '원형 열기', params: [P('softness', '부드러움', 0, 200, 20, 'px')] },
  { id: 'irisBox', name: '사각 열기', params: [] },
  { id: 'zoom', name: '확대하며 바꾸기', params: [] },
  { id: 'blurDissolve', name: '흐리며 바꾸기', params: [P('radius', '최대 반경', 0, 100, 30, 'px')] },
  { id: 'glitchTrans', name: '글리치 바꾸기', params: [] },
  { id: 'turn3d', name: '3D 넘기기', params: [DIR] },
];

export const DEFAULT_TRANSITION = 'dissolve';

export const effectDef = (id: string) => EFFECTS.find((e) => e.id === id);
export const transitionDef = (id: string) => TRANSITIONS.find((e) => e.id === id);

export function defaultParams(defs: ParamDef[]): Record<string, number> {
  return Object.fromEntries(defs.map((p) => [p.key, p.def]));
}

/** 키프레임 속성 경로 */
export const fxPath = (effectId: string, param: string) => `fx.${effectId}.${param}`;
export const tfPath = (key: string) => `tf.${key}`;
export const OPACITY_PATH = 'opacity';
