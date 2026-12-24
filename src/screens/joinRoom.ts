import type { Screen } from '../core/screen';
import { router } from '../core/screen';
import { storage } from '../core/storage';
import { GuestSession, type PeerConnectError } from '../core/peer';
import type { NetworkMessage } from '../games/types';
import { createWaitingRoomAsGuestScreen } from './waitingRoom';
import { createGameScreenAsGuestScreen } from './gameScreen';
import { createMenuScreen } from './menu';
import { clearChatHistory } from '../ui/chat';
import { icon } from '../ui/icons';
import { t } from '../core/i18n';

/**
 * 방 참여 화면
 *
 * 흐름:
 *   1. 방 코드 입력 → "참여하기"
 *   2. GuestSession.connect (호스트에 물리 연결)
 *   3. join_request 전송 → 호스트 응답 대기
 *      - join_accepted      → 게스트 대기실로 이동
 *      - wrong_password     → 비밀번호 입력 필드 노출 후 재시도 유도
 *      - room_full / 기타   → 에러 메시지
 *
 * 비밀번호 UX:
 *   처음엔 비번 필드 숨김. 비공개방이면 첫 시도에서 wrong_password 받고 필드 노출.
 *   공개방은 비번 없이 한 번에 통과되므로 사용자 입장에선 입력이 최소화된다.
 *
 * @param gameId 로비에서 선택한 게임 (참여 직후 화면 플로우 일관성용이지만,
 *               실제 수락된 roomState의 gameId가 정답이라서 서로 다를 경우 후자를 따름)
 * @param options.initialCode     방 코드 필드를 이 값으로 미리 채움 (URL 공유 입장용)
 * @param options.autoJoin        initialCode가 5자 완전하면 화면 뜨자마자 자동 join 시도
 * @param options.requirePassword 비공개방 입장 — 비번 필드를 처음부터 노출(공개방 목록에서 🔒 방 클릭 시)
 */
export function createJoinRoomScreen(
  _gameId: string,
  options?: { initialCode?: string; autoJoin?: boolean; requirePassword?: boolean },
): Screen {
  let disposed = false;
  /** 연결 중에 뒤로가기 누르면 정리하기 위한 레퍼런스 */
  let pendingGuest: GuestSession | null = null;

  return {
    render() {
      // URL 공유 입장: 코드 미리 채움 + 필요시 자동 시도
      const initialCodeRaw = (options?.initialCode ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      let roomCode = initialCodeRaw.slice(0, 5);
      let password = '';
      // 비공개방 목록에서 들어온 경우 처음부터 비번 필드 노출 + 검증 켬.
      let needsPassword = options?.requirePassword === true;

      // 입장 방식:
      //   'auto'    — 공개방(오픈) 클릭 → 코드 입력칸 없이 "입장 중" 만 보이고 자동 연결
      //   'password'— 공개방(🔒) 클릭 → 코드 감추고 비밀번호만 입력
      //   'manual'  — 직접 방 코드 입력 (기본)
      // 공개방에서 온 경우 방 코드는 이미 알고 있으니 UI에 노출하지 않는다(사용자 요청).
      const mode: 'auto' | 'password' | 'manual' =
        options?.autoJoin && !options?.requirePassword ? 'auto'
          : options?.requirePassword ? 'password'
            : 'manual';

      const codeFieldHTML = mode === 'manual' ? `
          <div class="form-group">
            <label class="input-label">${t('방 코드 (5자)')}</label>
            <input type="text" class="input room-code-input" id="code-input"
              placeholder="PK4M9" maxlength="5" autocomplete="off" autocapitalize="characters" />
          </div>` : '';
      const pwFieldHTML = `
          <div class="form-group" id="password-group" style="display: ${mode === 'password' ? 'block' : 'none'};">
            <label class="input-label">${icon('lock', { size: 16, hue: '#9a86c0' })} ${t('비밀번호')}</label>
            <input type="text" class="input" id="password-input"
              placeholder="${t('비밀번호를 입력하세요')}" maxlength="12" autocomplete="off" />
          </div>`;
      const title = mode === 'auto'
        ? `${icon('login', { size: 22, hue: '#5b9dff' })} ${t('입장 중')}`
        : mode === 'password'
          ? `${icon('lock', { size: 22, hue: '#9a86c0' })} ${t('비밀방 입장')}`
          : `${icon('login', { size: 22, hue: '#5b9dff' })} ${t('방 참여하기')}`;
      const subtitle = mode === 'auto' ? t('방에 연결하고 있어요. 잠시만 기다려주세요.')
        : mode === 'password' ? t('이 방은 비밀번호가 필요해요.')
          : t('친구에게 받은 방 코드를 입력하세요');
      // 자동 입장 모드엔 버튼 없음(자동 연결). 그 외엔 참여/입장 버튼.
      const buttonHTML = mode === 'auto' ? '' : `
          <button class="btn btn-primary btn-lg btn-block" id="join-btn" style="margin-top: 20px;">
            ${mode === 'password' ? t('입장하기') : t('참여하기')}
          </button>`;

      const el = document.createElement('div');
      el.className = 'screen';
      el.innerHTML = `
        <button class="back-btn" id="back-btn" title="${t('뒤로')}">←</button>

        <div class="card pop-in">
          <div class="card-title">${title}</div>
          <div class="card-subtitle">${subtitle}</div>
          ${codeFieldHTML}
          ${pwFieldHTML}
          <div class="error-message" id="error-message"></div>
          ${buttonHTML}
        </div>
      `;

      // code-input / join-btn 은 모드에 따라 없을 수 있음 → nullable.
      const codeInput = el.querySelector<HTMLInputElement>('#code-input');
      const passwordGroup = el.querySelector<HTMLDivElement>('#password-group')!;
      const passwordInput = el.querySelector<HTMLInputElement>('#password-input')!;
      const errorEl = el.querySelector<HTMLDivElement>('#error-message')!;
      const joinBtn = el.querySelector<HTMLButtonElement>('#join-btn');

      // 수동 입력 모드에서만 코드 프리필/포커스. 공개방 모드는 코드 UI 자체가 없음.
      if (roomCode.length > 0 && codeInput) codeInput.value = roomCode;
      if (mode === 'password') {
        setTimeout(() => passwordInput.focus(), 50);
      } else if (codeInput) {
        setTimeout(() => codeInput.focus(), 50);
      }

      // 방 코드는 대문자 + 영숫자만 허용 (서버 영문+숫자 조합)
      codeInput?.addEventListener('input', () => {
        const filtered = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
        codeInput.value = filtered;
        roomCode = filtered;
      });

      passwordInput.addEventListener('input', () => {
        password = passwordInput.value;
      });

      const showError = (msg: string): void => {
        errorEl.textContent = msg;
        errorEl.style.display = 'block';
      };
      const clearError = (): void => {
        errorEl.textContent = '';
        errorEl.style.display = 'none';
      };

      const setBusy = (busy: boolean): void => {
        if (!joinBtn) return; // 자동 입장 모드엔 버튼이 없음
        joinBtn.disabled = busy;
        joinBtn.textContent = busy ? t('연결 중') : (mode === 'password' ? t('입장하기') : t('참여하기'));
      };

      const tryJoin = async (): Promise<void> => {
        clearError();

        // 입력 검증
        if (roomCode.length !== 5) {
          showError(t('방 코드는 5자리예요'));
          codeInput?.focus();
          return;
        }
        if (needsPassword && (password.length < 4 || password.length > 12)) {
          showError(t('비밀번호는 4~12자로 입력해주세요'));
          passwordInput.focus();
          return;
        }

        setBusy(true);

        // 1) 호스트에 물리 연결
        let guest: GuestSession;
        try {
          guest = await GuestSession.connect(roomCode);
        } catch (err) {
          if (disposed) return;
          setBusy(false);
          showError(getErrorMessage(err as PeerConnectError));
          return;
        }
        if (disposed) {
          guest.close();
          return;
        }
        pendingGuest = guest;

        // 2) join_request 전송 후 응답 수신 대기
        const response = await sendJoinRequestAndWait(guest, {
          nickname: storage.getNickname(),
          password: needsPassword ? password : undefined,
        });

        if (disposed) {
          guest.close();
          return;
        }

        // 3) 응답 분기
        if (response.type === 'timeout') {
          guest.close();
          pendingGuest = null;
          setBusy(false);
          showError(t('호스트가 응답하지 않아요. 방 코드를 다시 확인해주세요'));
          return;
        }

        if (response.type === 'join_rejected') {
          guest.close();
          pendingGuest = null;
          setBusy(false);

          switch (response.reason) {
            case 'wrong_password':
              // 초대 링크 화면엔 입력칸도 버튼도 없다 → 비밀번호 화면으로 바꾼다
              if (mode === 'auto') {
                router.replace(() => createJoinRoomScreen('', { initialCode: roomCode, requirePassword: true }));
                break;
              }
              needsPassword = true;
              passwordGroup.style.display = 'block';
              setTimeout(() => passwordInput.focus(), 50);
              showError(
                password
                  ? t('비밀번호가 틀렸어요')
                  : t('비공개방이에요. 비밀번호를 입력해주세요')
              );
              break;
            case 'room_full':
              showError(t('방이 가득 찼어요'));
              break;
            case 'game_in_progress':
              showError(t('이미 게임이 진행 중이에요'));
              break;
            case 'kicked':
              showError(t('이 방에서 내보내졌어요. 다시 들어갈 수 없어요'));
              break;
          }
          return;
        }

        if (response.type === 'join_accepted') {
          // 수락: 게스트 소유권을 넘김.
          // 방이 이미 게임 중(status='playing')이면 관전자로 바로 gameScreen 진입.
          // 호스트 쪽에서 내 role='spectator' 로 이미 마킹해서 roomState를 내려줬으므로
          // gameScreen 에서 isSpectator 를 자동으로 인식한다.
          pendingGuest = null;
          clearChatHistory(); // 앞서 있던 방의 채팅이 딸려오지 않게
          const rs = response.roomState;
          if (rs.status === 'playing') {
            router.replace(() =>
              createGameScreenAsGuestScreen({ guest, roomState: rs })
            );
          } else {
            router.replace(() =>
              createWaitingRoomAsGuestScreen({ guest, initialRoomState: rs })
            );
          }
          return;
        }
      };

      joinBtn?.addEventListener('click', tryJoin);
      codeInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') tryJoin();
      });
      passwordInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') tryJoin();
      });
      el.querySelector('#back-btn')!.addEventListener('click', () => router.backOr(() => createMenuScreen()));

      // 자동 join — URL 공유 입장에서만 발동. 코드가 5자 유효일 때만.
      if (options?.autoJoin && roomCode.length === 5) {
        // DOM mount 후 살짝 지연 (피어 브로커 핸드셰이크 여유)
        window.setTimeout(() => {
          if (!disposed) void tryJoin();
        }, 200);
      }

      return el;
    },

    dispose() {
      disposed = true;
      pendingGuest?.close();
      pendingGuest = null;
    },
  };
}

/**
 * join_request를 보내고 호스트의 응답(join_accepted/join_rejected) 또는 타임아웃을 기다린다.
 * 응답을 받은 후에는 콜백을 반드시 해제해 대기실이 onMessage를 새로 등록할 때 충돌 안 남도록.
 */
type JoinResponse = NetworkMessage | { type: 'timeout' };

function sendJoinRequestAndWait(
  guest: GuestSession,
  req: { nickname: string; password?: string },
  timeoutMs = 10_000,
): Promise<JoinResponse> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: JoinResponse): void => {
      if (done) return;
      done = true;
      guest.onMessage = null;
      guest.onDisconnect = null;
      clearTimeout(timer);
      resolve(r);
    };

    const timer = window.setTimeout(() => finish({ type: 'timeout' }), timeoutMs);

    guest.onMessage = (msg) => {
      if (msg.type === 'join_accepted' || msg.type === 'join_rejected') {
        finish(msg);
      } else if (msg.type === 'room_state') {
        // 입장 직후 순간 끊김 → 재연결되면 호스트가 join_accepted 대신 room_state 를 보낸다
        //   (이미 수락된 상태라 재입장이 아님). 이걸 받았다 = 입장 성공 → accepted 로 처리.
        finish({ type: 'join_accepted', roomState: msg.roomState });
      }
    };
    guest.onDisconnect = () => {
      // 메시지 받기 전에 끊기면 응답 없음으로 간주
      finish({ type: 'timeout' });
    };

    guest.send({ type: 'join_request', nickname: req.nickname, password: req.password });
  });
}

function getErrorMessage(err: PeerConnectError): string {
  switch (err.kind) {
    case 'room_not_found':
      return t('방을 찾을 수 없어요. 방 코드를 다시 확인해주세요');
    case 'network':
      return t('네트워크 연결을 확인해주세요');
    case 'timeout':
      return t('응답 시간이 초과됐어요. 다시 시도해주세요');
    default:
      return err.detail || t('알 수 없는 오류가 발생했어요');
  }
}
