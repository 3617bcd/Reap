# 메시 리그 배우 시험대

앱을 빌드하지 않고 `src/paint/rig/` 원화·동작을 바로 그려 보는 도구. 클라우드 작업 공간 기준 경로(`/home/claude/...`)로 적혀 있다.

1. 이 폴더를 `/home/claude/harness/`로 복사, 프로젝트는 `/home/claude/w/rea-premiere/`(npm ci 끝난 상태)
2. `mkdir -p /home/claude/tools && cd /home/claude/tools && npm i esbuild@0.25`
3. `./build.sh` (번들)
4. 정지 그림: `node shoot.mjs out.png '{"height":640,"x":230,"y":670,"actions":[...]}' '[0,8,16]' 460 700`
5. 영상: `node film.mjs out.mp4 '<spec>' 프레임수 가로 세로 1` (1 = 인물 따라가기, 0 = 고정, scene = 사막 배경)
