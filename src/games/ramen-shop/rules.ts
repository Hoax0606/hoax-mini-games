/**
 * 라면가게 순수 로직 — 타입/상수, 냄비 단계, 손님/주문/정산, 업그레이드.
 *
 * DOM/캔버스/네트워크 의존 없음. 런타임 가변 상태(냄비·손님 현재값)는 index.ts 가 들고,
 * 이 파일은 "규칙"만 제공한다.
 *
 * 컨셉: 손님이 특정 토핑 조합의 라면을 주문. 냄비를 눌러 끓이고, 다 끓은 직후 잠깐 열리는
 * **황금 구간**에 주문대로 토핑을 올려 그 손님에게 내준다. 구간을 놓치면 면이 퍼져 값이 깎이고,
 * 더 두면 타서 못 판다. 손님 흐름은 각 가게 독립 랜덤(seed 동기화 없음).
 *
 * 냄비 상태를 필드로 들고 있지 않고 `startedGt` 하나에서 파생시킨다(potPhase).
 * 예전엔 empty/water/cooking/ready/overcooked 를 직접 갈아끼웠는데, 상태 전이를 매 프레임
 * 돌려야 했고 일시정지/시계보정 때 어긋날 구석이 많았다. 지금은 시각 하나만 밀면 끝.
 */

import { RAMEN_PRICE, TOPPINGS, type ToppingId } from './defs';

// ============================================
// 타입
// ============================================

/** 냄비 단계 — startedGt 와 경과시간에서 파생된다 */
export type PotPhase = 'empty' | 'boiling' | 'golden' | 'soggy' | 'burnt';

export interface Pot {
  id: number;
  /** 끓이기 시작한 gameTime(ms). 0 이면 빈 냄비 */
  startedGt: number;
  /** 그릇에 올린 토핑 (끓은 뒤에만 올릴 수 있다) */
  toppings: ToppingId[];
}

/** 손님 주문 — 올려야 할 토핑 집합(0~3개). 빈 배열이면 기본 라면. */
export interface Order {
  toppings: ToppingId[];
}

export type CustomerState = 'waiting' | 'served' | 'left';

export interface Customer {
  id: number;
  order: Order;
  /** 앉은 좌석 index */
  seatIndex: number;
  /** 인내심 총량(ms) */
  patienceMs: number;
  /** 착석 시각(gameTime). 인내심은 이때부터 감소 */
  seatedGt: number;
  state: CustomerState;
}

export interface Upgrades {
  /** 동시 사용 냄비 수 (2→4) */
  pots: number;
  /** 화력 레벨 (0~2). 끓는시간 배율 */
  firepower: number;
  /** 동시 좌석 수 (3→5) */
  seats: number;
}

export type UpgradeKind = 'pots' | 'firepower' | 'seats';

/** 승리 조건 — 방 옵션으로 고른다 */
export type ShopMode = 'time' | 'goal';

// ============================================
// 상수 (타이밍/경제)
// ============================================

export const BOIL_MS = 4500;
/**
 * 다 끓은 직후 "지금이에요!" 구간(ms). 이 안에 토핑을 올려 내면 제값.
 * 토핑 3개짜리 주문이면 클릭 4번이 필요해서 3.5초는 돼야 숨이 쉬어진다.
 */
export const GOLDEN_MS = 3500;
/** 황금 구간이 끝난 뒤 면이 퍼진 채로 버틸 수 있는 시간(ms). 넘기면 탄다 */
export const SOGGY_MS = 7000;
export const FIREPOWER_MULT = [1.0, 0.78, 0.62];

/** 퍼진 면 값 배율 — 못 파는 건 아니고 깎인다 */
export const SOGGY_QUALITY = 0.6;

/** 주문 토핑 개수 가중치 — index 가 개수, 값이 상대 확률. 0~3개가 섞여 나온다 */
const ORDER_SIZE_WEIGHT = [20, 35, 30, 15];

/** 손님 입장 간격(ms) 범위 (좌석 나면 이 간격 뒤 다음 손님) */
export const SPAWN_MIN_MS = 2200;
export const SPAWN_MAX_MS = 4200;
/** 인내심(ms) 범위 — 끓이는 시간 고려해 넉넉히 */
export const PATIENCE_MIN_MS = 18000;
export const PATIENCE_MAX_MS = 28000;

export const START_POTS = 2;
export const MAX_POTS = 4;
export const START_SEATS = 3;
export const MAX_SEATS = 5;

export const UPGRADE_COST = {
  pots: [5000, 9000],
  firepower: [4500, 8000],
  seats: [6000, 11000],
} as const;

// ============================================
// 초기화
// ============================================

export function initialUpgrades(): Upgrades {
  return { pots: START_POTS, firepower: 0, seats: START_SEATS };
}

export function initialPots(count: number): Pot[] {
  const pots: Pot[] = [];
  for (let i = 0; i < count; i++) pots.push({ id: i, startedGt: 0, toppings: [] });
  return pots;
}

export function emptyPot(id: number): Pot {
  return { id, startedGt: 0, toppings: [] };
}

// ============================================
// 냄비 단계 (파생)
// ============================================

/** 냄비 끓는 시간(ms) — 화력 반영 */
export function boilTimeMs(up: Upgrades): number {
  return BOIL_MS * (FIREPOWER_MULT[up.firepower] ?? 1);
}

export function potPhase(pot: Pot, gameTime: number, boilMs: number): PotPhase {
  if (pot.startedGt <= 0) return 'empty';
  const d = gameTime - pot.startedGt;
  if (d < boilMs) return 'boiling';
  if (d < boilMs + GOLDEN_MS) return 'golden';
  if (d < boilMs + GOLDEN_MS + SOGGY_MS) return 'soggy';
  return 'burnt';
}

/** 단계별 진행 막대 비율(0~1). 끓는 중은 차오르고, 황금/퍼짐은 남은 양이 줄어든다 */
export function potProgress(pot: Pot, gameTime: number, boilMs: number): number {
  const phase = potPhase(pot, gameTime, boilMs);
  const d = gameTime - pot.startedGt;
  if (phase === 'boiling') return clamp01(d / Math.max(1, boilMs));
  if (phase === 'golden') return clamp01(1 - (d - boilMs) / GOLDEN_MS);
  if (phase === 'soggy') return clamp01(1 - (d - boilMs - GOLDEN_MS) / SOGGY_MS);
  return 0;
}

/** 그 단계에서 낼 수 있는가 */
export function canServePhase(phase: PotPhase): boolean {
  return phase === 'golden' || phase === 'soggy';
}

/** 토핑을 올릴 수 있는 단계인가 — 다 끓은 뒤에만 */
export function canTopPhase(phase: PotPhase): boolean {
  return phase === 'golden' || phase === 'soggy';
}

/** 면 상태에 따른 값 배율 */
export function qualityOf(phase: PotPhase): number {
  if (phase === 'golden') return 1;
  if (phase === 'soggy') return SOGGY_QUALITY;
  return 0;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

// ============================================
// 손님 / 주문 (각 가게 로컬 랜덤)
// ============================================

/** 랜덤 주문 — 토핑 0~3개(중복 없음). 1~2개가 흔하고 3개는 가끔 */
export function randomOrder(): Order {
  const total = ORDER_SIZE_WEIGHT.reduce((a, b) => a + b, 0);
  let roll = Math.random() * total;
  let count = 0;
  for (let i = 0; i < ORDER_SIZE_WEIGHT.length; i++) {
    roll -= ORDER_SIZE_WEIGHT[i]!;
    if (roll <= 0) { count = i; break; }
  }
  const pool = TOPPINGS.map((t) => t.id);
  const toppings: ToppingId[] = [];
  for (let i = 0; i < count && pool.length > 0; i++) {
    toppings.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]!);
  }
  return { toppings };
}

/** 랜덤 인내심(ms) */
export function randomPatienceMs(): number {
  return PATIENCE_MIN_MS + Math.floor(Math.random() * (PATIENCE_MAX_MS - PATIENCE_MIN_MS + 1));
}

/** 다음 손님 입장까지 랜덤 간격(ms) */
export function randomSpawnGapMs(): number {
  return SPAWN_MIN_MS + Math.floor(Math.random() * (SPAWN_MAX_MS - SPAWN_MIN_MS + 1));
}

// ============================================
// 매칭 / 정산
// ============================================

/** 완성 그릇이 주문과 일치하는지 — 토핑 "집합"이 정확히 같아야 함 */
export function bowlMatchesOrder(pot: Pot, order: Order): boolean {
  if (pot.toppings.length !== order.toppings.length) return false;
  const need = new Set(order.toppings);
  for (const t of pot.toppings) if (!need.has(t)) return false;
  return true;
}

/** 주문 기본 가격(라면 + 토핑 추가금) */
export function orderBasePrice(order: Order): number {
  let sum = RAMEN_PRICE;
  for (const t of order.toppings) sum += TOPPINGS.find((d) => d.id === t)?.price ?? 0;
  return sum;
}

/**
 * 서빙 매출 = 기본가 × 면 상태 × (1 + 팁). 팁은 남은 인내심에 비례(빨리 줄수록 후함).
 * @param remainRatio 0~1 (남은 인내심 / 총 인내심)
 */
export function servePayment(order: Order, remainRatio: number, phase: PotPhase): number {
  const base = orderBasePrice(order) * qualityOf(phase);
  const tip = base * 0.5 * clamp01(remainRatio);
  return Math.round(base + tip);
}

// ============================================
// 업그레이드
// ============================================

/** 다음 단계 비용. 이미 최대면 null */
export function nextUpgradeCost(up: Upgrades, kind: UpgradeKind): number | null {
  if (kind === 'pots') {
    return up.pots >= MAX_POTS ? null : UPGRADE_COST.pots[up.pots - START_POTS] ?? null;
  }
  if (kind === 'seats') {
    return up.seats >= MAX_SEATS ? null : UPGRADE_COST.seats[up.seats - START_SEATS] ?? null;
  }
  return up.firepower >= FIREPOWER_MULT.length - 1 ? null : UPGRADE_COST.firepower[up.firepower] ?? null;
}
