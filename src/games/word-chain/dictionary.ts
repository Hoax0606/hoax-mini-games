/**
 * 끝말잇기 사전 — 표준국어대사전 기반 한국어 명사 196,172개 (2~5글자).
 *
 * 단어 데이터는 dictionary-data.ts (자동 생성) 에 **접어 둔 형태**로 들어있고,
 * 여기서 펴서 Set 으로 만들어 O(1) 검증한다.
 *
 * 출처: han-dle/pd-korean-noun-list-for-wordles (표준국어대사전 명사 추출, CC0 1.0 Universal)
 *       + 국립국어원 학습용 어휘 + 기존 자체 단어. dictionary-data.ts 헤더 참고.
 *
 * 이 데이터를 받는 건 끝말잇기·폭탄 끝말잇기·꼬들 세 게임뿐이다 (chunk lazy load).
 */

import { NOUNS_PACKED } from './dictionary-data';

/**
 * 접어 둔 사전을 편다.
 *
 * 각 줄은 `앞 단어와 겹치는 글자 수(한 자리) + 나머지` 다.
 * 목록이 정렬돼 있어 앞뒤 단어가 많이 겹치는데, 펼친 채로 두면 gzip 의 창(32KB)이
 * 좁아 멀리 떨어진 반복을 못 잡는다. 접어 두면 **gzip 630KB → 414KB** 로 줄어든다.
 *
 *   "0가가" → 가가 / "2대소" → 가가(앞 2자) + 대소 = 가가대소
 */
function unpack(packed: string): string[] {
  const out: string[] = [];
  let prev = '';
  for (const line of packed.split('\n')) {
    const shared = line.charCodeAt(0) - 48; // '0'
    const word = prev.slice(0, shared) + line.slice(1);
    out.push(word);
    prev = word;
  }
  return out;
}

/** O(1) 조회용 Set — 모듈 로드 시 1회 생성 (19만 항목, 수십 ms) */
const WORD_SET: ReadonlySet<string> = new Set(unpack(NOUNS_PACKED));

/** 사전 등록 여부 */
/** 사전에 든 단어 수 — 펴기가 어긋나지 않았는지 확인하는 용도 (dictionary.test.ts) */
export function dictionarySize(): number {
  return WORD_SET.size;
}

export function isInDictionary(word: string): boolean {
  return WORD_SET.has(word);
}

/**
 * 게임 시작 시드 단어 — 체인이 잘 이어지도록 흔하고 끝 글자가 평이한 단어 위주.
 * 사전 전체에서 무작위로 뽑으면 너무 어려운 한자어가 시작어가 될 수 있어 별도 풀 유지.
 *
 * @param seedOverride 결정론적 선택용 (호스트가 모든 클라이언트와 동일 시드 시작에 사용).
 *                    생략 시 Math.random().
 */
export function getRandomSeedWord(seedOverride?: number): string {
  const SEED_POOL: readonly string[] = [
    '사과', '학교', '나무', '바나나', '하늘', '가족', '친구', '바다',
    '구름', '강아지', '고양이', '소나무', '아침', '저녁', '도시', '마을',
    '거리', '공원', '나라', '이야기', '노래', '생각', '마음', '봄날',
    '아기', '어린이', '의사', '교사', '학생', '신발',
  ];
  if (seedOverride !== undefined) {
    return SEED_POOL[seedOverride % SEED_POOL.length]!;
  }
  return SEED_POOL[Math.floor(Math.random() * SEED_POOL.length)]!;
}
