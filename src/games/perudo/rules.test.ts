import { describe, it, expect } from 'vitest';
import { SKULL, canRaise, minQuantityFor, type Bid } from './rules';

const bid = (quantity: number, face: number): Bid => ({ quantity, face: face as Bid['face'] });

describe('canRaise — 첫 베팅', () => {
  it('앞 베팅이 없으면 아무거나 된다 (집 규칙: 첫 베팅 제한 없음)', () => {
    expect(canRaise(null, bid(1, 2))).toBe(true);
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
  it('앞 베팅이 없으면 1', () => {
    expect(minQuantityFor(null, 3)).toBe(1);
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
