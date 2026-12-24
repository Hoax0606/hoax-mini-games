import { describe, it, expect } from 'vitest';
import { createInitialGame, eliminatePlayer } from './rules';

const game = () => {
  const g = createInitialGame(['a', 'b', 'c', 'd'].map((id) => ({ peerId: id, nickname: id })), 0);
  g.turnStartedAt = 100;
  return g;
};

describe('eliminatePlayer — 차례', () => {
  it('차례가 아닌 사람이 빠지면 지금 차례와 시간은 그대로다', () => {
    const g = game();
    eliminatePlayer(g, 2, 'timeout', 500);
    expect([g.currentTurn, g.turnStartedAt]).toEqual([0, 100]);
  });

  it('차례인 사람이 빠지면 살아 있는 다음 사람에게 넘어간다', () => {
    const g = game();
    eliminatePlayer(g, 1, 'timeout', 500);
    eliminatePlayer(g, 0, 'timeout', 600);
    expect([g.currentTurn, g.turnStartedAt]).toEqual([2, 600]);
  });
});
