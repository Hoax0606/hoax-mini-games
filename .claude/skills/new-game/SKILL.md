---
name: new-game
description: hoax-mini-games 에 새 미니게임을 추가하는 절차. "새 게임 만들자", "○○ 게임 추가해줘" 처럼 게임을 하나 더 넣을 때 쓴다. 기존 게임을 고칠 때는 쓰지 않는다.
argument-hint: "[게임 이름이나 아이디어]"
---

# 새 게임 추가

대상: $ARGUMENTS

시작하기 전에 `.claude/rules/games.md`, `network.md`, `ui.md` 를 읽는다.
**한 단계씩 만들고 보여준 뒤 다음으로 간다.** 여러 파일을 한꺼번에 쓰지 않는다.

## 1. 규칙 정하기

코드를 쓰기 전에 Henry 와 정한다.

- 인원 (최소 · 최대), 한 판 길이, 이기는 조건
- 방장이 고를 옵션
- 차례 제한 시간, 시간이 다 되면 어떻게 되나
- **누가 나가면 어떻게 되나** (차례 넘기기, 역할이 비는 경우, 끝낼 최소 인원)
- 숨겨야 할 정보와 관전자에게 보여줄 것
- 일본어로도 할 수 있나. 한국어가 규칙 자체인 게임만 `langs: ['ko']`

비슷한 기존 게임을 하나 골라 본보기로 삼는다. 규칙이 복잡하면 `docs/superpowers/specs/` 에 설계를 남긴다.

## 2. 만들기

`src/games/<game-id>/` 안에 이 순서로.

1. `rules.ts` + `rules.test.ts` — 순수 규칙. 테스트를 먼저 쓴다. 차례인 사람이 나가는 경우도 넣는다
2. `netSync.ts` — 메시지. 접두어가 다른 게임과 안 겹치는지 grep 으로 확인한다
3. `index.ts` — `GameModule` 구현
   - `start` 끝에서 게스트가 hello 를 보내고, 호스트는 전체 상태로 답한다
   - `onPeerLeft` 는 꼭 구현한다. 타이머나 물리처럼 시간이 흐르는 게임이면 `setPaused` 도
   - `destroy` 에서 타이머 · 리스너 · 붙인 DOM · BGM 을 정리한다
   - 선은 `randomStartIndex`
4. `render.ts` — 그리기. 조작은 마우스와 손가락 둘 다 되게
5. `thumbnail.svg`

## 3. 연결하기

- [ ] `src/games/registry.ts` — 썸네일 import, `meta`, `load`
  - `help` 를 꼭 채운다. 이것만 읽고 한 판을 할 수 있어야 한다. `goal` 한 줄, `steps` 는 한 줄에 한 가지
  - `categories` 최소 1개. 말을 섞으면 안 되는 게임이면 `noChatInGame`
- [ ] `src/screens/resultScreen.ts` — 순위 · 역할처럼 보여줄 게 있으면 `parseXxxSummary` 와 `buildXxxResultHTML` 을 만들고 분기에 넣는다. `summary.gameId` 로 구분한다. 없으면 기본 2인 점수판이 뜬다
- [ ] 문구를 `t()` 로 감싸고 `src/data/i18n/ja.json` 에 **이 게임 문구만** 손으로 넣는다. `node tools/i18n.mjs sync` 는 쓰지 않는다 — 단어 게임용 한국어 낱말 1,800여 개까지 빈칸으로 들어간다
- [ ] `src/data/changelog.ts` — `kind: 'game'` + `gameId`
- [ ] 효과음은 기존 것부터 쓴다. 새 BGM 은 Henry 가 원할 때만

## 4. 확인

`npm run dev:test` 로 창을 여러 개 띄운다. 띄우는 법은 `network.md`.

- [ ] 최소 인원과 최대 인원으로 한 판을 끝까지
- [ ] 차례인 사람이 나감 / 방장이 나감 / 끊겼다가 다시 붙음
- [ ] 도중에 관전으로 들어옴. 남의 비밀이 다른 플레이어에게 안 가는지도 본다
- [ ] 정지했다가 재개하면 남은 시간이 맞음
- [ ] 결과 화면, 그리고 이어서 한 판 더
- [ ] `1280×620`, `844×390`, `390×844` 에서 잘리는 곳이 없음

끝나면 `/review-chain` (새 게임은 3차까지).
