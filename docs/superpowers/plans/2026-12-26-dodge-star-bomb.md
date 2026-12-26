# 똥 피하기 공격 아이템 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ⭐ 을 먹으면 살아 있는 상대 한 명에게 왕똥을 보내는 아이템을 넣는다.

**Architecture:** ⭐ 과 왕똥은 기존 `Faller` 를 재사용하고 각자 화면에서 시뮬레이션한다. 누가 맞을지만 호스트가 정한다. 시각은 모두 `simT` (초) 기준.

**Tech Stack:** TypeScript, Canvas, PeerJS, Vitest. 의존성 추가 없음.

**Spec:** `docs/superpowers/specs/2026-12-26-dodge-star-bomb-design.md`

## Global Constraints

- 기존 똥 낙하 패턴은 시드가 같으면 지금과 똑같아야 한다
- ⭐ 8초쯤마다, 경고 1초, 왕똥 3배 크기, 겹치면 1.5초 간격
- 문구는 `t()` 로 감싸고 `ja.json` 에 이 게임 문구만 손으로 넣는다
- 캔버스에 이모지를 쓰지 않는다. ⭐ 도 도형으로 그린다
- 파일 하나를 끝낼 때마다 Henry 에게 보여준다. 커밋은 Henry 가 시킬 때만 한다

## Review Focus

- 폭탄 여러 개가 동시에 옴 → 1.5초 간격으로 차례로 (Task 1)
- 같은 ⭐ 메시지가 두 번 옴 → 폭탄은 하나만 (Task 2)
- 죽은 사람이나 관전자가 보낸 ⭐ → 무시 (Task 2)
- 경고 중에 정지 → 재개하면 남은 시간부터 이어짐 (Task 2)
- 혼자 하거나 혼자 살아남음 → ⭐ 이 안 보이고 먹히지도 않음 (Task 2)

---

### Task 1: 규칙

**Files:** Modify `src/games/dodge/rules.ts` · Create `src/games/dodge/rules.test.ts`

**Interfaces (Produces):**

```ts
export const STAR_SIZE = 28;
export const BOMB_SIZE = FALLER_SIZE * 3; // 90
export const BOMB_WARN_S = 1;
export const BOMB_GAP_S = 1.5;
export function touches(playerX: number, t: number, f: Faller, pad?: number): boolean; // pad 기본 HIT_PADDING
export function createStarSpawner(seed: number): { fallers: Faller[]; ensure(t: number): void };
export function nextBombWarnT(lastWarnT: number | null, t: number): number;
export function aimBomb(playerX: number, warnT: number): Faller;
export function pickTarget(entries: { peerId: string; dead: boolean }[], from: string, rand?: () => number): string | null;
```

- [ ] **Step 1: 실패하는 테스트**
  - `똥 패턴은 그대로`: 고치기 **전** 코드로 시드 1234, `ensure(30)` 의 첫 3개와 총 개수를 뽑아 값으로 박는다
  - `같은 시드면 ⭐ 도 같다`: 두 번 만든 `fallers` 가 `toEqual`
  - `⭐ 간격`: `ensure(60)` 에서 이웃한 `spawnT` 차이가 모두 6.5 이상 9.5 이하, x 는 0 이상 `FIELD_W - STAR_SIZE` 이하
  - `폭탄 간격`: `nextBombWarnT(null, 10) === 10`, `(10, 10.2) === 11.5`, `(10, 20) === 20`
  - `왕똥 조준`: `aimBomb(200, 5)` 는 `size 90`, `x 172`, `spawnT 6`. `aimBomb(0, 5).x === 0`, `aimBomb(FIELD_W - PLAYER_W, 5).x === FIELD_W - 90`
  - `안 움직이면 맞고 비키면 산다`: 6초부터 8초까지 0.01초씩 훑어 `touches(200, …)` 는 한 번 이상 참, `touches(300, …)` 는 늘 거짓
  - `대상 고르기`: 자신과 죽은 사람은 안 나온다. 남은 상대가 없으면 `null`
- [ ] **Step 2:** `npx vitest run src/games/dodge` → 새 함수가 없어 실패
- [ ] **Step 3: 구현.** `isHit` 는 `fallers.some((f) => touches(…))` 로 바꾼다. ⭐ 은 `mulberry32(seed ^ 0x57a2)` 로 따로 만들고 첫 등장 6초, 간격 `8 + (rand() - 0.5) * 3`, 속도 220. 왕똥 속도는 700
- [ ] **Step 4:** 같은 명령 → 통과. `npm run typecheck` → 에러 0

### Task 2: 메시지와 진행

**Files:** Modify `src/games/dodge/netSync.ts`, `src/games/dodge/index.ts` · Create `src/games/dodge/index.test.ts`

**Interfaces (Produces):**

```ts
// netSync.ts
StartPayload.items: boolean               // 값이 없으면 false
encodeStar(p: { peerId: string; n: number }): GameMessage   // dg:star, 게스트 → 호스트 (target 필수)
decodeStar(msg): { peerId: string; n: number } | null       // n 은 0 이상 정수
encodeBomb(p: { from: string }): GameMessage                // dg:bomb, 호스트 → 맞을 사람 (target 필수)
decodeBomb(msg): { from: string } | null
// render.ts 의 RenderState 에 더할 것
stars: Faller[];                                            // 안 먹은 것만. 상대가 없으면 []
bombs: { from: string; warnT: number; faller: Faller }[];
```

- [ ] **Step 1: 실패하는 테스트** (`indian-poker/index.test.ts` 방식의 가짜 ctx)
  - `⭐ 을 받으면 살아 있는 상대에게 dg:bomb 하나`
  - `같은 번호가 다시 오면 무시`
  - `죽은 사람 · 명단에 없는 사람이 보내면 무시`
  - `items 가 off 면 무시`
  - `정지한 동안 경고 시각이 안 흐른다`
  - `혼자 남으면 ⭐ 이 빈 배열`
- [ ] **Step 2:** `npx vitest run src/games/dodge` → 실패
- [ ] **Step 3: 구현**
  - 옵션은 `roomOptions['items'] !== 'off'`. `dg:start` 를 보내는 두 곳 모두에 싣는다
  - ⭐ 판정은 `touches(…, 0)` 으로 넉넉하게. 먹은 번호는 `Set` 에 넣는다
  - 호스트가 먹거나 맞을 때는 메시지 없이 같은 함수를 바로 부른다
  - 받은 폭탄은 `nextBombWarnT` 로 줄을 세우고, `simT` 가 그 시각이 되면 그때 위치로 `aimBomb`. 맞으면 똥에 맞은 것과 같은 탈락 처리
  - 소리: 먹으면 `goal`, 경고가 뜨면 `tetris_garbage`
- [ ] **Step 4:** 테스트 통과, typecheck 에러 0

### Task 3: 화면

**Files:** Modify `src/games/dodge/render.ts`

- [ ] **Step 1:** ⭐ 은 노랑 `#ffd454`, 테두리 `#c49a1f` 별 도형. 왕똥은 `drawPoop` 을 크기 90 으로
- [ ] **Step 2:** 경고는 떨어질 자리에 세로 띠와 바닥 그림자, 필드 위쪽 가운데에 `t('{0}의 똥폭탄!', from)`. 긴 닉네임은 `ellipsize`. 색만으로 알리지 않고 글자를 같이 쓴다. 깜빡이지 않는다
- [ ] **Step 3:** 1280×620, 844×390, 390×844 에서 띄워 본다 → HUD 와 안 겹치고 안 잘림

### Task 4: 옵션 · 도움말 · 변경 로그

**Files:** Modify `src/games/registry.ts`, `src/data/i18n/ja.json`, `src/data/changelog.ts`, `HANDOFF.md`

- [ ] **Step 1:** `roomOptions` 에 `items` "공격 아이템": `on` "켜기", `off` "끄기", 기본 `on`
- [ ] **Step 2:** `help.steps` 에 "⭐을 먹으면 살아 있는 상대 한 명에게 왕똥이 떨어져요." 와 "내 머리 위에 경고가 뜨면 1초 안에 비켜요."
- [ ] **Step 3:** 변경 로그 새 항목 `2026-12-26-dodge-star`, 일본어 번역, HANDOFF 후보에서 이 항목 삭제
- [ ] **Step 4:** `npm run typecheck`, `npm test`, `npm run build` 통과. `node tools/i18n.mjs` 에 새 문구가 빠졌다고 안 나옴

### Task 5: 창 여러 개로 확인

- [ ] 로컬 서버로 창 3개: ⭐ 보내기 · 받기, 맞을 사람 나감, 정지 후 재개, 끊겼다 재접속, 관전, 옵션 끄기, 혼자 하기
- [ ] `/review-chain` 2차까지 (게임 하나의 규칙 · 화면)
