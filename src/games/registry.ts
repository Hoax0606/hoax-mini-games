/**
 * 게임 레지스트리
 *
 * 새 게임 추가 방법:
 *   1. `src/games/<game-id>/` 폴더 만들고 GameModule 구현 (3단계 에어하키 참고)
 *   2. 썸네일 SVG를 같은 폴더에 넣기
 *   3. 아래 `games` 배열에 엔트리 한 개 추가
 *
 * 끝. 다른 파일 건드릴 필요 없음.
 */

import type { GameEntry, GameMeta } from './types';
import { getLang, type Lang } from '../core/i18n';
import airHockeyThumbnail from './air-hockey/thumbnail.svg';
import battleTetrisThumbnail from './battle-tetris/thumbnail.svg';
import appleGameThumbnail from './apple-game/thumbnail.svg';
import gomokuThumbnail from './gomoku/thumbnail.svg';
import reflexThumbnail from './reflex/thumbnail.svg';
import dartsThumbnail from './darts/thumbnail.svg';
import algagiThumbnail from './algagi/thumbnail.svg';
import wordChainThumbnail from './word-chain/thumbnail.svg';
import drawQuizThumbnail from './draw-quiz/thumbnail.svg';
import fortressThumbnail from './fortress/thumbnail.svg';
import liarGameThumbnail from './liar-game/thumbnail.svg';
import ramenShopThumbnail from './ramen-shop/thumbnail.svg';
import bombWordChainThumbnail from './bomb-wordchain/thumbnail.svg';
import storyDrawThumbnail from './story-draw/thumbnail.svg';
import dodgeThumbnail from './dodge/thumbnail.svg';
import oneCardThumbnail from './onecard/thumbnail.svg';
import blueMarbleThumbnail from './blue-marble/thumbnail.svg';
import werewolfThumbnail from './werewolf/thumbnail.svg';
import avalonThumbnail from './avalon/thumbnail.svg';
import fakeArtistThumbnail from './fake-artist/thumbnail.svg';
import kordleThumbnail from './kordle/thumbnail.svg';
import callMyNameThumbnail from './call-my-name/thumbnail.svg';
import rummikubThumbnail from './rummikub/thumbnail.svg';
import codenamesThumbnail from './codenames/thumbnail.svg';
import krakenThumbnail from './kraken/thumbnail.svg';
import subwayTypingThumbnail from './subway-typing/thumbnail.svg';
import theMindThumbnail from './the-mind/thumbnail.svg';
import davinciCodeThumbnail from './davinci-code/thumbnail.svg';
import spaceCrewThumbnail from './space-crew/thumbnail.svg';
import perudoThumbnail from './perudo/thumbnail.svg';
import popUpPirateThumbnail from './pop-up-pirate/thumbnail.svg';
import indianPokerThumbnail from './indian-poker/thumbnail.svg';
import clueThumbnail from './clue/thumbnail.svg';

export const games: GameEntry[] = [
  {
    meta: {
      id: 'air-hockey',
      categories: ['순발력'],
      name: '에어하키',
      description: '퍽을 튕겨서 상대 골대에 넣어라! 먼저 정해진 점수에 도달하는 쪽이 승리.',
      help: {
        goal: '퍽을 상대 골대에 넣어 승리 점수를 먼저 채우면 이겨요.',
        steps: [
          '마우스로 내 말렛을 움직여요.',
          '퍽은 누가 치기 전까지 가운데에 멈춰 있어요.',
          '말렛으로 퍽을 밀어 상대 골대에 넣으면 1점이에요.',
          '먼저 승리 점수에 닿으면 끝나요.',
        ],
        tips: [
          '벽에 튕기는 각을 노리면 막기 어려워요.',
          '승리 점수(5·7·11점)는 방장이 정해요.',
        ],
      },
      thumbnail: airHockeyThumbnail,
      minPlayers: 2,
      maxPlayers: 2,
      roomOptions: [
        {
          key: 'winScore',
          label: '승리 점수',
          type: 'select',
          choices: [
            { value: '5', label: '짧게 · 5점' },
            { value: '7', label: '보통 · 7점' },
            { value: '11', label: '길게 · 11점' },
          ],
          defaultValue: '7',
        },
      ],
    },
    load: async () => {
      const mod = await import('./air-hockey');
      return mod.createAirHockeyGame();
    },
  },
  {
    meta: {
      id: 'battle-tetris',
      categories: ['순발력', '두뇌'],
      name: '배틀 테트리스',
      description: '떨어지는 블록으로 라인을 지우고 공격을 보내 상대를 밀어내라! 마지막까지 살아남으면 승리.',
      help: {
        goal: '블록으로 줄을 지워 공격을 보내고, 마지막까지 살아남으면 이겨요.',
        steps: [
          '떨어지는 블록을 좌우로 옮기고 회전시켜 쌓아요.',
          '가로 한 줄을 꽉 채우면 그 줄이 지워져요.',
          '여러 줄을 한 번에 지울수록 상대에게 더 많은 쓰레기 줄이 가요.',
          '블록이 천장에 닿으면 탈락이에요.',
          '마지막 한 명이 남으면 끝나요.',
        ],
        tips: [
          '공격 강도와 낙하 속도는 방장이 정해요.',
        ],
      },
      thumbnail: battleTetrisThumbnail,
      minPlayers: 2,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'garbageStrength',
          label: '공격 강도',
          type: 'select',
          choices: [
            { value: 'weak', label: '약 · 슬슬' },
            { value: 'normal', label: '보통' },
            { value: 'strong', label: '강 · 치열하게' },
          ],
          defaultValue: 'normal',
        },
        {
          key: 'speed',
          label: '낙하 속도',
          type: 'select',
          choices: [
            { value: 'slow', label: '느림' },
            { value: 'normal', label: '보통' },
            { value: 'fast', label: '빠름' },
          ],
          defaultValue: 'normal',
        },
      ],
    },
    load: async () => {
      const mod = await import('./battle-tetris');
      return mod.createBattleTetrisGame();
    },
  },
  {
    meta: {
      id: 'apple-game',
      categories: ['순발력', '두뇌'],
      name: '사과 게임',
      description: '숫자 사과를 드래그로 묶어 합이 10이 되면 터트려! 2분 안에 최대한 많이 터트리면 승리.',
      help: {
        goal: '2분 동안 합이 10이 되는 사과를 최대한 많이 터뜨리면 돼요.',
        steps: [
          '숫자 사과가 격자에 깔려 있어요.',
          '드래그로 네모를 그려 사과 여러 개를 묶어요.',
          '묶은 사과의 합이 정확히 10이면 터지고 점수가 올라가요.',
          '2분이 지나면 점수로 순위를 매겨요.',
        ],
        tips: [
          '터진 자리는 비어서 다시 채워지지 않아요.',
          '큰 숫자부터 짝을 찾으면 자리가 덜 막혀요.',
        ],
      },
      thumbnail: appleGameThumbnail,
      minPlayers: 1,
      maxPlayers: 10,
      roomOptions: [],
    },
    load: async () => {
      const mod = await import('./apple-game');
      return mod.createAppleGame();
    },
  },
  {
    meta: {
      id: 'gomoku',
      categories: ['보드게임', '두뇌'],
      name: '오목',
      description: '교차점에 돌을 놓아 가로·세로·대각선으로 정확히 5목을 먼저 완성하면 승리. 한 턴당 30초 제한.',
      help: {
        goal: '가로·세로·대각선으로 정확히 5목을 먼저 만들면 이겨요.',
        steps: [
          '번갈아 교차점에 돌을 놓아요.',
          '한 차례는 30초예요.',
          '먼저 5목을 완성하면 이겨요.',
        ],
        tips: [
          '6개 이상 늘어선 건 5목으로 안 쳐요. 정확히 5개여야 해요.',
          '판 크기(15×15·19×19)는 방장이 정해요.',
        ],
      },
      thumbnail: gomokuThumbnail,
      minPlayers: 2,
      maxPlayers: 2,
      roomOptions: [
        {
          key: 'boardSize',
          label: '보드 크기',
          type: 'select',
          choices: [
            { value: '15', label: '15 × 15 · 표준' },
            { value: '19', label: '19 × 19 · 바둑판' },
          ],
          defaultValue: '15',
        },
      ],
    },
    load: async () => {
      const mod = await import('./gomoku');
      return mod.createGomokuGame();
    },
  },
  {
    meta: {
      id: 'darts',
      categories: ['순발력'],
      name: '다트',
      description: '드래그로 조준하고 놓는 순간 날아간다! 101/201/301, Count-up, Low Count-up, Cricket.',
      help: {
        goal: '고른 모드의 목표를 먼저 달성하면 이겨요.',
        steps: [
          '드래그로 조준하고 손을 놓으면 다트가 날아가요.',
          '바깥 링은 2배, 안쪽 링은 3배 점수예요.',
          '301·201·101 은 점수를 정확히 0으로 깎으면 이겨요.',
          'Count-up 은 높은 점수, Low Count-up 은 낮은 점수가 이겨요.',
          'Cricket 은 정해진 숫자를 막고 점수를 내는 모드예요.',
        ],
        tips: [
          '0보다 더 깎이면 그 차례는 무효예요.',
          'X01 하드 모드에서는 더블로 0을 맞춰야 끝나요.',
        ],
      },
      thumbnail: dartsThumbnail,
      minPlayers: 1,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'mode',
          label: '모드',
          type: 'select',
          choices: [
            { value: '301', label: '301' },
            { value: '201', label: '201' },
            { value: '101', label: '101' },
            { value: 'countup', label: 'Count-up · 높은 점수 승' },
            { value: 'low-countup', label: 'Low Count-up · 낮은 점수 승' },
            { value: 'cricket', label: 'Cricket' },
          ],
          defaultValue: '301',
        },
        {
          key: 'x01Variant',
          label: 'X01 난이도',
          type: 'select',
          choices: [
            { value: 'normal', label: 'Normal · 0 맞추면 승' },
            { value: 'hard', label: 'Hard · Double 로 0 맞춰야 승' },
          ],
          defaultValue: 'normal',
        },
      ],
    },
    load: async () => {
      const mod = await import('./darts');
      return mod.createDartsGame();
    },
  },
  {
    meta: {
      id: 'reflex',
      categories: ['순발력'],
      name: '반응속도',
      description: '빨강이 초록으로 바뀌는 순간을 가장 빨리 잡아라! 5라운드 평균으로 승부.',
      help: {
        goal: '빨강이 초록으로 바뀌는 순간을 가장 빨리 누르면 돼요.',
        steps: [
          '화면이 빨간색일 때는 기다려요.',
          '초록으로 바뀌는 순간 클릭해요.',
          '5라운드를 반복해요.',
          '평균 반응속도로 순위를 매겨요.',
        ],
        tips: [
          '초록이 되기 전에 누르면 그 라운드는 1000ms로 기록돼요.',
        ],
      },
      thumbnail: reflexThumbnail,
      minPlayers: 1,
      maxPlayers: 10,
      roomOptions: [],
    },
    load: async () => {
      const mod = await import('./reflex');
      return mod.createReflexGame();
    },
  },
  {
    meta: {
      id: 'algagi',
      categories: ['보드게임', '순발력'],
      name: '알까기',
      description: '자기 알을 드래그해서 튕겨라! 상대 알을 모두 판 밖으로 떨어뜨리는 사람이 승리.',
      help: {
        goal: '상대 알을 모두 판 밖으로 떨어뜨리면 이겨요.',
        steps: [
          '내 알을 드래그해서 당겼다 놓으면 그 방향으로 튕겨 나가요.',
          '많이 당길수록 세게 날아가요.',
          '번갈아 한 번씩 쳐요.',
          '판 밖으로 나간 알은 사라져요.',
          '내 알이 다 떨어지면 탈락이에요.',
        ],
        tips: [
          '부딪혀서 내 알이 밀려 나가도 그대로 빠져요.',
        ],
      },
      thumbnail: algagiThumbnail,
      minPlayers: 2,
      maxPlayers: 4,
      roomOptions: [],
    },
    load: async () => {
      const mod = await import('./algagi');
      return mod.createAlgagiGame();
    },
  },
  {
    meta: {
      id: 'word-chain',
      // 한국어 사전으로 끝말을 잇는 게임이라 번역으로는 안 된다
      langs: ['ko'],
      categories: ['단어'],
      name: '끝말잇기',
      description: '이전 단어의 마지막 글자로 시작하는 단어를 입력! 제한 시간 안에 못 내면 탈락. 최후 1인 승.',
      help: {
        goal: '제한 시간 안에 단어를 못 내면 탈락, 마지막 한 명이 이겨요.',
        steps: [
          '앞 사람 단어의 마지막 글자로 시작하는 단어를 쳐요.',
          '한 차례는 30초로 시작해요.',
          '이미 나온 단어는 다시 못 써요.',
          '시간이 다 되거나 못 내면 탈락이에요.',
        ],
        tips: [
          '국어사전에 있는 단어만 돼요.',
          '단어가 10개 쌓일 때마다 제한 시간이 5초씩 줄어요. (최소 15초)',
        ],
      },
      thumbnail: wordChainThumbnail,
      minPlayers: 2,
      maxPlayers: 10,
      roomOptions: [],
    },
    load: async () => {
      const mod = await import('./word-chain');
      return mod.createWordChainGame();
    },
  },
  {
    meta: {
      id: 'draw-quiz',
      categories: ['그림', '단어'],
      name: '그림 퀴즈',
      description: '돌아가며 제시어를 그리고, 나머지는 정답 칸에 써서 맞혀라! 가장 먼저 맞힌 사람이 1점.',
      help: {
        goal: '남이 그리는 그림을 보고 제시어를 먼저 맞히면 점수를 얻어요.',
        steps: [
          '돌아가며 한 명이 제시어를 그려요.',
          '나머지는 화면 아래 정답 칸에 답을 써요. 채팅은 정답으로 안 쳐요.',
          '가장 먼저 맞힌 한 사람만 1점을 얻고 그 라운드는 바로 끝나요.',
          '정해진 라운드가 끝나면 맞힌 개수로 순위를 매겨요.',
        ],
        tips: [
          '제시어는 그리는 사람에게만 보여요.',
        ],
      },
      thumbnail: drawQuizThumbnail,
      minPlayers: 3,
      maxPlayers: 10,
      roomOptions: [],
    },
    load: async () => {
      const mod = await import('./draw-quiz');
      return mod.createDrawQuizGame();
    },
  },
  {
    meta: {
      id: 'fortress',
      categories: ['순발력', '두뇌'],
      name: '포트리스',
      description: '각도와 세기를 조준해 포탄 발사! 바람을 읽고 지형을 무너뜨려 상대 포대를 맞혀라. 최후 생존 승리.',
      help: {
        goal: '포탄으로 상대 포대를 모두 부수고 마지막까지 살아남으면 이겨요.',
        steps: [
          '내 차례에 각도와 세기를 정해 포탄을 쏴요.',
          '바람이 포탄을 밀어내니 방향과 세기를 같이 봐요.',
          '포탄이 터지면 지형이 깎여요.',
          '상대 포대를 맞혀 체력을 깎아요.',
          '포대가 다 부서진 사람은 탈락이에요.',
        ],
        tips: [
          '1인당 포대 수(1~3개)와 무기 구성은 방장이 정해요.',
          '지형을 파서 상대 발밑을 무너뜨리는 것도 방법이에요.',
        ],
      },
      thumbnail: fortressThumbnail,
      minPlayers: 2,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'fortsPerPlayer',
          label: '1인당 포대 수',
          type: 'select',
          choices: [
            { value: '1', label: '1개' },
            { value: '2', label: '2개' },
            { value: '3', label: '3개' },
          ],
          defaultValue: '1',
        },
        {
          key: 'weaponMode',
          label: '무기',
          type: 'select',
          choices: [
            { value: 'random', label: '랜덤 (특수 3종 무작위 배분)' },
            { value: 'all', label: '전체 (모든 무기 사용)' },
          ],
          defaultValue: 'random',
        },
      ],
    },
    load: async () => {
      const mod = await import('./fortress');
      return mod.createFortressGame();
    },
  },
  {
    meta: {
      id: 'liar-game',
      categories: ['추리'],
      name: '라이어 게임',
      description: '한 명은 제시어를 모르는 라이어! 돌아가며 제시어를 설명하고, 누가 라이어인지 투표로 찾아라. 5라운드 누적 점수 승부.',
      help: {
        goal: '시민은 라이어를 찾아내고, 라이어는 안 들키면 이겨요.',
        steps: [
          '한 명만 제시어를 모르는 라이어가 돼요.',
          '돌아가며 제시어를 한 줄로 설명해요.',
          '두 바퀴 돌고 나면 누가 라이어인지 투표해요.',
          '라이어를 맞히면 시민 승리, 못 맞히면 라이어 승리예요.',
          '5라운드 누적 점수로 최종 순위를 매겨요.',
        ],
        tips: [
          '너무 정확히 설명하면 라이어가 따라 하기 쉬워져요.',
          '바보 모드에서는 라이어도 자기가 라이어인 줄 몰라요.',
        ],
      },
      thumbnail: liarGameThumbnail,
      minPlayers: 3,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'mode',
          label: '모드',
          type: 'select',
          choices: [
            { value: 'normal', label: '일반 (라이어는 제시어만 모름)' },
            { value: 'fool', label: '바보 (라이어도 자기가 라이어인 줄 모름)' },
          ],
          defaultValue: 'normal',
        },
      ],
    },
    load: async () => {
      const mod = await import('./liar-game');
      return mod.createLiarGame();
    },
  },
  {
    meta: {
      id: 'story-draw',
      categories: ['그림'],
      name: '스토리텔링',
      description: '각자 제시어로 그림을 그리고, 직전 그림을 이어받아 계속 그린다! 모두가 동시에 그려서 쉬는 사람 없음. 마지막에 이야기가 어떻게 변했는지 슬라이드쇼로 감상 (승패 없음).',
      help: {
        goal: '승패 없이, 이야기가 어떻게 변했는지 마지막에 다 같이 봐요.',
        steps: [
          '모두 동시에 각자 제시어로 그림을 그려요.',
          '다음 컷부터는 옆 사람 그림을 이어받아 계속 그려요.',
          '정해진 바퀴를 다 돌면 끝나요.',
          '마지막에 이야기가 어떻게 흘러갔는지 슬라이드쇼로 봐요.',
        ],
        tips: [
          '쉬는 사람이 없어요. 전원이 동시에 그려요.',
          '컷당 시간과 바퀴 수는 방장이 정해요.',
        ],
      },
      thumbnail: storyDrawThumbnail,
      minPlayers: 3,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'storyLength',
          label: '이야기 길이',
          type: 'select',
          choices: [
            { value: 'short', label: '짧게 (1바퀴)' },
            { value: 'long', label: '길게 (2바퀴)' },
          ],
          defaultValue: 'short',
        },
        {
          key: 'drawSeconds',
          label: '컷당 시간',
          type: 'select',
          choices: [
            { value: '120', label: '120초' },
            { value: '180', label: '180초' },
          ],
          defaultValue: '120',
        },
      ],
    },
    load: async () => {
      const mod = await import('./story-draw');
      return mod.createStoryDrawGame();
    },
  },
  {
    meta: {
      id: 'ramen-shop',
      categories: ['순발력', '두뇌'],
      name: '라면가게',
      description: '냄비를 골라 끓이고, 다 끓은 순간 주문대로 재료를 올려 손님에게! 영업시간 매출 1등 또는 목표액 먼저 달성으로 승부.',
      help: {
        goal: '영업시간 매출 1등, 또는 목표액을 먼저 찍으면 이겨요. (방장이 고른 방식에 따라 달라요)',
        steps: [
          '빈 냄비를 누르면 바로 라면이 끓기 시작해요.',
          '냄비를 누르면 그 냄비가 골라진 채로 계속 유지돼요.',
          '다 끓으면 재료를 눌러 고른 냄비에 담아요. (다시 누르면 빼요)',
          '주문이 맞는 손님은 초록 테두리가 떠요. 그 손님을 눌러 내주세요.',
        ],
        tips: [
          '다 끓은 직후 「지금이에요!」 구간에 내야 제값을 받아요.',
          '그 구간을 놓치면 면이 퍼져서 값이 깎이고, 더 두면 타서 못 팔아요.',
          '손님 인내심이 많이 남았을 때 낼수록 팁이 올라가요.',
          '매출로 냄비·화력·좌석을 올릴 수 있어요.',
        ],
      },
      thumbnail: ramenShopThumbnail,
      minPlayers: 1,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'mode',
          label: '승부 방식',
          type: 'select',
          choices: [
            { value: 'time', label: '영업시간 · 매출 1등' },
            { value: 'goal', label: '목표액 · 먼저 달성' },
          ],
          defaultValue: 'time',
        },
        {
          key: 'duration',
          label: '영업시간',
          type: 'select',
          dependsOn: 'mode',
          choices: [
            { value: '120', label: '짧게 · 2분', when: 'time' },
            { value: '180', label: '보통 · 3분', when: 'time' },
            { value: '240', label: '길게 · 4분', when: 'time' },
          ],
          defaultValue: '180',
        },
        {
          key: 'target',
          label: '목표 금액',
          type: 'select',
          dependsOn: 'mode',
          choices: [
            { value: '30000', label: '짧게 · 3만원', when: 'goal' },
            { value: '50000', label: '보통 · 5만원', when: 'goal' },
            { value: '80000', label: '길게 · 8만원', when: 'goal' },
          ],
          defaultValue: '50000',
        },
      ],
    },
    load: async () => {
      const mod = await import('./ramen-shop');
      return mod.createRamenShopGame();
    },
  },
  {
    meta: {
      id: 'bomb-wordchain',
      // 끝말잇기와 같은 이유
      langs: ['ko'],
      categories: ['단어', '순발력'],
      name: '폭탄 끝말잇기',
      description: '숨겨진 폭탄이 30초~3분 사이 언제 터질지 몰라요! 랜덤으로 시작해 끝말잇기로 폭탄을 넘기고, 터질 때 들고 있는 사람이 패배.',
      help: {
        goal: '폭탄이 터질 때 들고 있으면 져요.',
        steps: [
          '폭탄을 든 사람이 끝말잇기로 단어를 쳐요.',
          '단어를 내면 폭탄이 다음 사람에게 넘어가요.',
          '폭탄은 30초에서 3분 사이 언제 터질지 몰라요.',
          '터질 때 들고 있던 사람이 패배예요.',
        ],
        tips: [
          '남은 시간은 안 보여요. 빨리 넘기는 게 안전해요.',
          '시작하는 사람은 무작위로 정해져요.',
        ],
      },
      thumbnail: bombWordChainThumbnail,
      minPlayers: 2,
      maxPlayers: 10,
      roomOptions: [],
    },
    load: async () => {
      const mod = await import('./bomb-wordchain');
      return mod.createBombWordChainGame();
    },
  },
  {
    meta: {
      id: 'dodge',
      categories: ['순발력'],
      name: '똥 피하기',
      description: '위에서 쏟아지는 💩를 피해라! 좌우로 움직이고 Space로 짧게 대시(쿨다운). 오래 버틸수록 고순위, 마지막 생존자 승. 낙하 패턴은 전원 동일(공정) 또는 각자 랜덤 선택.',
      help: {
        goal: '위에서 쏟아지는 걸 피해 오래 버티면 돼요. 마지막 생존자가 이겨요.',
        steps: [
          '좌우 방향키로 움직여요.',
          'Space 로 짧게 대시할 수 있어요. 쓰면 잠깐 쿨다운이 생겨요.',
          '맞으면 탈락이에요.',
          '⭐을 먹으면 살아 있는 상대 한 명에게 왕똥이 떨어져요.',
          '내 머리 위에 경고가 뜨면 1초 안에 비켜요.',
          '오래 버틸수록 높은 순위예요.',
        ],
        tips: [
          '낙하 패턴은 전원 동일(공정)과 각자 랜덤 중에 방장이 골라요.',
        ],
      },
      thumbnail: dodgeThumbnail,
      minPlayers: 1,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'pattern',
          label: '낙하 패턴',
          type: 'select',
          choices: [
            { value: 'same', label: '동일 (전원 같은 패턴·공정)' },
            { value: 'random', label: '랜덤 (각자 다른 패턴)' },
          ],
          defaultValue: 'same',
        },
        {
          key: 'items',
          label: '공격 아이템',
          type: 'select',
          choices: [
            { value: 'on', label: '켜기' },
            { value: 'off', label: '끄기' },
          ],
          defaultValue: 'on',
        },
      ],
    },
    load: async () => {
      const mod = await import('./dodge');
      return mod.createDodgeGame();
    },
  },
  {
    meta: {
      id: 'onecard',
      categories: ['보드게임'],
      name: '원카드',
      description: '색·숫자·기호를 맞춰 카드를 내고, 건너뛰기·방향바꾸기·+2·색바꾸기로 서로 방해! 손패를 먼저 다 비우면 순위 확정, 최후 1명이 꼴등.',
      help: {
        goal: '손패를 먼저 다 내면 순위가 확정돼요. 마지막 한 명이 꼴등이에요.',
        steps: [
          '바닥 카드와 색이나 숫자가 같은 카드를 내요.',
          '낼 카드가 없으면 더미에서 한 장 가져와요.',
          '기호 카드로 상대를 방해해요. 건너뛰기, 방향 바꾸기, +2, 색 바꾸기.',
          '손패를 다 비우면 그 자리에서 순위가 정해져요.',
        ],
        tips: [
          '+2 를 맞으면 두 장을 받고 차례도 넘어가요.',
          '색 바꾸기는 어떤 카드 위에든 낼 수 있어요.',
          '기권하면 카드가 적어도 끝까지 버틴 사람보다 순위가 낮아요.',
        ],
      },
      thumbnail: oneCardThumbnail,
      minPlayers: 2,
      maxPlayers: 8,
      roomOptions: [],
    },
    load: async () => {
      const mod = await import('./onecard');
      return mod.createOneCardGame();
    },
  },
  {
    meta: {
      id: 'blue-marble',
      categories: ['보드게임', '두뇌'],
      name: '브루마블',
      description: '주사위를 굴려 세계를 돌며 도시를 사고 건물을 지어요. 별장·2층집·아파트를 골라 짓고, 3개 다 지으면 랜드마크까지! 섬은 인수 불가, 여러 개일수록 통행료가 오르죠. 통행료로 상대를 파산시키면 승리.',
      help: {
        goal: '통행료로 상대를 파산시키면 이겨요.',
        steps: [
          '주사위를 굴려 세계를 돌아요.',
          '도착한 도시를 살 수 있어요.',
          '내 도시에는 별장·2층집·아파트를 지어요.',
          '건물 셋을 다 지으면 랜드마크를 세울 수 있어요.',
          '남의 도시에 멈추면 통행료를 내요.',
        ],
        tips: [
          '도시를 여러 개 가질수록 통행료가 올라가요.',
          '섬은 인수할 수 없어요.',
          '통행료를 못 내면 파산이에요.',
        ],
      },
      thumbnail: blueMarbleThumbnail,
      minPlayers: 2,
      maxPlayers: 4,
      roomOptions: [],
    },
    load: async () => {
      const mod = await import('./blue-marble');
      return mod.createBlueMarbleGame();
    },
  },
  {
    meta: {
      id: 'werewolf',
      categories: ['추리'],
      name: '한밤의 늑대인간',
      description: '단 한 번의 밤과 낮으로 끝나는 빠른 추리 게임! 밤에 예언자·강도·말썽쟁이가 몰래 움직여 역할 카드가 뒤바뀌어요. 낮 토론으로 늑대를 추리하고 투표로 처형 — 처형자 중 늑대가 있으면 시민 승, 없으면 늑대 승.',
      help: {
        goal: '시민은 늑대를 처형하면 이기고, 늑대는 안 걸리면 이겨요.',
        steps: [
          '역할 카드를 한 장씩 받아요.',
          '밤에 예언자·강도·말썽쟁이가 차례로 몰래 움직여요.',
          '낮이 되면 다 같이 토론해요.',
          '토론이 끝나면 한 명을 지목해 투표해요.',
          '처형된 사람 중 늑대가 있으면 시민 승리, 없으면 늑대 승리예요.',
        ],
        tips: [
          '밤에 역할이 뒤바뀌기도 해요. 내가 받은 카드가 지금 내 역할이 아닐 수 있어요.',
          '토론 중에 모두가 바로 투표를 누르면 곧장 투표로 넘어가요.',
          '직업 구성과 토론 시간은 방장이 정해요.',
        ],
      },
      thumbnail: werewolfThumbnail,
      minPlayers: 3,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'mode',
          label: '직업 구성',
          type: 'select',
          choices: [
            { value: 'normal', label: '일반 · 인원별 공식 조합' },
            { value: 'free', label: '랜덤 · 방장이 직접 선택' },
          ],
          defaultValue: 'normal',
        },
        {
          key: 'discuss',
          label: '토론 시간',
          type: 'select',
          choices: [
            { value: '120', label: '짧게 · 2분' },
            { value: '180', label: '보통 · 3분' },
            { value: '300', label: '길게 · 5분' },
          ],
          defaultValue: '180',
        },
      ],
    },
    load: async () => {
      const mod = await import('./werewolf');
      return mod.createWerewolfGame();
    },
  },
  {
    meta: {
      id: 'avalon',
      categories: ['추리', '두뇌'],
      name: '아발론',
      description: '아서왕 전설의 선/악 사회추리! 5라운드 원정에서 리더가 원정대를 뽑고 전원이 찬반 투표해요. 원정대는 성공/실패 카드를 비밀로 내고, 선은 3원정 성공을, 악은 3원정 실패나 멀린 암살을 노려요. 멀린·퍼시발·암살자·모르가나가 얽힌 심리전.',
      help: {
        goal: '선은 원정 3번을 성공시키면 이기고, 악은 3번 실패시키거나 멀린을 암살하면 이겨요.',
        steps: [
          '선과 악으로 나뉘어 역할을 받아요.',
          '리더가 이번 원정에 갈 사람을 뽑아요.',
          '전원이 그 원정대에 찬성·반대를 투표해요.',
          '통과하면 원정대원이 성공·실패 카드를 비밀로 내요.',
          '실패 카드가 한 장이라도 나오면 그 원정은 실패예요.',
        ],
        tips: [
          '멀린은 악이 누군지 알지만, 들키면 암살당해 집니다.',
          '퍼시발은 멀린을 알고, 모르가나가 멀린인 척 섞여 있어요.',
          '원정대 토론 시간은 방장이 정해요.',
        ],
      },
      thumbnail: avalonThumbnail,
      minPlayers: 5,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'discuss',
          label: '원정대 토론 시간',
          type: 'select',
          choices: [
            { value: '60', label: '짧게 · 1분' },
            { value: '90', label: '보통 · 1분 30초' },
            { value: '150', label: '길게 · 2분 30초' },
          ],
          defaultValue: '90',
        },
      ],
    },
    load: async () => {
      const mod = await import('./avalon');
      return mod.createAvalonGame();
    },
  },
  {
    meta: {
      id: 'fake-artist',
      categories: ['추리', '그림'],
      name: '가짜 화가',
      description: '한 명은 제시어를 모르는 가짜 화가! 순서대로 각자 정해진 색으로 한 획씩 이어 그려요. 다 그리면 누가 가짜인지 투표 — 잡히면 시민 승, 단 가짜가 제시어를 맞히면 역전승. 5라운드 누적 점수 승부.',
      help: {
        goal: '시민은 가짜 화가를 찾아내고, 가짜는 안 들키거나 제시어를 맞히면 이겨요.',
        steps: [
          '한 명만 제시어를 모르는 가짜 화가가 돼요.',
          '각자 정해진 색으로 순서대로 한 획씩 이어 그려요.',
          '정해진 바퀴를 다 그리면 누가 가짜인지 투표해요.',
          '가짜를 맞히면 시민 승리예요.',
          '들킨 가짜가 제시어를 맞히면 역전승이에요.',
        ],
        tips: [
          '너무 잘 그리면 가짜가 따라 그리기 쉬워져요.',
          '5라운드 누적 점수로 최종 순위를 매겨요.',
        ],
      },
      thumbnail: fakeArtistThumbnail,
      minPlayers: 4,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'laps',
          label: '그리는 바퀴 수',
          type: 'select',
          choices: [
            { value: '1', label: '1바퀴 (빠르게)' },
            { value: '2', label: '2바퀴 (기본)' },
            { value: '3', label: '3바퀴 (그림 풍부)' },
          ],
          defaultValue: '2',
        },
      ],
    },
    load: async () => {
      const mod = await import('./fake-artist');
      return mod.createFakeArtistGame();
    },
  },
  {
    meta: {
      id: 'kordle',
      // 한글 자모를 맞히는 게임이다
      langs: ['ko'],
      categories: ['단어', '두뇌'],
      name: '꼬들',
      description: '한국어 워들! 단어를 자모로 풀어쓴 칸을 6번 안에 맞혀요. 초록은 자리까지 정답, 노랑은 자리만 틀림. 혼자서는 랜덤 문제, 여럿이면 돌아가며 문제를 내고 시도 횟수와 시간으로 점수를 겨뤄요.',
      help: {
        goal: '자모로 풀어쓴 단어를 여섯 번 안에 맞히면 돼요.',
        steps: [
          '칸에 자모를 직접 쳐서 단어를 채워요.',
          'Enter 로 제출하면 칸마다 색이 떠요.',
          '초록은 자리까지 맞고, 노랑은 글자는 있지만 자리가 틀려요.',
          '여섯 번 안에 맞히면 성공이에요.',
          '여럿이면 돌아가며 문제를 내고 시도 횟수와 시간으로 겨뤄요.',
        ],
        tips: [
          '칸 수(6칸·12칸)와 라운드 수는 방장이 정해요.',
          '문제를 낸 사람은 남들이 푸는 걸 지켜볼 수 있어요.',
        ],
      },
      thumbnail: kordleThumbnail,
      minPlayers: 1,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'len',
          label: '칸 수 (자모)',
          type: 'select',
          choices: [
            { value: '6', label: '6칸 (기본)' },
            { value: '12', label: '12칸 (어려움)' },
          ],
          defaultValue: '6',
        },
        {
          key: 'rounds',
          label: '라운드 수',
          type: 'select',
          choices: [
            { value: '3', label: '3라운드' },
            { value: '5', label: '5라운드' },
            { value: '10', label: '10라운드' },
            { value: '0', label: '무제한 (방장이 끝내기)' },
          ],
          defaultValue: '5',
        },
      ],
    },
    load: async () => {
      const mod = await import('./kordle');
      return mod.createKordle();
    },
  },
  {
    meta: {
      id: 'call-my-name',
      categories: ['단어', '순발력'],
      name: '양세찬 게임',
      description: '내 이마에 붙은 단어만 나만 못 봐요! 내 차례에 질문 하나를 던지면 모두가 한 번씩 대답해줘요. 그걸 보고 정답을 말하거나 다음 사람에게 넘기면 돼요.',
      help: {
        goal: '내 이마에 붙은 단어를 알아맞히면 돼요.',
        steps: [
          '나만 못 보는 단어가 내 이마에 붙어요.',
          '내 차례에 질문을 하나 던져요.',
          '모두가 그 질문에 한 번씩 대답해줘요.',
          '대답을 보고 정답을 말하거나 다음 사람에게 넘겨요.',
          '맞히면 성공이에요.',
        ],
        tips: [
          '예·아니오로 답할 질문부터 던지면 범위를 좁히기 좋아요.',
          '주제와 대답 시간은 방장이 정해요.',
        ],
      },
      thumbnail: callMyNameThumbnail,
      minPlayers: 2,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'theme',
          label: '주제',
          type: 'select',
          choices: [
            { value: 'random', label: '랜덤' },
            { value: 'food', label: '음식' },
            { value: 'animal', label: '동물' },
            { value: 'thing', label: '사물' },
            { value: 'place', label: '장소/나라' },
            { value: 'job', label: '직업/스포츠' },
            { value: 'person', label: '인물' },
          ],
          defaultValue: 'random',
        },
        {
          key: 'answerLimit',
          label: '대답 시간',
          type: 'select',
          choices: [
            { value: '20', label: '20초' },
            { value: '30', label: '30초' },
            { value: '45', label: '45초' },
            { value: '0', label: '제한 없음' },
          ],
          defaultValue: '30',
        },
      ],
    },
    load: async () => {
      const mod = await import('./call-my-name');
      return mod.createCallMyName();
    },
  },
  {
    meta: {
      id: 'codenames',
      categories: ['단어', '추리', '두뇌'],
      name: '코드네임',
      description: '두 팀으로 나뉘어 단어 25장에서 우리 팀 카드를 찾아요. 스파이마스터만 정답을 보고 힌트는 단어 하나! 암살자를 찍으면 그 자리에서 패배예요.',
      help: {
        goal: '우리 팀 단어 카드를 상대보다 먼저 다 찾으면 이겨요.',
        steps: [
          '두 팀으로 나뉘고, 각 팀의 첫 사람이 스파이마스터가 돼요.',
          '스파이마스터만 25장의 색을 봐요. 나머지는 단어만 보여요.',
          '스파이마스터가 단어 하나와 숫자로 힌트를 줘요. 예: 과일 3',
          '팀원들이 숫자+1 장까지 카드를 찍어요. 우리 팀 색이면 계속 찍을 수 있어요.',
          '행인이나 상대 팀 카드를 찍으면 턴이 넘어가요.',
          '애매하면 넘기기로 남은 기회를 포기해도 돼요.',
        ],
        tips: [
          '판에 있는 단어는 힌트로 못 써요. 포함된 말도 안 돼요.',
          '암살자 카드를 찍으면 그 자리에서 우리 팀이 집니다.',
          '선공 팀은 9장, 후공 팀은 8장이에요. 선공은 매판 무작위예요.',
        ],
      },
      thumbnail: codenamesThumbnail,
      minPlayers: 4,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'turnLimit',
          label: '턴 제한 시간',
          type: 'select',
          choices: [
            { value: '60', label: '60초' },
            { value: '90', label: '90초' },
            { value: '0', label: '제한 없음' },
          ],
          defaultValue: '90',
        },
      ],
    },
    load: async () => {
      const mod = await import('./codenames');
      return mod.createCodenames();
    },
  },
  {
    meta: {
      id: 'kraken',
      categories: ['보드게임', '추리'],
      name: '노 터치 크라켄',
      description: '탐험대와 해적으로 갈려 서로의 카드를 뒤집어요. 보물을 다 찾으면 탐험대 승, 크라켄이 깨어나거나 4라운드를 버티면 해적 승. 내 패도 섞여 있어서 입으로 속이는 게 전부예요.',
      help: {
        goal: '탐험대는 보물을 전부 찾으면 이기고, 해적은 크라켄이 나오거나 4라운드를 버티면 이겨요.',
        steps: [
          '시작할 때 몰래 탐험대나 해적이 돼요. 해적이 몇 명인지는 아무도 몰라요.',
          '각자 카드 5장을 받고 보물이 몇 장인지 보지만, 어느 카드가 보물인지는 본인도 몰라요.',
          '채팅으로 내 패를 말해요. 거짓말해도 됩니다.',
          '차례인 사람이 남의 카드를 한 장 골라 뒤집어요. 내 카드는 못 뒤집어요.',
          '뒤집힌 카드의 주인이 다음 차례가 돼요.',
          '인원수만큼 뒤집으면 라운드 끝. 남은 카드를 모아 다시 나눠요 (5장 → 4 → 3 → 2).',
        ],
        tips: [
          '보물은 인원수만큼, 크라켄은 딱 1장 있어요.',
          '크라켄이 나오면 그 자리에서 해적 승리예요.',
          '공개된 카드는 판에서 빠져요. 되돌아오지 않아요.',
        ],
      },
      thumbnail: krakenThumbnail,
      minPlayers: 3,
      maxPlayers: 6,
      roomOptions: [
        {
          key: 'turnLimit',
          label: '턴 제한 시간',
          type: 'select',
          choices: [
            { value: '60', label: '60초' },
            { value: '120', label: '120초' },
            { value: '0', label: '제한 없음' },
          ],
          defaultValue: '60',
        },
      ],
    },
    load: async () => {
      const mod = await import('./kraken');
      return mod.createKraken();
    },
  },
  {
    meta: {
      id: 'rummikub',
      categories: ['보드게임', '두뇌'],
      name: '루미큐브',
      description: '숫자 타일로 같은 숫자 모음·같은 색 연속을 만들어 격자판에 내요. 남이 깔아둔 조합도 쪼개고 붙여 내 타일을 끼울 수 있어요!',
      help: {
        goal: '손패를 먼저 다 내려놓으면 이겨요.',
        steps: [
          '타일 14장으로 시작해요.',
          '조합은 두 가지뿐이에요. 같은 숫자 다른 색 3~4장, 또는 같은 색 연속 숫자 3장 이상.',
          '판은 격자예요. 아무 칸에나 놓을 수 있고, 가로로 딱 붙은 타일끼리가 한 조합이 돼요. 한 칸만 띄면 다른 조합이에요.',
          '첫 등록은 내 타일만으로 30점을 넘겨야 해요. 그 전에는 바닥을 못 건드려요.',
          '첫 등록을 마치면 남이 깔아둔 조합도 쪼개고 붙여서 내 타일을 끼울 수 있어요.',
          '낼 게 없으면 한 장 가져오기로 턴을 넘겨요.',
          '턴을 끝낼 때 바닥의 모든 조합이 올바르면 확정돼요.',
        ],
        tips: [
          '타일을 끌어서 옮겨요. 꾹 누른 채 옆으로 쓸면 연속된 타일이 한꺼번에 골라져요.',
          '이미 깔린 조합 가운데에 떨어뜨리면 그 줄이 옆으로 밀리면서 끼워져요.',
          '초록은 완성된 조합, 주황 점선은 아직 세 장이 안 된 묶음, 빨강은 안 맞는 묶음이에요.',
          '내 판도 격자라서, 기다리는 동안 마음대로 늘어놓고 조합을 맞춰볼 수 있어요.',
          '조커는 아무 타일로나 쓸 수 있지만, 손에 남으면 벌점 30점이에요.',
        ],
      },
      thumbnail: rummikubThumbnail,
      minPlayers: 2,
      maxPlayers: 4,
      roomOptions: [
        {
          key: 'turnLimit',
          label: '턴 제한 시간',
          type: 'select',
          choices: [
            { value: '60', label: '60초' },
            { value: '90', label: '90초' },
            { value: '0', label: '제한 없음' },
          ],
          defaultValue: '60',
        },
      ],
    },
    load: async () => {
      const mod = await import('./rummikub');
      return mod.createRummikub();
    },
  },
  {
    meta: {
      id: 'space-crew',
      categories: ['보드게임', '두뇌'],
      noChatInGame: true, // 손패 얘기를 못 하는 게 규칙의 핵심 — 채팅이 열려 있으면 게임이 안 된다
      name: '스페이스 크루',
      description: '다 같이 이기거나 다 같이 지는 협동 카드 게임. 각자 맡은 카드를 따내야 하는데 손패 얘기는 못 해요. 판당 딱 한 번의 통신으로 뜻을 맞춥니다.',
      help: {
        goal: '다 같이 이기거나 다 같이 지는 협동 게임이에요. 맡은 카드를 전부 따내면 성공이에요.',
        steps: [
          '카드를 나눠 갖고, 누가 어떤 카드를 따낼지 임무를 받아요.',
          '돌아가며 카드를 한 장씩 내요.',
          '맨 처음 낸 색을 따라 내야 해요. 그 색이 없을 때만 아무 카드나 내요.',
          '가장 센 카드를 낸 사람이 그 판을 가져가요. 로켓은 다른 색을 다 이겨요.',
          '임무로 받은 카드를 맡은 사람이 가져가야 성공이에요.',
        ],
        tips: [
          '손패 얘기를 할 수 없어요. 그래서 게임 중에는 채팅이 막혀요.',
          '판당 딱 한 번, 카드 한 장을 드러내 뜻을 전할 수 있어요.',
          '한 명이라도 임무에 실패하면 다 같이 실패예요.',
        ],
      },
      thumbnail: spaceCrewThumbnail,
      minPlayers: 3,
      maxPlayers: 5,
      roomOptions: [
        {
          key: 'start',
          label: '시작',
          type: 'select',
          choices: [
            { value: 'resume', label: '이어하기' },
            { value: 'new', label: '미션 1부터' },
          ],
          defaultValue: 'resume',
        },
      ],
    },
    load: async () => {
      const mod = await import('./space-crew');
      return mod.createSpaceCrew();
    },
  },
  {
    meta: {
      id: 'davinci-code',
      categories: ['보드게임', '추리', '두뇌'],
      name: '다빈치 코드',
      description: '숫자 타일을 가리고 오름차순으로 놓은 뒤, 상대 타일의 숫자를 찍어 맞혀요. 틀리면 내 타일이 공개돼요. 전부 공개되면 탈락, 마지막 한 명이 승리!',
      help: {
        goal: '상대 타일을 모두 맞혀서 공개시키면 이겨요.',
        steps: [
          '숫자 타일을 가린 채 작은 수부터 큰 수 순서로 늘어놔요.',
          '내 차례에 한 장 뽑아 순서에 맞는 자리에 넣어요.',
          '상대 타일 하나를 골라 숫자를 말해요.',
          '맞히면 그 타일이 공개되고 한 번 더 찍을 수 있어요.',
          '틀리면 방금 뽑은 내 타일이 공개돼요.',
        ],
        tips: [
          '조커는 아무 자리에나 넣을 수 있어요.',
          '타일이 전부 공개되면 탈락이고, 마지막 한 명이 이겨요.',
        ],
      },
      thumbnail: davinciCodeThumbnail,
      minPlayers: 2,
      maxPlayers: 4,
      roomOptions: [
        {
          key: 'turnLimit',
          label: '제한 시간',
          type: 'select',
          choices: [
            { value: '0', label: '없음' },
            { value: '30', label: '30초' },
            { value: '60', label: '60초' },
          ],
          defaultValue: '0',
        },
      ],
    },
    load: async () => {
      const mod = await import('./davinci-code');
      return mod.createDavinciCode();
    },
  },
  {
    meta: {
      id: 'the-mind',
      categories: ['보드게임', '두뇌'],
      noChatInGame: true, // 말 없이 하는 게 규칙의 전부 — 채팅이 열려 있으면 게임이 안 된다
      name: '더 마인드',
      description: '1~100 카드를 나눠 갖고 말 한 마디 없이 작은 숫자부터 순서대로 내요. 다 같이 이기거나 다 같이 지는 협동 게임. 눈치와 침묵이 전부예요.',
      help: {
        goal: '말 한 마디 없이 작은 숫자부터 순서대로 내면 돼요. 다 같이 이기거나 다 같이 져요.',
        steps: [
          '1~100 카드를 레벨 수만큼 나눠 가져요.',
          '신호 없이 각자 눈치로 작은 숫자부터 차례로 내요.',
          '더 작은 카드가 남아 있는데 누가 먼저 내면 생명이 하나 줄어요.',
          '레벨을 넘기면 카드를 한 장씩 더 받아요.',
          '목표 레벨까지 가면 다 같이 승리예요.',
        ],
        tips: [
          '말이나 신호를 쓰면 안 돼요. 그래서 게임 중에는 채팅이 막혀요.',
          '모두가 손을 들면 수리검으로 각자 가장 작은 카드를 버릴 수 있어요.',
          '목표 레벨(5·8·12)은 방장이 정해요.',
        ],
      },
      thumbnail: theMindThumbnail,
      minPlayers: 2,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'goal',
          label: '목표 레벨',
          type: 'select',
          choices: [
            { value: '5', label: '짧게 · 5레벨' },
            { value: '8', label: '보통 · 8레벨' },
            { value: '12', label: '길게 · 12레벨' },
          ],
          defaultValue: '8',
        },
      ],
    },
    load: async () => {
      const mod = await import('./the-mind');
      return mod.createTheMind();
    },
  },
  {
    meta: {
      id: 'subway-typing',
      categories: ['단어', '순발력'],
      name: '지하철 타자',
      description: '노선과 행선지를 고르고 역 이름을 순서대로 빠르게 쳐서 종점까지 완주! 친구들과 동시에 출발해 누가 먼저 도착하는지 겨뤄요. 기록은 완주 시간과 타수, 정확도로 남아요.',
      help: {
        goal: '역 이름을 순서대로 빠르게 쳐서 종점까지 먼저 도착하면 이겨요.',
        steps: [
          '노선과 행선지를 골라요.',
          '출발하면 다음 역 이름이 떠요.',
          '역 이름을 정확히 치면 다음 역으로 넘어가요.',
          '종점까지 가면 완주예요.',
          '완주 시간과 타수, 정확도가 기록으로 남아요.',
        ],
        tips: [
          '한국 수도권과 일본 도쿄 노선을 고를 수 있어요.',
          '틀린 글자는 정확도에 반영돼요.',
        ],
      },
      thumbnail: subwayTypingThumbnail,
      minPlayers: 1,
      maxPlayers: 10,
      roomOptions: [
        {
          key: 'country',
          label: '국가',
          type: 'select',
          choices: [
            { value: 'kr', label: '한국 (수도권)' },
            { value: 'jp', label: '일본 (도쿄)' },
          ],
          defaultValue: 'kr',
        },
        {
          key: 'line',
          label: '운행',
          type: 'select',
          dependsOn: 'country',
          choices: [
            { value: 'kr:1호선|down', when: 'kr', label: '1호선 광명행 (101역)' },
            { value: 'kr:1호선|up', when: 'kr', label: '1호선 연천행 (101역)' },
            { value: 'kr:2호선|down', when: 'kr', label: '2호선 내선순환 (43역)' },
            { value: 'kr:2호선|up', when: 'kr', label: '2호선 외선순환 (43역)' },
            { value: 'kr:3호선|down', when: 'kr', label: '3호선 오금행 (44역)' },
            { value: 'kr:3호선|up', when: 'kr', label: '3호선 대화행 (44역)' },
            { value: 'kr:4호선|down', when: 'kr', label: '4호선 오이도행 (52역)' },
            { value: 'kr:4호선|up', when: 'kr', label: '4호선 진접행 (52역)' },
            { value: 'kr:5호선|down', when: 'kr', label: '5호선 하남검단산행 (49역)' },
            { value: 'kr:5호선|up', when: 'kr', label: '5호선 방화행 (49역)' },
            { value: 'kr:6호선|down', when: 'kr', label: '6호선 신내행 (39역)' },
            { value: 'kr:6호선|up', when: 'kr', label: '6호선 응암행 (39역)' },
            { value: 'kr:7호선|down', when: 'kr', label: '7호선 석남행 (53역)' },
            { value: 'kr:7호선|up', when: 'kr', label: '7호선 장암행 (53역)' },
            { value: 'kr:8호선|down', when: 'kr', label: '8호선 모란행 (24역)' },
            { value: 'kr:8호선|up', when: 'kr', label: '8호선 별내행 (24역)' },
            { value: 'kr:9호선|down', when: 'kr', label: '9호선 중앙보훈병원행 (38역)' },
            { value: 'kr:9호선|up', when: 'kr', label: '9호선 개화행 (38역)' },
            { value: 'kr:경의중앙선|down', when: 'kr', label: '경의중앙선 지평행 (57역)' },
            { value: 'kr:경의중앙선|up', when: 'kr', label: '경의중앙선 임진강행 (57역)' },
            { value: 'kr:경춘선|down', when: 'kr', label: '경춘선 춘천행 (24역)' },
            { value: 'kr:경춘선|up', when: 'kr', label: '경춘선 청량리행 (24역)' },
            { value: 'kr:수인분당선|down', when: 'kr', label: '수인분당선 인천행 (63역)' },
            { value: 'kr:수인분당선|up', when: 'kr', label: '수인분당선 청량리행 (63역)' },
            { value: 'kr:신분당선|down', when: 'kr', label: '신분당선 광교행 (16역)' },
            { value: 'kr:신분당선|up', when: 'kr', label: '신분당선 신사행 (16역)' },
            { value: 'kr:공항철도|down', when: 'kr', label: '공항철도 인천공항2터미널행 (14역)' },
            { value: 'kr:공항철도|up', when: 'kr', label: '공항철도 서울행 (14역)' },
            { value: 'kr:인천1호선|down', when: 'kr', label: '인천1호선 송도달빛축제공원행 (33역)' },
            { value: 'kr:인천1호선|up', when: 'kr', label: '인천1호선 검단호수공원행 (33역)' },
            { value: 'kr:인천2호선|down', when: 'kr', label: '인천2호선 운연행 (27역)' },
            { value: 'kr:인천2호선|up', when: 'kr', label: '인천2호선 검단오류행 (27역)' },
            { value: 'kr:의정부경전철|down', when: 'kr', label: '의정부경전철 탑석행 (15역)' },
            { value: 'kr:의정부경전철|up', when: 'kr', label: '의정부경전철 발곡행 (15역)' },
            { value: 'kr:용인에버라인|down', when: 'kr', label: '용인에버라인 전대·에버랜드행 (15역)' },
            { value: 'kr:용인에버라인|up', when: 'kr', label: '용인에버라인 기흥행 (15역)' },
            { value: 'kr:우이신설선|down', when: 'kr', label: '우이신설선 신설동행 (13역)' },
            { value: 'kr:우이신설선|up', when: 'kr', label: '우이신설선 북한산우이행 (13역)' },
            { value: 'kr:김포골드라인|down', when: 'kr', label: '김포골드라인 김포공항행 (10역)' },
            { value: 'kr:김포골드라인|up', when: 'kr', label: '김포골드라인 양촌행 (10역)' },
            { value: 'kr:서해선|down', when: 'kr', label: '서해선 홍성행 (25역)' },
            { value: 'kr:서해선|up', when: 'kr', label: '서해선 대곡행 (25역)' },
            { value: 'kr:신림선|down', when: 'kr', label: '신림선 관악산행 (11역)' },
            { value: 'kr:신림선|up', when: 'kr', label: '신림선 샛강행 (11역)' },
            { value: 'kr:경강선|down', when: 'kr', label: '경강선 여주행 (12역)' },
            { value: 'kr:경강선|up', when: 'kr', label: '경강선 판교행 (12역)' },
            { value: 'kr:GTX-A|down', when: 'kr', label: 'GTX-A 동탄행 (9역)' },
            { value: 'kr:GTX-A|up', when: 'kr', label: 'GTX-A 운정중앙행 (9역)' },
            { value: 'jp:銀座線|down', when: 'jp', label: '銀座線 浅草行き (19駅)' },
            { value: 'jp:銀座線|up', when: 'jp', label: '銀座線 渋谷行き (19駅)' },
            { value: 'jp:丸ノ内線|down', when: 'jp', label: '丸ノ内線 荻窪行き (25駅)' },
            { value: 'jp:丸ノ内線|up', when: 'jp', label: '丸ノ内線 池袋行き (25駅)' },
            { value: 'jp:日比谷線|down', when: 'jp', label: '日比谷線 中目黒行き (22駅)' },
            { value: 'jp:日比谷線|up', when: 'jp', label: '日比谷線 北千住行き (22駅)' },
            { value: 'jp:東西線|down', when: 'jp', label: '東西線 西船橋行き (23駅)' },
            { value: 'jp:東西線|up', when: 'jp', label: '東西線 中野行き (23駅)' },
            { value: 'jp:千代田線|down', when: 'jp', label: '千代田線 綾瀬行き (19駅)' },
            { value: 'jp:千代田線|up', when: 'jp', label: '千代田線 代々木上原行き (19駅)' },
            { value: 'jp:有楽町線|down', when: 'jp', label: '有楽町線 新木場行き (24駅)' },
            { value: 'jp:有楽町線|up', when: 'jp', label: '有楽町線 和光市行き (24駅)' },
            { value: 'jp:半蔵門線|down', when: 'jp', label: '半蔵門線 押上行き (14駅)' },
            { value: 'jp:半蔵門線|up', when: 'jp', label: '半蔵門線 渋谷行き (14駅)' },
            { value: 'jp:南北線|down', when: 'jp', label: '南北線 赤羽岩淵行き (19駅)' },
            { value: 'jp:南北線|up', when: 'jp', label: '南北線 目黒行き (19駅)' },
            { value: 'jp:副都心線|down', when: 'jp', label: '副都心線 渋谷行き (16駅)' },
            { value: 'jp:副都心線|up', when: 'jp', label: '副都心線 和光市行き (16駅)' },
            { value: 'jp:山手線|down', when: 'jp', label: '山手線 内回り (30駅)' },
            { value: 'jp:山手線|up', when: 'jp', label: '山手線 外回り (30駅)' },
            { value: 'jp:中央線快速|down', when: 'jp', label: '中央線快速 高尾行き (24駅)' },
            { value: 'jp:中央線快速|up', when: 'jp', label: '中央線快速 東京行き (24駅)' },
            { value: 'jp:中央・総武線|down', when: 'jp', label: '中央・総武線 千葉行き (39駅)' },
            { value: 'jp:中央・総武線|up', when: 'jp', label: '中央・総武線 三鷹行き (39駅)' },
            { value: 'jp:京浜東北線|down', when: 'jp', label: '京浜東北線 大船行き (47駅)' },
            { value: 'jp:京浜東北線|up', when: 'jp', label: '京浜東北線 大宮行き (47駅)' },
            { value: 'jp:埼京線|down', when: 'jp', label: '埼京線 大宮行き (19駅)' },
            { value: 'jp:埼京線|up', when: 'jp', label: '埼京線 大崎行き (19駅)' },
            { value: 'jp:京葉線|down', when: 'jp', label: '京葉線 蘇我行き (18駅)' },
            { value: 'jp:京葉線|up', when: 'jp', label: '京葉線 東京行き (18駅)' },
            { value: 'jp:横浜線|down', when: 'jp', label: '横浜線 八王子行き (20駅)' },
            { value: 'jp:横浜線|up', when: 'jp', label: '横浜線 東神奈川行き (20駅)' },
            { value: 'jp:南武線|down', when: 'jp', label: '南武線 立川行き (26駅)' },
            { value: 'jp:南武線|up', when: 'jp', label: '南武線 川崎行き (26駅)' },
            { value: 'jp:武蔵野線|down', when: 'jp', label: '武蔵野線 西船橋行き (26駅)' },
            { value: 'jp:武蔵野線|up', when: 'jp', label: '武蔵野線 府中本町行き (26駅)' },
            { value: 'jp:横須賀線|down', when: 'jp', label: '横須賀線 久里浜行き (19駅)' },
            { value: 'jp:横須賀線|up', when: 'jp', label: '横須賀線 東京行き (19駅)' },
          ],
          defaultValue: 'kr:2호선|down',
        },
      ],
    },
    load: async () => {
      const mod = await import('./subway-typing');
      return mod.createSubwayTyping();
    },
  },
  {
    meta: {
      id: 'perudo',
      categories: ['보드게임', '추리'],
      name: '페루도',
      description: '주사위를 컵에 숨기고 테이블 전체에 어떤 눈이 몇 개 있는지 허풍을 쳐요. 해골은 모든 숫자로 쳐줘요. 의심받은 쪽이 주사위를 하나 잃고, 마지막까지 남으면 승리!',
      help: {
        goal: '주사위를 끝까지 지켜서 마지막 한 명으로 남으면 이겨요.',
        steps: [
          '다 같이 굴리고 자기 주사위만 봐요.',
          '내 차례에 테이블 전체에 어떤 눈이 최소 몇 개 있는지 걸어요.',
          '앞 사람보다 개수를 올리거나, 개수를 그대로 두고 눈을 올려요.',
          '못 믿겠으면 아냐!, 딱 그 개수 같으면 맞아! 를 불러요.',
          '아냐! 가 맞으면 건 사람이, 틀리면 부른 사람이 주사위를 하나 잃어요.',
        ],
        tips: [
          '해골은 모든 숫자로 세어져요. 단 해골 개수를 걸 땐 해골만 세요.',
          '숫자에서 해골로 갈 땐 개수가 절반(올림), 해골에서 숫자로 올 땐 2배 + 1 이에요.',
          '맞아! 가 정확히 맞으면 잃었던 주사위를 하나 되찾아요. 5개를 넘어도 돼요.',
        ],
      },
      thumbnail: perudoThumbnail,
      minPlayers: 2,
      maxPlayers: 6,
      // 원작 그대로 간다 — 고를 게 없다. 다만 GameMeta 에서 필수 필드라 빈 배열을 둔다
      roomOptions: [],
    },
    load: async () => {
      const mod = await import('./perudo');
      return mod.createPerudo();
    },
  },
  {
    meta: {
      id: 'pop-up-pirate',
      name: '통아저씨',
      description: '통에 칼을 꽂다가 아저씨를 튀어나오게 하면 꼴찌예요.',
      help: {
        goal: '아저씨를 튀어나오게 하지 않으면 돼요.',
        steps: [
          '통에는 구멍이 24개 있고, 그중 딱 한 칸이 당첨이에요.',
          '차례가 오면 빈 구멍 하나를 골라 칼을 꽂아요.',
          '통을 좌우로 돌려서 뒤쪽 구멍도 고를 수 있어요.',
          '당첨 칸에 꽂으면 아저씨가 튀어나오고, 그 사람이 꼴찌예요.',
        ],
        tips: [
          '빈 칸이 줄수록 터질 확률이 올라가요. 마지막 한 칸은 반드시 터져요.',
          '시간을 넘기면 남은 칸 중 아무 데나 대신 꽂혀요.',
        ],
      },
      thumbnail: popUpPirateThumbnail,
      minPlayers: 1,
      maxPlayers: 10,
      categories: ['보드게임'],
      // 원작 그대로 간다 — 칼 개수를 고르게 하면 몇 개가 맞는지를 매번 정해야 한다.
      // 다만 GameMeta 에서 필수 필드라 빈 배열을 둔다 (빠뜨리면 대기실이 터진다)
      roomOptions: [],
    },
    load: async () => {
      const mod = await import('./pop-up-pirate');
      return mod.createPopUpPirate();
    },
  },
  {
    meta: {
      id: 'indian-poker',
      categories: ['보드게임', '추리'],
      name: '인디언 포커',
      description: '내 카드만 나한테 안 보여요. 남들 카드와 눈치를 보고 칩을 걸어요. 정해진 판이 끝났을 때 칩이 가장 많으면 승리!',
      help: {
        goal: '정해진 판이 끝났을 때 칩이 가장 많으면 이겨요.',
        steps: [
          '칩 30개로 시작하고, 판마다 1개씩 내요.',
          '1부터 10까지 중 카드를 한 장씩 받아요. 남의 카드는 다 보이고 내 카드만 안 보여요.',
          '차례가 오면 콜, 레이즈, 다이 중 하나를 골라요.',
          '콜은 지금까지 걸린 만큼 맞춰 내요. 이미 맞췄으면 더 안 내요.',
          '레이즈는 맞춘 다음 1~3개를 더 걸어요. 한 판에 모두 합쳐 3번까지예요.',
          '다이는 이번 판을 포기해요. 낸 칩은 못 돌려받아요.',
          '남은 사람이 모두 맞추면 카드를 공개하고, 가장 높은 카드가 판돈을 다 가져가요.',
        ],
        tips: [
          '10을 들고 다이하면 5개를 더 내요.',
          '같은 숫자로 비기면 나눠 갖고, 남는 칩은 다음 판으로 넘어가요.',
          '칩이 0개보다 적어져도 계속해요.',
          '20초가 지나면 낼 칩이 없을 땐 콜, 있을 땐 다이로 넘어가요.',
        ],
      },
      thumbnail: indianPokerThumbnail,
      minPlayers: 2,
      maxPlayers: 6,
      roomOptions: [
        {
          key: 'rounds',
          label: '판 수',
          type: 'select',
          choices: [
            { value: '5', label: '짧게 · 5판' },
            { value: '10', label: '보통 · 10판' },
            { value: '15', label: '길게 · 15판' },
          ],
          defaultValue: '10',
        },
      ],
    },
    load: async () => {
      const mod = await import('./indian-poker');
      return mod.createIndianPokerGame();
    },
  },
  {
    meta: {
      id: 'clue',
      categories: ['보드게임', '추리', '두뇌'],
      name: '클루',
      description: '누가, 무엇으로, 어디서 케이크를 훔쳐 먹었는지 맞혀요. 주사위로 움직이고 카드로 단서를 모아요.',
      help: {
        goal: '누가 · 무엇으로 · 어디서인지 세 장을 먼저 맞히면 이겨요.',
        steps: [
          '정답 세 장은 아무도 안 보고, 나머지 카드를 나눠 가져요.',
          '주사위를 굴려 나온 만큼 복도를 가요. 비밀 통로로도 갈 수 있어요.',
          '방에 들어가면 추리할 수 있어요. 방 이름은 지금 있는 곳으로 정해지고, 사람과 도구를 골라요.',
          '추리하면 다음 사람부터 차례로 카드를 보여줘요. 한 장만 골라 추리한 사람에게만 보여줘요.',
          '내 차례에 언제든 고발할 수 있어요. 세 장을 골라 맞으면 이기고, 틀리면 탈락해요. 탈락해도 카드는 계속 보여줘요.',
        ],
        tips: [
          '남들이 보여준 카드와 없다고 넘긴 사람을 메모장에 적어 두세요. 메모장은 자동으로 채워져요.',
          '차례 60초, 반박 20초예요. 시간을 넘기면 움직이지 않고 넘어가요.',
          '추리 기록에서 누가 무엇을 보여줬는지 다시 확인해 보세요.',
        ],
      },
      thumbnail: clueThumbnail,
      minPlayers: 3,
      maxPlayers: 6,
      roomOptions: [],
    },
    load: async () => {
      const mod = await import('./clue');
      return mod.createClueGame();
    },
  },
];

/**
 * 이 언어로 할 수 있는 게임인가.
 * `langs` 를 안 적은 게임은 전부 된다 — 거의 모든 게임이 그렇다.
 */
export function supportsLang(meta: GameMeta, lang: Lang): boolean {
  return !meta.langs || meta.langs.includes(lang);
}

/**
 * 지금 언어로 고를 수 있는 게임만.
 *
 * 숨기는 건 **고르는 자리**(게임 목록·방장의 게임 선택)뿐이다. 이미 그 게임으로
 * 열린 방에 들어가는 것까지 막지는 않는다 — 한국어 쓰는 방장이 끝말잇기를 골라둔
 * 방에 일본어로 보는 친구가 구경하러 들어오는 건 막을 이유가 없다.
 */
export function gamesForLang(lang: Lang = getLang()): GameEntry[] {
  return games.filter((g) => supportsLang(g.meta, lang));
}

/** 게임 ID로 레지스트리 엔트리 조회 (없으면 undefined) */
export function getGameById(id: string): GameEntry | undefined {
  return games.find((g) => g.meta.id === id);
}

/**
 * 전체 게임 중 가장 큰 최대 인원.
 * 방을 만들 때는 아직 게임이 안 정해져 있어서(방 안에서 고름), 이 상한까지 사람을 받아둔다.
 * 이후 방장이 고른 게임의 maxPlayers 로 실제 정원이 좁혀진다.
 */
/**
 * 한 방에 붙을 수 있는 관전자 수.
 * 관전자는 판에 안 앉으니 게임 정원과 별도로 친다 — 2인 게임에도 구경꾼이 붙게.
 * 다만 무한정은 안 된다: 호스트가 관전자마다 따로 판을 만들어 보내는 게임도 있어서
 * 연결이 늘어날수록 호스트 부담이 커진다.
 */
export const MAX_SPECTATORS = 8;

export const GLOBAL_MAX_PLAYERS = Math.max(...games.map((g) => g.meta.maxPlayers));
