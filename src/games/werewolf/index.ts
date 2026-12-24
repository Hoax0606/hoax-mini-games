/**
 * 한밤의 늑대인간 GameModule — 조립 (호스트 authoritative).
 *
 * 호스트가 카드 배분 / 밤 순서 진행 / 카드 교환 / 투표 집계 / 승패 판정을 단독 관리.
 * 비밀(내 역할·밤에 본 것)은 sync 에 안 담고 각 peer 에게만 targeted 로 전송.
 *
 * 흐름: 역할배정(deal) → 밤(night, 역할 순서대로) → 낮 토론(day) → 투표(vote) → 결과(result).
 *
 * 밤 행동 규칙:
 *  - 밤 행동은 "처음 받은 역할(origRole)" 기준. 카드가 바뀌어도 원래 역할대로 행동.
 *  - 정보를 받는 역할(늑대/예언자/강도/불면증)은 결과를 보고 "확인" 해야 다음으로 진행.
 *  - 눈 감고 하는 역할(말썽쟁이/주정뱅이)은 선택 즉시 진행.
 *  - 세팅에 있는 밤-행동 역할은 카드가 가운데에만 있어도 스텝을 진행(잠깐 대기) — 정보 은폐.
 */

import type { GameModule, GameContext, GameMessage, GameResult, Player } from '../types';
import { sound } from '../../core/sound';
import { t } from '../../core/i18n';
import {
  dealCards, setupFor, nightStepsForSetup, tallyVotes, resolveHunterDeaths, computeWin, teamOf,
  validateFreeSetup, ROLE_META, MIN_PLAYERS, CENTER_COUNT, CHAT_KEEP,
  type Role, type SecretDeal, type PublicState, type ChatLine, type RevealData,
} from './rules';
import {
  encodeHello, decodeHello,
  encodeSync, decodeSync,
  encodeRole, decodeRole,
  encodeReady, decodeReady,
  encodeAct, decodeAct,
  encodeNightInfo, decodeNightInfo,
  encodeChat, decodeChat,
  encodeVote, decodeVote,
  encodeEnd, decodeEnd,
  type NightAction, type NightInfo,
} from './netSync';
import { WerewolfRenderer, type WwRenderState } from './render';

const DUMMY_PREFIX = '__ww_dummy_';
const DEAL_TIMEOUT_MS = 40_000;
const NIGHT_STEP_MS = 30_000;
const VOTE_MS = 40_000;
const DUMMY_DELAY_MS = 900;
/** 카드가 가운데에만 있는 밤 스텝의 대기 시간(정보 은폐용, 랜덤) */
const MASK_MIN_MS = 2_500;
const MASK_MAX_MS = 4_500;

const DUMMY_CHATS = (): string[] => [t('난 마을사람이야 ㅋㅋ'), t('음… 누가 수상한데'), t('난 아님 진짜로'), t('예언자 나와봐')];

class WerewolfModule implements GameModule {
  private ctx!: GameContext;
  private renderer!: WerewolfRenderer;
  private myPeerId = '';
  private isHost = false;
  private isSpectator = false;

  // 공개 상태 (전원 공유)
  private state!: PublicState;

  // 내 로컬 상태 (모든 클라)
  private myOrigRole: Role | null = null;
  private memos: NightInfo[] = [];
  private confirmedDeal = false;
  /** 내가 '바로 투표'를 누른 상태인가 (내 화면 표시용) */
  private mySkip = false;
  private actedNight = false;
  private voted = false;
  // ── 끊긴 사이 사라졌을 수 있는 내 입력 (다시 붙으면 재전송) ──
  private lastAct: { step: number; action: NightAction } | null = null;
  private myVote = '';
  private lastHelloAt = 0;
  /** 호스트만 씀 — 채팅 줄에 붙일 다음 일련번호 */
  private chatSeq = 0;

  // ── 호스트 전용 비밀 상태 ──
  private deal!: SecretDeal;
  private hostMemos: Record<string, NightInfo[]> = {}; // peer 별 밤 정보 (유실 재전송용)
  private nightSteps: Role[] = [];
  private stepIdx = 0;
  private readySet = new Set<string>();
  /** 낮 토론에서 '바로 투표'를 누른 사람들 */
  private skipSet = new Set<string>();
  // 랜덤(자유) 모드: 호스트가 setup 페이즈에서 고르는 카드 구성
  private freeMode = false;
  private setupDeck: Role[] = [];
  private pendingPlayers: { peerId: string; nickname: string }[] = [];
  private stepChosen = new Set<string>(); // 이번 스텝에서 정보 선택을 이미 한 actor
  private stepDone = new Set<string>();    // 이번 스텝에서 완료한 actor
  private hostVotes: Record<string, string> = {};
  private phaseDeadline = 0;
  private stepAdvancing = false;
  /** 결과 공개용 밤 행동/교환 로그 (호스트가 밤 동안 기록) */
  private hostNightLog: string[] = [];
  private hostSwapLog: string[] = [];

  // 타이머
  private dayMs = 180_000;
  private displayDeadline = 0;
  private lastPhaseKey = '';
  private rafId: number | null = null;
  private dummyTimer: number | null = null;
  private destroyed = false;
  private ended = false;
  /** 결과 화면에서 "다음"을 누르면 이 결과로 결과 화면 이동 (타이머 자동 이동 대신) */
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
    this.dayMs = Math.max(30, Number(ctx.roomOptions['discuss'] ?? '180')) * 1000;

    this.freeMode = ctx.roomOptions['mode'] === 'free';
    this.renderer = new WerewolfRenderer(ctx.canvas, {
      onReady: () => this.doReady(),
      onNightAct: (a) => this.doNightAct(a),
      onChat: (msg) => this.doChat(msg),
      onVote: (target) => this.doVote(target),
      onSetupAdd: (r) => this.setupAdd(r),
      onSetupRemove: (r) => this.setupRemove(r),
      onSetupStart: () => this.setupStart(),
      onResultNext: () => this.doResultNext(),
    });
    sound.startBgm('apple-game');

    if (this.isHost) {
      const realPlayers = orderPlayersHostFirst(ctx.players.filter((p) => p.role === 'player'))
        .map((p) => ({ peerId: p.peerId, nickname: p.nickname }));
      const players = [...realPlayers];
      // 솔로(AlphaTest) 프리뷰 — 최소 인원까지 더미로 채움 (자동 진행)
      let d = 1;
      while (players.length < MIN_PLAYERS) {
        players.push({ peerId: `${DUMMY_PREFIX}${d}__`, nickname: t('봇 {0}', String.fromCharCode(64 + d)) });
        d += 1;
      }
      this.pendingPlayers = players;
      if (this.freeMode) this.startSetupAsHost(players);
      else this.startDealAsHost(players);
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
    if (hello) {
      if (this.isHost) this.sendStateTo(hello.peerId);
      return;
    }

    const sync = decodeSync(msg);
    if (sync) {
      if (!this.isHost) {
        // 낮으로 넘어온 순간 내 '바로 투표' 표시를 초기화한다.
        // 게스트는 startDay 를 안 거치니까 여기서 맞춰준다.
        if (this.state.phase !== 'day' && sync.phase === 'day') this.mySkip = false;
        this.state = sync;
        this.render();
      }
      return;
    }

    const role = decodeRole(msg);
    if (role) {
      if (!this.isHost) { this.myOrigRole = role.role; this.render(); }
      return;
    }

    const info = decodeNightInfo(msg);
    if (info) {
      // 다시 붙으면 호스트가 본 것을 전부 다시 보낸다 — 이미 있는 건 넘긴다
      const dup = this.memos.some((m) => JSON.stringify(m) === JSON.stringify(info.info));
      if (!this.isHost && !dup) { this.memos.push(info.info); this.render(); }
      return;
    }

    const end = decodeEnd(msg);
    if (end) {
      if (this.isHost) return;
      this.pendingResult = end;
      // 결과 공개 없이 끝난 판(사람이 너무 많이 나감)은 '다음' 버튼이 없으니 바로 넘어간다
      if (this.state.phase === 'result') this.render();
      else this.doResultNext();
      return;
    }

    // 호스트만 처리하는 클라 요청
    if (this.isHost) {
      const ready = decodeReady(msg);
      if (ready) { this.handleReady(ready.from, ready.skip); return; }
      const act = decodeAct(msg);
      if (act) { this.handleAct(act.from, act.action); return; }
      const chat = decodeChat(msg);
      if (chat) { this.relayChat(chat.from, chat.nickname, chat.text); return; }
      const vote = decodeVote(msg);
      if (vote) { this.handleVote(vote.from, vote.target); return; }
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

  /** 다시 붙으면 상태를 새로 받고, 끊긴 사이 사라졌을 수 있는 내 입력도 다시 보낸다 */
  onReconnected(): void {
    this.ctx.sendToPeer(encodeHello(this.myPeerId));
    const s = this.state;
    if (s.phase === 'deal' && this.confirmedDeal) this.ctx.sendToPeer(encodeReady(this.myPeerId));
    else if (s.phase === 'night' && this.lastAct?.step === s.nightStep) this.toHost(encodeAct(this.myPeerId, this.lastAct.action));
    else if (s.phase === 'day') this.ctx.sendToPeer(encodeReady(this.myPeerId, this.mySkip));
    else if (s.phase === 'vote' && this.voted) this.toHost(encodeVote(this.myPeerId, this.myVote));
  }

  onPeerLeft(peerId: string): void {
    if (!this.isHost || this.destroyed || this.ended) return;
    if (!this.present().includes(peerId)) return; // 관전자

    if (this.state.phase === 'setup') {
      // 아직 카드를 안 나눴으니 자리째 뺀다. 카드 수는 방장이 새 인원에 맞춰 다시 고른다
      this.pendingPlayers = this.pendingPlayers.filter((p) => p.peerId !== peerId);
      this.state.players = this.pendingPlayers;
    } else {
      // 이탈자 자리는 남겨둠(카드는 그대로). 단, 아무도 그 사람을 기다리지 않는다.
      this.state.gone.push(peerId);
    }
    if (this.present().length < MIN_PLAYERS) { this.finishTooFew(); return; }

    this.readySet.delete(peerId);
    this.skipSet.delete(peerId);
    delete this.hostVotes[peerId];
    this.state.readyCount = this.readySet.size;
    if (this.state.phase === 'day') { this.afterSkipChange(); return; }
    this.sync();
    this.render();
    // 카드가 가운데에만 있는 척 기다리는 스텝은 그대로 둔다 (끝나는 시각으로 정보가 샌다)
    if (this.state.phase === 'night' && this.actorsOf(this.state.nightRole!).includes(peerId)) this.maybeAdvanceStep();
    this.maybeStartNight();
    this.maybeResolveVote();
  }

  // ============================================
  // 루프 (타이머 표시 + 호스트 데드라인)
  // ============================================

  private loop = (): void => {
    this.rafId = requestAnimationFrame(this.loop);
    if (this.destroyed) return;
    const now = performance.now();

    if (this.isHost && !this.paused && !this.ended && this.phaseDeadline > 0 && now > this.phaseDeadline) {
      this.phaseDeadline = 0;
      this.onPhaseTimeout();
    }

    // 게스트: 역할 못 받았으면 hello 재전송 (합류/전환 시 유실 복구)
    if (!this.isHost && !this.isSpectator && this.myOrigRole === null && now - this.lastHelloAt > 2000) {
      this.lastHelloAt = now;
      this.ctx.sendToPeer(encodeHello(this.myPeerId));
    }

    // 표시 타이머 — 낮/투표만 카운트다운 (밤은 숨김: 스텝 길이로 정보 새는 것 방지)
    const phaseKey = `${this.state?.phase}:${this.state?.nightStep}`;
    if (phaseKey !== this.lastPhaseKey) {
      this.lastPhaseKey = phaseKey;
      const dur = this.state?.phase === 'day' ? this.dayMs : this.state?.phase === 'vote' ? VOTE_MS : 0;
      this.displayDeadline = dur > 0 ? this.clock() + (this.state?.remainMs ?? dur) : 0;
    }
    const renderNow = this.paused && this.pauseStart > 0 ? this.pauseStart : now;
    const remainMs = this.displayDeadline > 0 ? Math.max(0, this.displayDeadline - renderNow) : 0;

    if (this.state) this.render(remainMs);
  };

  private onPhaseTimeout(): void {
    switch (this.state.phase) {
      case 'deal': this.startNight(); break;
      case 'night': this.forceCompleteStep(); break;
      case 'day': this.startVote(); break;
      case 'vote': this.resolveVote(); break;
    }
  }

  // ============================================
  // 렌더
  // ============================================

  private render(remainMs = 0): void {
    if (!this.state) return;
    const rs: WwRenderState = {
      state: this.state,
      myPeerId: this.myPeerId,
      isHost: this.isHost,
      isSpectator: this.isSpectator,
      myOrigRole: this.myOrigRole,
      memos: this.memos,
      remainMs,
      confirmedDeal: this.confirmedDeal,
      mySkip: this.mySkip,
      actedNight: this.actedNight,
      voted: this.voted,
    };
    try { this.renderer.render(rs); } catch (err) { console.error('[werewolf] render 실패', err); }
  }

  private sync(): void {
    if (this.isHost) this.ctx.sendToPeer(encodeSync(this.state));
  }

  // ============================================
  // 클라 → (호스트) 입력
  // ============================================

  private doReady(): void {
    // 낮에선 같은 버튼이 '바로 투표' 토글이다 — 한 번만 누르게 막으면 취소를 못 한다
    if (this.state.phase === 'day') {
      this.mySkip = !this.mySkip;
      if (this.isHost) this.handleReady(this.myPeerId, this.mySkip);
      else this.ctx.sendToPeer(encodeReady(this.myPeerId, this.mySkip));
      this.render();
      return;
    }
    if (this.confirmedDeal) return;
    this.confirmedDeal = true;
    if (this.isHost) this.handleReady(this.myPeerId);
    else this.ctx.sendToPeer(encodeReady(this.myPeerId));
    this.render();
  }

  private doNightAct(a: NightAction): void {
    if (isTerminalAction(a)) this.actedNight = true;
    this.lastAct = { step: this.state.nightStep, action: a };
    if (this.isHost) this.handleAct(this.myPeerId, a);
    else this.toHost(encodeAct(this.myPeerId, a));
    this.render();
  }

  private doChat(text: string): void {
    const nick = this.myNick();
    if (this.isHost) this.relayChat(this.myPeerId, nick, text);
    else this.ctx.sendToPeer(encodeChat(this.myPeerId, nick, text));
  }

  private doVote(target: string): void {
    if (this.voted) return;
    this.voted = true;
    this.myVote = target;
    if (this.isHost) this.handleVote(this.myPeerId, target);
    else this.toHost(encodeVote(this.myPeerId, target));
    this.render();
  }

  // ============================================
  // 호스트: deal 페이즈
  // ============================================

  /** 랜덤 모드: 호스트가 카드 구성을 고르는 setup 페이즈. 기본값 = 공식 조합. */
  private startSetupAsHost(players: { peerId: string; nickname: string }[]): void {
    this.setupDeck = [...setupFor(players.length)];
    this.state = {
      phase: 'setup', players, gone: [], setup: [...this.setupDeck], readyCount: 0, skipCount: 0,
      nightRole: null, nightStep: 0, nightTotal: 0, chatLog: [], reveal: null,
    };
    this.sync();
    this.render();
  }

  private setupAdd(role: Role): void {
    if (!this.isHost || this.state.phase !== 'setup') return;
    // 늑대만 다중 허용. 나머지는 최대 1장. 카드 수는 인원+3 초과 못 함.
    if (role !== 'wolf' && this.setupDeck.filter((r) => r === role).length >= 1) return;
    if (this.setupDeck.length >= this.pendingPlayers.length + CENTER_COUNT) return;
    this.setupDeck.push(role);
    this.state.setup = [...this.setupDeck];
    this.render();
  }

  private setupRemove(role: Role): void {
    if (!this.isHost || this.state.phase !== 'setup') return;
    const i = this.setupDeck.lastIndexOf(role);
    if (i >= 0) this.setupDeck.splice(i, 1);
    this.state.setup = [...this.setupDeck];
    this.render();
  }

  private setupStart(): void {
    if (!this.isHost || this.state.phase !== 'setup') return;
    const check = validateFreeSetup(this.setupDeck, this.pendingPlayers.length);
    if (!check.ok) { this.render(); return; } // 카드 수/중복 위반 시 시작 불가 (경고는 무시 가능)
    this.startDealAsHost(this.pendingPlayers, [...this.setupDeck]);
  }

  private startDealAsHost(players: { peerId: string; nickname: string }[], deck: Role[] = setupFor(players.length)): void {
    this.deal = dealCards(players.map((p) => p.peerId), deck, () => Math.random());
    this.nightSteps = nightStepsForSetup(deck);
    this.state = {
      phase: 'deal',
      players,
      gone: [],
      setup: deck,
      readyCount: 0,
      skipCount: 0,
      nightRole: null,
      nightStep: 0,
      nightTotal: this.nightSteps.length,
      chatLog: [],
      reveal: null,
    };
    // 각자에게 처음 역할 전송 (호스트 자신 포함)
    for (const p of players) {
      if (p.peerId === this.myPeerId) this.myOrigRole = this.deal.origRole[p.peerId]!;
      else if (!isDummy(p.peerId)) this.ctx.sendToPeer(encodeRole(this.deal.origRole[p.peerId]!), { target: p.peerId });
      // 더미는 즉시 준비 완료 처리
      if (isDummy(p.peerId)) this.readySet.add(p.peerId);
    }
    // 관전자는 신 시점 — 처음 받은 역할을 전부 본다.
    // 밤에 카드가 섞여도 관전자는 "원래 누가 늑대였는지"를 알고 보는 게 재미의 전부다.
    this.ctx.publishSpectatorInfo(players.map((p) => ({
      label: p.nickname,
      value: ROLE_META[this.deal.origRole[p.peerId]!].name,
      hot: this.deal.origRole[p.peerId] === 'wolf',
    })));

    this.state.readyCount = this.readySet.size;
    this.phaseDeadline = this.clock() + DEAL_TIMEOUT_MS;
    this.sync();
    this.render();
    sound.play('pop');
    // 각자 자기 역할 카드를 확인하고 "확인했어요" 버튼을 눌러야 밤으로 진행.
    // 솔로 프리뷰도 봇 2명은 자동 ready(위 readySet)라 사람이 버튼만 누르면 바로 넘어간다.
    this.maybeStartNight();
  }

  private handleReady(from: string, skip?: boolean): void {
    // 낮 토론에선 같은 메시지를 '바로 투표' 켬/끔으로 쓴다.
    // 할 말 다 했는데 타이머만 보고 있는 게 제일 지루해서.
    if (skip !== undefined) { this.setSkip(from, skip); return; }
    if (this.state.phase !== 'deal' || this.readySet.has(from)) return;
    this.readySet.add(from);
    this.state.readyCount = this.readySet.size;
    this.sync();
    this.maybeStartNight();
  }

  /** 바로 투표 켬/끔. 전원이 누르면 곧바로 투표 단계로 */
  private setSkip(from: string, skip: boolean): void {
    if (this.state.phase !== 'day' || !this.present().includes(from)) return;
    if (this.skipSet.has(from) === skip) return;
    if (skip) this.skipSet.add(from);
    else this.skipSet.delete(from);
    this.afterSkipChange();
  }

  private afterSkipChange(): void {
    this.state.skipCount = this.skipSet.size;
    if (this.present().every((id) => this.skipSet.has(id))) {
      this.startVote();
      return;
    }
    this.sync();
    this.render();
  }

  private maybeStartNight(): void {
    if (this.state.phase !== 'deal') return;
    const allReady = this.present().every((id) => this.readySet.has(id));
    if (allReady) this.startNight();
  }

  // ============================================
  // 호스트: 밤 엔진
  // ============================================

  private startNight(): void {
    if (this.state.phase !== 'deal') return;
    this.state.phase = 'night';
    this.stepIdx = 0;
    this.hostNightLog = [];
    this.hostSwapLog = [];
    this.sync();
    this.beginStep();
  }

  private beginStep(): void {
    if (this.state.phase !== 'night') return;
    if (this.stepIdx >= this.nightSteps.length) { this.startDay(); return; }
    this.stepAdvancing = false;
    this.stepChosen.clear();
    this.stepDone.clear();
    const role = this.nightSteps[this.stepIdx]!;
    this.state.nightRole = role;
    this.state.nightStep = this.stepIdx + 1;

    const actors = this.actorsOf(role);
    if (actors.every((a) => this.state.gone.includes(a))) {
      // 카드가 가운데에만 있거나 나간 사람 것 — 잠깐 대기 후 다음 (정보 은폐)
      this.sync();
      this.render();
      const mask = MASK_MIN_MS + Math.random() * (MASK_MAX_MS - MASK_MIN_MS);
      this.phaseDeadline = this.clock() + mask;
      return;
    }

    // 늑대: 시작하자마자 동료 정보 배포
    if (role === 'wolf') {
      const wolfIds = actors;
      const solo = wolfIds.length === 1;
      for (const w of wolfIds) {
        const others = wolfIds.filter((x) => x !== w);
        this.sendMemo(w, { kind: 'wolves', peerIds: others, solo });
      }
    }
    // 불면증: 시작하자마자 최종 카드 알려줌 (마지막 스텝이라 교환 모두 반영됨)
    if (role === 'insomniac') {
      for (const a of actors) this.sendMemo(a, { kind: 'insomniac', role: this.deal.curCard[a]! });
    }
    // 하수인: 늑대(처음 늑대였던 사람들) 목록 확인. 늑대는 하수인을 모름(단방향).
    if (role === 'minion') {
      const wolves = this.actorsOf('wolf');
      for (const a of actors) this.sendMemo(a, { kind: 'minionWolves', peerIds: wolves });
    }
    // 메이슨: 서로 확인 (혼자면 아무도 안 보임)
    if (role === 'mason') {
      const solo = actors.length === 1;
      for (const m of actors) this.sendMemo(m, { kind: 'masons', peerIds: actors.filter((x) => x !== m), solo });
    }

    this.phaseDeadline = this.clock() + NIGHT_STEP_MS;
    this.sync();
    this.render();
    this.scheduleDummies();
  }

  /** 이번 스텝에서 실제로 행동해야 하는 플레이어(= 이 역할을 처음 받은 사람들) */
  private actorsOf(role: Role): string[] {
    return this.state.players.map((p) => p.peerId).filter((pid) => this.deal.origRole[pid] === role);
  }

  private handleAct(from: string, action: NightAction): void {
    if (this.state.phase !== 'night' || this.ended) return;
    const role = this.state.nightRole;
    if (!role) return;
    if (this.deal.origRole[from] !== role) return; // 이 스텝 담당 아님
    if (this.stepDone.has(from)) return;

    switch (action.kind) {
      case 'doppelCopy': {
        // 이미 복사함. 강도·예언자 등은 stepChosen 을 안 잠그니 메모로도 본다 (재연결하면 같은 액션이 또 온다)
        if (this.stepChosen.has(from) || this.hostMemos[from]?.some((m) => m.kind === 'doppelCopied')) return;
        const target = action.target;
        if (target === from || !this.deal.origRole[target]) return;
        const copied = this.deal.origRole[target]!; // 도플갱어가 맨 처음이라 target 의 최초 역할 = 현재 역할
        this.deal.curCard[from] = copied; // 복사 즉시 그 직업이 됨 (승패도 이 카드 기준)
        this.hostSwapLog.push(t('도플갱어가 {0}의 직업({1})을 복사했어요.', this.nickOf(target), t(ROLE_META[copied].name)));
        this.sendMemo(from, { kind: 'doppelCopied', target, role: copied });
        // 복사한 직업의 밤 행동을 "즉시" 수행. 정보/무행동 역할은 여기서 처리하고 확인 대기,
        // 행동 역할(예언자/강도/말썽쟁이/주정뱅이)은 후속 액션을 기다린다(stepChosen 안 잠금).
        if (copied === 'wolf' || copied === 'minion') {
          this.sendMemo(from, { kind: 'minionWolves', peerIds: this.actorsOf('wolf') });
          this.stepChosen.add(from);
        } else if (copied === 'mason') {
          const masons = this.actorsOf('mason').filter((x) => x !== from);
          this.sendMemo(from, { kind: 'masons', peerIds: masons, solo: masons.length === 0 });
          this.stepChosen.add(from);
        } else if (copied === 'insomniac') {
          this.sendMemo(from, { kind: 'insomniac', role: this.deal.curCard[from]! });
          this.stepChosen.add(from);
        } else if (copied !== 'seer' && copied !== 'robber' && copied !== 'troublemaker' && copied !== 'drunk') {
          // 마을주민/사냥꾼/탄넬러/도플갱어(중첩 방지) — 행동 없음, 확인만
          this.stepChosen.add(from);
        }
        // 행동 역할이면 stepChosen 을 잠그지 않아 아래 seer/robber/... 액션을 이어서 받는다.
        return;
      }
      case 'wolfPeek': {
        // 혼자 늑대만 유효 — 가운데 1장 엿보기 (완료 아님, 확인 대기)
        if (this.actorsOf('wolf').length !== 1) return;
        if (this.stepChosen.has(from)) return; // 답이 오기 전에 두 장을 누르면 둘 다 보인다
        this.stepChosen.add(from);
        const c = clampCenter(action.center);
        this.sendMemo(from, { kind: 'peeked', center: c, role: this.deal.center[c]! });
        this.hostNightLog.push(t('혼자인 늑대가 가운데 카드를 확인했어요.'));
        return;
      }
      case 'wolfConfirm':
      case 'insomniacConfirm':
      case 'skip':
        this.markDone(from);
        return;
      case 'seerPlayer': {
        if (this.stepChosen.has(from)) return;
        this.stepChosen.add(from);
        const target = action.target;
        if (this.deal.curCard[target]) this.sendMemo(from, { kind: 'seerPlayer', target: target, role: this.deal.curCard[target]! });
        this.hostNightLog.push(t('{0}(예언자)가 {1}의 카드를 확인했어요.', this.nickOf(from), this.nickOf(target)));
        return; // 확인(skip) 기다림
      }
      case 'seerCenter': {
        if (this.stepChosen.has(from)) return;
        this.stepChosen.add(from);
        const cs = action.centers.slice(0, 2).map(clampCenter);
        this.sendMemo(from, { kind: 'seerCenter', cards: cs.map((c) => ({ center: c, role: this.deal.center[c]! })) });
        this.hostNightLog.push(t('{0}(예언자)가 가운데 카드 2장을 확인했어요.', this.nickOf(from)));
        return;
      }
      case 'robber': {
        if (this.stepChosen.has(from)) return;
        this.stepChosen.add(from);
        const target = action.target;
        // 강도: 대상 카드와 내 카드를 맞바꾸고, 바뀐 내 카드 확인
        const mine = this.deal.curCard[from]!;
        this.deal.curCard[from] = this.deal.curCard[target]!;
        this.deal.curCard[target] = mine;
        this.sendMemo(from, { kind: 'robbed', target: target, newRole: this.deal.curCard[from]! });
        this.hostSwapLog.push(t('{0}(강도)가 {1}의 카드를 가져왔어요.', this.nickOf(from), this.nickOf(target)));
        return; // 확인 기다림
      }
      case 'troublemaker': {
        if (this.stepChosen.has(from)) { this.markDone(from); return; }
        this.stepChosen.add(from);
        const { a, b } = action;
        if (a !== b && this.deal.curCard[a] && this.deal.curCard[b]) {
          const tmp = this.deal.curCard[a]!;
          this.deal.curCard[a] = this.deal.curCard[b]!;
          this.deal.curCard[b] = tmp;
          this.hostSwapLog.push(t('말썽쟁이가 {0} ↔ {1}의 카드를 맞바꿨어요.', this.nickOf(a), this.nickOf(b)));
        }
        this.markDone(from); // 눈 감고 하는 행동 — 즉시 완료
        return;
      }
      case 'drunk': {
        if (this.stepChosen.has(from)) { this.markDone(from); return; }
        this.stepChosen.add(from);
        const c = clampCenter(action.center);
        const mine = this.deal.curCard[from]!;
        this.deal.curCard[from] = this.deal.center[c]!;
        this.deal.center[c] = mine;
        this.hostSwapLog.push(t('{0}(주정뱅이)가 가운데 카드와 자기 카드를 바꿨어요.', this.nickOf(from)));
        this.markDone(from);
        return;
      }
    }
  }

  private markDone(from: string): void {
    this.stepDone.add(from);
    this.maybeAdvanceStep();
  }

  private maybeAdvanceStep(): void {
    if (this.state.phase !== 'night' || this.stepAdvancing) return;
    const actors = this.actorsOf(this.state.nightRole!);
    if (actors.every((a) => this.stepDone.has(a) || this.state.gone.includes(a))) this.advanceStep();
  }

  /** 시간초과 — 미완료 actor 를 강제 완료하고 진행 */
  private forceCompleteStep(): void {
    if (this.state.phase !== 'night') return;
    for (const a of this.actorsOf(this.state.nightRole!)) this.stepDone.add(a);
    this.advanceStep();
  }

  private advanceStep(): void {
    if (this.stepAdvancing) return;
    this.stepAdvancing = true;
    this.stepIdx += 1;
    sound.play('button_click');
    this.beginStep();
  }

  // ============================================
  // 호스트: 낮 → 투표 → 결과
  // ============================================

  private startDay(): void {
    this.state.phase = 'day';
    this.state.nightRole = null;
    // 봇(솔로 프리뷰용 더미)은 말을 안 하니 미리 동의해둔다 — 사람만 누르면 넘어가게
    this.skipSet = new Set(this.state.players.filter((p) => isDummy(p.peerId)).map((p) => p.peerId));
    this.state.skipCount = this.skipSet.size;
    this.mySkip = false;
    this.phaseDeadline = this.clock() + this.dayMs;
    this.sync();
    this.render();
    sound.play('pop');
    this.scheduleDummies();
  }

  private relayChat(from: string, nickname: string, text: string): void {
    const clean = text.trim().slice(0, 500);
    if (!clean) return;
    // 번호는 잘린 줄까지 포함해 계속 올라간다 — 배열 길이로 매기면 잘리는 순간 번호가 겹친다
    this.chatSeq += 1;
    const line: ChatLine = { seq: this.chatSeq, peerId: from, nickname, text: clean };
    this.state.chatLog.push(line);
    if (this.state.chatLog.length > CHAT_KEEP) this.state.chatLog.shift();
    this.sync();
    this.render();
  }

  private startVote(): void {
    this.state.phase = 'vote';
    this.hostVotes = {};
    this.phaseDeadline = this.clock() + VOTE_MS;
    this.sync();
    this.render();
    this.scheduleDummies();
  }

  private handleVote(from: string, target: string): void {
    if (this.state.phase !== 'vote') return;
    if (!this.present().includes(from)) return;
    if (!this.state.players.some((p) => p.peerId === target)) return;
    this.hostVotes[from] = target;
    this.maybeResolveVote();
  }

  private maybeResolveVote(): void {
    if (this.state.phase !== 'vote') return;
    const allVoted = this.present().every((id) => id in this.hostVotes);
    if (allVoted) this.resolveVote();
  }

  private resolveVote(): void {
    if (this.state.phase !== 'vote' || this.ended) return;
    const seats = this.state.players.map((p) => p.peerId);
    const finalRoles: Record<string, Role> = {};
    for (const s of seats) finalRoles[s] = this.deal.curCard[s]!;
    // 최다 득표 처형 → 사냥꾼 연쇄 처형 → 승패 판정 (최종 카드 기준)
    const base = tallyVotes(this.hostVotes, seats).executed;
    const executed = resolveHunterDeaths(base, this.hostVotes, finalRoles);
    const { winningTeam, winners } = computeWin(finalRoles, executed);
    // 사냥꾼 연쇄로 추가 처형이 있었으면 로그에 표시
    const extra = executed.filter((p) => !base.includes(p));
    const hunterLog = extra.map((p) => t('사냥꾼이 지목했던 {0}도 함께 처형됐어요.', this.nickOf(p)));

    const reveal: RevealData = {
      finalRoles,
      origRoles: { ...this.deal.origRole },
      center: [...this.deal.center],
      votes: { ...this.hostVotes },
      executed,
      winningTeam,
      winners: winners.filter((id) => !this.state.gone.includes(id)), // 나간 사람은 이기지 못한다
      nightLog: [...this.hostNightLog, ...hunterLog],
      swapLog: [...this.hostSwapLog],
    };
    this.state.phase = 'result';
    this.state.reveal = reveal;
    this.phaseDeadline = 0;
    this.sync();
    this.render();
    sound.play(winningTeam === 'village' ? 'pop' : 'button_click');
    this.finishAsHost(reveal);
  }

  // ============================================
  // 종료
  // ============================================

  private finishAsHost(reveal: RevealData): void {
    if (this.ended) return;
    this.ended = true;
    for (const p of this.ctx.players) {
      if (p.peerId === this.myPeerId || isDummy(p.peerId)) continue;
      this.ctx.sendToPeer(
        encodeEnd(this.resultFor(reveal, p.peerId, p.role === 'spectator')),
        { target: p.peerId },
      );
    }
    // 자동 이동 대신 결과 화면의 "다음" 버튼으로 각자 이동 (원하는 만큼 결과를 봄)
    this.pendingResult = this.resultFor(reveal, this.myPeerId, this.isSpectator);
    this.render();
  }

  /** 결과 화면 "다음" — 각 클라가 자기 결과 화면으로 이동 */
  private doResultNext(): void {
    if (this.pendingResult && !this.destroyed) this.ctx.endGame(this.pendingResult);
  }

  private resultFor(reveal: RevealData, peerId: string, spectator: boolean): GameResult {
    const myFinal = reveal.finalRoles[peerId];
    const myTeam = myFinal ? teamOf(myFinal) : null;
    // winners 목록이 최종 권위 (탄넬러 단독승/하수인 포함/무승부 등 팀 비교로 안 잡히는 경우 커버)
    const iWon = !spectator && reveal.winners.includes(peerId);
    return {
      winner: spectator ? null : (iWon ? 'me' : 'opponent'),
      summary: {
        gameId: 'werewolf',
        winningTeam: reveal.winningTeam,
        myTeam,
        myFinalRole: myFinal ?? null,
        myFinalRoleName: myFinal ? ROLE_META[myFinal].name : null,
      },
    };
  }

  /** 사람이 너무 많이 나가 판이 성립 안 할 때 — 승패 없이 바로 결과 화면으로 */
  private finishTooFew(): void {
    this.ended = true;
    this.phaseDeadline = 0;
    const result: GameResult = { winner: null, summary: { gameId: 'werewolf', winningTeam: 'none' } };
    for (const p of this.ctx.players) {
      if (p.peerId !== this.myPeerId) this.ctx.sendToPeer(encodeEnd(result), { target: p.peerId });
    }
    this.ctx.endGame(result);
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
    if (this.state.phase === 'night') {
      const role = this.state.nightRole!;
      for (const d of dummies) {
        if (this.deal.origRole[d] !== role || this.stepDone.has(d)) continue;
        this.dummyNightAct(d, role);
      }
    } else if (this.state.phase === 'vote') {
      for (const d of dummies) {
        if (d in this.hostVotes) continue;
        const others = this.state.players.map((p) => p.peerId).filter((x) => x !== d);
        this.handleVote(d, pick(others));
      }
    } else if (this.state.phase === 'day') {
      // 낮엔 가끔 한 마디 (분위기용) — 한 번만
      const d = dummies[0];
      if (d && this.state.chatLog.length < 2) {
        const nm = this.state.players.find((p) => p.peerId === d)!.nickname;
        this.relayChat(d, nm, pick(DUMMY_CHATS()));
      }
    }
  }

  private dummyNightAct(d: string, role: Role): void {
    const others = this.state.players.map((p) => p.peerId).filter((x) => x !== d);
    switch (role) {
      case 'doppelganger':
        this.handleAct(d, { kind: 'doppelCopy', target: pick(others) });
        this.markDone(d); break; // 복사만 하고 후속 행동은 생략(봇)
      case 'wolf':
        this.markDone(d); break; // 동료 확인/혼자면 엿보기 생략하고 확인
      case 'seer':
        this.handleAct(d, { kind: 'seerPlayer', target: pick(others) });
        this.markDone(d); break;
      case 'robber':
        this.handleAct(d, { kind: 'robber', target: pick(others) });
        this.markDone(d); break;
      case 'troublemaker': {
        const two = shufflePick(others, 2);
        if (two.length === 2) this.handleAct(d, { kind: 'troublemaker', a: two[0]!, b: two[1]! });
        else this.markDone(d);
        break;
      }
      case 'drunk':
        this.handleAct(d, { kind: 'drunk', center: Math.floor(Math.random() * CENTER_COUNT) });
        break;
      case 'insomniac':
      default:
        this.markDone(d); break;
    }
  }

  // ============================================
  // 호스트 헬퍼
  // ============================================

  /** 밤 정보 전달 (호스트 보관 + 대상에게). 대상이 호스트 자신이면 로컬 memos 에 push */
  private sendMemo(peerId: string, info: NightInfo): void {
    (this.hostMemos[peerId] ??= []).push(info);
    if (peerId === this.myPeerId) { this.memos.push(info); this.render(); }
    else if (!isDummy(peerId)) this.ctx.sendToPeer(encodeNightInfo(info), { target: peerId });
  }

  /** 합류/재요청한 peer 에게 현재 상태 + 역할 + 밤 메모 재전송 */
  private sendStateTo(peerId: string): void {
    this.ctx.sendToPeer(encodeSync({ ...this.state, remainMs: Math.max(0, this.phaseDeadline - this.clock()) }), { target: peerId });
    if (this.deal && this.deal.origRole[peerId]) {
      this.ctx.sendToPeer(encodeRole(this.deal.origRole[peerId]!), { target: peerId });
    }
    for (const m of this.hostMemos[peerId] ?? []) {
      this.ctx.sendToPeer(encodeNightInfo(m), { target: peerId });
    }
    if (this.state.reveal) {
      const spectator = !this.state.players.some((p) => p.peerId === peerId);
      this.ctx.sendToPeer(encodeEnd(this.resultFor(this.state.reveal, peerId, spectator)), { target: peerId });
    }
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

  private myNick(): string {
    return this.ctx.players.find((p) => p.peerId === this.myPeerId)?.nickname ?? this.ctx.myNickname ?? t('나');
  }

  /** peerId → 닉네임 (결과 로그용). */
  private nickOf(peerId: string): string {
    return this.state.players.find((p) => p.peerId === peerId)?.nickname ?? '?';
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
  return { phase: 'deal', players: [], gone: [], setup: [], readyCount: 0, skipCount: 0, nightRole: null, nightStep: 0, nightTotal: 0, chatLog: [], reveal: null };
}

function isDummy(peerId: string): boolean {
  return peerId.startsWith(DUMMY_PREFIX);
}

function isTerminalAction(a: NightAction): boolean {
  return a.kind === 'wolfConfirm' || a.kind === 'insomniacConfirm' || a.kind === 'skip'
    || a.kind === 'troublemaker' || a.kind === 'drunk';
}

function clampCenter(c: number): number {
  return Math.max(0, Math.min(CENTER_COUNT - 1, Math.floor(c)));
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
  return a.slice(0, n);
}

export function createWerewolfGame(): GameModule {
  return new WerewolfModule();
}
