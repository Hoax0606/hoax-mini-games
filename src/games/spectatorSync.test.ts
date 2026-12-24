import { afterEach, describe, expect, it, vi } from 'vitest';
import * as drawQuiz from './draw-quiz/netSync';
import { createInitialGame, type DrawQuizGame } from './draw-quiz/rules';
import * as wordChain from './word-chain/netSync';
import type { WordChainGame } from './word-chain/rules';

/** PeerJS 는 Set/Map 을 만나면 예외를 던져 메시지를 통째로 버린다 */
function hasSetOrMap(v: unknown): boolean {
  if (v instanceof Set || v instanceof Map) return true;
  return typeof v === 'object' && v !== null && Object.values(v).some(hasSetOrMap);
}

/** 보내는 PC 와 받는 PC 의 performance.now() 원점이 다른 상황 */
const clock = (ms: number): void => { vi.spyOn(performance, 'now').mockReturnValue(ms); };
afterEach(() => { vi.restoreAllMocks(); });

const players = [{ peerId: 'a', nickname: 'A' }, { peerId: 'b', nickname: 'B' }];

describe('도중에 들어온 관전자 sync', () => {
  it('그림 퀴즈: 직렬화할 수 있고, 이미 흐른 시간이 받는 쪽 시계로 이어진다', () => {
    const game: DrawQuizGame = { ...createInitialGame(players, 1), usedWords: new Set(['사과']), turnStartedAt: 90_000 };
    clock(100_000);
    const msg = drawQuiz.encodeSync({ game, strokes: [] });
    expect(hasSetOrMap(msg.payload)).toBe(false);
    expect(JSON.stringify(msg.payload)).not.toContain('사과');
    clock(500);
    expect(drawQuiz.decodeSync(msg)?.game.turnStartedAt).toBe(500 - 10_000);
  });

  it('끝말잇기: 직렬화할 수 있고, 쓴 단어와 흐른 시간이 유지된다', () => {
    const game = { usedWords: new Set(['사과']), turnStartedAt: 90_000 } as WordChainGame;
    clock(100_000);
    const msg = wordChain.encodeSync(game, 100_000);
    expect(hasSetOrMap(msg.payload)).toBe(false);
    clock(500);
    const got = wordChain.decodeSync(msg);
    expect(got?.usedWords.has('사과')).toBe(true);
    expect(got?.turnStartedAt).toBe(500 - 10_000);
  });
});
