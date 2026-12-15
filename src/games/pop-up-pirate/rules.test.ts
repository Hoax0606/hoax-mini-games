import { describe, it, expect } from 'vitest';
import {
  SLOTS, COLUMNS, ROWS, TURN_MS,
  pickSlot, emptySlots, slotColumn, slotRow, slotAngleDeg, nextTurn,
} from './rules';

describe('보드 모양', () => {
  it('칼 구멍은 24개, 8방향 3단이다', () => {
    expect(SLOTS).toBe(24);
    expect(COLUMNS * ROWS).toBe(SLOTS);
    expect(COLUMNS).toBe(8);
    expect(ROWS).toBe(3);
  });

  it('구멍마다 방향과 단이 유일하게 정해진다', () => {
    const seen = new Set<string>();
    for (let s = 0; s < SLOTS; s += 1) seen.add(`${slotColumn(s)}:${slotRow(s)}`);
    expect(seen.size).toBe(SLOTS);
  });

  it('단마다 구멍 수가 같다 — 한 줄만 성긴 일이 없어야 한다', () => {
    const perRow = new Array<number>(ROWS).fill(0);
    for (let s = 0; s < SLOTS; s += 1) perRow[slotRow(s)] += 1;
    expect(perRow.every((n) => n === COLUMNS)).toBe(true);
  });

  it('방향 간격은 45도로 일정하다', () => {
    expect(slotAngleDeg(0)).toBe(0);
    expect(slotAngleDeg(1)).toBe(45);
    for (let c = 1; c < COLUMNS; c += 1) {
      expect(slotAngleDeg(c) - slotAngleDeg(c - 1)).toBeCloseTo(360 / COLUMNS);
    }
    // 같은 방향의 위아래 칸은 각도가 같다
    expect(slotAngleDeg(COLUMNS)).toBe(slotAngleDeg(0));
    expect(slotAngleDeg(COLUMNS * 2)).toBe(slotAngleDeg(0));
  });
});

describe('emptySlots', () => {
  it('꽂힌 칸을 뺀 나머지를 돌려준다', () => {
    expect(emptySlots(new Set([0, 5, 23]))).toHaveLength(SLOTS - 3);
    expect(emptySlots(new Set([0, 5, 23]))).not.toContain(5);
  });
});

describe('pickSlot', () => {
  // 이 함수가 당첨 칸 뽑기와 시간 초과 자동 꽂기 **둘 다**를 맡는다.
  // 당첨을 인자로 받지 않는 게 핵심이다 — 받을 수가 없으니 편향될 수가 없다.
  it('후보 안에서만 고른다', () => {
    const avail = [3, 7, 11];
    for (let i = 0; i < 200; i += 1) expect(avail).toContain(pickSlot(avail, Math.random));
  });

  it('후보가 하나면 그 칸이다 (마지막 한 칸은 반드시 터진다)', () => {
    expect(pickSlot([17], Math.random)).toBe(17);
  });

  it('균등하다 — 어느 칸도 치우치지 않는다', () => {
    const counts = new Array<number>(SLOTS).fill(0);
    const all = Array.from({ length: SLOTS }, (_, i) => i);
    const N = 24_000;
    for (let i = 0; i < N; i += 1) counts[pickSlot(all, Math.random)!] += 1;
    const expected = N / SLOTS;              // 1000
    for (const c of counts) {
      expect(c).toBeGreaterThan(expected * 0.8);
      expect(c).toBeLessThan(expected * 1.2);
    }
  });

  it('후보가 비면 null 이다', () => {
    expect(pickSlot([], Math.random)).toBeNull();
  });
});

describe('nextTurn', () => {
  const order = ['a', 'b', 'c', 'd'];

  it('순서대로 넘어간다', () => {
    expect(nextTurn(order, 'a', new Set(order))).toBe('b');
    expect(nextTurn(order, 'd', new Set(order))).toBe('a');
  });

  it('나간 사람은 건너뛴다', () => {
    expect(nextTurn(order, 'a', new Set(['a', 'c', 'd']))).toBe('c');
  });

  it('혼자 남으면 자기 차례다 (1인 연습도 이 경로로 돈다)', () => {
    expect(nextTurn(order, 'b', new Set(['b']))).toBe('b');
  });

  it('아무도 안 남으면 null 이다', () => {
    expect(nextTurn(order, 'b', new Set())).toBeNull();
  });
});

describe('TURN_MS', () => {
  it('20초다 — 구멍 하나 고르는 데 그 이상은 필요 없다', () => {
    expect(TURN_MS).toBe(20_000);
  });
});
