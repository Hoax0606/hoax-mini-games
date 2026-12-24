/**
 * 반응속도 게임 GameModule
 *
 * 규칙:
 *   - 각 플레이어가 5라운드 독립 실행
 *   - 라운드: 클릭 → 빨강 1.5~5초 대기 → 초록 → 클릭 시점(ms) 기록
 *   - 빨강 상태에서 클릭 시 실격(foul) → 그 라운드는 1000ms 로 치고 다음 라운드
 *   - 평균 반응속도(ms) 낮은 순 → 승자
 *
 * 네트워크:
 *   - 라운드 끝날 때마다 rx:round_done broadcast (상대 미니뷰 갱신용)
 *   - 5라운드 모두 끝나면 rx:player_done broadcast
 *   - 호스트가 전원 완료 감지 → rx:end per-peer broadcast → ctx.endGame
 *
 * 관전자:
 *   입력/자기 라운드 X. 상대 진행만 render. rx:end 받으면 결과 화면.
 */

import type { GameContext, GameMessage, GameModule, GameResult } from '../types';
import { sound } from '../../core/sound';
import {
  ReflexRenderer,
  type OpponentState,
  type ReflexPhase,
} from './render';
import { averageMs } from './rules';
import {
  encodeRoundDone, decodeRoundDone,
  encodePlayerDone, decodePlayerDone,
  encodePhase, decodePhase,
  encodeEnd, decodeEnd,
  encodeHello, decodeHello,
  encodeSync, decodeSync,
} from './netSync';

const TOTAL_ROUNDS = 5;
/** 호스트 안전장치 — 이 시간 안에 전원이 안 끝나면(누가 자리 비움 등) 강제 마감.
 *  안 그러면 안 누르는 사람 하나 때문에 전원 영원히 대기. */
const MAX_GAME_MS = 120_000;
/** 빨강 대기 시간 범위 (ms) */
const WAIT_MIN_MS = 1500;
const WAIT_MAX_MS = 5000;
/** 초록 후 자동 다음 라운드까지 결과 표시 시간 */
const RESULT_DISPLAY_MS = 1400;
/** 실격 후 다음 라운드 시작까지 대기 */
const FOUL_DISPLAY_MS = 1600;

interface PlayerFinal {
  peerId: string;
  nickname: string;
  finalAvgMs: number;   // -1 = 전부 실격
  foulCount: number;
}

class ReflexGame implements GameModule {
  private ctx!: GameContext;
  private renderer!: ReflexRenderer;
  private myPeerId = '';
  private isHost = false;
  private isSpectator = false;

  private opponents = new Map<string, OpponentState>();

  // 내 상태
  private phase: ReflexPhase = { kind: 'idle' };
  private currentRound = 1;
  private roundResults: number[] = []; // 성공 라운드 ms들
  private foulCount = 0;
  private waitStartedAt = 0;   // GO 상태 된 시각 (반응시간 기준점)
  private waitTimerId: number | null = null;
  /** 호스트 전원완료 안전장치 타이머 */
  private finishWatchdog: number | null = null;
  /** 안전장치가 터질 시각 / 정지 중엔 남은 시간을 여기서 뺀다 */
  private finishDeadline = 0;
  /** result/foul 후 다음 라운드로 진행하는 setTimeout id (paused 시 clear) */
  private pendingAdvanceTimer: number | null = null;

  /** 일시정지 — 모든 timer 정지, phase 보존, resume 시 phase별 재개 */
  private paused = false;
  private pauseStart = 0;

  // 호스트 전용: 전원의 최종 점수 집계
  private finals: Map<string, PlayerFinal> | null = null;
  private expectedPlayerCount = 0;

  private rafId: number | null = null;
  private destroyed = false;
  private gameFinished = false;

  start(ctx: GameContext): void {
    this.ctx = ctx;
    this.myPeerId = ctx.myPlayerId;
    this.isHost = ctx.role === 'host';
    this.isSpectator = ctx.isSpectator === true;

    // 상대(나 제외 플레이어) 초기화. 관전자는 모든 플레이어가 상대
    for (const p of ctx.players) {
      if (p.peerId === this.myPeerId) continue;
      if (p.role !== 'player') continue;
      this.opponents.set(p.peerId, {
        peerId: p.peerId,
        nickname: p.nickname,
        roundsDone: 0,
        avgMs: 0,
        foulCount: 0,
        finished: false,
        phase: 'idle',
      });
    }

    // 호스트는 전체 플레이어 수 tracking (자기 제외 + 관전자 제외)
    if (this.isHost) {
      this.finals = new Map();
      this.expectedPlayerCount = ctx.players.filter(p => p.role === 'player').length;
      // 안전장치 — 제한시간 내 전원 미완료 시 미완료자 실격 처리하고 강제 마감
      this.armFinishWatchdog(MAX_GAME_MS);
    }

    this.renderer = new ReflexRenderer({ canvas: ctx.canvas });
    ctx.canvas.style.cursor = 'pointer';

    if (!this.isSpectator) {
      // click 은 손을 뗄 때 온다. 빨강에 누르고 초록에 떼면 실격이 아니라 신기록이 돼버린다
      ctx.canvas.addEventListener('pointerdown', this.onPress);
    }
    if (!this.isHost) this.ctx.sendToPeer(encodeHello(this.myPeerId));

    sound.startBgm('reflex');

    this.rafId = requestAnimationFrame(this.loop);
  }

  onPeerMessage(msg: GameMessage): void {
    if (this.destroyed) return;

    const hello = decodeHello(msg);
    if (hello) {
      if (this.isHost) {
        const me: OpponentState = {
          peerId: this.myPeerId,
          nickname: this.ctx.myNickname,
          roundsDone: this.roundResults.length + this.foulCount,
          avgMs: this.computeMyAvg(),
          foulCount: this.foulCount,
          finished: this.phase.kind === 'done',
          phase: this.phase.kind,
        };
        this.ctx.sendToPeer(encodeSync([me, ...this.opponents.values()]), { target: hello.peerId });
      }
      return;
    }
    const sync = decodeSync(msg);
    if (sync) {
      for (const p of sync) if (this.opponents.has(p.peerId)) this.opponents.set(p.peerId, p);
      // 끊긴 사이 나간 사람은 호스트 목록에 없다 → 카드를 치운다
      for (const id of [...this.opponents.keys()]) if (!sync.some((p) => p.peerId === id)) this.opponents.delete(id);
      return;
    }

    const rd = decodeRoundDone(msg);
    if (rd) {
      const opp = this.opponents.get(rd.peerId);
      if (opp) {
        opp.roundsDone = rd.roundsDone;
        opp.avgMs = rd.avgMs;
        opp.foulCount = rd.foulCount;
      }
      return;
    }

    const ph = decodePhase(msg);
    if (ph) {
      const opp = this.opponents.get(ph.peerId);
      if (opp) {
        opp.phase = ph.kind;
        if (ph.kind === 'result' && typeof ph.ms === 'number') {
          opp.lastMs = ph.ms;
        } else if (ph.kind !== 'result') {
          opp.lastMs = undefined;
        }
      }
      return;
    }

    const pd = decodePlayerDone(msg);
    if (pd) {
      const opp = this.opponents.get(pd.peerId);
      if (opp) {
        opp.finished = true;
        opp.roundsDone = TOTAL_ROUNDS;
        opp.avgMs = pd.finalAvgMs > 0 ? pd.finalAvgMs : 0;
        opp.foulCount = pd.foulCount;
        opp.phase = 'done';
        opp.lastMs = undefined;
      }
      // 호스트: 집계
      if (this.isHost && this.finals && !this.finals.has(pd.peerId)) {
        const nick = this.ctx.players.find(p => p.peerId === pd.peerId)?.nickname ?? '?';
        this.finals.set(pd.peerId, {
          peerId: pd.peerId,
          nickname: nick,
          finalAvgMs: pd.finalAvgMs,
          foulCount: pd.foulCount,
        });
        this.tryFinishIfAllDone();
      }
      return;
    }

    const end = decodeEnd(msg);
    if (end) {
      this.gameFinished = true;
      this.ctx.endGame(end);
      return;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.gameFinished = true;
    if (this.rafId !== null) { cancelAnimationFrame(this.rafId); this.rafId = null; }
    if (this.waitTimerId !== null) { window.clearTimeout(this.waitTimerId); this.waitTimerId = null; }
    if (this.pendingAdvanceTimer !== null) { window.clearTimeout(this.pendingAdvanceTimer); this.pendingAdvanceTimer = null; }
    if (this.finishWatchdog !== null) { window.clearTimeout(this.finishWatchdog); this.finishWatchdog = null; }
    this.ctx?.canvas.removeEventListener('pointerdown', this.onPress);
    if (this.ctx?.canvas) this.ctx.canvas.style.cursor = '';
    this.renderer?.destroy();
    sound.stopBgm();
  }

  /**
   * 일시정지 토글 — 모든 타이머 정지, phase 보존, resume 시 phase 별 재개.
   *  - waiting: setTimeout 새로 시작 (남은 ms 추적 안 해서 다시 랜덤)
   *  - go: waitStartedAt 보정 (paused 동안 안 흐른 듯)
   *  - result/foul: 자동 진행 setTimeout 재시작
   */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;

    if (paused) {
      this.pauseStart = performance.now();
      if (this.waitTimerId !== null) {
        window.clearTimeout(this.waitTimerId);
        this.waitTimerId = null;
      }
      if (this.pendingAdvanceTimer !== null) {
        window.clearTimeout(this.pendingAdvanceTimer);
        this.pendingAdvanceTimer = null;
      }
      if (this.finishWatchdog !== null) {
        window.clearTimeout(this.finishWatchdog);
        this.finishWatchdog = null;
      }
      return;
    }

    // resume
    const pausedDuration = this.pauseStart > 0 ? performance.now() - this.pauseStart : 0;
    // 안전장치도 같이 멈췄다 잇는다 — 안 그러면 오래 멈춘 판이 정지 화면 뒤에서 강제로 끝난다
    if (this.isHost && !this.gameFinished) this.armFinishWatchdog(this.finishDeadline - this.pauseStart);
    this.pauseStart = 0;
    switch (this.phase.kind) {
      case 'waiting':
        this.startWaiting();
        break;
      case 'go':
        this.waitStartedAt += pausedDuration;
        break;
      case 'result':
        this.pendingAdvanceTimer = window.setTimeout(() => this.advanceToNextRound(), RESULT_DISPLAY_MS);
        break;
      case 'foul':
        this.pendingAdvanceTimer = window.setTimeout(() => this.advanceToNextRound(), FOUL_DISPLAY_MS);
        break;
      // idle, done — 재시작할 timer 없음
    }
  }

  private armFinishWatchdog(ms: number): void {
    this.finishDeadline = performance.now() + ms;
    this.finishWatchdog = window.setTimeout(() => this.forceFinishAsHost(), ms);
  }

  /** 재연결 — 남들 진행을 다시 받고, 끊긴 사이 사라졌을 내 진행·완료를 다시 알린다.
   *  완료가 사라진 채면 호스트가 다 끝낸 사람을 기다리다 실격시킨다. 중복은 호스트가 거른다. */
  onReconnected(): void {
    this.ctx.sendToPeer(encodeHello(this.myPeerId));
    if (this.isSpectator) return;
    this.broadcastMyProgress();
    if (this.phase.kind === 'done') this.sendPlayerDone();
  }

  // ============================================
  // 메인 루프 (주로 render)
  // ============================================

  private loop = (): void => {
    this.rafId = requestAnimationFrame(this.loop);
    if (this.destroyed) return;

    const myAvgMs = this.computeMyAvg();
    this.renderer.render({
      phase: this.phase,
      currentRound: Math.min(this.currentRound, TOTAL_ROUNDS),
      totalRounds: TOTAL_ROUNDS,
      myAvgMs,
      myFoulCount: this.foulCount,
      opponents: [...this.opponents.values()],
      isSpectator: this.isSpectator,
    });
  };

  private computeMyAvg(): number {
    return averageMs(this.roundResults, this.foulCount);
  }

  // ============================================
  // 라운드 상태 머신
  // ============================================

  private startWaiting(): void {
    // 빨간 상태로 진입 + 랜덤 시간 후 GO 전환
    this.phase = { kind: 'waiting' };
    this.broadcastPhase('waiting');
    const waitMs = WAIT_MIN_MS + Math.random() * (WAIT_MAX_MS - WAIT_MIN_MS);
    this.waitTimerId = window.setTimeout(() => {
      if (this.destroyed) return;
      this.waitTimerId = null;
      this.phase = { kind: 'go' };
      this.waitStartedAt = performance.now();
      sound.play('pop');
      this.broadcastPhase('go');
    }, waitMs);
  }

  private onPress = (e: PointerEvent): void => {
    if (!e.isPrimary || e.button !== 0) return;
    if (this.gameFinished || this.isSpectator || this.paused) return;

    switch (this.phase.kind) {
      case 'idle':
        this.startWaiting();
        break;
      case 'waiting': {
        // 실격
        if (this.waitTimerId !== null) {
          window.clearTimeout(this.waitTimerId);
          this.waitTimerId = null;
        }
        this.foulCount++;
        sound.play('button_click');
        this.phase = { kind: 'foul' };
        this.broadcastMyProgress();
        this.broadcastPhase('foul');
        this.pendingAdvanceTimer = window.setTimeout(() => this.advanceToNextRound(), FOUL_DISPLAY_MS);
        break;
      }
      case 'go': {
        const ms = Math.max(0, Math.round(performance.now() - this.waitStartedAt));
        this.roundResults.push(ms);
        sound.play('tetris_clear');
        this.phase = { kind: 'result', ms };
        this.broadcastMyProgress();
        this.broadcastPhase('result', ms);
        this.pendingAdvanceTimer = window.setTimeout(() => this.advanceToNextRound(), RESULT_DISPLAY_MS);
        break;
      }
      case 'result':
      case 'foul':
      case 'done':
        // 대기 중. 자동 진행.
        break;
    }
  };

  private advanceToNextRound(): void {
    if (this.destroyed) return;
    this.pendingAdvanceTimer = null; // 자기가 호출됐으니 정리
    if (this.currentRound >= TOTAL_ROUNDS) {
      this.finishMyRounds();
      return;
    }
    this.currentRound++;
    this.startWaiting();
  }

  /** 현재까지 진행 상황을 상대에게 알림 (라운드 or 실격 완료 직후 호출) */
  private broadcastMyProgress(): void {
    this.ctx.sendToPeer(
      encodeRoundDone({
        peerId: this.myPeerId,
        roundsDone: this.roundResults.length + this.foulCount,
        avgMs: this.computeMyAvg(),
        foulCount: this.foulCount,
      }),
    );
  }

  /** 상대 미니뷰가 내 라이브 phase 색깔로 업데이트되도록 broadcast */
  private broadcastPhase(kind: 'waiting' | 'go' | 'result' | 'foul', ms?: number): void {
    this.ctx.sendToPeer(encodePhase({ peerId: this.myPeerId, kind, ms }));
  }

  /** 최종 평균. 전부 실격이면 -1 */
  private finalAvg(): number {
    return this.roundResults.length > 0 ? this.computeMyAvg() : -1;
  }

  private sendPlayerDone(): void {
    this.ctx.sendToPeer(encodePlayerDone({
      peerId: this.myPeerId, finalAvgMs: this.finalAvg(), foulCount: this.foulCount,
    }));
  }

  /** 내 5라운드 전부 완료 처리 */
  private finishMyRounds(): void {
    const finalAvgMs = this.finalAvg();
    this.phase = {
      kind: 'done',
      finalAvgMs: finalAvgMs > 0 ? finalAvgMs : 0,
      foulCount: this.foulCount,
    };
    // 최종 진행 상황 broadcast + player_done 송신
    this.broadcastMyProgress();
    this.sendPlayerDone();

    // 호스트는 자기 완료도 집계 (자기한텐 메시지 안 오므로 직접 집어넣음)
    if (this.isHost && this.finals) {
      this.finals.set(this.myPeerId, {
        peerId: this.myPeerId,
        nickname: this.ctx.myNickname,
        finalAvgMs,
        foulCount: this.foulCount,
      });
      this.tryFinishIfAllDone();
    }
  }

  // ============================================
  // 호스트: 전원 완료 판정 + 결과 전송
  // ============================================

  /** 플레이어 이탈 처리.
   *  - 상대 미니뷰 제거(공통).
   *  - 호스트: 완료 대기 인원에서 제외. 안 하면 나간 사람 완료를 기다리다 120초 워치독까지
   *    종료가 지연된다. 대기 인원 축소 후 전원완료면 즉시 마감. */
  onPeerLeft(peerId: string): void {
    this.opponents.delete(peerId);
    if (!this.isHost || !this.finals || this.gameFinished) return;
    this.finals.delete(peerId);
    this.expectedPlayerCount = Math.max(1, this.expectedPlayerCount - 1);
    this.tryFinishIfAllDone();
  }

  /** 안전장치 발동 — 아직 안 끝낸 플레이어를 실격(-1)으로 채우고 마감 */
  private forceFinishAsHost(): void {
    if (!this.isHost || !this.finals || this.gameFinished) return;
    for (const p of this.ctx.players) {
      if (p.role !== 'player' || this.finals.has(p.peerId)) continue;
      this.finals.set(p.peerId, {
        peerId: p.peerId,
        nickname: p.nickname,
        finalAvgMs: -1, // 실격(미완료) — 정렬 시 맨 뒤로
        foulCount: 0,
      });
    }
    this.tryFinishIfAllDone();
  }

  private tryFinishIfAllDone(): void {
    if (!this.isHost || !this.finals || this.gameFinished) return;
    if (this.finals.size < this.expectedPlayerCount) return;

    this.gameFinished = true;
    if (this.finishWatchdog !== null) { window.clearTimeout(this.finishWatchdog); this.finishWatchdog = null; }

    // 평균 ms 오름차순 정렬 (작을수록 빠름=좋음). 전부 실격(-1)은 맨 뒤로.
    const entries = [...this.finals.values()].sort((a, b) => {
      const aBad = a.finalAvgMs <= 0;
      const bBad = b.finalAvgMs <= 0;
      if (aBad && !bBad) return 1;
      if (!aBad && bBad) return -1;
      if (aBad && bBad) return 0;
      return a.finalAvgMs - b.finalAvgMs;
    });

    const rankings = entries.map((e, i) => ({
      peerId: e.peerId,
      nickname: e.nickname,
      rank: i + 1,
      avgMs: e.finalAvgMs,
      foulCount: e.foulCount,
    }));

    const winnerPeerId = rankings[0]?.peerId ?? null;

    const baseSummary: Record<string, unknown> = {
      gameId: 'reflex',
      totalPlayers: rankings.length,
      rankings,
    };

    // 각 피어에게 시점별 GameResult 전송
    for (const p of this.ctx.players) {
      if (p.peerId === this.myPeerId) continue;
      let myWinner: GameResult['winner'];
      if (p.role === 'spectator') {
        myWinner = 'opponent';
      } else if (winnerPeerId === null) {
        myWinner = null;
      } else {
        myWinner = winnerPeerId === p.peerId ? 'me' : 'opponent';
      }
      const rank = rankings.find(r => r.peerId === p.peerId)?.rank ?? rankings.length;
      const peerResult: GameResult = {
        winner: myWinner,
        summary: { ...baseSummary, myPeerId: p.peerId, rank },
      };
      this.ctx.sendToPeer(encodeEnd(peerResult), { target: p.peerId });
    }

    // 호스트 본인
    const myRank = rankings.find(r => r.peerId === this.myPeerId)?.rank ?? rankings.length;
    const myResult: GameResult = {
      winner:
        winnerPeerId === null ? null :
        winnerPeerId === this.myPeerId ? 'me' : 'opponent',
      summary: { ...baseSummary, myPeerId: this.myPeerId, rank: myRank },
    };
    this.ctx.endGame(myResult);
  }
}

export function createReflexGame(): GameModule {
  return new ReflexGame();
}
