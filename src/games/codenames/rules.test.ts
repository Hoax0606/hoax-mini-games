import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateHint, type Card } from './rules';

describe('wordPool', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('일본어로 보는 방장도 판이 다 깔린다', async () => {
    // 언어는 앱이 뜰 때 한 번 정해지고 규칙 파일도 그때 읽힌다 — 같은 순서로 새로 불러온다
    vi.stubGlobal('localStorage', { getItem: () => 'ja', setItem: () => {} });
    vi.stubGlobal('document', { documentElement: {} });
    vi.resetModules();
    const i18n = await import('../../core/i18n');
    await i18n.initI18n();
    expect(i18n.t('과일')).not.toBe('과일');

    const { buildBoard } = await import('./rules');
    const { cards } = buildBoard();
    expect(cards).toHaveLength(25);
    expect(cards.every((c) => c.word)).toBe(true);
  });
});

describe('validateHint', () => {
  const cards = [{ word: '사과' }] as Card[];

  it('판에 있는 단어는 막고 나머지는 통과시킨다', () => {
    expect(validateHint('사과', cards)).not.toBeNull();
    expect(validateHint('빨강', cards)).toBeNull();
  });
});
