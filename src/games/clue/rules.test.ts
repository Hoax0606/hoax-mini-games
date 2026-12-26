import { describe, expect, it } from 'vitest';
import {
  MAP, MAP_W, PASSAGES, ROOM_COUNT, act, cellAt, leave, newGame, roomCard, showable, timeout, walkTo, walkable,
  type Action, type GameState, type Seat,
} from './rules';

const ids = ['a', 'b', 'c', 'd', 'e', 'f'];

/** a 부터 시작하는 3인 판. 정답은 요리사(0) · 포크(6) · 주방(12), a 의 말은 주방에 있다 */
function table(patch: Partial<GameState> = {}): GameState {
  const base = newGame(['a', 'b', 'c'], 'a');
  const hands = [[1, 2, 7, 8, 13, 14], [3, 4, 9, 10, 15, 16], [5, 11, 17, 18, 19, 20]];
  return {
    ...base,
    answer: [0, 6, 12],
    seats: base.seats.map((seat, i) => ({ ...seat, suspect: i, hand: hands[i]! })),
    pawns: [0, cellAt(5, 0), cellAt(13, 0), cellAt(0, 5), cellAt(24, 10), cellAt(5, 15)],
    ...patch,
  };
}

/** 차례대로 행동시킨다. 하나라도 거부되면 테스트가 바로 깨진다 */
function play(s: GameState, ...steps: [string, Action][]): GameState {
  for (const [who, action] of steps) {
    const next = act(s, who, action);
    if (!next) throw new Error(`${who} 의 ${action.type} 이 거부됨`);
    s = next;
  }
  return s;
}
/** 주사위를 정해서 굴린다 */
const rolled = (s: GameState, a: number, b: number): GameState => ({ ...play(s, [s.turn, { type: 'roll' }]), dice: [a, b] });
/** 바로 추리할 수 있는 상태 */
const ready = (patch: Partial<GameState> = {}): GameState => table({ step: 'act', canSuggest: true, ...patch });
const seat = (s: GameState, id: string): Seat => s.seats.find((x) => x.peerId === id)!;

describe('판', () => {
  it('문 앞 칸은 저마다 방 하나에만 붙어 있고, 모든 방에 문이 있다', () => {
    const owners = new Set<string>();
    MAP.forEach((line, y) => {
      expect(line).toHaveLength(MAP_W);
      [...line].forEach((ch, x) => {
        if (ch !== '+') return;
        const near = [[1, 0], [-1, 0], [0, 1], [0, -1]]
          .map(([dx, dy]) => MAP[y + dy!]?.[x + dx!]).filter((c) => c && /\d/.test(c));
        expect(near).toHaveLength(1);
        owners.add(near[0]!);
      });
    });
    expect(owners.size).toBe(ROOM_COUNT);
  });

  it('비밀 통로는 양쪽으로 이어진다', () => {
    for (const [from, to] of Object.entries(PASSAGES)) expect(PASSAGES[to]).toBe(Number(from));
  });
});

describe('준비', () => {
  it('정답 세 장과 손패를 합치면 21장이 한 장씩이다', () => {
    for (let n = 3; n <= 6; n += 1) {
      const s = newGame(ids.slice(0, n), 'b');
      const all = [...s.answer, ...s.seats.flatMap((x) => x.hand)].sort((x, y) => x - y);
      expect(all).toEqual(Array.from({ length: 21 }, (_, i) => i));
      expect(new Set(s.seats.map((x) => x.suspect)).size).toBe(n);
    }
  });

  it('장수가 안 맞으면 늦게 하는 사람이 더 받는다', () => {
    const s = newGame(ids.slice(0, 4), 'b'); // b c d a 순서
    expect(['b', 'c', 'd', 'a'].map((id) => seat(s, id).hand.length)).toEqual([4, 4, 5, 5]);
  });
});

describe('움직이기', () => {
  it('차례가 아니거나 굴리기 전이면 못 간다', () => {
    expect(act(table(), 'b', { type: 'roll' })).toBeNull();
    expect(act(table(), 'a', { type: 'go', to: 1 })).toBeNull();
  });

  it('나온 수 안에 있는 방에만 들어가고, 들어가면 추리할 수 있다', () => {
    expect(walkable(rolled(table(), 1, 2)).has(1)).toBe(false); // 주방 → 식당은 9칸
    const s = rolled(table(), 5, 4);
    expect(walkable(s).get(1)).toBe(9);
    expect(play(s, ['a', { type: 'go', to: 1 }])).toMatchObject({ step: 'act', canSuggest: true });
  });

  it('나왔던 방으로는 다시 못 들어간다', () => {
    expect(walkable(rolled(table(), 6, 6)).has(0)).toBe(false);
  });

  it('남의 말이 있는 칸은 지나가지만 멈추지는 못한다', () => {
    const block = cellAt(10, 1); // 주방 → 식당 길 한가운데 (바깥 복도)
    const pawns = table().pawns.map((p, i) => (i === 1 ? block : p));
    const s = rolled(table({ pawns }), 5, 4);
    expect(walkable(s).has(block)).toBe(false);
    expect(walkable(s).get(1)).toBe(9);
  });

  it('먼 방을 누르면 그쪽으로 갈 수 있는 만큼 간다', () => {
    const s = rolled(table(), 1, 2);
    const stop = walkTo(s, 1)!;
    expect(walkable(s).get(stop)).toBe(3);
    const after = play(s, ['a', { type: 'go', to: 1 }]);
    expect(after).toMatchObject({ step: 'act', canSuggest: false });
    expect(after.pawns[0]).toBe(stop);
    expect(stop).toBe(cellAt(8, 2)); // 식당 쪽으로 3칸 간 자리
  });

  it('없는 칸이나 방 안쪽 칸은 거부한다', () => {
    const s = rolled(table(), 6, 6);
    for (const to of [-1, 1.5, NaN, 9999, cellAt(3, 3)]) expect(act(s, 'a', { type: 'go', to })).toBeNull(); // (3,3) 은 방 안쪽
  });

  it('비밀 통로는 이어진 방에서만, 굴리기 전에만 쓴다', () => {
    const s = play(table(), ['a', { type: 'passage' }]);
    expect(s).toMatchObject({ step: 'act', canSuggest: true });
    expect(s.pawns[0]).toBe(8);
    expect(act(rolled(table(), 1, 1), 'a', { type: 'passage' })).toBeNull();
    expect(act(table({ pawns: [1, ...table().pawns.slice(1)] }), 'a', { type: 'passage' })).toBeNull();
  });
});

describe('추리와 반박', () => {
  const suggest: Action = { type: 'suggest', suspect: 5, tool: 9 };

  it('방에 들어온 차례에 한 번만, 지금 있는 방으로 한다', () => {
    expect(act(table({ step: 'act', canSuggest: false }), 'a', suggest)).toBeNull();
    const s = play(ready(), ['a', suggest]);
    expect(s.log.at(-1)).toMatchObject({ kind: 'suggest', by: 'a', cards: [5, 9, roomCard(0)] });
    const done = play(s, ['b', { type: 'show', card: 9 }]);
    expect(act(done, 'a', suggest)).toBeNull();
  });

  it('인물과 도구가 아닌 카드로는 못 한다', () => {
    expect(act(ready(), 'a', { type: 'suggest', suspect: 6, tool: 9 })).toBeNull();
    expect(act(ready(), 'a', { type: 'suggest', suspect: 0, tool: 12 })).toBeNull();
  });

  it('다음 사람부터 보고, 가진 첫 사람만 보여준다', () => {
    let s = play(ready(), ['a', { type: 'suggest', suspect: 5, tool: 11 }]); // 둘 다 c
    expect(s.log.at(-1)).toMatchObject({ passed: ['b'], shownBy: 'c', state: 'asking' });
    expect(showable(s)).toEqual([5, 11]);
    expect(act(s, 'b', { type: 'show', card: 5 })).toBeNull();
    expect(act(s, 'c', { type: 'show', card: 17 })).toBeNull();
    s = play(s, ['c', { type: 'show', card: 11 }]);
    expect(s).toMatchObject({ step: 'act', turn: 'a' });
    expect(s.log.at(-1)).toMatchObject({ state: 'shown', card: 11 });
  });

  it('아무도 없으면 바로 끝난다. 내 카드를 섞어 말해도 남이 없으면 없는 거다', () => {
    const s = play(ready(), ['a', { type: 'suggest', suspect: 1, tool: 6 }]);
    expect(s).toMatchObject({ step: 'act' });
    expect(s.log.at(-1)).toMatchObject({ state: 'none', passed: ['b', 'c'], shownBy: null });
  });

  it('탈락한 사람도 보여준다', () => {
    const seats = table().seats.map((x) => (x.peerId === 'b' ? { ...x, out: 'wrong' as const } : x));
    expect(play(ready({ seats }), ['a', suggest]).log.at(-1)).toMatchObject({ shownBy: 'b' });
  });

  it('불려 온 사람은 자기 차례에 움직이지 않고 추리할 수 있다', () => {
    let s = play(ready(), ['a', { type: 'suggest', suspect: 1, tool: 6 }], ['a', { type: 'end' }]); // 1 = b 의 말
    expect(s.pawns[1]).toBe(0);
    s = play(s, ['b', { type: 'stay' }]);
    expect(s).toMatchObject({ step: 'act', canSuggest: true });
  });

  it('제 발로 들어와 머문 방에서는 다음 차례에 그냥 추리하지 못한다', () => {
    expect(act(table(), 'a', { type: 'stay' })).toBeNull();
    // 이미 있던 방으로 불려도 옮겨진 게 아니다
    const pawns = table().pawns.map((p, i) => (i === 1 ? 0 : p));
    const s = play(ready({ pawns }), ['a', { type: 'suggest', suspect: 1, tool: 6 }], ['a', { type: 'end' }]);
    expect(act(s, 'b', { type: 'stay' })).toBeNull();
  });
});

describe('고발', () => {
  it('맞으면 이긴다', () => {
    expect(play(table(), ['a', { type: 'accuse', cards: [0, 6, 12] }])).toMatchObject({ step: 'over', winner: 'a' });
  });

  it('틀리면 탈락하고, 말은 고발한 방으로 치워지고, 차례가 넘어간다', () => {
    let s = play(table(), ['a', { type: 'accuse', cards: [0, 6, 13] }]);
    expect(seat(s, 'a').out).toBe('wrong');
    expect(s.pawns[0]).toBe(1);
    expect(s).toMatchObject({ turn: 'b', step: 'move', winner: null });
    s = play(rolled(s, 1, 1), ['b', { type: 'end' }]);
    s = play(rolled(s, 1, 1), ['c', { type: 'end' }]);
    expect(s.turn).toBe('b'); // a 는 건너뛴다
  });

  it('혼자 남으면 이긴다', () => {
    const s = play(table(), ['a', { type: 'accuse', cards: [0, 6, 13] }], ['b', { type: 'accuse', cards: [0, 7, 12] }]);
    expect(s).toMatchObject({ step: 'over', winner: 'c' });
  });

  it('반박을 기다리는 중이거나 종류가 안 맞으면 못 한다', () => {
    const asking = play(ready(), ['a', { type: 'suggest', suspect: 5, tool: 9 }]);
    expect(act(asking, 'a', { type: 'accuse', cards: [0, 6, 12] })).toBeNull();
    expect(act(table(), 'a', { type: 'accuse', cards: [6, 0, 12] })).toBeNull();
  });
});

describe('시간 초과', () => {
  it('차례면 탈락 없이 넘어가고, 반박이면 가진 것 중 하나를 보여준다', () => {
    const s = timeout(table());
    expect(s).toMatchObject({ turn: 'b', step: 'move' });
    expect(seat(s, 'a').out).toBeNull();
    const shown = timeout(play(ready(), ['a', { type: 'suggest', suspect: 5, tool: 11 }]), () => 0.99);
    expect(shown.log.at(-1)).toMatchObject({ state: 'shown', card: 11 });
    expect(shown).toMatchObject({ turn: 'a', step: 'act' });
  });
});

describe('이탈', () => {
  it('차례인 사람이 나가면 다음 사람에게 넘어간다', () => {
    expect(leave(table(), 'a')).toMatchObject({ turn: 'b', step: 'move' });
  });

  it('차례가 아닌 사람이 나가도 차례는 그대로다', () => {
    expect(leave(ready(), 'c')).toMatchObject({ turn: 'a', step: 'act', canSuggest: true });
  });

  it('반박할 사람이 나가면 그다음 사람부터 다시 본다', () => {
    const asking = play(ready(), ['a', { type: 'suggest', suspect: 5, tool: 9 }]); // b 가 9, c 가 5
    expect(leave(asking, 'b').log.at(-1)).toMatchObject({ state: 'asking', shownBy: 'c', passed: [] });
  });

  it('추리한 사람이 나가면 그 추리는 취소된다. 아무도 없었던 게 아니다', () => {
    const asking = play(ready(), ['a', { type: 'suggest', suspect: 5, tool: 9 }]);
    const s = leave(asking, 'a');
    expect(s).toMatchObject({ turn: 'b', step: 'move' });
    expect(s.log.at(-1)).toMatchObject({ state: 'cancelled', card: null });
  });

  it('탈락 안 한 사람이 한 명만 남으면 그 사람이 이긴다', () => {
    const s = play(table(), ['a', { type: 'accuse', cards: [0, 6, 13] }]);
    expect(leave(s, 'b')).toMatchObject({ step: 'over', winner: 'c' });
  });

  it('끝난 판의 승자는 바뀌지 않는다', () => {
    const over = play(table(), ['a', { type: 'accuse', cards: [0, 6, 12] }]);
    expect(leave(over, 'a').winner).toBe('a');
  });
});

it('아무렇게나 눌러도 판이 안 멈추고 카드가 그대로다', () => {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)]!;
  for (let g = 0; g < 60; g += 1) {
    let s = newGame(ids.slice(0, 3 + (g % 4)), 'a');
    const cards = JSON.stringify([s.answer, s.seats.map((x) => x.hand)]);
    for (let i = 0; i < 300; i += 1) {
      const last = s.log.at(-1);
      const who = s.step === 'refute' && last?.kind === 'suggest' ? last.shownBy! : s.turn;
      // 복도 칸이 훨씬 많아서 고르게 뽑으면 방에 거의 안 들어간다. 갈 수 있는 방이 있으면 방으로 간다
      const reach = [...walkable(s).keys()];
      const rooms = reach.filter((p) => p < ROOM_COUNT);
      const spots = rooms.length ? rooms : reach;
      const tries: Action[] = [
        { type: 'passage' }, { type: 'stay' }, { type: 'roll' },
        { type: 'go', to: spots.length ? pick(spots) : -1 },
        { type: 'suggest', suspect: pick([0, 1, 2, 3, 4, 5]), tool: pick([6, 7, 8, 9, 10, 11]) },
        { type: 'show', card: pick(showable(s)) ?? -1 },
        { type: 'end' },
      ];
      const next = tries.map((a) => act(s, who, a)).find((x) => x);
      expect(next, s.step).toBeTruthy();
      s = next!;
      const halls = s.pawns.filter((p) => p >= ROOM_COUNT);
      expect(new Set(halls).size).toBe(halls.length);
    }
    expect(JSON.stringify([s.answer, s.seats.map((x) => x.hand)])).toBe(cards);
    expect(s.log.length).toBeGreaterThan(10);
  }
});
