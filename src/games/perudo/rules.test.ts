import { describe, it, expect } from 'vitest';
import {
  SKULL, canRaise, minQuantityFor, countFace, resolveCall, nextStarter,
  TIMEOUT_OPENING_BID,
  type Bid, type Face,
} from './rules';

const bid = (quantity: number, face: number): Bid => ({ quantity, face: face as Bid['face'] });

describe('canRaise — 첫 베팅', () => {
  it('말이 숫자 1 칸에서 출발하므로 숫자는 2부터다', () => {
    expect(canRaise(null, bid(1, 2))).toBe(false);
    expect(canRaise(null, bid(2, 2))).toBe(true);
  });

  it('해골 트랙은 따로라 해골 1은 걸 수 있다', () => {
    expect(canRaise(null, bid(1, SKULL))).toBe(true);
  });

  it('그 위로는 개수 제한이 없다 — 처음부터 크게 질러도 된다', () => {
    expect(canRaise(null, bid(6, SKULL))).toBe(true);
    expect(canRaise(null, bid(99, 6))).toBe(true);
  });

  it('개수가 1 미만이면 안 된다', () => {
    expect(canRaise(null, bid(0, 3))).toBe(false);
    expect(canRaise(null, bid(-1, 3))).toBe(false);
  });
});

describe('canRaise — 숫자끼리', () => {
  it('개수를 올리면 눈은 아무거나 된다', () => {
    expect(canRaise(bid(3, 3), bid(4, 2))).toBe(true);
    expect(canRaise(bid(3, 3), bid(4, 6))).toBe(true);
  });

  it('개수가 같으면 눈이 더 높아야 한다', () => {
    expect(canRaise(bid(3, 3), bid(3, 5))).toBe(true);
    expect(canRaise(bid(3, 3), bid(3, 2))).toBe(false);
    expect(canRaise(bid(3, 3), bid(3, 3))).toBe(false);
  });

  it('개수가 줄면 안 된다', () => {
    expect(canRaise(bid(3, 3), bid(2, 6))).toBe(false);
  });

  it('개수 상한은 없다 — 테이블 주사위보다 많아도 합법이다 (그건 실력 문제)', () => {
    expect(canRaise(bid(3, 3), bid(100, 2))).toBe(true);
  });
});

describe('canRaise — 숫자에서 해골로', () => {
  it('앞 개수의 절반(올림) 이상이어야 한다', () => {
    expect(canRaise(bid(7, 5), bid(4, SKULL))).toBe(true);
    expect(canRaise(bid(7, 5), bid(3, SKULL))).toBe(false);
  });

  it('절반보다 많이 부르는 건 자유다', () => {
    expect(canRaise(bid(7, 5), bid(5, SKULL))).toBe(true);
  });

  it('짝수는 정확히 절반이면 된다', () => {
    expect(canRaise(bid(8, 5), bid(4, SKULL))).toBe(true);
    expect(canRaise(bid(8, 5), bid(3, SKULL))).toBe(false);
  });

  it('1개짜리에서도 해골 1개로 갈 수 있다', () => {
    expect(canRaise(bid(1, 3), bid(1, SKULL))).toBe(true);
  });
});

describe('canRaise — 해골에서 숫자로', () => {
  it('앞 개수의 2배 + 1 이상이어야 한다', () => {
    expect(canRaise(bid(4, SKULL), bid(9, 2))).toBe(true);
    expect(canRaise(bid(4, SKULL), bid(8, 6))).toBe(false);
  });

  it('더 많이 부르는 건 자유다', () => {
    expect(canRaise(bid(4, SKULL), bid(12, 2))).toBe(true);
  });
});

describe('canRaise — 해골끼리', () => {
  it('개수를 올려야 한다', () => {
    expect(canRaise(bid(4, SKULL), bid(5, SKULL))).toBe(true);
    expect(canRaise(bid(4, SKULL), bid(4, SKULL))).toBe(false);
    expect(canRaise(bid(4, SKULL), bid(3, SKULL))).toBe(false);
  });
});

describe('minQuantityFor — 거부 사유 문구용', () => {
  it('앞 베팅이 없으면 숫자는 2, 해골은 1', () => {
    expect(minQuantityFor(null, 3)).toBe(2);
    expect(minQuantityFor(null, SKULL)).toBe(1);
  });

  it('숫자 → 더 높은 눈이면 같은 개수', () => {
    expect(minQuantityFor(bid(7, 5), 6)).toBe(7);
  });

  it('숫자 → 같거나 낮은 눈이면 개수 +1', () => {
    expect(minQuantityFor(bid(7, 5), 5)).toBe(8);
    expect(minQuantityFor(bid(7, 5), 2)).toBe(8);
  });

  it('숫자 → 해골이면 절반 올림', () => {
    expect(minQuantityFor(bid(7, 5), SKULL)).toBe(4);
  });

  it('해골 → 숫자면 2배 + 1', () => {
    expect(minQuantityFor(bid(4, SKULL), 2)).toBe(9);
    expect(minQuantityFor(bid(4, SKULL), 6)).toBe(9);
  });

  it('해골 → 해골이면 +1', () => {
    expect(minQuantityFor(bid(4, SKULL), SKULL)).toBe(5);
  });
});

const hand = (...faces: number[]): Face[] => faces as Face[];

describe('countFace', () => {
  it('숫자를 셀 땐 해골을 함께 센다 (해골은 만능)', () => {
    expect(countFace(hand(SKULL, SKULL, 3, 5, 3), 3)).toBe(4);
  });

  it('해골을 셀 땐 해골만 센다', () => {
    expect(countFace(hand(SKULL, SKULL, 3, 5, 3), SKULL)).toBe(2);
  });

  it('해골이 없으면 그냥 그 눈만 센다', () => {
    expect(countFace(hand(2, 2, 2), 2)).toBe(3);
  });

  it('하나도 없으면 0', () => {
    expect(countFace(hand(2, 3, 4), 6)).toBe(0);
  });
});

describe('resolveCall — 아냐! (두도)', () => {
  const base = {
    action: 'dudo' as const,
    bid: { quantity: 5, face: 3 as Face },
    bidderPeerId: 'B',
    callerPeerId: 'C',
  };

  it('실제가 선언보다 적으면 베팅한 사람이 잃는다', () => {
    const r = resolveCall({ ...base, allDice: hand(3, 3, 3, SKULL, 6, 6) });
    expect(r.actual).toBe(4);
    expect(r.loserPeerId).toBe('B');
    expect(r.gainerPeerId).toBe(null);
  });

  it('실제가 선언과 같으면 아냐! 부른 사람이 잃는다', () => {
    const r = resolveCall({ ...base, allDice: hand(3, 3, 3, 3, SKULL, 6) });
    expect(r.actual).toBe(5);
    expect(r.loserPeerId).toBe('C');
  });

  it('실제가 선언보다 많아도 아냐! 부른 사람이 잃는다', () => {
    const r = resolveCall({ ...base, allDice: hand(3, 3, 3, 3, SKULL, SKULL) });
    expect(r.actual).toBe(6);
    expect(r.loserPeerId).toBe('C');
  });
});

describe('resolveCall — 맞아! (칼사)', () => {
  const base = {
    action: 'calza' as const,
    bid: { quantity: 5, face: 3 as Face },
    bidderPeerId: 'B',
    callerPeerId: 'C',
  };

  it('정확히 맞으면 부른 사람이 얻는다', () => {
    const r = resolveCall({ ...base, allDice: hand(3, 3, 3, 3, SKULL, 6) });
    expect(r.actual).toBe(5);
    expect(r.gainerPeerId).toBe('C');
    expect(r.loserPeerId).toBe(null);
  });

  it('적으면 부른 사람이 잃는다', () => {
    const r = resolveCall({ ...base, allDice: hand(3, 3, 3, SKULL, 6, 6) });
    expect(r.loserPeerId).toBe('C');
    expect(r.gainerPeerId).toBe(null);
  });

  it('많아도 부른 사람이 잃는다 — 딱 맞아야 한다', () => {
    const r = resolveCall({ ...base, allDice: hand(3, 3, 3, 3, SKULL, SKULL) });
    expect(r.loserPeerId).toBe('C');
  });
});

describe('nextStarter', () => {
  const order = ['A', 'B', 'C', 'D'];
  const all = new Set(order);

  it('주사위를 잃은 사람이 다음 선이다', () => {
    expect(nextStarter({ preferred: 'B', skipPreferred: false, order, alive: all })).toBe('B');
  });

  it('잃고 탈락했으면 그 다음 살아있는 사람이 선이다', () => {
    const alive = new Set(['A', 'C', 'D']);
    expect(nextStarter({ preferred: 'B', skipPreferred: false, order, alive })).toBe('C');
  });

  it('칼사 적중이면 부른 사람의 다음 사람이 선이다', () => {
    expect(nextStarter({ preferred: 'B', skipPreferred: true, order, alive: all })).toBe('C');
  });

  it('끝에서 처음으로 돌아간다', () => {
    expect(nextStarter({ preferred: 'D', skipPreferred: true, order, alive: all })).toBe('A');
  });

  it('탈락자를 건너뛰며 돌아간다', () => {
    const alive = new Set(['A', 'D']);
    expect(nextStarter({ preferred: 'B', skipPreferred: false, order, alive })).toBe('D');
  });
});

describe('TIMEOUT_OPENING_BID', () => {
  // 시간 초과 때 호스트가 대신 내는 베팅이다. 불법이면 거부되고 아무도 다음을
  // 안 걸어서 판이 영영 멈춘다 — 실제로 한 번 그렇게 굳었다.
  it('첫 베팅으로 합법이어야 한다', () => {
    expect(canRaise(null, TIMEOUT_OPENING_BID)).toBe(true);
  });

  it('손패와 무관한 고정값이어야 한다 (정보가 새면 안 된다)', () => {
    expect(TIMEOUT_OPENING_BID).toEqual({ quantity: 2, face: 2 });
  });
});
