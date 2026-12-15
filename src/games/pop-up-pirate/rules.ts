/**
 * 통아저씨 순수 로직
 *
 * 네트워크도 DOM 도 참조하지 않는다. 여기 있는 건 거의 전부 **확률**이라
 * 화면으로는 틀린 걸 알아챌 수가 없다 — 편향돼도 화면은 멀쩡해 보인다.
 * 그래서 전부 테스트로 덮는다.
 */

/** 칼 구멍 수. 원작 그대로 24개 */
export const SLOTS = 24;
/**
 * 둘레 방향 수. 한 방향에 ROWS 개씩 들어가 COLUMNS × ROWS = SLOTS 가 된다.
 *
 * 8 × 3 인 이유: 2단만 두면 통이 휑해 보이고, 반대로 6방향(4단)까지 줄이면
 * 한 번에 60도씩 돌아서 조작이 뚝뚝 끊긴다. 45도가 적당하다.
 */
export const COLUMNS = 8;
/** 한 방향에 아래·가운데·위 세 칸 */
export const ROWS = 3;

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
  // 현재 사람이 목록에 없으면(이미 빠진 사람) 맨 앞부터 훑는다
  const start = at < 0 ? -1 : at;
  for (let i = 1; i <= order.length; i += 1) {
    const candidate = order[(start + i + order.length) % order.length];
    if (candidate !== undefined && alive.has(candidate)) return candidate;
  }
  return null;
}
