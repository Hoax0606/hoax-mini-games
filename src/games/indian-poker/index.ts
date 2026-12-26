/**
 * 인디언 포커 — 호스트 권위 턴제
 *
 * 호스트만 전원의 카드를 들고 판을 굴린다. 게스트는 하고 싶은 행동만 보내고,
 * 호스트가 사람마다 "그 사람이 보는 판" 을 만들어 돌려준다 (netSync 의 viewFor).
 * 호스트 자신의 화면도 똑같이 viewFor 를 거친다 — 방장만 자기 카드를 보면 안 된다.
 */

import type { GameContext, GameMessage, GameModule, GameResult } from '../types';
import { sound } from '../../core/sound';
import { randomStartIndex } from '../_shared/turnOrder';
import {
  START_CHIPS, TURN_MS,
  act, dealCards, isRoundOver, leaveRound, nextStarter, rankByChips, settle, startRound, timeoutAction,
  type Action, type RoundState, type Settlement,
} from './rules';
import {
  decodeAction, decodeEnd, decodeHello, decodeView,
  encodeAction, encodeEnd, encodeHello, encodeView, viewFor,
  type TableView,
} from './netSync';
import { IndianPokerRenderer } from './render';

/** 공개된 카드와 칩 이동을 볼 시간 */
export const REVEAL_MS = 5000;
/** 승패 소리를 늦추는 시간. 카드가 뒤집힌 뒤 결과가 나타나는 때(render 의 ip-result)와 맞춘다 */
const RESULT_DELAY_MS = 800;
/** 게스트가 판을 못 받았을 때 hello 를 다시 보내는 주기 */
const HELLO_RETRY_MS = 2000;
const DEFAULT_ROUNDS = 10;

interface PokerPlayer {
  peerId: string;
  nickname: string;
  chips: number;
}

export function createIndianPokerGame(): GameModule {
  let ctx!: GameContext;
  let isHost = false;
  let destroyed = false;
  let renderer: IndianPokerRenderer | null = null;

  // ── 호스트만 쓰는 상태 ──
  /** 자리 순서. 나간 사람도 남긴다 — 순위표와 다음 첫 차례 계산에 필요하다 */
  let players: PokerPlayer[] = [];
  const present = new Set<string>();
  let rs!: RoundState;
  let round = 0;
  let totalRounds = DEFAULT_ROUNDS;
  let starter = '';
  let last: TableView['last'] = null;
  let turnNo = 0;
  /** 공개 단계에서만 값이 있다. null 이면 베팅 중 */
  let settlement: Settlement | null = null;
  /** 끝난 뒤 사람별 결과. 끝나는 순간 끊겨 있던 사람이 다시 붙으면 또 보내준다 */
  let results: Map<string, GameResult> | null = null;

  /** 도는 타이머는 늘 하나다 — 차례 제한 아니면 공개 연출 */
  let timer: number | null = null;
  let timerFn: (() => void) | null = null;
  let timerEndsAt = 0;
  let paused = false;
  let pausedAt = 0;

  // ── 게스트만 쓰는 상태 ──
  let helloTimer: number | null = null;
  /** 내가 보고 있는 차례 번호 */
  let seenTurnNo = 0;

  /** 마지막으로 그린 순간. 재접속 · 정지 해제로 같은 판이 또 와도 소리를 다시 안 낸다 */
  let shownMoment = '';
  let resultSound: number | null = null;

  const show = (view: TableView): void => {
    renderer?.setView(view);
    const moment = `${view.round}:${view.phase}:${view.turn}`;
    if (moment === shownMoment) return;
    shownMoment = moment;
    if (view.phase === 'bet') {
      // 음성 채팅하며 딴 데를 봐도 내 차례는 알아채게 소리를 다르게 한다
      sound.play(view.turn === ctx.myPlayerId ? 'tetris_hold' : 'pop');
      return;
    }
    const won = view.result?.winners.includes(ctx.myPlayerId);
    resultSound = window.setTimeout(() => sound.play(won ? 'tetris_tetris' : 'tetris_lock'), RESULT_DELAY_MS);
  };

  // ── 타이머 ──

  const stopTimer = (): void => {
    if (timer !== null) { window.clearTimeout(timer); timer = null; }
  };

  const armTimer = (ms: number, fn: () => void): void => {
    stopTimer();
    timerFn = fn;
    timerEndsAt = Date.now() + ms;
    // 멈춘 사이 시작된 타이머는 재개할 때 돌기 시작한다
    if (paused) pausedAt = Date.now();
    else timer = window.setTimeout(fn, ms);
  };

  const remainMs = (): number => Math.max(0, timerEndsAt - (paused ? pausedAt : Date.now()));

  // ── 호스트 진행 ──

  /** 이 판이 끝나면 게임도 끝나나 */
  const isFinal = (): boolean => round >= totalRounds || present.size <= 1;

  /** 카드가 다 보이는 판. **이대로 보내면 안 된다** — 꼭 viewFor 를 거칠 것 */
  const table = (): TableView => ({
    phase: settlement ? 'reveal' : 'bet',
    seats: rs.seats.map(({ peerId, card, paid, out, act }) => {
      const p = players.find((x) => x.peerId === peerId)!;
      return { peerId, nickname: p.nickname, chips: p.chips, card, paid, out, act };
    }),
    turn: rs.turn, bet: rs.bet, raises: rs.raises,
    carry: settlement ? settlement.carry : rs.carry, turnNo,
    round, totalRounds, remainMs: remainMs(), last, final: isFinal(), result: settlement,
  });

  const publish = (): void => {
    const full = table();
    for (const p of ctx.players) {
      if (p.peerId !== ctx.myPlayerId) ctx.sendToPeer(encodeView(viewFor(full, p.peerId)), { target: p.peerId });
    }
    show(viewFor(full, ctx.myPlayerId));
  };

  const armTurn = (): void => {
    turnNo += 1;
    armTimer(TURN_MS, () => apply(rs.turn, timeoutAction(rs)));
  };

  const beginRound = (carry: number): void => {
    const order = players.map((p) => p.peerId);
    starter = round === 0 ? order[randomStartIndex(order.length)]! : nextStarter(order, starter, present);
    const peerIds = order.filter((id) => present.has(id));
    round += 1;
    last = null;
    settlement = null;
    rs = startRound({ peerIds, cards: dealCards(peerIds.length), starter, carry });
    // '다시하기' 는 인원을 안 봐서 혼자 시작될 수 있다. 그대로 두면 아무 행동도 안 먹어 멈춘다
    if (isRoundOver(rs)) { reveal(); return; }
    armTurn();
    publish();
  };

  const reveal = (): void => {
    const s = settle(rs);
    settlement = s;
    for (const p of players) p.chips += s.delta[p.peerId] ?? 0;
    armTimer(REVEAL_MS, () => {
      if (isFinal()) finish();
      else beginRound(s.carry);
    });
    publish();
  };

  const apply = (peerId: string, action: Action): void => {
    if (settlement) return;
    const next = act(rs, peerId, action);
    if (!next) return;
    rs = next;
    last = peerId;
    if (isRoundOver(rs)) { reveal(); return; }
    armTurn();
    publish();
  };

  const finish = (): void => {
    stopTimer();
    timerFn = null;
    // 나간 사람은 칩이 많아도 끝까지 남은 사람보다 아래다
    const stayed = rankByChips(players.filter((p) => present.has(p.peerId))).map((p) => ({ ...p, left: false }));
    const gone = rankByChips(players.filter((p) => !present.has(p.peerId)))
      .map((p) => ({ ...p, rank: p.rank + stayed.length, left: true }));
    const rankings = [...stayed, ...gone];

    // GameResult 는 "내 시점" 이라 사람마다 따로 만든다
    results = new Map(rankings.map(({ peerId, rank }) => [peerId, {
      winner: rank === 1 ? 'me' : 'opponent',
      summary: { gameId: 'indian-poker', myPeerId: peerId, rank, totalPlayers: rankings.length, rankings },
    }]));
    // 관전자는 플랫폼의 game_end 로 결과 화면에 간다
    for (const [peerId, result] of results) {
      if (peerId !== ctx.myPlayerId) ctx.sendToPeer(encodeEnd(result), { target: peerId });
    }
    ctx.endGame(results.get(ctx.myPlayerId)!);
  };

  // ── 플랫폼이 부르는 것 ──

  const submit = (action: Action): void => {
    if (ctx.isSpectator || paused) return;
    if (isHost) apply(ctx.myPlayerId, action);
    else ctx.sendToPeer(encodeAction(ctx.myPlayerId, action, seenTurnNo));
  };

  const start = (c: GameContext): void => {
    ctx = c;
    isHost = c.role === 'host';
    renderer = new IndianPokerRenderer(c.canvas, c.myPlayerId, { onAction: submit });
    sound.startBgm('menu');

    if (!isHost) {
      const hello = (): void => ctx.sendToPeer(encodeHello(ctx.myPlayerId));
      hello();
      // 판을 받을 때까지 조른다 — 늦게 붙은 사람이 빈 화면에 갇히지 않게
      helloTimer = window.setInterval(hello, HELLO_RETRY_MS);
      return;
    }

    players = c.players
      .filter((p) => p.role !== 'spectator')
      .map((p) => ({ peerId: p.peerId, nickname: p.nickname, chips: START_CHIPS }));
    for (const p of players) present.add(p.peerId);
    totalRounds = Number(c.roomOptions['rounds']) || DEFAULT_ROUNDS;
    beginRound(0);
  };

  const onPeerMessage = (msg: GameMessage): void => {
    if (destroyed) return;

    if (isHost) {
      const hello = decodeHello(msg);
      if (hello) {
        const result = results?.get(hello.from);
        ctx.sendToPeer(encodeView(viewFor(table(), hello.from)), { target: hello.from });
        if (result) ctx.sendToPeer(encodeEnd(result), { target: hello.from });
        return;
      }
      const a = decodeAction(msg);
      if (a && a.turnNo === turnNo) apply(a.from, a.action);
      return;
    }

    const view = decodeView(msg);
    if (view) {
      if (helloTimer !== null) { window.clearInterval(helloTimer); helloTimer = null; }
      seenTurnNo = view.turnNo;
      show(view);
      return;
    }
    const end = decodeEnd(msg);
    if (end) ctx.endGame(end);
  };

  const onPeerLeft = (peerId: string): void => {
    if (!isHost || destroyed || results || !present.delete(peerId)) return;
    // 정산은 끝났으니 다음 판부터 빠진다. 혼자 남아서 게임이 끝나게 됐는지만 다시 알린다
    if (settlement) { publish(); return; }
    const turn = rs.turn;
    rs = leaveRound(rs, peerId);
    if (isRoundOver(rs)) { reveal(); return; }
    // 남이 나갔다고 차례인 사람의 시간을 다시 채워주지는 않는다
    if (rs.turn !== turn) armTurn();
    publish();
  };

  const setPaused = (p: boolean): void => {
    if (p === paused) return;
    renderer?.setPaused(p);
    if (!isHost || !timerFn) { paused = p; return; }
    if (p) {
      stopTimer();
      paused = true;
      pausedAt = Date.now();
      return;
    }
    const left = remainMs();
    paused = false;
    armTimer(left, timerFn);
    publish(); // 멈춘 만큼 밀린 남은 시간을 다시 맞춘다
  };

  const destroy = (): void => {
    destroyed = true;
    stopTimer();
    if (resultSound !== null) window.clearTimeout(resultSound);
    if (helloTimer !== null) { window.clearInterval(helloTimer); helloTimer = null; }
    sound.stopBgm();
    renderer?.destroy();
    renderer = null;
  };

  return { start, onPeerMessage, onPeerLeft, setPaused, destroy };
}
