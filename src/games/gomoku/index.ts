/**
 * 오목 GameModule — 조립
 *
 * 아키텍처:
 *   호스트 authoritative. 수 놓기/타이머 판정 모두 호스트가 결정.
 *   게스트는 `go:request_move` 로 의사 전달 → 호스트 검증 후 `go:move` broadcast.
 *
 * 관전자:
 *   render 에 `myRole: 'spectator'` 반영하고 입력 비활성. 입장 시 `go:hello` 보내 현재 상태 sync 받음.
 *
 * 주요 상태:
 *   board, currentTurn, moveNumber, turnStartedAt(performance.now), lastMove, gameOver.
 *   둘 다 로컬 진행이지만 호스트만 권위적으로 판정.
 *
 * 타이머:
 *   각 턴 시작 시 `turnStartedAt = performance.now()`. 렌더는 경과 ms 로 남은 초 표시.
 *   호스트 loop 에서 `> 30초` 감지 시 즉시 `go:end(reason='timeout')` broadcast + endGame.
 */

import type { GameContext, GameMessage, GameModule, GameResult } from '../types';
import { sound } from '../../core/sound';
import { t } from '../../core/i18n';
import { showToast } from '../../ui/toast';
import {
  createEmptyBoard,
  isLegal,
  checkWin,
  isBoardFull,
  type Board,
  type BoardSize,
  type WinInfo,
} from './board';
import { GomokuRenderer, type RenderState } from './render';
import {
  encodeRequestMove, decodeRequestMove,
  encodeMove, decodeMove,
  encodeSync, decodeSync,
  encodeHello, decodeHello,
  encodeEnd, decodeEnd,
} from './netSync';

// ============================================
// 상수
// ============================================

const TURN_TIME_MS = 30_000;
/** 호스트가 타이머 체크할 때 여유 ms (네트워크 지연 보정) */
const TIMEOUT_GRACE_MS = 500;

// ============================================
// 옵션 파싱
// ============================================

function parseBoardSize(opt?: string): BoardSize {
  return opt === '19' ? 19 : 15;
}

// ============================================
// GomokuGame
// ============================================

class GomokuGame implements GameModule {
  private ctx!: GameContext;
  private renderer!: GomokuRenderer;

  private boardSize: BoardSize = 15;
  private board: Board = [];
  /** 흑(선공)은 항상 'B'. 다음 줄의 hostSide 가 호스트가 어느 색인지 결정. */
  private currentTurn: 'B' | 'W' = 'B';
  /** 이번 게임에서 호스트가 잡는 색. 다시하기 시 resultScreen 이 토글한다.
   *  ('B' = 호스트 흑·선공, 'W' = 호스트 백·후공) */
  private hostSide: 'B' | 'W' = 'B';
  private moveNumber = 0;
  /** 현재 턴이 시작된 시각 (performance.now) */
  private turnStartedAt = 0;
  private lastMove: { x: number; y: number } | null = null;
  /** 마지막 수가 놓인 로컬 시각 (performance.now) — 돌 팝/링 그려짐 애니 전용, 네트워크 동기화 X.
   *  머신마다 시계가 달라 sync 로 보내면 안 되고 각자 로컬에서 "새 돌이 보인 순간"을 기록. */
  private lastMoveAt = 0;
  private winInfo: WinInfo | null = null;

  /** 게임 종료 상태 (로컬 표시용 + 중복 처리 방어) */
  private gameOver: RenderState['gameOver'] = null;
  private gameFinished = false;
  /** endGame은 3초 뒤 호출 (결과 오버레이 여운) */
  private endGameScheduled = false;
  /** 호스트: 사람마다 보낸 최종 결과 (다시 붙은 사람에게 재전송용) */
  private endResults = new Map<string, GameResult>();

  private myPeerId = '';
  private isHost = false;
  private isSpectator = false;
  /** 내가 두는 색 (관전자면 null) */
  private mySide: 'B' | 'W' | null = null;

  private hostNickname = '';
  private guestNickname = '';

  /** 마우스 hover 상태 (내 차례일 때만 의미 있음) */
  private hoverCell: { x: number; y: number; legal: boolean } | null = null;

  private rafId: number | null = null;
  private destroyed = false;

  /** 게임 시작 시각 (performance.now). 결과 화면 소요시간 표시용 */
  private startedAt = 0;

  /** 일시정지 — paused 동안 turnStartedAt / startedAt 보정 */
  private paused = false;
  private pauseStart = 0;

  // ============================================
  // GameModule interface
  // ============================================

  start(ctx: GameContext): void {
    this.ctx = ctx;
    this.myPeerId = ctx.myPlayerId;
    this.isHost = ctx.role === 'host';
    this.isSpectator = ctx.isSpectator === true;

    this.boardSize = parseBoardSize(ctx.roomOptions['boardSize']);
    this.board = createEmptyBoard(this.boardSize);
    // 호스트 색 = roomOptions 토글 (resultScreen 의 다시하기가 'B' ↔ 'W' 토글). 첫 판은 'B'.
    this.hostSide = ctx.roomOptions['gomoku_hostSide'] === 'W' ? 'W' : 'B';
    this.currentTurn = 'B';
    this.moveNumber = 0;
    this.turnStartedAt = performance.now();

    // 호스트 닉네임/게스트 닉네임 추출 (플레이어 역할만)
    const playerList = ctx.players.filter((p) => p.role === 'player');
    const hostPlayer = playerList.find((p) => p.isHost);
    const guestPlayer = playerList.find((p) => !p.isHost);
    this.hostNickname = hostPlayer?.nickname ?? ctx.myNickname;
    this.guestNickname = guestPlayer?.nickname ?? ctx.opponentNickname;

    // 내 색 결정 — 호스트는 hostSide, 게스트는 그 반대 (관전자는 null)
    if (this.isSpectator) {
      this.mySide = null;
    } else if (this.isHost) {
      this.mySide = this.hostSide;
    } else {
      this.mySide = this.hostSide === 'B' ? 'W' : 'B';
    }

    this.renderer = new GomokuRenderer({ canvas: ctx.canvas });
    this.startedAt = performance.now();

    // 캔버스 커서를 crosshair 로 오버라이드 (기본 none 에서 복귀)
    ctx.canvas.style.cursor = 'crosshair';

    this.attachInput();
    sound.startBgm('gomoku');

    // 게스트/관전자는 호스트에게 초기 동기화 요청
    if (!this.isHost) {
      this.ctx.sendToPeer(encodeHello(this.myPeerId));
    }

    this.rafId = requestAnimationFrame(this.loop);
  }

  onPeerMessage(msg: GameMessage): void {
    if (this.destroyed) return;

    // 1) hello (호스트만 응답)
    const hello = decodeHello(msg);
    if (hello) {
      if (this.isHost) this.handleHello(hello.peerId);
      return;
    }

    // 2) 게스트의 수 요청 (호스트만 처리)
    const req = decodeRequestMove(msg);
    if (req) {
      // 게스트의 수 요청 → 게스트의 색(호스트 색의 반대)으로 처리
      if (this.isHost) {
        const guestSide: 'B' | 'W' = this.hostSide === 'B' ? 'W' : 'B';
        this.handleRequestMove(req.x, req.y, guestSide);
      }
      return;
    }

    // 3) 호스트가 broadcast 한 확정된 수
    const mv = decodeMove(msg);
    if (mv) {
      this.applyMove(mv.x, mv.y, mv.stone, mv.moveNumber);
      return;
    }

    // 4) 초기 sync (게스트/관전자가 받음)
    const sync = decodeSync(msg);
    if (sync) {
      this.board = sync.board;
      this.currentTurn = sync.currentTurn;
      this.moveNumber = sync.moveNumber;
      this.lastMove = sync.lastMove;
      this.lastMoveAt = 0; // 중간 합류 sync: 이미 놓인 돌이라 팝 없이 정착 상태로 표시
      this.turnStartedAt = this.clock() - sync.turnElapsedMs;
      this.clearTouchPick();
      return;
    }

    // 5) 게임 종료 (게스트/관전자가 받음)
    const end = decodeEnd(msg);
    if (end) {
      this.handleRemoteEnd(end);
      return;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.gameFinished = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.detachInput();
    // 커서 복귀 (gameScreen 공통 CSS 기본값 cursor:none 으로 돌아가지만, 명시적으로)
    if (this.ctx?.canvas) this.ctx.canvas.style.cursor = '';
    this.renderer?.destroy();
    sound.stopBgm();
  }

  /** 타이머 기준 시각. 멈춰 있는 동안엔 멈춘 시각에 고정된다 —
   *  정지 중에 새로 시작한 차례가 재개 보정을 한 번 더 받아 시간이 늘어나지 않게. */
  private clock(): number {
    return this.paused && this.pauseStart > 0 ? this.pauseStart : performance.now();
  }

  /** 일시정지 토글. paused 동안 흐른 만큼 turnStartedAt / startedAt 더해 타이머 정지. */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) {
      this.pauseStart = performance.now();
      this.hoverCell = null;
    } else if (this.pauseStart > 0) {
      const pausedDuration = performance.now() - this.pauseStart;
      this.turnStartedAt += pausedDuration;
      this.startedAt += pausedDuration;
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

    // 호스트: 타이머 초과 체크
    if (this.isHost && !this.gameFinished && !this.paused) {
      const elapsed = now - this.turnStartedAt;
      if (elapsed > TURN_TIME_MS + TIMEOUT_GRACE_MS) {
        // 현재 턴 쪽이 시간초과 → 상대 승
        const loser = this.currentTurn;
        const winner: 'B' | 'W' = loser === 'B' ? 'W' : 'B';
        this.finishAsHost(winner, 'timeout');
      }
    }

    // 정지 중엔 render 시각을 pauseStart 로 얼려 타이머 표시가 안 흐르게(모달 뒤 타이머 진행 방지)
    const renderNow = this.paused && this.pauseStart > 0 ? this.pauseStart : now;
    this.renderer.render(this.buildRenderState(renderNow));
  };

  private buildRenderState(now: number): RenderState {
    const elapsed = now - this.turnStartedAt;
    const remaining = Math.max(0, TURN_TIME_MS - elapsed);
    const timerRatio = remaining / TURN_TIME_MS;
    const timerSeconds = remaining / 1000;

    const myRole: RenderState['myRole'] =
      this.isSpectator ? 'spectator' : (this.isHost ? 'host' : 'guest');

    return {
      board: this.board,
      boardSize: this.boardSize,
      currentTurn: this.currentTurn,
      mySide: this.mySide,
      lastMove: this.lastMove,
      lastMoveAt: this.lastMoveAt,
      winInfo: this.winInfo,
      hoverCell: this.hoverCell,
      timerSeconds,
      timerRatio,
      hostNickname: this.hostNickname,
      guestNickname: this.guestNickname,
      myRole,
      hostSide: this.hostSide,
      gameOver: this.gameOver,
    };
  }

  // ============================================
  // 호스트: 요청 처리 & 수 확정
  // ============================================

  private handleHello(peerId: string): void {
    // 들어온(다시 붙은) 사람에게만 현재 상태를 보낸다
    const turnElapsedMs = Math.min(this.clock() - this.turnStartedAt, TURN_TIME_MS);
    this.ctx.sendToPeer(
      encodeSync({
        board: this.board,
        currentTurn: this.currentTurn,
        moveNumber: this.moveNumber,
        turnElapsedMs,
        lastMove: this.lastMove,
      }),
      { target: peerId },
    );
    // 끝나는 순간 끊겼다 붙은 사람은 go:end 를 못 받았다
    const end = this.endResults.get(peerId);
    if (end) this.ctx.sendToPeer(encodeEnd(end), { target: peerId });
  }

  /** 호스트가 '수 요청'을 받았을 때 (게스트 또는 자기 로컬 콜). stone 은 요청자의 색 */
  private handleRequestMove(x: number, y: number, stone: 'B' | 'W'): void {
    if (this.gameFinished) return;
    if (stone !== this.currentTurn) return; // 순서 위반
    if (!isLegal(this.board, x, y, stone)) return; // 금수/범위/점유

    // 확정
    this.board[y]![x] = stone;
    this.moveNumber++;
    this.lastMove = { x, y };
    this.lastMoveAt = performance.now(); // 팝 애니 시작점

    // 전체 broadcast (호스트 본인 로컬은 applyMove가 게스트/호스트 공통 경로라
    //  아래에서 같은 moveNumber 로 또 적용되지 않게 이미 board 는 써둠)
    this.ctx.sendToPeer(encodeMove(x, y, stone, this.moveNumber));

    // 로컬 사운드/이펙트
    sound.play('pop');

    // 승리 / 무승부 판정
    const win = checkWin(this.board, x, y, stone);
    if (win) {
      this.winInfo = win;
      this.finishAsHost(stone, 'five');
      return;
    }
    if (isBoardFull(this.board)) {
      this.finishAsHost(null, 'draw');
      return;
    }

    // 턴 넘김
    this.currentTurn = stone === 'B' ? 'W' : 'B';
    this.turnStartedAt = this.clock();
    this.clearTouchPick();
  }

  /** 플레이어 이탈 — 2인 전용이라 상대가 나가면 남은 사람(호스트) 승.
   *  reason 은 전용 값이 없어 몰수패에 가장 가까운 'timeout' 재사용. 관전자 이탈은 무시. */
  onPeerLeft(peerId: string): void {
    if (!this.isHost || this.gameFinished) return;
    const wasPlayer = this.ctx.players.some((p) => p.peerId === peerId && p.role === 'player');
    if (!wasPlayer) return;
    this.finishAsHost(this.hostSide, 'timeout');
  }

  private finishAsHost(winner: 'B' | 'W' | null, reason: 'five' | 'timeout' | 'draw'): void {
    if (this.gameFinished) return;
    this.gameFinished = true;
    this.gameOver = { winner, reason };

    const durationMs = Math.max(0, performance.now() - this.startedAt);
    // hostSide 기반으로 흑/백 닉네임 매핑 (다시하기로 swap 된 게임 대응)
    const blackNickname = this.hostSide === 'B' ? this.hostNickname : this.guestNickname;
    const whiteNickname = this.hostSide === 'W' ? this.hostNickname : this.guestNickname;

    // 공통 summary — 결과 화면이 쓸 수 있는 정보. peerId 는 각 수신자별로 끼워넣음.
    const baseSummary: Record<string, unknown> = {
      gameId: 'gomoku',
      reason,
      moveCount: this.moveNumber,
      durationMs,
      hostNickname: this.hostNickname,
      guestNickname: this.guestNickname,
      hostSide: this.hostSide, // 결과 화면이 흑/백 매핑할 때 사용
      blackNickname,
      whiteNickname,
      winnerNickname:
        winner === 'B' ? blackNickname :
        winner === 'W' ? whiteNickname :
        null,
      winnerSide: winner, // 'B' | 'W' | null — 관전자 UI 에서 돌 아이콘 강조용
    };

    // 호스트의 게스트 측 색 (한 번만 계산해 재사용)
    const guestSide: 'B' | 'W' = this.hostSide === 'B' ? 'W' : 'B';

    // 각 참가자 시점별 GameResult 생성해 peer 별로 전송
    for (const p of this.ctx.players) {
      if (p.peerId === this.myPeerId) continue;

      let myWinner: GameResult['winner'];
      if (winner === null) {
        myWinner = null;
      } else if (p.role === 'spectator') {
        // 관전자는 항상 opponent 관점 (자기가 이긴 게 아니니)
        myWinner = 'opponent';
      } else {
        // 플레이어의 색은 isHost 가 아니라 hostSide 기반으로 결정 (swap 대응)
        const peerStone: 'B' | 'W' = p.isHost ? this.hostSide : guestSide;
        myWinner = peerStone === winner ? 'me' : 'opponent';
      }
      const peerResult: GameResult = {
        winner: myWinner,
        summary: { ...baseSummary, myPeerId: p.peerId },
      };
      this.endResults.set(p.peerId, peerResult);
      this.ctx.sendToPeer(encodeEnd(peerResult), { target: p.peerId });
    }

    // 호스트 본인 endGame — 자기 색이 winner 와 일치하는지로 판정
    const myResult: GameResult = {
      winner: winner === null ? null : (winner === this.hostSide ? 'me' : 'opponent'),
      summary: { ...baseSummary, myPeerId: this.myPeerId },
    };
    this.scheduleEndGame(myResult);
  }

  // ============================================
  // 공통: 확정된 수 적용 (호스트·게스트 모두)
  // ============================================

  private applyMove(x: number, y: number, stone: 'B' | 'W', moveNumber: number): void {
    if (this.gameFinished) return;
    // 중복 방어: 이미 이 번호의 수가 적용됐으면 skip
    if (moveNumber <= this.moveNumber) return;

    this.board[y]![x] = stone;
    this.moveNumber = moveNumber;
    this.lastMove = { x, y };
    this.lastMoveAt = performance.now(); // 팝 애니 시작점
    this.currentTurn = stone === 'B' ? 'W' : 'B';
    this.turnStartedAt = this.clock();
    this.clearTouchPick();

    // 로컬 승리 판정은 참고만 (winInfo 표시용). 실제 게임 종료는 호스트의 go:end 를 기다림.
    const win = checkWin(this.board, x, y, stone);
    if (win) this.winInfo = win;

    sound.play('pop');
  }

  // ============================================
  // 원격 end 처리 (게스트/관전자)
  // ============================================

  private handleRemoteEnd(result: GameResult): void {
    if (this.gameFinished) return;
    this.gameFinished = true;

    const summary = result.summary ?? {};
    const reason = (summary['reason'] as RenderState['gameOver'] extends infer G
      ? G extends { reason: infer R } ? R : never : never) ?? 'five';
    // winner 추론: my winner 'me' 면 내 돌, 'opponent' 면 상대 돌
    let winner: 'B' | 'W' | null = null;
    if (result.winner === 'me') {
      winner = this.mySide;
    } else if (result.winner === 'opponent') {
      // 상대 = 내 색의 반대
      winner = this.mySide === 'B' ? 'W' : this.mySide === 'W' ? 'B' : null;
    }
    this.gameOver = { winner, reason: reason as 'five' | 'timeout' | 'draw' };

    this.scheduleEndGame(result);
  }

  /** 게임 종료 시 결과 화면으로 이동 (승리 하이라이트 여운 최소) */
  private scheduleEndGame(result: GameResult): void {
    if (this.endGameScheduled) return;
    this.endGameScheduled = true;
    window.setTimeout(() => {
      if (this.destroyed) return;
      this.ctx.endGame(result);
    }, 1000);
  }

  // ============================================
  // 입력 (마우스)
  // ============================================

  private attachInput(): void {
    if (this.isSpectator) return; // 관전자는 입력 없음
    this.ctx.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.ctx.canvas.addEventListener('mousemove', this.onMouseMove);
    this.ctx.canvas.addEventListener('mouseleave', this.onMouseLeave);
    this.ctx.canvas.addEventListener('click', this.onClick);
  }

  private detachInput(): void {
    if (!this.ctx?.canvas) return;
    this.ctx.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.ctx.canvas.removeEventListener('mousemove', this.onMouseMove);
    this.ctx.canvas.removeEventListener('mouseleave', this.onMouseLeave);
    this.ctx.canvas.removeEventListener('click', this.onClick);
  }

  /** 마지막 입력이 터치였나 — click 이벤트의 pointerType 은 사파리 구버전에 없어서 따로 기억한다 */
  private lastInputTouch = false;
  /** 터치로 한 번 찍어둔 칸. 같은 칸을 다시 누르면 놓는다 */
  private touchPick: { x: number; y: number } | null = null;

  /** 차례가 바뀌면 찍어둔 칸을 잊는다 — 남아 있으면 다음 차례에 한 번만 눌러도 놓여버린다 */
  private clearTouchPick(): void {
    if (!this.touchPick) return;
    this.touchPick = null;
    this.hoverCell = null;
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.lastInputTouch = e.pointerType === 'touch';
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.gameFinished || this.paused) { this.hoverCell = null; return; }
    if (this.currentTurn !== this.mySide) { this.hoverCell = null; return; }

    const rect = this.ctx.canvas.getBoundingClientRect();
    const cell = this.renderer.canvasToCell(
      e.clientX - rect.left,
      e.clientY - rect.top,
      this.boardSize,
    );
    if (!cell) { this.hoverCell = null; return; }
    if (this.board[cell.y]?.[cell.x] !== null) { this.hoverCell = null; return; }

    const legal = isLegal(this.board, cell.x, cell.y, this.mySide!);
    this.hoverCell = { x: cell.x, y: cell.y, legal };
  };

  private onMouseLeave = (): void => {
    this.hoverCell = null;
  };

  private onClick = (e: MouseEvent): void => {
    if (this.gameFinished || this.paused) return;
    if (this.currentTurn !== this.mySide) return;

    const rect = this.ctx.canvas.getBoundingClientRect();
    const cell = this.renderer.canvasToCell(
      e.clientX - rect.left,
      e.clientY - rect.top,
      this.boardSize,
    );
    if (!cell) return;
    if (!isLegal(this.board, cell.x, cell.y, this.mySide!)) {
      // 금수 → 가벼운 피드백
      sound.play('button_click');
      return;
    }

    // 폰에선 칸이 손가락보다 작아 옆 칸에 놓기 쉽고, 오목은 무를 수도 없다.
    // 그래서 터치는 첫 번째에 자리만 보여주고 같은 칸을 한 번 더 눌러야 놓는다.
    if (this.lastInputTouch) {
      if (this.touchPick?.x !== cell.x || this.touchPick?.y !== cell.y) {
        if (!this.touchPick) showToast(t('같은 자리를 한 번 더 누르면 놓아요'));
        this.touchPick = { x: cell.x, y: cell.y };
        this.hoverCell = { x: cell.x, y: cell.y, legal: true };
        return;
      }
      this.touchPick = null;
      this.hoverCell = null;
    }

    // 호스트는 자기 수 즉시 로컬 처리 (broadcast 포함)
    // 게스트는 요청만 보냄 (호스트가 검증 후 broadcast 하면 그 때 로컬에도 적용됨)
    if (this.isHost) {
      this.handleRequestMove(cell.x, cell.y, this.hostSide);
    } else {
      this.ctx.sendToPeer(encodeRequestMove(cell.x, cell.y));
    }
  };
}

// ============================================
// Factory
// ============================================

export function createGomokuGame(): GameModule {
  return new GomokuGame();
}
