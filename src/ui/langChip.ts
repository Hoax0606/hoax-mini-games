/**
 * 게임 카드의 언어 칩 — 이 게임을 어떤 언어로 할 수 있는지.
 *
 * 대부분은 `KO JP` 둘 다다. `KO` 만 붙은 게임은 한국어가 규칙 자체라서
 * 번역으로는 해결이 안 되는 것들(끝말잇기·꼬들). 일본어로 보면 그런 게임은
 * 목록에서 아예 빠지니, 칩은 사실상 **한국어로 볼 때** "이건 일본 친구랑은
 * 못 한다" 를 알려주는 역할을 한다.
 */

import { getLang, LANGS, LANG_CODE, type Lang } from '../core/i18n';
import type { GameMeta } from '../games/types';

export function langChipHTML(meta: GameMeta): string {
  const langs: Lang[] = meta.langs ?? LANGS;
  // 하나뿐일 때만 색을 입힌다. 둘 다 되는 게 보통이라 거기까지 물들이면
  // 카드마다 색 덩어리가 하나씩 더 생겨서 썸네일이 안 보인다.
  const only = langs.length === 1;
  return `<span class="lang-chip${only ? ' is-only' : ''}">${
    langs.map((l) => `<b class="lc-${l}">${LANG_CODE[l]}</b>`).join('')
  }</span>`;
}

/** 지금 언어로 못 하는 게임인가 (목록에서 빼는 판단은 registry 쪽 supportsLang) */
export function isOtherLangOnly(meta: GameMeta): boolean {
  return !!meta.langs && !meta.langs.includes(getLang());
}
