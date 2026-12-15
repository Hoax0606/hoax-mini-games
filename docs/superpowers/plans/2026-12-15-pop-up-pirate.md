# 통아저씨 (pop-up-pirate) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 통에 칼을 꽂다가 아저씨를 튀어나오게 한 사람이 꼴찌가 되는 1~10인 운 게임을 Hoax Minigames 에 추가한다.

**Architecture:** 호스트 권위 턴제. 호스트가 당첨 칸을 혼자 들고 있고 공개 전까지 전선에 싣지 않는다. 게스트는 "이 칸에 꽂겠다" 는 의도만 보낸다. 화면은 캔버스를 숨기고 DOM 으로 그리며, 통은 CSS 3D 로 세운 원기둥이다.

**Tech Stack:** Vite + TypeScript + CSS 3D transforms + PeerJS. **새 의존성 없음.** 테스트는 Vitest.

**스펙:** `docs/superpowers/specs/2026-12-15-pop-up-pirate-design.md`

## Global Constraints

- **새 의존성 추가 금지.** three.js 는 쓰지 않는다. CSS 3D 변환만 쓴다.
- **당첨 칸은 공개 전까지 `pp:pop` / `pp:spy` 외 어떤 메시지에도 실리지 않는다.**
- **시간 초과 자동 꽂기는 당첨을 피하지도 노리지도 않는다.** 남은 빈 칸 중 균등 무작위.
- 이모지 금지 — 아이콘은 인라인 SVG.
- 주석은 한국어로, **왜 그렇게 짰는지**를 적는다. 단순한 코드엔 주석을 달지 않는다.
- UI 요소(버튼·패널·글자)는 `src/ui/theme.css` 변수를 쓴다. 통 나무색처럼 **게임 고유 아트**는 `render.ts` 안에 상수로 둔다 (페루도 보드와 같은 취급).
- 높이 고정 영역에서 `justify-content: safe center`.
- **`1280×620` 에서 스크롤 없이 다 보여야 한다.**
- `npm run build` 는 `vite build` 뿐이라 **타입 검사를 하지 않는다.** 모든 변경은 게임을 켜서 확인한다.
- 커밋 메시지에 `"` 문자를 쓰지 않는다.
- 푸쉬는 사용자가 명시적으로 승인할 때만.

## 테스트 방 만드는 법

**비공개방**으로 만들고, 탭마다 `localStorage` 의 `hoax:nickname` 을 `테스트하는중1` / `테스트하는중2` / `테스트하는중3` 으로 둔다.
로컬 전용 환경은 이미 있다: `npm run dev:test` (= `vite --mode test`, `.env.test` 가 로컬 PeerServer 를 쓰고 Firebase 방 디렉토리를 끈다). PeerServer 는 `peerserver/` 에서 따로 띄운다.

---

## File Structure

| 파일 | 책임 |
|---|---|
| `src/games/pop-up-pirate/rules.ts` | 상수와 순수 함수. 네트워크·DOM 참조 없음 |
| `src/games/pop-up-pirate/rules.test.ts` | Vitest. 브라우저로 못 잡는 것만 |
| `src/games/pop-up-pirate/netSync.ts` | 메시지 타입 + encode/decode 쌍 |
| `src/games/pop-up-pirate/render.ts` | 2.5D 통 DOM. 상태를 받아 그리고 클릭을 콜백으로 올린다 |
| `src/games/pop-up-pirate/index.ts` | `GameModule`. 호스트 상태 기계 + 게스트 수신 |
| `src/games/pop-up-pirate/thumbnail.svg` | 320×200 썸네일 |
| `src/games/registry.ts` | 엔트리 추가 (수정) |
| `src/screens/resultScreen.ts` | 꼴찌 표시 (수정, **두 군데**) |
| `src/data/changelog.ts` | 출시 항목 (수정) |
| `src/data/i18n/ja.json` | 일본어 (수정) |

`rules` → `netSync` → `render` → `index` 순으로 의존한다. 역방향 import 는 없다.

---

## Task 1: 규칙 — 순수 로직과 테스트

**Files:**
- Create: `src/games/pop-up-pirate/rules.ts`
- Test: `src/games/pop-up-pirate/rules.test.ts`

**Interfaces:**
- Consumes: 없음
- Produces: `SLOTS`, `COLUMNS`, `ROWS`, `TURN_MS`, `MIN_PLAYERS`, `MAX_PLAYERS`, `Rng`, `pickSlot(available, rng)`, `emptySlots(filled)`, `slotColumn(slot)`, `slotRow(slot)`, `slotAngleDeg(slot)`, `nextTurn(order, current, alive)`

- [ ] **Step 1: 실패하는 테스트를 쓴다**

`src/games/pop-up-pirate/rules.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import {
  SLOTS, COLUMNS, ROWS, TURN_MS,
  pickSlot, emptySlots, slotColumn, slotRow, slotAngleDeg, nextTurn,
} from './rules';

describe('보드 모양', () => {
  it('칼 구멍은 24개, 12방향 2단이다', () => {
    expect(SLOTS).toBe(24);
    expect(COLUMNS * ROWS).toBe(SLOTS);
    expect(COLUMNS).toBe(12);
  });

  it('구멍마다 방향과 단이 유일하게 정해진다', () => {
    const seen = new Set<string>();
    for (let s = 0; s < SLOTS; s += 1) seen.add(`${slotColumn(s)}:${slotRow(s)}`);
    expect(seen.size).toBe(SLOTS);
  });

  it('방향 간격은 30도다', () => {
    expect(slotAngleDeg(0)).toBe(0);
    expect(slotAngleDeg(1)).toBe(30);
    // 같은 방향의 위아래 두 칸은 각도가 같다
    expect(slotAngleDeg(COLUMNS)).toBe(slotAngleDeg(0));
  });
});

describe('emptySlots', () => {
  it('꽂힌 칸을 뺀 나머지를 돌려준다', () => {
    expect(emptySlots(new Set([0, 5, 23]))).toHaveLength(SLOTS - 3);
    expect(emptySlots(new Set([0, 5, 23]))).not.toContain(5);
  });
});

describe('pickSlot', () => {
  // 이 함수가 당첨 칸 뽑기와 시간 초과 자동 꽂기 **둘 다**를 맡는다.
  // 당첨을 인자로 받지 않는 게 핵심이다 — 받을 수가 없으니 편향될 수가 없다.
  it('후보 안에서만 고른다', () => {
    const avail = [3, 7, 11];
    for (let i = 0; i < 200; i += 1) expect(avail).toContain(pickSlot(avail, Math.random));
  });

  it('후보가 하나면 그 칸이다 (마지막 한 칸은 반드시 터진다)', () => {
    expect(pickSlot([17], Math.random)).toBe(17);
  });

  it('균등하다 — 어느 칸도 치우치지 않는다', () => {
    const counts = new Array(SLOTS).fill(0);
    const all = Array.from({ length: SLOTS }, (_, i) => i);
    const N = 24_000;
    for (let i = 0; i < N; i += 1) counts[pickSlot(all, Math.random)] += 1;
    const expected = N / SLOTS;              // 1000
    for (const c of counts) {
      expect(c).toBeGreaterThan(expected * 0.8);
      expect(c).toBeLessThan(expected * 1.2);
    }
  });

  it('후보가 비면 null 이다', () => {
    expect(pickSlot([], Math.random)).toBeNull();
  });
});

describe('nextTurn', () => {
  const order = ['a', 'b', 'c', 'd'];

  it('순서대로 넘어간다', () => {
    expect(nextTurn(order, 'a', new Set(order))).toBe('b');
    expect(nextTurn(order, 'd', new Set(order))).toBe('a');
  });

  it('나간 사람은 건너뛴다', () => {
    expect(nextTurn(order, 'a', new Set(['a', 'c', 'd']))).toBe('c');
  });

  it('혼자 남으면 자기 차례다 (1인 연습도 이 경로로 돈다)', () => {
    expect(nextTurn(order, 'b', new Set(['b']))).toBe('b');
  });

  it('아무도 안 남으면 null 이다', () => {
    expect(nextTurn(order, 'b', new Set())).toBeNull();
  });
});

describe('TURN_MS', () => {
  it('20초다 — 구멍 하나 고르는 데 그 이상은 필요 없다', () => {
    expect(TURN_MS).toBe(20_000);
  });
});
```

- [ ] **Step 2: 실패를 확인한다**

Run: `npm test -- pop-up-pirate`
Expected: FAIL — `Cannot find module './rules'`

- [ ] **Step 3: `rules.ts` 를 쓴다**

```ts
/**
 * 통아저씨 순수 로직
 *
 * 네트워크도 DOM 도 참조하지 않는다. 여기 있는 건 거의 전부 **확률**이라
 * 화면으로는 틀린 걸 알아챌 수가 없다 — 편향돼도 화면은 멀쩡해 보인다.
 * 그래서 전부 테스트로 덮는다.
 */

/** 칼 구멍 수. 원작 그대로 24개 */
export const SLOTS = 24;
/** 둘레 방향 수 */
export const COLUMNS = 12;
/** 한 방향에 위아래 두 칸 */
export const ROWS = 2;

export const MIN_PLAYERS = 1;
export const MAX_PLAYERS = 10;

/** 한 턴 제한시간. 구멍 하나 고르는 일이라 짧다 */
export const TURN_MS = 20_000;

/** 0 이상 1 미만을 돌려주는 난수원. 테스트에서 갈아끼울 수 있게 인자로 받는다 */
export type Rng = () => number;

/** 구멍 번호 → 둘레 방향 (0 ~ COLUMNS-1) */
export function slotColumn(slot: number): number {
  return slot % COLUMNS;
}

/** 구멍 번호 → 단 (0 = 아래, 1 = 위) */
export function slotRow(slot: number): number {
  return Math.floor(slot / COLUMNS);
}

/** 구멍 번호 → 통을 안 돌렸을 때의 둘레 각도 */
export function slotAngleDeg(slot: number): number {
  return slotColumn(slot) * (360 / COLUMNS);
}

/** 아직 안 꽂힌 구멍들 */
export function emptySlots(filled: ReadonlySet<number>): number[] {
  const out: number[] = [];
  for (let s = 0; s < SLOTS; s += 1) if (!filled.has(s)) out.push(s);
  return out;
}

/**
 * 후보 중 하나를 균등하게 고른다.
 *
 * **당첨 칸 뽑기와 시간 초과 자동 꽂기가 같은 함수를 쓴다.**
 * 당첨 칸을 인자로 받지 않는 게 설계의 핵심이다 — 받을 수가 없으니
 * 호스트가 자기 차례에 당첨을 피하거나 남에게 떠넘길 방법이 없다.
 */
export function pickSlot(available: readonly number[], rng: Rng): number | null {
  if (available.length === 0) return null;
  return available[Math.floor(rng() * available.length)] ?? null;
}

/**
 * 다음 차례.
 * 나간 사람은 건너뛴다. 혼자 남으면 자기 차례가 그대로 돌아온다 (1인 연습).
 */
export function nextTurn(
  order: readonly string[],
  current: string,
  alive: ReadonlySet<string>,
): string | null {
  if (alive.size === 0) return null;
  const at = order.indexOf(current);
  const start = at < 0 ? -1 : at;
  for (let i = 1; i <= order.length; i += 1) {
    const candidate = order[(start + i + order.length) % order.length];
    if (candidate !== undefined && alive.has(candidate)) return candidate;
  }
  return null;
}
```

- [ ] **Step 4: 테스트를 통과시킨다**

Run: `npm test -- pop-up-pirate`
Expected: PASS (전부)

- [ ] **Step 5: 커밋**

```bash
git add src/games/pop-up-pirate/rules.ts src/games/pop-up-pirate/rules.test.ts
git commit -m 'feat(pop-up-pirate): 규칙 로직과 테스트'
```

---

## Task 2: 네트워크 프로토콜

**Files:**
- Create: `src/games/pop-up-pirate/netSync.ts`

**Interfaces:**
- Consumes: `../types` 의 `GameMessage` / `GameResult`
- Produces: `PublicPlayer`, `PublicState`, `PopPayload`, `encodeHello`/`decodeHello`, `encodeStab`/`decodeStab`, `encodeState`/`decodeState`, `encodePop`/`decodePop`, `encodeSpy`/`decodeSpy`, `encodeEnd`/`decodeEnd`

`GameMessage` 는 `{ type: string; payload: unknown }` 이고 **보낸 사람 필드가 없다.** 그래서 게스트 → 호스트 메시지는 `from` 을 payload 에 직접 싣는다 (페루도·다빈치 코드와 같은 방식).

- [ ] **Step 1: `netSync.ts` 를 쓴다**

```ts
/**
 * 통아저씨 네트워크 프로토콜
 *
 * 게스트 → 호스트   pp:hello / pp:stab
 * 호스트 → 게스트   pp:state / pp:pop / pp:spy / pp:end
 *
 * ⚠️ **당첨 칸은 `PublicState` 에 없다. 그게 이 파일의 전부다.**
 *    화면에 안 그려도 메시지에 실리면 개발자도구로 보인다. 그러면 게임이 끝난다.
 *    당첨 칸이 나가는 건 터진 뒤의 `pp:pop` 과, 관전자에게 1:1 로 보내는 `pp:spy` 뿐이다.
 */

import type { GameMessage, GameResult } from '../types';

const T_HELLO = 'pp:hello';
const T_STAB = 'pp:stab';
const T_STATE = 'pp:state';
const T_POP = 'pp:pop';
const T_SPY = 'pp:spy';
const T_END = 'pp:end';

export interface PublicPlayer {
  peerId: string;
  nickname: string;
  /** 좌석 색. 꽂은 칼을 누가 꽂았는지 구분한다 */
  color: string;
  /** 중간에 나간 사람 */
  gone: boolean;
}

export interface PublicState {
  players: PublicPlayer[];
  /** 꽂힌 칼. slot 은 0~23 */
  swords: { slot: number; by: string }[];
  turnPeerId: string;
  /** 이 차례가 끝나는 시각 (Date.now 기준) */
  turnEndsAt: number;
  /** 터진 뒤에는 입력을 막는다 */
  over: boolean;
}

export interface PopPayload {
  /** 터진 칸. **여기서 처음 공개된다** */
  slot: number;
  /** 터뜨린 사람 */
  byPeerId: string;
  byNickname: string;
}

// ── 게스트 → 호스트 ──

export const encodeHello = (from: string): GameMessage => ({ type: T_HELLO, payload: { from } });
export function decodeHello(msg: GameMessage): { from: string } | null {
  if (msg.type !== T_HELLO) return null;
  const p = msg.payload as { from?: unknown };
  return typeof p?.from === 'string' ? { from: p.from } : null;
}

export const encodeStab = (from: string, slot: number): GameMessage =>
  ({ type: T_STAB, payload: { from, slot } });
export function decodeStab(msg: GameMessage): { from: string; slot: number } | null {
  if (msg.type !== T_STAB) return null;
  const p = msg.payload as { from?: unknown; slot?: unknown };
  if (typeof p?.from !== 'string' || typeof p?.slot !== 'number') return null;
  return { from: p.from, slot: p.slot };
}

// ── 호스트 → 게스트 ──

export const encodeState = (state: PublicState): GameMessage => ({ type: T_STATE, payload: state });
export function decodeState(msg: GameMessage): PublicState | null {
  if (msg.type !== T_STATE) return null;
  const p = msg.payload as PublicState | null;
  return p && typeof p === 'object' && Array.isArray(p.players) ? p : null;
}

export const encodePop = (p: PopPayload): GameMessage => ({ type: T_POP, payload: p });
export function decodePop(msg: GameMessage): PopPayload | null {
  if (msg.type !== T_POP) return null;
  const p = msg.payload as PopPayload | null;
  return p && typeof p === 'object' && typeof p.slot === 'number' ? p : null;
}

/** ⚠️ 반드시 `{ target }` 을 붙여 **관전자에게만** 보낸다. 플레이어가 받으면 게임이 끝난다 */
export const encodeSpy = (slot: number): GameMessage => ({ type: T_SPY, payload: { slot } });
export function decodeSpy(msg: GameMessage): number | null {
  if (msg.type !== T_SPY) return null;
  const p = msg.payload as { slot?: unknown };
  return typeof p?.slot === 'number' ? p.slot : null;
}

export const encodeEnd = (r: GameResult): GameMessage => ({ type: T_END, payload: r });
export function decodeEnd(msg: GameMessage): GameResult | null {
  if (msg.type !== T_END) return null;
  const p = msg.payload as GameResult | null;
  return p && typeof p === 'object' && 'summary' in p ? p : null;
}
```

- [ ] **Step 2: 빌드가 깨지지 않는지 본다**

Run: `npm run build`
Expected: 성공. (빌드는 타입 검사를 안 하므로 통과해도 보증은 아니다 — Task 4 에서 켜서 확인한다)

- [ ] **Step 3: 커밋**

```bash
git add src/games/pop-up-pirate/netSync.ts
git commit -m 'feat(pop-up-pirate): 네트워크 프로토콜'
```

---

## Task 3: 2.5D 통 렌더

**Files:**
- Create: `src/games/pop-up-pirate/render.ts`

**Interfaces:**
- Consumes: `./rules` 의 `SLOTS`/`COLUMNS`/`slotColumn`/`slotRow`/`slotAngleDeg`, `./netSync` 의 `PublicState`/`PopPayload`, `../fake-artist/rules` 의 `PLAYER_COLORS`, `../../ui/escape` 의 `escapeHtml`, `../../core/i18n` 의 `t`
- Produces: `class PirateRenderer`
  - `constructor(canvas: HTMLCanvasElement, cb: { onStab(slot: number): void })`
  - `setMyPeerId(id: string): void`
  - `setState(s: PublicState): void`
  - `setSpySlot(slot: number | null): void`
  - `playPop(p: PopPayload): void`
  - `destroy(): void`

### 원기둥을 CSS 로 세우는 법

널빤지 24장을 `rotateY(i×15°) translateZ(R)` 로 둘러 세운다.
널빤지 폭은 `2 × R × tan(π/24)` 라야 틈 없이 맞물린다.

**`backface-visibility: hidden` 이 가림 처리를 공짜로 해준다.** 뒤로 돌아간 널빤지는
앞면이 카메라 반대쪽을 보게 되어 저절로 사라진다. 바깥에서 통을 보면 앞쪽 절반만
보이는 게 맞으니 이게 정확한 동작이다. 구멍과 칼에도 똑같이 건다.

명암은 손으로 계산한다. 널빤지 `i` 가 통 회전 `spin` 일 때 카메라를 보는 정도는
`cos((i×15 + spin) × π/180)` 이고, 이걸 밝기로 쓴다. **이게 없으면 원통이 아니라
납작한 띠로 보인다.**

- [ ] **Step 1: `render.ts` 를 쓴다**

뼈대는 다음과 같다. 전체를 한 번에 쓰되, 아래 구조를 지킨다.

```ts
/**
 * 통아저씨 보드 — DOM + CSS 3D
 *
 * 캔버스를 숨기고 그 부모에 붙인다 (페루도·브루마블과 같은 방식).
 *
 * ## 통
 * 세로 널빤지 24장을 둘레에 세워 원기둥을 만든다. three.js 를 안 쓴 건
 * 통이 단순한 원기둥이고 카메라도 고정이라 얻을 게 그림자 정도뿐인데
 * 의존성이 150KB 넘게 붙기 때문이다.
 *
 * `backface-visibility: hidden` 이 가림을 처리한다 — 뒤로 간 널빤지는 저절로 사라진다.
 * 명암은 `cos(각도)` 로 직접 계산해 입힌다. 이게 빠지면 원통으로 안 보인다.
 *
 * ## 누설 금지
 * **당첨 칸은 호스트만 안다.** 이 렌더러는 `setSpySlot()` 으로 받았을 때만
 * 표시하고, 그 호출은 관전자에게만 간다 (index.ts 참고).
 */

import { SLOTS, COLUMNS, slotColumn, slotRow, slotAngleDeg } from './rules';
import type { PublicState, PopPayload } from './netSync';
import { escapeHtml } from '../../ui/escape';
import { t } from '../../core/i18n';

/** 통 나무색 — 게임 고유 아트라 theme.css 변수를 쓰지 않는다 (페루도 보드와 같은 취급) */
const WOOD = '#b5793c';
const WOOD_DARK = '#8a5526';
const HOOP = '#6b6f76';
const HOLE = '#2a1a0e';

/** 앞쪽 몇 도까지 클릭을 받을지. 옆으로 누운 구멍은 정확히 누르기 어렵다 */
const CLICKABLE_HALF_ANGLE = 75;
/** 칼이 위로 들린 각도. 0 이면 앞쪽 칼이 카메라를 정면으로 찔러 안 보인다 */
const SWORD_TILT_DEG = 22;
/** 카메라가 통을 살짝 내려다본다 */
const SCENE_TILT_DEG = 12;
```

### 변환 수식 — 여기가 제일 틀리기 쉽다

나머지는 평범한 DOM 이지만 이 세 줄은 순서를 바꾸면 통이 무너진다.

```ts
/** 단(0=아래, 1=위)을 통 중심 기준 위아래로 벌린다 */
const rowOffsetPx = (s: number): number => (slotRow(s) === 0 ? rowGap : -rowGap);

/** 널빤지 i (i = 0..23). 폭은 2·R·tan(π/24) 라야 틈 없이 맞물린다 */
const staveW = 2 * R * Math.tan(Math.PI / 24);
stave.style.width = `${staveW}px`;
stave.style.transform = `rotateY(${i * 15}deg) translateZ(${R}px)`;
// 명암 — 이게 빠지면 원통이 아니라 납작한 띠로 보인다
const facing = Math.cos(((i * 15 + spin) * Math.PI) / 180);
stave.style.filter = `brightness(${0.45 + 0.55 * Math.max(0, facing)})`;

/** 구멍 — rotateY 는 Y축을 안 건드려서 translateY 를 뒤에 붙여도 된다 */
hole.style.transform =
  `rotateY(${slotAngleDeg(s)}deg) translateZ(${R}px) translateY(${rowOffsetPx(s)}px)`;

/**
 * 칼 — translateZ 로 통 표면 밖으로 밀어낸 뒤 rotateY(90deg) 로 눕힌다.
 * rotateY(90deg) 가 요소의 가로축(X)을 반지름 방향(Z)으로 돌려서,
 * 가로로 그린 칼이 통에서 바깥으로 뻗는다.
 * rotateX 로 위로 들어주지 않으면 **앞쪽 칼이 카메라를 정면으로 찔러 안 보인다**.
 */
sword.style.transform =
  `rotateY(${slotAngleDeg(s)}deg) translateZ(${R + swordLen / 2}px)` +
  ` translateY(${rowOffsetPx(s)}px) rotateY(90deg) rotateX(${-SWORD_TILT_DEG}deg)`;
```

클릭 판정 — 구멍이 지금 화면에서 어느 쪽을 보고 있는지:
```ts
/** -180 ~ 180 으로 정규화. 안 하면 350도가 "뒤쪽" 으로 잘못 걸린다 */
const rel = ((slotAngleDeg(s) + spin) % 360 + 540) % 360 - 180;
const clickable = Math.abs(rel) <= CLICKABLE_HALF_ANGLE && !filledSet.has(s) && isMyTurn;
```

구현해야 할 것:

1. **마운트** — `canvas.style.display = 'none'`, `canvas.parentElement` 에 루트 div 를 붙인다. `destroy()` 에서 되돌린다. 씬 컨테이너에 `perspective`, 통 그룹에 `transform-style: preserve-3d` 와 `rotateX(-SCENE_TILT_DEG) rotateY(spin)`.
2. **레이아웃** — `ResizeObserver` 로 부모를 재서 통 지름/높이를 **px 로 직접 박는다.**
   CSS `aspect-ratio` 는 폭 제약을 무시해서 넘친다 (페루도에서 겪은 것).
   세로 620px 에서 통 + 상태줄 + 아저씨 솟을 여유까지 들어가야 한다.
3. **널빤지 24장** — 생성은 한 번. 회전할 때 `transform` 과 `filter: brightness()` 만 갱신한다.
4. **구멍 24개** — `rotateY(각도) translateY(단별 오프셋) translateZ(R)`. `backface-visibility: hidden`.
5. **칼** — 꽂힌 것만 그린다. 플레이어 색. `rotateY(각) translateY(dy) translateZ(R + 길이/2) rotateY(90deg) rotateX(-SWORD_TILT_DEG)`.
6. **회전** — 좌우 드래그(`pointerdown`/`move`/`up`)로 `spin` 을 바꾸고, 좌우 버튼은 30°씩 애니메이션으로 돌린다.
7. **클릭** — 구멍의 화면상 각도 `(slotAngleDeg(s) + spin)` 를 `-180~180` 으로 정규화해서 `|각| <= CLICKABLE_HALF_ANGLE` 이고, 안 꽂혔고, 내 차례일 때만 `onStab(s)`.
8. **아저씨와 뚜껑** — **회전하는 그룹 밖에** 둔다. 통 축 위에 있어서 돌아봤자 제자리 회전이고, 고정해두는 쪽이 훨씬 잘 보인다.
9. **상태줄** — 누구 차례인지, 남은 시간, 꽂힌 칼 수(`n / 24`). 플레이어 목록은 각자 색 점으로.
10. **관전자 표시** — `spySlot` 이 있으면 그 구멍에 붉은 링. 관전자가 아니면 `null` 이라 아무 일도 안 일어난다.
11. **`playPop()`** — Task 5 에서 채운다. 지금은 당첨 칸을 붉게 칠하고 입력을 막는 것까지만.

스타일은 `render.ts` 안에서 `<style>` 태그 하나로 주입하고 `destroy()` 에서 지운다
(페루도와 같은 방식 — 게임 전용 CSS 를 theme.css 에 넣지 않는다).

**금지:** 이 렌더러는 판단하지 않는다. 무엇이 합법인지는 호스트가 정한다.
"여기 꽂으면 안전해요" 같은 건 절대 그리지 않는다.

- [ ] **Step 2: 빌드**

Run: `npm run build`
Expected: 성공

- [ ] **Step 3: 커밋**

```bash
git add src/games/pop-up-pirate/render.ts
git commit -m 'feat(pop-up-pirate): 통을 CSS 3D 원기둥으로 그리기'
```

---

## Task 4: 상태 기계 + 등록 — 켜서 돌려보기

**Files:**
- Create: `src/games/pop-up-pirate/index.ts`
- Create: `src/games/pop-up-pirate/thumbnail.svg`
- Modify: `src/games/registry.ts`

**Interfaces:**
- Consumes: `./rules`, `./netSync`, `./render` 의 `PirateRenderer`, `../types`, `../../core/i18n` 의 `t`, `../fake-artist/rules` 의 `PLAYER_COLORS`
- Produces: `createPopUpPirate(): GameModule`

- [ ] **Step 1: `index.ts` 를 쓴다**

페루도(`src/games/perudo/index.ts`)와 같은 뼈대다. 핵심만 적는다.

```ts
/**
 * 통아저씨 — 호스트 권위 턴제
 *
 * ⚠️ **당첨 칸(`triggerSlot`)은 이 모듈의 호스트 쪽 지역 변수로만 존재한다.**
 *    `publicState()` 에 넣지 않는다. 넣는 순간 게임이 끝난다.
 */

export function createPopUpPirate(): GameModule {
  let ctx!: GameContext;
  let isHost = false;
  let destroyed = false;

  // ── 호스트만 쓰는 상태 ──
  /** ⚠️ 절대 전선에 싣지 않는다. 공개는 pp:pop 과 관전자용 pp:spy 뿐 */
  let triggerSlot = -1;
  let order: string[] = [];
  let seats: { peerId: string; nickname: string; color: string; gone: boolean }[] = [];
  let swords: { slot: number; by: string }[] = [];
  let filled = new Set<number>();
  let turnPeerId = '';
  let turnEndsAt = 0;
  let turnTimer: number | null = null;
  let over = false;

  // ── 양쪽 다 쓰는 화면 상태 ──
  let view: PublicState | null = null;
  let helloTimer: number | null = null;
  let renderer: PirateRenderer | null = null;
  // ...
}
```

모듈 최상단 상수 (페루도가 `REVEAL_MS` 를 여기 둔 것과 같다 — 연출 길이는 규칙이 아니다):
```ts
/** 터지는 연출을 보는 시간. 이 뒤에 결과 화면으로 넘어간다 */
const POP_MS = 3200;
/** 게스트가 상태를 못 받았을 때 hello 를 다시 보내는 주기 */
const HELLO_RETRY_MS = 2000;
```

지켜야 할 것:

- **시작(호스트)**: 관전자를 뺀 `ctx.players` 로 `seats`/`order` 를 만든다. 색은
  `PLAYER_COLORS[i % PLAYER_COLORS.length]`.
  `triggerSlot = pickSlot(emptySlots(new Set()), Math.random)!`.
  **선은 무작위** — `turnPeerId = order[Math.floor(Math.random() * order.length)]`.
  관전자들에게 `encodeSpy(triggerSlot)` 을 1:1 로 보낸다.
- **`broadcast()`**: `encodeState(publicState())` 를 전원에게. `publicState()` 에
  `triggerSlot` 이 **없는지 눈으로 확인할 것**.
- **`applyStab(from, slot)`**:
  - `over` 거나 `from !== turnPeerId` 면 **조용히 무시**한다 (UI 가 이미 막고 있어서
    여기까지 오면 버그다. 띄울 문구가 없다).
  - `slot` 이 0~23 범위 밖이거나 `filled.has(slot)` 이면 무시.
  - 꽂는다: `filled.add(slot)`, `swords.push({ slot, by: from })`.
  - `slot === triggerSlot` 이면 → `pop(from)`.
  - 아니면 `advanceTurn()` 후 `broadcast()`.
- **`advanceTurn()`**: `nextTurn()` 은 **`null` 을 돌려줄 수 있다** (아무도 안 남음).
  그 경우 타이머를 걸지 말고 판을 끝낸다 — 안 그러면 빈 `turnPeerId` 로 타이머가 돌아
  영영 아무 일도 안 일어난다.
  ```ts
  const next = nextTurn(order, turnPeerId, new Set(seats.filter((s) => !s.gone).map((s) => s.peerId)));
  if (next === null) { finishEmpty(); return; }
  turnPeerId = next;
  armTurnTimer();
  ```
- **`armTurnTimer()`**: `TURN_MS` 뒤에 **남은 빈 칸 중 균등 무작위**로 대신 꽂는다.
  ```ts
  const auto = pickSlot(emptySlots(filled), Math.random);
  if (auto !== null) applyStab(turnPeerId, auto);
  ```
  `pickSlot` 은 `triggerSlot` 을 인자로 받지 않는다. 그래서 편향될 수가 없다.
- **`pop(byPeerId)`**: 타이머를 끄고 `over = true`. `encodePop({slot, byPeerId, byNickname})`
  를 전원에게 broadcast + 자기 화면에도 `playPop()`. 연출 시간(`POP_MS`) 뒤에 `finish(byPeerId)`.
- **`finish(loserPeerId)`**: 받는 사람 시점으로 각각 만들어 1:1 전송.
  ```ts
  const resultFor = (peerId: string): GameResult => ({
    winner: peerId === loserPeerId ? 'opponent' : 'me',
    summary: {
      gameId: 'pop-up-pirate',
      myPeerId: peerId,
      loserPeerId,
      loserNickname,
      stabCount: swords.length,
      totalPlayers: seats.length,
    },
  });
  ```
  페루도와 같이 전원에게 `encodeEnd` 를 보낸 뒤 자기 것은 `ctx.endGame()`.
- **`onPeerLeft(peerId)`**: `gone = true`, 그 사람 차례였으면 `advanceTurn()`.
  남은 사람이 없으면 판을 끝낸다.
- **게스트 `start`**: `encodeHello` 를 보내고 상태가 올 때까지 2초마다 다시 보낸다.
- **호스트의 `hello` 처리**: 그 사람에게 `encodeState` 를 1:1 로 보낸다.
  **보낸 사람이 관전자일 때만** `encodeSpy(triggerSlot)` 도 같이 보낸다.
  ```ts
  const p = ctx.players.find((x) => x.peerId === hello.from);
  if (p?.role === 'spectator') ctx.sendToPeer(encodeSpy(triggerSlot), { target: hello.from });
  ```
  **이 조건을 빠뜨리면 전원이 당첨 칸을 받는다.**
- **관전자 입력 차단**: `renderer` 콜백에서 `if (!ctx.isSpectator) submitStab(slot)`.

- [ ] **Step 2: `thumbnail.svg` 를 쓴다**

`src/games/air-hockey/thumbnail.svg` 규약대로:
- `viewBox="0 0 320 200"`, 배경 `rx="22"`
- 배경 그라데이션 `#ddf2ef → #fff8e1`
- 점 데코 4개 (`#c5e8e1` / `#ffeeb8` / `#8ccfc6`), 별 path 2개
- 드롭섀도 `flood-color="#3a6b63"`
- 중앙에 **통 + 꽂힌 칼 몇 자루 + 위로 솟은 아저씨**

- [ ] **Step 3: `registry.ts` 에 등록한다**

import 추가 (다른 썸네일 import 들 옆):
```ts
import popUpPirateThumbnail from './pop-up-pirate/thumbnail.svg';
```

배열 **맨 끝** 엔트리 추가:
```ts
{
  meta: {
    id: 'pop-up-pirate',
    name: '통아저씨',
    description: '통에 칼을 꽂다가 아저씨를 튀어나오게 하면 꼴찌예요.',
    help: {
      goal: '아저씨를 튀어나오게 하지 않으면 돼요.',
      steps: [
        '통에는 구멍이 24개 있고, 그중 딱 한 칸이 당첨이에요.',
        '차례가 오면 빈 구멍 하나를 골라 칼을 꽂아요.',
        '통을 좌우로 돌려서 뒤쪽 구멍도 고를 수 있어요.',
        '당첨 칸에 꽂으면 아저씨가 튀어나오고, 그 사람이 꼴찌예요.',
      ],
      tips: [
        '빈 칸이 줄수록 터질 확률이 올라가요. 마지막 한 칸은 반드시 터져요.',
        '시간을 넘기면 남은 칸 중 아무 데나 대신 꽂혀요.',
      ],
    },
    thumbnail: popUpPirateThumbnail,
    minPlayers: 1,
    maxPlayers: 10,
    categories: ['보드게임'],
    // 원작 그대로 간다 — 칼 개수를 고르게 하면 매번 몇 개가 맞는지를 정해야 한다.
    // GameMeta 에서 필수 필드라 빈 배열을 둔다 (빠뜨리면 대기실이 터진다)
    roomOptions: [],
  },
  load: async () => {
    const mod = await import('./pop-up-pirate');
    return mod.createPopUpPirate();
  },
},
```

> ⚠️ `roomOptions` 를 빠뜨리면 대기실에서 `g.meta.roomOptions is not iterable` 로 터진다.
> 30개 엔트리 중 29개가 이 필드를 갖고 있고, **필수**다.

- [ ] **Step 4: 빌드하고 실제로 켜서 한 판 돌린다**

```bash
npm run build
```

그다음 **반드시 켜서 확인한다** (빌드는 타입 검사를 안 한다):

1. `peerserver/` 에서 PeerServer 를 띄우고, `npm run dev:test`
2. 탭 2~3개로 비공개방 (`테스트하는중1` / `2` / `3`)
3. 통아저씨를 골라 시작
4. 확인할 것:
   - [ ] 통이 원기둥으로 보인다 (납작한 띠가 아니다)
   - [ ] 드래그로 돌아가고, 뒤쪽 구멍이 나온다
   - [ ] 내 차례에만 구멍이 눌린다
   - [ ] 꽂은 칼이 내 색으로 통에 박히고 돌릴 때 같이 돈다
   - [ ] 차례가 순서대로 넘어간다
   - [ ] 20초 넘기면 자동으로 꽂힌다
   - [ ] 터지면 판이 끝난다
   - [ ] **1280×620 에서 스크롤이 안 생긴다**
5. **누설 확인** — 게스트 탭 콘솔에서 받은 메시지를 전부 찍어보고
   `pp:state` 에 당첨 칸이 **없는지** 눈으로 본다. `pp:spy` 는 관전자 탭에만 와야 한다.

- [ ] **Step 5: 커밋**

```bash
git add src/games/pop-up-pirate/index.ts src/games/pop-up-pirate/thumbnail.svg src/games/registry.ts
git commit -m 'feat(pop-up-pirate): 호스트 상태 기계와 게임 등록'
```

---

## Task 5: 터지는 연출

**Files:**
- Modify: `src/games/pop-up-pirate/render.ts`

이 게임의 전부가 여기에 있다.

- [ ] **Step 1: `playPop()` 를 채운다**

순서:
1. 당첨 칸이 붉게 드러난다.
2. **뚜껑이 날아간다** — 위로 튀어오르며 회전하고, 옆으로 떨어진다.
3. **아저씨가 솟는다** — 위로 튕겼다가 몇 번 흔들리며 멈춘다.
   `cubic-bezier` 로 overshoot 를 준다. 한 번에 멈추면 장난감 느낌이 안 난다.
4. **화면이 짧게 흔들린다** (0.4초 정도). 길면 멀미난다.
5. 누가 터뜨렸는지 가운데 큰 글씨로.

- [ ] **Step 2: 안 터졌을 때의 정적을 넣는다**

칼이 **쑥 들어가는** 짧은 애니메이션(0.25초)을 준다. 이 정적이 다음 사람 긴장을 만든다.
새로 꽂힌 칼에만 애니메이션을 걸고, 이미 있던 칼은 그대로 둔다
(상태를 다시 받을 때마다 전부 다시 꽂히면 안 된다).

- [ ] **Step 3: 켜서 확인한다**

- [ ] 꽂을 때 칼이 쑥 들어간다
- [ ] 다시 그릴 때 기존 칼이 다시 움직이지 않는다
- [ ] 터지면 뚜껑이 날아가고 아저씨가 솟았다 흔들리며 멈춘다
- [ ] 화면 흔들림이 과하지 않다
- [ ] 연출이 끝나면 결과 화면으로 넘어간다

- [ ] **Step 4: 커밋**

```bash
git add src/games/pop-up-pirate/render.ts
git commit -m 'feat(pop-up-pirate): 터지는 연출과 칼 꽂는 동작'
```

---

## Task 6: 결과 화면 — 꼴찌만

**Files:**
- Modify: `src/screens/resultScreen.ts`

**순위표를 만들지 않는다.** 꼴찌 한 명만 보여준다. 나머지는 다 같이 안 걸렸을 뿐이다.

- [ ] **Step 1: 파서와 빌더를 더한다**

`parsePerudoSummary` / `buildPerudoResultHTML` 바로 아래에 둔다.

```ts
// ============================================
// 통아저씨 전용 결과 HTML
// ============================================

function parsePopUpPirateSummary(summary: Record<string, unknown>): {
  myPeerId: string; loserPeerId: string; loserNickname: string;
  stabCount: number; totalPlayers: number;
} | null {
  if (summary['gameId'] !== 'pop-up-pirate') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const loserPeerId = typeof summary['loserPeerId'] === 'string' ? (summary['loserPeerId'] as string) : null;
  const loserNickname = typeof summary['loserNickname'] === 'string' ? (summary['loserNickname'] as string) : null;
  if (!myPeerId || !loserPeerId || !loserNickname) return null;
  const stabCount = typeof summary['stabCount'] === 'number' ? (summary['stabCount'] as number) : 0;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : 0;
  return { myPeerId, loserPeerId, loserNickname, stabCount, totalPlayers };
}

function buildPopUpPirateResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  myPeerId: string; loserPeerId: string; loserNickname: string;
  stabCount: number; totalPlayers: number;
  isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, myPeerId, loserPeerId, loserNickname, stabCount, isHost, isSpectator } = args;
  const iAmLoser = myPeerId === loserPeerId;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('search', { size: 56, hue: '#2a9488' }), title: t('통아저씨 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  // 순위표가 없다. 터뜨린 사람 하나만 보여준다 — 나머지는 다 같이 안 걸렸을 뿐이다.
  const loserBlock = `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${t('터뜨린 사람')}</div>
      <div class="result-tetris-rank-row ${iAmLoser ? 'is-me' : ''}">
        <span class="result-tetris-rank-name">${escapeHtml(loserNickname)}</span>
        <span class="result-apple-rank-score">${t('{0}번째 칼', stabCount)}</span>
        ${iAmLoser ? meTag() : ''}
      </div>
    </div>
  `;

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${loserBlock}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}
```

- [ ] **Step 2: 호스트 분기에 연결한다**

`const perudo = parsePerudoSummary(result.summary);` 바로 아래 (2537 근처):
```ts
const popUpPirate = parsePopUpPirateSummary(result.summary);
```

`} else if (perudo) { ... }` 블록 바로 뒤 (2574~2580 근처):
```ts
} else if (popUpPirate) {
  el.innerHTML = buildPopUpPirateResultHTML({
    myWinner: result.winner,
    myPeerId: popUpPirate.myPeerId,
    loserPeerId: popUpPirate.loserPeerId,
    loserNickname: popUpPirate.loserNickname,
    stabCount: popUpPirate.stabCount,
    totalPlayers: popUpPirate.totalPlayers,
    isHost: true, isSpectator: false,
  });
```

- [ ] **Step 3: 게스트 분기에도 연결한다 — 빠뜨리면 `0 : 0` 이 뜬다**

`const perudo = ...` 아래 (2929 근처)에 같은 파싱 한 줄.
`} else if (perudo) { ... }` 뒤 (2976~2982 근처):
```ts
} else if (popUpPirate) {
  el.innerHTML = buildPopUpPirateResultHTML({
    myWinner: result.winner,
    myPeerId: isSpec ? myPeerIdForResult : popUpPirate.myPeerId,
    loserPeerId: popUpPirate.loserPeerId,
    loserNickname: popUpPirate.loserNickname,
    stabCount: popUpPirate.stabCount,
    totalPlayers: popUpPirate.totalPlayers,
    isHost: false, isSpectator: isSpec,
  });
```

> **두 군데다.** 페루도 때 호스트 쪽만 연결해서 게스트 화면에 `0 : 0` 이 떴다.

- [ ] **Step 4: 확인한다**

```bash
npm run build
```
그리고 켜서 **한 판을 끝까지** 돌린다. 호스트 탭과 게스트 탭 **양쪽** 결과 화면을 본다.
- [ ] 터뜨린 사람 이름이 뜬다
- [ ] 터뜨린 사람 화면엔 패배, 나머지는 승리
- [ ] 점수판(`0 : 0`) 이 뜨지 않는다

- [ ] **Step 5: 커밋**

```bash
git add src/screens/resultScreen.ts
git commit -m 'feat(pop-up-pirate): 결과 화면에 터뜨린 사람 표시'
```

---

## Task 7: 일본어와 변경 로그

**Files:**
- Modify: `src/data/i18n/ja.json`
- Modify: `src/data/changelog.ts`

- [ ] **Step 1: 사전을 동기화한다**

```bash
node tools/i18n.mjs sync
node tools/i18n.mjs
```
`사전 미번역` 에 통아저씨 문구들이 뜬다.

- [ ] **Step 2: `ja.json` 의 빈 칸을 채운다**

통아저씨 관련 키만. 기존 번역은 건드리지 않는다.

- [ ] **Step 3: 미번역이 0 인지 본다**

Run: `node tools/i18n.mjs`
Expected: `사전 미번역 : 0`

- [ ] **Step 4: `changelog.ts` 맨 위에 항목을 넣는다**

```ts
{
  id: '2026-12-15-pop-up-pirate',
  gameId: 'pop-up-pirate',
  date: '2026-12-15',
  kind: 'game',
  title: '통아저씨 추가',
  items: [
    '통에 칼을 꽂다가 아저씨를 튀어나오게 하면 꼴찌예요 (1~10인)',
    '구멍 24개 중 딱 한 칸이 당첨이에요. 어디인지는 아무도 몰라요',
    '통을 좌우로 돌려서 뒤쪽 구멍도 고를 수 있어요',
    '빈 칸이 줄수록 터질 확률이 올라가요. 마지막 한 칸은 반드시 터져요',
  ],
},
```

> `id` 는 한 번 정하면 바꾸지 않는다 — 사람들이 "다시 보지 않기" 로 기억해 둔 값이다.

- [ ] **Step 5: 최종 검증**

```bash
npm test
npm run build
node tools/i18n.mjs
```
- [ ] 테스트 전부 통과
- [ ] 빌드 성공
- [ ] `사전 미번역 : 0`
- [ ] 일본어로 바꿔서 한 판 돌려본다 (글자가 안 깨지는지)

- [ ] **Step 6: 커밋**

```bash
git add src/data/i18n/ja.json src/data/changelog.ts
git commit -m 'feat(pop-up-pirate): 일본어 번역과 변경 로그'
```

---

## 마지막 — 푸쉬 전에

푸쉬는 **사용자가 명시적으로 승인할 때만** 한다.

확인할 것:
- [ ] 4~6인으로 실제 한 판 (2~3인만 해보고 끝내지 말 것)
- [ ] 관전자를 넣고 한 판 — 관전자에게만 당첨 칸이 보이는지
- [ ] 중간에 한 명 나가도 판이 계속 굴러가는지
- [ ] 1인 연습이 되는지
- [ ] 1280×620 에서 스크롤 없음
