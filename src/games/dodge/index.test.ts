import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameContext, GameMessage, GameModule, Player } from '../types';
import type { RenderState } from './render';
import { decodeBomb, decodeHeartbeat, decodeStar, decodeStart, encodeBomb, encodeHeartbeat, encodeHello, encodeStandings, encodeStar, encodeStart } from './netSync';

let view: RenderState;
vi.mock('../../core/sound', () => ({ sound: { play: vi.fn(), startBgm: vi.fn(), stopBgm: vi.fn() } }));
vi.mock('../_shared/touchPad', () => ({ mountTouchPad: () => () => {} }));
vi.mock('./render', () => ({ DodgeRenderer: class { render(s: RenderState): void { view = s; } destroy(): void {} } }));
// 똥에 맞아 죽으면 아이템을 볼 수가 없다. 왕똥 판정(touches)은 진짜를 쓴다
vi.mock('./rules', async (orig) => ({ ...(await orig<typeof import('./rules')>()), isHit: () => false }));
import { createDodgeGame } from './index';

let clock = 0;
let frame: (() => void) | null = null;
const keys = new Map<string, (e: unknown) => void>();

beforeEach(() => {
  clock = 0; frame = null; keys.clear();
  vi.stubGlobal('performance', { now: () => clock });
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => { frame = f; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('window', {
    addEventListener: (k: string, f: (e: unknown) => void) => keys.set(k, f),
    removeEventListener: () => {}, setTimeout: () => 0,
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

/** 게임 시간을 흘린다. 한 프레임은 50ms (루프의 상한) */
const run = (sec: number, each?: () => void): void => {
  for (let i = 0; i < Math.round(sec / 0.05); i += 1) { clock += 50; frame!(); each?.(); }
};
const press = (key: string, type = 'keydown'): void => keys.get(type)!({ key, preventDefault: () => {} });
/** 화면에 보이는 ⭐ 밑으로 따라간다 */
const chaseStar = (): void => {
  const star = view.stars[0];
  press('ArrowLeft', 'keyup'); press('ArrowRight', 'keyup');
  if (!star) return;
  const gap = star.x - view.playerX;
  if (Math.abs(gap) > 12) press(gap > 0 ? 'ArrowRight' : 'ArrowLeft');
};

function play(ids: string[], opts: { role?: 'host' | 'guest'; items?: string } = {}) {
  const role = opts.role ?? 'host';
  const sent: { msg: GameMessage; target: string | undefined }[] = [];
  const players = ids.map((id): Player => ({ peerId: id, nickname: `${id}님`, isHost: id === 'host', role: 'player' }));
  const game: GameModule = createDodgeGame();
  void game.start({
    canvas: { style: {} }, role, myPlayerId: role === 'host' ? 'host' : 'me', isSpectator: false, players,
    roomOptions: opts.items ? { items: opts.items } : {},
    sendToPeer: (msg: GameMessage, o?: { target?: string }) => { sent.push({ msg, target: o?.target }); },
    endGame: () => {},
  } as unknown as GameContext);
  const bombs = () => sent.filter((s) => decodeBomb(s.msg)).map((s) => ({ to: s.target, from: decodeBomb(s.msg)!.from }));
  return { game, sent, bombs };
}
const die = (g: GameModule, peerId: string): void => g.onPeerMessage(encodeHeartbeat({ peerId, aliveMs: 1, dead: true }));

describe('방장이 폭탄을 나눠준다', () => {
  it('⭐ 을 먹은 사람 말고 살아 있는 한 명에게만 보낸다', () => {
    const { game, bombs } = play(['host', 'b', 'c']);
    run(0.1);
    die(game, 'host');
    // 방장은 자기 상태를 매 프레임 다시 쓰지만 죽음은 되돌아가지 않는다 → 남은 상대는 c 뿐
    game.onPeerMessage(encodeStar({ peerId: 'b', n: 0 }));
    expect(bombs()).toEqual([{ to: 'c', from: 'b님' }]);
  });

  it('같은 ⭐ 이 두 번 오면 한 번만 센다', () => {
    const { game, bombs } = play(['host', 'b', 'c']);
    die(game, 'host');
    game.onPeerMessage(encodeStar({ peerId: 'b', n: 0 }));
    game.onPeerMessage(encodeStar({ peerId: 'b', n: 0 }));
    expect(bombs()).toHaveLength(1);
    game.onPeerMessage(encodeStar({ peerId: 'b', n: 1 }));
    expect(bombs()).toHaveLength(2);
  });

  it('죽었거나 명단에 없는 사람이 보낸 건 무시한다', () => {
    const { game, bombs } = play(['host', 'b', 'c']);
    die(game, 'b');
    game.onPeerMessage(encodeStar({ peerId: 'b', n: 0 }));
    game.onPeerMessage(encodeStar({ peerId: 'watcher', n: 0 }));
    run(0.05);
    expect(bombs()).toEqual([]);
    expect(view.bombs).toEqual([]);
  });

  it('나간 사람에게는 안 보낸다', () => {
    const { game, bombs } = play(['host', 'b', 'c']);
    game.onPeerLeft!('c');
    game.onPeerMessage(encodeStar({ peerId: 'b', n: 0 }));
    run(0.05);
    expect(bombs()).toEqual([]);
    expect(view.bombs).toMatchObject([{ from: 'b님' }]); // 남은 상대는 방장
  });

  it('아이템을 끈 방에서는 ⭐ 도 폭탄도 없다', () => {
    const { game, sent, bombs } = play(['host', 'b', 'c'], { items: 'off' });
    game.onPeerMessage(encodeStar({ peerId: 'b', n: 0 }));
    run(5);
    expect(decodeStart(sent[0]!.msg)!.items).toBe(false);
    expect(view.stars).toEqual([]);
    expect(view.bombs).toEqual([]);
    expect(bombs()).toEqual([]);
  });

  it('다시 들어온 사람에게도 아이템 설정을 알려준다', () => {
    const { game, sent } = play(['host', 'b']);
    game.onPeerMessage(encodeHello('b'));
    expect(sent.filter((s) => decodeStart(s.msg)).map((s) => decodeStart(s.msg)!.items)).toEqual([true, true]);
  });
});

describe('⭐ 먹기', () => {
  it('방장이 닿으면 상대에게 폭탄이 가고, 먹은 ⭐ 은 사라진다', () => {
    const { bombs } = play(['host', 'b']);
    run(9, chaseStar);
    expect(bombs()).toEqual([{ to: 'b', from: 'host님' }]);
  });

  it('게스트는 방장에게만 알린다', () => {
    const { game, sent } = play(['host', 'me'], { role: 'guest' });
    game.onPeerMessage(encodeStart({ mode: 'same', seed: 5, t: 0, items: true }));
    game.onPeerMessage(encodeStandings([
      { peerId: 'host', nickname: 'host님', aliveMs: 0, dead: false }, { peerId: 'me', nickname: 'me님', aliveMs: 0, dead: false },
    ]));
    run(9, chaseStar);
    const stars = sent.filter((s) => decodeStar(s.msg));
    expect(stars).toEqual([{ msg: encodeStar({ peerId: 'me', n: 0 }), target: 'host' }]);
  });

  it('살아 있는 상대가 없으면 ⭐ 이 안 보이고 안 먹힌다', () => {
    const { game } = play(['host', 'b']);
    run(5);
    expect(view.stars).toHaveLength(1);
    die(game, 'b');
    run(0.05);
    expect(view.stars).toEqual([]);
  });
});

describe('왕똥 맞기', () => {
  const guest = () => {
    const g = play(['host', 'me'], { role: 'guest' });
    g.game.onPeerMessage(encodeStart({ mode: 'same', seed: 5, t: 0, items: true }));
    return g;
  };
  const died = (g: ReturnType<typeof guest>): boolean => g.sent.some((s) => decodeHeartbeat(s.msg)?.dead);

  it('가만히 있으면 죽는다', () => {
    const g = guest();
    g.game.onPeerMessage(encodeBomb({ from: 'host님' }));
    run(0.95);
    expect(died(g)).toBe(false);
    run(1.5);
    expect(died(g)).toBe(true);
  });

  it('경고를 보고 비키면 산다', () => {
    const g = guest();
    g.game.onPeerMessage(encodeBomb({ from: 'host님' }));
    run(0.05);
    press('ArrowRight');
    run(3);
    expect(died(g)).toBe(false);
  });

  it('몰려 오면 1.5초씩 띄우고, 정지한 동안은 시간이 안 흐른다', () => {
    const g = guest();
    g.game.onPeerMessage(encodeBomb({ from: 'a' }));
    g.game.onPeerMessage(encodeBomb({ from: 'b' }));
    press('ArrowRight');
    run(0.5);
    expect(view.bombs.map((b) => b.from)).toEqual(['a']);
    const before = view.t;
    g.game.setPaused!(true);
    run(5);
    expect(view.t).toBe(before);
    g.game.setPaused!(false);
    run(0.9);
    expect(view.bombs.map((b) => b.from)).toEqual(['a']);
    run(0.2);
    expect(view.bombs.map((b) => b.from)).toContain('b');
  });
});

it('모양이 틀린 메시지는 버린다', () => {
  expect(decodeStar({ type: 'dg:star', payload: { peerId: 'a', n: -1 } })).toBeNull();
  expect(decodeStar({ type: 'dg:star', payload: { peerId: 'a', n: 1.5 } })).toBeNull();
  expect(decodeBomb({ type: 'dg:bomb', payload: null })).toBeNull();
  expect(decodeStart({ type: 'dg:start', payload: { mode: 'same', seed: 1, t: 0 } })!.items).toBe(false);
});
