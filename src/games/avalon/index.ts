/**
 * 아발론 GameModule — 조립 (호스트 authoritative).
 *
 * 호스트가 역할 배분 / 원정대 투표 집계 / 원정 결과 판정 / 암살 판정을 단독 관리.
 * 비밀(내 역할·밤 지식)은 sync 에 안 담고 각 peer 에게만 targeted 로 전송.
 *
 * 흐름: 역할배정(deal) → [원정대선발(team) → 찬반투표(vote) → 원정(quest)] ×최대5 → (암살) → 결과(result).
 *  - 투표 승인 → 원정 진행. 거부 → 리더 시계방향, 5연속 거부 시 악 승리.
 *  - 원정 3성공 → 암살 페이즈(암살자가 멀린 지목). 3실패 → 즉시 악 승리.
 */

import { t } from '../../core/i18n';
import type { GameModule, GameContext, GameMessage, GameResult, Player } from '../types';
import { sound } from '../../core/sound';
import {
  setupFor, teamSizeFor, failsRequiredFor, dealRoles, computeKnowledge,
  tallyVote, resolveQuest, countQuests, teamOf, ROLE_META,
  MIN_PLAYERS, QUEST_COUNT, WINS_NEEDED, MAX_REJECTS,
  type Role, type Knowledge, type Vote, type QuestCard, type PublicState,
  type RevealData, type Team, type EndReason,
} from './rules';
import {
  encodeHello, decodeHello, encodeSync, decodeSync,
  encodeRole, decodeRole, encodeInfo, decodeInfo,
  encodeReady, decodeReady, encodePickTeam, decodePickTeam,
  encodeVote, decodeVote, encodeQuestCard, decodeQuestCard,
  encodeAssassin, decodeAssassin,
  encodeEnd, decodeEnd,
} from './netSync';
import { AvalonRenderer, type AvRenderState } from './render';

const DUMMY_PREFIX = '__av_dummy_';
const DEAL_TIMEOUT_MS = 60_000;
const VOTE_MS = 45_000;
const VOTE_REVEAL_MS = 5_000;
const QUEST_MS = 45_000;
const ASSASSIN_MS = 60_000;
const DUMMY_DELAY_MS = 1_000;


class AvalonModule implements GameModule {
  private ctx!: GameContext;
  private renderer!: AvalonRenderer;
  private myPeerId = '';
  private isHost = false;
  private isSpectator = false;

  // 공개 상태 (전원 공유)
  private state!: PublicState;

  // 내 로컬 상태 (모든 클라)
  private myRole: Role | null = null;
  private knowledge: Knowledge | null = null;
  private confirmedDeal = false;
  /** 내가 마지막으로 투표한 제안 번호(state.attempt). 현재 제안과 같으면 "투표 완료" */
  private myVoteAttempt = 0;
  /** 내가 마지막으로 원정 카드를 낸 라운드. 현재 라운드와 같으면 "제출 완료" */
  private myQuestRound = -1;
  private assassinDone = false;
  private lastHelloAt = 0;
  // ── 내가 보낸 입력 값 보관 (호스트에 유실 시 재전송용, 멱등) ──
  private myVoteValue: Vote | null = null;
  private myCardValue: QuestCard | null = null;
  private myPickedTeam: string[] | null = null;
  private myPickAttempt = 0;
  private myAssassinTarget: string | null = null;
  private lastActionResendAt = 0;

  // ── 호스트 전용 비밀 상태 ──
  private roles: Record<string, Role> = {};
  private knowledgeMap: Record<string, Knowledge> = {};
  private readySet = new Set<string>();
  private hostVotes: Record<string, Vote> = {};
  private questCards: Record<string, QuestCard> = {};
  private hostAssassinTarget: string | null = null;
  private phaseDeadline = 0;
  private teamMs = 90_000;

  // 표시 타이머 (각 클라 로컬 카운트다운)
  private displayDeadline = 0;
  private lastPhaseKey = '';
  private rafId: number | null = null;
  private dummyTimer: number | null = null;
  private destroyed = false;
  private ended = false;
  private pendingResult: GameResult | null = null;
  private paused = false;
  private pauseStart = 0;

  // ============================================
  // 시작
  // ============================================
  start(ctx: GameContext): void {
    this.ctx = ctx;
    this.myPeerId = ctx.myPlayerId;
    this.isHost = ctx.role === 'host';
    this.isSpectator = ctx.isSpectator === true;
    this.teamMs = Math.max(30, Number(ctx.roomOptions['discuss'] ?? '90')) * 1000;

    this.renderer = new AvalonRenderer(ctx.canvas, {
      onReady: () => this.doReady(),
      onPickTeam: (t) => this.doPickTeam(t),
      onVote: (v) => this.doVote(v),
      onQuestCard: (c) => this.doQuestCard(c),
      onAssassin: (t) => this.doAssassin(t),
      onResultNext: () => this.doResultNext(),
    });
    sound.startBgm('apple-game');

    if (this.isHost) {
      const realPlayers = orderPlayersHostFirst(ctx.players.filter((p) => p.role === 'player'))
        .map((p) => ({ peerId: p.peerId, nickname: p.nickname }));
      const players = [...realPlayers];
      // 솔로 프리뷰 — 최소 인원까지 봇으로 채움 (자동 진행)
      let d = 1;
      while (players.length < MIN_PLAYERS) {
        players.push({ peerId: `${DUMMY_PREFIX}${d}__`, nickname: t('봇 {0}', String.fromCharCode(64 + d)) });
        d += 1;
      }
      this.startDealAsHost(players);
    } else {
      this.state = emptyState();
      this.ctx.sendToPeer(encodeHello(this.myPeerId));
      this.lastHelloAt = performance.now();
    }
    this.rafId = requestAnimationFrame(this.loop);
  }

  // ============================================
  // 메시지 수신
  // ============================================
  onPeerMessage(msg: GameMessage): void {
    if (this.destroyed) return;

    const hello = decodeHello(msg);
    if (hello) { if (this.isHost) this.sendStateTo(hello.peerId); return; }

    const sync = decodeSync(msg);
    if (sync) { if (!this.isHost) { this.state = sync; this.render(); } return; }

    const role = decodeRole(msg);
    if (role) { if (!this.isHost) { this.myRole = role.role; this.render(); } return; }

    const info = decodeInfo(msg);
    if (info) { if (!this.isHost) { this.knowledge = info.info; this.render(); } return; }

    const end = decodeEnd(msg);
    if (end) { if (!this.isHost) { this.pendingResult = end; this.render(); } return; }

    // 호스트만 처리하는 클라 요청
    if (this.isHost) {
      const ready = decodeReady(msg);
      if (ready) { this.handleReady(ready.from); return; }
      const pick = decodePickTeam(msg);
      if (pick) { this.handlePickTeam(pick.from, pick.team); return; }
      const vote = decodeVote(msg);
      if (vote) { this.handleVote(vote.from, vote.vote); return; }
      const quest = decodeQuestCard(msg);
      if (quest) { this.handleQuestCard(quest.from, quest.card); return; }
      const assassin = decodeAssassin(msg);
      if (assassin) { this.handleAssassin(assassin.from, assassin.target); return; }
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.ended = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.dummyTimer !== null) window.clearTimeout(this.dummyTimer);
    this.renderer?.destroy();
    sound.stopBgm();
  }

  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) this.pauseStart = performance.now();
    else if (this.pauseStart > 0) {
      const delta = performance.now() - this.pauseStart;
      if (this.phaseDeadline > 0) this.phaseDeadline += delta;
      if (this.displayDeadline > 0) this.displayDeadline += delta;
      this.pauseStart = 0;
    }
  }

  onPeerLeft(peerId: string): void {
    if (!this.isHost || this.destroyed || this.ended) return;
    if (!this.present().includes(peerId)) return; // 관전자
    const s = this.state;
    const wasLeader = s.players[s.leaderIdx]?.peerId === peerId;
    s.gone.push(peerId);

    // 한 진영이 통째로 비면 더 할 게 없다 — 남은 진영 승리
    const sides = new Set(this.present().map((id) => teamOf(this.roles[id]!)));
    if (sides.size < 2) {
      this.finish(this.buildReveal(sides.has('good') ? 'good' : 'evil', 'left', null, this.findRole('merlin')));
      return;
    }

    // 좌석은 남겨두고, 진행이 그 사람을 기다리던 자리만 비운다.
    switch (s.phase) {
      case 'deal':
        this.readySet.delete(peerId);
        s.readyCount = this.readySet.size;
        if (wasLeader) this.advanceLeader();
        break;
      case 'team':
        // 리더가 나갔으면 다음 리더로 넘긴다. 아니어도 뽑을 수 있는 인원이 줄었을 수 있다
        if (wasLeader) this.advanceLeader();
        if (wasLeader || s.teamSize > this.present().length) { this.beginTeamPhase(); return; }
        break;
      case 'vote':
        if (!s.votes) delete this.hostVotes[peerId];
        this.dropFromTeam(peerId);
        // 원정대가 통째로 사라졌으면 다시 뽑는다
        if (s.proposedTeam.length === 0) {
          if (wasLeader) this.advanceLeader();
          this.beginTeamPhase();
          return;
        }
        break;
      case 'quest':
        // 이미 낸 카드는 살려둔다. 안 냈으면 그 사람 몫 없이 판정한다
        if (!(peerId in this.questCards)) this.dropFromTeam(peerId);
        if (s.proposedTeam.length === 0) {
          this.advanceLeader();
          this.beginTeamPhase();
          return;
        }
        break;
      case 'assassin':
        if (this.roles[peerId] === 'assassin') { this.resolveAssassin(); return; }
        break;
    }
    this.sync();
    this.render();
    this.maybeStartRound();
    this.maybeResolveVote();
    this.maybeResolveQuest();
  }

  private dropFromTeam(peerId: string): void {
    this.state.proposedTeam = this.state.proposedTeam.filter((id) => id !== peerId);
  }

  // ============================================
  // 루프 (표시 타이머 + 호스트 데드라인)
  // ============================================
  private loop = (): void => {
    this.rafId = requestAnimationFrame(this.loop);
    if (this.destroyed) return;
    const now = performance.now();

    if (this.isHost && !this.paused && !this.ended && this.phaseDeadline > 0 && now > this.phaseDeadline) {
      this.phaseDeadline = 0;
      this.onPhaseTimeout();
    }

    // 게스트: 역할 못 받았으면 hello 재전송 (합류/전환 유실 복구)
    if (!this.isHost && !this.isSpectator && this.myRole === null && now - this.lastHelloAt > 2000) {
      this.lastHelloAt = now;
      this.ctx.sendToPeer(encodeHello(this.myPeerId));
    }

    // 게스트: 내 입력(확인/투표/원정카드/선발/암살)이 호스트에 유실되면 페이즈가 안 넘어감.
    // 아직 그 페이즈에 머물러 있으면 주기적으로 재전송한다 (호스트 핸들러가 전부 중복 무시라 멱등).
    // ※ 5명 실플레이에서 한 명의 "확인"이 유실돼 deal 에서 영구 대기하던 버그 방지.
    if (!this.isHost && !this.isSpectator && this.state && now - this.lastActionResendAt > 2500) {
      const s = this.state;
      const amLeader = s.players[s.leaderIdx]?.peerId === this.myPeerId;
      let resent = true;
      if (s.phase === 'deal' && this.confirmedDeal) {
        this.ctx.sendToPeer(encodeReady(this.myPeerId));
      } else if (s.phase === 'team' && amLeader && this.myPickAttempt === s.attempt && this.myPickedTeam) {
        this.ctx.sendToPeer(encodePickTeam(this.myPeerId, this.myPickedTeam));
      } else if (s.phase === 'vote' && !s.votes && this.myVoteAttempt === s.attempt && this.myVoteValue) {
        this.toHost(encodeVote(this.myPeerId, this.myVoteValue));
      } else if (s.phase === 'quest' && this.myQuestRound === s.roundIdx
                 && s.proposedTeam.includes(this.myPeerId) && this.myCardValue) {
        this.toHost(encodeQuestCard(this.myPeerId, this.myCardValue));
      } else if (s.phase === 'assassin' && this.myRole === 'assassin' && this.assassinDone && this.myAssassinTarget) {
        this.toHost(encodeAssassin(this.myPeerId, this.myAssassinTarget));
      } else {
        resent = false;
      }
      if (resent) this.lastActionResendAt = now;
    }

    // 표시 타이머 — 페이즈 전환 시 로컬 카운트다운 재설정 (deal / 투표 집계공개 중엔 숨김)
    if (this.state) {
      const s = this.state;
      const revealed = s.phase === 'vote' && s.votes != null;
      const phaseKey = `${s.phase}:${s.attempt}:${revealed}`;
      if (phaseKey !== this.lastPhaseKey) {
        this.lastPhaseKey = phaseKey;
        const dur = revealed ? 0
          : s.phase === 'team' ? this.teamMs
          : s.phase === 'vote' ? VOTE_MS
          : s.phase === 'quest' ? QUEST_MS
          : s.phase === 'assassin' ? ASSASSIN_MS : 0;
        this.displayDeadline = dur > 0 ? this.clock() + (s.remainMs ?? dur) : 0;
      }
      const renderNow = this.paused && this.pauseStart > 0 ? this.pauseStart : now;
      const remainMs = this.displayDeadline > 0 ? Math.max(0, this.displayDeadline - renderNow) : 0;
      this.render(remainMs);
    }
  };

  private onPhaseTimeout(): void {
    switch (this.state.phase) {
      case 'deal': this.startRound(0); break;
      case 'team': this.autoPickTeam(); break;
      case 'vote': if (this.state.votes) this.applyVoteResult(); else this.resolveVote(); break;
      case 'quest': this.resolveQuest(); break;
      case 'assassin': this.resolveAssassin(); break;
    }
  }

  // ============================================
  // 렌더
  // ============================================
  private render(remainMs = 0): void {
    if (!this.state) return;
    const rs: AvRenderState = {
      state: this.state,
      myPeerId: this.myPeerId,
      isHost: this.isHost,
      isSpectator: this.isSpectator,
      myRole: this.myRole,
      knowledge: this.knowledge,
      remainMs,
      confirmedDeal: this.confirmedDeal,
      votedThisRound: this.myVoteAttempt === this.state.attempt,
      submitted: this.myQuestRound === this.state.roundIdx,
      assassinDone: this.assassinDone,
    };
    try { this.renderer.render(rs); } catch (err) { console.error('[avalon] render 실패', err); }
  }

  private sync(): void {
    if (this.isHost) this.ctx.sendToPeer(encodeSync(this.state));
  }

  // ============================================
  // 클라 → (호스트) 입력
  // ============================================
  private doReady(): void {
    if (this.confirmedDeal) return;
    this.confirmedDeal = true;
    if (this.isHost) this.handleReady(this.myPeerId);
    else this.ctx.sendToPeer(encodeReady(this.myPeerId));
    this.render();
  }

  private doPickTeam(team: string[]): void {
    this.myPickedTeam = [...team];
    this.myPickAttempt = this.state.attempt;
    if (this.isHost) this.handlePickTeam(this.myPeerId, team);
    else this.ctx.sendToPeer(encodePickTeam(this.myPeerId, team));
  }

  private doVote(vote: Vote): void {
    if (this.myVoteAttempt === this.state.attempt) return;
    this.myVoteAttempt = this.state.attempt;
    this.myVoteValue = vote;
    if (this.isHost) this.handleVote(this.myPeerId, vote);
    else this.toHost(encodeVote(this.myPeerId, vote));
    this.render();
  }

  private doQuestCard(card: QuestCard): void {
    if (this.myQuestRound === this.state.roundIdx) return;
    this.myQuestRound = this.state.roundIdx;
    this.myCardValue = card;
    if (this.isHost) this.handleQuestCard(this.myPeerId, card);
    else this.toHost(encodeQuestCard(this.myPeerId, card));
    this.render();
  }

  private doAssassin(target: string): void {
    if (this.assassinDone) return;
    this.assassinDone = true;
    this.myAssassinTarget = target;
    if (this.isHost) this.handleAssassin(this.myPeerId, target);
    else this.toHost(encodeAssassin(this.myPeerId, target));
    this.render();
  }

  private doResultNext(): void {
    if (this.pendingResult && !this.destroyed) this.ctx.endGame(this.pendingResult);
  }

  // ============================================
  // 호스트: deal 페이즈
  // ============================================
  private startDealAsHost(players: { peerId: string; nickname: string }[]): void {
    const seats = players.map((p) => p.peerId);
    const deck = setupFor(players.length);
    this.roles = dealRoles(seats, deck, () => Math.random());
    this.knowledgeMap = computeKnowledge(this.roles, () => Math.random());
    const n = players.length;
    const firstLeader = Math.floor(Math.random() * n);

    this.state = {
      phase: 'deal', players, gone: [], attempt: 0,
      leaderIdx: firstLeader,
      roundIdx: 0,
      teamSize: teamSizeFor(n, 0),
      failsRequired: failsRequiredFor(n, 0),
      rejectCount: 0,
      proposedTeam: [],
      votes: null,
      lastVoteResult: null,
      questResults: Array(QUEST_COUNT).fill(null),
      questFailCounts: Array(QUEST_COUNT).fill(null),
      readyCount: 0,
      submitCount: 0,
      reveal: null,
    };

    // 각자에게 역할 + 밤 지식 전송 (호스트 자신 포함, 더미는 스킵)
    for (const p of players) {
      if (p.peerId === this.myPeerId) {
        this.myRole = this.roles[p.peerId]!;
        this.knowledge = this.knowledgeMap[p.peerId]!;
      } else if (!isDummy(p.peerId)) {
        this.ctx.sendToPeer(encodeRole(this.roles[p.peerId]!), { target: p.peerId });
        this.ctx.sendToPeer(encodeInfo(this.knowledgeMap[p.peerId]!), { target: p.peerId });
      }
      if (isDummy(p.peerId)) this.readySet.add(p.peerId);
    }
    // 관전자는 신 시점 — 전원의 정체를 알고 본다. 선악 구도가 보여야 구경할 맛이 있다.
    this.ctx.publishSpectatorInfo(players.map((p) => ({
      label: p.nickname,
      value: ROLE_META[this.roles[p.peerId]!].name,
      hot: ROLE_META[this.roles[p.peerId]!].team === 'evil',
    })));

    this.state.readyCount = this.readySet.size;
    this.phaseDeadline = this.clock() + DEAL_TIMEOUT_MS;
    this.sync();
    this.render();
    sound.play('pop');
    this.maybeStartRound();
  }

  private handleReady(from: string): void {
    if (this.state.phase !== 'deal' || this.readySet.has(from)) return;
    this.readySet.add(from);
    this.state.readyCount = this.readySet.size;
    this.sync();
    this.maybeStartRound();
  }

  private maybeStartRound(): void {
    if (this.state.phase !== 'deal') return;
    if (this.present().every((id) => this.readySet.has(id))) this.startRound(0);
  }

  // ============================================
  // 호스트: 라운드 (team → vote → quest)
  // ============================================
  private startRound(roundIdx: number): void {
    const n = this.state.players.length;
    this.state.roundIdx = roundIdx;
    this.state.failsRequired = failsRequiredFor(n, roundIdx);
    this.state.rejectCount = 0;
    this.beginTeamPhase();
  }

  private beginTeamPhase(): void {
    this.state.phase = 'team';
    this.state.attempt += 1;
    // 많이 나가서 정원을 못 채우면 남은 인원이 전부 간다
    this.state.teamSize = Math.min(
      teamSizeFor(this.state.players.length, this.state.roundIdx), this.present().length,
    );
    this.state.proposedTeam = [];
    this.state.votes = null;
    this.state.lastVoteResult = null;
    this.phaseDeadline = this.clock() + this.teamMs;
    this.sync();
    this.render();
    this.scheduleDummies();
  }

  private handlePickTeam(from: string, team: string[]): void {
    if (this.state.phase !== 'team') return;
    if (this.state.players[this.state.leaderIdx]?.peerId !== from) return; // 리더만
    // 유효성: 인원 수 일치 · 중복 없음 · 전부 실제 플레이어
    const uniq = [...new Set(team)];
    if (uniq.length !== this.state.teamSize) return;
    if (!uniq.every((pid) => this.present().includes(pid))) return;
    this.state.proposedTeam = uniq;
    this.startVotePhase();
  }

  /** 리더가 시간 안에 안 뽑으면 앞에서부터 teamSize 명 자동 선발 */
  private autoPickTeam(): void {
    if (this.state.phase !== 'team') return;
    this.state.proposedTeam = this.present().slice(0, this.state.teamSize);
    this.startVotePhase();
  }

  private startVotePhase(): void {
    this.state.phase = 'vote';
    this.state.votes = null;
    this.hostVotes = {};
    this.phaseDeadline = this.clock() + VOTE_MS;
    this.sync();
    this.render();
    this.scheduleDummies();
  }

  private handleVote(from: string, vote: Vote): void {
    if (this.state.phase !== 'vote' || this.state.votes) return; // 집계 공개 후엔 무시
    if (!this.present().includes(from)) return;
    if (from in this.hostVotes) return;
    this.hostVotes[from] = vote;
    this.maybeResolveVote();
  }

  private maybeResolveVote(): void {
    if (this.state.phase !== 'vote' || this.state.votes) return;
    if (this.present().every((id) => id in this.hostVotes)) this.resolveVote();
  }

  /** 투표 집계 → 결과를 공개하고 잠깐(VOTE_REVEAL_MS) 보여준 뒤 applyVoteResult */
  private resolveVote(): void {
    if (this.state.phase !== 'vote' || this.ended) return;
    // 미투표자는 반대로 처리 (backstop)
    for (const id of this.present()) if (!(id in this.hostVotes)) this.hostVotes[id] = 'reject';
    const result = tallyVote(this.hostVotes);
    this.state.votes = { ...this.hostVotes };
    this.state.lastVoteResult = result;
    this.phaseDeadline = this.clock() + VOTE_REVEAL_MS;
    this.sync();
    this.render();
    sound.play(result === 'approve' ? 'pop' : 'button_click');
  }

  /** 집계 공개가 끝난 뒤 실제 진행 */
  private applyVoteResult(): void {
    if (this.state.phase !== 'vote') return;
    const approved = this.state.lastVoteResult === 'approve';
    this.state.votes = null;
    if (approved) {
      this.state.rejectCount = 0;
      this.startQuestPhase();
    } else {
      this.state.rejectCount += 1;
      if (this.state.rejectCount >= MAX_REJECTS) {
        this.finishEvil('reject5');
        return;
      }
      this.advanceLeader();
      this.beginTeamPhase();
    }
  }

  private advanceLeader(): void {
    // 나간 사람에겐 리더가 안 돌아간다
    do {
      this.state.leaderIdx = (this.state.leaderIdx + 1) % this.state.players.length;
    } while (this.state.gone.includes(this.state.players[this.state.leaderIdx]!.peerId));
  }

  // ============================================
  // 호스트: 원정 (quest)
  // ============================================
  private startQuestPhase(): void {
    this.state.phase = 'quest';
    this.questCards = {};
    this.state.submitCount = 0;
    this.phaseDeadline = this.clock() + QUEST_MS;
    this.sync();
    this.render();
    this.scheduleDummies();
  }

  private handleQuestCard(from: string, card: QuestCard): void {
    if (this.state.phase !== 'quest') return;
    if (!this.state.proposedTeam.includes(from)) return;
    if (from in this.questCards) return;
    // 선은 실패 불가 — 무조건 성공으로 교정
    const safe: QuestCard = teamOf(this.roles[from]!) === 'good' ? 'success' : card;
    this.questCards[from] = safe;
    this.state.submitCount = Object.keys(this.questCards).length;
    this.sync();
    this.render();
    this.maybeResolveQuest();
  }

  private maybeResolveQuest(): void {
    if (this.state.phase !== 'quest') return;
    if (this.state.proposedTeam.every((pid) => pid in this.questCards)) this.resolveQuest();
  }

  private resolveQuest(): void {
    if (this.state.phase !== 'quest' || this.ended) return;
    // 미제출자는 성공으로 처리 (backstop)
    for (const pid of this.state.proposedTeam) if (!(pid in this.questCards)) this.questCards[pid] = 'success';
    const cards = this.state.proposedTeam.map((pid) => this.questCards[pid]!);
    const { result, fails } = resolveQuest(cards, this.state.failsRequired);
    const ri = this.state.roundIdx;
    this.state.questResults[ri] = result;
    this.state.questFailCounts[ri] = fails;
    this.sync();
    this.render();
    sound.play(result === 'success' ? 'goal' : 'button_click');

    const { success, fail } = countQuests(this.state.questResults);
    if (fail >= WINS_NEEDED) { this.finishEvil('quests'); return; }
    if (success >= WINS_NEEDED) { this.startAssassinPhase(); return; }
    // 다음 라운드
    this.advanceLeader();
    this.startRound(ri + 1);
  }

  // ============================================
  // 호스트: 암살 · 종료
  // ============================================
  private startAssassinPhase(): void {
    this.state.phase = 'assassin';
    this.hostAssassinTarget = null;
    // 암살자가 이미 나갔으면 지목할 사람이 없다
    if (this.state.gone.includes(this.findRole('assassin') ?? '')) { this.resolveAssassin(); return; }
    this.phaseDeadline = this.clock() + ASSASSIN_MS;
    this.sync();
    this.render();
    this.scheduleDummies();
  }

  private handleAssassin(from: string, target: string): void {
    if (this.state.phase !== 'assassin' || this.ended) return;
    if (this.roles[from] !== 'assassin') return;
    if (!this.state.players.some((p) => p.peerId === target)) return;
    this.hostAssassinTarget = target;
    this.resolveAssassin();
  }

  private resolveAssassin(): void {
    if (this.state.phase !== 'assassin' || this.ended) return;
    const merlinPeer = this.findRole('merlin');
    const target = this.hostAssassinTarget;
    const hit = target != null && this.roles[target] === 'merlin';
    const side: Team = hit ? 'evil' : 'good';
    this.finish(this.buildReveal(side, 'assassin', target, merlinPeer));
  }

  /** 악 승리로 종료 (3원정 실패 / 5연속 거부) */
  private finishEvil(reason: EndReason): void {
    this.finish(this.buildReveal('evil', reason, null, this.findRole('merlin')));
  }

  private buildReveal(side: Team, reason: EndReason, assassinTarget: string | null, merlinPeer: string | null): RevealData {
    return {
      roles: { ...this.roles },
      questResults: [...this.state.questResults],
      winningSide: side,
      reason,
      assassinTarget,
      merlinPeer,
    };
  }

  private finish(reveal: RevealData): void {
    if (this.ended) return;
    this.ended = true;
    this.state.phase = 'result';
    this.state.reveal = reveal;
    this.phaseDeadline = 0;
    this.sync();
    this.render();
    sound.play(reveal.winningSide === 'good' ? 'goal' : 'button_click');
    // 각 peer 에게 자기 결과 전송 (자동 이동 대신 각자 "다음" 버튼)
    for (const p of this.ctx.players) {
      if (p.peerId === this.myPeerId || isDummy(p.peerId)) continue;
      this.ctx.sendToPeer(encodeEnd(this.resultFor(reveal, p.peerId, p.role === 'spectator')), { target: p.peerId });
    }
    this.pendingResult = this.resultFor(reveal, this.myPeerId, this.isSpectator);
    this.render();
  }

  private resultFor(reveal: RevealData, peerId: string, spectator: boolean): GameResult {
    const role = reveal.roles[peerId] ?? null;
    const side = role ? teamOf(role) : null;
    const iWon = !spectator && side === reveal.winningSide;
    return {
      winner: spectator ? null : (iWon ? 'me' : 'opponent'),
      summary: {
        gameId: 'avalon',
        myPeerId: peerId,
        winningSide: reveal.winningSide,
        iWon,
        myRole: role,
        myRoleName: role ? ROLE_META[role].name : null,
        reason: reveal.reason,
        questResults: reveal.questResults,
        players: this.state.players.map((p) => {
          const r = reveal.roles[p.peerId] ?? null;
          return {
            peerId: p.peerId,
            nickname: p.nickname,
            role: r,
            roleName: r ? ROLE_META[r].name : null,
            side: r ? teamOf(r) : null,
          };
        }),
      },
    };
  }

  // ============================================
  // 더미 AI (솔로 프리뷰)
  // ============================================
  private scheduleDummies(): void {
    if (!this.isHost || this.ended) return;
    if (!this.state.players.some((p) => isDummy(p.peerId))) return;
    if (this.dummyTimer !== null) return;
    this.dummyTimer = window.setTimeout(() => {
      this.dummyTimer = null;
      if (this.destroyed || this.ended) return;
      this.driveDummies();
    }, DUMMY_DELAY_MS);
  }

  private driveDummies(): void {
    const dummies = this.state.players.filter((p) => isDummy(p.peerId)).map((p) => p.peerId);
    const s = this.state;
    if (s.phase === 'team') {
      // 리더가 봇이면 자동 선발 (봇 자신 + 무작위)
      const leader = s.players[s.leaderIdx]?.peerId;
      if (leader && isDummy(leader)) {
        const pool = s.players.map((p) => p.peerId).filter((x) => x !== leader);
        const team = [leader, ...shufflePick(pool, s.teamSize - 1)];
        this.handlePickTeam(leader, team);
      }
    } else if (s.phase === 'vote' && !s.votes) {
      for (const d of dummies) if (!(d in this.hostVotes)) this.handleVote(d, 'approve'); // 봇은 찬성 (진행 위주)
    } else if (s.phase === 'quest') {
      for (const d of dummies) {
        if (!s.proposedTeam.includes(d) || d in this.questCards) continue;
        this.handleQuestCard(d, 'success');
      }
    } else if (s.phase === 'assassin') {
      const assassin = this.findRole('assassin');
      if (assassin && isDummy(assassin)) {
        const others = s.players.map((p) => p.peerId).filter((x) => x !== assassin);
        this.handleAssassin(assassin, pick(others));
      }
    }
  }

  // ============================================
  // 헬퍼
  // ============================================
  private sendStateTo(peerId: string): void {
    this.ctx.sendToPeer(encodeSync({ ...this.state, remainMs: Math.max(0, this.phaseDeadline - this.clock()) }), { target: peerId });
    if (this.roles[peerId]) this.ctx.sendToPeer(encodeRole(this.roles[peerId]!), { target: peerId });
    if (this.state.reveal) {
      const spectator = !this.roles[peerId];
      this.ctx.sendToPeer(encodeEnd(this.resultFor(this.state.reveal, peerId, spectator)), { target: peerId });
    }
    if (this.knowledgeMap[peerId]) this.ctx.sendToPeer(encodeInfo(this.knowledgeMap[peerId]!), { target: peerId });
  }

  private findRole(role: Role): string | null {
    return Object.keys(this.roles).find((pid) => this.roles[pid] === role) ?? null;
  }

  /** 아직 남아 있는 사람들 */
  private present(): string[] {
    return this.state.players.map((p) => p.peerId).filter((id) => !this.state.gone.includes(id));
  }

  /** 호스트에게만 보낸다. 대상 없이 보내면 호스트가 다른 게스트에게도 중계해서 비밀이 새어 나간다 */
  private toHost(msg: GameMessage): void {
    this.ctx.sendToPeer(msg, { target: this.ctx.players.find((p) => p.isHost)?.peerId });
  }

  /** 제한 시간용 시계 — 정지 중엔 멈춘 시각. 그 사이 새로 건 타이머가 재개할 때 두 번 밀리지 않게 */
  private clock(): number {
    return this.paused && this.pauseStart > 0 ? this.pauseStart : performance.now();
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

function emptyState(): PublicState {
  return {
    phase: 'deal', players: [], gone: [], attempt: 0, leaderIdx: 0, roundIdx: 0, teamSize: 0, failsRequired: 1,
    rejectCount: 0, proposedTeam: [], votes: null, lastVoteResult: null,
    questResults: Array(QUEST_COUNT).fill(null), questFailCounts: Array(QUEST_COUNT).fill(null),
    readyCount: 0, submitCount: 0, reveal: null,
  };
}

function isDummy(peerId: string): boolean {
  return peerId.startsWith(DUMMY_PREFIX);
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!;
}

function shufflePick<T>(arr: T[], n: number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a.slice(0, Math.max(0, n));
}

export function createAvalonGame(): GameModule {
  return new AvalonModule();
}
