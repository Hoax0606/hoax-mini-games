import { expect, it } from 'vitest';
import { finalOrder } from './rules';

const cards = (n: Record<string, number>) => (p: string) => n[p] ?? 0;

it('기권하면 카드가 더 적어도 진다', () => {
  expect(finalOrder(['a', 'b'], [], ['a'], new Set(), cards({ a: 1, b: 9 }))).toEqual(['b', 'a']);
});

it('먼저 기권한 사람이 더 아래, 나간 사람은 맨 아래', () => {
  expect(finalOrder(['a', 'b', 'c', 'd', 'e'], ['e'], ['a', 'd', 'b'], new Set(['d']), cards({ a: 1, b: 2, c: 9, d: 1 })))
    .toEqual(['e', 'c', 'b', 'a', 'd']);
});
