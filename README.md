<p align="center">
  <img src="public/logo.png" width="140" alt="Hoax Minigames 로고">
</p>

<h1 align="center">Hoax Minigames</h1>

<p align="center">
  친구들과 링크 하나로 같이 노는 웹 미니게임 모음이에요.<br>
  브라우저만 있으면 되고, 닉네임만 정하면 돼요.
</p>

<p align="center">
  <a href="https://hoax0606.github.io/hoax-mini-games/"><b>지금 플레이하기</b></a>
</p>

---

## 어떻게 노나요

1. 닉네임을 정하고 방을 만들어요.
2. 초대 링크를 친구에게 보내요.
3. 게임을 고르고 시작해요.

서버에 게임 상태를 저장하지 않아요. 방장의 브라우저가 판을 들고 있고, 나머지는 WebRTC 로 직접 연결돼요. 그래서 방장이 나가면 방장 자리가 다른 사람에게 넘어가고, 하던 판은 접혀요.

## 클루

<img src="docs/images/clue-board.png" alt="클루 화면: 9개의 방이 있는 저택 맵과 메모장">

누가, 무엇으로, 어디서 케이크를 훔쳤는지 맞히는 3~6인 추리 게임이에요. 주사위로 복도를 지나 방에 들어가고, 사람과 도구를 골라 추리해요. 보여진 카드는 메모장에 자동으로 채워져서, 정답을 좁혀 가기 쉬워요.

## 게임 목록

| | | |
|:-:|:-:|:-:|
| <img src="src/games/air-hockey/thumbnail.svg" width="200" alt="에어하키"><br><sub>에어하키</sub> | <img src="src/games/battle-tetris/thumbnail.svg" width="200" alt="배틀 테트리스"><br><sub>배틀 테트리스</sub> | <img src="src/games/apple-game/thumbnail.svg" width="200" alt="사과 게임"><br><sub>사과 게임</sub> |
| <img src="src/games/gomoku/thumbnail.svg" width="200" alt="오목"><br><sub>오목</sub> | <img src="src/games/darts/thumbnail.svg" width="200" alt="다트"><br><sub>다트</sub> | <img src="src/games/reflex/thumbnail.svg" width="200" alt="반응속도"><br><sub>반응속도</sub> |
| <img src="src/games/algagi/thumbnail.svg" width="200" alt="알까기"><br><sub>알까기</sub> | <img src="src/games/word-chain/thumbnail.svg" width="200" alt="끝말잇기"><br><sub>끝말잇기</sub> | <img src="src/games/draw-quiz/thumbnail.svg" width="200" alt="그림 퀴즈"><br><sub>그림 퀴즈</sub> |
| <img src="src/games/fortress/thumbnail.svg" width="200" alt="포트리스"><br><sub>포트리스</sub> | <img src="src/games/liar-game/thumbnail.svg" width="200" alt="라이어 게임"><br><sub>라이어 게임</sub> | <img src="src/games/story-draw/thumbnail.svg" width="200" alt="스토리텔링"><br><sub>스토리텔링</sub> |
| <img src="src/games/ramen-shop/thumbnail.svg" width="200" alt="라면가게"><br><sub>라면가게</sub> | <img src="src/games/bomb-wordchain/thumbnail.svg" width="200" alt="폭탄 끝말잇기"><br><sub>폭탄 끝말잇기</sub> | <img src="src/games/dodge/thumbnail.svg" width="200" alt="똥 피하기"><br><sub>똥 피하기</sub> |
| <img src="src/games/onecard/thumbnail.svg" width="200" alt="원카드"><br><sub>원카드</sub> | <img src="src/games/blue-marble/thumbnail.svg" width="200" alt="브루마블"><br><sub>브루마블</sub> | <img src="src/games/werewolf/thumbnail.svg" width="200" alt="한밤의 늑대인간"><br><sub>한밤의 늑대인간</sub> |
| <img src="src/games/avalon/thumbnail.svg" width="200" alt="아발론"><br><sub>아발론</sub> | <img src="src/games/fake-artist/thumbnail.svg" width="200" alt="가짜 화가"><br><sub>가짜 화가</sub> | <img src="src/games/kordle/thumbnail.svg" width="200" alt="꼬들"><br><sub>꼬들</sub> |
| <img src="src/games/call-my-name/thumbnail.svg" width="200" alt="양세찬 게임"><br><sub>양세찬 게임</sub> | <img src="src/games/codenames/thumbnail.svg" width="200" alt="코드네임"><br><sub>코드네임</sub> | <img src="src/games/kraken/thumbnail.svg" width="200" alt="노 터치 크라켄"><br><sub>노 터치 크라켄</sub> |
| <img src="src/games/rummikub/thumbnail.svg" width="200" alt="루미큐브"><br><sub>루미큐브</sub> | <img src="src/games/space-crew/thumbnail.svg" width="200" alt="스페이스 크루"><br><sub>스페이스 크루</sub> | <img src="src/games/davinci-code/thumbnail.svg" width="200" alt="다빈치 코드"><br><sub>다빈치 코드</sub> |
| <img src="src/games/the-mind/thumbnail.svg" width="200" alt="더 마인드"><br><sub>더 마인드</sub> | <img src="src/games/subway-typing/thumbnail.svg" width="200" alt="지하철 타자"><br><sub>지하철 타자</sub> | <img src="src/games/perudo/thumbnail.svg" width="200" alt="페루도"><br><sub>페루도</sub> |
| <img src="src/games/pop-up-pirate/thumbnail.svg" width="200" alt="통아저씨"><br><sub>통아저씨</sub> | <img src="src/games/indian-poker/thumbnail.svg" width="200" alt="인디언 포커"><br><sub>인디언 포커</sub> | <img src="src/games/clue/thumbnail.svg" width="200" alt="클루"><br><sub>클루</sub> |

## 직접 돌려 보기

```bash
npm install
npm run dev
```

`npm run dev` 는 실제 시그널링 서버를 써요. 같은 PC 에서 여러 창을 띄워 시험하려면 로컬 서버를 같이 켜요.

```bash
# 터미널 1: 로컬 PeerJS 서버 (9000 번 포트)
cd peerserver && npm install && npm start

# 터미널 2: 로컬 서버를 바라보는 개발 서버
npm run dev:test
```

## 검사

```bash
npm run typecheck   # 타입 검사
npm test            # 규칙과 네트워크 로직 테스트
npm run build       # 배포용 빌드
```

`npm run build` 는 타입을 검사하지 않아요. 바꾼 뒤에는 `typecheck` 도 같이 돌려요.

## 구조

```
src/
  games/
    registry.ts        게임 목록과 인원, 도움말
    _shared/           게임끼리 같이 쓰는 코드 (드래그, 화면 맞춤 등)
    <게임 id>/         게임 하나: 규칙, 네트워크, 화면, 썸네일
  screens/             대기실, 게임 화면, 결과 화면
  core/                소리, 언어, 설정
  ui/                  토스트, 채팅, 도움말 같은 공용 요소
  data/                변경 로그, 번역 (i18n/ja.json)
peerserver/            로컬용 PeerJS 시그널링 서버
docs/superpowers/      게임별 설계 문서와 계획
```

규칙 로직은 화면과 떼어 두었어요. 그래서 `rules.ts` 는 브라우저 없이 테스트할 수 있어요.

## 기술

- TypeScript, Vite
- Canvas 와 SVG 로 그리고, 메모장 같은 화면은 HTML 로 만들어요
- PeerJS (WebRTC) 로 브라우저끼리 직접 연결해요
- Firebase 는 공개방 목록에만 써요
- vitest 로 테스트해요
- GitHub Pages 에 배포해요. `master` 에 올라가면 자동으로 배포돼요

## 언어

한국어와 일본어를 지원해요. 새 문구를 넣을 때는 `t()` 로 감싸고, 일본어는 `src/data/i18n/ja.json` 에 같이 적어요.

## 기여하기

새 게임을 추가하려면 `src/games/` 아래에 폴더를 만들고 `registry.ts` 에 등록해요. 과정은 `docs/superpowers/` 의 설계 문서에 남겨 두었어요. 변경 사항은 `src/data/changelog.ts` 에도 적어요. 화면에서 보이는 변경은 접속할 때 팝업으로 알려요.
