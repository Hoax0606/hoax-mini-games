---
paths:
  - "src/core/peer.ts"
  - "src/core/netConfig.ts"
  - "src/core/roomDirectory.ts"
  - "src/games/types.ts"
  - "src/games/**/index.ts"
  - "src/games/**/netSync.ts"
  - "src/screens/gameScreen.ts"
  - "src/screens/waitingRoom.ts"
  - "src/screens/resultScreen.ts"
  - "peerserver/**"
---

# 네트워크 규칙

서버 없는 P2P. **호스트가 허브**라서 게스트끼리는 직접 연결되지 않고 전부 호스트를 거친다.
메시지 타입의 원본은 `src/games/types.ts`, 전송 계층은 `src/core/peer.ts`.

## 층 나누기

- `peer.ts`: 연결, 재연결, 핑. 게임 내용을 모른다
- `gameScreen.ts`: 메시지 전달, 이탈 · 정지 · 관전 처리
- 게임의 `netSync.ts`: 게임 메시지 `encodeXxx` / `decodeXxx`. 타입 이름에 게임별 접두어를 붙인다 (`kd:guess`)

방 인원의 원본은 `RoomState.players[]` 이고 첫 번째가 항상 방장이다.
`hostNickname` / `guestNickname` / `opponentNickname` 은 옛 2인 게임 호환용이라 새 코드에서 쓰지 않는다.

## 메시지 보내기

| 보내는 쪽 | target 없음 | target 있음 |
|---|---|---|
| 호스트 | 게스트 전원 | 그 사람만 |
| 게스트 | 호스트가 받고 **다른 게스트 전원에게도 전달** | 그 사람만 (호스트가 전달) |

- **비밀(역할 · 손패 · 정답 · 추측 글자)은 꼭 target 을 붙인다.** 게스트가 target 없이 보내면 모두에게 퍼진다
- 화면에서 가리는 걸로는 부족하다. 받는 쪽 콘솔에서 보이니 공개 상태에 아예 담지 않는다
- 관전자에게만 보여줄 비밀은 호스트 모듈이 `publishSpectatorInfo` 로 넘긴다
- `Set` / `Map` 을 담으면 PeerJS 가 메시지를 통째로 버린다. 배열로 바꿔 보낸다
- `performance.now()` 값을 그대로 보내지 않는다. PC 마다 원점이 다르니 **흐른 시간(ms)** 으로 보내고 받는 쪽에서 되돌린다

## 메시지 받기

- 플랫폼은 `onPeerMessage(msg, fromPeerId)` 로 누가 보냈는지를 넘긴다. 호스트는 이 값으로만 보낸 사람을 판단한다. payload 의 `from` 은 남이 쓴 값이라 믿지 않는다
- payload 의 `from` 은 보낸 사람이 적은 값이다. 호스트는 차례 · 역할 · 단계가 맞는지 확인하고 받는다
- `decodeXxx` 에서 모양을 검사하고, 안 맞으면 `null`
- start() 전에 온 게임 메시지는 플랫폼이 모아뒀다가 넘긴다. 게임마다 따로 만들지 않는다

## 이탈 (`onPeerLeft`)

31개 게임이 전부 구현한다. 새 게임도 꼭 구현한다. 없으면 한 명만 나가도 게임이 끝난다.

- 호출되는 동안 `ctx.players` 에는 나간 사람이 **아직 들어 있다**. 리턴한 뒤에 빠진다
- 나간 사람 차례였으면 다음으로 넘긴다. 투표 · 제출처럼 전원을 기다리는 단계에서는 빼고 다시 센다
- 남은 인원으로 끝낼지는 게임이 판단한다. 2인 게임은 남은 사람 승
- 게스트에서도 불린다. 호스트가 판정하는 게임은 `!isHost` 면 바로 리턴한다
- 로딩 · 카운트다운 중에 나간 사람은 플랫폼이 start() 직후에 불러준다

## 재연결 (`onReconnected`)

- 게스트는 9초 동안 다시 붙으려 하고(`GUEST_RECONNECT_WINDOW_MS`), 호스트는 12초 동안 자리를 남겨둔다(`HOST_GRACE_MS`). **게스트 쪽이 반드시 더 짧아야 한다**
- 끊긴 사이 온 메시지는 사라진다. 게스트가 start() 에서 처음 보낸 메시지(hello)를 플랫폼이 다시 보내니, 호스트는 hello 에 **전체 상태**로 답한다
- hello 를 다시 보내면 안 되는 게임만 `onReconnected` 를 직접 구현한다
- hello 는 여러 번 올 수 있다. 두 번 받아도 기록이 중복되거나 역할이 다시 배정되면 안 된다
- 남은 시간도 같이 보낸다. 끊긴 사이 정지가 있었으면 시계가 어긋난다

## 방장 이양

- 방장이 나가면 하던 판은 접고, 관전자까지 새 방장의 대기실에 모인다. 판을 이어서 하지는 않는다
- 나가기 버튼은 `host_transfer` 를 먼저 보내 바로 옮기고, 그냥 끊기면 재연결 시간이 지난 뒤 옮긴다
- 후계자는 `roomState.players` 순서에서 관전자가 아닌 첫 사람. 모두가 같은 답을 내야 하니 **이 순서를 각자 바꾸지 않는다**
- 관전 중이던 사람은 옮긴 뒤에도 관전으로 남는다

## 정지

- 누가 정지했는지 모아두고(`pausedBy`), 모두 풀어야 재개한다. 정지한 채 나간 사람은 빼준다
- 차례 시간도 같이 멈춰야 한다 (`setPaused`)

## 확인하는 법

1. `cd peerserver && npm install && npm start` (:9000)
2. 다른 터미널에서 `npm run dev:test`. 로컬 서버에 붙고 공개방 목록에는 안 올라간다. 그냥 `npm run dev` 는 진짜 서버를 쓴다
3. 창을 여러 개 띄워 확인한다: 차례인 사람 이탈, 방장 이탈, 끊겼다 재접속, 도중 관전 입장
4. 연결 기록은 브라우저 콘솔에서 `hoaxNet()`

자동 브라우저 테스트는 조작 직전에 `page.bringToFront()` 를 부르고, 코드를 고친 뒤에는 새 컨텍스트로 띄운다.
