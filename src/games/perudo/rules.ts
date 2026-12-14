/**
 * 페루도 순수 로직
 *
 * 네트워크도 DOM 도 참조하지 않는다 — 전부 여기서 테스트로 덮기 위해서다.
 * 해골 환산(절반/2배+1)은 틀려도 화면엔 멀쩡해 보이고 판정만 이상해지는 종류라
 * 브라우저로는 잡기 어렵다.
 */

/** 해골. 보통 판본의 1 에 해당하며 **셀 때 만능**이다 */
export const SKULL = 1;

export type Face = 1 | 2 | 3 | 4 | 5 | 6;

export interface Bid {
  quantity: number;
  face: Face;
}

export const START_DICE = 5;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;

/** 턴 제한시간. 남의 컵 개수를 세어봐야 해서 다른 게임(30초)보다 길다 */
export const TURN_MS = 45_000;

/**
 * 첫 베팅자가 시간을 넘겼을 때 대신 내는 베팅.
 * **손패와 무관한 고정값**이어야 한다 — 손에서 고르면 그것만으로 정보가 샌다.
 */
export const TIMEOUT_OPENING_BID: Bid = { quantity: 1, face: 2 };

/**
 * `prev` 다음에 `face` 로 걸려면 최소 몇 개여야 하는지.
 *
 * **거부 사유 문구를 만들 때만 쓴다.** 입력칸에 미리 채워 넣으면 전원이 그 값만
 * 누르게 되어 사실상 게임이 수를 제안하는 꼴이 된다 (설계 문서의 결정).
 */
export function minQuantityFor(prev: Bid | null, face: Face): number {
  if (prev === null) return 1;

  const prevIsSkull = prev.face === SKULL;
  const nextIsSkull = face === SKULL;

  // 해골은 만능이라 수가 적게 나온다. 그래서 숫자와 오갈 때 환산이 붙는다.
  if (!prevIsSkull && nextIsSkull) return Math.ceil(prev.quantity / 2);
  if (prevIsSkull && !nextIsSkull) return prev.quantity * 2 + 1;
  if (prevIsSkull && nextIsSkull) return prev.quantity + 1;

  // 숫자끼리 — 눈이 올라가면 개수 유지, 아니면 개수를 올려야 한다
  return face > prev.face ? prev.quantity : prev.quantity + 1;
}

/**
 * `next` 가 `prev` 보다 위인지.
 *
 * 개수 상한은 **두지 않는다**. 테이블에 20개뿐인데 30개를 거는 건 합법이고,
 * 그냥 지는 수다 (집 규칙 — 그것도 실력으로 본다).
 */
export function canRaise(prev: Bid | null, next: Bid): boolean {
  if (!Number.isInteger(next.quantity) || next.quantity < 1) return false;
  if (next.face < 1 || next.face > 6) return false;
  return next.quantity >= minQuantityFor(prev, next.face);
}
