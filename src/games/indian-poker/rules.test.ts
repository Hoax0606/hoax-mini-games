import { describe, it, expect } from 'vitest';
import {
  act, dealCards, isRoundOver, leaveRound, nextStarter, rankByChips, settle, startRound, timeoutAction, toCall,
  type Action, type RoundState,
} from './rules';

const call: Action = { type: 'call' };
const die: Action = { type: 'die' };
const raise = (amount: number): Action => ({ type: 'raise', amount });

/** a, b, c… 순서로 앉히고 a 부터 시작한다 */
function round(cards: number[], carry = 0): RoundState {
  return startRound({ peerIds: ['a', 'b', 'c', 'd', 'e', 'f'].slice(0, cards.length), cards, starter: 'a', carry });
}

/** 차례대로 행동시킨다. 하나라도 거부되면 테스트가 바로 깨진다 */
function play(s: RoundState, ...steps: [string, Action][]): RoundState {
  for (const [who, action] of steps) {
    const next = act(s, who, action);
    if (!next) throw new Error(`${who} 의 ${action.type} 이 거부됨`);
    s = next;
  }
  return s;
}

const sum = (delta: Record<string, number>): number => Object.values(delta).reduce((x, y) => x + y, 0);

describe('카드 나누기', () => {
  it('1~10 안에서 나오고 같은 숫자는 두 장까지다', () => {
    const cards = dealCards(20);
    for (let n = 1; n <= 10; n += 1) expect(cards.filter((c) => c === n)).toHaveLength(2);
  });
});

describe('베팅', () => {
  it('아무도 안 올리고 한 바퀴 돌면 끝난다', () => {
    let s = play(round([3, 5, 7]), ['a', call], ['b', call]);
    expect(isRoundOver(s)).toBe(false);
    s = play(s, ['c', call]);
    expect(isRoundOver(s)).toBe(true);
  });

  it('올리면 나머지가 맞출 때까지 이어진다', () => {
    let s = play(round([3, 5, 7]), ['a', call], ['b', raise(3)]);
    expect(toCall(s, 'c')).toBe(3);
    s = play(s, ['c', call]);
    expect(isRoundOver(s)).toBe(false);
    s = play(s, ['a', call]);
    expect(isRoundOver(s)).toBe(true);
  });

  it('차례가 아니면 거부한다', () => {
    expect(act(round([3, 5]), 'b', call)).toBeNull();
  });

  it('레이즈는 1~3개, 정수만 된다', () => {
    for (const n of [0, 4, -1, 1.5, NaN]) expect(act(round([3, 5]), 'a', raise(n))).toBeNull();
  });

  it('레이즈는 한 판에 다 합쳐 3번까지다', () => {
    const s = play(round([3, 5]), ['a', raise(3)], ['b', raise(3)], ['a', raise(3)]);
    expect(act(s, 'b', raise(1))).toBeNull();
    expect(isRoundOver(play(s, ['b', call]))).toBe(true);
  });

  it('죽은 사람은 건너뛴다', () => {
    const s = play(round([3, 5, 7]), ['a', raise(1)], ['b', die], ['c', raise(1)], ['a', raise(1)]);
    expect(s.turn).toBe('c');
  });

  it('한 명만 남으면 바로 끝나고, 더는 아무도 못 움직인다', () => {
    const s = play(round([3, 5]), ['a', die]);
    expect(isRoundOver(s)).toBe(true);
    expect(act(s, 'b', raise(1))).toBeNull();
  });

  it('시간 초과는 낼 게 없으면 콜, 있으면 다이', () => {
    const s = round([3, 5]);
    expect(timeoutAction(s)).toEqual(call);
    expect(timeoutAction(play(s, ['a', raise(1)]))).toEqual(die);
  });
});

describe('정산', () => {
  it('가장 높은 카드가 다 가져간다', () => {
    const r = settle(play(round([3, 9, 7]), ['a', raise(2)], ['b', call], ['c', call]));
    expect(r.winners).toEqual(['b']);
    expect(r.delta).toEqual({ a: -3, b: 6, c: -3 });
  });

  it('더 높은 카드라도 죽었으면 못 이긴다', () => {
    const r = settle(play(round([3, 9]), ['a', raise(1)], ['b', die]));
    expect(r.winners).toEqual(['a']);
    expect(r.delta).toEqual({ a: 1, b: -1 });
  });

  it('비기면 나눠 갖고 남는 칩은 다음 판으로 넘긴다', () => {
    const r = settle(play(round([8, 8, 2]), ['a', call], ['b', call], ['c', call]));
    expect(r.winners).toEqual(['a', 'b']);
    expect(r.delta).toEqual({ a: 0, b: 0, c: -1 });
    expect(r.carry).toBe(1);
  });

  it('넘어온 칩은 이번 승자가 가져간다', () => {
    const r = settle(play(round([8, 2], 1), ['a', call], ['b', call]));
    expect(r.delta).toEqual({ a: 2, b: -1 });
    expect(r.carry).toBe(0);
  });

  it('10 을 들고 죽으면 5개를 더 내고 승자가 가져간다', () => {
    const r = settle(play(round([10, 2]), ['a', die]));
    expect(r.penalized).toEqual(['a']);
    expect(r.delta).toEqual({ a: -6, b: 6 });
  });

  it('칩은 새로 생기거나 사라지지 않는다', () => {
    const s = play(round([10, 8, 8, 1], 1), ['a', die], ['b', raise(2)], ['c', call], ['d', call]);
    const r = settle(s);
    expect(sum(r.delta) + r.carry).toBe(1);
  });
});

describe('나간 사람', () => {
  it('차례인 사람이 나가면 다음 사람에게 넘어간다', () => {
    const s = leaveRound(round([3, 5, 7]), 'a');
    expect(s.turn).toBe('b');
    expect(isRoundOver(s)).toBe(false);
  });

  it('남이 나가면 차례는 그대로다', () => {
    expect(leaveRound(round([3, 5, 7]), 'c').turn).toBe('a');
  });

  it('기다리던 마지막 사람이 나가면 판이 끝난다', () => {
    const s = play(round([3, 5, 7]), ['a', call], ['b', call]);
    expect(isRoundOver(leaveRound(s, 'c'))).toBe(true);
  });

  it('낸 칩은 판에 남고, 10 이어도 벌칙은 없다', () => {
    const r = settle(leaveRound(play(round([10, 2]), ['a', raise(3)]), 'a'));
    expect(r.penalized).toEqual([]);
    expect(r.delta).toEqual({ a: -4, b: 4 });
  });

  it('10 을 들고 죽은 뒤에 나가면 벌칙은 그대로다', () => {
    const s = leaveRound(play(round([10, 2, 3]), ['a', die]), 'a');
    expect(settle(play(s, ['b', call], ['c', call])).penalized).toEqual(['a']);
  });

  it('이미 끝난 판에서는 승자가 나가도 결과가 안 바뀐다', () => {
    const s = play(round([3, 5]), ['a', die]);
    expect(settle(leaveRound(s, 'b')).winners).toEqual(['b']);
  });
});

describe('다음 판 첫 차례', () => {
  it('한 명씩 돌아가고, 나간 사람은 건너뛴다', () => {
    const order = ['a', 'b', 'c'];
    expect(nextStarter(order, 'a', new Set(order))).toBe('b');
    expect(nextStarter(order, 'c', new Set(order))).toBe('a');
    expect(nextStarter(order, 'a', new Set(['a', 'c']))).toBe('c');
  });

  it('직전 첫 차례가 나갔어도 그 다음 자리부터 이어진다', () => {
    expect(nextStarter(['a', 'b', 'c'], 'b', new Set(['a', 'c']))).toBe('c');
  });
});

describe('순위', () => {
  it('칩이 같으면 같은 등수고, 마이너스도 순서대로 매긴다', () => {
    const ranks = rankByChips([
      { peerId: 'a', chips: -4 }, { peerId: 'b', chips: 40 }, { peerId: 'c', chips: 40 }, { peerId: 'd', chips: 12 },
    ]);
    expect(ranks.map((r) => [r.peerId, r.rank])).toEqual([['b', 1], ['c', 1], ['d', 3], ['a', 4]]);
  });
});
