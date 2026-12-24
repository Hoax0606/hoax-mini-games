/**
 * 라면가게 GameModule — 조립 파일.
 *
 * 아키텍처(사과게임 미러링):
 *   손님·주문 흐름은 각 가게 로컬 랜덤(seed 동기화 없음). 매출은 로컬 권위.
 *   게임 중 트래픽은 호스트 시계(rs:clock)와 호스트에게만 가는 실시간 매출(rs:live). 종료 시 각자 최종 매출(rs:score) →
 *   호스트가 랭킹 집계(rs:end).
 *
 * 조작(2026-11-30 전면 교체):
 *   **고르는 대상이 토핑이 아니라 냄비다.** 예전엔 토핑을 집고 냄비를 눌러야 해서 토핑 하나마다
 *   손이 왕복했고, 뭘 집고 있는지 화면에 안 보였다. 지금은
 *     빈 냄비 클릭 → 바로 끓기 시작 (물/면 2단계 삭제)
 *     냄비 클릭 → 그 냄비가 계속 골라져 있음
 *     토핑 연타 → 고른 냄비에 담김(다시 누르면 뺌)
 *     손님 클릭 → 고른 냄비를 그 손님에게
 *   다 끓은 직후 열리는 **황금 구간**에 내야 제값이고, 놓치면 퍼져서 깎이고 더 두면 탄다.
 *
 * 승리 조건 2종(방 옵션 mode):
 *   time — 영업시간 끝나고 매출 1등.  goal — 목표액을 먼저 찍은 사람.
 *
 * 시간 기준: gameTime = now - startedAt. 냄비·손님 모두 gameTime 상대값이라
 *   일시정지/시계정렬은 startedAt 한 곳만 다루면 된다(냄비는 startedGt 만 같이 민다).
 */

import { t } from '../../core/i18n';
import type { GameContext, GameMessage, GameModule, GameResult } from '../types';
import { sound } from '../../core/sound';
import { type ToppingId } from './defs';
import {
  boilTimeMs, bowlMatchesOrder, servePayment,
  randomOrder, randomPatienceMs, randomSpawnGapMs,
  initialPots, initialUpgrades, nextUpgradeCost, emptyPot,
  potPhase, canServePhase, canTopPhase,
  MAX_POTS, MAX_SEATS, FIREPOWER_MULT,
  type Pot, type Customer, type Upgrades, type UpgradeKind, type ShopMode,
} from './rules';
import { RamenRenderer, potLayout, seatLayout, type MoneyPopup } from './render';
import { decodeEnd, decodeScore, decodeClock, encodeEnd, encodeScore, encodeClock } from './netSync';
import { encodeLive, decodeLive, encodeBoard, decodeBoard, type BoardRow } from './netSync';

const FINISH_GRACE_MS = 1200;
const CLOCK_INTERVAL_MS = 1000;
/**
 * 목표액 모드엔 제한시간이 없지만 시계 동기(공정한 동시 개시)는 그대로 필요하다.
 * 그래서 넉넉한 가짜 총시간을 두고 같은 rs:clock 산식을 쓴다 — 자연히 0 이 되는 일은 없고,
 * 0 은 호스트가 "끝났다"고 알릴 때만 보낸다.
 */
const GOAL_CLOCK_SPAN_MS = 3_600_000;
/** 한 냄비에 올릴 수 있는 토핑 최대 개수 */
const MAX_POT_TOPPINGS = 3;

interface PlayerRecord {
  peerId: string;
  nickname: string;
  score: number;
  /** 목표액을 찍은 시각(ms). 못 찍었으면 null */
  reachedMs: number | null;
}

class RamenShopGame implements GameModule {
  private ctx!: GameContext;
  private renderer!: RamenRenderer;

  private myPeerId = '';
  private myNickname = '';
  private isHost = false;
  private isSpectator = false;

  private pots: Pot[] = [];
  private upgrades: Upgrades = initialUpgrades();
  private earnings = 0;
  private servedCount = 0;
  private missedCount = 0;
  /** 지금 골라둔 냄비 index. 조작의 중심 — 토핑/서빙이 전부 이걸 본다 */
  private selectedPot: number | null = null;
  private popups: MoneyPopup[] = [];

  // 손님 (로컬 랜덤)
  private customers: Customer[] = [];
  private nextCustomerId = 1;
  /** 다음 손님 입장 예정 gameTime */
  private nextSpawnGt = 800;

  /** 나 제외 플레이어 최종 매출 (호스트 집계용) */
  private otherScores = new Map<string, PlayerRecord>();

  private mode: ShopMode = 'time';
  private targetMoney = 0;
  /** 내가 목표액을 찍은 gameTime. 아직이면 null */
  private myReachedMs: number | null = null;

  private durationMs = 180_000;
  private startedAt = 0;
  private lastClockAt = 0;
  /** 관전자 중계용 실시간 매출 — 호스트만 채운다 (peerId → 원) */
  private liveScores = new Map<string, number>();
  /** 호스트: 사람별 결과. 끝나는 순간 끊겼던 사람이 다시 붙으면 이걸 보내준다 */
  private results = new Map<string, GameResult>();
  /** 관전자일 때 받아두는 순위표 */
  private board: BoardRow[] = [];
  private lastLiveAt = 0;
  /** 게스트: 호스트의 첫 시계(rs:clock)를 받아 영업 개시했는지. 그 전엔 손님·타이머 정지
   *  → 카운트다운 편차와 무관하게 호스트 시작에 맞춰 공정하게 개시. 호스트는 항상 true. */
  private clockSynced = false;

  private rafId: number | null = null;
  private destroyed = false;
  private gameFinished = false;
  private finishTimer: number | null = null;

  private paused = false;
  private pauseStart = 0;

  private upgradeBar: HTMLDivElement | null = null;

  // ============================================
  // GameModule
  // ============================================

  start(ctx: GameContext): void {
    this.ctx = ctx;
    this.myPeerId = ctx.myPlayerId;
    this.myNickname = ctx.myNickname;
    this.isHost = ctx.role === 'host';
    this.isSpectator = ctx.isSpectator === true;

    this.mode = ctx.roomOptions['mode'] === 'goal' ? 'goal' : 'time';
    if (this.mode === 'goal') {
      const goal = Number(ctx.roomOptions['target']);
      this.targetMoney = Number.isFinite(goal) && goal > 0 ? goal : 30_000;
      this.durationMs = GOAL_CLOCK_SPAN_MS;
    } else {
      const dur = Number(ctx.roomOptions['duration']);
      this.durationMs = (Number.isFinite(dur) && dur > 0 ? dur : 180) * 1000;
    }

    this.clockSynced = this.isHost; // 호스트는 시계 기준이라 즉시 개시. 게스트는 첫 clock 대기.
    this.upgrades = initialUpgrades();
    this.pots = initialPots(this.upgrades.pots);

    for (const p of ctx.players) {
      if (p.peerId === this.myPeerId || p.role !== 'player') continue;
      this.otherScores.set(p.peerId, { peerId: p.peerId, nickname: p.nickname, score: 0, reachedMs: null });
    }

    this.renderer = new RamenRenderer({ canvas: ctx.canvas });
    ctx.canvas.style.cursor = 'pointer';
    if (!this.isSpectator) {
      ctx.canvas.addEventListener('pointerdown', this.onDown);
      this.mountUpgradeBar();
    }

    sound.startBgm('apple-game');

    this.startedAt = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  onPeerMessage(msg: GameMessage): void {
    if (this.destroyed) return;

    const clk = decodeClock(msg);
    if (clk) {
      this.onClock(clk.remainMs);
      return;
    }

    // 호스트가 받는 실시간 매출. 플레이어에겐 절대 안 뿌린다.
    const live = decodeLive(msg);
    if (live) {
      if (!this.isHost) return;
      if (this.gameFinished) {
        // 끊긴 사이 종료 신호를 놓친 사람 — 마감시키고, 집계가 끝났으면 결과도 준다
        this.ctx.sendToPeer(encodeClock(0), { target: live.peerId });
        this.sendResult(live.peerId);
        return;
      }
      this.liveScores.set(live.peerId, live.score);
      // 마감 순간 끊겨 있으면 최종 매출이 안 온다. 0원이 되지 않게 마지막 값을 들고 있는다
      const rec = this.otherScores.get(live.peerId);
      if (rec) rec.score = live.score;
      return;
    }
    // 관전자가 받는 순위표
    const board = decodeBoard(msg);
    if (board) {
      if (this.isSpectator) this.board = board;
      return;
    }

    const scoreMsg = decodeScore(msg);
    if (scoreMsg) {
      if (scoreMsg.peerId === this.myPeerId) return;
      const rec = this.otherScores.get(scoreMsg.peerId);
      if (rec) {
        rec.score = scoreMsg.score;
        rec.reachedMs = scoreMsg.reachedMs;
      }
      // 목표액 모드: 남이 먼저 찍었으면 호스트가 전체에 종료를 알린다
      if (this.isHost && this.mode === 'goal' && scoreMsg.reachedMs !== null) this.declareGoalOver();
      if (this.isHost) this.sendResult(scoreMsg.peerId);
      return;
    }

    const end = decodeEnd(msg);
    if (end) {
      if (this.isSpectator) return;
      this.gameFinished = true;
      this.ctx.endGame(end);
      return;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.gameFinished = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    if (this.finishTimer !== null) { clearTimeout(this.finishTimer); this.finishTimer = null; }
    this.ctx?.canvas?.removeEventListener('pointerdown', this.onDown);
    this.upgradeBar?.remove();
    this.upgradeBar = null;
    this.renderer?.destroy();
    sound.stopBgm();
    if (this.ctx?.canvas) this.ctx.canvas.style.cursor = '';
  }

  /** 플레이어 이탈 — 매출 랭킹 집계에서 제외. 타이머 자동 종료라 stall 없음(유령 방지용). */
  onPeerLeft(peerId: string): void {
    this.otherScores.delete(peerId);
  }

  /** 다시 붙음 — 최종 매출이나 종료 신호가 사라졌을 수 있다. 호스트가 답으로 채워준다 */
  onReconnected(): void {
    if (this.isSpectator) return; // 순위표는 1초마다 다시 온다
    if (this.gameFinished) this.ctx.sendToPeer(encodeScore(this.myPeerId, this.earnings, this.myReachedMs));
    else this.sendLive();
  }

  private sendResult(peerId: string): void {
    const result = this.results.get(peerId);
    if (result) this.ctx.sendToPeer(encodeEnd(result), { target: peerId });
  }

  private sendLive(): void {
    const host = this.ctx.players.find((p) => p.isHost);
    if (host) this.ctx.sendToPeer(encodeLive(this.myPeerId, this.earnings), { target: host.peerId });
  }

  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) {
      this.pauseStart = performance.now();
    } else if (this.pauseStart > 0) {
      this.startedAt += performance.now() - this.pauseStart;
      this.pauseStart = 0;
    }
  }

  // ============================================
  // 시계
  // ============================================

  private onClock(remainMs: number): void {
    if (this.isHost) return;
    // 0 은 "끝났다"는 신호 전용 — 이걸로 startedAt 을 다시 맞추면 gameTime 이 통째로 튄다
    if (remainMs <= 0) {
      if (this.mode === 'goal' && !this.gameFinished) this.endMyShop();
      return;
    }
    if (this.paused || this.gameFinished) return;
    const newStart = performance.now() - (this.durationMs - remainMs);
    const d = this.startedAt - newStart;
    if (d !== 0) {
      for (const pot of this.pots) if (pot.startedGt > 0) pot.startedGt += d;
      for (const c of this.customers) c.seatedGt += d;
      this.nextSpawnGt += d;
    }
    this.startedAt = newStart;
    this.clockSynced = true; // 호스트 첫 신호 도착 → 영업 개시
  }

  // ============================================
  // 루프
  // ============================================

  private loop = (): void => {
    this.rafId = requestAnimationFrame(this.loop);
    if (this.destroyed) return;
    const now = performance.now();
    // 정지 중엔 gameTime 을 pauseStart 기준으로 얼려 타이머/링 표시가 안 흐르게(모달 뒤 진행 방지)
    const clock = this.paused && this.pauseStart > 0 ? this.pauseStart : now;
    const gameTime = clock - this.startedAt;
    // 아직 개시 전(게스트가 호스트 clock 대기)이면 타이머는 full 로 표시(카운트 안 함)
    const remainingMs = this.clockSynced ? Math.max(0, this.durationMs - gameTime) : this.durationMs;

    if (!this.gameFinished && !this.paused && !this.isSpectator && this.clockSynced) {
      this.stepCustomers(gameTime);
      this.checkGoal(gameTime);
    }

    if (this.isHost && !this.paused && !this.gameFinished && now - this.lastClockAt > CLOCK_INTERVAL_MS) {
      this.lastClockAt = now;
      this.ctx.sendToPeer(encodeClock(remainingMs));
    }

    this.relayLiveScores(now);

    // 영업시간 모드만 시간으로 끝난다. 목표액 모드는 호스트의 종료 선언으로만 끝난다.
    if (this.mode === 'time' && !this.gameFinished && this.clockSynced && remainingMs <= 0) {
      this.endMyShop();
    }

    if (this.popups.length) this.popups = this.popups.filter((p) => now - p.start < 900);

    this.renderer.render({
      pots: this.pots,
      customers: this.customers,
      seats: this.upgrades.seats,
      earnings: this.earnings,
      mode: this.mode,
      targetMoney: this.targetMoney,
      remainMs: remainingMs,
      totalMs: this.durationMs,
      elapsedMs: this.clockSynced ? Math.max(0, gameTime) : 0,
      boilMs: boilTimeMs(this.upgrades),
      selectedPot: this.selectedPot,
      hint: this.computeHint(gameTime),
      isSpectator: this.isSpectator,
      board: this.board,
      gameTime,
      now,
      popups: this.popups,
      ended: this.gameFinished,
    });
  };

  /** 손님 입장(빈 좌석 채움) + 인내심 만료 처리 */
  private stepCustomers(gameTime: number): void {
    for (const c of this.customers) {
      if (c.state === 'waiting' && gameTime - c.seatedGt >= c.patienceMs) {
        c.state = 'left';
        this.missedCount++;
        const s = seatLayout(this.upgrades.seats)[c.seatIndex];
        if (s) this.popups.push({ x: s.x, y: s.y, text: t('떠남 😡'), good: false, start: performance.now() });
        sound.play('button_click');
      }
    }
    // 떠났거나 서빙 완료한 손님 제거 (좌석 즉시 반납)
    this.customers = this.customers.filter((c) => c.state === 'waiting');

    if (this.customers.length < this.upgrades.seats && gameTime >= this.nextSpawnGt) {
      const used = new Set(this.customers.map((c) => c.seatIndex));
      let seat = -1;
      for (let s = 0; s < this.upgrades.seats; s++) { if (!used.has(s)) { seat = s; break; } }
      if (seat >= 0) {
        this.customers.push({
          id: this.nextCustomerId++,
          order: randomOrder(),
          patienceMs: randomPatienceMs(),
          seatIndex: seat,
          seatedGt: gameTime,
          state: 'waiting',
        });
        this.nextSpawnGt = gameTime + randomSpawnGapMs();
      }
    }
  }

  /** 목표액 모드 — 목표를 찍은 순간을 기록하고 호스트면 바로 종료를 알린다 */
  private checkGoal(gameTime: number): void {
    if (this.mode !== 'goal' || this.myReachedMs !== null) return;
    if (this.earnings < this.targetMoney) return;
    this.myReachedMs = gameTime;
    sound.play('goal');
    if (this.isHost) this.declareGoalOver();
    else this.endMyShop(); // 게스트는 자기 매출+달성시각을 바로 쏜다 → 호스트가 종료 선언
  }

  /** 내 매출은 호스트에게만, 모은 순위는 관전자에게만 — 각자 제 가게만 보는 게임이라 볼 판이 없어서 */
  private relayLiveScores(now: number): void {
    if (this.gameFinished || this.paused || now - this.lastLiveAt <= 1000) return;
    this.lastLiveAt = now;
    if (!this.isSpectator && !this.isHost) this.sendLive();
    const spectators = this.ctx.players.filter((p) => p.role === 'spectator');
    if (this.isHost && spectators.length > 0) {
      this.liveScores.set(this.myPeerId, this.earnings);
      const rows: BoardRow[] = this.ctx.players
        .filter((p) => p.role !== 'spectator')
        .map((p) => ({ peerId: p.peerId, nickname: p.nickname, score: this.liveScores.get(p.peerId) ?? 0 }));
      for (const sp of spectators) this.ctx.sendToPeer(encodeBoard(rows), { target: sp.peerId });
    }
  }

  // ============================================
  // 종료
  // ============================================

  /** 내 영업을 닫고 최종 매출을 broadcast. 호스트면 집계 타이머도 건다 */
  private endMyShop(): void {
    if (this.gameFinished) return;
    this.gameFinished = true;
    this.selectedPot = null;
    sound.play('tetris_topout');
    if (!this.isSpectator) {
      this.ctx.sendToPeer(encodeScore(this.myPeerId, this.earnings, this.myReachedMs));
    }
    if (this.isHost && this.finishTimer === null) {
      this.finishTimer = window.setTimeout(() => this.finishGame(), FINISH_GRACE_MS);
    }
  }

  /** 목표액 모드에서 누군가 목표를 찍음 — 전체에 종료를 알리고 집계 (호스트 전용) */
  private declareGoalOver(): void {
    if (!this.isHost || this.gameFinished) return;
    this.ctx.sendToPeer(encodeClock(0)); // 0 = 종료 신호
    this.endMyShop();
  }

  private finishGame(): void {
    if (!this.isHost || this.destroyed) return;
    this.finishTimer = null;
    this.gameFinished = true;

    const records: PlayerRecord[] = [
      { peerId: this.myPeerId, nickname: this.myNickname, score: this.earnings, reachedMs: this.myReachedMs },
    ];
    for (const s of this.otherScores.values()) records.push({ ...s });

    // 목표를 찍은 사람이 먼저(빠른 순), 못 찍은 사람끼리는 매출 순.
    // 영업시간 모드는 reachedMs 가 전부 null 이라 자연히 매출 순이 된다.
    records.sort((a, b) => {
      const ar = a.reachedMs ?? Infinity;
      const br = b.reachedMs ?? Infinity;
      if (ar !== br) return ar - br;
      return b.score - a.score;
    });
    const rankings = records.map((r, idx) => ({
      peerId: r.peerId, nickname: r.nickname, rank: idx + 1, score: r.score,
    }));
    const totalPlayers = rankings.length;
    const winnerPeerId = rankings[0]?.peerId ?? null;

    const summaryFor = (peerId: string, score: number): Record<string, unknown> => ({
      gameId: 'ramen-shop',
      myPeerId: peerId,
      rank: rankings.find((r) => r.peerId === peerId)?.rank ?? totalPlayers,
      totalPlayers,
      rankings,
      myScore: score,
      mode: this.mode,
    });

    for (const r of records) {
      if (r.peerId === this.myPeerId) continue;
      this.results.set(r.peerId, {
        winner: winnerPeerId === null ? null : winnerPeerId === r.peerId ? 'me' : 'opponent',
        summary: summaryFor(r.peerId, r.score),
      });
      this.sendResult(r.peerId);
    }

    this.ctx.endGame({
      winner: winnerPeerId === null ? null : winnerPeerId === this.myPeerId ? 'me' : 'opponent',
      summary: summaryFor(this.myPeerId, this.earnings),
    });
  }

  // ============================================
  // 입력 — 냄비를 고르고, 토핑을 연타하고, 손님을 누른다
  // ============================================

  private onDown = (e: MouseEvent): void => {
    if (this.gameFinished || this.paused || this.isSpectator || !this.clockSynced) return;
    const rect = this.ctx.canvas.getBoundingClientRect();
    const { x, y } = this.renderer.screenToLogical(e.clientX - rect.left, e.clientY - rect.top);
    const hit = this.renderer.hitTest(x, y, this.pots.length, this.upgrades.seats);
    if (!hit) return;
    const gameTime = this.nowGameTime();
    if (hit.kind === 'pot') this.clickPot(hit.id, gameTime);
    else if (hit.kind === 'topping') this.clickTopping(hit.id, gameTime);
    else this.clickSeat(hit.id, gameTime);
  };

  private clickPot(idx: number, gameTime: number): void {
    const pot = this.pots[idx];
    if (!pot) return;
    const phase = potPhase(pot, gameTime, boilTimeMs(this.upgrades));

    if (phase === 'empty') {
      pot.startedGt = gameTime;
      pot.toppings = [];
      this.selectedPot = idx; // 끓이기 시작한 냄비를 바로 골라준다 — 한 번 덜 누르게
      sound.play('button_click');
      return;
    }
    if (phase === 'burnt') {
      this.resetPot(pot);
      if (this.selectedPot === idx) this.selectedPot = null;
      this.missedCount++;
      this.pushPotPopup(idx, t('버렸어요'), false);
      sound.play('button_click');
      return;
    }
    // 끓는 중/황금/퍼짐 — 고르기 토글
    this.selectedPot = this.selectedPot === idx ? null : idx;
    sound.play('button_click');
  }

  private clickTopping(id: ToppingId, gameTime: number): void {
    if (this.selectedPot === null) {
      this.toast(t('먼저 냄비를 고르세요'));
      return;
    }
    const pot = this.pots[this.selectedPot];
    if (!pot) return;
    const phase = potPhase(pot, gameTime, boilTimeMs(this.upgrades));
    if (!canTopPhase(phase)) {
      this.toast(phase === 'boiling' ? t('아직 안 끓었어요') : t('지금은 못 올려요'));
      return;
    }
    const at = pot.toppings.indexOf(id);
    if (at >= 0) {
      pot.toppings.splice(at, 1);
    } else {
      if (pot.toppings.length >= MAX_POT_TOPPINGS) {
        this.toast(t('더는 안 들어가요'));
        return;
      }
      pot.toppings.push(id);
    }
    sound.play('pop');
  }

  private clickSeat(seatIndex: number, gameTime: number): void {
    const cust = this.customers.find((c) => c.state === 'waiting' && c.seatIndex === seatIndex);
    if (!cust) return;
    if (this.selectedPot === null) {
      this.toast(t('먼저 낼 냄비를 고르세요'));
      return;
    }
    const potIdx = this.selectedPot;
    const pot = this.pots[potIdx];
    if (!pot) return;
    const phase = potPhase(pot, gameTime, boilTimeMs(this.upgrades));
    if (!canServePhase(phase)) {
      this.toast(phase === 'burnt' ? t('탄 라면은 못 팔아요') : t('아직 안 됐어요'));
      return;
    }
    if (!bowlMatchesOrder(pot, cust.order)) {
      this.toast(t('주문과 달라요'));
      return;
    }

    const remain = Math.max(0, cust.patienceMs - (gameTime - cust.seatedGt));
    const price = servePayment(cust.order, remain / cust.patienceMs, phase);
    this.earnings += price;
    this.servedCount++;
    cust.state = 'served';
    this.resetPot(pot);
    this.selectedPot = null; // 다 냈으니 손을 놓는다 — 토핑 바가 흐려져서 "끝"이 보인다
    this.pushPotPopup(potIdx, `+${price.toLocaleString()}`, true);
    if (phase === 'soggy') {
      const s = seatLayout(this.upgrades.seats)[seatIndex];
      if (s) this.popups.push({ x: s.x, y: s.y - 56, text: t('퍼진 면...'), good: false, start: performance.now() });
    }
    sound.play('goal');
    this.refreshUpgradeBar();
  }

  /** 화면 위 안내 한 줄을 잠깐 바꿔 쓰는 가벼운 토스트 (플랫폼 토스트는 판을 가린다) */
  private toast(text: string): void {
    this.toastText = text;
    this.toastUntil = performance.now() + 1400;
    sound.play('button_click');
  }
  private toastText = '';
  private toastUntil = 0;

  /** 지금 뭘 해야 하는지 한 줄 — 도움말 안 열고도 손이 가도록 */
  private computeHint(gameTime: number): string {
    if (this.gameFinished) return '';
    if (!this.clockSynced) return t('영업 준비 중...');
    if (performance.now() < this.toastUntil) return this.toastText;

    const boil = boilTimeMs(this.upgrades);
    const sel = this.selectedPot !== null ? this.pots[this.selectedPot] : undefined;
    if (!sel) {
      const hasCooked = this.pots.some((p) => canServePhase(potPhase(p, gameTime, boil)));
      if (hasCooked) return t('다 된 냄비를 눌러 고르세요');
      const hasEmpty = this.pots.some((p) => potPhase(p, gameTime, boil) === 'empty');
      if (hasEmpty) return t('빈 냄비를 눌러 라면을 끓이세요');
      return t('끓는 중이에요');
    }
    const phase = potPhase(sel, gameTime, boil);
    if (phase === 'boiling') return t('끓는 중 — 다 되면 재료를 올리세요');
    if (phase === 'burnt') return t('탄 냄비를 눌러 비우세요');
    if (phase === 'empty') return t('눌러서 라면을 끓이세요');
    const match = this.customers.some((c) => c.state === 'waiting' && bowlMatchesOrder(sel, c.order));
    return match ? t('초록 테두리 손님을 눌러 내주세요') : t('주문대로 재료를 올리세요');
  }

  private nowGameTime(): number {
    const clock = this.paused && this.pauseStart > 0 ? this.pauseStart : performance.now();
    return clock - this.startedAt;
  }

  private resetPot(pot: Pot): void {
    pot.startedGt = 0;
    pot.toppings = [];
  }

  private pushPotPopup(idx: number, text: string, good: boolean): void {
    const p = potLayout(this.pots.length)[idx];
    if (p) this.popups.push({ x: p.x, y: p.y - 40, text, good, start: performance.now() });
  }

  // ============================================
  // 업그레이드 바
  // ============================================

  private mountUpgradeBar(): void {
    const parent = this.ctx.canvas.parentElement;
    if (!parent) return;
    const bar = document.createElement('div');
    bar.className = 'ramen-bar';
    parent.appendChild(bar);
    this.upgradeBar = bar;
    bar.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.ramen-up-btn');
      if (!btn || btn.disabled) return;
      this.buyUpgrade(btn.dataset.kind as UpgradeKind);
    });
    this.buildUpgradeButtons();
  }

  private buildUpgradeButtons(): void {
    if (!this.upgradeBar) return;
    this.upgradeBar.innerHTML =
      this.upgradeBtnHTML('pots', t('냄비')) +
      this.upgradeBtnHTML('firepower', t('화력')) +
      this.upgradeBtnHTML('seats', t('좌석'));
    this.refreshUpgradeBar();
  }

  private upgradeBtnHTML(kind: UpgradeKind, label: string): string {
    return `<button class="ramen-up-btn" data-kind="${kind}">
      <span class="ramen-up-name">${label}</span>
      <span class="ramen-up-cost"></span>
    </button>`;
  }

  private refreshUpgradeBar(): void {
    if (!this.upgradeBar) return;
    const kinds: UpgradeKind[] = ['pots', 'firepower', 'seats'];
    for (const kind of kinds) {
      const btn = this.upgradeBar.querySelector<HTMLButtonElement>(`.ramen-up-btn[data-kind="${kind}"]`);
      if (!btn) continue;
      const cost = nextUpgradeCost(this.upgrades, kind);
      const costEl = btn.querySelector<HTMLSpanElement>('.ramen-up-cost');
      if (cost === null) {
        if (costEl) costEl.textContent = 'MAX';
        btn.disabled = true;
        btn.classList.add('maxed');
      } else {
        if (costEl) costEl.textContent = t('{0}원', cost.toLocaleString());
        btn.disabled = this.earnings < cost;
        btn.classList.remove('maxed');
      }
    }
  }

  private buyUpgrade(kind: UpgradeKind): void {
    const cost = nextUpgradeCost(this.upgrades, kind);
    if (cost === null || this.earnings < cost) return;
    this.earnings -= cost;
    if (kind === 'pots') {
      this.upgrades.pots = Math.min(MAX_POTS, this.upgrades.pots + 1);
      this.pots.push(emptyPot(this.pots.length));
    } else if (kind === 'seats') {
      this.upgrades.seats = Math.min(MAX_SEATS, this.upgrades.seats + 1);
    } else {
      this.upgrades.firepower = Math.min(FIREPOWER_MULT.length - 1, this.upgrades.firepower + 1);
    }
    sound.play('pop');
    this.refreshUpgradeBar();
  }
}

export function createRamenShopGame(): GameModule {
  return new RamenShopGame();
}
