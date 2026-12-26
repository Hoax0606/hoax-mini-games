/**
 * 게임 모듈 & 네트워크 메시지 타입 정의
 *
 * 이 파일은 "계약(contract)"이다. 각 게임(에어하키 등)은 GameModule을 구현하고,
 * 플랫폼(로비/대기실/라우터)은 NetworkMessage 프로토콜로 Peer끼리 통신한다.
 *
 * TS 문법 메모:
 * - `export interface`: 구조 정의. 런타임에 존재하지 않고 타입 체크에만 쓰임.
 * - `|` 유니언 타입: 여러 타입 중 하나. `type`에 리터럴 문자열을 쓰면 discriminated union이 되어
 *   switch문에서 자동으로 타입이 좁혀짐 (아래 NetworkMessage 참고).
 */

import type { Lang } from '../core/i18n';

// ============================================
// 1. 게임 메타데이터 — 선택 화면 & 방 옵션
// ============================================

/**
 * 게임 선택 화면에 카드로 뿌려지는 정보 + 방 옵션 스키마.
 * 새 게임 추가 시 이 구조만 채우면 레지스트리에 등록 가능.
 */
/**
 * 게임 분류 — 목록/대기실의 분류 드롭다운에 쓴다.
 * 한 게임이 여러 개에 속할 수 있다(복수 태그). 예: 알까기 = 보드게임 + 순발력.
 * 값 자체가 UI 에 그대로 나오는 한국어라 별도 라벨 매핑이 없다.
 */
export const GAME_CATEGORIES = ['보드게임', '추리', '순발력', '두뇌', '단어', '그림'] as const;
export type GameCategory = (typeof GAME_CATEGORIES)[number];

/**
 * 게임 도움말 — 목록·대기실·게임 중 세 군데에서 같은 내용을 꺼내 쓴다.
 *
 * **짧고 간략하되 빠진 규칙은 없게.** 처음 하는 사람이 이것만 읽고 한 판을 돌릴 수
 * 있어야 한다. 반대로 전략이나 팁 늘어놓기는 금물 — 길면 아무도 안 읽는다.
 *   · goal  : 한 줄. "뭘 하면 이기나"
 *   · steps : 한 턴(또는 한 판)이 굴러가는 순서. 한 줄에 한 가지만
 *   · tips  : 모르면 억울한 것만. 없으면 비워둔다
 */
export interface GameHelp {
  goal: string;
  steps: string[];
  tips?: string[];
}

export interface GameMeta {
  /** 유일 식별자 (URL 안전한 kebab-case). 예: "air-hockey" */
  id: string;
  /** 카드에 표시될 이름 */
  name: string;
  /** 카드 설명 (1~2줄) */
  description: string;
  /**
   * 도움말. 아직 안 쓴 게임은 비워둬도 되지만 **전부 채우는 게 목표다**
   * (없으면 도움말 버튼 자리에 description 만 뜬다).
   */
  help?: GameHelp;
  /** 분류 — 최소 1개. 새 게임 추가 시 꼭 채울 것 */
  categories: GameCategory[];
  /**
   * 게임 화면에서 채팅을 막는다. 대기실/결과 화면 채팅은 그대로.
   * 말을 섞으면 게임이 성립하지 않는 종류를 위한 것 — 더 마인드가 그렇다
   * (말 없이 숫자 순서를 맞추는 게 규칙의 전부).
   */
  noChatInGame?: boolean;
  /**
   * 썸네일 이미지 URL.
   * 사용법: `import thumb from './air-hockey/thumbnail.svg'` 해서 받은 값을 그대로 넣음.
   * Vite가 static asset으로 처리 + base URL까지 붙여준 완성 경로를 돌려줌.
   */
  thumbnail: string;
  /** 지원 인원 — 지금은 항상 2지만 확장 대비 */
  minPlayers: number;
  maxPlayers: number;
  /**
   * 이 게임을 할 수 있는 언어. **안 적으면 전부 된다**(거의 모든 게임이 그렇다).
   *
   * `['ko']` 를 적는 건 "아직 번역을 안 했다" 가 아니라 **한국어가 규칙 자체인**
   * 게임뿐이다 — 끝말잇기는 한국어 사전이 있어야 성립하고, 꼬들은 한글 자모를
   * 맞히는 게임이다. 이런 건 번역으로 해결되는 게 아니라 다른 게임을 만들어야 한다.
   *
   * 제시어만 한국어인 게임(라이어 게임·그림 퀴즈 등)은 여기 적지 않는다.
   * 그건 단어를 갈아끼우면 되는 일이라 일본어로도 할 수 있다.
   */
  langs?: Lang[];
  /** 방장이 방 만들 때 고를 수 있는 옵션 (예: 에어하키 승리 점수) */
  roomOptions: GameRoomOption[];
}

/**
 * 방 만들기 화면에서 방장이 고르는 옵션 정의.
 * 지금은 select만 지원. 필요해지면 slider/toggle 등 추가.
 */
export interface GameRoomOption {
  /** 내부 키 (roomOptions 객체의 키로 쓰임) */
  key: string;
  /** 화면에 표시될 라벨 (한국어) */
  label: string;
  type: 'select';
  choices: {
    value: string;
    label: string;
    /**
     * 이 선택지를 보여줄 조건 — 상위 옵션(dependsOn)의 값이 이것과 같을 때만 보인다.
     * 없으면 항상 보인다.
     */
    when?: string;
  }[];
  defaultValue: string;
  /**
   * 상위 옵션 key. 그 값에 따라 이 옵션의 선택지가 걸러진다.
   * (예: 지하철 타자의 country -> line. 한국을 고르면 한국 노선만 뜬다)
   * 상위 값이 바뀌어 지금 값이 목록에서 사라지면 첫 번째 유효값으로 되돌아간다.
   */
  dependsOn?: string;
}

// ============================================
// 2. 게임 모듈 — 각 게임이 구현해야 할 계약
// ============================================

/**
 * 게임 종료 결과. 결과 화면이 사용.
 * `summary`는 게임마다 자유 스키마 (예: 에어하키라면 { myScore: 7, oppScore: 3 })
 */
export interface GameResult {
  /** 내 시점에서의 승패. 무승부면 null */
  winner: 'me' | 'opponent' | null;
  summary: Record<string, unknown>;
}

/**
 * 게임 내부 메시지. 각 게임이 `type` 문자열을 자유롭게 정의.
 * 예: 에어하키 → { type: 'input', payload: { mx: 120, my: 80 } }
 * 플랫폼은 내용 모르고 그냥 상대에게 전달만 함.
 */
export interface GameMessage {
  type: string;
  payload: unknown;
}

/**
 * 플레이어 정보 — 방에 들어온 사람 한 명.
 * RoomState.players 배열에 들어간다. 배열 첫 번째(players[0])는 항상 방장.
 */
export interface Player {
  /** PeerJS 내부 식별자 (방장 이양 / target 메시지용). 호스트 자신은 host.roomId 기반 */
  peerId: string;
  nickname: string;
  isHost: boolean;
  /**
   * 게임에서의 역할.
   * - 'player': 실제 참여
   * - 'spectator': 관전 (Phase 2에서 구현)
   */
  role: 'player' | 'spectator';
  /**
   * 대기실 준비 완료 여부(게스트만 의미 있음, 방장은 항상 준비된 것으로 취급).
   * 게스트가 '준비' 토글 → ReadyMsg 로 호스트에 전달 → 호스트가 갱신·broadcast.
   * 방장은 전원 준비돼야 게임 시작 가능. 게임/설정이 바뀌면 리셋된다.
   */
  ready?: boolean;
}

/**
 * 플랫폼이 게임에 주입하는 컨텍스트.
 * 게임은 이걸 통해 캔버스에 그리고, 상대에게 메시지 보내고, 종료를 알린다.
 */
/** 관전자에게만 보여줄 비밀 한 줄 (예: { label: '제시어', value: '사과' }) */
export interface SpectatorLine {
  label: string;
  value: string;
  /** 강조 — 범인/라이어처럼 "이게 핵심" 인 줄 */
  hot?: boolean;
}

export interface GameContext {
  /** 게임이 그릴 캔버스 (플랫폼이 미리 크기 세팅 후 전달) */
  canvas: HTMLCanvasElement;
  /** 이 클라이언트가 호스트인지 게스트인지 */
  role: 'host' | 'guest';
  /** 내 PeerJS ID (players 배열에서 자신을 찾거나, 상대 target 지정 시 사용) */
  myPlayerId: string;
  /** 내 관전자 여부 (Phase 2용) */
  isSpectator: boolean;
  /** 방 전체 플레이어 목록 (자신 포함). 최신은 플랫폼이 갱신해 참조로 전달 */
  players: Player[];

  /** (호환용) 내 닉네임 — 2인 게임 단순 접근. 다인 게임은 players에서 조회 권장 */
  myNickname: string;
  /** (호환용) 2인 게임 상대 닉네임. N인 게임은 players 사용 */
  opponentNickname: string;

  /** 방 만들 때 방장이 선택한 옵션 값 (예: { winScore: "7" }) */
  roomOptions: Record<string, string>;

  /**
   * 게임 메시지 전송.
   * @param options.target 특정 peerId에게만 전달 (생략 시 전체 broadcast).
   *                       호스트가 아닌 쪽에서 target 지정하면 호스트가 relay.
   */
  sendToPeer(message: GameMessage, options?: { target?: string }): void;

  /**
   * 게임 종료를 플랫폼에 알림 → 결과 화면으로 이동.
   * 호스트만 호출 (승패는 authoritative한 호스트가 결정).
   */
  endGame(result: GameResult): void;

  /**
   * 관전자에게만 보여줄 비밀을 플랫폼에 넘긴다 (역할·제시어 등).
   *
   * 관전은 신 시점이라 판을 다 보여주는데, 역할·제시어처럼 화면에 안 그려지는 비밀은
   * 게임마다 프로토콜을 고칠 수 없어서 공용 통로를 둔다.
   * **호스트 모듈이** 비밀이 정해진 직후 한 번 부르면,
   * 플랫폼이 관전자들에게만 뿌려주고 '관전자만 보여요' 패널로 띄운다.
   * 게스트가 부르면 아무 일도 안 일어난다.
   */
  publishSpectatorInfo(lines: SpectatorLine[]): void;

  /**
   * 선택적: 게임이 UI 헤더(점수/상태 표시)에 스냅샷을 전달할 때 호출.
   * 게임마다 자유 스키마 (예: 에어하키 = { hostScore, guestScore }).
   * gameScreen이 이 값을 받아서 DOM에 반영한다.
   */
  onStatusUpdate?: (status: Record<string, unknown>) => void;
}

/**
 * 각 게임이 구현해야 할 인터페이스.
 * - start: 리소스 로드 + 루프 시작
 * - onPeerMessage: 상대가 보낸 게임 메시지 수신
 * - destroy: 이벤트 리스너 해제, RAF 취소 등 정리
 * - setPaused (선택): 일시정지 상태 전환. 게임마다 멈출 대상이 다름
 *     (에어하키 = 물리 / 테트리스 = 중력 / 사과·오목 = 타이머 등).
 *     gameScreen 이 pause/resume 메시지에 맞춰 호출. 미구현 게임은 무시 OK (1단계 한계).
 */
export interface GameModule {
  start(ctx: GameContext): void | Promise<void>;
  onPeerMessage(message: GameMessage, fromPeerId?: string): void;
  destroy(): void;
  setPaused?(paused: boolean): void;
  /**
   * (선택) 게임 도중 어떤 플레이어가 연결을 끊었을 때 호출 (호스트 authoritative).
   * 이 메서드를 구현한 게임만 "이탈해도 계속 진행" 대상이 된다(gameScreen 이 판단).
   *   - 턴제: 그 사람을 턴 순서에서 빼고, 그 사람 차례였으면 다음으로 넘긴다.
   *   - 실시간: 그 사람 점수/상태를 확정(정지)만 하면 됨.
   * 미구현 게임은 기존대로 "누가 나가면 게임 종료".
   * 호출 시점에 `ctx.players` 에는 나간 사람이 **아직 들어 있고**, 리턴한 뒤에 빠진다.
   * start() 전(로딩·카운트다운)에 나간 사람은 start() 직후에 불러준다.
   */
  onPeerLeft?(peerId: string): void;
  /**
   * (선택, 게스트) 끊겼다가 다시 붙었을 때. 그 사이 온 메시지는 사라졌으니 상태를 다시 받아야 한다.
   * 구현 안 하면 플랫폼이 **start() 에서 처음 보낸 메시지(hello)를 다시 보낸다** — 호스트가 hello 에
   * 전체 상태로 답하는 게임은 그걸로 충분하다. 다시 보내면 안 되는 게임만 직접 구현할 것.
   */
  onReconnected?(): void;
  /**
   * (선택) 채팅창에 `/코드` 를 친 경우. gameScreen 이 채팅으로 보내지 않고 이쪽으로만 넘긴다
   * (채팅 로그에도 안 남음). code 는 앞의 `/` 를 뗀 소문자 문자열.
   * 구현 안 한 게임에선 그냥 일반 채팅으로 나간다.
   */
  onCheatCode?(code: string): void;
}
/** 채팅으로 입력했을 때 게임에 전달되는 치트 코드 목록 (여기 없는 `/…` 는 그냥 채팅) */
export const CHEAT_CODES = new Set(['showmethemoney']);

/** 게임 레지스트리 엔트리 — 메타 + 실제 모듈 팩토리 */
export interface GameEntry {
  meta: GameMeta;
  /** lazy loading용 팩토리 (쓸 때 import) */
  load(): Promise<GameModule>;
}

// ============================================
// 3. 방 상태
// ============================================

export interface RoomState {
  /** 사람 친화 5자 코드 (예: "PK4M9") */
  roomId: string;
  gameId: string;

  /**
   * 방에 들어온 모든 사람. 첫 번째(players[0])는 항상 방장.
   * 4인 지원 이후 주 데이터 소스. N=2 게임도 이 배열에 2명이 들어있음.
   */
  players: Player[];

  /** (호환용) 방장 닉네임 — players[0].nickname과 동일 */
  hostNickname: string;
  /** (호환용) 2인 전용 게임용. players[1]?.nickname — 없으면 null */
  guestNickname: string | null;

  /** 비공개방이면 true (비번 있음) */
  isPrivate: boolean;
  /** 방장이 선택한 게임 옵션 값 */
  roomOptions: Record<string, string>;
  status: 'waiting' | 'playing';
}

// ============================================
// 4. 네트워크 메시지 프로토콜
// ============================================
// Peer끼리 주고받는 모든 메시지는 NetworkMessage 유니언 중 하나.
// `type` 필드가 discriminator라서, switch (msg.type) 안에서 msg 타입이 자동으로 좁혀짐.

export type NetworkMessage =
  | JoinRequestMsg
  | JoinAcceptedMsg
  | JoinRejectedMsg
  | RoomStateMsg
  | PlayerJoinedMsg
  | PlayerLeftMsg
  | GameStartMsg
  | GameEndMsg
  | GameMsg
  | PingReqMsg
  | PingAckMsg
  | PingReportMsg
  | ReactionMsg
  | PauseMsg
  | ResumeMsg
  | KickedMsg
  | ReadyMsg
  | SpectateMsg
  | LeaveMsg
  | ReturnToLobbyMsg
  | HostTransferMsg
  | ChatMsg;

/**
 * 호스트 → 전원: 방장을 넘긴다. toPeerId 가 새 방장이다.
 *
 * 이게 없으면 게스트는 호스트 연결이 끊긴 걸 보고서야 움직인다 —
 * 유예 시간이 다 지나야 하니 몇 초씩 멍하니 기다리고, 누가 다음 방장인지도
 * 각자 추측해야 한다. 미리 알려주면 전원이 같은 사람에게 즉시 붙는다.
 *
 * 방장이 직접 지목해서 넘길 때도, 그냥 나갈 때도 같은 메시지를 쓴다
 * (나갈 땐 남은 사람 중에서 호스트가 골라 담는다).
 */
export interface HostTransferMsg {
  type: 'host_transfer';
  /** 새 방장이 될 사람의 PeerJS id */
  toPeerId: string;
  /** 넘기는 시점의 방 상태 — 새 방장이 이걸로 방을 다시 연다 */
  roomState: RoomState;
}

/**
 * 게스트 → 호스트: 대기실 '관전' 토글.
 * 관전으로 바꾸면 인원 수에서 빠져서 2인 게임에도 구경꾼이 붙을 수 있다.
 */
export interface SpectateMsg {
  type: 'spectate';
  spectate: boolean;
}

/** 게스트 → 호스트: 대기실 '준비' 토글. 호스트가 해당 게스트의 ready 를 갱신 후 room_state broadcast. */
export interface ReadyMsg {
  type: 'ready';
  ready: boolean;
}

/**
 * 게스트 → 호스트: 자발적 퇴장 알림(방 나가기/탭 닫기 직전).
 * 이게 오면 호스트는 재연결 유예 없이 즉시 방에서 제거한다
 * (일시적 연결 끊김과 '진짜 나감'을 구분하기 위함).
 */
export interface LeaveMsg {
  type: 'leave';
}

/**
 * 호스트 → 게스트: 결과 화면에서 '대기실로 이동'을 누름.
 * 게스트도 대기실(게스트 화면)로 돌아가 방장의 다음 게임 선택/준비를 기다린다.
 * roomState 는 대기실 초기 상태(status='waiting', 준비 리셋된 players).
 */
export interface ReturnToLobbyMsg {
  type: 'return_to_lobby';
  roomState: RoomState;
}

/** 호스트 → 게스트: 방장이 내보냄. 받은 게스트는 안내 후 메뉴로. */
export interface KickedMsg {
  type: 'kicked';
}

/** 게스트 → 호스트: 방 입장 요청 (연결 직후 첫 메시지) */
export interface JoinRequestMsg {
  type: 'join_request';
  nickname: string;
  /** 비공개방이면 필수, 공개방이면 생략 */
  password?: string;
  /**
   * 관전으로 들어가고 싶다는 표시.
   *
   * 방장이 바뀌면 전원이 새 방장에게 다시 입장 요청을 보낸다. 이게 없으면
   * 구경만 하던 사람도 새 방장 눈엔 그냥 새 손님이라 판에 앉혀진다 —
   * 방장이 바뀌었다는 이유만으로 관전이 풀린다.
   */
  asSpectator?: boolean;
}

/** 호스트 → 게스트: 입장 수락 (현재 방 상태 같이 전달) */
export interface JoinAcceptedMsg {
  type: 'join_accepted';
  roomState: RoomState;
}

/** 호스트 → 게스트: 입장 거절 후 연결 끊김 */
export interface JoinRejectedMsg {
  type: 'join_rejected';
  reason: 'wrong_password' | 'room_full' | 'game_in_progress' | 'kicked';
}

/** 호스트 → 게스트: 방 상태 브로드캐스트 (옵션 변경 등) */
export type RoomPhase = 'lobby' | 'game' | 'result';

export interface RoomStateMsg {
  type: 'room_state';
  roomState: RoomState;
  /**
   * 재연결한 사람에게만 붙는다 — 방장이 지금 있는 화면.
   * 끊긴 사이 game_start / return_to_lobby 를 놓친 사람이 엉뚱한 화면에 남지 않게 맞춘다.
   */
  phase?: RoomPhase;
}

/** 호스트 → 전체: 새 플레이어 입장 알림 (자기 포함한 RoomState도 따로 갱신 broadcast) */
export interface PlayerJoinedMsg {
  type: 'player_joined';
  player: Player;
}

/** 호스트 → 전체: 플레이어 퇴장 알림 */
export interface PlayerLeftMsg {
  type: 'player_left';
  peerId: string;
  nickname: string;
}

/** 방장 → 게스트: 게임 시작 신호 */
export interface GameStartMsg {
  type: 'game_start';
}

/** 호스트 → 게스트: 게임 종료 + 결과 */
export interface GameEndMsg {
  type: 'game_end';
  result: GameResult;
}

/** 게임 내부 메시지 래핑 — 플랫폼은 내용 모르고 그냥 전달 */
export interface GameMsg {
  type: 'game_msg';
  payload: GameMessage;
  /**
   * 특정 peer에게만 전달 (생략 시 전체 broadcast).
   * 호스트가 아닌 쪽에서 설정하면 호스트가 relay.
   */
  target?: string;
  /** 원 발신자 peerId (호스트가 relay 시 채워서 수신 측이 출처 식별 가능) */
  from?: string;
}

// --- Ping 프로토콜 (peer.ts가 자동 처리 — 게임 모듈은 신경 X) ---

/** 호스트 → 게스트: RTT 측정용 핑 요청. t = 호스트의 performance.now() */
export interface PingReqMsg {
  type: 'ping_req';
  t: number;
}

/** 게스트 → 호스트: 받은 t 그대로 반환. 호스트가 RTT 계산 */
export interface PingAckMsg {
  type: 'ping_ack';
  t: number;
}

/** 호스트 → 게스트: 계산된 ping(ms)을 해당 게스트에게 알림 (UI 표시용) */
export interface PingReportMsg {
  type: 'ping_report';
  ms: number;
}

/**
 * 이모지 반응 (대기실/게임 중 가벼운 소통).
 * 누군가 버튼 누르면 broadcast, 호스트가 타 게스트로 relay.
 * 수신 측은 화면 하단에 풍선 애니메이션으로 잠깐 띄운다.
 */
export interface ReactionMsg {
  type: 'reaction';
  emoji: string;
  /** 송신자 닉네임 (풍선에 같이 표시) */
  nickname: string;
}

/**
 * 게임 일시정지 — 누가 ⚙️ 메뉴를 열었음.
 * 다른 플레이어 화면에 dim overlay + "○○ 가 잠시 멈췄어요" 안내.
 * (1단계 MVP: 게임 모듈은 아직 정지하지 않음 — canvas 입력 차단만)
 */
export interface PauseMsg {
  type: 'pause';
  byPeerId: string;
  byNickname: string;
  /** true 면 "보스키"(가짜 윈도우 업데이트) 정지 — 받는 쪽도 밋밋한 dim 대신 업데이트 화면을 띄운다. */
  boss?: boolean;
}

/** 일시정지 해제 — 메뉴 닫았음. 모든 화면 dim 제거. */
export interface ResumeMsg {
  type: 'resume';
  byPeerId: string;
  /** true 면 보스키 해제 — 누가 껐든 전원의 업데이트 화면을 내린다. */
  boss?: boolean;
}

/**
 * 채팅 메시지 — 대기실/게임/결과 화면 우측 채팅 패널.
 * 게스트가 보내면 호스트가 받아 다른 게스트들에게 relay (자기 자신 제외).
 * 송신자는 자기 UI 에 직접 append (네트워크 echo 안 옴).
 */
export interface ChatMsg {
  type: 'chat';
  /** 원 송신자 peerId — 호스트가 relay 시에도 보존 */
  peerId: string;
  nickname: string;
  /** trim + maxLen 200 적용된 본문 */
  text: string;
  /** 송신 시각 (Date.now). 정렬용 */
  timestamp: number;
}
