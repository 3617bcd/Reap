// 로컬 AI 모델 받기: node scripts/fetch-models.mjs [base|small|sam|all]  (인자 없음 = base + sam)
// Hugging Face의 ONNX(8비트) 파일을 프로젝트 models/ 아래에 받는다. 한 번만 하면 된다.
// base·small = C1 전사(Whisper), sam = E8·E11 개체 분할(SlimSAM)
import fs from 'node:fs';
import path from 'node:path';

const WHISPER_FILES = [
  'config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json',
  'special_tokens_map.json', 'added_tokens.json', 'vocab.json', 'merges.txt', 'normalizer.json',
  'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx',
];
const SAM_FILES = ['config.json', 'preprocessor_config.json', 'onnx/vision_encoder_quantized.onnx', 'onnx/prompt_encoder_mask_decoder_quantized.onnx'];
const MODELS = {
  base: { repo: 'onnx-community/whisper-base_timestamped', files: WHISPER_FILES },
  small: { repo: 'onnx-community/whisper-small_timestamped', files: WHISPER_FILES },
  sam: { repo: 'Xenova/slimsam-77-uniform', files: SAM_FILES },
};
const want = process.argv[2];
const ids = !want ? ['base', 'sam'] : want === 'all' ? Object.keys(MODELS) : [want];
for (const id of ids) {
  const m = MODELS[id];
  if (!m) { console.error(`모르는 모델: ${id} (base, small, sam, all)`); process.exit(1); }
  for (const f of m.files) {
    const out = path.join(process.cwd(), 'models', m.repo, f);
    if (fs.existsSync(out) && fs.statSync(out).size > 0) continue;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const res = await fetch(`https://huggingface.co/${m.repo}/resolve/main/${f}`);
    if (res.status === 404) continue; // 없는 보조 파일은 건너뛴다
    if (!res.ok) { console.error(`받지 못함 ${m.repo}/${f}: ${res.status}`); process.exit(1); }
    fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
    console.log(`받음 ${m.repo}/${f} (${(fs.statSync(out).size / 1e6).toFixed(1)} MB)`);
  }
}
console.log('완료: models/');
