/**
 * P2P 네트워크 설정 — 한 곳에서 관리
 *
 * 여기서 두 가지를 정한다:
 *   1. 시그널링 서버 (PeerJS broker) — "방 코드로 서로를 찾아주는" 중개 서버.
 *      기본값(무료 공용 0.peerjs.com)이 자주 죽거나 느려서 "연결 중"에서 멈추는
 *      주범이었음 → 우리가 직접 띄운 PeerServer 를 쓰도록 host 를 지정한다.
 *   2. ICE 서버 (STUN/TURN) — 실제 영상/데이터가 지나가는 WebRTC 경로를 뚫는 서버.
 *      시그널링과는 별개다. NAT/방화벽(회사망·모바일) 뒤에서도 연결되게 해준다.
 *        - STUN: 내 공인 IP 를 알아내는 용도 (가벼움, 대부분의 가정용 NAT 해결)
 *        - TURN: STUN 으로도 못 뚫는 경우 트래픽을 중계 (무거움, 최후 수단)
 *
 * TS 참고: 아래 PEER_OPTIONS 는 peerjs 의 `PeerOptions` 타입이다.
 *   `new Peer(id, PEER_OPTIONS)` 처럼 두 번째 인자로 넘긴다.
 */

import type { PeerJSOption } from 'peerjs';

/**
 * 우리가 직접 배포한 PeerServer 주소.
 *
 * 배포 전(로컬 개발)엔 비워두면 됨 → 그러면 PeerJS 기본 공용 서버로 fallback.
 * 배포 후엔 아래 DEFAULT_PEER_HOST 를 실제 주소로 바꾸거나,
 * 빌드 시 환경변수 VITE_PEER_HOST 로 주입하면 된다. (예: peerserver/README.md 참고)
 *
 * 형식: 순수 호스트명만. "https://" 나 끝 슬래시 붙이지 말 것.
 *   예) 'hoax-peerserver.onrender.com'
 */
const DEFAULT_PEER_HOST = 'hoax-mini-games.onrender.com';

/** 빌드 환경변수 우선, 없으면 위 기본값 */
const PEER_HOST: string =
  (import.meta.env.VITE_PEER_HOST as string | undefined)?.trim() || DEFAULT_PEER_HOST;

/** PeerServer 에 설정한 경로. peerserver/index.js 의 path 와 반드시 일치해야 함. */
const PEER_PATH = '/hoaxmg';

/**
 * 포트와 https 여부.
 *
 * 배포본은 리버스 프록시 뒤라 443/wss 가 맞지만, **로컬 테스트용 PeerServer 는
 * 9000/평문**이다. 여기를 열어두지 않으면 테스트가 늘 배포 서버로 붙어서
 * 무료 티어 콜드스타트(30~60초)를 매번 기다리게 된다.
 *
 * localhost 를 가리키면 따로 안 적어도 9000/평문으로 알아서 맞춘다.
 */
const IS_LOCAL_PEER = /^(localhost|127\.0\.0\.1)$/i.test(PEER_HOST);
const PEER_PORT = Number((import.meta.env.VITE_PEER_PORT as string | undefined)?.trim())
  || (IS_LOCAL_PEER ? 9000 : 443);
const PEER_SECURE = ((import.meta.env.VITE_PEER_SECURE as string | undefined)?.trim() || '')
  ? (import.meta.env.VITE_PEER_SECURE as string).trim() !== 'false'
  : !IS_LOCAL_PEER;

/**
 * ICE 서버 목록.
 *   - STUN: 공개 서버 여러 개 (무료, 인증 불필요). 대부분의 가정용 NAT 는 STUN 만으로 뚫린다.
 *   - TURN: 무가입 무료 TURN(openrelay 등)은 남용으로 다 죽어서 제거했다.
 *     엄격한 NAT(모바일·회사망·대칭형 공유기) 뒤 사용자를 커버하려면 진짜 TURN 이 필요하며,
 *     metered.ca / Cloudflare 무료 키를 발급받아 아래 빌드 환경변수로 주입한다:
 *       VITE_TURN_URL   예) turn:standard.relay.metered.ca:443
 *       VITE_TURN_USER  발급받은 username
 *       VITE_TURN_CRED  발급받은 credential
 *     (GitHub 저장소 Secrets 에 넣고 deploy 워크플로에서 env 로 전달하면 코드 수정 불필요)
 */
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.relay.metered.ca:80' },
];

/**
 * metered.ca 무료 TURN (500MB/월).
 *   - username/credential 은 metered 이 "클라이언트용"으로 발급한 공개 가능 값이라
 *     프론트에 노출돼도 됨(진짜 비밀인 Secret Key 는 여기 없음). 남용 시 metered 에서 Regenerate.
 *   - URL 은 metered 공용 릴레이(global.relay.metered.ca) — 4개 다 넣어 성공률↑
 *     (UDP 80/443 → 저지연, TCP/TLS 443 → 회사망·방화벽 뚫기 최후수단).
 *   - 나중에 교체/로테이션은 빌드 env VITE_TURN_USER/CRED 로 덮어쓰면 코드 수정 불필요.
 */
const TURN_USER =
  (import.meta.env.VITE_TURN_USER as string | undefined)?.trim() || '9f06a9dc4abbdb8f08d47512';
const TURN_CRED =
  (import.meta.env.VITE_TURN_CRED as string | undefined)?.trim() || 'thSCbXRuZK5P6Rn+';
if (TURN_USER && TURN_CRED) {
  ICE_SERVERS.push({
    urls: [
      'turn:global.relay.metered.ca:80',
      'turn:global.relay.metered.ca:80?transport=tcp',
      'turn:global.relay.metered.ca:443',
      'turns:global.relay.metered.ca:443?transport=tcp',
    ],
    username: TURN_USER,
    credential: TURN_CRED,
  });
}

/**
 * PeerJS 생성 옵션.
 *
 * PEER_HOST 가 비어있으면(로컬/미배포) host 관련 필드를 빼서 PeerJS 기본 서버를 쓴다.
 * 어느 경우든 iceServers 는 항상 적용한다 (NAT 뚫기).
 */
export const PEER_OPTIONS: PeerJSOption = PEER_HOST
  ? {
      host: PEER_HOST,
      port: PEER_PORT,
      secure: PEER_SECURE, // https 배포면 wss 가 필요하고, 로컬 PeerServer 는 평문이다
      path: PEER_PATH,
      config: { iceServers: ICE_SERVERS },
    }
  : {
      config: { iceServers: ICE_SERVERS },
    };

/**
 * 시그널링 서버를 **미리 깨운다.**
 *
 * 왜 필요한가: 배포본 PeerServer 는 Render 무료 티어라 **15분쯤 아무도 안 쓰면
 * 잠든다.** 그 뒤 첫 연결은 서버가 일어날 때까지 기다려야 해서 30~60초가 걸리고,
 * 사람 눈엔 "방 만들기가 먹통" 으로 보인다. 깨어 있을 땐 0.25초다.
 *
 * 그래서 앱이 뜨자마자 가벼운 요청을 한 번 던져 둔다. 사용자가 메뉴를 보는 동안
 * 서버가 일어나므로, 방 만들기를 누를 때쯤이면 준비가 끝나 있다.
 *
 * · `no-cors` 로 보내 응답은 안 읽는다 — 깨우는 게 목적이라 결과가 필요 없고,
 *   CORS 때문에 콘솔이 빨개지는 것도 막는다.
 * · 실패는 그냥 삼킨다. 못 깨워도 원래 동작(연결할 때 기다림)으로 돌아갈 뿐이다.
 */
export function warmUpPeerServer(): void {
  if (!PEER_HOST || IS_LOCAL_PEER) return; // 로컬 서버는 항상 깨어 있다
  const scheme = PEER_SECURE ? 'https' : 'http';
  const url = `${scheme}://${PEER_HOST}:${PEER_PORT}${PEER_PATH}`;
  try {
    void fetch(url, { mode: 'no-cors', cache: 'no-store' }).catch(() => {});
  } catch {
    /* 아주 오래된 브라우저 등 — 깨우기는 있으면 좋은 것이라 조용히 넘어간다 */
  }
}
