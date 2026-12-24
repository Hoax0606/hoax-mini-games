import type { Screen } from '../core/screen';
import { router } from '../core/screen';
import { createJoinRoomScreen } from './joinRoom';
import {
  subscribePublicRooms,
  isRoomDirectoryEnabled,
  type PublicRoomEntry,
} from '../core/roomDirectory';
import { escapeHtml, escapeAttr } from '../ui/escape';
import { icon } from '../ui/icons';
import { t } from '../core/i18n';

/**
 * 공개방 찾기 화면
 *
 * Firebase Realtime DB 의 publicRooms 노드를 실시간 구독해서 카드 리스트로 표시.
 * 카드 클릭 → joinRoom 화면을 initialCode + autoJoin 으로 띄움 → 즉시 입장.
 *
 * Firebase 미설정 시: 안내 문구만 표시하고 빈 상태.
 */
export function createPublicRoomsScreen(): Screen {
  let unsubscribe: (() => void) | null = null;
  let disposed = false;

  return {
    render() {
      const el = document.createElement('div');
      el.className = 'screen screen-top';
      el.innerHTML = `
        <button class="back-btn" id="back-btn" title="${t('뒤로')}">←</button>

        <div style="text-align: center; width: 100%; max-width: 880px;">
          <div class="screen-title">${icon('search', { size: 24, hue: '#5b9dff' })} ${t('방 찾기')}</div>

          <div class="public-rooms-list" id="public-rooms-list">
            <div class="public-rooms-empty">${t('불러오는 중')}</div>
          </div>
        </div>
      `;

      el.querySelector('#back-btn')!.addEventListener('click', () => router.back());
      const listEl = el.querySelector<HTMLDivElement>('#public-rooms-list')!;

      if (!isRoomDirectoryEnabled()) {
        listEl.innerHTML = `
          <div class="public-rooms-empty">
            <div style="margin-bottom: 8px;">${icon('settings', { size: 34, hue: '#9a86c0' })}</div>
            <div>${t('방 찾기 기능이 아직 설정 안 됐어요')}</div>
            <div class="public-rooms-empty-sub">
              <code>src/core/firebase.config.ts</code> ${t('에 Firebase 정보를 채워주세요.')}
            </div>
          </div>
        `;
        return el;
      }

      unsubscribe = subscribePublicRooms((rooms) => {
        if (disposed) return;
        renderList(listEl, rooms);
      });

      return el;
    },

    dispose() {
      disposed = true;
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}

function renderList(listEl: HTMLDivElement, rooms: PublicRoomEntry[]): void {
  if (rooms.length === 0) {
    listEl.innerHTML = `
      <div class="public-rooms-empty">
        <div style="margin-bottom: 8px;">${icon('inbox', { size: 34, hue: '#b89aff' })}</div>
        <div>${t('지금 열려있는 방이 없어요')}</div>
        <div class="public-rooms-empty-sub">${t('직접 방을 만들어보세요')}</div>
      </div>
    `;
    return;
  }

  listEl.innerHTML = rooms
    .map((r) => {
      const isFull = r.playerCount >= r.maxPlayers;
      const inGame = r.status === 'playing';
      const statusBadge = inGame
        ? `<span class="public-room-badge is-playing">${icon('games', { size: 14 })} ${t('게임 중')}</span>`
        : `<span class="public-room-badge is-waiting">${icon('clock', { size: 14 })} ${t('대기 중')}</span>`;
      // 비공개방은 자물쇠 표시 — 클릭하면 비번 입력 화면으로 감.
      const lockBadge = r.isPrivate
        ? `<span class="public-room-badge is-locked">${icon('lock', { size: 14 })} ${t('비공개')}</span>`
        : '';
      // 자리가 꽉 찼거나 게임 중이어도 막지 않는다 — 들어가면 관전이다.
      // (예전엔 꽉 찬 방 카드를 비활성으로 둬서 4인 블루마블 같은 방은 구경할 길이 없었다)
      const watchOnly = isFull || inGame;
      return `
        <button class="public-room-card"
                data-room-id="${escapeAttr(r.roomId)}"
                data-private="${r.isPrivate ? '1' : '0'}">
          <div class="public-room-game-name">${escapeHtml(t(r.gameName))}</div>
          <div class="public-room-meta-row">
            <span class="public-room-host">${escapeHtml(r.hostNickname)}</span>
            <span class="public-room-dot">·</span>
            <span class="public-room-count">${t('{0} / {1}명', r.playerCount, r.maxPlayers)}</span>
            ${watchOnly ? `<span class="public-room-dot">·</span><span>${t('관전으로 입장')}</span>` : ''}
          </div>
          <div class="public-room-bottom-row">
            ${statusBadge}
            ${lockBadge}
            <span class="public-room-code">${escapeHtml(r.roomId)}</span>
          </div>
        </button>
      `;
    })
    .join('');

  listEl.querySelectorAll<HTMLButtonElement>('.public-room-card').forEach((card) => {
    card.addEventListener('click', () => {
      const roomId = card.dataset.roomId;
      if (!roomId) return;
      const isPrivate = card.dataset.private === '1';
      // 비공개방: 비번 입력 필요 → 자동입장 대신 비번 필드를 처음부터 보여줌.
      // 공개방: autoJoin 으로 즉시 입장. gameId 는 어차피 join_accepted 의 roomState 가 정답이라 빈 문자열 OK.
      if (isPrivate) {
        router.push(() => createJoinRoomScreen('', { initialCode: roomId, requirePassword: true }));
      } else {
        router.push(() => createJoinRoomScreen('', { initialCode: roomId, autoJoin: true }));
      }
    });
  });
}

