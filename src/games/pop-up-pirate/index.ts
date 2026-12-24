/**
 * 통아저씨 — 호스트 권위 턴제
 *
 * 호스트가 당첨 칸을 혼자 들고 있고, 게스트는 "이 칸에 꽂겠다" 는 의도만 보낸다.
 *
 * ⚠️ **`triggerSlot` 은 이 모듈의 호스트 쪽 지역 변수로만 존재한다.**
 *    `publicState()` 에 넣지 않는다. 넣는 순간 게임이 끝난다.
 *    공개되는 건 터진 뒤의 `pp:pop` 과, **관전자에게만** 1:1 로 보내는 `pp:spy` 뿐이다.
 *
 * ⚠️ **시간 초과 자동 꽂기는 당첨을 피하지도 노리지도 않는다.**
 *    `pickSlot` 이 당첨 칸을 인자로 받지 않는 게 그 보장이다 (rules.ts 참고).
 *    호스트가 자기 차례에 유리해지는 순간 이 게임은 성립하지 않는다.
 */

import type { GameModule, GameContext, GameMessage, GameResult } from '../types';
import { SLOTS, TURN_MS, pickSlot, emptySlots, nextTurn } from './rules';
import {
  encodeHello, encodeStab, encodeState, encodePop, encodeSpy, encodeEnd,
  decodeHello, decodeStab, decodeState, decodePop, decodeSpy, decodeEnd,
  type PublicState, type PublicPlayer, type PopPayload,
} from './netSync';
import { PLAYER_COLORS } from '../fake-artist/rules';
import { PirateRenderer } from './render';

/**
 * 터지는 연출을 보는 시간. 이 뒤에 결과 화면으로 넘어간다.
 * 뚜껑이 날아가고(0.5초) 아저씨가 솟아 멈추기까지(1.1초) 가 연출의 전부라,
 * 누가 터뜨렸는지 읽을 시간까지 쳐서 넉넉히 둔다.
 */
const POP_MS = 4200;
/** 게스트가 상태를 못 받았을 때 hello 를 다시 보내는 주기 */
const HELLO_RETRY_MS = 2000;

interface Seat {
  peerId: string;
  nickname: string;
  color: string;
  gone: boolean;
}

export function createPopUpPirate(): GameModule {
  let ctx!: GameContext;
  let isHost = false;
  let destroyed = false;

  // ── 호스트만 쓰는 상태 ──
  /** ⚠️ 절대 전선에 싣지 않는다 */
  let triggerSlot = -1;
  let seats: Seat[] = [];
  let order: string[] = [];
  let swords: { slot: number; by: string }[] = [];
  let filled = new Set<number>();
  let turnPeerId = '';
  let turnEndsAt = 0;
  let turnTimer: number | null = null;
  let over = false;
  /** 정지 중이면 이 차례에 남은 시간(ms). 아니면 null */
  let pausedLeft: number | null = null;

  // ── 양쪽 다 쓰는 화면 상태 ──
  let view: PublicState | null = null;
  let helloTimer: number | null = null;
  let renderer: PirateRenderer | null = null;

  const mountUI = (): void => {
    // 관전자는 보기만 한다 — 콜백이 와도 아무것도 보내지 않는다
    renderer = new PirateRenderer(ctx.canvas, {
      onStab: (slot) => { if (!ctx.isSpectator) submitStab(slot); },
    });
    renderer.setMyPeerId(ctx.myPlayerId);
  };

  const seatOf = (peerId: string): Seat | undefined => seats.find((s) => s.peerId === peerId);
  const livingIds = (): Set<string> => new Set(seats.filter((s) => !s.gone).map((s) => s.peerId));

  /** ⚠️ triggerSlot 이 여기 들어가면 안 된다 */
  const publicState = (): PublicState => ({
    players: seats.map<PublicPlayer>((s) => ({
      peerId: s.peerId, nickname: s.nickname, color: s.color, gone: s.gone,
    })),
    swords: swords.map((s) => ({ ...s })),
    turnPeerId,
    turnEndsAt,
    over,
  });

  const applyState = (s: PublicState): void => {
    view = s;
    if (helloTimer !== null) { window.clearInterval(helloTimer); helloTimer = null; }
    renderer?.setState(s);
  };

  const broadcast = (): void => {
    const s = publicState();
    ctx.sendToPeer(encodeState(s));
    applyState(s);
  };

  const clearTurnTimer = (): void => {
    if (turnTimer !== null) { window.clearTimeout(turnTimer); turnTimer = null; }
  };

  const armTurnTimer = (ms = TURN_MS): void => {
    clearTurnTimer();
    turnEndsAt = Date.now() + ms;
    // 정지 중에 차례가 넘어가면(누가 나갔다) 재개할 때 걸 시간만 적어둔다
    if (pausedLeft !== null) { pausedLeft = ms; return; }
    turnTimer = window.setTimeout(() => {
      if (destroyed || over) return;
      // 남은 빈 칸 중 **균등 무작위**. 당첨을 피하지도 노리지도 않는다
      const auto = pickSlot(emptySlots(filled), Math.random);
      if (auto === null) return;   // 통이 꽉 찼다 — 마지막 칸이 당첨이라 이미 끝났어야 한다
      applyStab(turnPeerId, auto);
    }, ms);
  };

  const advanceTurn = (): boolean => {
    const next = nextTurn(order, turnPeerId, livingIds());
    // 아무도 안 남으면 타이머를 걸면 안 된다. 걸면 빈 차례로 돌다 영영 멈춘다
    if (next === null) return false;
    turnPeerId = next;
    armTurnTimer();
    return true;
  };

  const finish = (loserPeerId: string | null): void => {
    clearTurnTimer();
    over = true;
    const loser = loserPeerId ? seatOf(loserPeerId) : undefined;
    const loserNickname = loser?.nickname ?? '';

    // GameResult 는 "내 시점"이라 사람마다 따로 만들어 보낸다 (페루도·다빈치 코드와 같은 방식)
    const resultFor = (peerId: string): GameResult => ({
      winner: loserPeerId === null ? null : (peerId === loserPeerId ? 'opponent' : 'me'),
      summary: {
        gameId: 'pop-up-pirate',
        myPeerId: peerId,
        loserPeerId: loserPeerId ?? '',
        loserNickname,
        stabCount: swords.length,
        totalPlayers: seats.length,
      },
    });

    for (const p of ctx.players) {
      if (p.peerId === ctx.myPlayerId) continue;
      ctx.sendToPeer(encodeEnd(resultFor(p.peerId)), { target: p.peerId });
    }
    ctx.endGame(resultFor(ctx.myPlayerId));
  };

  const pop = (byPeerId: string, slot: number): void => {
    clearTurnTimer();
    over = true;
    const payload: PopPayload = {
      slot,
      byPeerId,
      byNickname: seatOf(byPeerId)?.nickname ?? '',
    };
    ctx.sendToPeer(encodeState(publicState()));
    ctx.sendToPeer(encodePop(payload));
    applyState(publicState());
    renderer?.playPop(payload);

    window.setTimeout(() => {
      if (destroyed) return;
      finish(byPeerId);
    }, POP_MS);
  };

  /**
   * 칼을 꽂는다.
   *
   * 불법 입력은 **조용히 무시한다.** UI 가 이미 못 누르게 막고 있어서 여기까지 오면
   * 그건 버그지 사용자 실수가 아니다 — 띄울 문구가 없다.
   */
  const applyStab = (fromPeerId: string, slot: number): void => {
    if (over || fromPeerId !== turnPeerId) return;
    if (!Number.isInteger(slot) || slot < 0 || slot >= SLOTS) return;
    if (filled.has(slot)) return;

    filled.add(slot);
    swords.push({ slot, by: fromPeerId });

    if (slot === triggerSlot) { pop(fromPeerId, slot); return; }

    if (!advanceTurn()) { finish(null); return; }
    broadcast();
  };

  const submitStab = (slot: number): void => {
    if (isHost) applyStab(ctx.myPlayerId, slot);
    else ctx.sendToPeer(encodeStab(ctx.myPlayerId, slot));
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
      .map((p, i) => ({
        peerId: p.peerId,
        nickname: p.nickname,
        color: PLAYER_COLORS[i % PLAYER_COLORS.length]!,
        gone: false,
      }));
    order = seats.map((s) => s.peerId);
    swords = [];
    filled = new Set();
    over = false;

    triggerSlot = pickSlot(emptySlots(filled), Math.random) ?? 0;
    // 선은 매 판 무작위. 첫 사람이 1/24 로 제일 안전해서 고정하면 불공평하다
    turnPeerId = order[Math.floor(Math.random() * order.length)] ?? ctx.myPlayerId;

    // 관전자에게만 당첨 칸을 알려준다. 플레이어에게 가면 게임이 끝난다
    for (const p of ctx.players) {
      if (p.role === 'spectator' && p.peerId !== ctx.myPlayerId) {
        ctx.sendToPeer(encodeSpy(triggerSlot), { target: p.peerId });
      }
    }

    armTurnTimer();
    broadcast();
  };

  const onPeerMessage = (msg: GameMessage): void => {
    if (destroyed) return;

    if (isHost) {
      const hello = decodeHello(msg);
      if (hello) {
        ctx.sendToPeer(encodeState(publicState()), { target: hello.from });
        // ⚠️ 관전자일 때만. 이 조건을 빠뜨리면 전원이 당첨 칸을 받는다
        const p = ctx.players.find((x) => x.peerId === hello.from);
        if (p?.role === 'spectator') {
          ctx.sendToPeer(encodeSpy(triggerSlot), { target: hello.from });
        }
        return;
      }
      const st = decodeStab(msg);
      if (st) { applyStab(st.from, st.slot); return; }
      return;
    }

    // 게스트 — 받은 걸 그리기만 한다
    const s = decodeState(msg);
    if (s) { applyState(s); return; }
    const spy = decodeSpy(msg);
    if (spy !== null) { renderer?.setSpySlot(spy); return; }
    const p = decodePop(msg);
    if (p) { renderer?.playPop(p); return; }
    const end = decodeEnd(msg);
    if (end) { ctx.endGame(end); return; }
  };

  /** 나간 사람은 순서에서 빼고 판은 계속 굴린다 */
  const onPeerLeft = (peerId: string): void => {
    if (!isHost || destroyed || over) return;
    const s = seatOf(peerId);
    if (!s || s.gone) return;
    s.gone = true;

    // 혼자 남으면 결국 자기가 터뜨릴 수밖에 없다 → 나간 사람을 꼴찌로 치고 여기서 끝낸다
    if (livingIds().size <= 1) { finish(peerId); broadcast(); return; }
    if (turnPeerId === peerId) {
      clearTurnTimer();
      if (!advanceTurn()) { finish(null); return; }
    }
    broadcast();
  };

  /** 정지 화면이 구멍을 가리므로 차례 시간도 멈춘다 — 안 멈추면 못 누르는 새 아무 데나 꽂힌다 */
  const setPaused = (paused: boolean): void => {
    if (!isHost || over) return;
    if (paused) {
      clearTurnTimer();
      pausedLeft = Math.max(0, turnEndsAt - Date.now());
    } else if (pausedLeft !== null) {
      const left = pausedLeft;
      pausedLeft = null;
      armTurnTimer(left);
      broadcast();   // 남은 시간이 뒤로 밀렸으니 다시 알린다
    }
  };

  const destroy = (): void => {
    destroyed = true;
    clearTurnTimer();
    if (helloTimer !== null) { window.clearInterval(helloTimer); helloTimer = null; }
    renderer?.destroy();
    renderer = null;
  };

  return { start, onPeerMessage, onPeerLeft, setPaused, destroy };
}
