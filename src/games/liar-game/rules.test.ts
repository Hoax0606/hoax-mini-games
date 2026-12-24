import { describe, expect, it } from 'vitest';
import { advanceHinter, createInitialGame, currentHinter, finalRanking, isCorrectGuess, validateHint } from './rules';

const people = ['a', 'b', 'c'].map((id) => ({ peerId: id, nickname: id }));

describe('도중에 나간 사람', () => {
  it('설명 차례를 건너뛰고 순위에서도 빠진다', () => {
    const game = createInitialGame(people);
    game.phase = 'hint';
    game.order = ['a', 'b', 'c'];
    game.gone.push('b');
    expect(currentHinter(game)).toBe('a');
    expect(advanceHinter(game).done).toBe(false);
    expect(currentHinter(game)).toBe('c');
    expect(finalRanking(game).map((r) => r.peerId)).toEqual(['a', 'c']);
  });
});

describe('제시어 검사', () => {
  it('제시어를 받은 사람만 직접 언급을 막는다', () => {
    expect(validateHint('이건 사과야', '사과').ok).toBe(false);
    expect(validateHint('이건 사과야', '').ok).toBe(true); // 라이어 — 퇴짜로 정답이 새면 안 된다
  });

  it('추측은 띄어쓰기를 무시한다', () => {
    expect(isCorrectGuess('아이스 크림', '아이스크림')).toBe(true);
    expect(isCorrectGuess('사과', '아이스크림')).toBe(false);
  });
});
