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
 *
 * **손패와 무관한 고정값**이어야 한다 — 손에서 고르면 그것만으로 정보가 샌다.
 * 그리고 **반드시 합법이어야 한다**: 말이 숫자 1 칸에서 출발하므로 숫자는 2부터다.
 * (예전에 1개로 뒀다가 거부당해서 판이 영영 멈췄다. 아래 테스트가 이걸 묶어둔다)
 */
export const TIMEOUT_OPENING_BID: Bid = { quantity: 2, face: 2 };

/**
 * `prev` 다음에 `face` 로 걸려면 최소 몇 개여야 하는지.
 *
 * **거부 사유 문구를 만들 때만 쓴다.** 입력칸에 미리 채워 넣으면 전원이 그 값만
 * 누르게 되어 사실상 게임이 수를 제안하는 꼴이 된다 (설계 문서의 결정).
 */
export function minQuantityFor(prev: Bid | null, face: Face): number {
  // 판이 시작되면 말이 **숫자 1 칸** 위에 놓인 채로 출발한다 (실물 보드가 그렇다).
  // 그래서 숫자는 2부터만 걸 수 있다. 해골 트랙은 따로라 해골 1은 열려 있다.
  if (prev === null) return face === SKULL ? 1 : 2;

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

/**
 * `face` 가 테이블에 몇 개 있는지.
 * 숫자를 셀 땐 해골을 함께 세고, 해골을 셀 땐 해골만 센다.
 */
export function countFace(dice: readonly Face[], face: Face): number {
  if (face === SKULL) return dice.filter((d) => d === SKULL).length;
  return dice.filter((d) => d === face || d === SKULL).length;
}

export type CallAction = 'dudo' | 'calza';

export interface Resolution {
  /** 실제 개수 — 공개 연출에서 그대로 보여준다 */
  actual: number;
  /** 주사위를 잃는 사람. 칼사 적중이면 null */
  loserPeerId: string | null;
  /** 주사위를 얻는 사람. 칼사 적중일 때만 */
  gainerPeerId: string | null;
}

export function resolveCall(args: {
  action: CallAction;
  bid: Bid;
  bidderPeerId: string;
  callerPeerId: string;
  allDice: readonly Face[];
}): Resolution {
  const actual = countFace(args.allDice, args.bid.face);

  if (args.action === 'calza') {
    // 딱 맞아야 한다. 많아도 틀린 것이다.
    const exact = actual === args.bid.quantity;
    return {
      actual,
      loserPeerId: exact ? null : args.callerPeerId,
      gainerPeerId: exact ? args.callerPeerId : null,
    };
  }

  // 아냐! — 선언은 '최소 N개' 라는 주장이다. 실제가 그보다 적어야 의심이 맞는다.
  const bluffed = actual < args.bid.quantity;
  return {
    actual,
    loserPeerId: bluffed ? args.bidderPeerId : args.callerPeerId,
    gainerPeerId: null,
  };
}

/**
 * 다음 라운드의 선.
 *
 * 기본은 주사위를 잃은 사람이지만, 잃고 **탈락했으면 선이 될 수 없어서** 다음
 * 살아있는 사람으로 넘긴다. 칼사 적중이면 아무도 안 잃으므로 부른 사람의 다음 사람.
 */
export function nextStarter(args: {
  preferred: string;
  skipPreferred: boolean;
  /** 전체 자리 순서 — 탈락자도 들어 있다 */
  order: readonly string[];
  /** 판정 후 살아있는 사람 */
  alive: ReadonlySet<string>;
}): string {
  const { order, alive } = args;
  const start = order.indexOf(args.preferred);
  if (start < 0) return [...alive][0] ?? args.preferred;

  if (!args.skipPreferred && alive.has(args.preferred)) return args.preferred;

  for (let i = 1; i <= order.length; i += 1) {
    const candidate = order[(start + i) % order.length]!;
    if (alive.has(candidate)) return candidate;
  }
  return args.preferred; // 아무도 안 남은 경우 — 호출부가 이미 게임을 끝냈어야 한다
}
