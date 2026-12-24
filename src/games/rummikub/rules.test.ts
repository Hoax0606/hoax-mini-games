import { describe, it, expect } from 'vitest';
import { normalizeSet, setScore, validateSet, type Tile } from './rules';

let id = 0;
const red = (num: number): Tile => ({ id: id++, color: 'red', num, joker: false });
const joker = (): Tile => ({ id: id++, color: 'red', num: 0, joker: true });

describe('런에 낀 조커', () => {
  it('높은 쪽 숫자로 센다 — 9·10·조커는 30점이라 첫 등록이 된다', () => {
    expect(setScore([red(9), red(10), joker()])).toBe(30);
  });

  it('13 위로는 못 가니 12·13·조커는 11부터 센다', () => {
    const set = [red(12), red(13), joker()];
    expect(setScore(set)).toBe(36);
    expect(normalizeSet(set).map((x) => x.num)).toEqual([0, 12, 13]);
  });

  it('가운데 빈 자리는 조커가 메운다', () => {
    const set = [red(5), joker(), red(7)];
    expect(validateSet(set)).toBe(true);
    expect(setScore(set)).toBe(18);
  });
});
