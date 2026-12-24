/**
 * 공개방 디렉토리 — Firebase Realtime Database 기반.
 *
 * 역할:
 *   서버리스 P2P 환경에서 "지금 열려있는 공개방 목록" 이라는 글로벌 상태를 공유.
 *   호스트는 방 만들 때 publish, 게스트는 listPublic 으로 보고 입장.
 *   PeerJS 의 실제 연결은 그대로 P2P 라 Firebase 는 "이름표 등록판" 역할만 한다.
 *
 * ⚠️ **firebase SDK 는 쓸 때 가서 가져온다 (동적 import).**
 *   메뉴 첫 화면은 방 목록이 필요 없는데, 정적으로 import 하면 SDK 가 메인 번들에
 *   통째로 실려 모든 방문자가 받는다 — 실측 index.js 415KB → 591KB (gzip 111→161KB).
 *   그래서 아래 loadDb() 가 **처음 필요해진 순간에 한 번만** 불러온다.
 *
 * 안전 장치:
 *   - firebase.config.ts 가 비어있으면 모든 함수가 no-op (공개방 비활성).
 *     비공개방(코드 입력) 흐름은 영향 X.
 *   - 호스트 탭이 닫히면 onDisconnect 가 entry 를 자동 제거 (좀비 방 방지).
 *   - subscribe 콜백은 호출 시점에 즉시 빈 배열 1번 emit 으로 안전 시작.
 */

import type { Database, DataSnapshot } from 'firebase/database';
import { FIREBASE_CONFIG, ANALYTICS_ENABLED } from './firebase.config';

/**
 * 방 목록 끄기 스위치 (`VITE_NO_ROOM_DIRECTORY=1`).
 *
 * **비공개방도 디렉토리에 등록된다**(아래 publishRoom 참고). 그래서 로컬에서 테스트를
 * 돌리면 테스트 방이 그대로 진짜 방 목록에 올라가고, 개발 중 새로고침으로 탭이 죽으면
 * onDisconnect 가 못 돌아 좀비 방이 남는다.
 *
 * 테스트는 초대 링크로 들어가므로 목록이 필요 없다 — 통째로 꺼버리는 게 맞다.
 * `npm run dev:test` 가 이 값을 켜준다 (.env.test 참고).
 */
const DIRECTORY_OFF =
  ((import.meta.env.VITE_NO_ROOM_DIRECTORY as string | undefined) ?? '').trim() === '1';

export function isRoomDirectoryEnabled(): boolean {
  if (DIRECTORY_OFF) return false;
  return !!FIREBASE_CONFIG.apiKey && !!FIREBASE_CONFIG.databaseURL;
}

/** firebase/database 모듈 — 로드된 뒤에만 채워진다 */
type Rtdb = typeof import('firebase/database');

let loading: Promise<{ db: Database; m: Rtdb } | null> | null = null;

/**
 * firebase 를 처음 필요해진 순간에 가져온다. 두 번째부터는 같은 Promise 를 돌려줘
 * 동시에 여러 곳에서 불러도 SDK 는 한 번만 받는다.
 */
function loadDb(): Promise<{ db: Database; m: Rtdb } | null> {
  if (!isRoomDirectoryEnabled()) return Promise.resolve(null);
  if (loading) return loading;
  loading = (async () => {
    try {
      const [{ initializeApp }, m] = await Promise.all([
        import('firebase/app'),
        import('firebase/database'),
      ]);
      const app = initializeApp(FIREBASE_CONFIG);
      if (ANALYTICS_ENABLED) {
        // 애널리틱스는 있으면 좋은 정도라 실패해도 방 목록까지 막지 않는다
        import('firebase/analytics').then(({ getAnalytics }) => getAnalytics(app)).catch(() => {});
      }
      return { db: m.getDatabase(app), m };
    } catch (err) {
      console.error('[roomDirectory] firebase 로드 실패', err);
      return null;
    }
  })();
  return loading;
}

/**
 * 한가할 때 미리 받아둔다.
 *
 * 지연 로딩은 첫 화면을 가볍게 하려는 것이지 **쓸 때 기다리게 하려는 게 아니다.**
 * 메뉴가 뜨고 브라우저가 한가해지면 그때 조용히 받아두면, 방을 만들거나
 * "방 찾기" 를 누르는 시점엔 이미 준비돼 있다. 첫 페인트는 그대로 빠르고
 * 체감 지연만 사라진다.
 */
export function prefetchRoomDirectory(): void {
  if (!isRoomDirectoryEnabled()) return;
  const go = (): void => { void loadDb(); };
  // requestIdleCallback 이 없는 브라우저(사파리 일부)는 살짝 미뤄서 실행
  if ('requestIdleCallback' in window) {
    (window as unknown as { requestIdleCallback: (cb: () => void, o?: object) => void })
      .requestIdleCallback(go, { timeout: 3000 });
  } else {
    setTimeout(go, 1500);
  }
}

export interface PublicRoomEntry {
  roomId: string;
  hostNickname: string;
  gameId: string;
  /** 사람이 읽는 게임 이름 (목록에 표시) */
  gameName: string;
  playerCount: number;
  maxPlayers: number;
  status: 'waiting' | 'playing';
  /** 비공개(비번)방 여부 — 목록에 🔒로 표시, 클릭 시 비번 입력 요구. 공개방은 false. */
  isPrivate: boolean;
  /** Date.now() — 정렬용. 오래된 방은 아래로. */
  createdAt: number;
}

/**
 * 새 공개방 등록. 호스트의 탭이 닫히면 자동 제거되도록 onDisconnect 도 같이 등록한다.
 */
export async function publishRoom(entry: PublicRoomEntry): Promise<void> {
  mine.set(entry.roomId, entry);
  const fb = await loadDb();
  if (!fb) return;
  await register(fb, entry.roomId);
  if (watching) return;
  watching = true;
  // 잠깐만 끊겨도 서버가 onDisconnect 로 항목을 지우고, 다시 붙어도 안 되살린다.
  // 방은 멀쩡한데 목록에서만 사라지니, 다시 붙을 때마다 내 방을 새로 올린다.
  fb.m.onValue(fb.m.ref(fb.db, '.info/connected'), (snap) => {
    if (snap.val() !== true) return;
    for (const id of mine.keys()) register(fb, id).catch(() => {});
  });
}

/** 내가 올려둔 방 (roomId → 최신 값) */
const mine = new Map<string, PublicRoomEntry>();
let watching = false;

async function register(fb: { db: Database; m: Rtdb }, roomId: string): Promise<void> {
  const entry = mine.get(roomId);
  if (!entry) return;
  const r = fb.m.ref(fb.db, `publicRooms/${roomId}`);
  await fb.m.set(r, entry);
  // 비정상 종료(브라우저 닫기, 새로고침, 네트워크 끊김) 대비 자동 제거
  fb.m.onDisconnect(r).remove().catch(() => {});
}

/** 인원/상태 변경 — set 대신 부분 update */
export async function updatePublicRoom(
  roomId: string,
  partial: Partial<PublicRoomEntry>,
): Promise<void> {
  const entry = mine.get(roomId);
  if (!entry) return; // 목록에 안 올린 방(방장을 넘겨받은 방) — 반쪽짜리 항목을 만들지 않는다
  mine.set(roomId, { ...entry, ...partial });
  const fb = await loadDb();
  if (!fb) return;
  await fb.m.update(fb.m.ref(fb.db, `publicRooms/${roomId}`), partial);
}

export async function unpublishRoom(roomId: string): Promise<void> {
  mine.delete(roomId);
  const fb = await loadDb();
  if (!fb) return;
  await fb.m.remove(fb.m.ref(fb.db, `publicRooms/${roomId}`));
}

/**
 * 공개방 목록 실시간 구독. 매 변화마다 콜백에 최신 배열 전달.
 * 반환값: 구독 해제 함수.
 *
 * SDK 로드가 비동기라 구독이 한 박자 늦게 붙는다. 그 사이에 호출부가 화면을 떠나
 * 해제 함수를 먼저 부를 수 있으므로, 플래그를 두고 **늦게 붙는 구독을 즉시 끊는다**
 * (안 그러면 사라진 화면에 콜백이 계속 날아온다).
 */
export function subscribePublicRooms(
  callback: (rooms: PublicRoomEntry[]) => void,
): () => void {
  let stopped = false;
  let detach: (() => void) | null = null;

  const handler = (snap: DataSnapshot): void => {
    const val = snap.val();
    if (!val || typeof val !== 'object') {
      callback([]);
      return;
    }
    const rooms = Object.values(val as Record<string, unknown>)
      .filter((v): v is PublicRoomEntry => isValidEntry(v))
      // isPrivate 없는 옛 항목 호환 (기본 공개방으로 취급)
      .map((r) => ({ ...r, isPrivate: r.isPrivate === true }))
      // 최근 만든 방이 위로
      .sort((a, b) => b.createdAt - a.createdAt);
    callback(rooms);
  };

  void loadDb().then((fb) => {
    if (stopped) return;
    if (!fb) { callback([]); return; }
    // onValue 가 unsubscribe 함수를 반환 (firebase v9+ modular SDK)
    detach = fb.m.onValue(fb.m.ref(fb.db, 'publicRooms'), handler);
    if (stopped) { detach(); detach = null; }
  });

  return () => {
    stopped = true;
    detach?.();
    detach = null;
  };
}

function isValidEntry(v: unknown): v is PublicRoomEntry {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o['roomId'] === 'string' &&
    typeof o['hostNickname'] === 'string' &&
    typeof o['gameId'] === 'string' &&
    typeof o['gameName'] === 'string' &&
    typeof o['playerCount'] === 'number' &&
    typeof o['maxPlayers'] === 'number' &&
    (o['status'] === 'waiting' || o['status'] === 'playing') &&
    typeof o['createdAt'] === 'number'
  );
}
