/**
 * 인디언 포커 순수 로직 — 네트워크도 DOM 도 모른다.
 *
 * 판(RoundState)은 고치지 않고 매번 새로 만들어 돌려준다. 거부된 행동은 null 이라
 * 호출부가 "반쯤 바뀐 판" 을 들고 있을 일이 없다.
 *
 * 칩은 **마이너스까지 허용**한다. 탈락도 올인도 없어서, 가진 칩이 모자란 사람끼리
 * 판돈을 쪼개는 계산(사이드 팟)이 필요 없다.
 */

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const START_CHIPS = 30;
export const TURN_MS = 20_000;

/** 판마다 모두가 내는 참가비 */
export const ANTE = 1;
/** 한 번에 올릴 수 있는 최대 칩 */
export const MAX_RAISE = 3;
/** 한 판에 나올 수 있는 레이즈 횟수 (모두 합쳐서). 없으면 둘이서 끝없이 올린다 */
export const MAX_RAISES = 3;

const TOP_CARD = 10;
/** 가장 높은 카드를 들고 죽었을 때 더 내는 칩. "너 낮아" 라고 속일 이유가 된다 */
export const FOLD_TOP_PENALTY = 5;

export type Action = { type: 'call' } | { type: 'raise'; amount: number } | { type: 'die' };

export interface RoundSeat {
  peerId: string;
  card: number;
  /** 이번 판에 낸 칩 (참가비 포함) */
  paid: number;
  /** 'die' = 스스로 죽음, 'left' = 나감. 나간 사람은 10 이어도 벌칙이 없어서 구분한다 */
  out: 'die' | 'left' | null;
  /** 이번 판에 마지막으로 한 행동. null 이면 아직 차례가 안 왔다 — 아무도 안 올려도 한 바퀴는 돌아야 한다 */
  act: Action | null;
}

export interface RoundState {
  /** 자리 순서 그대로. 죽거나 나가도 빼지 않는다 — 빼면 다음 차례 계산이 어긋난다 */
  seats: readonly RoundSeat[];
  turn: string;
  /** 살아 있으려면 낸 칩이 여기까지 와야 한다 */
  bet: number;
  raises: number;
  /** 앞 판에서 나눠 떨어지지 않아 넘어온 칩 */
  carry: number;
}

export interface Settlement {
  winners: string[];
  /** 10 을 들고 죽어서 벌칙을 낸 사람 */
  penalized: string[];
  /** 사람별 칩 증감 */
  delta: Record<string, number>;
  /** 다음 판으로 넘길 칩 */
  carry: number;
}

/** 1~10 두 장씩, 20장에서 count 장을 뽑는다. 매 판 새로 섞는 것과 같다 */
export function dealCards(count: number): number[] {
  const deck = Array.from({ length: TOP_CARD * 2 }, (_, i) => (i % TOP_CARD) + 1);
  return Array.from({ length: count }, () => deck.splice(Math.floor(Math.random() * deck.length), 1)[0]!);
}

export function startRound(args: {
  peerIds: readonly string[];
  /** peerIds 와 같은 순서 */
  cards: readonly number[];
  starter: string;
  carry: number;
}): RoundState {
  return {
    seats: args.peerIds.map((peerId, i) => ({
      peerId, card: args.cards[i]!, paid: ANTE, out: null, act: null,
    })),
    turn: args.starter,
    bet: ANTE,
    raises: 0,
    carry: args.carry,
  };
}

const living = (s: RoundState): RoundSeat[] => s.seats.filter((seat) => !seat.out);

/** 콜하려면 더 내야 하는 칩 */
export function toCall(s: RoundState, peerId: string): number {
  const seat = s.seats.find((x) => x.peerId === peerId);
  return seat ? s.bet - seat.paid : 0;
}

export function isRoundOver(s: RoundState): boolean {
  const alive = living(s);
  return alive.length <= 1 || alive.every((seat) => seat.act && seat.paid === s.bet);
}

function update(s: RoundState, peerId: string, patch: Partial<RoundSeat>): RoundState {
  return { ...s, seats: s.seats.map((seat) => (seat.peerId === peerId ? { ...seat, ...patch } : seat)) };
}

/** 지금 차례인 자리 다음부터 훑어 살아 있는 사람에게 넘긴다 */
function passTurn(s: RoundState): RoundState {
  const at = s.seats.findIndex((seat) => seat.peerId === s.turn);
  for (let i = 1; i < s.seats.length; i += 1) {
    const next = s.seats[(at + i) % s.seats.length]!;
    if (!next.out) return { ...s, turn: next.peerId };
  }
  return s;
}

/** 할 수 없는 행동이면 null */
export function act(s: RoundState, peerId: string, action: Action): RoundState | null {
  if (isRoundOver(s) || s.turn !== peerId) return null;

  if (action.type === 'die') return passTurn(update(s, peerId, { out: 'die', act: action }));
  if (action.type === 'call') return passTurn(update(s, peerId, { paid: s.bet, act: action }));

  const { amount } = action;
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_RAISE || s.raises >= MAX_RAISES) return null;
  // 올리면 남들의 낸 칩이 bet 보다 적어지니, 따로 표시하지 않아도 다시 차례가 돈다
  const bet = s.bet + amount;
  return passTurn(update({ ...s, bet, raises: s.raises + 1 }, peerId, { paid: bet, act: action }));
}

/** 시간 초과 때 대신 할 행동. 낼 게 없으면 넘기고, 있으면 죽는다 */
export function timeoutAction(s: RoundState): Action {
  return toCall(s, s.turn) === 0 ? { type: 'call' } : { type: 'die' };
}

/** 나간 사람 처리. 낸 칩은 판에 남는다. 이미 끝난 판의 결과는 바꾸지 않는다 */
export function leaveRound(s: RoundState, peerId: string): RoundState {
  const seat = s.seats.find((x) => x.peerId === peerId);
  if (!seat || seat.out || isRoundOver(s)) return s;
  const next = update(s, peerId, { out: 'left' });
  return s.turn === peerId ? passTurn(next) : next;
}

/** 끝난 판을 정산한다. isRoundOver 가 true 일 때만 부를 것 */
export function settle(s: RoundState): Settlement {
  const alive = living(s);
  const best = Math.max(...alive.map((seat) => seat.card));
  const winners = alive.filter((seat) => seat.card === best).map((seat) => seat.peerId);
  const penalized = s.seats
    .filter((seat) => seat.out === 'die' && seat.card === TOP_CARD)
    .map((seat) => seat.peerId);

  const pot = s.carry + penalized.length * FOLD_TOP_PENALTY + s.seats.reduce((sum, seat) => sum + seat.paid, 0);
  const share = Math.floor(pot / winners.length);

  const delta: Record<string, number> = {};
  for (const { peerId, paid } of s.seats) {
    delta[peerId] = (winners.includes(peerId) ? share : 0) - paid
      - (penalized.includes(peerId) ? FOLD_TOP_PENALTY : 0);
  }
  return { winners, penalized, delta, carry: pot - share * winners.length };
}

/** 다음 판의 첫 차례. order 는 나간 사람까지 든 전체 자리 순서 */
export function nextStarter(order: readonly string[], prev: string, present: ReadonlySet<string>): string {
  const at = order.indexOf(prev);
  for (let i = 1; i <= order.length; i += 1) {
    const next = order[(at + i) % order.length]!;
    if (present.has(next)) return next;
  }
  return prev;
}

/** 칩이 많은 순. 같으면 같은 등수 (1, 1, 3, …) */
export function rankByChips<T extends { chips: number }>(players: readonly T[]): (T & { rank: number })[] {
  return [...players]
    .sort((a, b) => b.chips - a.chips)
    .map((p) => ({ ...p, rank: 1 + players.filter((q) => q.chips > p.chips).length }));
}
