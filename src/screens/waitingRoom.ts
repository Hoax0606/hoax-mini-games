import type { Screen } from '../core/screen';
import { router } from '../core/screen';
import { storage } from '../core/storage';
import type { HostSession, JoinRequest, JoinDecision } from '../core/peer';
import { logNet, GuestSession } from '../core/peer';
import { getGameById, GLOBAL_MAX_PLAYERS, MAX_SPECTATORS } from '../games/registry';
import type { Player, RoomState } from '../games/types';
import { createGameScreenAsHostScreen, createGameScreenAsGuestScreen } from './gameScreen';
import { createMenuScreen } from './menu';
import { buildReactionBarHTML, wireReactionBar, showReactionBubble } from '../ui/reactions';
import { buildChatPanelHTML, wireChatPanel, appendChatMessage, appendChatSystemMessage } from '../ui/chat';
import { showToast } from '../ui/toast';
import { showConfirm } from '../ui/confirm';
import type { ChatMsg } from '../games/types';
import { publishRoom, updatePublicRoom, unpublishRoom } from '../core/roomDirectory';
import {
  buildGameTilesHTML, buildGameOptionsHTML, buildPickedGameHTML,
  buildPlayerFilterHTML, wirePlayerFilter, reconcileOptions, type PlayerFilter,
  buildCategoryFilterHTML, wireCategoryFilter, type CategoryFilter,
} from '../ui/gamePicker';
import { escapeHtml } from '../ui/escape';
import { showReconnectOverlay, hideReconnectOverlay } from '../ui/reconnectOverlay';
import { icon } from '../ui/icons';
import { t } from '../core/i18n';
import { showGameHelp } from '../ui/helpDialog';

/**
 * 대기실 — 호스트 측 / 게스트 측 factory 2종.
 *
 * 다인 지원 (Phase 1-B):
 *   - 방 인원은 게임마다 다름: game.meta.minPlayers ~ maxPlayers
 *   - 호스트: HostSession.maxAccepted는 createRoom에서 이미 maxPlayers-1로 세팅됨
 *   - 참가자 UI는 players 배열 기반 동적 렌더 (남는 자리는 점선 박스)
 *   - 시작 조건: 참가자 수 >= minPlayers
 *   - 게스트 입장/퇴장 시 호스트가 player_joined / player_left + room_state broadcast
 *   - 게스트 측은 room_state 수신 시 participants 섹션을 통째로 재렌더
 */

// ============================================
// 공통 헬퍼
// ============================================

/**
 * 방이 공개인지 비공개인지 한눈에.
 *
 * 예전엔 대기실만 보고선 둘을 구분할 수가 없었다. 방장은 자기가 뭐로 만들었는지
 * 깜빡하고, 게스트는 이 방이 목록에 공개돼 있는지 알 길이 없었다.
 * 배지는 방찾기 목록(publicRooms)과 같은 걸 쓴다 — 두 화면의 뜻이 같아야 한다.
 */
function roomVisibilityBadge(isPrivate: boolean): string {
  return isPrivate
    ? `<span class="public-room-badge is-locked room-vis">${icon('lock', { size: 13 })} ${t('비공개')}</span>`
    : `<span class="public-room-badge is-waiting room-vis">${icon('globe', { size: 13 })} ${t('공개')}</span>`;
}

/**
 * 참가자 리스트 HTML — 방 정원만큼 슬롯 생성, 빈 슬롯은 점선.
 * @param enteringPeerId 방금 들어온 사람. 그 행에만 입장 모션 클래스를 붙인다.
 */
function renderParticipantsHTML(
  players: Player[],
  maxPlayers: number,
  myPeerId: string | null,
  showKick = false,
  enteringPeerId: string | null = null,
): string {
  // 관전자는 자리를 차지하지 않는다 — 목록 아래쪽에 따로 모아 보여준다
  const seated = players.filter((p) => p.role !== 'spectator');
  const watchers = players.filter((p) => p.role === 'spectator');

  const cells = seated.map((p) => {
    const badgeText = p.isHost ? t('방장') : t('손님');
    // 배지 색은 아래 hostCls(.participant-host / .participant-guest)가 결정한다.
    const hostCls = p.isHost ? 'participant-host' : 'participant-guest';
    const isMe = myPeerId !== null && p.peerId === myPeerId;
    const nameHtml = isMe
      ? `${escapeHtml(p.nickname)} <span class="participant-you">${t('(나)')}</span>`
      : escapeHtml(p.nickname);
    // 게스트 준비 배지 — 준비 완료일 때만 표시(방장/미준비는 표시 안 함)
    const readyTag = !p.isHost && p.ready
      ? `<span class="participant-ready is-ready">${t('준비')}</span>`
      : '';
    // 방장 화면에서만, 방장 본인이 아닌 참가자에게 강퇴(❌) 버튼
    const kickBtn = showKick && !p.isHost
      ? `<button class="participant-kick" data-kick-peer="${escapeHtml(p.peerId)}" title="${t('강퇴')}" aria-label="${t('강퇴')}">×</button>`
      : '';
    // 방장 넘기기 — 판에 앉은 사람에게만 준다. 구경하러 온 사람에게 방을 떠안길 일은 없다
    const crownBtn = showKick && !p.isHost
      ? `<button class="participant-crown" data-crown-peer="${escapeHtml(p.peerId)}" title="${t('방장 넘기기')}" aria-label="${t('방장 넘기기')}">${t('방장 넘기기')}</button>`
      : '';
    // data-peer 는 퇴장 애니메이션 때 그 행을 집어내려고 쓴다(없으면 누가 나갔는지 DOM 에서 못 찾음)
    const enterCls = p.peerId === enteringPeerId ? ' is-entering' : '';
    return `
      <div class="participant ${hostCls}${enterCls}" data-peer="${escapeHtml(p.peerId)}">
        <span class="participant-badge">${badgeText}</span>
        <span class="participant-name">${nameHtml}</span>
        ${readyTag}
        ${crownBtn}
        ${kickBtn}
      </div>
    `;
  });
  // 남은 정원만큼 점선 "빈 자리" 고스트 슬롯 — 왼쪽 여백을 채워 방이 채워질 공간을 암시
  for (let i = seated.length; i < maxPlayers; i++) {
    cells.push(`
      <div class="participant participant-empty">
        <span class="participant-name">${t('친구를 기다리는 중')}</span>
      </div>
    `);
  }
  if (watchers.length > 0) {
    cells.push(`<div class="participant-watch-title">${t('관전 {0}명', watchers.length)}</div>`);
    for (const p of watchers) {
      const isMe = myPeerId !== null && p.peerId === myPeerId;
      const nameHtml = isMe
        ? `${escapeHtml(p.nickname)} <span class="participant-you">${t('(나)')}</span>`
        : escapeHtml(p.nickname);
      const kickBtn = showKick && !p.isHost
        ? `<button class="participant-kick" data-kick-peer="${escapeHtml(p.peerId)}" title="${t('강퇴')}" aria-label="${t('강퇴')}">×</button>`
        : '';
      cells.push(`
        <div class="participant participant-watcher" data-peer="${escapeHtml(p.peerId)}">
          <span class="participant-badge">${t('관전')}</span>
          <span class="participant-name">${nameHtml}</span>
          ${kickBtn}
        </div>
      `);
    }
  }
  return cells.join('');
}

/** 현재 URL에 ?room=XXXXX 붙여 공유용 링크 생성 (base 경로/호스트 자동 유지) */
function buildRoomShareUrl(roomCode: string): string {
  const url = new URL(window.location.href);
  // 방 안의 ?는 기존에 있을 리 없지만 안전하게 set
  url.searchParams.set('room', roomCode);
  // hash는 제거 (혹시라도 있을 경우 깔끔한 링크 유지)
  url.hash = '';
  return url.toString();
}

// ============================================
// 호스트 대기실
// ============================================

/** 자동 준비 설정 — 브라우저별로 기억한다 */
const AUTO_READY_KEY = 'hoax:autoReady';

export interface WaitingRoomAsHostArgs {
  host: HostSession;
  gameId: string;
  isPrivate: boolean;
  password: string;
  roomOptions: Record<string, string>;
  /**
   * 결과 화면 '대기실로 이동'으로 재진입할 때, 이미 연결돼 있는 게스트들을 그대로 넘김.
   * (새 방일 땐 undefined — 게스트는 join_request 로 들어온다.) 준비 상태는 리셋된다.
   */
  initialPlayers?: Player[];
  /**
   * 방장 이양으로 승격된 방. true 면 (1)공개목록 등록 안 함(코드 라우팅 불가) (2)재접속하는
   * 생존자의 비번 검증 스킵(옛 비번을 승계자가 모름 — peerId 를 아는 기존 멤버만 붙으므로 안전).
   */
}

export function createWaitingRoomAsHostScreen(args: WaitingRoomAsHostArgs): Screen {
  const { host, isPrivate, password } = args;
  const { migrated } = args.host;
  // gameId/roomOptions 는 방 안에서 방장이 게임을 고르면 바뀐다 → let.
  let gameId = args.gameId;
  let roomOptions: Record<string, string> = { ...args.roomOptions };

  let closeOnDispose = true;
  let cleanupChatHost: (() => void) | null = null;
  const hostNickname = storage.getNickname();
  // 개발용 솔로 테스트 — 닉네임 'AlphaTest' 면 최소인원 무시하고 혼자 게임 시작 가능(인게임 UI 미리보기용).
  const devSolo = hostNickname === 'AlphaTest';

  // 방 내부 상태 — guestPlayers는 방장 제외한 참가자들.
  // 결과 화면에서 되돌아온 경우 이미 연결된 게스트를 seed (준비는 리셋 → 다시 준비해야 시작 가능).
  // 살아있는 연결만 남긴다. 게임 도중 끊긴 사람은 peerId 가 바뀜 채 관전자로 다시 들어오는데,
  // 결과 화면에서 관전자를 전부 참가자로 올려버려서 끊긴 옆 항목까지 같이 살아나버렸다
  // (같은 사람이 두 번 보이던 이유). 유예 중인 끊김은 acceptedConns 에 남아 있어서 안 사라진다.
  const liveGuestIds = new Set(args.host.listGuestPeerIds());
  // 역할은 넘어온 그대로 둔다. 여기서 전원을 'player' 로 덮던 탓에, 결과 화면이나
  // 게임 화면에서 관전을 지켜 보내줘도 대기실에 들어오는 순간 참가자가 돼 버렸다.
  let guestPlayers: Player[] = (args.initialPlayers ?? [])
    .filter((p) => !p.isHost && liveGuestIds.has(p.peerId))
    .map((p) => ({ ...p, ready: false }));

  // 게임이 아직 안 정해졌을 수 있음(gameId='') → 그때 정원은 전체 상한.
  /** 실제 판에 앉는 게스트 수 (관전자 제외) */
  const seatedGuests = (): number => guestPlayers.filter((g) => g.role !== 'spectator').length;
  /** 관전 중인 게스트 수 */
  const watchingGuests = (): number => guestPlayers.length - seatedGuests();
  /**
   * 판에 앉는 총인원 (방장 + 앉은 게스트). **게임 정원과 비교할 땐 반드시 이걸 쓴다.**
   * 예전엔 `1 + guestPlayers.length` 로 세서 관전자까지 정원을 먹었다 —
   * 참가 2 + 관전 2 인데 "4명이라 에어하키 못 한다"고 거부당하던 게 이것 때문.
   */
  const seatedCount = (): number => 1 + seatedGuests();

  const currentGame = () => getGameById(gameId);
  const maxPlayers = (): number => currentGame()?.meta.maxPlayers ?? GLOBAL_MAX_PLAYERS;
  const minPlayers = (): number => currentGame()?.meta.minPlayers ?? 2;

  /**
   * 받을 수 있는 게스트 수 갱신.
   * 관전자는 판에 안 앉으니 정원을 안 먹는다 — 2인 게임에도 구경꾼이 붙을 수 있게.
   * 다만 전체 연결 수는 상한을 둔다(무한정 붙으면 호스트가 버틴다).
   */
  const recomputeAccept = (): void => {
    const seats = Math.max(1, maxPlayers() - 1);
    host.maxAccepted = seats + MAX_SPECTATORS;
  };

  const hostPlayer: Player = {
    peerId: host.myPeerId,
    nickname: hostNickname,
    isHost: true,
    role: 'player',
  };

  /** 현재 방 상태 스냅샷 (broadcast/게스트에게 넘길 때 사용) */
  const snapshotRoomState = (): RoomState => {
    const players: Player[] = [hostPlayer, ...guestPlayers];
    return {
      roomId: host.roomId,
      gameId,
      players,
      hostNickname,
      // 호환용: 2인 게임에서 기존 코드가 참조할 수 있으므로 첫 게스트 닉네임만
      guestNickname: guestPlayers[0]?.nickname ?? null,
      isPrivate,
      roomOptions,
      status: 'waiting',
    };
  };

  return {
    render() {
      const el = document.createElement('div');
      el.className = 'screen';
      el.innerHTML = `
        <button class="back-btn" id="leave-btn" title="${t('방 나가기')}">×</button>

        <div class="card waiting-card">
          <!-- 제목 줄은 아래 body 와 같은 2단(260px + 나머지). '대기실'은 참가자 칼럼 위,
               '게임 선택'은 그리드 위에 정확히 얹힌다. -->
          <div class="waiting-head">
            <div class="waiting-head-title">
              <div class="card-title">${t('대기실')} ${roomVisibilityBadge(isPrivate)}</div>
              ${isPrivate && password
                ? `<div class="room-pass">${t('비밀번호')} <b>${escapeHtml(password)}</b></div>`
                : ''}
            </div>
            <div class="waiting-section-title waiting-head-game">
              ${t('게임 선택')}
              <button type="button" class="help-btn" id="host-help-btn" hidden>${icon('question', { size: 14, hue: '#2a9488' })}${t('도움말')}</button>
              <span class="pf-wrap" id="game-filter"></span>
            </div>
          </div>

          <div class="waiting-body">
            <div class="waiting-left">
              <div class="waiting-section-title">
                ${t('참가자')} <span class="waiting-count" id="player-count">${t('{0} / {1}명', 1, maxPlayers())}</span>
                <button class="btn btn-secondary btn-sm waiting-invite-btn" id="share-btn"
                        title="${t('초대 링크 복사')}">${icon('link', { size: 16, hue: '#5b9dff' })} ${t('초대')}</button>
              </div>
              <div class="participants" id="participants"></div>
              <button class="btn btn-primary btn-lg btn-block" id="start-btn" disabled>
                ${t('친구를 기다리는 중')}
              </button>
              <div style="margin-top: 10px;">${buildReactionBarHTML()}</div>
            </div>

            <div class="waiting-right">
              <div class="change-game-grid waiting-grid" id="game-grid"></div>
              <div class="change-game-options waiting-options" id="game-options"></div>
            </div>
          </div>
        </div>

        ${buildChatPanelHTML()}

      `;

      const participantsEl = el.querySelector<HTMLDivElement>('#participants')!;
      const startBtn = el.querySelector<HTMLButtonElement>('#start-btn')!;
      const gameGridEl = el.querySelector<HTMLDivElement>('#game-grid')!;
      const gameFilterEl = el.querySelector<HTMLDivElement>('#game-filter')!;
      const gameOptionsEl = el.querySelector<HTMLDivElement>('#game-options')!;
      const hostHelpBtn = el.querySelector<HTMLButtonElement>('#host-help-btn');
      // 도움말 — 카드가 매 렌더마다 새로 그려지므로 화면에 위임해서 한 번만 건다
      el.addEventListener('click', (e) => {
        if (!(e.target as HTMLElement).closest('.help-btn')) return;
        const g = getGameById(gameId);
        if (g) showGameHelp(g.meta);
      });
      /** 인원수 필터. refreshUI 가 자주 도니까 바깥에 둬서 사람이 고른 값이 안 날아가게 한다 */
      let gameFilter: PlayerFilter = null;
      let catFilter: CategoryFilter = null;
      /** 자리가 꽉 찼어서 관전으로 받기로 한 사람들 (onJoinRequest → onGuestConnected 전달용) */
  const joinedAsSpectator = new Set<string>();
      /** 방금 들어온 사람 — refreshUI 가 그 행에만 입장 모션을 건다. 그리고 바로 비운다 */
      let enteringPeerId: string | null = null;

      /**
       * 나간 사람 행을 접은 뒤 다시 그린다.
       * 바로 refreshUI 를 돌리면 행이 순간삭제돼서 아래 칸들이 덜컥 올라온다.
       * 행을 못 찾으면(이미 다시 그려졌거나 게스트가 아니면) 그냥 즉시 재렌더.
       */
      const collapseParticipant = (peerId: string, done: () => void): void => {
        const row = participantsEl.querySelector<HTMLElement>(`.participant[data-peer="${CSS.escape(peerId)}"]`);
        if (!row) { done(); return; }
        row.classList.add('is-leaving');
        window.setTimeout(done, 260); // CSS participant-out 길이와 맞춤
      };
      const shareBtn = el.querySelector<HTMLButtonElement>('#share-btn')!;
      if (migrated) shareBtn.style.display = 'none'; // 넘겨받은 방은 코드로 못 들어온다 — 죽은 링크를 주지 않는다
      const leaveBtn = el.querySelector<HTMLButtonElement>('#leave-btn')!;
      const playerCountEl = el.querySelector<HTMLSpanElement>('#player-count')!;

      // 공개/비공개 모두 디렉토리(Firebase)에 등록. 비공개방은 isPrivate=true 로 목록에 🔒 표시되고,
      // 입장하려면 비번을 입력해야 함(호스트 onJoinRequest 에서 검증). 게스트 입장/퇴장 때 인원 갱신.
      // 이 항목은 대기→게임→결과 화면 내내 유지되고, 호스트가 방을 완전히 닫을 때만(dispose+closeOnDispose) 제거.
      // 승격 방(migrated)은 코드-라우팅이 안 되므로 공개목록에 올리지 않는다(누르면 못 들어감).
      if (!migrated) {
        publishRoom({
          roomId: host.roomId,
          hostNickname,
          gameId,
          gameName: currentGame()?.meta.name ?? '게임 고르는 중', // 번역은 보는 쪽이 한다
          playerCount: seatedCount(),
          maxPlayers: maxPlayers(),
          status: 'waiting',
          isPrivate,
          createdAt: Date.now(),
        }).catch((err) => console.error('[waitingRoom] publishRoom failed', err));
      }

      /** 참가자 리스트 / 카운터 / 게임이름 / 옵션 / 시작·게임선택 버튼 상태 동기화 */
      const refreshUI = (): void => {
        const players = [hostPlayer, ...guestPlayers];
        // 인원·시작 조건은 판에 앉는 사람만 센다 (관전자 제외)
        const seatedPlayers = players.filter((p) => p.role !== 'spectator');
        const max = maxPlayers();
        participantsEl.innerHTML = renderParticipantsHTML(players, max, hostPlayer.peerId, true, enteringPeerId);
        playerCountEl.textContent = t('{0} / {1}명', seatedPlayers.length, max);

        // 게임 타일 그리드 (항상 노출, 인원 초과 게임은 잠금). 재렌더 시 스크롤 위치 보존
        //   (게임 고를 때마다 innerHTML 재생성돼 스크롤이 위로 튀던 문제 방지)
        const gridScroll = gameGridEl.scrollTop;
        gameGridEl.innerHTML = buildGameTilesHTML(seatedPlayers.length, gameId, {
          enforceMin: false,
          filter: gameFilter,
          category: catFilter,
        });
        gameGridEl.scrollTop = gridScroll;
        // 필터도 같이 갱신 — 인원이 바뀌면 '지금 방 인원' 표시가 따라가야 한다
        gameFilterEl.innerHTML =
          buildCategoryFilterHTML(catFilter) + buildPlayerFilterHTML(gameFilter, seatedPlayers.length);
        wireCategoryFilter(gameFilterEl, (c) => { catFilter = c; refreshUI(); });
        wirePlayerFilter(gameFilterEl, (n) => { gameFilter = n; refreshUI(); });
        // 옵션 박스는 항상 노출(통일성) — 옵션 있으면 셀렉트, 없으면 '설정 없음', 미선택이면 안내.
        gameOptionsEl.innerHTML = buildGameOptionsHTML(gameId, roomOptions);
        // 도움말은 고른 게임이 있을 때만. hidden 속성은 inline-flex 에 지므로 style 로 끊는다
        if (hostHelpBtn) hostHelpBtn.style.display = gameId ? '' : 'none';
        wireGameArea();

        // 강퇴 버튼 배선 — 방장이 해당 게스트 연결을 끊음(onGuestDisconnected 가 정리)
        participantsEl.querySelectorAll<HTMLButtonElement>('.participant-kick').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const peerId = btn.dataset.kickPeer;
            if (!peerId) return;
            const target = guestPlayers.find((g) => g.peerId === peerId);
            if (!target) return;
            const ok = await showConfirm({
              title: t('강퇴할까요?'),
              message: t('{0} 님이 방에서 나가고,\n이 방에 다시 들어올 수 없어요.', target.nickname),
              confirmLabel: t('강퇴'),
              danger: true,
            });
            if (!ok) return;
            host.bannedNicknames.add(target.nickname);
            host.kick(peerId);
          });
        });

        // 방장 넘기기 배선
        participantsEl.querySelectorAll<HTMLButtonElement>('.participant-crown').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const peerId = btn.dataset.crownPeer;
            if (!peerId) return;
            const target = guestPlayers.find((g) => g.peerId === peerId);
            if (!target) return;
            const ok = await showConfirm({
              title: t('방장을 넘길까요?'),
              message: t('{0} 님이 새 방장이 돼요.\n나는 손님으로 남고, 방 코드와 비밀번호는 더 못 써요.', target.nickname),
              confirmLabel: t('넘기기'),
            });
            if (!ok) return;
            handOver(peerId);
          });
        });

        // 전원 준비돼야 시작 가능(방장은 항상 준비된 것으로 취급 → 게스트만 검사).
        const notReady = guestPlayers.filter((g) => g.role !== 'spectator' && !g.ready).length;
        const needMin = devSolo ? 1 : minPlayers(); // AlphaTest = dev 솔로: 최소인원 무시(혼자 시작)
        if (!gameId) {
          startBtn.disabled = true;
          startBtn.textContent = t('게임을 먼저 골라주세요');
        } else if (seatedPlayers.length < needMin) {
          startBtn.disabled = true;
          startBtn.textContent = t('{0}명 더 필요해요', needMin - seatedPlayers.length);
        } else if (notReady > 0) {
          startBtn.disabled = true;
          startBtn.textContent = t('준비 대기 중 ({0}명)', notReady);
        } else {
          startBtn.disabled = false;
          startBtn.textContent = t('게임 시작');
        }
      };
      refreshUI();

      /**
       * 방장 넘기기.
       *
       * 전원에게 누가 새 방장인지 알린 뒤, 나는 방을 닫고 **손님으로 다시 들어간다**.
       * 내 peer 는 방 코드 그 자체(codeToPeerId)라서 들고 있을 수가 없다 —
       * 그대로 두면 방 코드가 방장도 아닌 나를 가리킨다. 버리고 새로 받는다.
       * 그래서 넘긴 뒤에는 방 코드·비밀번호가 더는 통하지 않는다(새 방장의 id 는
       * 무작위라 코드로 못 바꾼다). 이미 들어와 있는 사람끼리는 그대로 이어진다.
       */
      const handOver = (toPeerId: string): void => {
        const snapshot = snapshotRoomState();
        host.send({ type: 'host_transfer', toPeerId, roomState: snapshot });
        closeOnDispose = false;        // 아래에서 직접 닫는다
        if (!migrated) unpublishRoom(host.roomId).catch(() => {});
        // 통지가 전달될 틈을 주고 닫는다. 보내자마자 끊으면 datachannel 이
        // 동기로 뜯겨서 통지가 유실되고, 전원이 '방장이 그냥 끊겼다'로 처리한다.
        window.setTimeout(() => {
          host.close();
          void rejoinAsGuest(toPeerId);
        }, 250);
      };

      /** 넘긴 뒤 새 방장에게 손님으로 붙는다. 새 방장이 승격을 마칠 때까지 몇 번 기다려 준다 */
      const rejoinAsGuest = async (newHostPeerId: string): Promise<void> => {
        showToast(t('방장을 넘겼어요 · 다시 들어가는 중'), { kind: 'info' });
        // 새 방장이 peer 를 호스트로 올리는 데 한 박자 걸린다. 그 전에 붙으면 아무도 안 받는다
        await new Promise((r) => window.setTimeout(r, 1200));
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const guest = await GuestSession.connectToPeer(newHostPeerId);
            guest.send({ type: 'join_request', nickname: hostNickname });
            router.replace(() => createWaitingRoomAsGuestScreen({
              guest,
              initialRoomState: {
                ...snapshotRoomState(),
                players: snapshotRoomState().players
                  .filter((p) => p.peerId !== host.myPeerId)
                  .map((p) => ({ ...p, isHost: p.peerId === newHostPeerId, ready: false })),
              },
            }));
            return;
          } catch {
            await new Promise((r) => window.setTimeout(r, 1000));
          }
        }
        showToast(t('새 방장에게 다시 들어가지 못했어요'), { kind: 'warn' });
        router.reset(() => createMenuScreen());
      };

      /** 방장이 게임을 고르거나 바꿈 — gameId/옵션/정원/디렉토리 갱신 후 전원 동기화 */
      const selectGame = (newGameId: string, newOptions: Record<string, string>): void => {
        const g = getGameById(newGameId);
        if (!g) return;
        // 관전자는 자리를 안 먹으니 세지 않는다. 타일 잠금(buildGameTilesHTML)도 같은 기준이라
        // 여기서 전체 인원을 세면 "열려 있는 타일을 눌렀는데 거부당하는" 꼴이 된다
        const playerCount = seatedCount();
        // 현재 인원이 그 게임 최대 인원을 넘으면 못 고름 (picker 에서 이미 비활성이지만 방어)
        if (playerCount > g.meta.maxPlayers) {
          showToast(t('{0}은(는) {1}명까지예요 (현재 {2}명)', t(g.meta.name), g.meta.maxPlayers, playerCount), { kind: 'warn' });
          return;
        }
        gameId = newGameId;
        roomOptions = reconcileOptions(newGameId, { ...newOptions });
        // 게임·설정이 바뀔 때마다 준비를 풀었더니 방장이 고르는 사이 계속 다시 눌러야 했다.
        // 이제 준비는 그대로 둔다 — 바뀐 게임이 싫으면 게스트가 직접 준비를 풀면 된다.
        // 정원 좁힘 — 이후 입장은 이 게임 기준으로 막힘
        recomputeAccept();
        // 전원에게 새 방 상태 통지 + 공개목록 갱신(게임이름/정원)
        host.send({ type: 'room_state', roomState: snapshotRoomState() });
        if (!migrated) updatePublicRoom(host.roomId, {
          gameId,
          gameName: g.meta.name,
          maxPlayers: g.meta.maxPlayers,
          playerCount,
        }).catch(() => {});
        refreshUI();
      };

      // 게임 타일 클릭 / 옵션 변경 배선 — refreshUI 가 그리드를 다시 그릴 때마다 재호출.
      function wireGameArea(): void {
        gameGridEl.querySelectorAll<HTMLButtonElement>('.change-game-card:not(.is-disabled)').forEach((card) => {
          card.addEventListener('click', () => {
            const gid = card.dataset.gameId;
            if (!gid || gid === gameId) return; // 이미 고른 게임이면 무시(옵션 리셋 방지)
            const g = getGameById(gid);
            if (!g) return;
            const opts: Record<string, string> = {};
            for (const o of g.meta.roomOptions) opts[o.key] = o.defaultValue;
            selectGame(gid, opts); // 즉시 적용 → refreshUI 로 강조/옵션 갱신
          });
        });
        // 옵션 select 변경 — 그리드 재렌더 없이 옵션만 반영(select 값은 native 유지)
        gameOptionsEl.querySelectorAll<HTMLSelectElement>('select[id^="opt-"]').forEach((sel) => {
          sel.addEventListener('change', () => {
            const key = sel.id.replace('opt-', '');
            // reconcile — 상위 옵션(국가 등)이 바뀌면 거기 안 맞는 하위 값(노선)을 첫 유효값으로.
            // 안 하면 국가를 한국으로 바꿔도 노선엔 일본 노선이 남아 그대로 시작된다.
            roomOptions = reconcileOptions(gameId, { ...roomOptions, [key]: sel.value });
            // 게임·설정이 바뀔 때마다 준비를 풀었더니 방장이 고르는 사이 계속 다시 눌러야 했다.
            // 이제 준비는 그대로 둔다 — 바뀐 게임이 싫으면 게스트가 직접 준비를 풀면 된다.
            host.send({ type: 'room_state', roomState: snapshotRoomState() });
            if (!migrated) updatePublicRoom(host.roomId, { playerCount: seatedCount() }).catch(() => {});
            refreshUI(); // 시작 버튼/참가자 준비 배지 갱신
          });
        });
      }

      // ---- 방 로직 콜백 ----
      host.onJoinRequest = (req: JoinRequest, fromPeerId: string): JoinDecision => {
        // 강퇴한 사람이 같은 링크로 곧장 다시 들어오던 문제. 호스트가 차단 목록을 들고 거른다.
        // 기준이 닉네임인 이유: peerId 는 새로고침하면 바뀌어서 재입장을 못 막는다.
        // 닉네임을 바꾸면 뚫리지만 친구끼리 쓰는 방이라 이 정도면 충분하다.
        if (host.bannedNicknames.has(req.nickname)) {
          return { accept: false, reason: 'kicked' };
        }
        // 좌석 기준 — 관전자는 자리를 안 먹으니 구경꾼이 있어도 새 참가자를 받을 수 있다
        // 자리가 꽉 찼으면 관전으로 받는다.
        // 예전엔 그냥 거절해서, 2인 게임은 구경하러 온 사람이 문앱에서 막혐 —
        // 관전을 고를 기회조차 없었다. 자리가 나면 대기실에서 '참가하기'를 누르면 된다.
        const seatFull = seatedGuests() >= maxPlayers() - 1;
        // 본인이 관전으로 넣어달라고 했으면 자리가 비어도 관전이다.
        // 방장이 바뀌어 전원이 다시 입장 요청을 보낼 때, 구경하던 사람이
        // 그대로 구경하게 하는 길이다.
        const wantsSpectate = req.asSpectator === true;
        const asSpectator = seatFull || wantsSpectate;
        // 관전은 게임 정원과 별도 정원을 쓴다. 예전엔 전체 연결 수로 막아서
        // 10인 게임이 차면 구경꾼이 한 명도 못 들어왔다.
        if (asSpectator && watchingGuests() >= MAX_SPECTATORS) {
          return { accept: false, reason: 'room_full' };
        }
        if (isPrivate && !migrated && req.password !== password) {
          return { accept: false, reason: 'wrong_password' };
        }
        if (asSpectator) joinedAsSpectator.add(fromPeerId);
        // 수락 — preview에 새 게스트 포함해서 반환 (게스트가 받자마자 본인 포함된 상태)
        const newPlayer: Player = {
          peerId: fromPeerId,
          nickname: req.nickname,
          isHost: false,
          role: asSpectator ? 'spectator' : 'player',
        };
        const preview: RoomState = {
          ...snapshotRoomState(),
          players: [hostPlayer, ...guestPlayers, newPlayer],
          guestNickname: guestPlayers[0]?.nickname ?? newPlayer.nickname,
        };
        return { accept: true, roomState: preview, asSpectator };
      };

      host.onGuestConnected = (nickname, peerId) => {
        // 자리가 없어서 관전으로 받은 사람은 그 역할 그대로 들어온다
        const asSpec = joinedAsSpectator.delete(peerId);
        const newPlayer: Player = { peerId, nickname, isHost: false, role: asSpec ? 'spectator' : 'player' };
        // 같은 peerId 가 이미 있으면 중복 추가 금지 (재연결 등으로 두 번 불릴 수 있다)
        guestPlayers = guestPlayers.filter((g) => g.peerId !== peerId);
        guestPlayers.push(newPlayer);
        recomputeAccept();

        // 다른 기존 게스트들에게 새 게스트 입장 알림 (신규 게스트는 join_accepted로 이미 받음)
        host.send({ type: 'player_joined', player: newPlayer });
        // 전원에게 최신 방 상태 동기화
        host.send({ type: 'room_state', roomState: snapshotRoomState() });

        // 입장은 토스트 대신 참가자 칸에서 직접 보여준다 — 바로 옆에서 목록이 바뀌는데
        // 화면 반대편 하단에 글자로 또 알릴 이유가 없다. 놓쳐도 채팅에 소식으로 남는다.
        enteringPeerId = newPlayer.peerId;
        refreshUI();
        enteringPeerId = null;
        appendChatSystemMessage(el, t('{0} 님이 들어왔어요', nickname));
        if (!migrated) updatePublicRoom(host.roomId, { playerCount: seatedCount() }).catch(() => {});
      };

      host.onGuestDisconnected = (peerId) => {
        const removed = guestPlayers.find((p) => p.peerId === peerId);
        guestPlayers = guestPlayers.filter((p) => p.peerId !== peerId);
        recomputeAccept();
        if (removed) {
          host.send({ type: 'player_left', peerId, nickname: removed.nickname });
          host.send({ type: 'room_state', roomState: snapshotRoomState() });
        }
        // 퇴장도 자리에서 — 행을 바로 지우면 아래 칸들이 덜컥 당겨 올라온다.
        // 접히는 모션이 끝난 뒤에 다시 그린다.
        appendChatSystemMessage(el, t('{0} 님이 나갔어요', removed?.nickname ?? t('게스트')));
        collapseParticipant(peerId, refreshUI);
        if (!migrated) updatePublicRoom(host.roomId, { playerCount: seatedCount() }).catch(() => {});
      };

      // 게스트가 일시적으로 끊겼다 유예 안에 재연결 — 현재 방 상태를 돌려줘 그대로 복구
      // (플레이어 목록은 유지되므로 다른 사람 화면엔 나감/재입장이 안 보인다)
      host.onGuestReconnected = () => ({ roomState: snapshotRoomState(), phase: 'lobby' });

      host.onMessage = (msg, fromPeerId) => {
        // 이모지 반응: 내 화면에 표시 + 다른 게스트들에게 forward (호스트 = relay 허브)
        if (msg.type === 'reaction') {
          showReactionBubble(msg.emoji, msg.nickname);
          for (const pid of host.listGuestPeerIds()) {
            if (pid !== fromPeerId) host.sendTo(pid, msg);
          }
          return;
        }
        // 채팅: 내 화면에 표시 + 다른 게스트들에게 relay (송신자 제외)
        if (msg.type === 'chat') {
          appendChatMessage(el, msg, false);
          for (const pid of host.listGuestPeerIds()) {
            if (pid !== fromPeerId) host.sendTo(pid, msg);
          }
          return;
        }
        // 준비 토글: 해당 게스트 ready 갱신 후 전원에 방 상태 동기화 (참가자 배지 + 시작 버튼 반영)
        if (msg.type === 'ready') {
          const g = guestPlayers.find((p) => p.peerId === fromPeerId);
          if (g) {
            g.ready = msg.ready;
            host.send({ type: 'room_state', roomState: snapshotRoomState() });
            refreshUI();
          }
          return;
        }
        // 관전 토글: 관전으로 바꾸면 준비는 푸는다(판에 안 앉는데 준비 배지가 뜨면 이상하다).
        // 관전자가 자리를 비우면 그만큼 더 받을 수 있게 정원도 다시 계산한다.
        if (msg.type === 'spectate') {
          const g = guestPlayers.find((p) => p.peerId === fromPeerId);
          // 자리가 없으면 앉히지 않는다 — 4인 게임에 5명이 앉은 채로 시작될 수 있었다.
          // 누른 쪽은 화면을 먼저 바꿔놨으니 지금 상태를 돌려줘 되돌린다.
          if (g && !msg.spectate && seatedGuests() >= maxPlayers() - 1) {
            host.sendTo(fromPeerId, { type: 'room_state', roomState: snapshotRoomState() });
            return;
          }
          if (g) {
            g.role = msg.spectate ? 'spectator' : 'player';
            if (msg.spectate) g.ready = false;
            recomputeAccept();
            host.send({ type: 'room_state', roomState: snapshotRoomState() });
            refreshUI();
          }
          return;
        }
        // 그 외 메시지 는 대기실에서 무시.
      };

      // 이모지 반응 버튼 배선 (호스트 측) — 클릭 시 자기 화면 + 모든 게스트에게 broadcast
      wireReactionBar(el, (emoji) => {
        const myNick = storage.getNickname();
        showReactionBubble(emoji, myNick);
        host.send({ type: 'reaction', emoji, nickname: myNick });
      });

      // 채팅 패널 — 호스트는 자기 화면 append + 모든 게스트 broadcast
      cleanupChatHost = wireChatPanel(el, {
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

      // 방장 입장도 소식으로 — 게스트는 "들어왔어요" 가 뜨는데 방장만 조용히 있으면
      // 채팅이 누가 있는지 모르는 채로 시작한다. 방이 열린 시점을 첫 줄로 남긴다.
      appendChatSystemMessage(el, t('{0} 님이 방을 만들었어요', hostNickname));

      // ---- 방 링크 복사 (카톡 등 공유 편의용) ----
      shareBtn.addEventListener('click', async () => {
        const shareUrl = buildRoomShareUrl(host.roomId);
        try {
          await navigator.clipboard.writeText(shareUrl);
          showToast(t('링크를 복사했어요! 카톡에 붙여넣으세요'), { kind: 'success', icon: 'link' });
        } catch {
          const ok = window.prompt(t('링크를 복사하세요:'), shareUrl);
          if (ok !== null) showToast(t('링크를 확인했어요'), { kind: 'success', icon: 'link' });
        }
      });

      // ---- 시작 버튼 ----
      startBtn.addEventListener('click', () => {
        const players = [hostPlayer, ...guestPlayers];
        const seatedCount = players.filter((p) => p.role !== 'spectator').length;
        if (!gameId || seatedCount < (devSolo ? 1 : minPlayers())) return;

        host.send({ type: 'game_start' });

        closeOnDispose = false;
        const rs: RoomState = { ...snapshotRoomState(), status: 'playing' };
        // 게임 도중 관전자 입장 요청 시 비번 검증을 위해 password/isPrivate 도 gameScreen 에 넘김
        router.replace(() => createGameScreenAsHostScreen({ host, roomState: rs, isPrivate, password }));
      });

      // ---- 방 나가기 ----
      leaveBtn.addEventListener('click', async () => {
        // 남은 사람 중 판에 앉은 첫 사람이 다음 방장. 넘길 사람이 없을 때만 방이 닫힌다.
        const heir = findHeir(snapshotRoomState());
        const ok = await showConfirm({
          title: t('방을 나갈까요?'),
          message: heir
            ? t('지금 {0}명이 함께 있어요.\n{1} 님이 새 방장이 되고 방은 그대로 남아요.', guestPlayers.length, heir.nickname)
            : t('만든 방이 사라져요.'),
          confirmLabel: t('나가기'),
          danger: !heir,
        });
        if (!ok) return;
        if (heir) {
          handOverAndLeave(host, snapshotRoomState(), () => router.backOr(createMenuScreen));
          return;
        }
        router.backOr(createMenuScreen);
      });

      return el;
    },

    dispose() {
      // 게임 시작으로 떠나는 경우(closeOnDispose=false)엔 항목을 유지 → 게임 화면이 status='playing'
      // 으로 갱신하고, 목록엔 '게임 중'으로 계속 노출된다(중간 입장 관전 가능).
      // 호스트가 방을 완전히 닫을 때(메뉴 복귀 등, closeOnDispose=true)만 디렉토리에서 제거.
      if (closeOnDispose && !migrated) {
        unpublishRoom(host.roomId).catch(() => {});
      }
      if (closeOnDispose) {
        host.close();
      }
      cleanupChatHost?.();
      cleanupChatHost = null;
      host.onJoinRequest = null;
      host.onGuestConnected = null;
      host.onGuestDisconnected = null;
      host.onGuestReconnected = null;
      host.onMessage = null;
    },
  };
}

// ============================================
// 게스트 대기실
// ============================================

export interface WaitingRoomAsGuestArgs {
  guest: GuestSession;
  /** join_accepted로 받은 초기 방 상태 (본인 포함) */
  initialRoomState: RoomState;
}

/** 방장이 나갈 때 뒤를 이을 사람. 판에 앉은 첫 사람, 없으면 구경꾼 */
function findHeir(roomState: RoomState): Player | undefined {
  const others = roomState.players.filter((p) => !p.isHost);
  return others.find((p) => p.role !== 'spectator') ?? others[0];
}

/**
 * 방장이 나가면서 방을 넘긴다. 그냥 끊으면 남은 사람들이 재연결 유예(9초)를 다 기다린 뒤에야
 * 움직이는데, 미리 알려주면 바로 새 방장에게 붙는다.
 */
export function handOverAndLeave(host: HostSession, roomState: RoomState, go: () => void): void {
  const heir = findHeir(roomState);
  if (!heir) { go(); return; }
  host.send({ type: 'host_transfer', toPeerId: heir.peerId, roomState });
  // 통지가 나갈 틈을 준 뒤에 방을 닫는다 (handOver 와 같은 이유)
  window.setTimeout(go, 250);
}

/**
 * 방장 이양 (host migration, 범위=게임중단→새 방장 대기실).
 * 호스트가 나가 게스트가 완전히 끊긴 시점에 호출. 공유된 roomState.players 로 후계자를 결정론적으로 뽑아
 *  - 내가 후계자면 내 peer 를 호스트로 승격시켜 대기실(호스트) 진입,
 *  - 아니면 후계자 peerId 로 재연결 → 대기실(게스트) 진입.
 * 진행 중이던 게임은 중단하고 전원 대기실로 모인다. 후계자도 없으면 onFallback(메뉴 등).
 * 한 PC 의 브라우저 여러 개로는 확인했다. 실제 인터넷 연결에서는 아직이다.
 */
export function attemptHostMigration(
  guest: GuestSession,
  roomState: RoomState,
  onFallback: () => void,
  /** 방장이 직접 지목한 후계자. 없으면(=그냥 끊긴 경우) 남은 사람 중에서 뽑는다 */
  successorPeerId?: string,
): void {
  const players = roomState.players ?? [];
  const oldHost = players.find((p) => p.isHost) ?? players[0];
  const remaining = players.filter((p) => p.peerId !== oldHost?.peerId);
  const successor = successorPeerId
    ? remaining.find((p) => p.peerId === successorPeerId)
    // 후계자 후보는 판에 앉은 사람만. players 순서는 전원 동일(호스트가 broadcast) → 합의된다.
    // 구경만 하던 사람을 떠안기는 건 아무도 원하지 않는다.
    : remaining.find((p) => p.role !== 'spectator');
  if (!successor) { onFallback(); return; }
  const me = guest.myPeerId;

  if (me === successor.peerId) {
    // 내가 새 방장 — 기존 peer 를 그대로 호스트로 승격
    const host = guest.promoteToHost(me);
    host.maxAccepted = Math.max(1, GLOBAL_MAX_PLAYERS - 1);
    router.replace(() => createWaitingRoomAsHostScreen({
      host,
      gameId: roomState.gameId,
      isPrivate: true,
      password: '',
      roomOptions: roomState.roomOptions ?? {},
      // 새 방장이 되는 사람은 기존 멤버를 그대로 안고 간다. 안 넘기면 전원이
      // 처음 들어오는 사람 취급이 돼서 관전이 풀리고 준비도 뒤섞인다.
      initialPlayers: remaining.filter((p) => p.peerId !== me),
    }));
  } else {
    // 나는 새 방장에게 재연결 — 관전 중이었으면 그대로 관전으로
    const iWasSpectator = players.find((p) => p.peerId === me)?.role === 'spectator';
    guest.reconnectToNewHost(successor.peerId, iWasSpectator);
    const prov: RoomState = {
      ...roomState,
      status: 'waiting',
      // 역할은 그대로 둔다 — 여기서 전원을 'player' 로 덮던 탓에, 방장이 바뀌는
      // 것만으로 구경하던 사람이 판에 끌려 들어갔다. 준비만 푼다.
      players: remaining.map((p) => ({ ...p, isHost: p.peerId === successor.peerId, ready: false })),
    };
    router.replace(() => createWaitingRoomAsGuestScreen({ guest, initialRoomState: prov }));
  }
}

export function createWaitingRoomAsGuestScreen(args: WaitingRoomAsGuestArgs): Screen {
  const { guest, initialRoomState } = args;
  let closeOnDispose = true;
  let cleanupChatGuest: (() => void) | null = null;
  let roomState: RoomState = initialRoomState;
  let wasKicked = false; // 강퇴 안내(kicked)와 방장 나감(onDisconnect) 중복 알림 방지
  const myPeerId = guest.myPeerId;

  // 게임은 방장이 방 안에서 고름 → gameId 가 '' 일 수 있고, 도중에 바뀔 수도 있음(room_state 로 반영).
  const guestMaxPlayers = (): number => getGameById(roomState.gameId)?.meta.maxPlayers ?? GLOBAL_MAX_PLAYERS;

  return {
    render() {
      const el = document.createElement('div');
      el.className = 'screen';
      el.innerHTML = `
        <button class="back-btn" id="leave-btn" title="${t('방 나가기')}">×</button>

        <div class="card waiting-card">
          <div class="waiting-head">
            <div class="waiting-head-title">
              <div class="card-title">${t('대기실')} ${roomVisibilityBadge(roomState.isPrivate)}</div>
            </div>
            <div class="waiting-section-title waiting-head-game">
              <span id="right-title">${t('방장이 고른 게임')}</span>
              <button class="btn btn-secondary btn-sm gl-toggle-btn" id="gl-toggle-btn" type="button"
                      title="${t('이 방에서 할 수 있는 게임 전부 보기')}">${t('전체 목록')}</button>
            </div>
          </div>

          <div class="waiting-body">
            <div class="waiting-left">
              <div class="waiting-section-title">${t('참가자')} <span class="waiting-count" id="player-count">${t('{0} / {1}명', roomState.players.filter((p) => p.role !== 'spectator').length, guestMaxPlayers())}</span></div>
              <div class="participants" id="participants"></div>
              <button class="btn btn-primary btn-lg btn-block" id="ready-btn" disabled>
                ${t('방장이 게임을 고르는 중')}
              </button>
              <div class="ready-extra">
                <label class="auto-ready" title="${t('방장이 게임을 바꿔도 알아서 준비됩니다')}">
                  <input type="checkbox" id="auto-ready" /> ${t('자동 준비')}
                </label>
                <button class="spectate-btn" id="spectate-btn" type="button"
                        title="${t('판에 안 앉고 구경만 해요')}">${t('관전으로')}</button>
              </div>
              <div style="margin-top: 10px;">${buildReactionBarHTML()}</div>
            </div>

            <div class="waiting-right">
              <!-- 게스트는 고를 수 없으니 전체 목록 대신 고른 게임 한 장만 크게 (설명 포함) -->
              <div class="waiting-picked" id="game-picked"></div>
              <!-- 같은 자리에 갈아끼워 보여주는 전체 목록 (읽기 전용) -->
              <div class="change-game-grid waiting-grid is-readonly" id="game-all" style="display:none"></div>
              <div class="change-game-options waiting-options" id="game-options"></div>
            </div>
          </div>
        </div>

        ${buildChatPanelHTML()}
      `;

      const participantsEl = el.querySelector<HTMLDivElement>('#participants')!;
      const playerCountEl = el.querySelector<HTMLSpanElement>('#player-count')!;
      const leaveBtn = el.querySelector<HTMLButtonElement>('#leave-btn')!;
      const gamePickedEl = el.querySelector<HTMLDivElement>('#game-picked')!;
      const gameOptionsEl = el.querySelector<HTMLDivElement>('#game-options')!;
      // 도움말 — 카드가 매 렌더마다 새로 그려지므로 화면에 위임해서 한 번만 건다
      el.addEventListener('click', (e) => {
        if (!(e.target as HTMLElement).closest('.help-btn')) return;
        const g = getGameById(roomState.gameId);
        if (g) showGameHelp(g.meta);
      });
      const readyBtn = el.querySelector<HTMLButtonElement>('#ready-btn')!;
      const gameAllEl = el.querySelector<HTMLDivElement>('#game-all')!;
      const autoReadyEl = el.querySelector<HTMLInputElement>('#auto-ready')!;
      const spectateBtn = el.querySelector<HTMLButtonElement>('#spectate-btn')!;
      const rightTitleEl = el.querySelector<HTMLSpanElement>('#right-title')!;
      const glToggleBtn = el.querySelector<HTMLButtonElement>('#gl-toggle-btn')!;

      /** 오른쪽 칸이 전체 목록을 보여주는 중인가 (기본은 방장이 고른 게임 한 장) */
      let showingAll = false;

      /**
       * 자동 준비 — 켜두면 게임이 정해지는 순간 알아서 준비가 된다.
       * 설정은 브라우저에 남겨두어 다음 방에서도 유지된다.
       */
      let autoReady = false;
      try { autoReady = localStorage.getItem(AUTO_READY_KEY) === '1'; } catch { autoReady = false; }
      autoReadyEl.checked = autoReady;

      /** 준비 상태를 바꾸고 호스트에 알린다 (내 화면은 낙관적으로 먼저 반영) */
      const setReady = (next: boolean): void => {
        const mine = roomState.players.find((p) => p.peerId === myPeerId);
        if (mine) mine.ready = next;
        else logNet(`waiting: setReady 했는데 내 항목이 없다 (${myPeerId})`);
        guest.send({ type: 'ready', ready: next });
      };

      /** roomState 안의 내 ready 값 (없으면 false) */
      const amIReady = (): boolean =>
        !!roomState.players.find((p) => p.peerId === myPeerId)?.ready;

      /** 관전 모드인가 — 판에 안 앉고 구경만 하는 상태 */
      const amISpectator = (): boolean =>
        roomState.players.find((p) => p.peerId === myPeerId)?.role === 'spectator';

      /** 방금 들어온 사람 — 다음 재렌더에서 그 행에만 입장 모션을 건다 */
      let enteringPeerId: string | null = null;
      /** 퇴장 모션이 끝나는 시각. 그 전에 다시 그리면 접히는 중에 행이 사라진다 */
      let holdUntil = 0;

      /** 나간 사람 행을 접기 시작. 재렌더는 refreshSoon 이 알아서 미뤄준다 */
      const collapseLeavingRow = (peerId: string): void => {
        const row = participantsEl.querySelector<HTMLElement>(`.participant[data-peer="${CSS.escape(peerId)}"]`);
        if (!row) return;
        row.classList.add('is-leaving');
        holdUntil = Date.now() + 260; // CSS participant-out 길이와 맞춤
      };

      /** 접히는 중이면 끝난 뒤에, 아니면 바로 */
      const refreshSoon = (): void => {
        const wait = holdUntil - Date.now();
        if (wait > 0) { window.setTimeout(refreshUI, wait); return; }
        refreshUI();
      };

      const refreshUI = (): void => {
        const max = guestMaxPlayers();
        const count = roomState.players.filter((p) => p.role !== 'spectator').length;
        participantsEl.innerHTML = renderParticipantsHTML(roomState.players, max, myPeerId, false, enteringPeerId);
        enteringPeerId = null;
        playerCountEl.textContent = t('{0} / {1}명', count, max);
        // 방장이 고른 게임 한 장만 크게(설명 포함). 미선택이면 안내 문구.
        gamePickedEl.innerHTML = buildPickedGameHTML(roomState.gameId);
        // 전체 목록은 방장 그리드를 그대로 쓴다. enforceMin=false — 인원이 모자라도
        // "이런 게임도 있다" 를 보여주는 게 목적이라 감추면 안 된다.
        // 잠금 기준은 방장 그리드와 같아야 한다 — 관전자를 세면 게스트 화면에서만
        // 멀쩡한 게임이 "인원 초과" 로 잠겨 보인다
        gameAllEl.innerHTML = buildGameTilesHTML(count, roomState.gameId, { enforceMin: false });
        // hidden 속성은 .waiting-picked 의 display:flex 에 짐룡다 — style 로 직접 끊는다
        gamePickedEl.style.display = showingAll ? 'none' : '';
        gameAllEl.style.display = showingAll ? '' : 'none';
        rightTitleEl.textContent = showingAll ? t('전체 게임') : t('방장이 고른 게임');
        glToggleBtn.textContent = showingAll ? t('고른 게임') : t('전체 목록');
        gameOptionsEl.innerHTML = buildGameOptionsHTML(roomState.gameId, roomState.roomOptions);
        // 게스트는 설정을 못 바꿈 → 셀렉트 비활성화
        gameOptionsEl.querySelectorAll('select').forEach((s) => { s.disabled = true; });

        // 준비 버튼 — 게임이 정해지기 전엔 비활성, 정해지면 준비/준비완료 토글
        const watching = amISpectator();
        spectateBtn.textContent = watching ? t('참가하기') : t('관전으로');
        spectateBtn.classList.toggle('is-watching', watching);
        autoReadyEl.disabled = watching;

        if (watching) {
          readyBtn.disabled = true;
          readyBtn.className = 'btn btn-secondary btn-lg btn-block';
          readyBtn.textContent = t('관전 중이에요');
        } else if (!roomState.gameId) {
          readyBtn.disabled = true;
          readyBtn.className = 'btn btn-secondary btn-lg btn-block';
          readyBtn.textContent = t('방장이 게임을 고르는 중');
        } else if (amIReady()) {
          readyBtn.disabled = false;
          readyBtn.className = 'btn btn-secondary btn-lg btn-block';
          readyBtn.textContent = t('준비 취소');
        } else {
          readyBtn.disabled = false;
          readyBtn.className = 'btn btn-primary btn-lg btn-block';
          readyBtn.textContent = t('준비');
        }

        // 게임이 정해져 있고 자동 준비가 켜져 있는데 아직 안 된 상태면 바로 준비.
        // 입장 직후·방장이 게임을 고른 직후가 여기로 들어온다.
        if (autoReady && !watching && roomState.gameId && !amIReady()) {
          setReady(true);
          // setReady 가 roomState 안에서 내 항목을 못 찾으면 amIReady() 는 계속 false 다.
          // 그때도 다시 그리면 멈출 조건이 없어서 끝없이 재귀한다 — 실제로 스택이 터져
          // 대기실이 통째로 죽었다. 값이 진짜로 바뀐 경우에만 한 번 더 그리고,
          // 아니면 호스트가 돌려줄 room_state 를 기다린다.
          if (amIReady()) refreshUI();
        }
      };
      refreshUI();

      // 관전 상태로 들어왔으면 어떻게 참가하는지 알려준다.
      // 자리가 꽉 차서 밀려난 경우와 본인이 고른 경우가 섮여 있어서 지금 자리 상황으로 구분한다.
      if (amISpectator()) {
        const seats = getGameById(roomState.gameId)?.meta.maxPlayers ?? GLOBAL_MAX_PLAYERS;
        const seated = roomState.players.filter((p) => p.role !== 'spectator').length;
        showToast(
          seated >= seats
            ? t('자리가 차서 관전으로 들어왔어요 · 자리가 나면 참가하기를 누르세요')
            : t('관전으로 보고 있어요 · 함께 하려면 참가하기를 누르세요'),
          { kind: 'info' },
        );
      }

      glToggleBtn.addEventListener('click', () => {
        showingAll = !showingAll;
        refreshUI();
      });

      // 준비 토글 — 낙관적으로 내 상태를 로컬 반영 후 호스트에 통지(호스트가 room_state 로 되돌려줌)
      readyBtn.addEventListener('click', () => {
        if (!roomState.gameId) return;
        const next = !roomState.players.find((p) => p.peerId === myPeerId)?.ready;
        // 자동 준비를 켜둔 채 준비를 풀면 바로 다시 켜져 안 풀린다 — 같이 끔다.
        if (!next && autoReady) {
          autoReady = false;
          autoReadyEl.checked = false;
          try { localStorage.setItem(AUTO_READY_KEY, '0'); } catch { /* 저장 안 돼도 진행에는 지장 없음 */ }
        }
        setReady(next);
        refreshUI();
      });

      spectateBtn.addEventListener('click', () => {
        const next = !amISpectator();
        if (!next && roomState.players.filter((p) => p.role !== 'spectator').length >= guestMaxPlayers()) {
          showToast(t('자리가 꽉 찼어요 · 자리가 나면 참가할 수 있어요'), { kind: 'warn' });
          return;
        }
        const mine = roomState.players.find((p) => p.peerId === myPeerId);
        if (mine) {
          mine.role = next ? 'spectator' : 'player';
          if (next) mine.ready = false;
        }
        guest.send({ type: 'spectate', spectate: next });
        refreshUI();
      });

      autoReadyEl.addEventListener('change', () => {
        autoReady = autoReadyEl.checked;
        try { localStorage.setItem(AUTO_READY_KEY, autoReady ? '1' : '0'); } catch { /* 동상 */ }
        // 켰으면 바로 준비, 꿬 때 준비 중이었으면 풀어준다
        if (autoReady && roomState.gameId && !amIReady()) setReady(true);
        else if (!autoReady && amIReady()) setReady(false);
        refreshUI();
      });

      guest.onMessage = (msg) => {
        switch (msg.type) {
          case 'room_state':
            roomState = msg.roomState;
            // 끊긴 사이에 게임이 시작됐다 — 안 따라가면 모두가 대기실에 있는 나를 기다린다
            if (msg.phase === 'game') {
              closeOnDispose = false;
              router.replace(() => createGameScreenAsGuestScreen({ guest, roomState }));
              break;
            }
            refreshSoon();
            break;
          // 아래 둘은 UI 를 직접 갱신하지 않는다(뒤따라오는 room_state 가 한다).
          // 여기선 모션/소식처럼 "그 순간에만 할 수 있는 것"만 처리한다.
          case 'player_joined':
            // 내 입장은 화면 켜질 때 이미 첫 줄로 적었다. 브로드캐스트가 나한테도 와서 두 번 찍히는 걸 막는다.
            if (msg.player.peerId === myPeerId) break;
            enteringPeerId = msg.player.peerId;
            appendChatSystemMessage(el, t('{0} 님이 들어왔어요', msg.player.nickname));
            break;
          case 'player_left':
            appendChatSystemMessage(el, t('{0} 님이 나갔어요', msg.nickname));
            collapseLeavingRow(msg.peerId);
            break;
          case 'reaction':
            // 호스트가 broadcast/relay 한 이모지 반응
            showReactionBubble(msg.emoji, msg.nickname);
            break;
          case 'chat':
            // 다른 사람이 보낸 채팅 (호스트가 보냈거나 다른 게스트가 보낸 걸 호스트가 relay)
            appendChatMessage(el, msg, false);
            break;
          case 'host_transfer':
            // 방장이 방장을 넘겼다. 끊김을 기다리지 않고 바로 새 방장에게 붙는다.
            closeOnDispose = false; // 이양에 guest 를 재활용하므로 닫으면 안 된다
            attemptHostMigration(
              guest, msg.roomState,
              () => { alert(t('방장이 방을 나갔어요')); router.backOr(createMenuScreen); },
              msg.toPeerId,
            );
            break;
          case 'game_start': {
            closeOnDispose = false;
            const rs: RoomState = { ...roomState, status: 'playing' };
            router.replace(() => createGameScreenAsGuestScreen({ guest, roomState: rs }));
            break;
          }
          // 방장이 결과 화면일 때 들어와 여기서 먼저 기다리던 경우 — 방장이 대기실로 왔다
          case 'return_to_lobby':
            roomState = msg.roomState;
            refreshSoon();
            break;
          case 'kicked':
            // 방장이 내보냄 — onDisconnect 의 "방장이 나갔어요" 와 구분하기 위해 플래그.
            wasKicked = true;
            alert(t('방장이 내보냈어요'));
            router.reset(() => createMenuScreen());
            break;
          case 'game_end':
          case 'game_msg':
            break;
        }
      };

      // 이모지 반응 버튼 — 게스트: 호스트에게만 송신 (호스트가 다른 게스트로 relay)
      wireReactionBar(el, (emoji) => {
        const myNick = storage.getNickname();
        showReactionBubble(emoji, myNick);
        guest.send({ type: 'reaction', emoji, nickname: myNick });
      });

      // 채팅 패널 — 게스트: 자기 화면 append + 호스트로 송신 (호스트가 다른 게스트로 relay)
      cleanupChatGuest = wireChatPanel(el, {
        onSend: (text) => {
          const myNick = storage.getNickname();
          const msg: ChatMsg = {
            type: 'chat',
            peerId: myPeerId,
            nickname: myNick,
            text,
            timestamp: Date.now(),
          };
          appendChatMessage(el, msg, true);
          guest.send(msg);
        },
      });

      // 들어온 사람 입장에서도 "누가 있는 방인지"를 첫 줄로. 방장이 방을 만든 건
      // 내가 오기 전 일이라 네트워크로는 안 오니, roomState 의 방장 닉네임으로 직접 적는다.
      {
        const hostName = roomState.players.find((p) => p.isHost)?.nickname;
        if (hostName) appendChatSystemMessage(el, t('{0} 님이 방을 만들었어요', hostName));
        appendChatSystemMessage(el, t('{0} 님이 들어왔어요', storage.getNickname()));
      }

      // 일시적 끊김 — 바로 튕기지 않고 재연결 오버레이를 띄운다(peer.ts 가 자동 재시도)
      guest.onReconnecting = () => showReconnectOverlay();
      guest.onReconnected = () => hideReconnectOverlay();

      guest.onDisconnect = () => {
        hideReconnectOverlay();
        if (wasKicked) return; // 강퇴는 'kicked' 에서 이미 안내+이동함
        // 방장이 나감 → 방장 이양 시도(후계자 승격/재연결). 후계자도 없으면 방 나감.
        attemptHostMigration(guest, roomState, () => { alert(t('방장이 방을 나갔어요')); router.backOr(createMenuScreen); });
      };

      leaveBtn.addEventListener('click', async () => {
        const ok = await showConfirm({
          title: t('방을 나갈까요?'),
          message: t('다시 들어오려면 방 코드가 필요해요.'),
          confirmLabel: t('나가기'),
        });
        if (ok) router.backOr(createMenuScreen);
      });

      return el;
    },

    dispose() {
      hideReconnectOverlay();
      if (closeOnDispose) guest.close();
      cleanupChatGuest?.();
      cleanupChatGuest = null;
      guest.onMessage = null;
      guest.onDisconnect = null;
      guest.onReconnecting = null;
      guest.onReconnected = null;
    },
  };
}

