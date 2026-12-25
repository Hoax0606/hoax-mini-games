---
paths:
  - "index.html"
  - "src/ui/**"
  - "src/screens/**"
  - "src/games/**/index.ts"
  - "src/games/**/render.ts"
---

# 화면(UI) 규칙

색 값의 원본은 `src/ui/theme.css` 의 `:root` 다. 여기는 **언제 무엇을 쓰나**만 적는다.
캐릭터 색 · 썸네일 · Canvas 렌더 규약은 `games.md`.

## 색

**주색 = 청록, 포인트 = 노랑.** 핑크는 2026-11-17 에 전면 제거했다. 다시 쓰지 말 것.
CSS 에 색을 직접 박지 않는다. Canvas 안에서는 변수를 못 쓰니 예외.

시맨틱 변수를 먼저 찾고, 맞는 게 없을 때만 램프를 쓴다.

| 용도 | 변수 |
|---|---|
| 기본 액션 (버튼 · 링크) | `--accent` / `--accent-hover` / `--accent-soft` |
| "지금 여기" 상태 (선택됨 · 내 차례 · 내 메시지) | `--highlight` / `--highlight-soft` / `--highlight-ink` |
| 경고 · 위험 | `--warn` / `--warn-soft`, `--danger` / `--danger-soft` |
| 배경 | `--bg-main` / `--bg-card` / `--bg-subtle` / `--bg-inset` |
| 테두리 | `--border` / `--border-soft` |

| 램프 | 역할 |
|---|---|
| `--teal-50` ~ `--teal-500` | 주색 |
| `--yellow-100` ~ `--yellow-500` | 포인트. 연노랑은 글자색으로 못 쓴다. 노랑 배경 위 글자는 `--yellow-500` |
| `--mint-{100,200,300,500}` | 성공 · 준비완료 전용. 밝은 배경 위 글자는 `--mint-500` |
| `--lavender-{100,200,300}` | 보조. 2등 · 무승부 · 시민역할 같은 게임별 의미색 |
| `--sky-{100,200,300}` | 보조 |

**노랑은 아껴 쓴다.** 여기저기 뿌리면 청록이 죽는다. 지금 쓰는 곳: 로고 그라데이션 ·
배경 글로우 · 선택된 게임 카드 · 포트리스 무기 선택 · 라이어게임 현재 차례 ·
내 채팅 버블 · 테트리스 결과 내 행.

⚠️ `index.html` 부트 스플래시는 theme.css 보다 먼저 떠서 변수를 못 쓴다. 아래 값을 직접
박아놨으니 theme.css 에서 바꾸면 같이 고친다. 안 그러면 앱이 뜨는 순간 색이 튄다.
`--teal-50` · `--teal-100` · `--teal-300` · `--teal-400` · `--yellow-100` · `--yellow-400` · `--text-muted`

## 금기 (과거 피드백)

| 하지 말 것 | 대신 |
|---|---|
| 방사 그라데이션 + 반투명 광택 ("젤리 느낌") | 솔리드 단색 + 얇은 옆면 오프셋 |
| 캐릭터 귀 · 얼굴 · 표정 · 볼터치 | 단순한 도형. "과하게 귀여울 필요 X" |
| 경고 · 오류를 핑크로 | `--warn`(주황) / `--danger`(빨강) |
| 높이 고정 영역에서 `justify-content: center` | `justify-content: safe center`. 그냥 center 는 넘칠 때 위쪽이 잘리고 스크롤로도 못 본다 (2026-11-20 꼬들 제보) |
| 칸 · 보드 크기를 폭만 보고 정하기 | `vh` 도 같이 본다. 노트북 + 윈도 배율 125~150% 면 세로가 500~650px 뿐이다 |

## 폰

- 폰 스타일은 `theme.css` 맨 아래 `pointer: coarse` 블록에만 둔다. PC 에는 안 걸려야 한다.
- 폰 조건을 바꾸면 `src/ui/device.ts` 의 `isPhone()` 도 같이 바꾼다.
- 캔버스 드래그는 `games/_shared/dragInput.ts` 의 `bindDrag`. `mousemove` 는 터치 드래그에서 안 온다.
- 키보드 전용 조작에는 `games/_shared/touchPad.ts` 의 `mountTouchPad` 로 화면 버튼을 붙인다.

## 문구

- 화면 문구는 한국어로 쓰고 `t('방 만들기')` 처럼 감싼다. 한국어 원문이 번역 키다.
- 원문을 고치면 일본어 번역이 끊긴다. 문구를 손봤으면 `node tools/i18n.mjs` 로 빠진 번역을 확인한다.
- 닉네임 · 채팅처럼 남이 보낸 값을 innerHTML 에 넣을 땐 `ui/escape.ts` 의 `escapeHtml` 을 거친다.

## 이미 있는 것 (새로 만들지 말 것)

`ui/confirm.ts` 확인창 · `ui/toast.ts` 토스트 · `ui/icons.ts` 아이콘 · `ui/helpDialog.ts` 도움말 ·
`ui/focus.ts` 의 `focusSoon` (채팅 치는 중에 포커스를 뺏지 않는다)

## 끝내기 전에

아래 크기에서 직접 띄워 확인한다. 큰 모니터에서만 보면 문제가 안 드러난다.

- `1280×620`: 스크롤 없이 다 보이는지
- `844×390`(폰 가로), `390×844`(폰 세로): 잘리는 곳이 없고 버튼이 눌리는지
