/** OD-4: 시간은 정수 프레임과 정수 오디오 샘플로 저장하고 타임코드는 표시에만 쓴다. */
export type Frames = number;
export type Samples = number;

export const LABEL_COLORS = ['none', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'pink'] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

export interface Bin {
  id: string;
  name: string;
  parentId: string | null;
  label?: LabelColor;
}

export interface Marker {
  id: string;
  frame: Frames;
  durationFrames: Frames;
  color: LabelColor;
  label: string;
  note: string;
}

export type TrackKind = 'video' | 'audio';

/** B3 트랙. 비디오는 V1이 맨 아래(배열 앞), 오디오는 A1이 맨 위(배열 앞). */
export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  locked: boolean;
  /** 비디오: 숨김, 오디오: 음소거 */
  hidden: boolean;
  /** F5 오디오 트랙 믹서: 볼륨(dB, 없으면 0)·패닝(-1 왼쪽 ~ 1 오른쪽)·솔로 */
  volume?: number;
  pan?: number;
  solo?: boolean;
}

/** F5 마스터 버스(시퀀스 전체 출력) */
export interface MasterBus {
  volume: number;
  mute: boolean;
}

/** F3 오디오 용도 태그 */
export const AUDIO_ROLES = ['dialogue', 'music', 'sfx', 'ambience'] as const;
export type AudioRole = (typeof AUDIO_ROLES)[number];

/**
 * E12 변형. 위치는 화면 가운데 기준 픽셀 이동, 크기 100 = 화면에 맞춤(비율 유지),
 * 회전은 도, 기준점은 클립 안 비율(0.5 = 가운데), 자르기는 각 변의 백분율.
 */
export interface Transform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  anchorX: number;
  anchorY: number;
  cropL: number;
  cropT: number;
  cropR: number;
  cropB: number;
}

export type ClipSource =
  | { type: 'asset'; assetId: string }
  /** B7 중첩 시퀀스. B8 멀티캠 소스 시퀀스면 angle = 보여 줄 앵글 번호(0부터, 소스 시퀀스 `multicam.angles` 순서) */
  | { type: 'sequence'; sequenceId: string; angle?: number }
  | { type: 'text'; text: string; size: number; color: string }
  /** D1·D2·D6 그래픽 클립: 텍스트·도형·그림 레이어 묶음(시퀀스 크기 화면에 그린다). template = 템플릿에서 만들었으면 그 출처 */
  | { type: 'graphic'; layers: GfxLayer[]; template?: { id: string; name: string } };

/** D1 텍스트 레이어. 위치는 화면 가운데 기준 픽셀, 크기는 배율(100 = 원래) */
export interface TextLayer {
  id: string;
  kind: 'text';
  name: string;
  text: string;
  font: string;
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  stroke?: { color: string; width: number };
  shadow?: { color: string; blur: number; dx: number; dy: number };
  background?: { color: string; opacity: number; pad: number };
  x: number; y: number; rotation: number; scale: number; opacity: number;
  /** D5 템플릿 변수로 내보일 때의 이름(없으면 고정) */
  variable?: string;
}

/** D2 도형 레이어. 펜 도형의 점은 레이어 가운데 기준 픽셀 */
export interface ShapeLayer {
  id: string;
  kind: 'shape';
  name: string;
  shape: 'rect' | 'ellipse' | 'pen';
  w: number; h: number;
  radius: number;
  points?: { x: number; y: number }[];
  fill: string;
  fillOn: boolean;
  stroke: string;
  strokeWidth: number;
  x: number; y: number; rotation: number; scale: number; opacity: number;
  variable?: string;
}

/**
 * D6 그림 레이어: 프로젝트의 정지 화상 자산을 그래픽 안에 놓는다. w·h = 원본 픽셀 크기(놓을 때 기록),
 * 그리는 크기 = w·h × 배율. SVG·PSD는 가져올 때 PNG로 굳힌 자산을 가리킨다(창·워커 모두 그릴 수 있게)
 */
export interface ImageLayer {
  id: string;
  kind: 'image';
  name: string;
  assetId: string;
  w: number; h: number;
  x: number; y: number; rotation: number; scale: number; opacity: number;
  variable?: string;
}

export type GfxLayer = TextLayer | ShapeLayer | ImageLayer;

/**
 * E6 도형 마스크. 사각·타원은 가운데(cx, cy)·크기(w, h)를 클립 원본 비율(0~1)로, 펜은 점 목록(원본 비율).
 * 깃털·확장은 시퀀스 픽셀. mode: add = 합집합, subtract = 빼기. invert = 이 마스크 안팎 뒤집기
 */
export interface Mask {
  id: string;
  name: string;
  shape: 'rect' | 'ellipse' | 'pen';
  cx: number; cy: number; w: number; h: number;
  points?: { x: number; y: number }[];
  feather: number;
  expansion: number;
  opacity: number;
  invert: boolean;
  mode: 'add' | 'subtract';
  /** E7·E11 모양 키: 클립 안 프레임 t의 펜 점(원본 비율, 같은 수·같은 순서로 다시 찍음). 있으면 points 대신 보간해서 쓴다 */
  shapeKeys?: ShapeKey[];
  /** E8·E11 만든 방법(표시용) */
  origin?: 'object' | 'background';
}

export interface ShapeKey { t: Frames; points: { x: number; y: number }[] }

/**
 * E10 손떨림 보정: 원본 프레임 from부터 프레임마다 보정 변환(그림 가운데 기준).
 * dx·dy = 원본 너비·높이 비율 이동, da = 회전(라디안), ds = 배율. zoom = 빈 가장자리를 가리는 확대(모든 프레임 공통).
 */
export interface Stabilization {
  from: number;
  dx: number[]; dy: number[]; da: number[]; ds: number[];
  zoom: number;
  /** 분석 때 고른 값(다시 분석할 때 그대로) */
  smooth: number;
  mode: 'smooth' | 'tripod';
  maxZoom: number;
}

/** B6 시간 리매핑: 클립 안 t 프레임부터 다음 키까지 speed 배속(1 = 100%). 첫 키는 t = 0. */
export interface RemapKey {
  t: Frames;
  speed: number;
}

/**
 * 타임라인 클립. start·duration은 시퀀스 프레임(정수, OD-4).
 * srcIn은 원본 프레임 단위 위치이며, 속도를 바꾸면 소수가 될 수 있다(표시·디코딩은 내림).
 * 정방향은 클립 안 off 프레임에 원본 srcIn + off*비율, 역방향은 srcIn + (duration-1-off)*비율을 보여 준다.
 */
export interface Clip {
  id: string;
  trackId: string;
  name: string;
  source: ClipSource;
  start: Frames;
  duration: Frames;
  srcIn: number;
  speed: number;
  reverse: boolean;
  remap?: RemapKey[];
  /** 같은 linkId끼리 함께 움직인다(비디오와 그 오디오) */
  linkId?: string;
  transform?: Transform;
  /** E9 불투명도(0~100, 없으면 100)·혼합 모드 */
  opacity?: number;
  blend?: BlendMode;
  /** E1 효과 목록(위에서 아래 순서로 적용) */
  effects?: Effect[];
  /** E3 키프레임. 키 = 속성 경로(`tf.x`, `opacity`, `fx.<효과 id>.<매개변수>`), 시간 = 클립 안 프레임 */
  keys?: Record<string, Keyframe[]>;
  /** E4 전환. 앞 클립과 붙어 있으면 편집점 가운데, 아니면 한쪽(투명에서·투명으로) */
  transIn?: TransitionSpec;
  transOut?: TransitionSpec;
  /** E6 도형 마스크(위에서 아래 순서로 합친다) */
  masks?: Mask[];
  /** E10 손떨림 보정(효과·마스크 뒤, 변형 앞에 적용) */
  stab?: Stabilization;
  /**
   * F1 오디오 클립 볼륨(dB, 없으면 0)·패닝(-1 ~ 1). 키프레임 경로는 `au.vol`·`au.pan`(F4).
   * F2 오디오 효과는 `audioFx`(키프레임 경로 `afx.<효과 id>.<매개변수>`), 크로스페이드는 transIn·transOut에 오디오 전환 id로 둔다.
   */
  gain?: number;
  pan?: number;
  audioFx?: Effect[];
  /** F3 용도 태그 */
  role?: AudioRole;
  /** P4 애니메틱 샷: 같은 id의 클립들이 한 컷(그림 보드 → 생성 클립으로 바꿔도 이어진다) */
  shot?: Shot;
}

/** P4 애니메틱 샷. board = 컨셉아트(그림 레이어), generated = 생성·촬영 클립으로 바꿈 */
export interface Shot { id: string; name: string; prompt?: string; status: 'board' | 'generated'; boardAssetId?: string }

/** E9 혼합 모드(Canvas 2D 합성 연산과 같은 이름) */
export const BLEND_MODES = [
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
  'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
] as const;
export type BlendMode = (typeof BLEND_MODES)[number];

/** E1 효과 하나. kind = 효과 목록(`model/effects.ts`)의 id, params = 키프레임이 없을 때의 값 */
export interface Effect {
  id: string;
  kind: string;
  on: boolean;
  params: Record<string, number>;
  /** M6 색 보정(`grade`)의 숫자가 아닌 자료: 커브·LUT(키프레임 없음) */
  data?: import('./color').GradeData;
}

/**
 * E3 키프레임. interp = 이 키에서 다음 키까지의 보간.
 * 베지어 손잡이는 (프레임, 값) 단위 상대 좌표: outH는 다음 키 쪽(dt ≥ 0), inH는 앞 키 쪽(dt ≤ 0).
 */
export interface Keyframe {
  t: Frames;
  v: number;
  interp: 'linear' | 'hold' | 'bezier';
  inH?: { dt: number; dv: number };
  outH?: { dt: number; dv: number };
}

/** E4 전환. kind = 전환 목록 id, duration = 프레임 */
export interface TransitionSpec {
  kind: string;
  duration: Frames;
  params?: Record<string, number>;
}

export interface Sequence {
  id: string;
  name: string;
  fps: number;
  width: number;
  height: number;
  sampleRate: number;
  tracks: Track[];
  clips: Clip[];
  markers?: Marker[];
  /** F5 마스터 버스(없으면 0 dB, 소리 켬) */
  master?: MasterBus;
  /** 시퀀스 인·아웃(H1 미리 렌더·H2 내보내기 구간). 아웃은 포함 */
  inFrame?: Frames;
  outFrame?: Frames;
  /** G7 방송 안전 범위로 맞추기(루마 16~235·색차 16~240, 8비트). 재생·미리 렌더·내보내기 공통 마지막 단계 */
  legalize?: boolean;
  /** C4 자막 트랙(보이는 트랙을 화면 맨 위에 그린다) */
  captions?: CaptionTrack[];
  /** B8 멀티캠 소스 시퀀스면 앵글 목록(앵글마다 비디오 트랙 하나, 소리가 있으면 오디오 트랙 하나) */
  multicam?: MulticamInfo;
}

/** B8 멀티캠 앵글: 카메라 하나. video·audio = 소스 시퀀스 안 트랙 id */
export interface MulticamAngle { name: string; assetId: string; video: string; audio?: string }

/** B8 멀티캠 소스 시퀀스 정보. audioAngle = 들리는 앵글(나머지 오디오 트랙은 음소거), sync = 맞춘 방법 */
export interface MulticamInfo {
  angles: MulticamAngle[];
  audioAngle: number;
  sync: 'in' | 'start' | 'audio';
}

export type MediaKind = 'video' | 'audio' | 'image';

export interface MediaInfo {
  container: string;
  mime: string;
  sizeBytes: number;
  lastModified: number;
  /** 프레임 계산 기준. 영상은 반올림한 fps, 오디오·이미지는 30 */
  timebase: number;
  durationFrames: Frames;
  durationSec: number;
  videoCodec?: string;
  audioCodec?: string;
  width?: number;
  height?: number;
  fps?: number;
  sampleRate?: number;
  channels?: number;
}

/** 원본 파일을 어떻게 다시 찾는가. 파일 내용은 복사하지 않는다(OPFS는 앱이 만든 자료만). */
export type FileRef =
  | { type: 'input' } // 파일 선택 창: 새로고침하면 다시 연결 필요
  | { type: 'handle' } // File System Access 핸들(IndexedDB `handle:<id>`)
  | { type: 'opfs'; path: string }; // 자료 라이브러리가 만든 파일

export interface AssetMeta {
  description: string;
  scene: string;
  shot: string;
  note: string;
  custom: Record<string, string>;
}

export interface Asset {
  id: string;
  name: string;
  kind: MediaKind;
  binId: string | null;
  label: LabelColor;
  importedAt: number;
  fileName: string;
  /** 폴더 가져오기 때의 상대 경로 */
  relPath?: string;
  fileRef: FileRef;
  info: MediaInfo;
  meta: AssetMeta;
  markers: Marker[];
  inFrame?: Frames;
  outFrame?: Frames;
  freePos?: { x: number; y: number };
  /** A9 서브클립: 부모 자산의 일부 구간 */
  subclip?: { parentId: string; inFrame: Frames; outFrame: Frames };
  /** C1 전사문(말을 글로 받아쓴 것). 서브클립은 부모 것을 쓴다 */
  transcript?: Transcript;
  /** B9·A10 화면 분석(장면 전환·색·밝기·움직임). 서브클립은 부모 것을 쓴다 */
  analysis?: AssetAnalysis;
  /** F8 음성 향상으로 만든 자산이면 원래 자산 id */
  enhancedFrom?: string;
  /** J 생성으로 만든 자산이면 그 요청(제공자·글) */
  generated?: { provider: string; model: string; prompt: string; kind: string; createdAt: number };
}

/**
 * B9·A10 화면 분석. 프레임은 자산 timebase 기준(OD-4).
 * d = 앞 프레임과의 밝기 차이(0~255, 소수 첫째 자리까지 10배 정수), cuts = 새 장면이 시작하는 프레임,
 * samples = 반초마다 화면 특징(b = 평균 밝기, m = 움직임, c = 넓게 차지한 색 이름과 비율)
 */
export interface AssetAnalysis {
  v: 1;
  timebase: number;
  frames: number;
  d: number[];
  cuts: number[];
  sensitivity: number;
  samples: AnalysisSample[];
}
export interface AnalysisSample { f: number; b: number; m: number; c: Record<string, number> }

/**
 * C1 전사문. 시각은 정수 오디오 샘플(rate = 16000, OD-4)로 원본 처음부터 센다.
 * 문장(segment)마다 화자 번호(speakers 배열 위치)와 단어 시각을 가진다.
 */
export interface Transcript {
  rate: 16000;
  lang: string;
  /** 만든 방법(예: `whisper-base`·`import`) */
  model: string;
  createdAt: number;
  speakers: string[];
  segments: TranscriptSegment[];
}
export interface TranscriptSegment {
  id: string;
  speaker: number;
  t0: Samples;
  t1: Samples;
  words: TranscriptWord[];
}
export interface TranscriptWord { text: string; t0: Samples; t1: Samples }

/** C4 자막 한 줄(시퀀스 프레임, end는 포함 안 함). words가 있으면 C5 단어 강조에 쓴다 */
export interface CaptionItem {
  id: string;
  start: Frames;
  end: Frames;
  text: string;
  words?: { text: string; start: Frames; end: Frames }[];
  speaker?: string;
}

/** C5 자막 움직임: 없음 · 단어 강조 · 서서히 나타남 · 튀어나옴 · 한 단어씩 나타남 */
export const CAPTION_ANIMS = ['none', 'highlight', 'fade', 'pop', 'reveal'] as const;
export type CaptionAnim = (typeof CAPTION_ANIMS)[number];

/** C4 자막 모양. y = 글 상자 가운데의 세로 위치(화면 높이 %), maxWidth = 한 줄 최대 폭(화면 폭 %) */
export interface CaptionStyle {
  font: string;
  size: number;
  color: string;
  bold: boolean;
  bg: string;
  bgOpacity: number;
  outline: number;
  outlineColor: string;
  y: number;
  maxWidth: number;
  highlight: string;
  anim: CaptionAnim;
}

/** C4 자막 트랙(시퀀스에 붙는다). lang = 언어 코드 */
export interface CaptionTrack {
  id: string;
  name: string;
  lang: string;
  visible: boolean;
  style: CaptionStyle;
  items: CaptionItem[];
}

export interface Project {
  schema: 3;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  bins: Bin[];
  sequences: Sequence[];
  assets: Asset[];
}

export interface ProjectMeta {
  id: string;
  name: string;
  updatedAt: number;
}

export interface Command {
  label: string;
  run: (p: Project) => Project;
}
