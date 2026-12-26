/**
 * 클루 — 호스트 권위 턴제
 *
 * 호스트만 정답과 전원의 손패를 들고 판을 굴린다. 게스트는 하고 싶은 행동만 보내고,
 * 호스트가 사람마다 "그 사람이 보는 판" 을 만들어 돌려준다 (netSync 의 viewFor).
 * 호스트 자신의 화면도 똑같이 viewFor 를 거친다.
 */

import type { GameContext, GameMessage, GameModule, GameResult } from '../types';
import { sound } from '../../core/sound';
import { showToast } from '../../ui/toast';
import { t } from '../../core/i18n';
import { randomStartIndex } from '../_shared/turnOrder';
import { REFUTE_MS, TURN_MS, act, leave, newGame, timeout, waitingOn, type Action, type GameState } from './rules';
import {
  decodeAction, decodeEnd, decodeHello, decodeView,
  encodeAction, encodeEnd, encodeHello, encodeView, viewFor,
  type TableView,
} from './netSync';
import { ClueRenderer } from './render';

/** 반박이 끝난 뒤 고발할지 고민할 최소 시간 */
const THINK_MS = 20_000;
/** 끝난 뒤 결과 화면으로 넘어가기 전에 정답을 보는 시간 */
const OVER_MS = 5000;
/** 게스트가 판을 못 받았을 때 hello 를 다시 보내는 주기 */
const HELLO_RETRY_MS = 2000;

export function createClueGame(): GameModule {
  let ctx!: GameContext;
  let isHost = false;
  let destroyed = false;
  let renderer: ClueRenderer | null = null;

  // ── 호스트만 쓰는 상태 ──
  let gs!: GameState;
  /** ctx.players 에서는 나간 사람이 빠지니 이름을 따로 적어 둔다 */
  const nicknames = new Map<string, string>();
  let turnNo = 0;
  /** 반박을 기다리는 동안 멈춰 둔, 추리한 사람의 남은 시간 */
  let turnLeft = 0;
  /** 끝난 뒤 사람별 결과. 끝나는 순간 끊겨 있던 사람이 다시 붙으면 또 보내준다 */
  let results: Map<string, GameResult> | null = null;

  /** 도는 타이머는 늘 하나다 — 차례 · 반박 · 끝난 뒤 정답 보기 */
  let timer: number | null = null;
  let timerFn: (() => void) | null = null;
  let timerEndsAt = 0;
  let paused = false;
  let pausedAt = 0;

  // ── 게스트만 쓰는 상태 ──
  let helloTimer: number | null = null;
  /** 내가 보고 있는 차례 번호 */
  let seenTurnNo = 0;
  /** 방장 id. 게스트가 보내는 메시지는 여기로만 보낸다. target 없이 보내면 다른 게스트에게 중계돼 카드가 새어 나간다 */
  let hostId: string | undefined;

  /** 마지막으로 소리를 낸 순간. 재접속 · 정지 해제로 같은 판이 또 와도 다시 안 낸다 */
  let heardMoment = '';

  const show = (view: TableView): void => {
    renderer?.setView(view);
    const over = view.step === 'over';
    const moment = over ? 'over' : String(view.turnNo);
    if (moment === heardMoment) return;
    heardMoment = moment;
    if (over) sound.play(view.winner === ctx.myPlayerId ? 'tetris_tetris' : 'tetris_lock');
    // 음성 채팅하며 딴 데를 봐도 내가 할 일이 생기면 알아채게 소리를 다르게 한다
    else sound.play(waitingOn(view) === ctx.myPlayerId ? 'tetris_hold' : 'pop');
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

  /** 정답과 손패가 다 보이는 판. **이대로 보내면 안 된다** — 꼭 viewFor 를 거칠 것 */
  const table = (): TableView => ({
    ...gs,
    seats: gs.seats.map((s) => ({ ...s, nickname: nicknames.get(s.peerId)!, handCount: s.hand.length })),
    turnNo, remainMs: remainMs(),
  });

  const publish = (): void => {
    const full = table();
    for (const p of ctx.players) {
      if (p.peerId !== ctx.myPlayerId) ctx.sendToPeer(encodeView(viewFor(full, p.peerId)), { target: p.peerId });
    }
    show(viewFor(full, ctx.myPlayerId));
  };

  /** 기다리는 사람이 바뀌었을 때만 부른다. 번호가 올라가면 그 전에 누른 행동은 버려진다 */
  const armStep = (ms: number): void => {
    turnNo += 1;
    armTimer(ms, () => advance(timeout(gs)));
  };

  /** 판을 다음 상태로 바꾸고, 누구를 얼마나 기다릴지 다시 정한다 */
  const advance = (next: GameState): void => {
    const prev = gs;
    gs = next;
    if (next.step === 'over') {
      armTimer(OVER_MS, finish);
    } else if (next.step === 'refute') {
      if (prev.step !== 'refute') turnLeft = remainMs();
      if (prev.step !== 'refute' || waitingOn(prev) !== waitingOn(next)) armStep(REFUTE_MS);
    } else if (next.turn !== prev.turn) {
      armStep(TURN_MS);
    } else if (prev.step === 'refute') {
      armStep(Math.max(turnLeft, THINK_MS));
    } else if (next.log.length > prev.log.length) {
      armStep(Math.max(remainMs(), THINK_MS)); // 추리했는데 아무도 카드가 없어 반박 단계를 건너뛰었다
    }
    publish();
  };

  /** 행동이 받아들여졌는지 돌려준다. 거절되면 호출한 쪽이 판을 다시 보낸다 */
  const apply = (peerId: string, action: Action): boolean => {
    const next = act(gs, peerId, action);
    if (!next) return false;
    advance(next);
    return true;
  };

  const finish = (): void => {
    stopTimer();
    timerFn = null;
    const players = gs.seats.map(({ peerId, suspect, out }) => ({
      peerId, suspect, out, nickname: nicknames.get(peerId)!,
    }));
    // GameResult 는 "내 시점" 이라 사람마다 따로 만든다
    results = new Map(gs.seats.map(({ peerId }): [string, GameResult] => [peerId, {
      winner: peerId === gs.winner ? 'me' : 'opponent',
      summary: { gameId: 'clue', myPeerId: peerId, winnerId: gs.winner, answer: gs.answer, players },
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
    else if (hostId) ctx.sendToPeer(encodeAction(ctx.myPlayerId, action, seenTurnNo), { target: hostId });
  };

  const start = (c: GameContext): void => {
    ctx = c;
    isHost = c.role === 'host';
    renderer = new ClueRenderer(c.canvas, c.myPlayerId, { onAction: submit });
    sound.startBgm('menu');

    if (!isHost) {
      hostId = c.players.find((p) => p.isHost)?.peerId;
      const hello = (): void => { if (hostId) ctx.sendToPeer(encodeHello(ctx.myPlayerId), { target: hostId }); };
      hello();
      // 판을 받을 때까지 조른다 — 늦게 붙은 사람이 빈 화면에 갇히지 않게
      helloTimer = window.setInterval(hello, HELLO_RETRY_MS);
      return;
    }

    const ids: string[] = [];
    for (const p of c.players) {
      if (p.role === 'spectator') continue;
      ids.push(p.peerId);
      nicknames.set(p.peerId, p.nickname);
    }
    gs = newGame(ids, ids[randomStartIndex(ids.length)]!);
    // '다시하기' 는 인원을 안 봐서 혼자 시작될 수 있다. 그때는 이미 끝난 판이 나온다
    if (gs.step === 'over') armTimer(OVER_MS, finish);
    else armStep(TURN_MS);
    publish();
  };

  // 보낸 사람은 플랫폼이 붙인 fromPeerId 로만 믿는다. payload 의 from 은 남이 쓴 값이라 위조된다
  // 판이 깨져서 버리면 화면이 옛 판에 멈춘다. 말 없이 멈추지 않게 알린다
  const badPayload = (): void => {
    showToast(t('판 정보를 제대로 못 받았어요. 새로고침해 주세요'), { kind: 'warn', ms: 6000 });
  };

  const onPeerMessage = (msg: GameMessage, fromPeerId?: string): void => {
    if (destroyed) return;
    // 손님은 방장이 보낸 것만 믿는다. 다른 손님이 중계된 가짜 판이나 결과를 보낼 수 있다
    if (!isHost && fromPeerId !== hostId) return;

    if (isHost) {
      if (!fromPeerId) return;
      if (decodeHello(msg)) {
        const result = results?.get(fromPeerId);
        ctx.sendToPeer(encodeView(viewFor(table(), fromPeerId)), { target: fromPeerId });
        if (result) ctx.sendToPeer(encodeEnd(result), { target: fromPeerId });
        return;
      }
      const a = decodeAction(msg);
      // 정지 중에 이미 날아오던 행동은 버린다. 정지가 풀린 뒤의 판을 건드리지 않게
      const ok = !!a && a.turnNo === turnNo && !paused && apply(fromPeerId, a.action);
      if (!ok) ctx.sendToPeer(encodeView(viewFor(table(), fromPeerId)), { target: fromPeerId });
      return;
    }

    const view = decodeView(msg);
    if (!view && msg.type === 'cl:view') { console.warn('[clue] 판 모양이 맞지 않아 버렸어요'); badPayload(); }
    if (view) {
      if (helloTimer !== null) { window.clearInterval(helloTimer); helloTimer = null; }
      seenTurnNo = view.turnNo;
      show(view);
      return;
    }
    const end = decodeEnd(msg);
    if (!end && msg.type === 'cl:end') { console.warn('[clue] 결과 모양이 맞지 않아 버렸어요'); badPayload(); }
    if (end) ctx.endGame(end);
  };

  const onPeerLeft = (peerId: string): void => {
    if (!isHost || destroyed) return;
    const next = leave(gs, peerId);
    if (next !== gs) advance(next); // 관전자거나 이미 끝난 판이면 그대로다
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
    if (helloTimer !== null) { window.clearInterval(helloTimer); helloTimer = null; }
    sound.stopBgm();
    renderer?.destroy();
    renderer = null;
  };

  return { start, onPeerMessage, onPeerLeft, setPaused, destroy };
}
