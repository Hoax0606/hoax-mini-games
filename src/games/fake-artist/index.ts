/**
 * 가짜 화가 GameModule — 조립 (호스트 authoritative).
 *
 * 라이어 게임 엔진 이식(역할 비밀배분/투표/추측/점수/봇/이탈) + draw-quiz 입력·공유캔버스.
 * 흐름: 역할배분 → draw(턴제 한 획씩, laps 바퀴) → vote(마피아 지목) → (지목=마피아면)guess → result → 다음 라운드.
 *
 * 비밀(역할/제시어/마피아/투표)은 sync 에 안 담고 fa:role 로 각 peer 에게만.
 * 그림은 공유 — 호스트가 authoritative 로 strokes 에 쌓고 fa:sync 로 전파(턴제라 스트로크당 sync 로 충분).
 */

import { t, answerForms } from '../../core/i18n';
import { randomStartIndex } from '../_shared/turnOrder';
import type { GameModule, GameContext, GameMessage, GameResult, Player } from '../types';
import { sound } from '../../core/sound';
import { pickRound } from '../liar-game/words';
import {
  createInitialGame, resetForRound, currentDrawer, isDrawingDone, removePlayer,
  tallyVotes, scoreRound, finalRanking, colorFor, isDummy,
  DRAW_LAPS_DEFAULT,
  type FakeArtistGame, type StrokeData, type Role,
} from './rules';
import {
  encodeHello, decodeHello, encodeSync, decodeSync,
  encodeRole, decodeRole, encodeStroke, decodeStroke,
  encodeVote, decodeVote, encodeGuess, decodeGuess,
  encodeEnd, decodeEnd,
  type RolePayload,
} from './netSync';
import { FakeArtistRenderer, PEN_WIDTH, type FaRenderState } from './render';
import { bindDrag } from '../_shared/dragInput';

const DRAW_TURN_MS = 30_000;
const VOTE_TIMEOUT_MS = 30_000;
const GUESS_TIMEOUT_MS = 30_000;
const RESULT_DELAY_MS = 6_000;
/** 이보다 적게 남으면 끝낸다 — 둘이면 서로만 찍을 수 있어서 투표가 안 된다 */
const MIN_TO_CONTINUE = 3;
const END_DELAY_MS = 1_500;
const DUMMY_DELAY_MS = 1_100;
const ACTION_RESEND_MS = 2_500;

class FakeArtistModule implements GameModule {
  private ctx!: GameContext;
  private renderer!: FakeArtistRenderer;
  private myPeerId = '';
  private isHost = false;
  private isSpectator = false;
  private laps = DRAW_LAPS_DEFAULT;

  // 공개 상태
  private game!: FakeArtistGame;

  // 로컬 상태 (모든 클라)
  private myRole: RolePayload | null = null;
  private myRoleRound = -1;
  private liveStroke: StrokeData | null = null;
  private isDrawingStroke = false;
  /** 이번 drawIndex 에 내가 이미 획을 냈으면 잠금 */
  private mySentDrawIndex = -1;
  private mySentStroke: StrokeData | null = null;
  private iVoted = false;
  private myVoteRound = -1;
  private myVoteTarget: string | null = null;
  private iGuessed = false;
  private myGuess = '';
  private hostPeerId = '';
  private lastHelloAt = 0;
  private lastActionResendAt = 0;

  // 호스트 전용 비밀
  /** 선 출발점 (게임당 한 번 무작위). -1 = 아직 안 정함 */
  private firstDrawerBase = -1;
  private realWord = '';
  private fakePeerId = '';
  private hostVotes: Record<string, string> = {};
  private usedWords = new Set<string>();
  private fakeBag: string[] = [];
  private resolved = false;
  private phaseDeadline = 0;
  private endScheduled = false;

  // 표시 타이머 (로컬)
  private displayDeadline = 0;
  private lastPhaseKey = '';
  private rafId: number | null = null;
  private dummyTimer: number | null = null;
  private destroyed = false;
  private ended = false;
  private paused = false;
  private pauseStart = 0;
  /** 커서 재계산 캐시 키 (매 프레임 data URI 만들지 않으려고) */
  private cursorKey = '';

  start(ctx: GameContext): void {
    this.ctx = ctx;
    this.myPeerId = ctx.myPlayerId;
    this.isHost = ctx.role === 'host';
    this.isSpectator = ctx.isSpectator === true;
    this.hostPeerId = ctx.players.find((p) => p.isHost)?.peerId ?? '';
    this.laps = Math.max(1, Math.min(3, Number(ctx.roomOptions['laps'] ?? DRAW_LAPS_DEFAULT)));

    this.renderer = new FakeArtistRenderer(ctx.canvas, {
      onVote: (t) => this.doVote(t),
      onGuess: (w) => this.doGuess(w),
    });
    this.attachDrawInput();
    ctx.canvas.style.cursor = 'default'; // 첫 프레임 전까지 cursor:none 이 보이지 않게
    sound.startBgm('apple-game');

    const players = orderPlayersHostFirst(ctx.players.filter((p) => p.role === 'player'))
      .map((p) => ({ peerId: p.peerId, nickname: p.nickname }));
    this.game = createInitialGame(players.length ? players : [{ peerId: this.myPeerId, nickname: ctx.myNickname ?? t('나') }], this.laps);

    if (this.isHost) {
      this.startRoundAsHost();
    } else {
      this.ctx.sendToPeer(encodeHello(this.myPeerId));
      this.lastHelloAt = performance.now();
    }
    this.rafId = requestAnimationFrame(this.loop);
  }

  onPeerMessage(msg: GameMessage): void {
    if (this.destroyed) return;

    const hello = decodeHello(msg);
    if (hello) {
      if (this.isHost) { this.sendStateTo(hello.peerId); }
      return;
    }
    const sync = decodeSync(msg);
    if (sync) {
      if (!this.isHost) {
        // 새 라운드 — 지난 라운드의 획·투표·추측 잠금을 푼다 (추측이 안 풀려 두 번째 가짜 화가가 못 맞히던 문제)
        if (sync.round !== this.game.round) this.resetLocalRoundFlags();
        this.game = sync;
        if (this.myRoleRound !== sync.round) this.myRole = null; // stale → 재요청
        this.render();
      }
      return;
    }
    const role = decodeRole(msg);
    if (role) {
      if (!this.isHost) { this.myRole = role; this.myRoleRound = role.round; this.render(); }
      return;
    }
    const end = decodeEnd(msg);
    if (end) { if (!this.isHost) this.scheduleEndLocal(end); return; }

    if (this.isHost) {
      const stroke = decodeStroke(msg);
      if (stroke) { this.handleStroke(stroke.from, stroke.stroke); return; }
      const vote = decodeVote(msg);
      if (vote) { this.handleVote(vote.from, vote.target); return; }
      const guess = decodeGuess(msg);
      if (guess) { this.handleGuess(guess.from, guess.word); return; }
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.ended = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.dummyTimer !== null) window.clearTimeout(this.dummyTimer);
    this.detachDrawInput();
    this.renderer?.destroy();
    sound.stopBgm();
  }

  /** 타이머 기준 시각. 멈춰 있는 동안엔 멈춘 시각에 고정된다 —
   *  정지 중에 새로 시작한 차례가 재개 보정을 한 번 더 받아 시간이 늘어나지 않게. */
  private clock(): number {
    return this.paused && this.pauseStart > 0 ? this.pauseStart : performance.now();
  }

  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) this.pauseStart = performance.now();
    else if (this.pauseStart > 0) {
      const delta = performance.now() - this.pauseStart;
      this.phaseDeadline += delta;
      if (this.displayDeadline > 0) this.displayDeadline += delta;
      this.pauseStart = 0;
    }
  }

  onPeerLeft(peerId: string): void {
    if (!this.isHost || this.destroyed || this.ended) return;
    if (!this.game.players.some((p) => p.peerId === peerId)) return;
    const phase = this.game.phase;
    const wasFake = peerId === this.fakePeerId;
    // 이미 잡혀서 추측만 남은 가짜 화가가 나갔다 → 못 맞힌 걸로. 이름이 결과에 뜨도록 명단에서 빼기 전에
    if (phase === 'guess' && wasFake) this.resolveRound(false, null);

    const wasDrawing = phase === 'draw' && currentDrawer(this.game) === peerId;
    removePlayer(this.game, peerId);
    delete this.hostVotes[peerId];
    this.fakeBag = this.fakeBag.filter((id) => id !== peerId);
    if (this.game.players.length < MIN_TO_CONTINUE) { this.finishAsHost(); return; }

    // 가짜 화가가 없으면 남은 사람끼리 그리고 투표할 게 없다 → 이번 라운드는 점수 없이 넘긴다
    if (wasFake && (phase === 'draw' || phase === 'vote')) { this.resolveRound(null, null); return; }
    if (wasDrawing) { this.startDrawTurnOrVote(); return; }
    this.sync();
    if (phase === 'vote') this.maybeTallyVotes();
  }

  // ============================================
  // 루프
  // ============================================
  private loop = (): void => {
    this.rafId = requestAnimationFrame(this.loop);
    if (this.destroyed) return;
    const now = performance.now();

    if (this.isHost && !this.paused && !this.ended && this.phaseDeadline > 0 && now > this.phaseDeadline) {
      this.phaseDeadline = 0;
      this.onPhaseTimeout();
    }

    // 게스트: 역할 못 받았으면 hello 재전송
    if (!this.isHost && !this.isSpectator && this.myRole === null && now - this.lastHelloAt > 2000) {
      this.lastHelloAt = now;
      this.ctx.sendToPeer(encodeHello(this.myPeerId));
    }

    // 게스트: 내 입력(획/투표/추측) 유실 대비 재전송 (같은 상황 유지 중이면, 멱등)
    if (!this.isHost && !this.isSpectator && this.game && now - this.lastActionResendAt > ACTION_RESEND_MS) {
      const g = this.game;
      let resent = true;
      if (g.phase === 'draw' && currentDrawer(g) === this.myPeerId
          && this.mySentDrawIndex === g.drawIndex && this.mySentStroke) {
        this.ctx.sendToPeer(encodeStroke(this.myPeerId, this.mySentStroke), { target: this.hostPeerId });
      } else if (g.phase === 'vote' && this.iVoted && this.myVoteRound === g.round && this.myVoteTarget) {
        this.ctx.sendToPeer(encodeVote(this.myPeerId, this.myVoteTarget), { target: this.hostPeerId });
      } else if (g.phase === 'guess' && this.iGuessed) {
        this.ctx.sendToPeer(encodeGuess(this.myPeerId, this.myGuess), { target: this.hostPeerId });
      } else {
        resent = false;
      }
      if (resent) this.lastActionResendAt = now;
    }

    // 표시 타이머
    if (this.game) {
      const g = this.game;
      const phaseKey = `${g.phase}:${g.round}:${g.drawIndex}:${currentDrawer(g)}`; // 누가 나가면 번호는 같은데 사람이 바뀐다
      if (phaseKey !== this.lastPhaseKey) {
        this.lastPhaseKey = phaseKey;
        // 내 차례가 지났으면 획 잠금을 푼다 — 누가 나가면 번호가 당겨져 다음 내 차례와 겹칠 수 있다
        if (g.phase !== 'draw' || currentDrawer(g) !== this.myPeerId) this.mySentDrawIndex = -1;
        const dur = g.phase === 'draw' ? DRAW_TURN_MS : g.phase === 'vote' ? VOTE_TIMEOUT_MS
          : g.phase === 'guess' ? GUESS_TIMEOUT_MS : 0;
        this.displayDeadline = dur > 0 ? (this.isHost ? this.phaseDeadline : this.clock() + (g.remainMs ?? dur)) : 0;
      }
      const renderNow = this.paused && this.pauseStart > 0 ? this.pauseStart : now;
      const remainMs = this.displayDeadline > 0 ? Math.max(0, this.displayDeadline - renderNow) : 0;
      this.render(remainMs);
    }
  };

  private onPhaseTimeout(): void {
    switch (this.game.phase) {
      case 'draw': this.skipDrawTurn(); break;
      case 'vote': this.maybeTallyVotes(true); break;
      case 'guess': this.resolveRound(false, null); break;
      case 'result':
        if (this.game.round >= this.game.totalRounds) this.finishAsHost();
        else { this.game.round += 1; this.startRoundAsHost(); }
        break;
    }
  }

  // ============================================
  // 렌더
  // ============================================
  private render(remainMs = 0): void {
    if (!this.game) return;
    const rs: FaRenderState = {
      game: this.game,
      myPeerId: this.myPeerId,
      isSpectator: this.isSpectator,
      myRole: this.myRole,
      liveStroke: this.liveStroke,
      remainMs,
      iVoted: this.iVoted && this.myVoteRound === this.game.round,
      iGuessed: this.iGuessed,
    };
    try { this.renderer.render(rs); } catch (err) { console.error('[fake-artist] render 실패', err); }
    this.updateCanvasCursor();
  }

  /**
   * 캔버스 커서.
   * 공용 `.game-canvas` 가 에어하키 때문에 `cursor:none` 이라, 안 덮어쓰면 그림판 위에서 마우스가 통째로 사라진다.
   * 내 차례엔 내 펜 색 동그라미(실제 획 굵기와 같은 크기), 그 외엔 기본 화살표.
   */
  private updateCanvasCursor(): void {
    const canvas = this.ctx?.canvas;
    if (!canvas) return;
    const drawing = this.amDrawer();
    const scale = this.renderer.getScale();
    const key = drawing ? `pen:${this.myColor()}:${Math.round(scale * 20)}` : 'idle';
    if (key === this.cursorKey) return;
    this.cursorKey = key;

    if (!drawing) { canvas.style.cursor = 'default'; return; }
    const color = this.myColor();
    const d = Math.max(9, PEN_WIDTH * scale);
    const size = Math.min(60, Math.round(d) + 8);
    const c = size / 2;
    const r = Math.max(3, d / 2);
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}'>`
      + `<circle cx='${c}' cy='${c}' r='${r}' fill='${color}' fill-opacity='.28' stroke='${color}' stroke-width='1.8'/>`
      + `<circle cx='${c}' cy='${c}' r='${r + 1.4}' fill='none' stroke='#fff' stroke-opacity='.85' stroke-width='1.2'/></svg>`;
    canvas.style.cursor = `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${c} ${c}, crosshair`;
  }

  private sync(): void {
    if (this.isHost) this.ctx.sendToPeer(encodeSync(this.gameWithRemain()));
  }

  // ============================================
  // 그리기 입력 (draw-quiz 패턴)
  // ============================================
  /** 드래그 입력 해제 함수 */
  private unbindDrag: (() => void) | null = null;

  private attachDrawInput(): void {
    this.unbindDrag = bindDrag(this.ctx.canvas, { down: this.onDrawDown, move: this.onDrawMove, up: this.onDrawUp,
      cancel: () => { this.isDrawingStroke = false; this.liveStroke = null; } });
  }
  private detachDrawInput(): void {
    this.unbindDrag?.();
    this.unbindDrag = null;
    // 공용 CSS(cursor:none)로 복귀 — 다음 게임에 안 새게
    if (this.ctx?.canvas) this.ctx.canvas.style.cursor = '';
  }

  private amDrawer(): boolean {
    return !this.isSpectator && this.game.phase === 'draw'
      && currentDrawer(this.game) === this.myPeerId
      && this.mySentDrawIndex !== this.game.drawIndex; // 이번 획 아직 안 냄
  }

  private myColor(): string {
    return this.myRole?.color ?? this.game.colors[this.myPeerId] ?? colorFor(0);
  }

  private onDrawDown = (e: MouseEvent): void => {
    if (this.paused || !this.amDrawer()) return;
    const rect = this.ctx.canvas.getBoundingClientRect();
    const { x, y } = this.renderer.screenToLogical(e.clientX - rect.left, e.clientY - rect.top);
    if (!this.renderer.isInPaper(x, y)) return;
    this.isDrawingStroke = true;
    this.liveStroke = { points: [{ x, y }], color: this.myColor(), width: PEN_WIDTH, tool: 'pen', shape: 'free' };
  };
  private onDrawMove = (e: MouseEvent): void => {
    if (!this.isDrawingStroke || !this.liveStroke) return;
    const rect = this.ctx.canvas.getBoundingClientRect();
    const { x, y } = this.renderer.screenToLogical(e.clientX - rect.left, e.clientY - rect.top);
    this.liveStroke.points.push({ x, y });
  };
  private onDrawUp = (): void => {
    if (!this.isDrawingStroke || !this.liveStroke) return;
    this.isDrawingStroke = false;
    const stroke = this.liveStroke;
    this.liveStroke = null;
    // 한 번에 한 획뿐이라 콕 찍힌 건 버린다 — 실수로 화면을 건드려 차례가 날아가지 않게
    if (stroke.points.length < 2) return;
    this.submitStroke(stroke);
  };

  private submitStroke(stroke: StrokeData): void {
    // 이번 턴 잠금
    this.mySentDrawIndex = this.game.drawIndex;
    this.mySentStroke = stroke;
    if (this.isHost) {
      this.handleStroke(this.myPeerId, stroke); // 호스트 authoritative (push+advance+sync)
    } else {
      this.game.strokes.push(stroke);            // 낙관적 표시 (곧 sync 로 확정)
      this.ctx.sendToPeer(encodeStroke(this.myPeerId, stroke), { target: this.hostPeerId });
      this.render();
    }
  }

  // ============================================
  // 호스트: 라운드/드로우
  // ============================================
  private startRoundAsHost(): void {
    this.fakePeerId = this.nextFake();
    const { category, keyword } = pickRound(this.usedWords);
    this.usedWords.add(keyword);
    this.realWord = keyword;

    const n = this.game.players.length;
    // 선 출발점은 게임당 한 번 무작위 — 매판 방장이 먼저 그리면 재미가 없다
    if (this.firstDrawerBase < 0) this.firstDrawerBase = randomStartIndex(n);
    const startIdx = (this.firstDrawerBase + this.game.round - 1) % n;
    const ids = this.game.players.map((p) => p.peerId);
    const order = [...ids.slice(startIdx), ...ids.slice(0, startIdx)];
    resetForRound(this.game, category, order);

    this.hostVotes = {};
    this.resolved = false;
    this.resetLocalRoundFlags();

    // 관전자는 신 시점 — 제시어와 가짜 화가를 알고 본다.
    // 모르고 보면 그림만 늘어나는 화면이라 구경할 게 없다.
    this.ctx.publishSpectatorInfo([
      { label: t('주제'), value: category },
      { label: t('제시어'), value: keyword },
      { label: t('가짜 화가'), value: this.game.players.find((p) => p.peerId === this.fakePeerId)?.nickname ?? '', hot: true },
    ]);

    for (const p of this.game.players) {
      if (p.peerId === this.myPeerId) { this.myRole = this.roleFor(p.peerId); this.myRoleRound = this.game.round; }
      else if (!isDummy(p.peerId)) this.ctx.sendToPeer(encodeRole(this.roleFor(p.peerId)), { target: p.peerId });
    }
    this.phaseDeadline = this.clock() + DRAW_TURN_MS;
    this.sync();
    this.render();
    sound.play('pop');
    this.scheduleDummies();
  }

  private resetLocalRoundFlags(): void {
    this.mySentDrawIndex = -1;
    this.mySentStroke = null;
    this.iVoted = false;
    this.myVoteTarget = null;
    this.iGuessed = false;
    this.myGuess = '';
  }

  private roleFor(peerId: string): RolePayload {
    const role: Role = peerId === this.fakePeerId ? 'fake' : 'citizen';
    return {
      role,
      word: role === 'fake' ? '' : this.realWord,
      category: this.game.category,
      color: this.game.colors[peerId] ?? colorFor(0),
      round: this.game.round,
    };
  }

  /** 공정 마피아 로테이션 봉투 — 비면 전원 셔플로 재충전. 5라운드 동안 모두 한 번씩. */
  private nextFake(): string {
    if (this.fakeBag.length === 0) {
      this.fakeBag = this.game.players.map((p) => p.peerId);
      for (let i = this.fakeBag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [this.fakeBag[i], this.fakeBag[j]] = [this.fakeBag[j]!, this.fakeBag[i]!];
      }
    }
    return this.fakeBag.shift()!;
  }

  private handleStroke(from: string, stroke: StrokeData): void {
    if (this.game.phase !== 'draw' || this.ended) return;
    if (from !== currentDrawer(this.game)) return;
    // 색 강제(치팅 방지) + 펜/free 고정 + 점 개수 방어
    const safe: StrokeData = {
      points: stroke.points.slice(0, 4000),
      color: this.game.colors[from] ?? colorFor(0),
      width: PEN_WIDTH, tool: 'pen', shape: 'free',
    };
    this.game.strokes.push(safe);
    this.afterDrawTurn();
  }

  /** 시간 초과/이탈 — 이번 드로어 스킵(획 없이 진행) */
  private skipDrawTurn(): void {
    if (this.game.phase !== 'draw') return;
    this.afterDrawTurn();
  }

  private afterDrawTurn(): void {
    this.game.drawIndex += 1;
    this.startDrawTurnOrVote();
  }

  /** drawIndex 가 가리키는 차례를 시작한다. 모든 바퀴가 끝났으면 투표로. */
  private startDrawTurnOrVote(): void {
    if (isDrawingDone(this.game)) {
      this.game.phase = 'vote';
      this.hostVotes = {};
      this.phaseDeadline = this.clock() + VOTE_TIMEOUT_MS;
    } else {
      this.phaseDeadline = this.clock() + DRAW_TURN_MS;
    }
    this.sync();
    this.render();
    this.scheduleDummies();
  }

  // ============================================
  // 투표 / 추측 / 결과
  // ============================================
  private handleVote(from: string, target: string): void {
    if (this.game.phase !== 'vote') return;
    if (from === target) return;
    if (!this.game.players.some((p) => p.peerId === from)) return;
    this.hostVotes[from] = target;
    this.maybeTallyVotes();
  }

  private maybeTallyVotes(force = false): void {
    if (this.game.phase !== 'vote') return;
    const allVoted = this.game.players.every((p) => p.peerId in this.hostVotes || isDummy(p.peerId));
    if (!force && !allVoted) return;
    // 더미 미투표분 랜덤 채움
    for (const p of this.game.players) {
      if (isDummy(p.peerId) && !(p.peerId in this.hostVotes)) {
        const others = this.game.players.map((x) => x.peerId).filter((x) => x !== p.peerId);
        this.hostVotes[p.peerId] = pick(others);
      }
    }
    // 나간 사람을 찍은 표는 무효 — 다시 찍을 수는 없지만 엉뚱한 지목이 되지는 않게
    const accused = tallyVotes(Object.fromEntries(
      Object.entries(this.hostVotes).filter(([, target]) => this.game.players.some((p) => p.peerId === target)),
    ));
    this.game.accusedPeerId = accused;
    if (accused === this.fakePeerId) {
      // 마피아 잡힘 → 제시어 맞히기 기회
      this.game.phase = 'guess';
      this.phaseDeadline = this.clock() + GUESS_TIMEOUT_MS;
      this.sync();
      this.render();
      this.scheduleDummies();
    } else {
      this.resolveRound(true, null); // 못 잡음 → 마피아 승
    }
  }

  private handleGuess(from: string, word: string): void {
    if (this.game.phase !== 'guess' || from !== this.fakePeerId) return;
    // 일본어로 보는 사람은 일본어로 친다 — 두 언어 다 받는다
    const correct = answerForms(this.realWord).some((a) => norm(a) === norm(word));
    this.resolveRound(correct, word);
  }

  /** @param fakeWon null = 무효 (가짜 화가가 나감) — 점수 없음 */
  private resolveRound(fakeWon: boolean | null, guess: string | null): void {
    if (this.resolved) return;
    this.resolved = true;
    this.game.phase = 'result';
    this.game.revealedFakePeerId = this.fakePeerId;
    this.game.fakeWon = fakeWon;
    this.game.fakeGuess = guess;
    this.game.revealedWord = this.realWord;
    if (fakeWon !== null) scoreRound(this.game, this.fakePeerId, this.hostVotes, fakeWon);
    this.phaseDeadline = this.clock() + RESULT_DELAY_MS; // 결과 감상 후 다음 라운드 (onPhaseTimeout)
    this.sync();
    this.render();
    sound.play(fakeWon === false ? 'goal' : 'button_click');
  }

  private finishAsHost(): void {
    if (this.ended) return;
    this.ended = true;
    this.game.phase = 'ended';
    const ranking = finalRanking(this.game);
    this.sync();
    this.render();
    for (const p of this.ctx.players) {
      if (p.peerId === this.myPeerId || isDummy(p.peerId)) continue;
      const spec = p.role === 'spectator';
      this.ctx.sendToPeer(encodeEnd(this.resultFor(ranking, p.peerId, spec)), { target: p.peerId });
    }
    this.scheduleEndLocal(this.resultFor(ranking, this.myPeerId, this.isSpectator));
  }

  private resultFor(
    ranking: Array<{ peerId: string; nickname: string; score: number; rank: number }>,
    peerId: string, spectator: boolean,
  ): GameResult {
    const rank = ranking.find((r) => r.peerId === peerId)?.rank ?? ranking.length;
    return {
      winner: spectator ? null : (rank === 1 ? 'me' : 'opponent'),
      summary: {
        gameId: 'fake-artist',
        myPeerId: peerId,
        rank,
        totalPlayers: ranking.length,
        rankings: ranking.map((r) => ({ peerId: r.peerId, nickname: r.nickname, score: r.score, rank: r.rank })),
      },
    };
  }

  private scheduleEndLocal(result: GameResult): void {
    if (this.endScheduled) return;
    this.endScheduled = true;
    window.setTimeout(() => { if (!this.destroyed) this.ctx.endGame(result); }, END_DELAY_MS);
  }

  // ============================================
  // 클라 입력 (투표/추측)
  // ============================================
  private doVote(target: string): void {
    if (this.iVoted && this.myVoteRound === this.game.round) return;
    this.iVoted = true;
    this.myVoteRound = this.game.round;
    this.myVoteTarget = target;
    if (this.isHost) this.handleVote(this.myPeerId, target);
    else this.ctx.sendToPeer(encodeVote(this.myPeerId, target), { target: this.hostPeerId });
    this.render();
  }

  private doGuess(word: string): void {
    if (this.iGuessed) return;
    this.iGuessed = true;
    this.myGuess = word;
    if (this.isHost) this.handleGuess(this.myPeerId, word);
    else this.ctx.sendToPeer(encodeGuess(this.myPeerId, word), { target: this.hostPeerId });
    this.render();
  }

  // ============================================
  // 더미봇 (솔로 프리뷰)
  // ============================================
  private scheduleDummies(): void {
    if (!this.isHost || this.ended) return;
    if (!this.game.players.some((p) => isDummy(p.peerId))) return;
    if (this.dummyTimer !== null) return;
    this.dummyTimer = window.setTimeout(() => {
      this.dummyTimer = null;
      if (this.destroyed || this.ended) return;
      this.driveDummies();
    }, DUMMY_DELAY_MS);
  }

  private driveDummies(): void {
    const g = this.game;
    if (g.phase === 'draw') {
      const d = currentDrawer(g);
      if (d && isDummy(d)) this.handleStroke(d, this.randomScribble(g.colors[d] ?? colorFor(0)));
    } else if (g.phase === 'vote') {
      for (const p of g.players) {
        if (!isDummy(p.peerId) || p.peerId in this.hostVotes) continue;
        const others = g.players.map((x) => x.peerId).filter((x) => x !== p.peerId);
        this.handleVote(p.peerId, pick(others));
      }
    } else if (g.phase === 'guess') {
      if (isDummy(this.fakePeerId)) this.handleGuess(this.fakePeerId, '???'); // 봇 마피아는 오답
    }
  }

  /** 봇이 캔버스에 긋는 작은 랜덤 획 */
  private randomScribble(color: string): StrokeData {
    const cx = 120 + Math.random() * 520;
    const cy = 100 + Math.random() * 280;
    const pts = [{ x: cx, y: cy }];
    const steps = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < steps; i++) {
      pts.push({ x: cx + (Math.random() - 0.5) * 90, y: cy + (Math.random() - 0.5) * 90 });
    }
    return { points: pts, color, width: PEN_WIDTH, tool: 'pen', shape: 'free' };
  }

  // ============================================
  // 헬퍼
  // ============================================
  /** 시계 원점이 PC 마다 달라서 마감 시각 대신 남은 시간을 보낸다 */
  private gameWithRemain(): FakeArtistGame {
    return { ...this.game, remainMs: Math.max(0, this.phaseDeadline - this.clock()) };
  }

  private sendStateTo(peerId: string): void {
    this.ctx.sendToPeer(encodeSync(this.gameWithRemain()), { target: peerId });
    if (this.game.players.some((p) => p.peerId === peerId) && this.realWord) {
      this.ctx.sendToPeer(encodeRole(this.roleFor(peerId)), { target: peerId });
    }
    if (this.ended) { // 끝나는 순간 끊겼다 붙은 사람은 fa:end 를 못 받았다
      const spec = this.ctx.players.find((p) => p.peerId === peerId)?.role === 'spectator';
      this.ctx.sendToPeer(encodeEnd(this.resultFor(finalRanking(this.game), peerId, spec)), { target: peerId });
    }
  }
}

// ============================================
// 모듈 밖 헬퍼
// ============================================
function orderPlayersHostFirst(players: Player[]): Player[] {
  const host = players.find((p) => p.isHost);
  const guests = players.filter((p) => !p.isHost).sort((a, b) => a.peerId.localeCompare(b.peerId));
  return host ? [host, ...guests] : players.slice();
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!;
}

/** 공백 제거 + 소문자화 (추측 비교용) */
function norm(s: string): string {
  return s.replace(/\s/g, '').toLowerCase();
}

export function createFakeArtistGame(): GameModule {
  return new FakeArtistModule();
}
