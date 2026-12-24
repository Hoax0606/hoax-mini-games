import './ui/theme.css';
import { initI18n } from './core/i18n';
import { router } from './core/screen';
import { installBackGuard } from './core/backGuard';
import { storage } from './core/storage';
import { sound } from './core/sound';
import { createNicknameScreen } from './screens/nickname';
import { createMenuScreen } from './screens/menu';
import { createJoinRoomScreen } from './screens/joinRoom';
import { installBackgroundRaf } from './core/backgroundRaf';
import { warmUpPeerServer } from './core/netConfig';
import { prefetchRoomDirectory } from './core/roomDirectory';

const app = document.getElementById('app');
if (!app) throw new Error('#app 요소를 찾을 수 없습니다');

// 탭을 가려도 게임이 멈추지 않게 (멈추면 똥 피하기에서 안 죽고, 방장이면 모두가 멈춘다)
installBackgroundRaf();

// 시그널링 서버 깨우기 — 제일 먼저, 기다리지 않고 던져만 둔다.
// 잠들어 있으면 일어나는 데 30~60초라, 사용자가 메뉴를 보는 동안 깨워둬야
// 방 만들기/입장이 즉시 된다 (netConfig.ts 의 warmUpPeerServer 주석 참고).
warmUpPeerServer();

// 첫 화면을 그리기 전에 사전을 받아둔다. 늦으면 한국어로 한 번 그렸다가
// 일본어로 바뀌는 게 눈에 보인다. (한국어면 아무것도 안 받고 바로 끝난다)
await initI18n();

router.mount(app);

// 방에 있는 동안 브라우저 뒤로 가기로 사이트를 떠나 방이 날아가는 사고 방지.
// 확인 후 나가기를 고르면 사이트 이탈 대신 앱 안에서 메뉴로 복귀한다(= 정상적인 방 나가기).
installBackGuard(() => router.reset(() => createMenuScreen()));

// 방 목록(firebase)은 첫 화면엔 필요 없어 번들에서 빼뒀다. 다만 쓸 때 기다리면
// 안 되니, 화면이 뜬 뒤 한가해지면 조용히 받아둔다 (roomDirectory.ts 주석 참고).
prefetchRoomDirectory();

// 로딩 splash(index.html inline) 페이드아웃 — JS 번들 로드 완료 + 라우터 마운트 직후
// body 에 클래스 추가하면 CSS transition 으로 자연스럽게 사라짐 (0.4s).
document.body.classList.add('splash-hidden');
// 완전히 사라진 후 DOM 에서 제거 (접근성 — invisible이어도 reader에 읽힘 방지)
window.setTimeout(() => {
  const splash = document.getElementById('splash');
  splash?.remove();
}, 500);

// 모든 .btn 클래스 버튼에 클릭 사운드 자동 연결 (이벤트 위임).
// 개별 화면이 일일이 호출할 필요 없이 여기 한 곳에서.
document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement | null;
  if (t?.closest('.btn')) sound.play('button_click');
});

// ============================================
// URL 방 코드 자동 입장 (?room=PK4M9)
// ============================================
// 친구가 "🔗 링크" 공유받은 뒤 접속하면 자동으로 해당 방 참여 플로우로.
// - 닉네임 있으면: joinRoom + autoJoin (즉시 connect 시도)
// - 닉네임 없으면: 닉네임 입력 후 같은 플로우

function getRoomFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('room');
  if (!raw) return null;
  // PeerJS 알파벳과 동일: 대문자 영숫자 5자
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return cleaned.length === 5 ? cleaned : null;
}

function clearRoomFromUrl(): void {
  // 새로고침 시 재입장 루프 방지를 위해 URL에서 room 파라미터 제거
  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  history.replaceState({}, '', url.toString());
}

const urlRoomCode = getRoomFromUrl();

if (urlRoomCode) {
  clearRoomFromUrl();
  const startJoin = (): void => {
    router.reset(() =>
      createJoinRoomScreen('', { initialCode: urlRoomCode, autoJoin: true }),
    );
  };
  if (storage.hasNickname()) {
    startJoin();
  } else {
    // 닉네임 입력 끝나면 자동으로 join 진행
    router.reset(() => createNicknameScreen({ onDone: startJoin }));
  }
} else if (storage.hasNickname()) {
  router.reset(() => createMenuScreen());
} else {
  router.reset(() => createNicknameScreen());
}
