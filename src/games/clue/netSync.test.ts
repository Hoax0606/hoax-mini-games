import { describe, expect, it } from 'vitest';
import {
  decodeAction, decodeEnd, decodeHello, decodeView, encodeAction, encodeEnd, encodeHello, encodeView, viewFor,
  type TableView,
} from './netSync';
import type { Action } from './rules';

/** a 가 추리했고 c 가 11 을 보여준 판. 방장이 들고 있는, 가리지 않은 상태다 */
function table(patch: Partial<TableView> = {}): TableView {
  const hands = [[1, 2, 7, 8, 13, 14], [3, 4, 9, 10, 15, 16], [5, 11, 17, 18, 19, 20]];
  return {
    seats: ['a', 'b', 'c'].map((peerId, i) => ({
      peerId, nickname: `닉${peerId}`, suspect: i, hand: hands[i]!, handCount: 6, out: null, summoned: false,
    })),
    pawns: [0, 14, 22, 104, 217, 299],
    answer: [0, 6, 12], turn: 'a', step: 'act', dice: [2, 3], canSuggest: false,
    log: [{ kind: 'suggest', by: 'a', cards: [5, 11, 12], passed: ['b'], shownBy: 'c', card: 11, state: 'shown' }],
    winner: null, turnNo: 4, remainMs: 30_000,
    ...patch,
  };
}
const out = (id: string, why: 'wrong' | 'left'): TableView['seats'] =>
  table().seats.map((s) => (s.peerId === id ? { ...s, out: why } : s));
const handsOf = (v: TableView): boolean[] => v.seats.map((s) => s.hand !== null);
const shownCard = (v: TableView): unknown => v.log.map((e) => (e.kind === 'suggest' ? e.card : 'accuse'))[0];

describe('가리기', () => {
  it('자기 손패만 보이고, 남은 장수만 안다', () => {
    const v = viewFor(table(), 'b');
    expect(handsOf(v)).toEqual([false, true, false]);
    expect(v.seats.map((s) => s.handCount)).toEqual([6, 6, 6]);
  });

  it('보여준 카드는 두 사람만 안다', () => {
    expect(shownCard(viewFor(table(), 'a'))).toBe(11);
    expect(shownCard(viewFor(table(), 'c'))).toBe(11);
    expect(shownCard(viewFor(table(), 'b'))).toBeNull();
  });

  it('정답은 고발에 실패한 본인만 안다', () => {
    const seats = out('b', 'wrong');
    expect(viewFor(table(), 'a').answer).toBeNull();
    expect(viewFor(table({ seats }), 'b').answer).toEqual([0, 6, 12]);
    expect(viewFor(table({ seats }), 'a').answer).toBeNull();
    // 정답을 알게 됐다고 남의 손패까지 보이면 안 된다
    expect(handsOf(viewFor(table({ seats }), 'b'))).toEqual([false, true, false]);
  });

  it('나간 사람의 손패는 모두에게 공개된다', () => {
    expect(handsOf(viewFor(table({ seats: out('c', 'left') }), 'b'))).toEqual([false, true, true]);
  });

  it('관전자는 손패와 정답을 못 보고, 끝난 판은 전부 보인다', () => {
    const v = viewFor(table(), 'watcher');
    expect(v.answer).toBeNull();
    expect(v.seats.every((s) => s.out === 'left' || s.hand === null)).toBe(true);
    const over = table({ step: 'over', winner: 'a' });
    expect(viewFor(over, 'b')).toEqual(over);
  });

  it('방장이 들고 있는 판은 바뀌지 않는다', () => {
    const t = table();
    viewFor(t, 'b');
    expect(t).toEqual(table());
  });
});

describe('메시지', () => {
  it('보낸 그대로 읽힌다', () => {
    const actions: Action[] = [
      { type: 'roll' }, { type: 'passage' }, { type: 'stay' }, { type: 'end' }, { type: 'go', to: 40 },
      { type: 'suggest', suspect: 1, tool: 7 }, { type: 'show', card: 3 }, { type: 'accuse', cards: [0, 6, 12] },
    ];
    for (const action of actions) {
      expect(decodeAction(encodeAction('b', action, 7))).toEqual({ from: 'b', action, turnNo: 7 });
    }
    expect(decodeHello(encodeHello('b'))).toEqual({ from: 'b' });
    for (const who of ['a', 'b', 'c', 'watcher']) {
      const v = viewFor(table(), who);
      expect(decodeView(encodeView(v))).toEqual(v);
    }
    expect(decodeEnd(encodeEnd({ winner: 'me', summary: { gameId: 'clue', players: [{ peerId: 'a' }] } }))).toMatchObject({ winner: 'me' });
  });

  it('모양이 틀린 행동은 버린다', () => {
    const bad = [null, {}, { type: 'win' }, { type: 'go' }, { type: 'go', to: '3' }, { type: 'show', card: null },
      { type: 'suggest', suspect: 1 }, { type: 'accuse', cards: [0, 6] }, { type: 'accuse', cards: '012' }];
    for (const action of bad) expect(decodeAction({ type: 'cl:act', payload: { from: 'b', action, turnNo: 1 } })).toBeNull();
    expect(decodeAction({ type: 'cl:act', payload: { from: 'b', action: { type: 'roll' } } })).toBeNull();
    expect(decodeAction({ type: 'cl:act', payload: null })).toBeNull();
  });

  it('모양이 틀린 판은 버린다', () => {
    const t = table();
    const bad: object[] = [
      { seats: null }, { seats: [null] }, { seats: [{ ...t.seats[0], suspect: '<b>' }] },
      { seats: [{ ...t.seats[0], hand: [21] }] }, { seats: [{ ...t.seats[0], out: '<b>' }] },
      { pawns: [0, 1] }, { pawns: ['<b>', 0, 0, 0, 0, 0] }, { step: '<b>' }, { dice: ['<b>', 1] }, { remainMs: '9' },
      { answer: [6, 0, 12] }, { log: [{ kind: 'suggest' }] }, { log: [{ ...t.log[0], card: '<b>' }] },
      { log: [{ kind: 'accuse', by: 'a', cards: [0, 6, 99], ok: false }] },
    ];
    for (const patch of bad) {
      expect(decodeView({ type: 'cl:view', payload: { ...t, ...patch } }), JSON.stringify(patch)).toBeNull();
    }
    expect(decodeView({ type: 'cl:view', payload: null })).toBeNull();
    expect(decodeView({ type: 'ip:view', payload: t })).toBeNull();
  });
});
