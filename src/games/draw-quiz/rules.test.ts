import { describe, it, expect } from 'vitest';
import { computeWinners, createInitialGame, pickNextDrawer } from './rules';

const newGame = () => createInitialGame(['a', 'b', 'c'].map((id) => ({ peerId: id, nickname: id })), 9);

describe('나간 사람', () => {
  it('다음 바퀴에도 출제 차례가 오지 않는다', () => {
    const g = newGame();
    const left = new Set(['b']);
    const order = Array.from({ length: 4 }, () => {
      const p = pickNextDrawer(g, left)!;
      p.hasDrawn = true;
      return p.peerId;
    });
    expect(order).toEqual(['a', 'c', 'a', 'c']);
  });

  it('점수가 가장 높아도 우승하지 못한다', () => {
    const g = newGame();
    g.players[1]!.score = 5;
    g.players[2]!.score = 1;
    expect(computeWinners(g, new Set(['b'])).map((p) => p.peerId)).toEqual(['c']);
  });
});
