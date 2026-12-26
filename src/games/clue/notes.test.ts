import { expect, it } from 'vitest';
import { viewFor, type TableView } from './netSync';
import { autoMarks, noteKey } from './notes';
import type { LogEntry, SuggestLog } from './rules';

const hands: Record<string, number[]> = {
  a: [1, 2, 7, 8, 13, 14], b: [3, 4, 9, 10, 15, 16], c: [5, 11, 17, 18, 19, 20],
};
const suggestion: SuggestLog = {
  kind: 'suggest', by: 'a', cards: [5, 11, 12], passed: ['b'], shownBy: 'c', card: 11, state: 'shown',
};

function table(log: LogEntry[] = [], outs: Record<string, 'wrong' | 'left'> = {}): TableView {
  return {
    seats: ['a', 'b', 'c'].map((peerId, i) => ({
      peerId, nickname: peerId, suspect: i, hand: hands[peerId]!, handCount: 6, out: outs[peerId] ?? null, summoned: false,
    })),
    pawns: [0, 14, 22, 104, 217, 299], answer: [0, 6, 12], turn: 'a', step: 'act', dice: null, canSuggest: false,
    log, winner: null, turnNo: 1, remainMs: 0,
  };
}
/** 그 사람이 받은 판으로만 메모한다. 돌려주는 함수는 카드 한 줄을 [a, b, c] 순서로 읽는다 */
function marks(t: TableView, me: string): (card: number) => (string | undefined)[] {
  const m = autoMarks(viewFor(t, me));
  return (card) => ['a', 'b', 'c'].map((id) => m.get(noteKey(card, id)));
}

it('내 카드는 나만 yes, 나에게 없는 카드는 나만 no 다', () => {
  const at = marks(table(), 'a');
  expect(at(1)).toEqual(['yes', 'no', 'no']);
  expect(at(3)).toEqual(['no', undefined, undefined]);
});

it('본 카드는 보여준 사람이 yes, "없다" 고 한 사람은 세 장 다 no 다', () => {
  const at = marks(table([suggestion]), 'a');
  expect(at(11)).toEqual(['no', 'no', 'yes']);
  expect(at(5)).toEqual(['no', 'no', undefined]);
  expect(at(12)).toEqual(['no', 'no', undefined]);
});

it('옆에서 본 사람은 무슨 카드였는지 모른다', () => {
  const at = marks(table([{ ...suggestion, by: 'c', cards: [3, 6, 12], passed: ['a'], shownBy: 'b', card: 3 }]), 'a');
  expect(at(3)).toEqual(['no', undefined, undefined]);
});

it('아무도 없었으면 물어본 사람들만 no 다. 추리한 사람은 자기 카드를 말했을 수 있다', () => {
  const none: SuggestLog = {
    ...suggestion, by: 'b', cards: [3, 6, 12], passed: ['c', 'a'], shownBy: null, card: null, state: 'none',
  };
  expect(marks(table([none]), 'a')(3)).toEqual(['no', undefined, 'no']);
});

it('취소된 추리는 이미 넘긴 사람만 no 다', () => {
  const cancelled: SuggestLog = {
    ...suggestion, by: 'a', cards: [3, 11, 12], passed: ['b'], shownBy: null, card: null, state: 'cancelled',
  };
  // a 가 나가서 a 의 손패는 공개됐다. c 는 자기 손패를 안다. b 는 "없다" 고 한 것만 안다
  const at = marks(table([cancelled], { a: 'left' }), 'c');
  expect(at(12)).toEqual(['no', 'no', 'no']);
  expect(at(6)).toEqual(['no', undefined, 'no']);
});

it('나간 사람의 손패가 공개되면 그 줄이 다 채워진다', () => {
  const at = marks(table([], { c: 'left' }), 'a');
  expect(at(17)).toEqual(['no', 'no', 'yes']);
  expect(at(0)).toEqual(['no', undefined, 'no']);
});

it('정답을 알게 되면 그 카드는 모두 no 다', () => {
  expect(marks(table([], { a: 'wrong' }), 'a')(12)).toEqual(['no', 'no', 'no']);
});
