---
paths:
  - "src/games/**"
---

# 게임 규칙

색 · 금기 · 폰 · 문구는 `ui.md`, 메시지 · 이탈 · 재연결은 `network.md`. 새 게임 추가 순서는 `new-game` 스킬.

## 파일 역할

| 파일 | 맡는 것 |
|---|---|
| `index.ts` | `GameModule` 구현. 입력, 루프, 화면 붙이기 |
| `rules.ts` | 순수 규칙. DOM · 네트워크를 모른다. 테스트는 `rules.test.ts` |
| `render.ts` | Canvas 그리기 |
| `netSync.ts` | 메시지 `encodeXxx` / `decodeXxx` |
| `thumbnail.svg` | 목록 카드 그림 |

공용 도구는 `_shared/` 에 있다. 새로 짜기 전에 먼저 본다.

- `randomStartIndex` — 선은 방장 고정이 아니라 매판 무작위. 자리 순서는 그대로 두고 출발점만 바꾼다
- `fitContain` / `fitScreenToLogical` — 비율을 지켜 캔버스에 맞추고, 입력 좌표를 되돌린다
- `bindDrag`, `mountTouchPad` — 드래그와 폰 화면 버튼

참고할 게임: 2인 호스트 판정은 `air-hockey/`, N인 각자 시뮬레이션은 `battle-tetris/`.

## Canvas

- `devicePixelRatio` 를 곱해 캔버스 크기를 잡고, `ResizeObserver` 로 리사이즈에 대응한다
- 논리 좌표로 그린다. 가로 · 세로를 따로 늘리면 채팅을 열 때 그림이 찌부러지니 `fitContain` 을 쓴다
- 셀: fill + 1px stroke + 위쪽 안에 흰색 반투명 하이라이트 (큰 셀만)
- 폰트: `'Pretendard', 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif`

## 플레이어 색 (Canvas 에 직접 적는다)

| 자리 | 색 | stroke | deep |
|---|---|---|---|
| 1P · 호스트 | 민트 `#6ed9b3` | `#2e8a70` | `#1f6a55` |
| 2P · 게스트 | 노랑 `#ffd454` | `#c49a1f` | `#8e6f10` |
| 3P | 라벤더 `#b89aff` | `#7a5fc7` | |
| 4P | 하늘 `#5b9cff` | `#3f78c9` | |
| 5P | 주황 `#ff9f43` | `#cf7417` | |

2인 대결은 **민트 vs 노랑**. 에어하키 퍽은 윗면 `#ff6b9e` / 옆면 `#c93d73` / stroke `#a82a5c`.
밝은 핫핑크 퍽은 Henry 가 정한 예외라 그대로 둔다. 와인색으로 바꾸지 말 것.

## 썸네일 SVG

레퍼런스: `air-hockey/thumbnail.svg`, `battle-tetris/thumbnail.svg`

- `viewBox="0 0 320 200"`, 배경 `rx="22"`, 그라데이션 `#ddf2ef → #fff8e1`
- 네 모서리 근처에 점 4개 (`#c5e8e1` / `#ffeeb8` / `#8ccfc6`), 별 path 2개
- 드롭섀도 `flood-color="#3a6b63"`
- 가운데에 주요 그림, 주변에 작은 보조 그림을 비스듬히

## 자주 났던 버그

- **차례 건너뜀**: `alive.indexOf(currentTurn)` 은 그 사람이 죽었거나 나갔으면 `-1` 이라 맨 앞으로 튄다. 자리 번호 기준으로 다음 칸부터 훑는다
- **고주사율에서 빨라지는 물리**: 프레임마다 한 스텝씩 돌리면 144Hz 에서 몇 배 빨라진다. 고정 스텝 누적기를 쓰고 한 번에 쌓이는 시간에 상한(0.25초)을 둔다
- **정지 후 물리가 멈춤**: 루프가 정지 중에도 `lastFrameTime` 을 갱신하면 `setPaused` 에서 또 보정하지 않는다. 정지 중 안 바뀌는 시작 시각(`turnStartedAt` 등)만 보정한다
- **한글 IME 에서 키가 안 먹음**: IME 가 켜져 있으면 `e.key` 가 `'Process'` 로 온다. 게임 키는 `e.code` 로 받는다
- **채팅 중 포커스 뺏김**: 입력칸에 바로 `focus()` 하지 말고 `ui/focus.ts` 의 `focusSoon` 을 쓴다

## Henry 가 정한 것 (되돌리지 말 것)

- 에어하키: 카운트다운 없음. 퍽은 누가 칠 때까지 멈춰 있다. 퍽 자동 리셋도 없음
- 사과 게임: 게임 중 상대 점수를 안 보여준다. 드래그 합계 숫자 · 색 힌트도 없음
- 자주 반복되는 조작(좌우 이동, 소프트드롭)에는 소리를 안 넣는다
