import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameContext, GameMessage, GameModule, GameResult, Player } from '../types';
import { decodeEnd, decodeView, encodeAction, encodeHello, type TableView } from './netSync';
import { START_CHIPS, TURN_MS, type Action } from './rules';

vi.mock('../../core/sound', () => ({ sound: { play: vi.fn(), startBgm: vi.fn(), stopBgm: vi.fn() } }));
vi.mock('./render', () => ({
  IndianPokerRenderer: class { setView(): void {} setPaused(): void {} destroy(): void {} },
}));
import { createIndianPokerGame, REVEAL_MS } from './index';

/** 관전자. 카드가 다 보여서 테스트가 판을 들여다보는 창으로 쓴다 */
const WATCHER = 'watcher';

/** 방장 모듈 하나를 가짜 연결에 붙인다 */
function host(ids: string[], rounds = '5') {
  const sent: { msg: GameMessage; target: string | undefined }[] = [];
  const ended: GameResult[] = [];
  const player = (peerId: string, role: Player['role']): Player =>
    ({ peerId, nickname: peerId, isHost: peerId === 'host', role });
  const players = [...ids.map((id) => player(id, 'player')), player(WATCHER, 'spectator')];
  const game: GameModule = createIndianPokerGame();
  void game.start({
    canvas: {}, role: 'host', myPlayerId: 'host', isSpectator: false, players, roomOptions: { rounds },
    sendToPeer: (msg: GameMessage, o?: { target?: string }) => { sent.push({ msg, target: o?.target }); },
    endGame: (r: GameResult) => { ended.push(r); },
  } as unknown as GameContext);

  const view = (who = WATCHER): TableView => {
    const v = sent.filter((s) => s.target === who).map((s) => decodeView(s.msg)).filter((x) => x !== null).at(-1);
    if (!v) throw new Error(`${who} 에게 간 판이 없다`);
    return v;
  };
  const leave = (id: string): void => {
    game.onPeerLeft!(id);
    players.splice(players.findIndex((p) => p.peerId === id), 1);
  };
  return { game, sent, ended, view, leave };
}
type Host = ReturnType<typeof host>;

const send = (h: Host, from: string, action: Action, turnNo = h.view().turnNo): void =>
  h.game.onPeerMessage(encodeAction(from, action, turnNo));
const call: Action = { type: 'call' };
/** 차례가 방장이어도 넘어가게, 시간 초과로 한 명을 진행시킨다 */
const passByTimeout = (): void => { vi.advanceTimersByTime(TURN_MS); };
/** 게스트 차례가 될 때까지 넘긴다 */
const untilGuestTurn = (h: Host): string => {
  while (h.view().turn === 'host') passByTimeout();
  return h.view().turn;
};

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('window', globalThis); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('방장 진행', () => {
  it('판은 전부 한 사람씩 따로 보내고, 베팅 중에는 받는 사람의 카드가 없다', () => {
    const h = host(['host', 'b', 'c']);
    passByTimeout();
    for (const { msg, target } of h.sent) {
      expect(target).toBeDefined();
      const v = decodeView(msg);
      if (v?.phase === 'bet' && target !== WATCHER) {
        expect(v.seats.find((s) => s.peerId === target)!.card).toBeNull();
      }
    }
    expect(h.view().seats.every((s) => s.card !== null)).toBe(true);
  });

  it('차례인 사람의 행동만 받는다', () => {
    const h = host(['host', 'b', 'c']);
    const turn = untilGuestTurn(h);
    const other = turn === 'b' ? 'c' : 'b';
    send(h, other, { type: 'raise', amount: 3 });
    expect(h.view().bet).toBe(1);
    send(h, turn, { type: 'raise', amount: 3 });
    expect(h.view().bet).toBe(4);
    expect(h.view().last).toBe(turn);
    expect(h.view().seats.find((s) => s.peerId === turn)!.act).toEqual({ type: 'raise', amount: 3 });
  });

  it('아무도 안 눌러도 공개되고, 다음 판으로 넘어가고, 정해진 판 수에서 끝난다', () => {
    const h = host(['host', 'b'], '5');
    for (let round = 1; round <= 5; round += 1) {
      expect(h.view()).toMatchObject({ round, phase: 'bet' });
      passByTimeout(); passByTimeout();
      expect(h.view()).toMatchObject({ round, phase: 'reveal' });
      expect(h.ended).toHaveLength(0);
      vi.advanceTimersByTime(REVEAL_MS);
    }
    expect(h.ended).toHaveLength(1);
    const { seats, carry } = h.view();
    expect(seats.reduce((sum, s) => sum + s.chips, 0) + carry).toBe(START_CHIPS * 2);
  });

  it('결과는 각자 자기 시점으로 간다', () => {
    const h = host(['host', 'b'], '5');
    vi.advanceTimersByTime((TURN_MS * 2 + REVEAL_MS) * 5);
    const end = h.sent.filter((s) => s.target === 'b').map((s) => decodeEnd(s.msg)).find((r) => r !== null)!;
    expect(end.summary).toMatchObject({ gameId: 'indian-poker', myPeerId: 'b', totalPlayers: 2 });
    expect(end.winner).toBe(end.summary['rank'] === 1 ? 'me' : 'opponent');
  });
});

describe('이탈', () => {
  it('차례인 사람이 나가면 다음 사람에게 넘어가고 시간도 새로 준다', () => {
    const h = host(['host', 'b', 'c']);
    const turn = untilGuestTurn(h);
    vi.advanceTimersByTime(TURN_MS - 1000);
    h.leave(turn);
    expect(h.view().turn).not.toBe(turn);
    if (h.view().phase === 'bet') expect(h.view().remainMs).toBe(TURN_MS);
  });

  it('남이 나가도 차례인 사람의 시간은 다시 차지 않는다', () => {
    const h = host(['host', 'b', 'c', 'd']);
    const turn = h.view().turn;
    vi.advanceTimersByTime(5000);
    h.leave(['b', 'c', 'd'].find((id) => id !== turn)!);
    expect(h.view()).toMatchObject({ turn, remainMs: TURN_MS - 5000 });
  });

  it('둘이 하다 한 명이 나가면 공개한 뒤 남은 사람이 이긴다', () => {
    const h = host(['host', 'b']);
    h.leave('b');
    expect(h.view().phase).toBe('reveal');
    vi.advanceTimersByTime(REVEAL_MS);
    expect(h.ended[0]!.winner).toBe('me');
    expect(h.ended[0]!.summary['rankings']).toMatchObject([
      { peerId: 'host', rank: 1, left: false }, { peerId: 'b', rank: 2, left: true },
    ]);
  });

  it('공개 중에 나가면 다음 판에는 빠진다', () => {
    const h = host(['host', 'b', 'c']);
    for (let i = 0; i < 3; i += 1) passByTimeout();
    expect(h.view().phase).toBe('reveal');
    h.leave('c');
    vi.advanceTimersByTime(REVEAL_MS);
    expect(h.view().seats.map((s) => s.peerId)).toEqual(['host', 'b']);
  });
});

describe('재접속 · 정지', () => {
  it('hello 를 여러 번 받아도 판은 그대로고 남은 시간만 줄어 있다', () => {
    const h = host(['host', 'b']);
    const before = h.view('b');
    vi.advanceTimersByTime(3000);
    h.game.onPeerMessage(encodeHello('b'));
    h.game.onPeerMessage(encodeHello('b'));
    expect(h.view('b')).toEqual({ ...before, remainMs: TURN_MS - 3000 });
  });

  it('끝난 뒤에 다시 붙은 사람도 결과를 받는다', () => {
    const h = host(['host', 'b']);
    h.leave('b');
    vi.advanceTimersByTime(REVEAL_MS);
    h.sent.length = 0;
    h.game.onPeerMessage(encodeHello('b'));
    expect(h.sent.some((s) => s.target === 'b' && decodeEnd(s.msg))).toBe(true);
  });

  it('정지한 동안 시간이 안 가고, 재개하면 남은 만큼만 준다', () => {
    const h = host(['host', 'b']);
    vi.advanceTimersByTime(5000);
    h.game.setPaused!(true);
    vi.advanceTimersByTime(TURN_MS * 3);
    h.game.onPeerMessage(encodeHello('b'));
    expect(h.view('b')).toMatchObject({ round: 1, remainMs: TURN_MS - 5000 });
    h.game.setPaused!(false);
    const turn = h.view().turn;
    vi.advanceTimersByTime(TURN_MS - 5001);
    expect(h.view().turn).toBe(turn);
    vi.advanceTimersByTime(1);
    expect(h.view().turn).not.toBe(turn);
  });

  it('정지 중에 도착한 행동으로 차례가 넘어가도 시간은 재개한 뒤부터 간다', () => {
    const h = host(['host', 'b', 'c']);
    const turn = untilGuestTurn(h);
    h.game.setPaused!(true);
    send(h, turn, call);
    const { turn: next, phase, round } = h.view();
    vi.advanceTimersByTime(TURN_MS * 3);
    expect(h.view()).toMatchObject({ turn: next, phase, round });
    h.game.setPaused!(false);
    expect(h.view().remainMs).toBe(phase === 'bet' ? TURN_MS : REVEAL_MS);
  });

  it('나가면 타이머가 남지 않는다', () => {
    const h = host(['host', 'b']);
    h.game.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('늦게 온 행동 · 혼자 시작', () => {
  it('지난 차례에 누른 행동은 다시 내 차례가 돼도 안 먹힌다', () => {
    const h = host(['host', 'b', 'c']);
    const who = untilGuestTurn(h);
    const old = h.view().turnNo;
    send(h, who, { type: 'raise', amount: 1 });
    while (h.view().phase === 'bet') passByTimeout();
    while (h.view().phase === 'reveal') vi.advanceTimersByTime(1000);
    while (h.view().turn !== who) passByTimeout();
    const before = h.view();
    send(h, who, { type: 'die' }, old);
    expect(h.view()).toEqual(before);
    send(h, who, { type: 'die' });
    expect(h.view().seats.find((s) => s.peerId === who)!.out).toBe('die');
  });

  it('상대 없이 시작돼도 멈추지 않고 끝난다', () => {
    const h = host(['host']);
    expect(h.view()).toMatchObject({ phase: 'reveal', final: true });
    vi.advanceTimersByTime(REVEAL_MS);
    expect(h.ended).toHaveLength(1);
  });
});

describe('마지막 판 표시', () => {
  it('판이 남아 있으면 false, 마지막 판이면 true', () => {
    const h = host(['host', 'b'], '5');
    expect(h.view().final).toBe(false);
    while (h.view().round < 5) vi.advanceTimersByTime(1000);
    expect(h.view().final).toBe(true);
  });

  it('공개 중에 나가서 혼자 남으면, 다음 판이 없다고 바로 알린다', () => {
    const h = host(['host', 'b'], '5');
    while (h.view().phase === 'bet') passByTimeout();
    expect(h.view().final).toBe(false);
    h.leave('b');
    expect(h.view()).toMatchObject({ phase: 'reveal', final: true });
  });
});
