# git · 배포 규칙

## push

- **push 는 Henry 가 직접 한다.** 시키지 않으면 push 하지 않고, 하자고 먼저 묻지도 않는다
- `master` 에 push 하면 바로 배포된다 (GitHub Actions). 타입체크 · 테스트 · 빌드 중 하나라도 실패하면 배포가 멈춘다
- 배포 주소: https://hoax0606.github.io/hoax-mini-games/

## 커밋 메시지

- `종류: 한국어 설명`. 게임 하나만 고쳤으면 `fix(kordle): …` 처럼 게임 id 를 붙인다
- 종류: `feat` · `fix` · `style` · `refactor` · `perf` · `docs` · `chore` · `balance`
- 제목은 코드가 아니라 **무엇이 달라졌는지**로 쓴다. 예) `fix(pop-up-pirate): 구멍을 눌러도 안 꽂히던 것`
- 큰 변경은 본문에 항목으로 적고, **확인 못 한 것**도 적는다. 예) `실기기 테스트는 아직이다`
- **Claude 서명을 넣지 않는다**: `Co-Authored-By`, "Generated with Claude Code", 🤖. PR 본문도 같다

## 커밋 전에

1. `npm run typecheck` 와 `npm test` 를 돌린다. `npm run build` 는 타입체크를 안 한다
2. 관련 없는 파일이 섞였는지 `git status` 로 본다. 스크린샷 · 임시 파일은 넣지 않는다
3. 사용자 눈에 보이는 변경이면 `src/data/changelog.ts` 에 적는다

공개 저장소다. 키 · 비밀번호 · 개인정보를 올리지 않는다.

## 변경 로그

손으로 적는 파일이다. 안 적으면 접속 팝업에도 변경 로그 화면에도 안 떠서 친구들은 뭐가 바뀐지 모른다.

- 맨 위에 넣는다. `id` 는 한 번 정하면 바꾸지 않는다
- 새 게임은 `kind: 'game'` + `gameId`. 그래야 썸네일 카드가 같이 나온다
- 같은 날 항목에 줄만 더하면 이미 "다시 보지 않기" 를 누른 사람에겐 안 뜬다. 알릴 만한 변경이면 항목을 새로 만든다
- 리팩터링 · 주석 · 테스트처럼 화면에 안 드러나는 건 적지 않는다

## 되돌리기 어려운 것

파일 삭제처럼 되돌리기 어려운 일은 먼저 물어본다.
`git reset --hard`, `git clean`, force push, `rm -rf` 는 `.claude/settings.json` 이 막는다.
다른 명령으로 돌아가지 말고, 꼭 필요하면 Henry 에게 직접 실행해 달라고 한다.
