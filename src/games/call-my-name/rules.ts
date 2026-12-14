/**
 * 양세찬 게임 (콜 마이 네임) — 순수 규칙 모듈 (DOM·네트워크 없음)
 *
 * 각자 이마에 단어가 하나씩 붙는다. **자기 것만 못 본다.**
 * 돌아가며 스무고개처럼 물어보고(질문·대답은 채팅으로), 자기 차례에 정답을 말한다.
 * 거짓말은 금지지만 애매하게 답하는 건 허용 — 그게 이 게임의 맛이라 규칙으로 막지 않는다.
 *
 * 진행(차례·정답 판정·순위)만 여기서 관리하고 대화는 채팅에 맡긴다.
 */

import { t, answerForms } from '../../core/i18n';
import { CATEGORIES } from '../liar-game/words';

/**
 * 주제 묶음.
 *
 * 라이어 게임 단어장을 그대로 쓰되 **이 게임에 맞는 주제만** 골랐다.
 * 감정·색깔·도형 같은 건 "내가 ○○야?" 로 좁혀갈 수가 없어서 뺐다.
 */
export const THEMES: { key: string; label: string; cats: string[] }[] = [
  {
    key: 'food', label: t('음식'),
    cats: [t('한식'), t('분식'), t('면요리'), t('패스트푸드'), t('세계요리'), t('디저트'), t('빵'),
      t('아이스크림맛'), t('과일'), t('채소'), t('음료'), t('커피메뉴')],
  },
  {
    key: 'animal', label: t('동물'),
    cats: [t('반려동물'), t('야생동물'), t('바다생물'), t('새'), t('곤충'), t('파충류양서류'), t('공룡')],
  },
  {
    key: 'thing', label: t('사물'),
    cats: [t('옷'), t('학용품'), t('주방도구'), t('악기'), t('가전'), t('전자기기'), t('탈것'), t('공구')],
  },
  {
    key: 'place', label: t('장소·나라'),
    cats: [t('장소'), t('한국도시'), t('세계도시'), t('나라'), t('랜드마크')],
  },
  {
    key: 'job', label: t('직업·스포츠'),
    cats: [t('직업'), t('운동선수종목'), t('구기종목'), t('겨울스포츠'), t('격투기'), t('놀이')],
  },
];

/** 방 옵션에서 고를 수 있는 '랜덤' — 실제 주제가 아니라 "시작할 때 하나 뽑아라" 는 표시 */
export const RANDOM_THEME = 'random';

export function parseTheme(raw: string | undefined): string {
  if (raw === RANDOM_THEME) return RANDOM_THEME;
  return THEMES.some((th) => th.key === raw) ? (raw as string) : RANDOM_THEME;
}

/**
 * 고른 주제를 실제 주제 하나로 확정한다.
 * '랜덤' 이면 여기서 뽑는다 — **호스트가 시작할 때 딱 한 번만** 부를 것.
 * 게스트가 따로 부르면 서로 다른 주제를 뽑아버린다 (확정된 주제는 sync 로 내려간다).
 */
export function resolveTheme(themeKey: string): { key: string; label: string } {
  const found = THEMES.find((th) => th.key === themeKey);
  if (found) return { key: found.key, label: found.label };
  const th = THEMES[Math.floor(Math.random() * THEMES.length)]!;
  return { key: th.key, label: th.label };
}

/** 그 주제의 단어 풀 */
export function wordPool(themeKey: string): string[] {
  const theme = THEMES.find((th) => th.key === themeKey) ?? THEMES[0]!;
  const want = new Set(theme.cats);
  const out: string[] = [];
  for (const c of CATEGORIES) {
    if (want.has(c.name)) out.push(...c.words);
  }
  // 같은 단어가 여러 주제에 겹쳐 들어있다 (냉면: 한식·면요리) — 중복 제거
  return [...new Set(out)];
}

/** 인원수만큼 서로 다른 단어를 뽑는다 */
export function pickWords(themeKey: string, count: number): string[] {
  const pool = wordPool(themeKey).slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, count);
}

/**
 * 정답 비교.
 * 띄어쓰기와 앞뒤 공백만 무시한다. '카페 라떼' 를 '카페라떼' 로 쳐도 맞게.
 * 그 이상(유사어·오타 보정)은 손대지 않는다 — 애매하게 맞히면 오히려 분쟁이 생긴다.
 */
export function isCorrect(guess: string, answer: string): boolean {
  const norm = (s: string): string => s.replace(/\s+/g, '').trim();
  const g = norm(guess);
  // 한국어 원문과 일본어 번역을 둘 다 받아준다 (판정은 호스트 혼자 하니까)
  return g.length > 0 && answerForms(answer).some((a) => norm(a) === g);
}

/**
 * 한 바퀴 = 질문 하나 + 그걸 들은 사람들의 대답.
 *
 * 예전엔 질문·대답·알림을 한 피드에 시간순으로 쌓았는데, 섞여 있으니
 * "지금 누가 뭔라고 했더라" 를 눈으로 좋아야 했다.
 * 이제는 라운드로 묶어서 사람별 카드에 쌓는다.
 */
export interface AnswerSlot {
  peerId: string;
  /** 아직 안 답했으면 빈 문자열, 시간이 다 지나 무응답이면 NO_ANSWER */
  text: string;
}

/** 제한 시간 안에 안 답한 사람의 칸에 들어가는 값 */
export const NO_ANSWER = '—';

export interface Round {
  /** 1부터. 판 전체를 통틀어 매긴 번호 (로그·키 용도) */
  no: number;
  /**
   * **그 사람 기준** 몇 번째 질문인가. 1부터.
   *
   * 화면이 질문을 질문자 기둥 밑에 쌓기 때문에, 전체 번호를 쓰면 한 사람 밑에
   * Q1 Q4 Q7 처럼 띄엄띄엄 찍힌다. 각자 자기 Q1 부터 세는 게 읽기에 맞다.
   * 오래된 라운드는 잘려 나가므로(ROUND_KEEP) 화면에서 세지 않고 호스트가 박아 보낸다.
   */
  askNo: number;
  askerPeerId: string;
  askerName: string;
  /** 질문자가 아직 안 물었으면 빈 문자열 */
  question: string;
  /** 이번 질문에 답해야 하는 사람들 (질문자·정답자·관전자 제외) */
  answers: AnswerSlot[];
}

/** 한 줄 길이 제한 — 너무 길면 카드가 무너진다 */
export const FEED_TEXT_MAX = 60;

export function clipFeedText(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, FEED_TEXT_MAX);
}

/**
 * 보관할 라운드 수.
 *
 * 예전엔 24 였다. sync 마다 라운드를 통째로 실어 보내서 그 이상은 감당이 안 됐기 때문인데,
 * 그 탓에 사람이 서넛만 돼도 각자 8번째 질문쯤에서 **자기 Q1·Q2 가 사라졌다**.
 * 지금은 바뀐 라운드만 보내므로(아래 참고) 이 숫자는 메모리 문제일 뿐이라 넉넉히 둔다.
 *
 * ⚠️ 과거 라운드는 두 번 다시 안 바뀐다는 성질에 기대고 있다 —
 *    답/질문은 전부 마지막 라운드에만 꽂힌다. 그래서 평소엔 마지막 한 칸만 보내고,
 *    새로 합류하거나 재접속한 사람이 hello 를 보내면 그때만 전부 보낸다.
 */
export const ROUND_KEEP = 150;

export interface PlayerState {
  peerId: string;
  nickname: string;
  /** 이마에 붙은 단어. 본인에게 보낼 때만 빈 문자열로 가린다 */
  word: string;
  solved: boolean;
  /** 맞힌 순서 (1등부터). 아직이면 0 */
  rank: number;
  /** 정답을 말해본 횟수 */
  tries: number;
}

/** 다음 차례 — 아직 못 맞힌 사람 중에서 순서대로. 전원 맞혔으면 null */
export function nextTurn(players: readonly PlayerState[], currentIdx: number): number | null {
  const n = players.length;
  if (n === 0) return null;
  for (let step = 1; step <= n; step++) {
    const i = (currentIdx + step) % n;
    if (!players[i]!.solved) return i;
  }
  return null;
}

/** 끝났나 — 전원이 맞혔으면 */
export function isOver(players: readonly PlayerState[]): boolean {
  return players.length > 0 && players.every((p) => p.solved);
}

/**
 * 최종 순위. 맞힌 사람이 먼저(맞힌 순서대로), 못 맞힌 사람은 뒤로.
 * 둘 다 못 맞혔으면 시도가 적은 쪽이 위 — 찍기만 반복한 사람보다 아낀 사람을 위로.
 */
export function rankSort(a: PlayerState, b: PlayerState): number {
  if (a.solved !== b.solved) return a.solved ? -1 : 1;
  if (a.solved && b.solved) return a.rank - b.rank;
  return a.tries - b.tries;
}
