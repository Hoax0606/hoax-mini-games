import { describe, it, expect } from 'vitest';
import { decodeAction, decodeView, encodeAction, encodeView, viewFor, type TableView } from './netSync';

const table = (phase: TableView['phase']): TableView => ({
  phase,
  seats: [
    { peerId: 'a', nickname: '가', chips: 30, card: 10, paid: 1, out: null, act: null },
    { peerId: 'b', nickname: '나', chips: 30, card: 4, paid: 3, out: null, act: null },
    { peerId: 'c', nickname: '다', chips: 30, card: 7, paid: 1, out: 'die', act: { type: 'die' } },
  ],
  turn: 'a', bet: 3, raises: 1, carry: 0, round: 1, totalRounds: 10, remainMs: 20_000, turnNo: 4,
  last: 'b', final: false,
  result: phase === 'reveal' ? { winners: ['a'], penalized: [], delta: { a: 5, b: -3, c: -1 }, carry: 0 } : null,
});

const cards = (v: TableView): (number | null)[] => v.seats.map((s) => s.card);

describe('누구에게 어떤 카드를 보내나', () => {
  it('베팅 중에는 내 카드만 빠지고 남의 카드는 다 간다', () => {
    expect(cards(viewFor(table('bet'), 'a'))).toEqual([null, 4, 7]);
    expect(cards(viewFor(table('bet'), 'b'))).toEqual([10, null, 7]);
  });

  it('죽은 사람도 공개 전까지는 자기 카드를 모른다', () => {
    expect(cards(viewFor(table('bet'), 'c'))).toEqual([10, 4, null]);
  });

  it('관전자는 다 본다', () => {
    expect(cards(viewFor(table('bet'), 'watcher'))).toEqual([10, 4, 7]);
  });

  it('공개되면 내 카드도 보인다', () => {
    expect(cards(viewFor(table('reveal'), 'a'))).toEqual([10, 4, 7]);
  });

  it('원본은 건드리지 않는다 — 방장이 들고 있는 카드가 지워지면 정산을 못 한다', () => {
    const full = table('bet');
    viewFor(full, 'a');
    expect(cards(full)).toEqual([10, 4, 7]);
  });
});

describe('메시지', () => {
  it('판은 보낸 그대로 돌아온다', () => {
    const v = viewFor(table('bet'), 'a');
    const wire = JSON.parse(JSON.stringify(encodeView(v)));
    expect(decodeView(wire)).toEqual(v);
  });

  it('행동은 보낸 그대로 돌아온다', () => {
    for (const action of [{ type: 'call' }, { type: 'die' }, { type: 'raise', amount: 2 }] as const) {
      expect(decodeAction(encodeAction('a', action, 4))).toEqual({ from: 'a', action, turnNo: 4 });
    }
  });

  it('모양이 안 맞는 메시지는 버린다', () => {
    for (const payload of [
      null, {}, { from: 'a' }, { from: 'a', action: null }, { from: 'a', action: { type: 'allin' } },
      { from: 'a', action: { type: 'raise' } }, { from: 'a', action: { type: 'raise', amount: '3' }, turnNo: 1 },
      { from: 1, action: { type: 'call' }, turnNo: 1 }, { from: 'a', action: { type: 'call' } },
    ]) expect(decodeAction({ type: 'ip:act', payload })).toBeNull();
    for (const payload of [null, {}, { seats: 'x' }]) expect(decodeView({ type: 'ip:view', payload })).toBeNull();
  });

  it('숫자 자리에 글자가 든 판은 버린다 — 그대로 innerHTML 에 들어가면 스크립트가 돈다', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const seat = table('reveal').seats[0]!;
    const result = table('reveal').result!;
    for (const patch of [
      { seats: [{ ...seat, card: evil }] }, { seats: [{ ...seat, chips: evil }] }, { seats: [{ ...seat, paid: evil }] },
      { seats: [{ ...seat, act: { type: 'raise', amount: evil } }] }, { seats: [null] },
      { result: {} }, { result: { ...result, delta: { a: evil } } }, { turnNo: evil },
    ]) expect(decodeView({ type: 'ip:view', payload: { ...table('reveal'), ...patch } })).toBeNull();
  });
});
