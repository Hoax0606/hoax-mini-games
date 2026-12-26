/**
 * 원카드 GameModule — 호스트 authoritative.
 *
 * 호스트가 덱(뽑을더미)·버린더미·전원 손패를 단독 보관하고, 낼 카드 유효성·특수효과·턴을 처리한다.
 * 게스트는 공개 상태(oc:sync)와 자기 손패(oc:hand)만 받아 렌더하고, 낼카드/뽑기/패스 의사만 보낸다.
 * 호스트 본인의 플레이 입력은 네트워크를 거치지 않고 핸들러를 직접 호출한다.
 */

import { t } from '../../core/i18n';
import { showConfirm } from '../../ui/confirm';
import { randomStartIndex } from '../_shared/turnOrder';
import type { Phrase } from '../../core/i18n';
import type { GameContext, GameMessage, GameModule, GameResult, Player } from '../types';
import { sound } from '../../core/sound';
import {
  buildDeck, shuffle, canPlay, isWild, isPlainNumber, advanceTurn, finalOrder, canCounter,
  type Card, type Color, type CardKind,
} from './rules';
import {
  encodeHello, decodeHello, encodeSync, decodeSync, encodeHand, decodeHand,
  encodeHands, decodeHands,
  type SpecHand,
  encodePlay, decodePlay, encodeDraw, decodeDraw, encodePass, decodePass,
  decodeSurrender, encodeSurrender, encodeEnd, decodeEnd, type OneCardPublic,
} from './netSync';
import { OneCardRenderer, type Hit, type RenderState } from './render';

const HAND_START = 7;
const END_DELAY_MS = 1600;
const TURN_TIME_MS = 20_000; // 턴 제한시간 — 초과 시 자동 뽑고 넘김

class OneCardGame implements GameModule {
  private ctx!: GameContext;
  private renderer!: OneCardRenderer;

  private myPeerId = '';
  private isHost = false;
  private isSpectator = false;

  // 게스트/공용 뷰
  private pub: OneCardPublic | null = null;
  private myHand: Card[] = [];
  /** 관전자일 때만 채워지는 전원 손패 (신 시점) */
  private specHands: SpecHand[] = [];
  private wildPickIndex = -1;
  private lastHelloAt = 0;

  // 호스트 비공개 상태
  private order: string[] = [];
  private playersMeta: Array<{ peerId: string; nickname: string }> = [];
  private deck: Card[] = [];
  private discard: Card[] = [];
  private hands = new Map<string, Card[]>();
  private activeColor: Color = 'r';
  private currentTurn = 0;
  private direction: 1 | -1 = 1;
  private finished: string[] = [];
  /** 기권한 사람 peerId (기권한 순서대로. 턴에서 제외, 순위는 끝까지 버틴 사람 아래) */
  private out: string[] = [];
  /** 연결이 끊겨 나간 사람 — 없는 사람이 이기지 않게 순위 맨 뒤로 보낸다 */
  private left = new Set<string>();
  /** 호스트: 끝난 판의 사람별 결과. 끝나는 순간 끊겨 있던 사람이 다시 붙으면 또 보내준다 */
  private results = new Map<string, GameResult>();
  private phase: 'playing' | 'ended' = 'playing';
  private awaitingPostDraw = false;
  // 받는 쪽 언어로 풀도록 키와 값만 담는다 (core/i18n 의 Phrase 주석 참고)
  private lastAction: Phrase = '';
  /** 누적 공격카드 벌칙(중첩) */
  private pendingDraw = 0;
  private pendingKind: 'draw2' | 'wild4' | null = null;
  /** 호스트: 현재 턴 시작 시각(제한시간 판정) */
  private turnStartedAt = 0;
  /** 표시용: 이번 차례가 시작된 시각을 내 시계로 옮긴 것 (sync 마다 남은 시간으로 다시 맞춘다) */
  private dispTurnStart = 0;

  private rafId: number | null = null;
  private destroyed = false;
  private endScheduled = false;
  private paused = false;

  // ============================================
  // GameModule
  // ============================================

  start(ctx: GameContext): void {
    this.ctx = ctx;
    this.myPeerId = ctx.myPlayerId;
    this.isHost = ctx.role === 'host';
    this.isSpectator = ctx.isSpectator === true;

    this.renderer = new OneCardRenderer(ctx.canvas);
    ctx.canvas.style.cursor = 'pointer';
    if (!this.isSpectator) {
      ctx.canvas.addEventListener('pointerdown', this.onDown);
      ctx.canvas.addEventListener('click', this.onClick);
    }
    sound.startBgm('apple-game');

    if (this.isHost) {
      this.initHostGame();
      this.broadcastAll();
    } else {
      this.ctx.sendToPeer(encodeHello(this.myPeerId));
      this.lastHelloAt = performance.now();
    }
    this.rafId = requestAnimationFrame(this.loop);
  }

  onPeerMessage(msg: GameMessage): void {
    if (this.destroyed) return;

    if (this.isHost) {
      const hello = decodeHello(msg);
      if (hello) {
        this.ctx.sendToPeer(encodeSync(this.buildPublic()), { target: hello.peerId });
        this.sendHandsToSpectators(hello.peerId); // 다음 카드가 나올 때까지 기다리면 그동안 손패가 비어 보인다
        const hand = this.hands.get(hello.peerId);
        if (hand) this.ctx.sendToPeer(encodeHand(hand), { target: hello.peerId });
        const result = this.results.get(hello.peerId);
        if (result) this.ctx.sendToPeer(encodeEnd(result), { target: hello.peerId });
        return;
      }
      const play = decodePlay(msg);
      if (play) { this.handlePlay(play.from, play.card, play.chosenColor); return; }
      const draw = decodeDraw(msg);
      if (draw) { this.handleDraw(draw.from); return; }
      const pass = decodePass(msg);
      if (pass) { this.handlePass(pass.from); return; }
      const surr = decodeSurrender(msg);
      if (surr) { this.handleSurrender(surr.from); return; }
      return;
    }

    // 게스트
    const sync = decodeSync(msg);
    if (sync) { this.applyPublic(sync); return; }
    const hand = decodeHand(msg);
    if (hand) { this.myHand = hand; return; }
    const specHands = decodeHands(msg);
    if (specHands) { this.specHands = specHands; return; }
    const end = decodeEnd(msg);
    if (end) { this.scheduleEnd(end); return; }
  }

  destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.ctx?.canvas?.removeEventListener('pointerdown', this.onDown);
    this.ctx?.canvas?.removeEventListener('click', this.onClick);
    this.renderer?.destroy();
    sound.stopBgm();
    if (this.ctx?.canvas) this.ctx.canvas.style.cursor = '';
  }

  /**
   * 게임 도중 누가 나감 (호스트에서만 호출). 진행은 기권과 동일하게 처리 —
   * 턴 순서에서 빼고(그 사람 차례였으면 넘김), 걸린 스택 무효, 종료 판정 후 sync.
   * 순위는 기권한 사람보다도 아래, 맨 뒤. 다 나가고 1명만 남으면 checkEnd 가 게임 끝냄.
   */
  onPeerLeft(peerId: string): void {
    if (!this.isHost || this.phase !== 'playing') return;
    if (!this.finished.includes(peerId)) this.left.add(peerId); // 손을 다 비우고 나간 사람의 순위는 그대로
    if (this.doneSet().has(peerId)) return; // 이미 완료/기권/나감
    const wasCurrent = peerId === this.curPeer();
    this.out.push(peerId);
    this.pendingDraw = 0; this.pendingKind = null;
    this.lastAction = ['{0} 나감', this.nick(peerId)];
    if (wasCurrent) {
      this.setTurn(advanceTurn(this.order, this.currentTurn, this.direction, this.doneSet(), 1));
    }
    this.checkEnd();
    this.broadcastAll();
  }

  private pauseStart = 0;
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) this.pauseStart = performance.now();
    else if (this.pauseStart > 0) {
      // 정지 동안 흐른 만큼 턴 제한시각을 밀어 재개 즉시 타임아웃 안 나게
      const gap = performance.now() - this.pauseStart;
      this.turnStartedAt += gap;
      this.dispTurnStart += gap;
      this.pauseStart = 0;
    }
  }

  // ============================================
  // 루프
  // ============================================

  private loop = (): void => {
    this.rafId = requestAnimationFrame(this.loop);
    if (this.destroyed) return;
    const now = performance.now();
    if (!this.isHost && !this.pub && now - this.lastHelloAt > 1500) {
      this.lastHelloAt = now;
      this.ctx.sendToPeer(encodeHello(this.myPeerId));
    }
    // 호스트: 턴 제한시간 초과 감시
    if (this.isHost && this.phase === 'playing' && !this.paused
      && this.turnStartedAt > 0 && now - this.turnStartedAt > TURN_TIME_MS) {
      this.timeoutCurrent();
    }
    if (!this.pub) return; // 아직 상태 못 받음
    // 정지 중엔 표시 시각을 pauseStart 로 얼려 타이머 표시가 안 흐르게(모달 뒤 타이머 진행 방지)
    const renderNow = this.paused && this.pauseStart > 0 ? this.pauseStart : now;
    const turnRemainMs = this.pub.phase === 'playing' ? Math.max(0, this.pub.turnMs - (renderNow - this.dispTurnStart)) : 0;
    const rs: RenderState = {
      pub: this.pub,
      myPeerId: this.myPeerId,
      myHand: this.myHand,
      isSpectator: this.isSpectator,
      specHands: this.specHands,
      wildPickIndex: this.wildPickIndex,
      turnRemainMs,
      now: renderNow,
    };
    try { this.renderer.render(rs); } catch (err) { console.error('[onecard] render', err); }
  };

  // ============================================
  // 입력 (내 차례에만 유효)
  // ============================================

  private hitAt(e: MouseEvent): Hit | null {
    if (this.paused || this.isSpectator || !this.pub || this.pub.phase !== 'playing') return null;
    const rect = this.ctx.canvas.getBoundingClientRect();
    const rs: RenderState = {
      pub: this.pub, myPeerId: this.myPeerId, myHand: this.myHand,
      isSpectator: false, wildPickIndex: this.wildPickIndex, turnRemainMs: 0, now: performance.now(),
    };
    return this.renderer.hitTest(e.clientX - rect.left, e.clientY - rect.top, rs);
  }

  private onDown = (e: MouseEvent): void => {
    const hit = this.hitAt(e);
    if (!hit || !this.pub) return;

    // 와일드 색 선택 중
    if (this.wildPickIndex >= 0) {
      if (hit.kind === 'color') {
        const card = this.myHand[this.wildPickIndex];
        const idx = this.wildPickIndex;
        this.wildPickIndex = -1;
        if (card) this.doPlay(card, hit.color);
        void idx;
      }
      return;
    }

    const myTurn = this.pub.order[this.pub.currentTurn] === this.myPeerId;
    if (!myTurn) return;

    const pending = this.pub.pendingDraw > 0;
    if (hit.kind === 'card') {
      const card = this.myHand[hit.index];
      if (!card) return;
      // 스택 중이면 받아치기 규칙(+2는 +2/+4, +4는 +4로만), 아니면 일반 유효성
      const playable = pending
        ? canCounter(card.kind, this.pub.pendingKind)
        : canPlay(card, this.pub.activeColor, this.pub.discardTop.kind);
      if (!playable) { sound.play('button_click'); return; }
      if (isWild(card)) { this.wildPickIndex = hit.index; return; } // 색 선택 오버레이
      this.doPlay(card);
    } else if (hit.kind === 'draw') {
      // 스택 중이면 뽑기 = 누적 벌칙 받기. 아니면 (이미 뽑았으면 패스 / 아니면 1장 뽑기)
      if (pending) this.doDraw();
      else if (this.pub.awaitingPostDraw) this.doPass();
      else this.doDraw();
    }
  };

  /**
   * 기권 버튼 — 내 차례 아니어도 가능(교착/포기 탈출). 이미 완료·기권했으면 무시.
   * 누를 때(pointerdown) 확인창을 띄우면 이어지는 click 이 창 바깥을 누른 걸로 쳐서 바로 닫힌다 → click 에서 받는다
   */
  private onClick = (e: MouseEvent): void => {
    if (this.wildPickIndex >= 0 || this.hitAt(e)?.kind !== 'surrender' || !this.pub) return;
    const iAmOut = this.pub.finished.includes(this.myPeerId) || this.pub.outPeers.includes(this.myPeerId);
    if (!iAmOut) void this.askSurrender();
  };

  /** 폰에선 손패 바로 아래라 잘못 누르기 쉽다 → 한 번 물어본다 */
  private async askSurrender(): Promise<void> {
    const ok = await showConfirm({
      message: t('기권하면 이번 판에는 돌아올 수 없어요.'), confirmLabel: t('기권'), danger: true,
    });
    if (ok && !this.destroyed && !this.paused && this.pub?.phase === 'playing') this.doSurrender();
  }

  /** 호스트면 직접 처리, 게스트면 의사 전송 */
  private doPlay(card: Card, chosenColor?: Color): void {
    if (this.isHost) this.handlePlay(this.myPeerId, card, chosenColor);
    else this.ctx.sendToPeer(encodePlay({ from: this.myPeerId, card, chosenColor }));
  }
  private doDraw(): void {
    if (this.isHost) this.handleDraw(this.myPeerId);
    else this.ctx.sendToPeer(encodeDraw(this.myPeerId));
  }
  private doPass(): void {
    if (this.isHost) this.handlePass(this.myPeerId);
    else this.ctx.sendToPeer(encodePass(this.myPeerId));
  }
  private doSurrender(): void {
    if (this.isHost) this.handleSurrender(this.myPeerId);
    else this.ctx.sendToPeer(encodeSurrender(this.myPeerId));
  }

  // ============================================
  // 호스트 게임 로직
  // ============================================

  private initHostGame(): void {
    this.playersMeta = orderPlayersHostFirst(this.ctx.players.filter((p) => p.role === 'player'))
      .map((p) => ({ peerId: p.peerId, nickname: p.nickname }));
    this.order = this.playersMeta.map((p) => p.peerId);
    this.deck = buildDeck();
    shuffle(this.deck);
    for (const pid of this.order) this.hands.set(pid, this.deck.splice(this.deck.length - HAND_START, HAND_START));
    // 첫 버린 카드 — 숫자 카드가 나올 때까지 (특수/와일드는 바닥으로)
    let first: Card | undefined;
    while (this.deck.length > 0) {
      const c = this.deck.pop()!;
      if (isPlainNumber(c)) { first = c; break; }
      this.deck.unshift(c);
    }
    this.discard = first ? [first] : [{ color: 'r', kind: '0' }];
    this.activeColor = (this.discard[0]!.color as Color);
    this.currentTurn = randomStartIndex(this.order.length); // 선은 매판 무작위
    this.direction = 1;
    this.finished = [];
    this.out = [];
    this.phase = 'playing';
    this.awaitingPostDraw = false;
    this.pendingDraw = 0;
    this.pendingKind = null;
    this.turnStartedAt = performance.now();
    this.lastAction = '';
  }

  /** 제한시간을 처음부터 다시 잰다 */
  private restartTurnClock(): void {
    this.turnStartedAt = performance.now();
    if (this.paused) this.pauseStart = this.turnStartedAt; // 멈춘 사이 시작한 턴은 지금부터 멈춘 것
  }

  /**
   * 공개 상태 반영 + 남은 시간을 내 시계로 옮긴다(cross-clock 회피).
   * 차례가 바뀔 때만 맞추면 2인전 건너뛰기처럼 같은 사람이 또 할 때 타이머가 안 돌아온다.
   */
  private applyPublic(pub: OneCardPublic): void {
    this.pub = pub;
    const now = this.paused ? this.pauseStart : performance.now();
    this.dispTurnStart = now - (pub.turnMs - pub.turnRemainMs);
  }

  /** 현재 턴 인덱스 설정 + 제한시간 리셋 */
  private setTurn(idx: number): void {
    this.currentTurn = idx;
    this.restartTurnClock();
    this.awaitingPostDraw = false;
  }

  private curPeer(): string { return this.order[this.currentTurn]!; }
  /** 완료(비움)+기권 = 턴에서 빠진 사람 집합 */
  private doneSet(): Set<string> { return new Set([...this.finished, ...this.out]); }
  private nick(pid: string): string { return this.playersMeta.find((p) => p.peerId === pid)?.nickname ?? '?'; }
  private topKind(): CardKind { return this.discard[this.discard.length - 1]!.kind; }
  private activeCount(): number {
    const set = this.doneSet();
    return this.order.filter((p) => !set.has(p)).length;
  }

  private handlePlay(from: string, card: Card, chosenColor?: Color): void {
    if (this.phase !== 'playing' || from !== this.curPeer()) return;
    const hand = this.hands.get(from);
    if (!hand) return;
    const idx = hand.findIndex((c) => c.color === card.color && c.kind === card.kind);
    if (idx < 0) return;
    const kind = card.kind;
    // 스택 진행 중이면 받아치기 규칙(+2는 +2/+4로, +4는 +4로만). 아니면 일반 유효성.
    if (this.pendingDraw > 0) {
      if (!canCounter(kind, this.pendingKind)) return;
    } else if (!canPlay(card, this.activeColor, this.topKind())) {
      return;
    }

    hand.splice(idx, 1);
    this.discard.push(card);
    this.activeColor = isWild(card) ? (chosenColor ?? 'r') : (card.color as Color);

    const set = this.doneSet();
    if (hand.length === 0 && !set.has(from)) { this.finished.push(from); set.add(from); }

    let steps = 1;
    if (kind === 'draw2' || kind === 'wild4') {
      // 스택 누적 — 즉시 뽑지 않고 다음 사람에게 넘김(받아치거나 뽑아야 함)
      this.pendingDraw += kind === 'draw2' ? 2 : 4;
      this.pendingKind = kind;
      this.lastAction = ['{0} {1} (누적 {2}장!)', this.nick(from), kind === 'draw2' ? '+2' : '+4', this.pendingDraw];
      steps = 1;
    } else if (kind === 'skip') {
      steps = 2; this.lastAction = ['{0} 건너뛰기!', this.nick(from)];
    } else if (kind === 'reverse') {
      this.direction = (this.direction * -1) as 1 | -1;
      steps = this.activeCount() <= 2 ? 2 : 1;
      this.lastAction = ['{0} 방향 전환!', this.nick(from)];
    } else {
      this.lastAction = ['{0} 냄', this.nick(from)];
    }

    this.setTurn(advanceTurn(this.order, this.currentTurn, this.direction, set, steps));
    this.checkEnd();
    this.broadcastAll();
  }

  private handleDraw(from: string): void {
    if (this.phase !== 'playing' || from !== this.curPeer()) return;
    const set = this.doneSet();
    // 스택 진행 중이면 = 누적 벌칙 전부 받되, 턴은 유지 → 받은 뒤 카드를 낼 수 있음(반격 가능).
    //   낼 것 없거나 원하면 뽑기더미 다시 눌러 패스.
    if (this.pendingDraw > 0) {
      this.drawCards(from, this.pendingDraw);
      this.lastAction = ['{0} {1}장 받음! (내고 반격 가능)', this.nick(from), this.pendingDraw];
      this.pendingDraw = 0;
      this.pendingKind = null;
      this.awaitingPostDraw = true; // 턴 유지 — 카드 내거나 패스
      this.restartTurnClock();
      this.broadcastAll();
      return;
    }
    // 일반 뽑기: 1장 뽑으면 바로 턴 종료(뽑고 그 자리서 내기 금지). 스택 받기(위)만 예외로 반격 가능.
    if (this.awaitingPostDraw) return;
    this.drawCards(from, 1);
    this.setTurn(advanceTurn(this.order, this.currentTurn, this.direction, set, 1));
    this.lastAction = ['{0} 1장 뽑고 넘김', this.nick(from)];
    this.broadcastAll();
  }

  private handlePass(from: string): void {
    if (this.phase !== 'playing' || from !== this.curPeer() || !this.awaitingPostDraw) return;
    const set = this.doneSet();
    this.setTurn(advanceTurn(this.order, this.currentTurn, this.direction, set, 1));
    this.lastAction = ['{0} 패스', this.nick(from)];
    this.broadcastAll();
  }

  /** 기권 — 턴에서 빠짐. 내 차례였으면 다음으로 넘기고, 활성 1명 이하면 종료. */
  private handleSurrender(from: string): void {
    if (this.phase !== 'playing') return;
    if (this.doneSet().has(from)) return; // 이미 완료/기권
    const wasCurrent = from === this.curPeer();
    this.out.push(from);
    this.pendingDraw = 0; this.pendingKind = null; // 기권 시 걸린 스택 무효
    this.lastAction = ['{0} 기권', this.nick(from)];
    if (wasCurrent) {
      this.setTurn(advanceTurn(this.order, this.currentTurn, this.direction, this.doneSet(), 1));
    }
    this.checkEnd();
    this.broadcastAll();
  }

  /** 호스트: 턴 제한시간 초과 → 스택 있으면 받고, 없으면 1장 뽑고 무조건 넘김 */
  private timeoutCurrent(): void {
    const from = this.curPeer();
    const set = this.doneSet();
    if (this.pendingDraw > 0) {
      this.drawCards(from, this.pendingDraw);
      this.lastAction = ['{0} 시간초과 — {1}장!', this.nick(from), this.pendingDraw];
      this.pendingDraw = 0; this.pendingKind = null;
    } else {
      this.drawCards(from, 1);
      this.lastAction = ['{0} 시간초과 — 1장', this.nick(from)];
    }
    this.setTurn(advanceTurn(this.order, this.currentTurn, this.direction, set, 1));
    this.broadcastAll();
  }

  /** 뽑을더미에서 count 장 (비면 버린더미 맨위 제외하고 셔플해 보충) */
  private drawCards(peerId: string, count: number): void {
    const hand = this.hands.get(peerId);
    if (!hand) return;
    for (let i = 0; i < count; i++) {
      if (this.deck.length === 0) {
        if (this.discard.length <= 1) break; // 보충할 카드 없음
        const top = this.discard.pop()!;
        shuffle(this.discard);
        this.deck = this.discard;
        this.discard = [top];
      }
      const c = this.deck.pop();
      if (c) hand.push(c);
    }
  }

  private checkEnd(): void {
    // 손 비운 사람 빼고 남은 "활성"(기권 안 하고 카드 든) 사람이 1명 이하면 종료.
    //   (전원 기권/비움이면 0명일 수도) 순위는 finishAsHost 에서 확정.
    if (this.activeCount() <= 1) this.phase = 'ended';
  }

  private buildPublic(): OneCardPublic {
    const handCounts: Record<string, number> = {};
    for (const p of this.order) handCounts[p] = this.hands.get(p)?.length ?? 0;
    return {
      players: this.playersMeta,
      order: this.order,
      handCounts,
      discardTop: this.discard[this.discard.length - 1]!,
      activeColor: this.activeColor,
      currentTurn: this.currentTurn,
      direction: this.direction,
      drawPileCount: this.deck.length,
      finished: [...this.finished],
      outPeers: [...this.out],
      phase: this.phase,
      awaitingPostDraw: this.awaitingPostDraw,
      pendingDraw: this.pendingDraw,
      pendingKind: this.pendingKind,
      turnMs: TURN_TIME_MS,
      turnRemainMs: Math.max(0, TURN_TIME_MS - ((this.paused ? this.pauseStart : performance.now()) - this.turnStartedAt)),
      lastAction: this.lastAction,
    };
  }

  /** 호스트: 공개상태 broadcast + 각자 손패 target 전송. 종료면 결과 처리. */
  private broadcastAll(): void {
    const pub = this.buildPublic();
    this.applyPublic(pub);
    this.ctx.sendToPeer(encodeSync(pub));
    for (const pid of this.order) {
      const hand = this.hands.get(pid) ?? [];
      if (pid === this.myPeerId) this.myHand = hand;
      else this.ctx.sendToPeer(encodeHand(hand), { target: pid });
    }
    this.sendHandsToSpectators();
    if (this.phase === 'playing') sound.play('pop');
    if (this.phase === 'ended') this.finishAsHost();
  }

  /** 관전자는 신 시점 — 전원 손패를 보낸다. only 를 주면 그 사람에게만 */
  private sendHandsToSpectators(only?: string): void {
    const specs = this.ctx.players.filter((p) => p.role === 'spectator' && (only === undefined || p.peerId === only));
    if (specs.length > 0) {
      const all = this.order.map((pid) => ({
        peerId: pid,
        nickname: this.ctx.players.find((p) => p.peerId === pid)?.nickname ?? '',
        cards: this.hands.get(pid) ?? [],
      }));
      if (this.isSpectator) this.specHands = all;
      for (const sp of specs) this.ctx.sendToPeer(encodeHands(all), { target: sp.peerId });
    }
  }

  private finishAsHost(): void {
    if (this.endScheduled) return;
    const orderedPeers = finalOrder(this.order, this.finished, this.out, this.left, (p) => this.hands.get(p)?.length ?? 0);
    const total = orderedPeers.length;
    const rankings = orderedPeers.map((peerId, i) => ({
      peerId, nickname: this.nick(peerId), rank: i + 1,
    }));
    const summaryFor = (peerId: string): Record<string, unknown> => ({
      gameId: 'onecard',
      myPeerId: peerId,
      rank: rankings.find((r) => r.peerId === peerId)?.rank ?? total,
      totalPlayers: total,
      rankings,
    });
    const winnerFor = (peerId: string): GameResult['winner'] =>
      (rankings.find((r) => r.peerId === peerId)?.rank === 1 ? 'me' : 'opponent');

    for (const p of this.ctx.players) {
      if (p.peerId === this.myPeerId) continue;
      const result: GameResult = { winner: p.role === 'spectator' ? 'opponent' : winnerFor(p.peerId), summary: summaryFor(p.peerId) };
      this.results.set(p.peerId, result);
      this.ctx.sendToPeer(encodeEnd(result), { target: p.peerId });
    }
    sound.play('goal');
    this.scheduleEnd({ winner: winnerFor(this.myPeerId), summary: summaryFor(this.myPeerId) });
  }

  private scheduleEnd(result: GameResult): void {
    if (this.endScheduled) return;
    this.endScheduled = true;
    window.setTimeout(() => { if (!this.destroyed) this.ctx.endGame(result); }, END_DELAY_MS);
  }
}

function orderPlayersHostFirst(players: Player[]): Player[] {
  const host = players.find((p) => p.isHost);
  const guests = players.filter((p) => !p.isHost).sort((a, b) => a.peerId.localeCompare(b.peerId));
  return host ? [host, ...guests] : players.slice();
}

export function createOneCardGame(): GameModule {
  return new OneCardGame();
}
