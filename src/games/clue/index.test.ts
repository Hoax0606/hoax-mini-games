import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameContext, GameMessage, GameModule, GameResult, Player } from '../types';
import {
  decodeAction, decodeEnd, decodeHello, decodeView, encodeAction, encodeEnd, encodeHello, encodeView, type TableView,
} from './netSync';
import type { Action, GameState, LogEntry } from './rules';

let view: TableView;
let press: (action: Action) => void;
vi.mock('../../core/sound', () => ({ sound: { play: vi.fn(), startBgm: vi.fn(), stopBgm: vi.fn() } }));
vi.mock('../_shared/turnOrder', () => ({ randomStartIndex: () => 0 }));
vi.mock('./render', () => ({
  ClueRenderer: class {
    constructor(_c: unknown, _me: string, cb: { onAction: (a: Action) => void }) { press = cb.onAction; }
    setView(v: TableView): void { view = v; }
    setPaused(): void {}
    destroy(): void {}
  },
}));
// 카드와 자리만 정해 둔다. 방장 말은 주방(0)이라 비밀 통로로 차고(8)에 가서 바로 추리할 수 있다
vi.mock('./rules', async (orig) => {
  const real = await orig<typeof import('./rules')>();
  const hands = [[1, 2, 7, 8, 13, 14], [3, 4, 9, 10, 15, 16], [5, 11, 17, 18, 19, 20]];
  return {
    ...real,
    newGame: (ids: string[], starter: string): GameState => {
      const s = real.newGame(ids, starter);
      return {
        ...s, answer: [0, 6, 12], pawns: s.pawns.map((p, i) => (i === 0 ? 0 : p)),
        seats: s.seats.map((x, i) => ({ ...x, suspect: i, hand: hands[i]! })),
      };
    },
  };
});
import { createClueGame } from './index';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis); // 가짜 타이머를 window 로도 부르게
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const sec = (n: number): void => { vi.advanceTimersByTime(n * 1000); };
const lastLog = (): LogEntry | undefined => view.log.at(-1);
const WRONG: Action = { type: 'accuse', cards: [0, 6, 13] };
const RIGHT: Action = { type: 'accuse', cards: [0, 6, 12] };
/** b 가 9 를, c 가 5 와 차고(20)를 들고 있다 */
const SUGGEST: Action = { type: 'suggest', suspect: 5, tool: 9 };

/** host · b · c 가 하고 w 가 관전한다. 첫 차례는 host */
function play(role: 'host' | 'guest' = 'host') {
  const sent: { msg: GameMessage; target: string | undefined }[] = [];
  const ended: GameResult[] = [];
  const players = ['host', 'b', 'c', 'w'].map((id): Player => ({
    peerId: id, nickname: `${id}님`, isHost: id === 'host', role: id === 'w' ? 'spectator' : 'player',
  }));
  const game: GameModule = createClueGame();
  void game.start({
    canvas: {}, role, myPlayerId: role === 'host' ? 'host' : 'b', isSpectator: false, players, roomOptions: {},
    sendToPeer: (msg: GameMessage, o?: { target?: string }) => { sent.push({ msg, target: o?.target }); },
    endGame: (r: GameResult) => { ended.push(r); },
  } as unknown as GameContext);
  /** 그 사람이 마지막으로 받은 판 */
  const seenBy = (id: string): TableView =>
    decodeView(sent.filter((s) => s.target === id && decodeView(s.msg)).at(-1)!.msg)!;
  /** 게스트가 행동을 보낸다 */
  const from = (id: string, action: Action, turnNo = view.turnNo): void =>
    game.onPeerMessage(encodeAction(id, action, turnNo), id);
  return { game, sent, ended, seenBy, from };
}

describe('방장이 판을 나눠준다', () => {
  it('사람마다 따로 보내고, 남의 손패와 정답은 안 보낸다', () => {
    const { sent, seenBy } = play();
    expect(sent.map((s) => s.target)).toEqual(['b', 'c', 'w']);
    expect(seenBy('b').seats.map((s) => s.hand !== null)).toEqual([false, true, false]);
    expect(seenBy('b').answer).toBeNull();
    expect(seenBy('w').answer).toBeNull(); // 관전자도 정답은 못 본다
    expect(view.answer).toBeNull(); // 방장 화면도 가린다
  });

  it('hello 를 보내면 그 사람에게만 지금 판을 다시 준다', () => {
    const { game, sent, seenBy } = play();
    sec(20);
    sent.length = 0;
    game.onPeerMessage(encodeHello('c'), 'c');
    expect(sent.map((s) => s.target)).toEqual(['c']);
    expect(seenBy('c').remainMs).toBe(40_000);
  });

  it('차례가 아닌 사람과 지난 차례의 행동은 무시한다', () => {
    const { from } = play();
    from('b', { type: 'roll' });
    expect(view).toMatchObject({ turn: 'host', step: 'move' });
    const old = view.turnNo;
    sec(60);
    from('b', { type: 'roll' }, old);
    expect(view).toMatchObject({ turn: 'b', step: 'move' });
    from('b', { type: 'roll' });
    expect(view.step).toBe('walk');
  });

  it('payload 의 from 을 바꿔 남의 차례인 척해도 보낸 사람 기준으로 무시한다', () => {
    const { game } = play();
    const before = view.step;
    // 'b' 가 보냈지만 payload 에는 차례인 host 라고 적었다
    game.onPeerMessage(encodeAction('host', { type: 'roll' }, view.turnNo), 'b');
    expect(view.step).toBe(before);
  });
});

describe('시간', () => {
  it('60초가 지나면 다음 사람으로 넘어간다. 도중에 굴려도 시간은 다시 안 찬다', () => {
    play();
    sec(50);
    press({ type: 'roll' });
    expect(view.remainMs).toBe(10_000);
    sec(10);
    expect(view).toMatchObject({ turn: 'b', step: 'move', remainMs: 60_000 });
  });

  it('반박은 20초. 넘기면 아무거나 보여주고 추리한 사람의 남은 시간이 이어진다', () => {
    const { seenBy } = play();
    sec(10);
    press({ type: 'passage' });
    press(SUGGEST);
    expect(view).toMatchObject({ step: 'refute', remainMs: 20_000 });
    sec(20);
    expect(view).toMatchObject({ turn: 'host', step: 'act', remainMs: 50_000 });
    expect(lastLog()).toMatchObject({ state: 'shown', shownBy: 'b', card: 9 });
    expect(seenBy('c').log.at(-1)).toMatchObject({ state: 'shown', card: null });
  });

  it('반박이 끝나면 고발을 고민할 시간이 적어도 20초는 있다', () => {
    const { from } = play();
    sec(55);
    press({ type: 'passage' });
    press(SUGGEST);
    from('b', { type: 'show', card: 9 });
    expect(view).toMatchObject({ step: 'act', remainMs: 20_000 });
  });

  it('아무도 없었을 때도 20초는 있다', () => {
    const { game } = play();
    game.onPeerLeft!('c'); // 차고 카드를 든 사람이 빠져야 아무도 없다
    sec(55);
    press({ type: 'passage' });
    press({ type: 'suggest', suspect: 1, tool: 6 });
    expect(lastLog()).toMatchObject({ state: 'none' });
    expect(view).toMatchObject({ step: 'act', remainMs: 20_000 });
  });

  it('정지하면 시간도 멈추고, 정지 중에는 못 누른다', () => {
    const { game } = play();
    sec(30);
    game.setPaused!(true);
    sec(100);
    press({ type: 'roll' });
    expect(view).toMatchObject({ turn: 'host', step: 'move' });
    game.setPaused!(false);
    expect(view.remainMs).toBe(30_000);
    sec(29);
    expect(view.turn).toBe('host');
    sec(1);
    expect(view.turn).toBe('b');
  });
});

describe('이탈', () => {
  it('차례인 사람이 나가면 넘어가고 손패가 공개된다', () => {
    const { game } = play();
    sec(70); // b 차례 10초째
    game.onPeerLeft!('b');
    expect(view).toMatchObject({ turn: 'c', remainMs: 60_000 });
    expect(view.seats[1]).toMatchObject({ out: 'left', hand: [3, 4, 9, 10, 15, 16] });
  });

  it('남이 나갔다고 차례인 사람의 시간이 다시 차지는 않는다', () => {
    const { game } = play();
    sec(10);
    game.onPeerLeft!('c');
    expect(view).toMatchObject({ turn: 'host', remainMs: 50_000 });
  });

  it('반박할 사람이 나가면 다음 사람이 새로 20초를 받는다', () => {
    const { game } = play();
    press({ type: 'passage' });
    press(SUGGEST);
    sec(15);
    game.onPeerLeft!('b');
    expect(view).toMatchObject({ step: 'refute', remainMs: 20_000 });
    expect(lastLog()).toMatchObject({ shownBy: 'c' });
    sec(20);
    expect(view).toMatchObject({ step: 'act', remainMs: 60_000 });
  });

  it('관전자가 나가도 아무 일 없다', () => {
    const { game, ended } = play();
    game.onPeerLeft!('w');
    sec(10);
    expect(view.turn).toBe('host');
    expect(ended).toEqual([]);
  });

  it('혼자 남으면 이긴다', () => {
    const { game, ended } = play();
    game.onPeerLeft!('b');
    game.onPeerLeft!('c');
    expect(view).toMatchObject({ step: 'over', winner: 'host' });
    sec(5);
    expect(ended).toHaveLength(1);
  });
});

describe('끝', () => {
  it('정답을 다 같이 본 뒤 사람마다 자기 결과를 받는다', () => {
    const { sent, ended, seenBy } = play();
    press(RIGHT);
    expect(seenBy('b')).toMatchObject({ step: 'over', winner: 'host', answer: [0, 6, 12] });
    expect(ended).toEqual([]);
    sec(5);
    expect(ended).toMatchObject([
      { winner: 'me', summary: { gameId: 'clue', myPeerId: 'host', winnerId: 'host', answer: [0, 6, 12] } },
    ]);
    const ends = sent.filter((s) => decodeEnd(s.msg));
    expect(ends.map((s) => s.target)).toEqual(['b', 'c']);
    expect(decodeEnd(ends[0]!.msg)).toMatchObject({ winner: 'opponent', summary: { myPeerId: 'b' } });
  });

  it('탈락은 끝이 아니다. 다음 사람 차례가 60초로 시작한다', () => {
    const { ended } = play();
    sec(30);
    press(WRONG);
    expect(view).toMatchObject({ turn: 'b', step: 'move', remainMs: 60_000, answer: [0, 6, 12] });
    expect(ended).toEqual([]);
  });

  it('끝나는 순간 끊겨 있던 사람이 다시 붙으면 결과를 또 준다', () => {
    const { game, sent } = play();
    press(RIGHT);
    sec(5);
    sent.length = 0;
    game.onPeerMessage(encodeHello('c'), 'c');
    expect(sent.some((s) => s.target === 'c' && decodeEnd(s.msg))).toBe(true);
  });

  it('화면을 나간 뒤에는 타이머가 안 돈다', () => {
    const { game, sent } = play();
    game.destroy();
    sent.length = 0;
    sec(200);
    expect(sent).toEqual([]);
  });
});

it('손님은 방장이 보낸 판만 믿는다. 다른 손님이 중계한 가짜 판은 무시한다', () => {
  const table: TableView = { ...play('host').seenBy('b'), turn: 'b', turnNo: 7 };
  const { game } = play('guest');
  const before = view;
  game.onPeerMessage(encodeView(table), 'c');
  expect(view).toBe(before);
  game.onPeerMessage(encodeView(table), 'host');
  expect(view).not.toBe(before);
});

it('게스트는 판을 받을 때까지 hello 를 보내고, 받은 차례 번호로 행동을 보낸다', () => {
  // 실제 방장이 보낸 판을 쓴다 (자리 · 말 위치가 맞아야 손님이 받는다). 차례 번호만 7 로 맞춘다.
  // play() 는 전역 press 를 덮으니, 손님 쪽을 만들기 전에 꺼낸다
  const table: TableView = { ...play('host').seenBy('b'), turn: 'b', turnNo: 7 };
  const { game, sent, ended } = play('guest');
  sec(4);
  expect(sent.filter((s) => decodeHello(s.msg))).toHaveLength(3);
  game.onPeerMessage(encodeView(table), 'host');
  sent.length = 0;
  sec(10);
  expect(sent).toEqual([]);
  press({ type: 'roll' });
  expect(decodeAction(sent[0]!.msg)).toEqual({ from: 'b', action: { type: 'roll' }, turnNo: 7 });
  game.onPeerMessage(encodeEnd({ winner: 'me', summary: { players: [] } }), 'host');
  expect(ended).toHaveLength(1);
});
