/**
 * 페루도 — 호스트 권위 턴제
 *
 * 호스트가 전원 주사위를 들고 있고, 각자에게 **자기 것만** 따로 보낸다.
 * 게스트는 의도(베팅/아냐/맞아)만 보내고 합법성·판정은 전부 호스트가 한다.
 *
 * ⚠️ `ctx.publishSpectatorInfo()` 를 부르지 않는다. 그건 관전자에게 비밀을 보여주는
 *    통로인데, 페루도는 관전자도 공개 전까진 못 봐야 한다 (옆에서 말해주면 끝난다).
 */

import type { GameModule, GameContext, GameMessage, GameResult } from '../types';
import { t } from '../../core/i18n';
import { randomStartIndex } from '../_shared/turnOrder';
import {
  START_DICE, TURN_MS, TIMEOUT_OPENING_BID,
  canRaise, minQuantityFor, resolveCall, nextStarter,
  type Bid, type Face, type CallAction,
} from './rules';
import {
  encodeHello, encodeBid, encodeCall, encodeState, encodeDice, encodeReveal,
  encodeReject, encodeEnd,
  decodeHello, decodeBid, decodeCall, decodeState, decodeDice, decodeReveal,
  decodeReject, decodeEnd,
  type PublicState, type PublicPlayer, type RevealPayload,
} from './netSync';
import { PerudoRenderer } from './render';

interface Seat {
  peerId: string;
  nickname: string;
  dice: Face[];
}

/** 공개 연출을 읽을 시간 */
const REVEAL_MS = 4500;
/** 게스트가 상태를 못 받았을 때 hello 를 다시 보내는 주기 */
const HELLO_RETRY_MS = 2000;

export function createPerudo(): GameModule {
  let ctx!: GameContext;
  let isHost = false;
  let destroyed = false;

  // ── 호스트만 쓰는 상태 ──
  let seats: Seat[] = [];
  /** 자리 순서 — 탈락자도 남긴다. nextStarter 가 순서를 알아야 해서 */
  let order: string[] = [];
  /** 잃은 주사위가 쌓이는 공용 더미. 칼사 적중 시 여기서 하나 가져간다 */
  let pool = 0;
  let turnPeerId = '';
  let bid: Bid | null = null;
  let bidderPeerId: string | null = null;
  let round = 0;
  let turnEndsAt = 0;
  /** 지금 도는 타이머 하나 — 턴 제한 아니면 공개 연출. 둘이 겹칠 일은 없다 */
  let turnTimer: number | null = null;
  let timerFn: (() => void) | null = null;
  let timerEndsAt = 0;
  let paused = false;
  let pausedAt = 0;
  /** 공개 연출 중엔 입력을 막는다 */
  let revealing = false;
  /** 탈락한 순서. 늦게 탈락할수록 상위라 순위를 매길 때 뒤집어 쓴다 */
  let bustOrder: { peerId: string; nickname: string }[] = [];
  /** 연결이 끊겨 나간 사람. 공개 연출 중에 나가면 연출이 끝난 뒤에 뺀다 */
  const left = new Set<string>();
  /** 끝난 판의 사람별 결과. 끝나는 순간 끊겨 있던 사람이 다시 붙으면 또 보내준다. null 이면 진행 중 */
  let results: Map<string, GameResult> | null = null;

  // ── 양쪽 다 쓰는 화면 상태 ──
  let view: PublicState | null = null;
  let myDice: Face[] = [];
  let reveal: RevealPayload | null = null;
  let helloTimer: number | null = null;

  let renderer: PerudoRenderer | null = null;

  const mountUI = (): void => {
    // 관전자는 보기만 한다 — 콜백이 와도 아무것도 보내지 않는다
    renderer = new PerudoRenderer(ctx.canvas, {
      onBid: (b) => { if (!ctx.isSpectator) submitBid(b); },
      onCall: (a) => { if (!ctx.isSpectator) submitCall(a); },
    });
    renderer.setMyPeerId(ctx.myPlayerId);
  };
  const unmountUI = (): void => {
    renderer?.destroy();
    renderer = null;
  };

  const renderLocal = (): void => {
    if (!renderer) return;
    if (view) renderer.setState(view);
    renderer.setMyDice(myDice);
  };

  const applyState = (s: PublicState): void => {
    view = s;
    reveal = null;
    if (helloTimer !== null) { window.clearInterval(helloTimer); helloTimer = null; }
    renderLocal();
  };
  const setMyDice = (f: Face[]): void => { myDice = f; renderLocal(); };
  const playReveal = (r: RevealPayload): void => {
    reveal = r;
    if (view) renderer?.setState(view);
    renderer?.setReveal(r);
  };
  const showReject = (msg: string): void => { renderer?.showReject(msg); };

  const alive = (): Seat[] => seats.filter((s) => s.dice.length > 0);
  const seatOf = (peerId: string): Seat | undefined => seats.find((s) => s.peerId === peerId);
  const rollDie = (): Face => (1 + Math.floor(Math.random() * 6)) as Face;

  const rollAll = (): void => {
    for (const s of seats) s.dice = s.dice.map(() => rollDie());
  };

  const publicState = (): PublicState => ({
    players: seats.map<PublicPlayer>((s) => ({
      peerId: s.peerId,
      nickname: s.nickname,
      diceCount: s.dice.length,
      out: s.dice.length === 0,
    })),
    turnPeerId, bid, bidderPeerId, pool, turnEndsAt, round,
  });

  /** 공개 상태는 전원에게, 주사위는 **각자 자기 것만** 따로 보낸다 */
  const broadcast = (): void => {
    const s = publicState();
    ctx.sendToPeer(encodeState(s));
    for (const seat of seats) {
      if (seat.peerId === ctx.myPlayerId) continue;
      // ⚠️ target 을 빠뜨리면 전원에게 남의 주사위가 날아간다
      ctx.sendToPeer(encodeDice(seat.dice), { target: seat.peerId });
    }
    applyState(s);
    myDice = seatOf(ctx.myPlayerId)?.dice ?? [];
    renderLocal();
  };

  const clearTurnTimer = (): void => {
    if (turnTimer !== null) { window.clearTimeout(turnTimer); turnTimer = null; }
    timerFn = null;
  };

  const armTimer = (ms: number, fn: () => void): void => {
    clearTurnTimer();
    timerFn = fn;
    timerEndsAt = Date.now() + ms;
    // 멈춘 사이 시작된 타이머는 재개할 때(setPaused) 돌기 시작한다
    if (paused) { pausedAt = Date.now(); return; }
    turnTimer = window.setTimeout(() => { clearTurnTimer(); fn(); }, ms);
  };

  const armTurnTimer = (): void => {
    turnEndsAt = Date.now() + TURN_MS;
    armTimer(TURN_MS, () => {
      // 시간 초과 — 판이 멈추지 않는 게 제일 중요하다.
      // 앞 베팅이 있으면 자동 아냐!(판이 즉시 끝남), 첫 베팅자면 고정 베팅.
      // 고정값을 쓰는 이유: 손에서 고르면 그것만으로 정보가 샌다.
      if (bid === null) applyBid(turnPeerId, TIMEOUT_OPENING_BID, true);
      else applyCall(turnPeerId, 'dudo');
    });
  };

  const advanceTurn = (): void => {
    const living = alive().map((s) => s.peerId);
    turnPeerId = nextStarter({
      preferred: turnPeerId, skipPreferred: true,
      order, alive: new Set(living),
    });
    armTurnTimer();
  };

  const finish = (winner: Seat | null): void => {
    clearTurnTimer();
    // 늦게 탈락할수록 상위. 승자가 1등.
    const ordered = [
      ...(winner ? [{ peerId: winner.peerId, nickname: winner.nickname }] : []),
      ...bustOrder.slice().reverse(),
    ].sort((a, b) => Number(left.has(a.peerId)) - Number(left.has(b.peerId))); // 없는 사람이 이기지 않게
    const rankings = ordered.map((r, i) => ({ peerId: r.peerId, nickname: r.nickname, rank: i + 1 }));
    const total = rankings.length;

    // GameResult 는 "내 시점"이라 사람마다 따로 만들어 보낸다 (다빈치 코드와 같은 방식)
    const resultFor = (peerId: string): GameResult => ({
      winner: rankings.find((r) => r.peerId === peerId)?.rank === 1 ? 'me' : 'opponent',
      summary: {
        gameId: 'perudo',
        myPeerId: peerId,
        rank: rankings.find((r) => r.peerId === peerId)?.rank ?? total,
        totalPlayers: total,
        rankings,
      },
    });

    results = new Map();
    for (const p of ctx.players) {
      if (p.peerId === ctx.myPlayerId) continue;
      const result = resultFor(p.peerId);
      results.set(p.peerId, result);
      ctx.sendToPeer(encodeEnd(result), { target: p.peerId });
    }
    window.setTimeout(() => {
      if (destroyed) return;
      ctx.endGame(resultFor(ctx.myPlayerId));
    }, 1200);
  };

  /**
   * @param auto 시간 초과로 호스트가 대신 내는 베팅인가.
   *   이 경우 거부되면 **판이 영영 멈춘다** — 타이머는 이미 터졌고 아무도 다음을
   *   안 건다. 그래서 거부 문구를 띄우는 대신 타이머를 다시 걸어 되살린다.
   */
  const applyBid = (fromPeerId: string, next: Bid, auto = false): void => {
    if (results || revealing || fromPeerId !== turnPeerId) return;
    if (!canRaise(bid, next)) {
      if (auto) { armTurnTimer(); broadcast(); return; }
      // 왜 안 되는지는 **누른 다음에만** 알려준다. 미리 띄우면 수를 제안하는 꼴이 된다.
      const need = minQuantityFor(bid, next.face);
      // 눈은 문구에 넣지 않는다. 조사가 깨지고(`해골은(는)`), 눈이 숫자면
      // `4은(는) 8개부터` 처럼 숫자 둘이 붙어 못 읽는다.
      // 어차피 고른 눈은 버튼에 선택 표시로 보이고 있다.
      const reason = t('{0}개부터 걸 수 있어요', need);
      if (fromPeerId === ctx.myPlayerId) showReject(reason);
      else ctx.sendToPeer(encodeReject(reason), { target: fromPeerId });
      return;
    }
    bid = next;
    bidderPeerId = fromPeerId;
    advanceTurn();
    broadcast();
  };

  const applyCall = (fromPeerId: string, action: CallAction): void => {
    if (results || revealing || fromPeerId !== turnPeerId || bid === null || bidderPeerId === null) return;
    clearTurnTimer();
    revealing = true;

    const allDice = seats.flatMap((s) => s.dice);
    // 공개 연출은 **잃기 전 손**을 보여줘야 센 결과가 말이 된다
    const snapshot = seats.map((s) => ({ peerId: s.peerId, faces: [...s.dice] }));
    const r = resolveCall({ action, bid, bidderPeerId, callerPeerId: fromPeerId, allDice });

    // 주사위 이동 — 잃은 건 더미로, 칼사 적중이면 더미에서 하나 가져온다
    if (r.loserPeerId) {
      const s = seatOf(r.loserPeerId);
      if (s && s.dice.length > 0) {
        s.dice.pop();
        pool += 1;
        // 0개가 되면 탈락. 순위는 탈락 순서로 매기므로 여기서 기록해둔다
        if (s.dice.length === 0) bustOrder.push({ peerId: s.peerId, nickname: s.nickname });
      }
    }
    if (r.gainerPeerId && pool > 0) {
      // 더미가 비었으면 아무 일도 안 일어난다 (벌도 없다).
      // 1라운드엔 아무도 안 잃었으니 비어 있는데, 그걸 노리는 건 애초에 지는 수다.
      const s = seatOf(r.gainerPeerId);
      if (s) { s.dice.push(rollDie()); pool -= 1; }  // 눈은 다음 라운드에 다시 굴린다
    }

    const payload: RevealPayload = {
      dice: snapshot,
      bid, bidderPeerId, callerPeerId: fromPeerId, action,
      actual: r.actual, loserPeerId: r.loserPeerId, gainerPeerId: r.gainerPeerId,
    };
    ctx.sendToPeer(encodeReveal(payload));
    playReveal(payload);

    armTimer(REVEAL_MS, () => finishReveal(r.loserPeerId, r.gainerPeerId));
  };

  /** 나간 사람의 주사위를 더미로 보내고 탈락시킨다. 이미 탈락했으면 아무 일도 없다 */
  const eliminate = (peerId: string): boolean => {
    const s = seatOf(peerId);
    if (!s || s.dice.length === 0) return false;
    pool += s.dice.length;
    s.dice = [];                              // 탈락 처리 — order 에는 남겨둔다
    bustOrder.push({ peerId: s.peerId, nickname: s.nickname });
    return true;
  };

  const finishReveal = (loserPeerId: string | null, gainerPeerId: string | null): void => {
    revealing = false;
    left.forEach(eliminate); // 연출 중에 나간 사람
    const living = alive();

    if (living.length <= 1) { finish(living[0] ?? null); return; }

    round += 1;
    rollAll();
    bid = null;
    bidderPeerId = null;
    turnPeerId = nextStarter({
      preferred: gainerPeerId ?? loserPeerId ?? turnPeerId,
      skipPreferred: gainerPeerId !== null,   // 칼사 적중이면 다음 사람부터
      order,
      alive: new Set(living.map((s) => s.peerId)),
    });
    armTurnTimer();
    broadcast();
  };

  // ── 게스트가 조작할 때 호출하는 입구 (Task 6 의 UI 가 쓴다) ──

  const submitBid = (b: Bid): void => {
    if (isHost) applyBid(ctx.myPlayerId, b);
    else ctx.sendToPeer(encodeBid(ctx.myPlayerId, b));
  };
  const submitCall = (a: CallAction): void => {
    if (isHost) applyCall(ctx.myPlayerId, a);
    else ctx.sendToPeer(encodeCall(ctx.myPlayerId, a));
  };

  const start = (c: GameContext): void => {
    ctx = c;
    isHost = c.role === 'host';
    destroyed = false;
    mountUI();

    if (!isHost) {
      ctx.sendToPeer(encodeHello(ctx.myPlayerId));
      // 상태를 못 받으면 계속 조른다 — 늦게 붙은 사람이 빈 화면에 갇히지 않게
      helloTimer = window.setInterval(() => {
        if (destroyed || view) return;
        ctx.sendToPeer(encodeHello(ctx.myPlayerId));
      }, HELLO_RETRY_MS);
      return;
    }

    seats = ctx.players
      .filter((p) => p.role !== 'spectator')
      .map((p) => ({
        peerId: p.peerId, nickname: p.nickname,
        dice: Array.from({ length: START_DICE }, () => rollDie()),
      }));
    order = seats.map((s) => s.peerId);
    pool = 0;
    bustOrder = [];
    round = 1;
    bid = null;
    bidderPeerId = null;
    turnPeerId = order[randomStartIndex(order.length)] ?? ctx.myPlayerId; // 선은 매판 무작위
    armTurnTimer();
    broadcast();
  };

  const onPeerMessage = (msg: GameMessage): void => {
    if (destroyed) return;

    if (isHost) {
      const hello = decodeHello(msg);
      if (hello) {
        ctx.sendToPeer(encodeState(publicState()), { target: hello.from });
        // 관전자는 seatOf 가 undefined 다 — 주사위를 안 보낸다.
        // 옆에서 말해주면 게임이 끝나므로 관전자도 공개 전까진 못 본다.
        const s = seatOf(hello.from);
        if (s) ctx.sendToPeer(encodeDice(s.dice), { target: hello.from });
        if (reveal) ctx.sendToPeer(encodeReveal(reveal), { target: hello.from });
        const result = results?.get(hello.from);
        if (result) ctx.sendToPeer(encodeEnd(result), { target: hello.from });
        return;
      }
      const b = decodeBid(msg);
      if (b) { applyBid(b.from, b.bid); return; }
      const c = decodeCall(msg);
      if (c) { applyCall(c.from, c.action); return; }
      return;
    }

    // 게스트 — 받은 걸 그리기만 한다
    const st = decodeState(msg);
    if (st) { applyState(st); return; }
    const d = decodeDice(msg);
    if (d) { setMyDice(d); return; }
    const rv = decodeReveal(msg);
    if (rv) { playReveal(rv); return; }
    const rj = decodeReject(msg);
    if (rj) { showReject(rj); return; }
    const end = decodeEnd(msg);
    if (end) { ctx.endGame(end); return; }
  };

  /** 나간 사람은 탈락시키고 판은 계속 굴린다 (이게 없으면 누가 나갈 때 게임이 통째로 끝난다) */
  const onPeerLeft = (peerId: string): void => {
    if (!isHost || destroyed || results) return;
    left.add(peerId);
    if (revealing) return;                    // finishReveal 이 이어서 처리한다
    if (!eliminate(peerId)) return;

    const living = alive();
    if (living.length <= 1) { finish(living[0] ?? null); return; }

    if (turnPeerId === peerId) { clearTurnTimer(); advanceTurn(); }
    broadcast();
  };

  /** 턴 제한과 공개 연출을 같이 멈춘다. 남은 시간은 그대로 이어진다 */
  const setPaused = (p: boolean): void => {
    paused = p;
    renderer?.setPaused(p);
    if (!isHost) return;
    if (p) {
      pausedAt = Date.now();
      if (turnTimer !== null) { window.clearTimeout(turnTimer); turnTimer = null; }
      return;
    }
    if (!timerFn) return;
    const gap = Date.now() - pausedAt;
    armTimer(Math.max(0, timerEndsAt - pausedAt), timerFn);
    if (revealing) return;
    turnEndsAt += gap;
    broadcast(); // 밀린 마감 시각을 전원에게 맞춘다
  };

  const destroy = (): void => {
    destroyed = true;
    clearTurnTimer();
    if (helloTimer !== null) { window.clearInterval(helloTimer); helloTimer = null; }
    unmountUI();
  };

  return { start, onPeerMessage, onPeerLeft, setPaused, destroy };
}
