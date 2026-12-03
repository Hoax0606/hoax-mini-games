/**
 * 루미큐브 — 호스트 authoritative
 *
 * 호스트가 덱을 섞어 나눠주고, 턴 순서와 커밋 판정을 전부 맡는다.
 * 게스트는 턴 중에 자기 화면에서 마음대로 타일을 옮기다가, 끝낼 때 **테이블 전체**를
 * 호스트에게 보낸다. 호스트가 규칙에 맞는지 보고 통과면 확정, 아니면 사유만 돌려준다
 * (화면은 게스트가 알아서 되돌린다).
 *
 * 턴 제한 시간이 지나면 호스트가 그 사람 턴을 "한 장 가져가기" 로 자동 종료한다.
 * 조작하던 건 커밋을 안 했으니 애초에 테이블에 반영된 적이 없다.
 */

import { t } from '../../core/i18n';
import type { Phrase } from '../../core/i18n';
import { randomStartIndex } from '../_shared/turnOrder';
import type { GameContext, GameMessage, GameModule, GameResult, Player } from '../types';
import {
  buildDeck, shuffle, validateCommit, normalizeSet, handPenalty, START_HAND,
  deriveSets, deriveGroups, placementError,
  type Placed, type Tile,
} from './rules';
import { RummikubRenderer } from './render';
import {
  encodeHello, decodeHello, encodeSync, decodeSync, encodeWork, decodeWork,
  encodeCommit, decodeCommit, encodeDraw, decodeDraw,
  encodeReject, decodeReject, encodeEnd, decodeEnd,
  type SyncPayload, type SyncPlayer,
} from './netSync';
import { sound } from '../../core/sound';

const HELLO_RETRY_MS = 1_500;
const END_DELAY_MS = 1_600;
/**
 * 바닥 중계 간격(ms). 타일 하나 옮길 때마다 보내면 끌어다 놓는 동안 수십 통이 된다.
 * 사람이 보기엔 0.2초면 충분히 "같이 보는" 느낌이고, 마지막 상태는 꼭 한 번 더 보낸다.
 */
const WORK_THROTTLE_MS = 200;

interface Seat {
  peerId: string;
  nickname: string;
  hand: Tile[];
  melded: boolean;
}

class RummikubModule implements GameModule {
  private ctx!: GameContext;
  private myPeerId = '';
  private isHost = false;
  private isSpectator = false;
  private destroyed = false;

  private renderer: RummikubRenderer | null = null;
  private rafId: number | null = null;

  /** 턴 제한 시간(초). 0 이면 무제한 */
  private turnLimitSec = 60;

  // --- 공개 상태 (게스트는 sync 로 통째 교체) ---
  private players: SyncPlayer[] = [];
  private turnPeerId: string | null = null;
  private board: Placed[] = [];
  private myHand: Tile[] = [];
  private poolLeft = 0;
  private turnDeadline = 0;
  // 받는 쪽 언어로 풀도록 키와 값만 담는다 (core/i18n 의 Phrase 주석 참고)
  private news: Phrase = '';

  // --- 바닥 중계 (턴 중인 사람 → 나머지) ---
  private workTimer: number | null = null;
  private pendingWork: Placed[] | null = null;
  private lastWorkAt = 0;

  private lastHelloAt = 0;
  private syncedOnce = false;

  // --- 호스트 전용 ---
  private seats: Seat[] = [];
  private pool: Tile[] = [];
  private turnIdx = 0;
  private gone = new Set<string>();
  /** 더미가 비었을 때 연속으로 넘긴 사람 수 — 전원이 넘기면 게임이 끝난다 */
  private passStreak = 0;
  private ended = false;

  start(ctx: GameContext): void {
    this.ctx = ctx;
    this.myPeerId = ctx.myPlayerId;
    this.isHost = ctx.role === 'host';
    this.isSpectator = ctx.isSpectator === true;
    this.turnLimitSec = parseTurnLimit(ctx.roomOptions['turnLimit']);

    this.renderer = new RummikubRenderer(ctx.canvas, {
      onCommit: (board) => this.submitCommit(board),
      onDraw: () => this.submitDraw(),
      onWorkChanged: (board) => this.queueWork(board),
    });
    sound.startBgm('menu');

    if (this.isHost) {
      const order = orderPlayersHostFirst(ctx.players.filter((p) => p.role === 'player'));
      const deck = shuffle(buildDeck());
      this.seats = order.map((p) => ({
        peerId: p.peerId,
        nickname: p.nickname,
        hand: deck.splice(0, START_HAND),
        melded: false,
      }));
      this.pool = deck;
      // 선은 매판 무작위. 자리 순서는 그대로라 도는 방향은 같다
      this.turnIdx = randomStartIndex(this.seats.length);
      this.turnPeerId = this.seats[this.turnIdx]?.peerId ?? null;
      this.news = '첫 등록은 30점 이상이어야 해요';
      this.armTurn();
      this.broadcast();
    } else {
      this.ctx.sendToPeer(encodeHello(this.myPeerId));
      this.lastHelloAt = performance.now();
    }

    this.rafId = requestAnimationFrame(this.loop);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.workTimer !== null) { clearTimeout(this.workTimer); this.workTimer = null; }
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.renderer?.destroy();
    this.renderer = null;
    sound.stopBgm();
  }

  private loop = (): void => {
    if (this.destroyed) return;
    const now = performance.now();

    if (!this.isHost && !this.syncedOnce && now - this.lastHelloAt > HELLO_RETRY_MS) {
      this.ctx.sendToPeer(encodeHello(this.myPeerId));
      this.lastHelloAt = now;
    }

    // 제한 시간이 끝나면 그 턴은 '한 장 가져가기' 로 닫는다 (고민하다 판이 멈추지 않게)
    if (this.isHost && !this.ended && this.turnDeadline > 0 && Date.now() >= this.turnDeadline) {
      const who = this.turnPeerId;
      if (who) { this.news = ['{0} 님 시간이 다 됐어요', this.nameOf(who)]; this.handleDraw(who); }
    }

    this.renderer?.render({
      players: this.players,
      turnPeerId: this.turnPeerId,
      board: this.board,
      myHand: this.myHand,
      poolLeft: this.poolLeft,
      turnDeadline: this.turnDeadline,
      news: this.news,
      myPeerId: this.myPeerId,
      isSpectator: this.isSpectator,
    });
    this.rafId = requestAnimationFrame(this.loop);
  };

  // ============================================
  // 입력
  // ============================================

  private isMyTurn(): boolean {
    return !this.isSpectator && this.turnPeerId === this.myPeerId;
  }

  private submitCommit(board: Placed[]): void {
    if (!this.isMyTurn()) return;
    if (this.isHost) this.handleCommit(this.myPeerId, board);
    else this.ctx.sendToPeer(encodeCommit(this.myPeerId, board));
  }

  /**
   * 바닥이 바뀌었다 — 솎아내서 중계한다.
   * 마지막 상태를 놓치면 남 화면에 옛 모습이 남으니 꼬리(trailing)는 반드시 보낸다.
   */
  private queueWork(board: Placed[]): void {
    if (this.ended || !this.isMyTurn()) return;
    this.pendingWork = board;
    if (this.workTimer !== null) return; // 이미 예약됨 — 그때 최신 걸로 나간다
    const wait = Math.max(0, WORK_THROTTLE_MS - (performance.now() - this.lastWorkAt));
    this.workTimer = window.setTimeout(() => {
      this.workTimer = null;
      const t = this.pendingWork;
      this.pendingWork = null;
      if (!t || this.destroyed || this.ended) return;
      this.lastWorkAt = performance.now();
      this.pushWork(this.myPeerId, t);
    }, wait);
  }

  /** 호스트면 나머지 전원에게, 게스트면 호스트에게 (호스트가 다시 뿌린다) */
  private pushWork(from: string, board: Placed[]): void {
    if (this.destroyed || !this.ctx) return;
    if (this.isHost) {
      for (const p of this.ctx.players) {
        if (p.peerId === from) continue;
        this.ctx.sendToPeer(encodeWork(from, board), { target: p.peerId });
      }
    } else {
      this.ctx.sendToPeer(encodeWork(from, board));
    }
  }

  private submitDraw(): void {
    if (!this.isMyTurn()) return;
    if (this.isHost) this.handleDraw(this.myPeerId);
    else this.ctx.sendToPeer(encodeDraw(this.myPeerId));
  }

  // ============================================
  // 호스트 — 판정
  // ============================================

  private nameOf(peerId: string): string {
    return this.seats.find((s) => s.peerId === peerId)?.nickname ?? '';
  }

  private armTurn(): void {
    this.turnDeadline = this.turnLimitSec > 0 ? Date.now() + this.turnLimitSec * 1000 : 0;
  }

  /** 퇴짜 — 나한테면 바로 띄우고, 게스트면 사유만 돌려준다 */
  private reject(to: string, reason: Phrase): void {
    if (to === this.myPeerId) this.renderer?.showReject(reason);
    else this.ctx.sendToPeer(encodeReject(reason), { target: to });
  }

  private handleCommit(from: string, proposed: Placed[]): void {
    if (this.ended || this.turnPeerId !== from) return;
    const seat = this.seats.find((s) => s.peerId === from);
    if (!seat) return;

    // 보내온 타일의 **얼굴은 믿지 않는다**. id 만 받아서 내가 가진 실물로 바꿔 끼운다.
    // 바닥에 있던 것 + 보낸 사람 손패 말고는 존재할 수 없는 id 다.
    const known = new Map<number, Tile>();
    for (const p of this.board) known.set(p.tile.id, p.tile);
    for (const t of seat.hand) known.set(t.id, t);
    const next: Placed[] = [];
    for (const raw of proposed) {
      const tile = raw && raw.tile ? known.get(raw.tile.id) : undefined;
      if (!tile) { this.reject(from, '내 것이 아닌 타일이 올라갔어요'); return; }
      next.push({ tile, row: raw.row, col: raw.col });
    }
    const placeErr = placementError(next);
    if (placeErr) { this.reject(from, placeErr); return; }

    const verdict = validateCommit(deriveSets(this.board), deriveSets(next), seat.hand, !seat.melded);
    if (!verdict.ok) { this.reject(from, verdict.reason); return; }

    // 통과 — 손패에서 빼고, 조합 안 순서만 보기 좋게 다시 깔아 **같은 칸에** 내려놓는다.
    // 자리를 건드리지 않는 게 중요하다. 확정할 때마다 판이 재배치되면
    // 다음 사람이 보던 그림이 통째로 바뀌어 버린다.
    const used = new Set(verdict.usedTileIds);
    seat.hand = seat.hand.filter((t) => !used.has(t.id));
    seat.melded = true;
    this.board = deriveGroups(next).flatMap((g) => {
      const head = g[0]!;
      return normalizeSet(g.map((p) => p.tile))
        .map((tile, i) => ({ tile, row: head.row, col: head.col + i }));
    });
    this.passStreak = 0;
    sound.play('pop');

    if (seat.hand.length === 0) { this.finish(seat.peerId); return; }
    this.news = ['{0} 님이 {1}장 냈어요', seat.nickname, used.size];
    this.nextTurn();
  }

  private handleDraw(from: string): void {
    if (this.ended || this.turnPeerId !== from) return;
    const seat = this.seats.find((s) => s.peerId === from);
    if (!seat) return;

    const drawn = this.pool.pop();
    if (drawn) {
      seat.hand.push(drawn);
      this.news = ['{0} 님이 한 장 가져갔어요', seat.nickname];
      this.passStreak = 0;
    } else {
      // 더미가 비었으면 그냥 넘긴다. 전원이 연달아 넘기면 더 진행할 수 없다
      this.news = ['{0} 님이 넘겼어요 (더미 없음)', seat.nickname];
      this.passStreak += 1;
      if (this.passStreak >= this.activeSeats().length) { this.finish(null); return; }
    }
    this.nextTurn();
  }

  private activeSeats(): Seat[] {
    return this.seats.filter((s) => !this.gone.has(s.peerId));
  }

  private nextTurn(): void {
    const alive = this.activeSeats();
    if (alive.length === 0) { this.finish(null); return; }
    for (let step = 1; step <= this.seats.length; step++) {
      const i = (this.turnIdx + step) % this.seats.length;
      const s = this.seats[i]!;
      if (this.gone.has(s.peerId)) continue;
      this.turnIdx = i;
      this.turnPeerId = s.peerId;
      this.armTurn();
      this.broadcast();
      return;
    }
    this.finish(null);
  }

  /**
   * 사람마다 다른 sync. 손패는 받는 사람 것만 실물로 넣는다.
   * 관전자는 신 시점이라 전원 손패를 볼 수 있어야 하지만, 여기선 테이블만 보여준다
   * (손패까지 실시간으로 다 보내면 남의 턴 내내 큰 payload 가 오간다).
   */
  private syncFor(peerId: string): SyncPayload {
    const seat = this.seats.find((s) => s.peerId === peerId);
    return {
      players: this.seats.map((s) => ({
        peerId: s.peerId,
        nickname: s.nickname,
        handCount: s.hand.length,
        melded: s.melded,
        gone: this.gone.has(s.peerId),
      })),
      turnPeerId: this.turnPeerId,
      board: this.board,
      myHand: seat?.hand ?? [],
      poolLeft: this.pool.length,
      turnDeadline: this.turnDeadline,
      news: this.news,
    };
  }

  private broadcast(): void {
    if (this.destroyed || !this.ctx) return;
    for (const p of this.ctx.players) {
      const payload = this.syncFor(p.peerId);
      if (p.peerId === this.myPeerId) this.applySync(payload);
      else this.ctx.sendToPeer(encodeSync(payload), { target: p.peerId });
    }
  }

  private finish(winnerId: string | null): void {
    if (this.ended) return;
    this.ended = true;
    this.turnPeerId = null;
    this.turnDeadline = 0;
    this.news = winnerId ? ['{0} 님이 손패를 다 냈어요!', this.nameOf(winnerId)] : '더 낼 수 있는 사람이 없어요';
    this.broadcast();

    // 순위 — 남은 타일 벌점이 적은 순. 다 낸 사람은 0점이라 자동으로 1등
    const ranked = [...this.seats]
      .map((s) => ({ seat: s, penalty: handPenalty(s.hand) }))
      .sort((a, b) => a.penalty - b.penalty);
    const rankings = ranked.map((r, i) => ({
      peerId: r.seat.peerId,
      nickname: r.seat.nickname,
      rank: i + 1,
      left: r.seat.hand.length,
      penalty: r.penalty,
    }));

    const resultFor = (peerId: string): GameResult => {
      const mine = rankings.find((r) => r.peerId === peerId);
      return {
        winner: mine ? (mine.rank === 1 ? 'me' : 'opponent') : null,
        summary: {
          gameId: 'rummikub',
          myPeerId: peerId,
          rank: mine?.rank ?? 0,
          totalPlayers: rankings.length,
          myLeft: mine?.left ?? 0,
          myPenalty: mine?.penalty ?? 0,
          rankings,
        },
      };
    };

    window.setTimeout(() => {
      if (this.destroyed) return;
      for (const p of this.ctx.players) {
        if (p.peerId === this.myPeerId) continue;
        this.ctx.sendToPeer(encodeEnd(resultFor(p.peerId)), { target: p.peerId });
      }
      this.ctx.endGame(resultFor(this.myPeerId));
    }, END_DELAY_MS);
  }

  // ============================================
  // 수신
  // ============================================

  private applySync(s: SyncPayload): void {
    this.players = s.players;
    this.turnPeerId = s.turnPeerId;
    this.board = s.board;
    this.myHand = s.myHand;
    this.poolLeft = s.poolLeft;
    this.turnDeadline = s.turnDeadline;
    this.news = s.news;
    this.syncedOnce = true;
    this.renderer?.onNewState(s.turnPeerId === this.myPeerId);
  }

  onPeerMessage(msg: GameMessage): void {
    if (this.destroyed) return;

    if (this.isHost) {
      const hello = decodeHello(msg);
      if (hello) { this.broadcast(); return; }
      const c = decodeCommit(msg);
      if (c) { this.handleCommit(c.from, c.board); return; }
      const d = decodeDraw(msg);
      if (d) { this.handleDraw(d.from); return; }
      const w = decodeWork(msg);
      if (w) {
        // 지금 차례인 사람 것만 받는다. 검증은 안 한다 — 어차피 확정은 commit 이다
        if (w.from !== this.turnPeerId) return;
        this.renderer?.applyPreview(w.board);
        this.pushWork(w.from, w.board); // 나머지에게 중계
        return;
      }
      return;
    }

    const sync = decodeSync(msg);
    if (sync) { this.applySync(sync); return; }
    const w = decodeWork(msg);
    if (w) { if (w.from !== this.myPeerId) this.renderer?.applyPreview(w.board); return; }
    const reject = decodeReject(msg);
    if (reject) { this.renderer?.showReject(reject); return; }
    const end = decodeEnd(msg);
    if (end) { this.ctx.endGame(end); return; }
  }

  onPeerLeft(peerId: string): void {
    if (!this.isHost || this.ended) return;
    this.gone.add(peerId);
    const seat = this.seats.find((s) => s.peerId === peerId);
    if (seat) {
      // 나간 사람 손패는 더미로 돌려보낸다 — 안 그러면 그 타일들이 영영 사라진다
      this.pool.push(...seat.hand);
      this.pool = shuffle(this.pool);
      seat.hand = [];
      this.news = ['{0} 님이 나갔어요', seat.nickname];
    }
    if (this.activeSeats().length === 0) { this.finish(null); return; }
    if (this.turnPeerId === peerId) this.nextTurn();
    else this.broadcast();
  }
}

/** 방 옵션의 턴 제한 시간(초). '0' = 무제한 */
function parseTurnLimit(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 60;
}

/** 좌석 순서 = 호스트 먼저, 나머지는 들어온 순서 */
function orderPlayersHostFirst(players: Player[]): Player[] {
  const host = players.filter((p) => p.isHost);
  const rest = players.filter((p) => !p.isHost);
  return [...host, ...rest];
}

export function createRummikub(): GameModule {
  return new RummikubModule();
}
