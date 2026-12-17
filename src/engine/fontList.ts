/**
 * D7 글꼴 라이브러리 목록(순수 데이터). 웹 글꼴은 npm `@fontsource/*` 패키지(OFL 라이선스)에 든 woff2를
 * 앱이 `/fonts/<id>/<파일>`로 내준다(`app/fonts/[id]/[file]/route.ts`). 외부 글꼴 서비스에 의존하지 않는다.
 * 글꼴 하나는 유니코드 조각(한글은 약 90~120개)으로 나뉘어 있고, 글에 쓰인 글자의 조각만 받는다.
 */
export const SYSTEM_FONTS = ['system-ui', 'serif', 'monospace', 'Georgia', 'Arial', 'Courier New', 'Times New Roman', 'Verdana'];

export interface WebFont {
  /** @fontsource 패키지 이름 */
  id: string;
  family: string;
  group: '한글' | '영문';
  /** 쓰는 굵기(400 = 보통, 700 = 굵게). 700이 없으면 브라우저가 굵게 흉내 낸다 */
  weights: (400 | 700)[];
  /** 기울임 글꼴 파일이 있는가(없으면 브라우저가 기울여 흉내 낸다) */
  italic: boolean;
  /** 목록에 보일 설명 */
  note: string;
}

export const WEB_FONTS: WebFont[] = [
  { id: 'noto-sans-kr', family: 'Noto Sans KR', group: '한글', weights: [400, 700], italic: false, note: '고딕' },
  { id: 'noto-serif-kr', family: 'Noto Serif KR', group: '한글', weights: [400, 700], italic: false, note: '명조' },
  { id: 'nanum-gothic', family: 'Nanum Gothic', group: '한글', weights: [400, 700], italic: false, note: '고딕' },
  { id: 'nanum-myeongjo', family: 'Nanum Myeongjo', group: '한글', weights: [400, 700], italic: false, note: '명조' },
  { id: 'gowun-dodum', family: 'Gowun Dodum', group: '한글', weights: [400], italic: false, note: '부드러운 고딕' },
  { id: 'black-han-sans', family: 'Black Han Sans', group: '한글', weights: [400], italic: false, note: '두꺼운 제목' },
  { id: 'do-hyeon', family: 'Do Hyeon', group: '한글', weights: [400], italic: false, note: '제목' },
  { id: 'jua', family: 'Jua', group: '한글', weights: [400], italic: false, note: '둥근 제목' },
  { id: 'nanum-pen-script', family: 'Nanum Pen Script', group: '한글', weights: [400], italic: false, note: '손글씨' },
  { id: 'roboto', family: 'Roboto', group: '영문', weights: [400, 700], italic: true, note: 'sans' },
  { id: 'montserrat', family: 'Montserrat', group: '영문', weights: [400, 700], italic: true, note: 'sans' },
  { id: 'oswald', family: 'Oswald', group: '영문', weights: [400, 700], italic: false, note: '좁은 sans' },
  { id: 'bebas-neue', family: 'Bebas Neue', group: '영문', weights: [400], italic: false, note: '대문자 제목' },
  { id: 'playfair-display', family: 'Playfair Display', group: '영문', weights: [400, 700], italic: true, note: 'serif' },
  { id: 'lobster', family: 'Lobster', group: '영문', weights: [400], italic: false, note: '장식' },
  { id: 'pacifico', family: 'Pacifico', group: '영문', weights: [400], italic: false, note: '손글씨' },
  { id: 'source-code-pro', family: 'Source Code Pro', group: '영문', weights: [400, 700], italic: true, note: '고정폭' },
];

const byFamily = new Map(WEB_FONTS.map((f) => [f.family, f]));
export const webFont = (family: string) => byFamily.get(family);

export interface FontFaceSpec { weight: 400 | 700; style: 'normal' | 'italic' }

/** 굵게·기울임 요청에 맞는, 실제로 있는 글꼴 파일의 굵기·모양 */
export function pickFace(f: WebFont, bold: boolean, italic: boolean): FontFaceSpec {
  return { weight: bold && f.weights.includes(700) ? 700 : 400, style: italic && f.italic ? 'italic' : 'normal' };
}

/**
 * 한 굵기·모양의 조각 파일들과 유니코드 범위. unicode = 패키지의 unicode.json
 * (키 "[0]"처럼 번호 조각은 파일 이름에서 괄호를 뺀다: noto-sans-kr-0-400-normal.woff2)
 */
export function fontFiles(f: WebFont, face: FontFaceSpec, unicode: Record<string, string>): { file: string; range: string }[] {
  return Object.entries(unicode).map(([k, range]) => ({ file: `${f.id}-${k.replace(/^\[(\d+)\]$/, '$1')}-${face.weight}-${face.style}.woff2`, range }));
}

/** 경로 검사(라우트에서): 목록에 있는 글꼴의 woff2 또는 unicode.json만 */
export function fontPathOk(id: string, file: string) {
  return WEB_FONTS.some((f) => f.id === id) && (file === 'unicode.json' || (file.startsWith(`${id}-`) && /^[a-z0-9-]+\.woff2$/.test(file)));
}
