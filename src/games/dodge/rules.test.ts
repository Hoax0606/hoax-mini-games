import { describe, expect, it } from 'vitest';
import {
  FIELD_W, PLAYER_W, STAR_SIZE, aimBomb, createSpawner, createStarSpawner, nextBombWarnT, pickTarget, touches,
} from './rules';

describe('낙하물', () => {
  // 아이템을 넣기 전 코드에서 뽑은 값. ⭐ 이 똥의 난수열을 건드리면 여기서 깨진다
  it('똥 패턴은 아이템이 생기기 전과 같다', () => {
    const s = createSpawner(1234);
    s.ensure(30);
    expect([s.fallers.length, s.fallers[0], s.fallers.at(-1)]).toEqual([154,{"x":38.846338405273855,"size":30,"spawnT":0.35,"speed":295.4070790860802},{"x":59.585696801077574,"size":30,"spawnT":31.999005880301688,"speed":460.4225413460388}]);
  });

  it('같은 시드면 ⭐ 도 같다', () => {
    const [a, b] = [createStarSpawner(7), createStarSpawner(7)];
    a.ensure(60); b.ensure(20); b.ensure(60);
    expect(a.fallers).toEqual(b.fallers);
    const other = createStarSpawner(8);
    other.ensure(60);
    expect(other.fallers).not.toEqual(a.fallers);
  });

  it('⭐ 은 8초쯤마다 필드 안에 떨어진다', () => {
    const s = createStarSpawner(1234);
    s.ensure(60);
    expect(s.fallers.length).toBeGreaterThan(5);
    expect(s.fallers[0]!.spawnT).toBe(6);
    s.fallers.forEach((f, i) => {
      expect(f.x).toBeGreaterThanOrEqual(0);
      expect(f.x).toBeLessThanOrEqual(FIELD_W - STAR_SIZE);
      if (i === 0) return;
      const gap = f.spawnT - s.fallers[i - 1]!.spawnT;
      expect(gap).toBeGreaterThanOrEqual(6.5);
      expect(gap).toBeLessThanOrEqual(9.5);
    });
  });
});

describe('왕똥', () => {
  it('겹쳐 와도 1.5초 간격으로 하나씩', () => {
    expect(nextBombWarnT(null, 10)).toBe(10);
    expect(nextBombWarnT(10, 10.2)).toBe(11.5);
    expect(nextBombWarnT(10, 20)).toBe(20);
  });

  it('경고가 뜬 자리를 노리고, 필드 밖으로 안 나간다', () => {
    expect(aimBomb(200, 5)).toMatchObject({ x: 172, size: 90, spawnT: 6 });
    expect(aimBomb(0, 5).x).toBe(0);
    expect(aimBomb(FIELD_W - PLAYER_W, 5).x).toBe(FIELD_W - 90);
  });

  it('가만히 있으면 맞고 비키면 산다', () => {
    const bomb = aimBomb(200, 5);
    const hits = (x: number): boolean =>
      Array.from({ length: 300 }, (_, i) => 5 + i * 0.01).some((t) => touches(x, t, bomb));
    expect(hits(200)).toBe(true);
    expect(hits(300)).toBe(false);
  });
});

describe('맞을 사람 고르기', () => {
  const entries = [{ peerId: 'a', dead: false }, { peerId: 'b', dead: true }, { peerId: 'c', dead: false }, { peerId: 'd', dead: false }];
  it('살아 있는 상대 중에서만 고른다', () => {
    expect(pickTarget(entries, 'a', () => 0)).toBe('c');
    expect(pickTarget(entries, 'a', () => 0.999)).toBe('d');
  });
  it('상대가 없으면 아무도 안 고른다', () => {
    expect(pickTarget(entries.slice(0, 2), 'a')).toBeNull();
  });
});
