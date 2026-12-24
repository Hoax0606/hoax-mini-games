import { describe, it, expect } from 'vitest';
import { createInitialGame, currentDrawer, isDrawingDone, removePlayer } from './rules';

const newGame = (drawIndex: number) => {
  const g = createInitialGame(['a', 'b', 'c', 'd', 'e'].map((id) => ({ peerId: id, nickname: id })), 2);
  g.drawIndex = drawIndex;
  return g;
};

describe('나간 사람 빼기 — 그리기 순서', () => {
  it('두 바퀴째에 앞사람이 나가도 지금 차례는 그대로다', () => {
    const g = newGame(7); // 두 바퀴째 c
    removePlayer(g, 'a');
    expect(currentDrawer(g)).toBe('c');
    expect(g.drawIndex).toBe(5);
  });

  it('지금 차례가 나가면 다음 사람 차례가 된다', () => {
    const g = newGame(2);
    removePlayer(g, 'c');
    expect(currentDrawer(g)).toBe('d');
  });

  it('마지막 차례가 나가면 다 그린 것이다', () => {
    const g = newGame(9);
    removePlayer(g, 'e');
    expect(isDrawingDone(g)).toBe(true);
  });
});
