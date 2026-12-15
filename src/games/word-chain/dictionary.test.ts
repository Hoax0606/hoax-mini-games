import { describe, it, expect } from 'vitest';
import { isInDictionary, dictionarySize } from './dictionary';

/**
 * 사전 데이터는 **접어서** 저장한다 (dictionary-data.ts 헤더 참고).
 * 펴는 코드가 한 글자라도 어긋나면 멀쩡한 단어가 "사전에 없다" 로 거절되는데,
 * 화면상으론 그냥 게임이 까다로워진 것처럼 보여서 알아채기 어렵다.
 * 그래서 펴는 결과를 여기서 묶어둔다.
 */
describe('사전 펴기', () => {
  it('단어 수가 19만 개 그대로다', () => {
    expect(dictionarySize()).toBe(196172);
  });

  it('첫 단어들이 제대로 펴진다 (접두사 복원)', () => {
    // "0가가" → 가가, "2대소" → 가가 + 대소
    expect(isInDictionary('가가')).toBe(true);
    expect(isInDictionary('가가대소')).toBe(true);
    expect(isInDictionary('가가례')).toBe(true);
  });

  it('흔한 단어들이 들어 있다', () => {
    for (const w of ['사과', '학교', '나무', '바나나', '고양이', '소나무', '어린이']) {
      expect(isInDictionary(w), w).toBe(true);
    }
  });

  it('없는 말은 없다고 한다', () => {
    for (const w of ['', '가', 'ㅁㄴㅇㄹ', '없는단어입니다', 'apple']) {
      expect(isInDictionary(w), w).toBe(false);
    }
  });

  it('접어 둔 흔적(맨 앞 숫자)이 단어에 섞여 들어가지 않았다', () => {
    // 펴기를 빼먹으면 "0가가" 같은 게 그대로 Set 에 들어간다
    expect(isInDictionary('0가가')).toBe(false);
    expect(isInDictionary('2대소')).toBe(false);
  });
});
