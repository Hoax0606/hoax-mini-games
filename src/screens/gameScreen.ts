import type { Screen } from '../core/screen';
import { router } from '../core/screen';
import type { HostSession, GuestSession, JoinRequest, JoinDecision, ConnKind } from '../core/peer';
import { getGameById, MAX_SPECTATORS } from '../games/registry';
import { updatePublicRoom, unpublishRoom } from '../core/roomDirectory';
import type { GameContext, GameMessage, GameModule, GameResult, Player, RoomState, SpectatorLine } from '../games/types';
import { createMenuScreen } from './menu';
import { createResultScreenAsHostScreen, createResultScreenAsGuestScreen } from './resultScreen';
import { createWaitingRoomAsHostScreen, createWaitingRoomAsGuestScreen, attemptHostMigration, handOverAndLeave } from './waitingRoom';
import { buildReactionBarHTML, wireReactionBar, showReactionBubble, makeReactionBarDraggable } from '../ui/reactions';
import { buildChatPanelHTML, wireChatPanel, appendChatMessage } from '../ui/chat';
import type { ChatMsg } from '../games/types';
import { storage } from '../core/storage';
import { sound } from '../core/sound';
import { escapeHtml } from '../ui/escape';
import { showReconnectOverlay, hideReconnectOverlay } from '../ui/reconnectOverlay';
import { icon } from '../ui/icons';
import { t } from '../core/i18n';
import { showGameHelp } from '../ui/helpDialog';
import { visibleChoices } from '../ui/gamePicker';
import { showConfirm } from '../ui/confirm';
import { isPhone } from '../ui/device';
import { showToast } from '../ui/toast';

/** 관전자 전용 비밀 패널을 실어나르는 내부 메시지 타입. 게임 모듈은 못 보고 지나간다. */
const SPEC_INFO_TYPE = '__spectator_info';

/**
 * '관전자만 보여요' 패널 그리기/지우기.
 * 관전자 화면에만 썼다. 채팅이 오른쪽에 있으니 왼쪽 아래에 붙인다.
 */
function paintSpectatorInfo(root: HTMLElement, lines: SpectatorLine[]): void {
  let box = root.querySelector<HTMLDivElement>('#spec-info');
  if (lines.length === 0) { box?.remove(); return; }
  // 접어뒌 상태는 다시 그려도 유지한다 (게임이 비밀을 갱신할 때마다 펼쳐지면 성가시다)
  const folded = box?.classList.contains('is-folded') ?? false;
  if (!box) {
    box = document.createElement('div');
    box.id = 'spec-info';
    box.className = 'spec-info';
    root.appendChild(box);
  }
  box.classList.toggle('is-folded', folded);
  box.innerHTML = `
    <button class="spec-info-title" type="button" title="${t('접기 / 펼치기')}">
      ${icon('eye', { size: 13, hue: '#9db4d6' })} ${t('관전자만 보여요')}
      <span class="spec-info-fold">${folded ? '▴' : '▾'}</span>
    </button>
    ${lines.map((l) => `
      <div class="spec-info-row${l.hot ? ' is-hot' : ''}">
        <span class="spec-info-label">${escapeHtml(l.label)}</span>
        <span class="spec-info-value">${escapeHtml(l.value)}</span>
      </div>`).join('')}
  `;
  // 패널 자체는 클릭을 통과시키고(아래 모달 버튼을 가리면 안 된다),
  // 접기 버튼만 누를 수 있게 둔다.
  box.querySelector('.spec-info-title')?.addEventListener('click', () => {
    box.classList.toggle('is-folded');
    const mark = box.querySelector('.spec-info-fold');
    if (mark) mark.textContent = box.classList.contains('is-folded') ? '▴' : '▾';
  });
}

/**
 * 게임 실행 화면 (호스트용 / 게스트용 factory 2종)
 *
 * 역할:
 *   1. canvas 마운트 + 헤더 DOM (점수/닉네임/옵션 요약)
 *   2. 레지스트리에서 GameModule lazy 로드 후 start(ctx) 호출
 *   3. Peer 세션 메시지를 'game_msg' 필터링해서 GameModule.onPeerMessage로 전달
 *   4. GameContext.onStatusUpdate → 헤더 점수 DOM 반영
 *   5. ctx.endGame(result) → resultScreen 으로 전환 (호스트는 game_end broadcast 도 함)
 *   6. 나가기 / 상대 이탈 시 방 정리
 *
 * 소유권:
 *   host/guest 세션은 대기실에서 이 화면으로 "인계"받음 (대기실은 closeOnDispose=false).
 *   결과 화면으로 전환할 때만 closeOnDispose=false 로 다시 넘기고, 그 외 dispose 에선 close.
 */

// ============================================
// 공통 유틸
// ============================================

function buildOptionSummary(gameId: string, roomOptions: Record<string, string>): string {
  const game = getGameById(gameId);
  if (!game) return '';
  return game.meta.roomOptions
    // 상위 옵션 때문에 지금 해당 없는 옵션은 빼고 쓴다.
    // (라면가게 영업시간 모드에 "목표 금액: 5만원" 이 같이 떠서 뭐가 적용된 건지 헷갈렸다)
    .filter((opt) => visibleChoices(opt, game.meta.roomOptions, roomOptions).length > 0)
    .map((opt) => {
      const val = roomOptions[opt.key] ?? opt.defaultValue;
      const choice = opt.choices.find((c) => c.value === val);
      return `${t(opt.label)}: ${choice ? t(choice.label) : val}`;
    })
    .join(' · ');
}

/**
 * 게임 시작 전 카운트다운 오버레이 (3, 2, 1, 시작!).
 * 화면 전체를 흐리게 가린 채 큰 숫자를 1초씩 보여주고 promise resolve.
 * 호스트/게스트가 거의 동시에 진입하므로 양쪽이 거의 같은 타이밍에 게임 시작.
 * 모든 게임 공통(인원 무관). 관전자(게임 도중 합류)만 제외한다.
 */
function playStartCountdown(parent: HTMLElement, seconds: number): Promise<void> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'game-countdown-overlay';
    overlay.innerHTML = `<div class="game-countdown-number animate">${seconds}</div>`;
    parent.appendChild(overlay);
    const numEl = overlay.querySelector<HTMLDivElement>('.game-countdown-number');
    if (!numEl) {
      overlay.remove();
      resolve();
      return;
    }

    let n = seconds;
    const tick = (): void => {
      n -= 1;
      if (n > 0) {
        numEl.textContent = String(n);
        // 매 카운트마다 pop 애니메이션 재시작 (CSS animation 재실행 트릭)
        numEl.classList.remove('animate');
        void numEl.offsetWidth;
        numEl.classList.add('animate');
        setTimeout(tick, 1000);
      } else {
        numEl.textContent = t('시작!');
        numEl.classList.remove('animate');
        void numEl.offsetWidth;
        numEl.classList.add('animate', 'is-go');
        setTimeout(() => {
          overlay.remove();
          resolve();
        }, 500);
      }
    };
    setTimeout(tick, 1000);
  });
}

/**
 * 폰을 세로로 들고 시작하면 한 번 알려준다.
 * 막지는 않는다 — 회전 잠금을 켜둔 사람도 있고, 글자 치는 게임은 세로가 오히려 낫다.
 */
let rotateHinted = false;
function hintRotate(): void {
  if (rotateHinted || !isPhone() || window.innerWidth > window.innerHeight) return;
  rotateHinted = true;
  showToast(t('폰을 가로로 돌리면 더 크게 보여요'), { ms: 4000 });
}

function buildHeaderHTML(args: {
  gameName: string;
  optionSummary: string;
  /** 관전자 뷰면 "관전 중" 표시 */
  spectator?: boolean;
  /** 호스트면 나가기 시 '대기실로 이동' 선택지 제공 */
  canReturnToLobby?: boolean;
  /** 이 게임은 게임 중 채팅 금지 (meta.noChatInGame) — 패널 자체를 안 만든다 */
  noChat?: boolean;
}): string {
  // 헤더는 심플하게: [나가기] · [게임명(+옵션)] · [설정]. 플레이어/핑은 안 넣음
  //   (10인 긴 이름이면 지저분 + 게임 중엔 각 게임 HUD·대기실에서 이미 보임).
  //   점수판(id=game-score)은 기본 숨김 — 점수 쓰는 게임이 값 보낼 때만 표시(위치 추후 논의).
  return `
    <div class="game-header">
      <div class="game-header-left">
        <button class="game-leave-btn" id="leave-btn" title="${t('나가기')}" aria-label="${t('나가기')}">
          ${icon('exit', { size: 16, hue: '#ad2f3c' })}<span>${t('나가기')}</span>
        </button>
      </div>

      <div class="game-title-center">
        ${args.spectator ? `<span class="game-title-spectator">${icon('eye', { size: 15, hue: '#9db4d6' })} ${t('관전 중')}</span>` : ''}
        <span class="game-title-name">${escapeHtml(t(args.gameName))}</span>
        ${args.optionSummary ? `<span class="game-title-opt">${escapeHtml(args.optionSummary)}</span>` : ''}
        <div class="game-score" id="game-score" style="display:none">
          <span class="game-score-home" id="score-home">0</span>
          <span class="game-score-sep">:</span>
          <span class="game-score-away" id="score-away">0</span>
        </div>
      </div>

      <div class="game-room-info">
        <!-- 연결 배지 — 셀룰러 표시처럼 늘 떠 있다. 렉이 난 **그 순간**에 보여야
             의미가 있어서, 설정을 열어야 보이는 자리에 두면 아무도 안 본다 -->
        <div class="net-badge" id="net-badge" hidden></div>
        <button class="game-menu-btn" id="game-help-btn" title="${t('도움말')}" aria-label="${t('도움말')}">${icon('question', { size: 18, hue: '#2a9488' })}</button>
        <button class="game-menu-btn" id="game-menu-btn" title="${t('게임 설정 (Esc)')}" aria-label="${t('게임 설정')}">${icon('settings', { size: 18, hue: '#9a86c0' })}</button>
      </div>
    </div>

    <div class="game-canvas-wrap">
      <canvas id="game-canvas" class="game-canvas"></canvas>
    </div>

    <div class="reaction-bar-floating">${buildReactionBarHTML()}</div>

    ${args.noChat ? '' : buildChatPanelHTML()}

    ${buildGameMenuModalHTML()}

    ${args.canReturnToLobby ? buildExitChoiceHTML() : ''}

    <div class="game-pause-overlay" id="game-pause-overlay" hidden>
      <div class="game-pause-card">
        <div class="game-pause-icon">${icon('pause', { size: 44, hue: '#9a86c0' })}</div>
        <div class="game-pause-title" id="pause-title">${t('일시정지')}</div>
        <div class="game-pause-sub">${t('다시 시작될 때까지 기다려 주세요')}</div>
      </div>
    </div>
  `;
}

/** 다른 플레이어가 일시정지했을 때 dim 오버레이 표시 */
function showPauseOverlay(el: HTMLElement, byNickname: string): void {
  const overlay = el.querySelector<HTMLDivElement>('#game-pause-overlay');
  const title = el.querySelector<HTMLDivElement>('#pause-title');
  if (!overlay || !title) return;
  title.textContent = t('{0} 님이 잠시 멈췄어요', byNickname);
  overlay.hidden = false;
}

function hidePauseOverlay(el: HTMLElement): void {
  const overlay = el.querySelector<HTMLDivElement>('#game-pause-overlay');
  if (overlay) overlay.hidden = true;
}

/**
 * 인게임 설정 모달 HTML — BGM/SFX/볼륨 조정만. (나가기는 헤더 '나가기' 버튼으로 분리)
 * 열면 pause broadcast + setPaused 로 게임이 정지된다(onOpen/onClose 콜백).
 */
function buildGameMenuModalHTML(): string {
  return `
    <div class="game-menu-overlay" id="game-menu-overlay" hidden>
      <div class="game-menu-card">
        <div class="game-menu-title">${icon('settings', { size: 22, hue: '#9a86c0' })} ${t('게임 설정')}</div>

        <div class="slider-row">
          <span class="slider-label">${icon('volume', { size: 18, hue: '#5b9dff' })} ${t('마스터 볼륨')}</span>
          <input type="range" class="slider" id="gm-vol" min="0" max="100" value="70" />
          <span class="slider-value" id="gm-vol-val">70</span>
        </div>

        <div class="toggle-row">
          <span class="toggle-label">${icon('music', { size: 18, hue: '#a06bff' })} ${t('배경음악 (BGM)')}</span>
          <div class="toggle" id="gm-bgm-toggle"></div>
        </div>

        <div class="toggle-row">
          <span class="toggle-label">${icon('bell', { size: 18, hue: '#ff9838' })} ${t('효과음 (SFX)')}</span>
          <div class="toggle" id="gm-sfx-toggle"></div>
        </div>

        <!-- 연결 상태. 렉 제보가 왔을 때 "거리 탓인지 중계 탓인지"를 가리는 용도라
             헤더가 아니라 여기 둔다 (헤더는 심플하게 유지하기로 한 결정이 있다) -->
        <div class="gm-net" id="gm-net"></div>

        <button class="btn btn-primary btn-block" id="gm-close" style="margin-top: 16px;">
          ${t('계속하기')}
        </button>
      </div>
    </div>
  `;
}

/**
 * 나가기 선택 모달 HTML (호스트 전용).
 * "대기실로 이동"(게임 중단→전원 대기실) / "방 나가기"(방 종료→메뉴) 두 선택지.
 */
function buildExitChoiceHTML(): string {
  return `
    <div class="game-menu-overlay" id="exit-choice-overlay" hidden>
      <div class="game-menu-card">
        <div class="game-menu-title">${icon('exit', { size: 20, hue: '#ad2f3c' })} ${t('나가기')}</div>
        <div class="exit-choice-list">
          <button class="btn exit-choice-btn" id="exit-lobby">${icon('sofa', { size: 20, hue: '#9c7aeb' })}<span>${t('대기실로 이동')}</span></button>
          <button class="btn exit-choice-btn" id="exit-room">${icon('home', { size: 20, hue: '#9c7aeb' })}<span>${t('메인으로')}</span></button>
        </div>
        <button class="exit-cancel-round" id="exit-cancel" title="${t('취소')}" aria-label="${t('취소')}">${icon('xmark', { size: 22, hue: '#3a2a3a' })}</button>
      </div>
    </div>
  `;
}

/**
 * 나가기 선택 모달 와이어링. 반환값 = 모달 여는 show() 함수.
 * - "대기실로 이동" → onReturnToLobby / "방 나가기" → onLeaveRoom / "취소"·바깥 → 닫기
 */
function wireExitChoice(
  el: HTMLElement,
  opts: {
    onReturnToLobby: () => void;
    onLeaveRoom: () => void;
    /** 모달 열림(게임 정지용) */
    onOpen?: () => void;
    /** 취소/바깥클릭으로 닫힘(게임 재개용) */
    onCancel?: () => void;
  },
): () => void {
  const overlay = el.querySelector<HTMLDivElement>('#exit-choice-overlay')!;
  const lobbyBtn = overlay.querySelector<HTMLButtonElement>('#exit-lobby')!;
  const roomBtn = overlay.querySelector<HTMLButtonElement>('#exit-room')!;
  const cancelBtn = overlay.querySelector<HTMLButtonElement>('#exit-cancel')!;
  const hide = (): void => { overlay.hidden = true; };
  const cancel = (): void => { hide(); opts.onCancel?.(); };
  // 대기실/메인 선택은 화면 전환이라 재개 불필요
  lobbyBtn.addEventListener('click', () => { hide(); opts.onReturnToLobby(); });
  roomBtn.addEventListener('click', () => { hide(); opts.onLeaveRoom(); });
  cancelBtn.addEventListener('click', cancel);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) cancel(); });
  return (): void => { overlay.hidden = false; opts.onOpen?.(); };
}

/**
 * 인게임 메뉴 모달 와이어링.
 * - ⚙️ 버튼 클릭 / Esc 키 → 토글
 * - 오버레이 빈 영역 / "계속하기" → 닫기 (나가기는 헤더 '나가기' 버튼으로 분리됨)
 * - 모달 열림/닫힘 시 callbacks.onOpen / onClose (pause broadcast 용 — 열면 게임 정지)
 * - 슬라이더/토글 변경 → storage 저장 + sound.refreshBgmSettings()
 *
 * 반환값: window 키 리스너 해제 cleanup 함수. dispose 에서 호출.
 */
interface GameMenuCallbacks {
  onOpen?: () => void;
  onClose?: () => void;
  /**
   * 열 때 연결 상태 줄을 채운다 (직접/중계 + 핑).
   * 안 주면 그 칸은 아예 안 보인다 (결과 화면 등 연결 정보가 무의미한 곳).
   */
  netInfo?: () => Promise<string>;
}

/** 연결 방식을 사람이 읽는 말로 */
function connKindLabel(k: ConnKind): string {
  if (k === 'relay') return t('중계');
  if (k === 'direct') return t('직접');
  return t('확인 중');
}

/**
 * 연결 배지 (게임 화면 구석, 늘 보임).
 *
 * 신호 막대 3개 + ms. 중계면 주황으로 바뀐다.
 * 호스트는 "내 연결"이 없으니(본인이 허브다) **가장 나쁜 상대**를 보여준다 —
 * 방에서 한 명이라도 느리면 그 사람이 렉을 겪는 중이라는 뜻이라 그게 알고 싶은 값이다.
 */
function renderNetBadge(el: HTMLElement, ping: number | null, kind: ConnKind, extra: string): void {
  const badge = el.querySelector<HTMLDivElement>('#net-badge');
  if (!badge) return;
  if (ping === null && kind === 'unknown') { badge.hidden = true; return; }
  badge.hidden = false;

  // 막대 개수: 핑이 낮을수록 많이. 중계면 한 칸 깎는다 (실제로 한 다리 더 거치니까)
  let bars = ping === null ? 0 : ping < 60 ? 3 : ping < 150 ? 2 : 1;
  if (kind === 'relay' && bars > 1) bars -= 1;

  badge.classList.toggle('relay', kind === 'relay');
  badge.classList.toggle('weak', bars <= 1);
  badge.innerHTML = `
    <span class="net-bars">${[1, 2, 3].map((n) =>
      `<i class="${n <= bars ? 'on' : ''}"></i>`).join('')}</span>
    ${kind === 'relay' ? `<span class="net-kind">${t('중계')}</span>` : ''}
    <span class="net-ms">${ping === null ? '-' : `${ping}ms`}</span>
    ${extra ? `<span class="net-extra">${escapeHtml(extra)}</span>` : ''}
  `;
}

/** 연결 상태 한 줄 */
function netRowHTML(name: string, kind: ConnKind, ms: number | null): string {
  return `
    <div class="gm-net-row">
      <span class="gm-net-name">${escapeHtml(name)}</span>
      <span class="gm-net-kind ${kind}">${connKindLabel(kind)}</span>
      <span class="gm-net-ms">${ms === null ? '-' : `${ms}ms`}</span>
    </div>
  `;
}
function wireGameMenuModal(el: HTMLElement, callbacks: GameMenuCallbacks): () => void {
  const overlay = el.querySelector<HTMLDivElement>('#game-menu-overlay')!;
  const menuBtn = el.querySelector<HTMLButtonElement>('#game-menu-btn')!;
  const closeBtn = overlay.querySelector<HTMLButtonElement>('#gm-close')!;
  const volInput = overlay.querySelector<HTMLInputElement>('#gm-vol')!;
  const volVal = overlay.querySelector<HTMLSpanElement>('#gm-vol-val')!;
  const bgmToggle = overlay.querySelector<HTMLDivElement>('#gm-bgm-toggle')!;
  const sfxToggle = overlay.querySelector<HTMLDivElement>('#gm-sfx-toggle')!;

  const syncFromStorage = (): void => {
    const s = storage.getSettings();
    volInput.value = String(s.masterVolume);
    volVal.textContent = String(s.masterVolume);
    bgmToggle.classList.toggle('on', s.bgmEnabled);
    sfxToggle.classList.toggle('on', s.sfxEnabled);
  };

  const netEl = overlay.querySelector<HTMLDivElement>('#gm-net')!;

  const open = (): void => {
    if (!overlay.hidden) return;
    syncFromStorage();
    // 연결 상태는 getStats() 가 비동기라, 채워질 때까지는 **아예 감춰둔다.**
    // 제목만 먼저 띄우면 혼자 하는 중처럼 내용이 없을 때 빈 "연결 상태" 가
    // 덩그러니 남는다 (실제로 그렇게 보였다).
    if (callbacks.netInfo) {
      netEl.hidden = true;
      netEl.innerHTML = '';
      void callbacks.netInfo().then((html) => {
        if (overlay.hidden || !html) return; // 닫혔거나 보여줄 상대가 없으면 그대로 숨김
        netEl.innerHTML = `<div class="gm-net-title">${t('연결 상태')}</div>${html}`;
        netEl.hidden = false;
      });
    } else {
      netEl.hidden = true;
    }
    overlay.hidden = false;
    callbacks.onOpen?.();
  };
  const close = (): void => {
    if (overlay.hidden) return;
    overlay.hidden = true;
    callbacks.onClose?.();
  };

  menuBtn.addEventListener('click', open);
  closeBtn.addEventListener('click', close);

  // 오버레이 빈 영역 클릭 시 닫기 (카드 내부 클릭은 stopPropagation 안 해도 e.target 으로 거름)
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  volInput.addEventListener('input', () => {
    const v = Number(volInput.value);
    volVal.textContent = String(v);
    storage.setSettings({ masterVolume: v });
    sound.refreshBgmSettings();
  });

  bgmToggle.addEventListener('click', () => {
    const on = bgmToggle.classList.toggle('on');
    storage.setSettings({ bgmEnabled: on });
    sound.refreshBgmSettings();
  });

  sfxToggle.addEventListener('click', () => {
    const on = sfxToggle.classList.toggle('on');
    storage.setSettings({ sfxEnabled: on });
    if (on) sound.play('pop');
  });

  // 보스키(Esc)는 gameScreen render 에서 직접 mount 한다(네트워크 동기화 콜백 필요) → 여기선 안 다룸.
  //   설정 모달은 ⚙️ 버튼으로만 연다.
  return (): void => {};
}

/**
 * 보스키 — Esc 를 누르면 윈도우 업데이트 화면(가짜)을 전체화면으로 띄우고 게임을 정지한다.
 * 다시 Esc(또는 클릭)로 닫으면서 재개. 진행률은 30% 고정(끝나지 않는 업데이트처럼 보임).
 * @param onShow 보스키 뜰 때(게임 정지) / @param onHide 닫을 때(재개)
 * @returns cleanup
 */
interface BossKeyHandle {
  cleanup: () => void;
  /** 다른 사람이 보스키를 켜서 원격으로 오버레이만 표시(콜백 재브로드캐스트 없이) */
  showRemote: () => void;
  hideRemote: () => void;
}
function mountBossKey(onShow?: () => void, onHide?: () => void): BossKeyHandle {
  const el = document.createElement('div');
  el.className = 'boss-update';
  el.innerHTML = `
    <div class="boss-inner">
      <div class="boss-spinner">${'<span></span>'.repeat(8)}</div>
      <div class="boss-title">${t('업데이트를 구성하는 중 30% 완료')}</div>
      <div class="boss-sub">${t('컴퓨터를 끄지 마세요.')}</div>
    </div>
  `;
  document.body.appendChild(el);

  let on = false;
  const setOverlay = (v: boolean): void => {
    on = v;
    el.classList.toggle('is-on', v);
  };
  // 내가 직접 켬/끔 — 콜백을 태워 전원에게 broadcast(동기화)
  const show = (): void => { if (!on) { setOverlay(true); onShow?.(); } };
  const hide = (): void => { if (on) { setOverlay(false); onHide?.(); } };

  const isEscape = (e: KeyboardEvent): boolean =>
    e.key === 'Escape' || e.code === 'Escape' || e.keyCode === 27;
  const onKey = (e: KeyboardEvent): void => {
    if (!isEscape(e)) return;
    // 길게 눌러 연타(repeat) 로 show→hide→show 가 짝수번 토글돼 "안 뜬 것처럼" 되던 문제 방지 —
    //   최초 keydown 1회만 처리.
    if (e.repeat) return;
    e.preventDefault();
    on ? hide() : show();
  };
  el.addEventListener('mousedown', (e) => { e.preventDefault(); hide(); }); // 클릭으로도 복귀
  // 캡처 단계로 등록 — 게임/입력창 어떤 핸들러보다 먼저 Esc 를 가로채 확실히 뜨게 한다.
  window.addEventListener('keydown', onKey, true);

  return {
    cleanup: (): void => {
      window.removeEventListener('keydown', onKey, true);
      el.remove();
    },
    // 원격 동기화: 오버레이만 토글(재브로드캐스트 방지 위해 콜백 안 태움)
    showRemote: (): void => setOverlay(true),
    hideRemote: (): void => setOverlay(false),
  };
}

/** 점수 DOM에 번쩍임 애니메이션 재시작 */
function flashScore(el: HTMLElement): void {
  el.classList.remove('score-flash');
  // 강제 reflow — 동일 클래스 다시 추가해도 애니메이션이 새로 시작되도록
  void el.offsetWidth;
  el.classList.add('score-flash');
}

/** ping(ms)를 배지 엘리먼트에 반영. null = 끊김/측정불가 */

// ============================================
// 호스트 게임 화면
// ============================================

export interface GameScreenAsHostArgs {
  host: HostSession;
  roomState: RoomState;
  /** 비공개방 여부 — 게임 중 관전자 입장 요청 시 비번 검증에 사용 */
  isPrivate: boolean;
  /** 방장이 방 만들 때 지정한 비번 (공개방이면 빈 문자열) — 관전자 입장 비번 검증용 */
  password: string;
}

/**
 * 게임 코드를 못 불러온 경우를 가려낸다.
 *
 * 새 버전을 배포하면 게임 파일 이름(해시)이 바뀐다. 그 전에 띄워둔 탭은 옛 이름을
 * 그대로 들고 있어서 게임을 시작하는 순간 404 가 난다. 사람 눈엔 "라이어게임만 안 켜짐"
 * 으로 보이는데 실제로는 페이지가 낡은 것뿐이라 새로고침 한 번이면 끝난다.
 */
function isStaleBuild(err: unknown): boolean {
  const m = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /dynamically imported module|Importing a module script failed|Failed to fetch/i.test(m);
}

/** 낡은 탭을 한 번만 자동 새로고침한다 (무한 새로고침 방지) */
const STALE_RELOADED_KEY = 'hoax:staleReloaded';

/** 연결 배지 갱신 주기. 호스트 ping sweep 이 2초라 그보다 빠를 이유가 없다 */
const NET_BADGE_MS = 2000;

/** 제대로 불러왔으면 표시를 지운다 — 안 지우면 같은 탭에서 두 번째 배포 때 자동 새로고침이 안 된다 */
function clearStaleFlag(): void {
  try { sessionStorage.removeItem(STALE_RELOADED_KEY); } catch { /* 저장소를 못 쓰면 표시도 없다 */ }
}

function recoverFromStaleBuild(): boolean {
  try {
    if (sessionStorage.getItem(STALE_RELOADED_KEY)) return false; // 이미 했는데도 실패 — 포기
    sessionStorage.setItem(STALE_RELOADED_KEY, '1');
  } catch {
    /* 저장 못 하면 한 번 더 시도되는 것뿐이라 무시 */
  }
  window.location.reload();
  return true;
}

export function createGameScreenAsHostScreen(args: GameScreenAsHostArgs): Screen {
  const { host, roomState, isPrivate, password } = args;
  let gameModule: GameModule | null = null;
  let disposed = false;
  // 결과 화면으로 이동할 땐 세션 소유권 넘기므로 close 하지 않음
  let closeOnDispose = true;
  /** 모듈 start() 완료 여부 + 그 전에 도착한 game_msg 버퍼.
   *  (게스트 hello 가 호스트 모듈 로드/시작 전에 도착하면 조용히 버려져 게스트가 멈추던 문제 방지) */
  let gameStarted = false;
  let startCalled = false;
  const pendingPayloads: { payload: GameMessage; from: string }[] = [];
  /** 인게임 메뉴 모달 cleanup (window keydown 리스너 해제) */
  let cleanupMenu: (() => void) | null = null;
  let netBadgeTimer: number | null = null;
  /** 채팅 패널 cleanup */
  let cleanupChat: (() => void) | null = null;
  /** 현재 일시정지를 건 사람들의 peerId 집합. 전원이 해제해야(비어야) 게임 재개 —
   *  여러 명이 동시에 메뉴를 열어도 한 명이 닫으면 게임이 재개되던 desync 방지. */
  const pausedBy = new Set<string>();
  /** 관전자에게 마지막으로 뿌린 비밀 — 도중 들어온 관전자에게 다시 보내야 한다 */
  let lastSpecLines: SpectatorLine[] = [];
  /** 보스키(가짜 윈도우 업데이트) 켜짐 여부 — 전원 공유 래치. 누가 켜든 켜지고, 누가 끄든 전원 해제. */
  let bossOn = false;
  /** 보스키 오버레이 핸들 (render 에서 mount) */
  let bossHandle: BossKeyHandle | null = null;
  /** 게임 실제 정지 상태 = 보스키 || 메뉴정지(pausedBy) 중 하나라도 활성. 한 곳에서만 setPaused 호출. */
  let appliedPause = false;
  const recomputePause = (): void => {
    const next = bossOn || pausedBy.size > 0;
    // 시작 전 모듈은 상태가 없어 건드리면 터진다 → start() 직후 다시 불러 맞춘다.
    // 같은 값을 두 번 넘기지도 않는다 (모듈이 멈춘 시각을 덮어써 시간이 증발한다)
    if (!gameStarted || next === appliedPause) return;
    appliedPause = next;
    gameModule?.setPaused?.(next);
  };
  /** 시작 전(로딩·카운트다운)에 나간 플레이어 — 모듈이 준비된 뒤에 처리한다 */
  const leftBeforeStart: string[] = [];

  // 게임 시작 시점에 판에 앉은 사람들. 대기실에서 '관전으로' 를 고른 사람은
  // 여기서부터 관전자로 빠진다. 게임 도중에 들어오는 사람도 전부 spectators 로.
  const activePlayers: Player[] = roomState.players.filter((p) => p.role !== 'spectator');
  const spectators: Player[] = roomState.players.filter((p) => p.role === 'spectator');

  /** 끝난 판의 결과. 결과 화면으로 넘어가기 직전(0.9초)에 들어온 관전자에게도 보내준다 */
  let endedResult: GameResult | null = null;

  /** 현재 방 상태 스냅샷 — 관전자에게 join_accepted 보낼 때 + player_joined broadcast 시 사용 */
  const snapshotRoomState = (): RoomState => ({
    ...roomState,
    players: [...activePlayers, ...spectators],
    status: 'playing',
  });

  /**
   * 게임 모듈이 보는 명단(`ctx.players`)을 지금 상태로 맞춘다.
   *
   * 모듈은 start() 때 받은 **배열 참조**를 그대로 들고 있다. 새 배열로 바꿔 끼우면
   * 모듈 쪽은 영영 낡은 목록을 보게 되니 내용만 갈아끼운다.
   *
   * 안 맞춰주면 게임 도중 들어온 관전자가 `ctx.players` 에 없다. 관전자에게만 따로
   * 보내는 게임(양세찬·코드네임·크라켄 등)은 그 사람에게 아무것도 안 보내고,
   * 관전자 화면은 빈 판으로 남는다.
   */
  const syncCtxPlayers = (): void => {
    roomState.players.splice(0, roomState.players.length, ...activePlayers, ...spectators);
  };

  /**
   * 공개목록에 띄울 인원 = **판에 앉은 사람만**. 관전자는 빼고 센다.
   * 관전은 MAX_SPECTATORS 로 따로 정원을 치니까 게임 정원과 섞으면 안 된다 —
   * 섞으면 자리가 비었는데도 목록에 '꽉 참' 으로 뜬다.
   */
  const seatedCount = (): number => activePlayers.length;
  /** 공개/비공개방 인원수+상태 갱신 — 게임 시작 시 + 관전자 들어오고 나갈 때.
   *  항목 자체는 대기실에서 publish 됐고 여기선 부분 갱신만(status='playing'). */
  const publishCount = (): void => {
    updatePublicRoom(roomState.roomId, { playerCount: seatedCount(), status: 'playing' });
  };

  return {
    render() {
      const game = getGameById(roomState.gameId);
      if (!game) {
        queueMicrotask(() => router.reset(() => createMenuScreen()));
        return document.createElement('div');
      }

      // 게임 시작 → 공개방 목록에서 '게임 중'으로 표시되도록 상태 갱신(항목은 대기실에서 이미 publish됨).
      publishCount();

      const hostNickname = roomState.hostNickname;
      const guestNickname = roomState.guestNickname ?? t('상대');
      const optionSummary = buildOptionSummary(roomState.gameId, roomState.roomOptions);
      // 말을 섞으면 성립하지 않는 게임(더 마인드)은 게임 화면에서 채팅을 아예 안 만든다.
      // 대기실/결과 화면 채팅은 그대로 — 게임 도는 동안만 막는 것.
      const noChat = game.meta.noChatInGame === true;

      const el = document.createElement('div');
      el.className = 'game-screen';
      el.innerHTML = buildHeaderHTML({ gameName: game.meta.name, optionSummary, canReturnToLobby: true, noChat });

      hintRotate();
      const canvas = el.querySelector<HTMLCanvasElement>('#game-canvas')!;
      const scoreHome = el.querySelector<HTMLSpanElement>('#score-home')!;
      const scoreAway = el.querySelector<HTMLSpanElement>('#score-away')!;
      const leaveBtn = el.querySelector<HTMLButtonElement>('#leave-btn')!;
      el.querySelector('#game-help-btn')?.addEventListener('click', () => showGameHelp(game.meta));

      // 점수 변화 감지용 이전 값 (호스트 시점 로컬 state)
      let lastHostScore = 0;
      let lastGuestScore = 0;

      const myPlayerId = host.myPeerId;
      const players = roomState.players;

      // GameContext — 호스트 시점
      const ctx: GameContext = {
        canvas,
        role: 'host',
        myPlayerId,
        isSpectator: false,
        players,
        myNickname: hostNickname,
        opponentNickname: guestNickname,
        roomOptions: roomState.roomOptions,
        sendToPeer: (msg, options) => {
          // target 있으면 특정 게스트에게만, 없으면 모든 게스트에게 broadcast
          if (options?.target) {
            if (options.target !== myPlayerId) {
              host.sendTo(options.target, {
                type: 'game_msg',
                payload: msg,
                target: options.target,
                from: myPlayerId,
              });
            }
          } else {
            host.send({ type: 'game_msg', payload: msg, from: myPlayerId });
          }
        },
        endGame: (result) => {
          // 플랫폼 레벨 game_end broadcast — 관전자도 받아서 결과 화면으로 이동.
          // 기존 플레이어들은 각 게임의 내부 메시지(bt:end / ah:end)로 이미 이동 경로가 있으므로
          // game_end 를 추가로 받아도 게스트 쪽에서 isSpectator 체크 후 무시한다.
          host.send({ type: 'game_end', result });
          endedResult = result;

          // GOAL! 이펙트를 잠깐 여운으로 보여준 뒤 결과 화면 전환
          // (loop는 계속 돌고 파티클이 자연스럽게 fade-out 하므로 정지 느낌 없음)
          window.setTimeout(() => {
            if (disposed) return;
            closeOnDispose = false; // host 소유권을 결과 화면에 넘김
            // 게임 중 합류한 관전자까지 포함한 방 상태를 넘김 → 결과화면에서 다음 판 시작 시
            //   관전자를 플레이어로 승격(대기→참여)할 수 있게.
            router.replace(() =>
              createResultScreenAsHostScreen({ host, roomState: snapshotRoomState(), result, isPrivate, password })
            );
          }, 900);
        },
        publishSpectatorInfo: (lines) => {
          // 호스트는 항상 플레이어라 제 화면엔 안 띄운다. 관전자들에게만 1:1 로.
          // 나중에 들어오는 관전자에게도 보내야 해서 마지막 값을 들고 있는다.
          lastSpecLines = lines;
          for (const sp of spectators) {
            host.sendTo(sp.peerId, {
              type: 'game_msg',
              payload: { type: SPEC_INFO_TYPE, payload: { lines } },
              from: myPlayerId,
              target: sp.peerId,
            });
          }
        },
        onStatusUpdate: (status) => {
          if (!('hostScore' in status) && !('guestScore' in status)) return;
          // 점수를 쓰는 게임 — 숨겨둔 점수판 표시
          const scoreBox = el.querySelector<HTMLDivElement>('#game-score');
          if (scoreBox) scoreBox.style.display = '';
          const h = Number(status['hostScore']) || 0;
          const g = Number(status['guestScore']) || 0;
          if (scoreHome.textContent !== String(h)) {
            scoreHome.textContent = String(h);
            if (h > lastHostScore) flashScore(scoreHome);
          }
          if (scoreAway.textContent !== String(g)) {
            scoreAway.textContent = String(g);
            if (g > lastGuestScore) flashScore(scoreAway);
          }
          lastHostScore = h;
          lastGuestScore = g;
        },
      };

      /** 한 사람의 메뉴 정지를 푼다. 남은 사람이 없을 때만 재개하고, 푼 본인에게도 알린다
       *  (본인도 남의 정지를 따로 세고 있어서, 안 알려주면 혼자 멈춰 있는다) */
      const releasePause = (peerId: string): void => {
        if (!pausedBy.delete(peerId) || pausedBy.size > 0) return;
        host.send({ type: 'resume', byPeerId: peerId });
        hidePauseOverlay(el);
        recomputePause();
      };

      // HostSession 메시지 라우팅 — reaction/pause/resume 처리 + game_msg relay/소비
      host.onMessage = (msg, fromPeerId) => {
        // 이모지 반응: 내 화면에 표시 + 다른 게스트들에게 forward
        if (msg.type === 'reaction') {
          showReactionBubble(msg.emoji, msg.nickname);
          for (const pid of host.listGuestPeerIds()) {
            if (pid !== fromPeerId) host.sendTo(pid, msg);
          }
          return;
        }
        // 보스키(전원 공유 래치): 누가 켜든 전원 업데이트 화면 + 정지, 누가 끄든 전원 해제.
        //   pausedBy 회계와 별개(bossOn) — 원격 dismiss 도 전원 해제되게.
        if (msg.type === 'pause' && msg.boss) {
          for (const pid of host.listGuestPeerIds()) {
            if (pid !== fromPeerId) host.sendTo(pid, msg);
          }
          bossOn = true;
          bossHandle?.showRemote();
          recomputePause();
          return;
        }
        if (msg.type === 'resume' && msg.boss) {
          for (const pid of host.listGuestPeerIds()) {
            if (pid !== fromPeerId) host.sendTo(pid, msg);
          }
          bossOn = false;
          bossHandle?.hideRemote();
          recomputePause();
          return;
        }
        // 일시정지/재개(⚙️ 메뉴): 다른 게스트에 forward + 호스트 자기 dim 처리 + 게임 모듈에 알림
        if (msg.type === 'pause') {
          for (const pid of host.listGuestPeerIds()) {
            if (pid !== fromPeerId) host.sendTo(pid, msg);
          }
          pausedBy.add(fromPeerId);
          showPauseOverlay(el, msg.byNickname);
          recomputePause();
          return;
        }
        if (msg.type === 'resume') {
          releasePause(fromPeerId);
          return;
        }
        // 채팅: 내 화면 append + 다른 게스트에게 relay
        if (msg.type === 'chat') {
          // 채팅 금지 게임이면 패널이 아예 없다. 중계도 끊어야 한다 —
          // 호스트만 안 보이고 게스트끼리는 오가면 막은 의미가 없다.
          if (noChat) return;
          appendChatMessage(el, msg, false);
          for (const pid of host.listGuestPeerIds()) {
            if (pid !== fromPeerId) host.sendTo(pid, msg);
          }
          return;
        }
        if (msg.type !== 'game_msg') return;
        // target이 다른 게스트를 향하면 그 쪽으로만 forward
        if (msg.target && msg.target !== myPlayerId) {
          host.sendTo(msg.target, { ...msg, from: fromPeerId });
          return;
        }
        // target이 없거나 나(호스트)를 향한 경우 → 로컬 소비 (start 전이면 버퍼링 후 flush)
        if (gameStarted && gameModule) gameModule.onPeerMessage(msg.payload, fromPeerId);
        else pendingPayloads.push({ payload: msg.payload, from: fromPeerId });
        // target 없으면 다른 게스트들에게도 broadcast (송신자 제외)
        if (!msg.target) {
          for (const pid of host.listGuestPeerIds()) {
            if (pid !== fromPeerId) {
              host.sendTo(pid, { ...msg, from: fromPeerId });
            }
          }
        }
      };

      // 이모지 반응 버튼 (게임 중에도 사용 가능)
      wireReactionBar(el, (emoji) => {
        const myNick = storage.getNickname();
        showReactionBubble(emoji, myNick);
        host.send({ type: 'reaction', emoji, nickname: myNick });
      });
      // 반응 바를 원하는 위치로 드래그 (HUD 와 겹칠 때 치워두기). 위치는 localStorage 기억.
      const hostReactBar = el.querySelector<HTMLElement>('.reaction-bar-floating');
      if (hostReactBar) makeReactionBarDraggable(hostReactBar);

      // 게임 중에 새로 들어오는 연결 = 관전자 후보.
      // 비공개방이면 비번 검증. 통과하면 spectator로 수락, RoomState(status='playing') 반환.
      host.onJoinRequest = (req: JoinRequest, fromPeerId: string): JoinDecision => {
        if (host.bannedNicknames.has(req.nickname)) return { accept: false, reason: 'kicked' };
        if (isPrivate && req.password !== password) {
          return { accept: false, reason: 'wrong_password' };
        }
        // 정원(활성+관전) 초과면 거부 → 입장 측에서 "방 꽉참" 알림
        // 게임이 시작된 뒤에 들어오는 사람은 무조건 관전자다.
        // 예전엔 "활성+관전 ≥ 게임 정원" 으로 막았는데, 그러면 2인 게임은
        // 시작하는 순간 구경꾼이 영영 못 들어왔다. 관전은 따로 정원을 친다.
        if (spectators.length >= MAX_SPECTATORS) {
          return { accept: false, reason: 'room_full' };
        }
        const newSpec: Player = {
          peerId: fromPeerId,
          nickname: req.nickname,
          isHost: false,
          role: 'spectator',
        };
        // preview: spectators 배열에 선반영해서 돌려준다 (아직 실제 add는 onGuestConnected 에서)
        const preview: RoomState = {
          ...snapshotRoomState(),
          players: [...activePlayers, ...spectators, newSpec],
        };
        return { accept: true, roomState: preview, asSpectator: true };
      };

      // 관전자 수락 완료 → spectators 배열에 확정 추가 + 기존 연결 전원에게 알림
      host.onGuestConnected = (nickname, peerId) => {
        const newSpec: Player = {
          peerId,
          nickname,
          isHost: false,
          role: 'spectator',
        };
        spectators.push(newSpec);
        syncCtxPlayers(); // 이걸 빼먹으면 관전자에게 보내는 게임이 이 사람을 못 찾는다
        if (endedResult) host.sendTo(peerId, { type: 'game_end', result: endedResult });
        // 도중 들어온 관전자도 비밀을 봐야 한다 (역할·제시어는 판에 안 그려져 있음)
        if (lastSpecLines.length > 0) {
          host.sendTo(newSpec.peerId, {
            type: 'game_msg',
            payload: { type: SPEC_INFO_TYPE, payload: { lines: lastSpecLines } },
            from: myPlayerId,
            target: newSpec.peerId,
          });
        }
        // 기존 피어들(플레이어+기존 관전자)에게 새 관전자 알림. 게스트 gameScreen에서 이 메시지는
        // ctx.players 에 추가하는 용도.
        host.send({ type: 'player_joined', player: newSpec });
        publishCount(); // 공개방 인원수(대기 포함) 갱신
      };

      // 게임 중 일시 끊김 → 유예 안에 재연결. 현재 방 상태 재전송(플레이어/관전자 목록 유지).
      // 게임 상태 자체는 게임 모듈이 계속 broadcast 하므로 재연결 후 자연히 따라잡는다.
      host.onGuestReconnected = (peerId) => {
        // 끊긴 사이 정지/재개를 놓쳤을 수 있다. 상태를 받은 다음에 도착하도록 한 박자 뒤에.
        window.setTimeout(() => {
          if (disposed) return;
          const by = { byPeerId: host.myPeerId, byNickname: hostNickname };
          const others = [...pausedBy].some((id) => id !== peerId);
          host.sendTo(peerId, others ? { type: 'pause', ...by } : { type: 'resume', ...by });
          host.sendTo(peerId, bossOn ? { type: 'pause', ...by, boss: true } : { type: 'resume', ...by, boss: true });
        }, 0);
        return { roomState: snapshotRoomState(), phase: 'game' };
      };

      // 연결 끊김: 플레이어 이탈이면 게임 즉시 종료, 관전자 이탈이면 조용히 제거만.
      host.onGuestDisconnected = (peerId) => {
        const specIdx = spectators.findIndex((s) => s.peerId === peerId);
        if (specIdx >= 0) {
          const [removed] = spectators.splice(specIdx, 1);
          syncCtxPlayers();
          if (removed) {
            host.send({ type: 'player_left', peerId, nickname: removed.nickname });
          }
          publishCount(); // 관전자 이탈 → 인원수 갱신
          // 나간 사람이 일시정지를 걸어둔 사람이면 resume 이 영영 안 와서 dim 이 굳는다 →
          //   집합에서 빼고, 남은 pauser 가 없을 때만 강제 재개.
          releasePause(peerId);
          return;
        }

        // 아직 시작 전 — 지금 부르면 모듈이 준비가 안 돼 터지거나 무시된다. start() 직후로 미룬다.
        if (!gameStarted) { leftBeforeStart.push(peerId); return; }

        // 플레이어 이탈 — 게임이 onPeerLeft 를 지원하고 최소 1명이라도 남으면 그 사람만 빼고
        //   게임에 넘긴다. "계속 진행"할지 "남은 사람 승으로 종료"할지는 각 게임의 onPeerLeft 가
        //   자기 종료조건(checkEnd 등)으로 판단한다 — 2인 게임은 여기서 남은 1명 승 처리가 트리거됨.
        //   onPeerLeft 미지원 게임이나 남은 인원 0이면 기존대로 방 종료(메뉴 복귀).
        const leaver = activePlayers.find((p) => p.peerId === peerId);
        const remaining = activePlayers.filter((p) => p.peerId !== peerId);
        if (gameModule?.onPeerLeft && remaining.length >= 1) {
          // ★ 순서 주의 ★ 명단에서 빼기 전에 알린다. 먼저 빼면 게임이 "그 사람 플레이어였나"를
          //   ctx.players 에서 못 찾아, 상대가 나갔는데도 게임이 안 끝난다 (오목·에어하키).
          gameModule.onPeerLeft(peerId); // 호스트 authoritative 로직이 턴/상태 갱신 후 게임 프로토콜로 sync
          activePlayers.splice(0, activePlayers.length, ...remaining);
          syncCtxPlayers();
          host.send({ type: 'player_left', peerId, nickname: leaver?.nickname ?? '' });
          publishCount();
          releasePause(peerId);
          return;
        }

        alert(t('상대가 게임을 나갔어요'));
        router.reset(() => createMenuScreen());
      };

      // 나가기 — 호스트는 [대기실로 이동]/[방 나가기] 선택 모달
      const doLeaveRoom = (): void => {
        // 남은 사람이 있으면 방을 넘기고 나간다 — 게임은 접고 새 방장의 대기실로 모인다
        handOverAndLeave(host, snapshotRoomState(), () => router.reset(() => createMenuScreen()));
      };
      const doReturnToLobby = (): void => {
        if (disposed) return;
        // 게임 중단 → 전원 대기실 복귀(연결 유지). 준비만 리셋한다.
        // 관전은 본인이 고른 자리라 건드리지 않는다 — 대기실에서 '참가하기'를 누르면 된다.
        const players = snapshotRoomState().players.map((p) => ({ ...p, ready: false }));
        const lobbyState: RoomState = { ...snapshotRoomState(), players, status: 'waiting' };
        host.send({ type: 'return_to_lobby', roomState: lobbyState });
        closeOnDispose = false; // 연결 유지한 채 대기실로
        router.replace(() => createWaitingRoomAsHostScreen({
          host,
          gameId: roomState.gameId,
          isPrivate,
          password,
          roomOptions: roomState.roomOptions,
          initialPlayers: players,
        }));
      };
      // 모달(설정/나가기) 열면 게임 정지, 닫으면 재개 — 두 모달이 공유.
      const pauseByMe = (): void => {
        pausedBy.add(host.myPeerId);
        host.send({ type: 'pause', byPeerId: host.myPeerId, byNickname: hostNickname });
        recomputePause();
      };
      const resumeByMe = (): void => {
        releasePause(host.myPeerId);
      };

      // 나가기 모달 — 열면 정지, 취소하면 재개(대기실/메인 선택은 화면 전환이라 재개 불필요)
      const showExit = wireExitChoice(el, {
        onReturnToLobby: doReturnToLobby,
        onLeaveRoom: doLeaveRoom,
        onOpen: pauseByMe,
        onCancel: resumeByMe,
      });
      leaveBtn.addEventListener('click', showExit);

      // 인게임 설정 모달 (⚙️ / Esc) — 열림/닫힘 시 정지/재개.
      cleanupMenu = wireGameMenuModal(el, {
        onOpen: pauseByMe,
        onClose: resumeByMe,
        // 호스트가 허브라 모든 연결이 여기를 지난다 → 방 전체 중계 여부가 한눈에 보인다
        netInfo: async () => {
          const kinds = await host.connectionKinds();
          const pings = host.pings;
          return roomState.players
            .filter((p) => p.peerId !== host.myPeerId)
            .map((p) => netRowHTML(p.nickname, kinds.get(p.peerId) ?? 'unknown',
              pings.get(p.peerId) ?? null))
            .join('');
        },
      });

      // 연결 배지 — 호스트는 허브라 "내 연결"이 없다. 가장 나쁜 상대를 보여준다.
      netBadgeTimer = window.setInterval(() => {
        void host.connectionKinds().then((kinds) => {
          const guests = roomState.players.filter((p) => p.peerId !== host.myPeerId);
          if (guests.length === 0) { renderNetBadge(el, null, 'unknown', ''); return; }
          let worstPing: number | null = null;
          let relayCount = 0;
          for (const p of guests) {
            const ms = host.pings.get(p.peerId);
            if (ms !== undefined && (worstPing === null || ms > worstPing)) worstPing = ms;
            if (kinds.get(p.peerId) === 'relay') relayCount += 1;
          }
          renderNetBadge(el, worstPing, relayCount > 0 ? 'relay' : 'direct',
            guests.length > 1 ? t('최대') : '');
        });
      }, NET_BADGE_MS);

      // 보스키(Esc) — 내가 켜면 전원에게 boss 플래그 pause broadcast(동기화). 끄면 boss resume.
      bossHandle = mountBossKey(
        () => { bossOn = true; host.send({ type: 'pause', byPeerId: host.myPeerId, byNickname: hostNickname, boss: true }); recomputePause(); },
        () => { bossOn = false; host.send({ type: 'resume', byPeerId: host.myPeerId, boss: true }); recomputePause(); },
      );

      // 채팅 패널 — 호스트: 자기 화면 append + 모든 게스트 broadcast
      if (!noChat) cleanupChat = wireChatPanel(el, {
        onCheat: (code) => gameModule?.onCheatCode?.(code),   // 채팅엔 안 남고 게임으로만
        onSend: (text) => {
          const msg: ChatMsg = {
            type: 'chat',
            peerId: host.myPeerId,
            nickname: hostNickname,
            text,
            timestamp: Date.now(),
          };
          appendChatMessage(el, msg, true);
          host.send(msg);
        },
      });

      // (핑 배지는 헤더에서 제거됨 — 연결 상태는 재연결 오버레이/끊김 안내로 처리)

      // 게임 모듈 lazy 로드 + 시작
      (async () => {
        try {
          const loaded = await game.load();
          if (disposed) return; // 아직 start 전이라 치울 것도 없다
          clearStaleFlag();
          gameModule = loaded;
          // 시작 전 3초 카운트다운 — 모든 게임 공통(인원 무관). 호스트와 게스트가 같이 봄.
          await playStartCountdown(el, 3);
          if (disposed) return;
          startCalled = true;
          await gameModule.start(ctx);
          // start 전에 도착해 버퍼된 메시지(예: 게스트 hello) 순서대로 전달
          gameStarted = true;
          for (const p of pendingPayloads) gameModule.onPeerMessage(p.payload, p.from);
          pendingPayloads.length = 0;
          recomputePause();
          for (const id of leftBeforeStart.splice(0)) host.onGuestDisconnected?.(id);
        } catch (err) {
          console.error('[gameScreen/host] failed to start game', err);
          // 배포 직후 낡은 탭이면 게임 파일을 못 찾는다 — 묻지 말고 새로고침해서 살린다
          if (isStaleBuild(err) && recoverFromStaleBuild()) return;
          alert(t('게임을 시작할 수 없어요'));
          router.reset(() => createMenuScreen());
        }
      })();

      return el;
    },

    dispose() {
      disposed = true;
      if (startCalled) gameModule?.destroy(); // 카운트다운 중에 나가면 치울 게 없고, 부르면 터진다
      gameModule = null;
      host.onMessage = null;
      host.onGuestDisconnected = null;
      host.onGuestReconnected = null;
      host.onJoinRequest = null;
      host.onGuestConnected = null;
      host.onPingChanged = null;
      cleanupMenu?.();
      if (netBadgeTimer !== null) window.clearInterval(netBadgeTimer);
      cleanupMenu = null;
      cleanupChat?.();
      cleanupChat = null;
      bossHandle?.cleanup();
      bossHandle = null;
      // 결과 화면으로 넘기는 경우(closeOnDispose=false)엔 항목 유지 → 결과 화면이 목록 노출 이어감.
      // 방을 완전히 닫는 경우(메뉴 복귀 등)만 디렉토리에서 제거.
      if (closeOnDispose) {
        unpublishRoom(roomState.roomId).catch(() => {});
        host.close();
      }
    },
  };
}

// ============================================
// 게스트 게임 화면
// ============================================

export interface GameScreenAsGuestArgs {
  guest: GuestSession;
  roomState: RoomState;
}

export function createGameScreenAsGuestScreen(args: GameScreenAsGuestArgs): Screen {
  const { guest, roomState } = args;
  let gameModule: GameModule | null = null;
  let disposed = false;
  let closeOnDispose = true;
  /** 모듈 start() 완료 여부 + 그 전 도착 game_msg 버퍼 (초기 sync/turn 유실로 멈춤 방지) */
  let gameStarted = false;
  let startCalled = false;
  const pendingPayloads: { payload: GameMessage; from?: string }[] = [];
  let cleanupMenu: (() => void) | null = null;
  let netBadgeTimer: number | null = null;
  let cleanupChat: (() => void) | null = null;
  /** 보스키(전원 공유 업데이트 화면) 켜짐 여부 + 메뉴정지 여부 — 둘 중 하나라도 켜지면 게임 정지. */
  let bossOn = false;
  /** 내가 메뉴를 열었나 / 남이 열어둔 게 있나. 하나로 합쳐 두면, 내가 닫는 순간 남들은
   *  아직 멈춰 있는데 나만 게임이 돌아간다. 남의 것은 호스트가 resume 을 줘야 풀린다. */
  let iPaused = false;
  let othersPaused = false;
  let bossHandle: BossKeyHandle | null = null;
  let appliedPause = false;
  const recomputePause = (): void => {
    const next = bossOn || iPaused || othersPaused;
    if (!gameStarted || next === appliedPause) return; // 호스트 쪽 같은 함수의 주석 참고
    appliedPause = next;
    gameModule?.setPaused?.(next);
  };
  const leftBeforeStart: string[] = [];
  /** 나간 플레이어. 방장이 나갔을 때 이 사람들을 새 방장으로 뽑으면 아무도 못 붙는다 */
  const leftPlayers = new Set<string>();
  const presentRoomState = (): RoomState => ({
    ...roomState, players: roomState.players.filter((p) => !leftPlayers.has(p.peerId)),
  });
  /** start() 에서 게임이 처음 보낸 메시지(hello). 재연결하면 다시 보내 상태를 새로 받는다 */
  let hello: GameMessage | null = null;

  // "나"의 role 판정 — roomState.players 에서 내 peerId 찾아 role='spectator' 면 관전 모드.
  // (게임 중 입장한 관전자는 roomState가 호스트에서 build 된 시점에 이미 role='spectator' 마킹되어 있음)
  const myPlayerId = guest.myPeerId;
  const mySelf = roomState.players.find((p) => p.peerId === myPlayerId);
  const isSpectator = mySelf?.role === 'spectator';

  return {
    render() {
      const game = getGameById(roomState.gameId);
      if (!game) {
        queueMicrotask(() => router.reset(() => createMenuScreen()));
        return document.createElement('div');
      }

      const hostNickname = roomState.hostNickname;
      // 내 닉네임은 roomState.players 에서 내 peerId 로 찾은 값을 써야 정확하다.
      //   (roomState.guestNickname 은 players[1] = "첫 게스트" 만 가리키는 2인 호환 필드라,
      //    3인+ 게임에서 둘째 게스트부터 채팅/표시 이름이 첫 게스트 것으로 잘못 나오던 버그.)
      const guestNickname = mySelf?.nickname ?? (isSpectator ? t('관전자') : storage.getNickname());
      const optionSummary = buildOptionSummary(roomState.gameId, roomState.roomOptions);
      // 말을 섞으면 성립하지 않는 게임(더 마인드)은 게임 화면에서 채팅을 아예 안 만든다.
      // 대기실/결과 화면 채팅은 그대로 — 게임 도는 동안만 막는 것.
      const noChat = game.meta.noChatInGame === true;

      const el = document.createElement('div');
      el.className = 'game-screen';
      el.innerHTML = buildHeaderHTML({ gameName: game.meta.name, optionSummary, spectator: isSpectator, noChat });

      hintRotate();
      const canvas = el.querySelector<HTMLCanvasElement>('#game-canvas')!;
      // 관전자 뷰는 점수판 대신 "관전 중" 배지라 score-home/away 엘리먼트가 없다.
      const scoreHome = el.querySelector<HTMLSpanElement>('#score-home');
      const scoreAway = el.querySelector<HTMLSpanElement>('#score-away');
      const leaveBtn = el.querySelector<HTMLButtonElement>('#leave-btn')!;
      el.querySelector('#game-help-btn')?.addEventListener('click', () => showGameHelp(game.meta));

      let lastHostScore = 0;
      let lastGuestScore = 0;

      const players = roomState.players;

      // GameContext — 게스트(또는 관전자) 시점
      const ctx: GameContext = {
        canvas,
        role: 'guest',
        myPlayerId,
        isSpectator,
        players,
        myNickname: guestNickname,
        opponentNickname: hostNickname,
        roomOptions: roomState.roomOptions,
        sendToPeer: (msg, options) => {
          // 게스트는 호스트에게만 직접 전송. target 있으면 호스트가 relay
          const netMsg: { type: 'game_msg'; payload: typeof msg; from: string; target?: string } = {
            type: 'game_msg',
            payload: msg,
            from: myPlayerId,
          };
          if (options?.target) netMsg.target = options.target;
          if (!gameStarted) hello ??= msg;
          guest.send(netMsg);
        },
        endGame: (result) => {
          window.setTimeout(() => {
            if (disposed) return;
            closeOnDispose = false;
            router.replace(() =>
              createResultScreenAsGuestScreen({ guest, roomState: presentRoomState(), result })
            );
          }, 900);
        },
        // 게스트는 비밀을 모른다 — 호스트만 부르는 것이라 여긴 비워둔다
        publishSpectatorInfo: () => {},
        onStatusUpdate: (status) => {
          // 관전자 뷰는 점수판 DOM이 없으므로 업데이트 스킵
          if (!scoreHome || !scoreAway) return;
          if (!('hostScore' in status) && !('guestScore' in status)) return;
          const scoreBox = el.querySelector<HTMLDivElement>('#game-score');
          if (scoreBox) scoreBox.style.display = '';
          const h = Number(status['hostScore']) || 0;
          const g = Number(status['guestScore']) || 0;
          if (scoreHome.textContent !== String(h)) {
            scoreHome.textContent = String(h);
            if (h > lastHostScore) flashScore(scoreHome);
          }
          if (scoreAway.textContent !== String(g)) {
            scoreAway.textContent = String(g);
            if (g > lastGuestScore) flashScore(scoreAway);
          }
          lastHostScore = h;
          lastGuestScore = g;
        },
      };

      guest.onMessage = (msg) => {
        // 이모지 반응 — 호스트가 broadcast/relay 한 것
        if (msg.type === 'reaction') {
          showReactionBubble(msg.emoji, msg.nickname);
          return;
        }
        // 보스키(전원 공유): 누가 켜든 내 화면도 가짜 업데이트 + 정지, 누가 끄든 해제.
        if (msg.type === 'pause' && msg.boss) {
          bossOn = true;
          bossHandle?.showRemote();
          recomputePause();
          return;
        }
        if (msg.type === 'resume' && msg.boss) {
          bossOn = false;
          bossHandle?.hideRemote();
          recomputePause();
          return;
        }
        // 일시정지/재개 — 다른 사람이 ⚙️ 메뉴를 열었음. 내 화면 dim + 게임 모듈 정지.
        if (msg.type === 'pause') {
          othersPaused = true;
          showPauseOverlay(el, msg.byNickname);
          recomputePause();
          return;
        }
        if (msg.type === 'resume') {
          othersPaused = false;
          hidePauseOverlay(el);
          recomputePause();
          return;
        }
        // 채팅 — 호스트로부터 (자신이 보낸 건 echo 안 옴)
        if (msg.type === 'chat') {
          if (noChat) return; // 채팅 금지 게임이면 패널이 없어서 그릴 곳도 없다
          appendChatMessage(el, msg, false);
          return;
        }
        // 관전자 전용 종료 경로 — 플레이어들은 각 게임의 내부 메시지(bt:end / ah:end) 로
        // ctx.endGame 을 통해 이미 이동하므로 game_end 는 무시해도 된다.
        if (msg.type === 'game_end') {
          if (isSpectator && !disposed) {
            closeOnDispose = false;
            router.replace(() =>
              createResultScreenAsGuestScreen({ guest, roomState: presentRoomState(), result: msg.result })
            );
          }
          return;
        }
        // 방장이 방장을 넘겼다 — 끊길 때까지 기다릴 것 없이 바로 새 방장에게 붙는다.
        // (끊김만 보고 움직이면 유예 시간이 다 지나야 해서 몇 초씩 멈춰 있다)
        if (msg.type === 'host_transfer') {
          if (!disposed) {
            closeOnDispose = false; // 이양에 guest 를 재활용하므로 닫으면 안 된다
            attemptHostMigration(
              guest, msg.roomState,
              () => { alert(t('방장이 방을 나갔어요')); router.reset(() => createMenuScreen()); },
              msg.toPeerId,
            );
          }
          return;
        }
        // 방장이 게임 중 '대기실로 이동' — 나도 대기실(게스트)로 복귀(연결 유지)
        if (msg.type === 'return_to_lobby') {
          if (!disposed) {
            closeOnDispose = false;
            router.replace(() => createWaitingRoomAsGuestScreen({ guest, initialRoomState: msg.roomState }));
          }
          return;
        }
        // 도중에 들어온 관전자를 명단에 넣는다. 각자 제 판을 푸는 게임(사과/라면)은
        // 게스트가 관전자에게 점수를 보내는데, 명단에 없으면 관전 화면이 계속 0점이다.
        if (msg.type === 'player_joined') {
          if (!roomState.players.some((p) => p.peerId === msg.player.peerId)) roomState.players.push(msg.player);
          return;
        }
        // 다른 플레이어 이탈 — 호스트가 "남기고 계속"으로 판단해 broadcast 한 것.
        //   로컬시뮬 게임(테트리스/사과 등)은 게스트도 나간 사람을 자기 상태에서 정리해야
        //   상대 미니뷰/집계가 유령으로 남지 않는다. 호스트-authoritative 게임 모듈은
        //   onPeerLeft 안에서 !isHost 가드로 no-op 하므로 무해하다.
        if (msg.type === 'player_left') {
          const at = roomState.players.findIndex((p) => p.peerId === msg.peerId && p.role === 'spectator');
          if (at >= 0) roomState.players.splice(at, 1);
          leftPlayers.add(msg.peerId);
          if (gameStarted && gameModule) gameModule.onPeerLeft?.(msg.peerId);
          else leftBeforeStart.push(msg.peerId);
          return;
        }
        // 재연결 직후 방장이 지금 있는 화면 — 게임이 끝났거나 대기실로 갔으면 따라간다
        if (msg.type === 'room_state' && msg.phase && msg.phase !== 'game') {
          if (disposed) return;
          closeOnDispose = false;
          if (msg.phase === 'result') showToast(t('끊긴 사이에 게임이 끝났어요'), { kind: 'info' });
          router.replace(() => createWaitingRoomAsGuestScreen({ guest, initialRoomState: { ...msg.roomState, status: 'waiting' } }));
          return;
        }
        if (msg.type !== 'game_msg') return;
        // target이 나를 향하지 않으면 무시 (호스트가 relay 단계에서 거름)
        if (msg.target && msg.target !== myPlayerId) return;
        // 관전자 전용 비밀은 게임 모듈로 넘기지 않고 플랫폼이 그린다
        const gm = msg.payload as { type?: string; payload?: { lines?: SpectatorLine[] } };
        if (gm?.type === SPEC_INFO_TYPE) {
          paintSpectatorInfo(el, gm.payload?.lines ?? []);
          return;
        }
        // 보낸 사람은 방장이 중계할 때 붙여 준다 (방장이 보낸 것은 방장 id). 게임이 방장 것만 믿게 넘긴다
        if (gameStarted && gameModule) gameModule.onPeerMessage(msg.payload, msg.from);
        else pendingPayloads.push({ payload: msg.payload, from: msg.from }); // start 전 도착분 버퍼
      };

      // 이모지 반응 버튼 (게임 중) — 게스트는 호스트에게만 송신
      wireReactionBar(el, (emoji) => {
        const myNick = storage.getNickname();
        showReactionBubble(emoji, myNick);
        guest.send({ type: 'reaction', emoji, nickname: myNick });
      });
      // 반응 바 드래그 이동 (위치 localStorage 기억)
      const guestReactBar = el.querySelector<HTMLElement>('.reaction-bar-floating');
      if (guestReactBar) makeReactionBarDraggable(guestReactBar);

      // 일시적 끊김 — 재연결 오버레이. peer.ts 가 유예 안에 자동 재연결 시도.
      guest.onReconnecting = () => showReconnectOverlay();
      guest.onReconnected = () => {
        hideReconnectOverlay();
        // 끊긴 사이 보낸 정지/재개는 사라졌다 — 지금 상태를 다시 알린다
        if (!isSpectator) guest.send(iPaused
          ? { type: 'pause', byPeerId: guest.myPeerId, byNickname: guestNickname }
          : { type: 'resume', byPeerId: guest.myPeerId });
        // 끊긴 사이 지나간 수(手)를 따라잡는다. 안 하면 내 차례인데 나만 모르고 모두가 기다린다
        if (!gameStarted) return;
        if (gameModule?.onReconnected) gameModule.onReconnected();
        else if (hello) ctx.sendToPeer(hello);
      };

      guest.onDisconnect = () => {
        hideReconnectOverlay();
        // 게임은 접고 새 방장의 대기실로 전원 모인다. 구경하던 사람도 관전 그대로 따라간다.
        closeOnDispose = false; // 이양 시 guest 를 닫으면 안 됨(승격/재연결에 재활용)
        attemptHostMigration(guest, presentRoomState(), () => { alert(t('방장이 게임을 나갔어요')); router.reset(() => createMenuScreen()); });
      };

      leaveBtn.addEventListener('click', async () => {
        const ok = await showConfirm({
          title: t('게임을 나갈까요?'),
          message: t('게임만 나가는 게 아니라 방에서도 나가요.'),
          confirmLabel: t('나가기'),
          danger: true,
        });
        if (ok) router.reset(() => createMenuScreen());
      });

      // 인게임 메뉴 모달 (⚙️ / Esc) — 열림/닫힘 시 pause/resume 송신 + 게임 모듈 정지
      cleanupMenu = wireGameMenuModal(el, {
        // 게스트는 호스트와의 연결 한 줄만 본다
        netInfo: async () => netRowHTML(
          t('방장과의 연결'),
          await guest.connectionKind(),
          guest.myPing,
        ),
        // (배지는 아래 setInterval 에서 따로 갱신한다)
        onOpen: () => {
          // 관전자는 전체 일시정지를 걸 수 없음 — 관전자가 메뉴 열었다고 플레이어들 게임이
          //   멈추면 안 됨(그리핑 방지). 관전자 메뉴는 나가기 용도로만.
          if (isSpectator) return;
          iPaused = true;
          guest.send({ type: 'pause', byPeerId: guest.myPeerId, byNickname: guestNickname });
          recomputePause();
        },
        onClose: () => {
          if (isSpectator) return;
          iPaused = false;
          guest.send({ type: 'resume', byPeerId: guest.myPeerId });
          recomputePause();
        },
      });

      // 연결 배지 — 게스트는 호스트와의 연결 하나가 전부다
      netBadgeTimer = window.setInterval(() => {
        void guest.connectionKind().then((kind) => {
          renderNetBadge(el, guest.myPing, kind, '');
        });
      }, NET_BADGE_MS);

      // 보스키(Esc) — 내가 켜면 전원에게 boss pause broadcast(호스트가 relay). 관전자는 로컬만(그리핑 방지).
      bossHandle = mountBossKey(
        () => {
          if (isSpectator) return; // 관전자는 자기 화면만 가려짐(위 show()가 이미 오버레이 띄움), broadcast 안 함
          bossOn = true;
          guest.send({ type: 'pause', byPeerId: guest.myPeerId, byNickname: guestNickname, boss: true });
          recomputePause();
        },
        () => {
          if (isSpectator) return;
          bossOn = false;
          guest.send({ type: 'resume', byPeerId: guest.myPeerId, boss: true });
          recomputePause();
        },
      );

      // 채팅 패널 — 게스트: 자기 화면 append + 호스트로 송신 (호스트가 다른 게스트로 relay)
      if (!noChat) cleanupChat = wireChatPanel(el, {
        onCheat: (code) => gameModule?.onCheatCode?.(code),   // 채팅엔 안 남고 게임으로만
        onSend: (text) => {
          const msg: ChatMsg = {
            type: 'chat',
            peerId: guest.myPeerId,
            nickname: guestNickname,
            text,
            timestamp: Date.now(),
          };
          appendChatMessage(el, msg, true);
          guest.send(msg);
        },
      });

      // Ping 배지 — 호스트가 보고해주는 내 편도 지연 표시
      // (핑 배지 제거됨)

      (async () => {
        try {
          const loaded = await game.load();
          if (disposed) return; // 아직 start 전이라 치울 것도 없다
          clearStaleFlag();
          gameModule = loaded;
          // 시작 전 3초 카운트다운 — 모든 게임 공통. 관전자는 게임 도중 합류라 제외.
          if (!isSpectator) {
            await playStartCountdown(el, 3);
            if (disposed) return;
          }
          startCalled = true;
          await gameModule.start(ctx);
          gameStarted = true;
          for (const p of pendingPayloads) gameModule.onPeerMessage(p.payload, p.from);
          pendingPayloads.length = 0;
          recomputePause();
          for (const id of leftBeforeStart.splice(0)) gameModule.onPeerLeft?.(id);
        } catch (err) {
          console.error('[gameScreen/guest] failed to start game', err);
          // 배포 직후 낡은 탭이면 게임 파일을 못 찾는다 — 묻지 말고 새로고침해서 살린다
          if (isStaleBuild(err) && recoverFromStaleBuild()) return;
          alert(t('게임을 시작할 수 없어요'));
          router.reset(() => createMenuScreen());
        }
      })();

      return el;
    },

    dispose() {
      disposed = true;
      hideReconnectOverlay();
      if (startCalled) gameModule?.destroy(); // 카운트다운 중에 나가면 치울 게 없고, 부르면 터진다
      gameModule = null;
      guest.onMessage = null;
      guest.onDisconnect = null;
      guest.onReconnecting = null;
      guest.onReconnected = null;
      guest.onPingChanged = null;
      cleanupMenu?.();
      if (netBadgeTimer !== null) window.clearInterval(netBadgeTimer);
      cleanupMenu = null;
      cleanupChat?.();
      cleanupChat = null;
      bossHandle?.cleanup();
      bossHandle = null;
      if (closeOnDispose) guest.close();
    },
  };
}

