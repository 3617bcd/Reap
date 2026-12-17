/**
 * C1 로컬 전사 모델 목록(OD-3 로컬 우선). 파일은 `npm run models`가 프로젝트 `models/`에 받아 두고,
 * 앱은 `/models/...` 경로로 같은 컴퓨터에서 읽는다(외부로 소리를 보내지 않는다).
 */
export interface AsrModel {
  id: 'base' | 'small';
  label: string;
  repo: string;
  /** 받는 크기(MB, 양자화 8비트) */
  sizeMb: number;
}

export const ASR_MODELS: AsrModel[] = [
  { id: 'base', label: '기본(빠름)', repo: 'onnx-community/whisper-base_timestamped', sizeMb: 77 },
  { id: 'small', label: '정확도 우선(느림)', repo: 'onnx-community/whisper-small_timestamped', sizeMb: 249 },
];

export const MODEL_FILES = [
  'config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json',
  'special_tokens_map.json', 'added_tokens.json', 'vocab.json', 'merges.txt', 'normalizer.json',
  'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx',
];

export const asrModel = (id: string) => ASR_MODELS.find((m) => m.id === id) ?? ASR_MODELS[0];

/** 전사 언어(설정 값 → Whisper 언어 이름) */
export const ASR_LANGS: Record<string, string> = { ko: 'korean', en: 'english', ja: 'japanese', zh: 'chinese' };

/** E8·E11 개체 분할 모델(SlimSAM, 8비트). `npm run models`가 Whisper base와 함께 받는다 */
export const SAM_REPO = 'Xenova/slimsam-77-uniform';
export const SAM_MODEL = { id: 'sam', label: '개체 분할(SlimSAM)', repo: SAM_REPO, sizeMb: 14 };
