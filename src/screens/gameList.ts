import type { Screen } from '../core/screen';
import { router } from '../core/screen';
import { gamesForLang } from '../games/registry';
import { escapeHtml, escapeAttr } from '../ui/escape';
import { icon } from '../ui/icons';
import { t } from '../core/i18n';
import { showGameHelp } from '../ui/helpDialog';
import { langChipHTML } from '../ui/langChip';
import {
  buildPlayerFilterHTML, wirePlayerFilter, playableBy, type PlayerFilter,
  buildCategoryFilterHTML, wireCategoryFilter, inCategory, type CategoryFilter,
} from '../ui/gamePicker';

/**
 * 게임 목록(도감) 화면 — 구경 전용.
 * 레지스트리의 모든 게임을 카드 그리드로 표시. 방 생성은 여기서 안 함(방은 '방 만들기'로,
 * 게임은 방 안에서 방장이 고른다). 카드는 정보 표시용이라 클릭 동작 없음.
 *
 * 인원수 필터는 게임 선택 화면과 같은 컴포넌트를 쓴다(ui/gamePicker).
 */
export function createGameListScreen(): Screen {
  return {
    render() {
      const el = document.createElement('div');
      el.className = 'screen';
      let filter: PlayerFilter = null;
      let cat: CategoryFilter = null;

      const gridHTML = (n: PlayerFilter): string => {
        // 지금 언어로 못 하는 게임은 아예 안 보여준다
        const shown = gamesForLang().filter((g) => playableBy(g.meta, n) && inCategory(g.meta, cat));
        if (shown.length === 0) {
          // 두 필터가 겹쳐 0개가 될 수 있어서 어느 조건 때문인지 같이 알려준다
          const why = [cat ? t(cat) : null, n === null ? null : t('{0}명', n)]
            .filter(Boolean).join(' · ');
          return `<div class="pf-empty">${t('{0} 조건에 맞는 게임이 없어요', why)}</div>`;
        }
        return shown.map(g => `
          <div class="game-card is-static">
            <img class="game-card-thumb" src="${escapeAttr(g.meta.thumbnail)}" alt="${escapeAttr(t(g.meta.name))}" />
            <div class="game-card-name">
              ${escapeHtml(t(g.meta.name))}
              <span class="game-card-players">${playersBadge(g.meta.minPlayers, g.meta.maxPlayers)}</span>
              ${langChipHTML(g.meta)}
            </div>
            <div class="game-card-desc">${escapeHtml(t(g.meta.description))}</div>
            <button type="button" class="help-btn" data-help="${escapeAttr(g.meta.id)}">${icon('question', { size: 14, hue: '#2a9488' })}${t('도움말')}</button>
          </div>
        `).join('');
      };

      el.innerHTML = `
        <button class="back-btn" id="back-btn" title="${t('뒤로')}">←</button>

        <div style="text-align: center; width: 100%; max-width: 960px;">
          <div class="screen-title">${icon('games', { size: 26, hue: '#a06bff' })} ${t('게임 목록')}</div>

          <div class="pf-wrap" id="game-filter">${buildCategoryFilterHTML(cat)}${buildPlayerFilterHTML(filter)}</div>

          <div class="game-grid" id="game-grid">${gridHTML(filter)}</div>
        </div>
      `;

      const filterEl = el.querySelector<HTMLDivElement>('#game-filter')!;
      const gridEl = el.querySelector<HTMLDivElement>('#game-grid')!;
      /** 두 필터 중 뭐가 바뀌든 같은 경로로 다시 그린다(드롭다운은 재렌더라 배선도 다시) */
      const rerender = (): void => {
        filterEl.innerHTML = buildCategoryFilterHTML(cat) + buildPlayerFilterHTML(filter);
        wireCategoryFilter(filterEl, (c) => { cat = c; rerender(); });
        wirePlayerFilter(filterEl, (n) => { filter = n; rerender(); });
        gridEl.innerHTML = gridHTML(filter);
      };
      wireCategoryFilter(filterEl, (c) => { cat = c; rerender(); });
      wirePlayerFilter(filterEl, (n) => { filter = n; rerender(); });

      // 카드가 필터로 다시 그려지므로 격자에 위임해서 한 번만 건다
      gridEl.addEventListener('click', (e) => {
        const id = (e.target as HTMLElement).closest<HTMLElement>('[data-help]')?.dataset['help'];
        if (!id) return;
        const g = gamesForLang().find((x) => x.meta.id === id);
        if (g) showGameHelp(g.meta);
      });

      el.querySelector('#back-btn')!.addEventListener('click', () => router.back());

      return el;
    },
  };
}

function playersBadge(min: number, max: number): string {
  if (min === max) return t('{0}인 전용', min);
  return t('{0}~{1}인', min, max);
}

