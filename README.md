# REA 편집기 (임시 이름)

Adobe Premiere의 기능 구조를 참고해 웹으로 다시 만드는 영상 편집기입니다. 참고용이고 로컬에서만 실행합니다(OD-2).
앱 이름은 아직 정하지 않았습니다(OD-1). 이름이 정해지면 `src/appInfo.ts` 한 곳만 바꿉니다.

- 기능 분석: `docs/research/adobe-premiere/brief.md`
- 구현 계획: `docs/research/adobe-premiere/plan.md`
- 진행 기록: `docs/progress.md`

## 실행

```bash
npm install
npm run dev          # http://localhost:3100
```

지원 브라우저: 데스크톱 Chrome·Edge 최신(OD-5).

전사(M7, 말을 글로 받아쓰기)와 개체 분할(M8, 클릭 1회 개체 마스크·배경 제거)은 이 컴퓨터에서 Whisper·SlimSAM 모델로 돌립니다. 처음 한 번 모델 파일을 받습니다(인터넷 필요, 프로젝트 `models/`에 저장).

```bash
npm run models          # 기본 전사 모델(약 77 MB) + 개체 분할 모델(약 14 MB)
npm run models -- sam   # 개체 분할 모델만
npm run models -- all   # 정확도 우선 전사 모델까지(약 249 MB 더)
```

## 테스트

```bash
npm test             # Vitest(로직)
npx playwright install chromium   # 처음 한 번
npm run e2e          # Playwright(완료 기준). 빌드 후 3100 포트로 띄워서 검사
```

M3 테스트는 결과 파일을 ffmpeg·ffprobe로 검사하고, EDL·FCP XML은 OpenTimelineIO로 읽어 대조합니다. 처음 한 번 준비합니다.

```bash
# ffmpeg·ffprobe가 PATH에 있어야 합니다
pip install opentimelineio otio-cmx3600-adapter otio-fcp-adapter
# M9 H5 출처 정보(C2PA) 확인용 표준 읽기 도구
pip install c2pa-python
```

## 구조

| 폴더 | 내용 |
|-|-|
| `app/` | Next.js 라우트(편집기 1화면, 프로그램 출력 창 `output`(두 번째 모니터), 검토 페이지 `review`(검토 링크), 웹 글꼴 파일 `fonts/[id]/[file]`) |
| `src/model/` | 데이터 모델, 명령, 전사문·글로 편집·침묵 찾기(`transcript.ts`), 자막·SRT·VTT(`captions.ts`), 작업 내역(되돌리기), 시간 단위(정수 프레임), 타임라인 편집 연산(`timeline.ts`), 효과·전환 목록(`effects.ts`), 키프레임(`keyframes.ts`), 클립 효과 편집(`clipfx.ts`), 그래픽 레이어(텍스트·도형·그림)·마스크·템플릿(`graphics.ts`), 오디오 효과·크로스페이드·용도·믹서·자동 낮추기(`audio.ts`), 색 보정 자료(커브·LUT·색 맞춤·룩, `color.ts`), 마스크 추적 키·손떨림 보정 값과 그 변환(`vision.ts`), 멀티캠 소스 시퀀스·앵글 전환·펼치기(`multicam.ts`), 검토 댓글 읽기·마커 계획(`review.ts`), 프로덕션·시퀀스 가져오기(`production.ts`), 팀 잠금(`team.ts`), 공용 라이브러리(`sharedLib.ts`), 애니메틱 샷 만들기·목록·바꾸기(`animatic.ts`) |
| `src/engine/` | 재생 엔진: 디코더 풀·프레임 캐시, 합성기, GPU 효과(`gl.ts` WebGL2, 셰이더 `shaders.ts`), 그래픽·마스크 그리기(`draw2d.ts`), 웹 글꼴 목록·불러오기(`fontList.ts`·`fonts.ts`), 소리 섞기 한 곳(`mix.ts`: 믹서·효과·크로스페이드, 재생·내보내기 공용), 소리 분석(`analysis.ts`: 파형 맞추기·박자), 레벨 미터, 재생 시계, 미리 렌더(`preview.ts`), 스코프 계산(`scopes.ts`) |
| `src/export/` | 내보내기: 설정·플랫폼 프리셋, 인코딩(워커), 대기열, 소리 섞기, EDL·FCP XML, 출처 정보(C2PA: `c2pa.ts` 넣기·읽기, `x509.ts` 이 컴퓨터 서명 인증서, `cbor.ts`, `sha256.ts`, `provenance.ts` 무엇을 썼는가) |
| `src/storage/` | IndexedDB 저장(프로젝트·버전·설정·프로덕션·공용 라이브러리), 팀 폴더 읽기·쓰기(`teamFolder.ts`), OPFS(프록시·자료·미리 렌더·내보내기 결과), ZIP(사용 미디어 모으기) |
| `src/media/` | 미디어 읽기(mediabunny), 썸네일·파형·프록시, 자료 라이브러리, SVG·PSD를 PNG로 굳히기(`rasterize.ts`·`psd.ts`) |
| `src/ai/` | 로컬 전사(`transcribe.worker.ts`: 소리 16 kHz 풀기·조용한 곳에서 나누기·Whisper·문장 나누기), 화자 구분(`diarize.ts`), 모델 목록(`models.ts`), 번역 제공자(`providers/translate.ts`, 키가 있을 때만), 화면 분석·장면 전환(`scenes.ts`), 자연어 검색(`search.ts`), 음성 향상(`denoise.ts`·워커), 어시스턴트 도구·계획(`assistant.ts`), 화면 계산(`vision.ts`: 점 추적·닮음 변환·윤곽선·손떨림 경로)과 화면 워커(`vision.worker.ts`: SlimSAM 개체 분할·마스크 추적·손떨림 분석·배경 제거), 생성 제공자(`providers/generate.ts`: 영상·이미지·효과음·음악, 키가 있을 때만, 비용 어림·1회 상한), 외부 에이전트 연결(`mcpLink.ts`: MCP 다리에 도구를 알리고 호출을 명령 버스로 실행) |
| `src/workspace/` | 기본 배치 5종(편집·조립·오디오·색·자막), 단축키, 환경설정 |
| `src/panels/` | 패널 25개(공용 라이브러리, 프로그램 모니터·타임라인·도구·시퀀스 인덱스·효과 컨트롤·효과 목록·속성·템플릿·내보내기 대기열·오디오 믹서·오디오 미터·클립 그리드·색 보정·스코프·전사문·자막·검색·어시스턴트·생성 포함) |
| `src/ui/` | 편집기 셸, 메뉴(키보드로 다니기), 대화상자(초점 가두기), 둘러보기, 멀티캠 동작(`multicamActions.ts`), 화면 읽기 프로그램 알림·패널 이동(`a11y.ts`), 프로그램 출력 창(`outputWindow.ts`), 프로덕션·팀 프로젝트·검토·MCP 대화상자(`ShareDialogs.tsx`, 동작 `productionActions.ts`·`teamActions.ts`) |
| `scripts/` | 모델 받기(`fetch-models.mjs`), 외부 에이전트 MCP 다리(`mcp-bridge.mjs`), 시험 자료 만들기 |
| `tests/unit` · `tests/e2e` · `tests/fixtures` | 로직 테스트 · 완료 기준 테스트 · 테스트용 미디어 |

원본 미디어는 복사하지 않고 참조만 합니다. 앱이 만드는 파일(프록시, 자료, SVG·PSD를 굳힌 PNG, 미리 렌더, 내보내기 결과)만 브라우저 저장소(OPFS)에 둡니다. 내보내기와 미리 렌더는 언제나 원본을 읽습니다.

M8 AI: 장면 전환·화면 분석·자연어 검색·음성 향상·규칙 어시스턴트·마스크 추적·손떨림 보정은 모델 없이, 개체 마스크·배경 제거는 로컬 SlimSAM으로 이 컴퓨터에서 돕니다. Claude 어시스턴트·번역(Anthropic), 영상·이미지 생성(Google), 효과음·음악 생성(ElevenLabs)은 환경설정 "AI 연결"에 키를 넣었을 때만 켜집니다. 생성은 보내기 전에 예상 비용을 보이고 1회 상한을 넘으면 보내지 않습니다.

전사·분할 모델 파일은 `/models/`, WebAssembly 실행기는 `node_modules/onnxruntime-web`에서 `/ort/`로 같은 컴퓨터가 내줍니다. 소리·화면은 밖으로 보내지 않습니다.

M7 테스트 인터뷰(`tests/fixtures/interview-ko.mp4`)는 Zeroth-Korean 시험 자료(OpenSLR 40, CC BY 4.0)의 문장 녹음을 이어 만들었습니다. 정답 글·시각·화자는 `interview-ko.ref.json`, 앱이 만든 전사문은 `interview-ko.transcript.json`입니다.

웹 글꼴은 npm `@fontsource/*` 패키지(OFL)에 들어 있고 앱이 `/fonts/`로 내줍니다. 그래서 `npm install`만 하면 되고 외부 글꼴 서비스는 쓰지 않습니다.

모든 변경은 명령 버스(`useEditor.exec`)를 지나갑니다. 되돌리기, 자동 저장, 나중에 붙일 AI 어시스턴트가 같은 경로를 씁니다.

M9 전반부: 멀티캠(시퀀스 메뉴 "고른 영상으로 멀티캠 만들기", 프로그램 모니터 "멀티캠" 보기에서 숫자 키 1~9로 전환), 키보드만으로 편집(F6 = 패널 사이, F10 = 메뉴 막대, D = 재생 헤드 아래 클립 고르기, 위·아래 = 편집점, Alt+왼쪽·오른쪽 = 클립 한 프레임), 터치(클립 끌기, 두 손가락 확대·이동, 길게 눌러 여러 개 고르기), 프로그램 출력 창(Ctrl+Shift+F, 그 창에서 F 또는 두 번 누르기 = 전체 화면), MP4 내보내기의 출처 정보(C2PA, 파일 메뉴 "출처 정보(C2PA) 설정·확인"). 서명 인증서는 이 컴퓨터가 처음 내보낼 때 만들어 브라우저 저장소에 둡니다. 그래서 다른 확인 도구에서는 "신뢰 목록에 없는 서명"으로 보이고, 내용이 바뀌었는지와 서명이 맞는지는 확인됩니다.

M9 후반부: 공유와 연동은 서버 없이 파일로 합니다(OD-2).

- 프로덕션(파일 메뉴 "프로덕션"): 프로젝트 여러 개를 묶어 순서대로 관리합니다. 같은 프로덕션 안에서는 다른 프로젝트의 시퀀스를 가져오고, 미디어 원본 연결은 같이 씁니다.
- 팀 프로젝트(파일 메뉴 "팀 프로젝트"): 공유 폴더(동기화 폴더·NAS)에 `project.rea-team.json`과 `edit.lock.json`을 둡니다. "편집 시작"을 누른 한 사람만 고치고, 다른 사람은 읽기 전용으로 보다가 올라온 버전을 2초 안에 받습니다. 실시간 동시 편집은 하지 않습니다.
- 검토(파일 메뉴 "검토 링크 만들기", "검토 댓글 가져오기"): 내보낸 영상과 검토 묶음(`.rea-review.json`)을 검토자에게 보내면, 검토자는 `/review` 페이지에서 타임코드 댓글을 달아 돌려줍니다. 댓글은 시퀀스 마커가 됩니다. "타임코드 이름: 댓글" 줄로 된 글 파일과 CSV도 읽습니다.
- 공용 라이브러리(창 메뉴 "공용 라이브러리"): 색·텍스트 모양·미디어를 모든 프로젝트에서 씁니다. `.rea-library.json`으로 내보내면 그래픽 템플릿까지 담겨 다른 사람에게 줄 수 있습니다.
- 이어 하기(파일 메뉴 "아카이브 가져오기·이어 하기"): 다른 기기에서 내보낸 `.rea.json`·`.rea.zip`을 같은 프로젝트로 엽니다. 이 컴퓨터에 있던 것은 버전 기록에 남깁니다.

### 외부 에이전트 연결(MCP)

Claude 같은 에이전트가 편집기를 도구로 씁니다. 다리 프로그램이 에이전트 쪽에는 MCP 서버(표준 입출력)로, 편집기 쪽에는 이 컴퓨터 안 WebSocket(`ws://127.0.0.1:3199/rea`, 편집기 출처만 받음)으로 붙습니다.

```json
{
  "mcpServers": {
    "rea": { "command": "node", "args": ["/이 프로젝트 폴더/scripts/mcp-bridge.mjs"] }
  }
}
```

애니메틱(시퀀스 메뉴 "고른 그림으로 애니메틱 만들기"): 컨셉아트를 컷 길이만큼 깔아 타이밍을 보고, 샷마다 생성 클립이 나오면 "고른 샷을 고른 미디어로 바꾸기"(또는 `replace_shot`)로 같은 자리에 넣습니다.

Claude Desktop은 `claude_desktop_config.json`, Claude Code는 프로젝트의 `.mcp.json`에 넣습니다. 편집기에서 AI 메뉴 "외부 에이전트 연결(MCP)"을 켜면 연결됩니다. 도구는 어시스턴트 도구 9개(빈 정리·마커·스트링아웃·러프 컷·검색·장면 전환·애니메틱 만들기·샷 목록·샷 바꾸기)와 `get_project`·`select_assets`·`open_sequence`·`get_frame`(프로그램 화면 PNG)·`import_file`(이 컴퓨터 경로의 미디어 가져오기)·직접 그리기 `paint_new`·`paint_draw`·`paint_view`·`paint_layers`·`paint_undo`·`paint_commit`·`paint_list`(아래 "직접 그리기"), `create_image`(그림 만들기: 글 설명으로 Gemini 이미지 모델이 그림, 참고 그림으로 인물·화풍 맞추기, 있는 그림 고치기, 또는 에이전트가 그린 SVG를 PNG로 굳힘. 샷·화면 글·생성용 글은 자산 정보에 남아 애니메틱에 쓰임)·`undo`·`redo`입니다. 에이전트가 한 호출 하나는 작업 내역 하나라 되돌릴 수 있습니다. 포트는 `REA_MCP_PORT`, 받을 출처는 `REA_MCP_ORIGINS`로 바꿉니다.

### 이미지 생성 모델

생성 패널과 `create_image`의 그림은 Google Gemini 이미지 모델이 만든다(환경설정 > AI 연결의 Google API 키). 기본 `gemini-3.1-flash-image`(Nano Banana 2), 고품질은 `gemini-3-pro-image`. Imagen은 2026-08-17에 Gemini API에서 종료돼, 예전 설정은 열 때 새 기본값으로 옮긴다. 해상도 1K·2K·4K(값은 1K 단가 × 1·1.5·2.25), 참고 그림 14장까지. 무료 등급이 없어 키에 결제가 켜져 있어야 한다. 만든 그림에는 Google의 SynthID 표식이 들어간다.

### 직접 그리기(에이전트용 그리기 도구)

에이전트가 외부 모델 없이 그림을 직접 그린다(`src/paint/`). 그림 문서 = 크기 + 레이어(이름·투명도·혼합·보임) + 레이어마다 그리기 명령 목록. 명령으로 다시 그리기 때문에 새로고침 뒤에도 같은 그림이 되고(프로젝트마다 브라우저 저장소 `paint:{프로젝트 id}`), 되돌리기도 명령 단위다.

- 명령: 칠하기(색·선형·원형 그러데이션) · 사각·타원·다각형(곡선)·SVG 패스 · 붓질 7종(round·ink·soft·airbrush·chalk·oil·pencil, 누름·끝 가늘게) · 흩뿌리기(풀잎·잎·별·비·구름·돌·물감 자국, 영역 = 사각·타원·패스·선 띠) · 빛 번짐·빛줄기 · 안개(공기 원근) · 질감 · 비네트 · 흐림 · 글자(앱 웹 글꼴) · 그림 놓기(그림 자산 또는 다른 그림 문서 `paint:이름`) · 잘라 그리기(group clip) · 지우개(blend erase). 모든 명령에 투명도·혼합 14종·가장자리 흐림·씨앗
- 흐름: `paint_new` → `paint_draw`(그릴 때마다 작은 화면 PNG를 돌려받음) → `paint_view`(부분 확대·레이어만) → 고칠 것은 `paint_undo`·`paint_layers` → `paint_commit` = 그림 자산(샷·화면 글·생성용 글이 자산 정보로, 애니메틱에 바로)
- 예: `docs/pipeline-runs/2026-12-17-moses/painted-bush.png`(이 도구로 그린 떨기나무 장면)

애니메이션(같은 그림 문서에 시간 축): `paint_new`에 seconds·fps(기본 24)·margin(화면 밖 여백, 카메라 이동용)을 주면 애니메이션 문서가 된다.

- `paint_animate`: 레이어 키프레임(위치·크기·회전·투명도, 감속 곡선 linear·in·out·inout·hold·overshoot·bounce) · 관절(anchor)과 부모 연결(parent, 컷아웃 리깅: 팔 → 몸) · 흔들림(wiggle) · 카메라 키(패닝·줌·회전) · 레이어 시차(depth: 0 = 화면 고정, 0.3 = 먼 배경, 1.3 = 가까운 앞)
- `paint_draw` cel·cel_t: 프레임별 그림(다음 셀까지 보임). 명령에 `flicker: true` = 프레임마다 난수를 바꿔 다시 그림(불꽃·물보라·필름 질감)
- `paint_view` t·frame(그 시각) · onion(앞뒤 프레임을 빨강·초록으로 겹쳐 간격 확인) · strip(여러 프레임을 한 장에) · `paint_commit` t(그 시각 한 장)
- `paint_render`: 영상 자산(MP4 H.264, 안 되면 WebM VP9) → `replace_shot`으로 애니메틱 샷에
- 레이어 그림은 한 번 그려 기억하고 움직임은 합성 때 행렬로만 바꾸므로 프레임마다 다시 그리지 않는다(flicker 레이어만 다시)
- 예: `docs/pipeline-runs/2026-12-17-moses/parting-sea.mp4`(물벽 갈라짐·모세 팔 리깅·걸어가는 무리·카메라 밀기·시차·물보라 flicker, 5초)

인물(`src/paint/character.ts`·`skin.ts`):

- `shade` 명령: 덩어리 하나에 입체 명암(빛 반대쪽 그림자·밝은 면·테두리 빛·선)
- `paint_character`: 설명(보기 front·three_quarter·side·back, 나이, 체형, 피부·머리·수염·두건·옷·망토, 표정 8종, 자세 6종 또는 관절 각도, 소품, 빛, 걷기·숨쉬기 반복)으로 세부까지 그린 리그 인물. 얼굴(흰자·홍채·동공·반사광·눈꺼풀·속눈썹·눈썹·코·입·나이 주름)·수염 결·머리 결·두건 주름·손가락
- 자연스러운 관절: 팔 위·아래는 보이지 않는 뼈이고, 소매는 어깨·팔꿈치·손목 관절로 매 프레임 한 덩어리 곡선으로 그린다(팔꿈치가 둥글게 휘고, 굽힌 안쪽 주름, 처지는 소매 끝). 치마·띠·망토(옷자락)는 몸과 두 발 위치를 따라 매 프레임 휘어 걸을 때 자락이 두 발을 감싸며 흔들린다(발이 엇갈려도 오므라들지 않음). 다리는 무릎 아래만. 아래팔·손·머리는 따라 움직이기(`follow`: 부모가 돌면 몇 프레임 늦게 따라옴), 걷기는 발 닿을 때 몸이 내려감
- 심볼: 인물을 큰 문서에 그려 장면에 `image {asset: "paint:문서"}`로 놓으면 장면 시각에 맞춰 움직이고(되풀이·offset) 세부가 남는다
- 예: `docs/pipeline-runs/2026-12-17-moses/character-turnaround.png`(4방향) · `moses-walk.mp4`(걷는 심볼이 장면을 가로지름)
