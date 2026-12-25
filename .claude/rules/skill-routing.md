# 상황별 스킬

설치된 스킬이 많고 서로 겹친다. **아래 1순위를 쓴다.** 2순위는 1순위로 안 풀릴 때만.
오타 · 문구 · 값 하나 바꾸기 같은 작은 일에는 스킬을 쓰지 않는다.

## 기획 · 구현

| 상황 | 1순위 | 2순위 |
|---|---|---|
| 새 게임 추가 | `/new-game` | — |
| 규칙 · 기능 아이디어 다듬기 | `superpowers:brainstorming` | — |
| 여러 파일에 걸친 계획 | `superpowers:writing-plans` | `ecc:architect` 에이전트 |
| 규칙 로직 (`rules.ts`) | `superpowers:test-driven-development` | — |
| 버그 | `superpowers:systematic-debugging` | `mattpocock-skills:diagnosing-bugs` |
| 타입 · 빌드 에러 | `ecc:build-error-resolver` 에이전트 | — |
| 느림 · 번들 크기 | `ecc:performance-optimizer` 에이전트 | `ecc:vite-patterns` |
| 라이브러리 사용법 (PeerJS · Firebase · Vite) | `ecc:documentation-lookup` | 공식 문서 웹 검색 |

설계 · 계획 문서는 `docs/superpowers/specs/`, `docs/superpowers/plans/` 에 `날짜-게임id` 로 둔다.

## 화면

| 상황 | 1순위 | 2순위 |
|---|---|---|
| UI 를 만들거나 고칠 때 **항상** | `apple-design` + `.claude/rules/ui.md` | — |
| 애니메이션 다듬기 | `improve-animations` | `emil-design-eng` |
| 화면 비평 · 마감 | `impeccable:impeccable` | `design:design-critique` |
| 화면 문구 | `design:ux-copy` | — |
| 접근성 | `design:accessibility-review` | — |

스킬의 제안이 `ui.md` 와 부딪히면 **`ui.md` 가 이긴다** (팔레트, 금기, 과하게 귀엽지 않게).

## 확인 · 마무리

| 상황 | 쓸 것 |
|---|---|
| 끝냈다고 말하기 전 | `superpowers:verification-before-completion` |
| 브라우저로 직접 확인 | `ecc:browser-qa` (여러 창 띄우는 법은 `network.md`) |
| 검수 | `/review-chain` |
| 하루 마무리 | `/wrap-up` |

## 쓰지 않는 것

- React · Vue · Next · Swift · 백엔드 · DB 스킬: 이 프로젝트는 프레임워크 없는 TypeScript + Canvas 다
- `ecc:gan-*`, 자동 루프: 확인 없이 많이 바꾼다. 파일 단위로 확인하는 방식과 안 맞는다
- `gstack-ship`, PR 만드는 스킬: `master` 에 직접 커밋하고 push 는 Henry 가 한다
