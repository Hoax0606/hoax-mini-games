import { describe, it, expect } from 'vitest';
import { isComplete, isOnTrack, matchedLength } from './rules';

describe('가운뎃점이 든 역 이름', () => {
  const target = '시청·용인대';

  it('가운뎃점을 쳐도 안 쳐도 통과한다', () => {
    expect(isComplete('시청용인대', target)).toBe(true);
    expect(isComplete(target, target)).toBe(true);
    expect(isComplete('시청용인', target)).toBe(false);
  });

  it('가운뎃점을 건너뛰어도 오타가 아니고, 칠하는 길이도 맞는다', () => {
    expect(isOnTrack('시청용', target)).toBe(true);
    expect(isOnTrack('시청가', target)).toBe(false);
    expect(matchedLength('시청', target)).toBe(2);
    expect(matchedLength('시청용', target)).toBe(4);
  });
});
