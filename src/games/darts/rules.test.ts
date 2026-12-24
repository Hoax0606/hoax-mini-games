import { describe, it, expect } from 'vitest';
import { applyDartHit, buildRankings, createGameState, removePlayer } from './rules';
import type { HitResult } from './board';

const seeds = ['a', 'b', 'c'].map((id) => ({ peerId: id, nickname: id }));
const hit = (segment: number, multiplier: 1 | 2 | 3): HitResult =>
  ({ kind: multiplier === 3 ? 'triple' : 'single-outer', segment, multiplier, score: segment * multiplier }) as HitResult;

describe('크리켓 순위', () => {
  it('점수가 같아도 먼저 다 닫은 승자가 1등이다', () => {
    const g = createGameState('cricket', 'normal', seeds.slice(0, 2));
    g.currentIdx = 1;
    g.players[1]!.cricketMarks = { 15: 3, 16: 3, 17: 3, 18: 3, 19: 3, bull: 3 };
    applyDartHit(g, hit(20, 3));
    expect(g.winnerPeerId).toBe('b');
    expect(buildRankings(g).map((r) => r.peerId)).toEqual(['b', 'a']);
  });
});

describe('나간 사람 빼기', () => {
  it('그 사람 차례였으면 다음 사람 차례가 된다', () => {
    const g = createGameState('301', 'normal', seeds);
    g.currentIdx = 1;
    expect(removePlayer(g, 'b')).toBe(true);
    expect(g.players[g.currentIdx]!.peerId).toBe('c');
    expect(g.round).toBe(1);
  });

  it('앞사람이 나가도 지금 차례는 그대로다', () => {
    const g = createGameState('301', 'normal', seeds);
    g.currentIdx = 2;
    expect(removePlayer(g, 'a')).toBe(false);
    expect(g.players[g.currentIdx]!.peerId).toBe('c');
  });

  it('마지막 라운드의 마지막 사람이 나가면 남은 사람끼리 점수로 끝난다', () => {
    const g = createGameState('countup', 'normal', seeds);
    g.round = 7;
    g.currentIdx = 2;
    g.players[1]!.countupTotal = 50;
    g.players[2]!.countupTotal = 99;
    removePlayer(g, 'c');
    expect(g.finished).toBe(true);
    expect(g.winnerPeerId).toBe('b');
  });

  it('한 명만 남으면 그 사람 승', () => {
    const g = createGameState('301', 'normal', seeds.slice(0, 2));
    removePlayer(g, 'a');
    expect(g.winnerPeerId).toBe('b');
  });
});
