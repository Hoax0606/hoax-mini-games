import { expect, it } from 'vitest';
import { averageMs } from './rules';

it('실격은 1000ms 로 쳐서 평균에 들어간다', () => {
  expect(averageMs([200, 200, 200, 200], 1)).toBe(360);
  expect(averageMs([300], 0)).toBe(300);
});

it('전부 실격이면 기록 없음(0) — 순위는 맨 뒤', () => {
  expect(averageMs([], 5)).toBe(0);
});
