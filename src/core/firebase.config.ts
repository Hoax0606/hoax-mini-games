/**
 * Firebase 설정 — 공개방 디렉토리용.
 *
 * 사용 방법:
 *   1. https://console.firebase.google.com 에서 새 프로젝트 생성
 *   2. "Realtime Database" 활성화 (Asia-Northeast1 추천 — Seoul)
 *   3. DB 규칙(Rules)을 아래로 설정:
 *
 *      {
 *        "rules": {
 *          "publicRooms": {
 *            ".read": true,
 *            "$roomId": {
 *              ".write": true,
 *              ".validate": "newData.hasChildren(['roomId','hostNickname','gameId','status'])"
 *            }
 *          }
 *        }
 *      }
 *
 *   4. "프로젝트 설정 → 일반 → 내 앱" 에서 웹앱 추가 → SDK 설정 복붙
 *   5. 아래 값을 자기 프로젝트 값으로 교체 (apiKey, databaseURL 등)
 *
 * 비워두면 공개방 기능이 자동으로 비활성화되고 비공개방(코드 입력) 으로만 동작한다.
 *
 * ⚠️ **이 파일은 firebase 를 import 하지 않는다.**
 *    firebase SDK 는 gzip 으로만 50KB 가 넘는데, 메뉴 첫 화면에는 전혀 필요가 없다
 *    (방을 만들거나 "방 찾기" 를 눌러야 쓴다). 정적으로 import 하면 그게 통째로
 *    메인 번들에 실려 모든 방문자가 받게 된다 — 실측으로 index.js 가
 *    415KB → 591KB 로 불었다. 실제 로딩은 roomDirectory.ts 가 필요할 때 한다.
 */

/** Firebase 콘솔에서 받은 웹 앱 설정. measurementId 는 v7.20+ 에서 선택사항. */
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyCMqm2q-LBjOxdsm-JZNAULW85Ngr-wino',
  authDomain: 'hoax-mini-games.firebaseapp.com',
  databaseURL: 'https://hoax-mini-games-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'hoax-mini-games',
  storageBucket: 'hoax-mini-games.firebasestorage.app',
  messagingSenderId: '544074914517',
  appId: '1:544074914517:web:17822454c1e9276a05e05c',
  measurementId: 'G-H0MEDXJ416',
};

/**
 * 로컬 테스트(`npm run dev:test`)에선 애널리틱스를 켜지 않는다.
 * 안 그러면 테스트하면서 띄운 탭들이 전부 page_view 로 찍혀 통계가 더러워진다.
 */
export const ANALYTICS_ENABLED =
  ((import.meta.env.VITE_NO_ROOM_DIRECTORY as string | undefined) ?? '').trim() !== '1';
