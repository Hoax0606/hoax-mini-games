import type { Screen } from '../core/screen';
import { router } from '../core/screen';
import { storage, type GameStats } from '../core/storage';
import { games } from '../games/registry';
import { escapeHtml, escapeAttr } from '../ui/escape';
import { icon } from '../ui/icons';
import { t } from '../core/i18n';
import { showConfirm } from '../ui/confirm';

/**
 * 통계 화면
 * 모든 게임의 누적 전적/최고기록을 카드로 보여준다.
 * localStorage 기반이므로 머신별 독립 (여러 PC에서 같이 쌓이지 않음).
 *
 * 하단에 "초기화" 버튼: 확인 후 storage.clearStats() — 복구 불가.
 */

export function createStatsScreen(): Screen {
  return {
    render() {
      const el = document.createElement('div');
      el.className = 'screen';

      const allStats = storage.getStats();

      const cardsHTML = games.map((g) => {
        const s: GameStats | undefined = allStats[g.meta.id];
        return buildStatCard(g.meta.id, g.meta.name, g.meta.thumbnail, s);
      }).join('');

      el.innerHTML = `
        <button class="back-btn" id="back-btn" title="${t('뒤로')}">←</button>

        <div style="width: 100%; max-width: 720px;">
          <div class="screen-title">${icon('chart', { size: 24, hue: '#2eb872' })} ${t('전체 통계')}</div>

          <div class="stats-grid">
            ${cardsHTML}
          </div>

          <div class="stats-footer">
            <button class="btn btn-ghost" id="reset-btn">${icon('trash', { size: 16, hue: '#ad2f3c' })} ${t('전체 초기화')}</button>
          </div>
        </div>
      `;

      el.querySelector('#back-btn')!.addEventListener('click', () => router.back());
      el.querySelector('#reset-btn')!.addEventListener('click', async () => {
        const ok = await showConfirm({
          title: t('전적을 초기화할까요?'),
          message: t('모든 전적과 최고기록이 삭제돼요.\n되돌릴 수 없어요.'),
          confirmLabel: t('초기화'),
          danger: true,
        });
        if (!ok) return;
        storage.clearStats();
        router.replace(() => createStatsScreen()); // 즉시 재렌더
      });

      return el;
    },
  };
}

/**
 * 게임 하나의 카드 HTML.
 * - 전적 없으면 "아직 기록이 없어요" 안내
 * - 있으면 승/패/무 + 승률 + 플레이 횟수 + 최고기록
 */
function buildStatCard(
  gameId: string,
  gameName: string,
  thumbnail: string,
  stats: GameStats | undefined,
): string {
  const hasPlays = stats && stats.plays > 0;
  const winRate = hasPlays && (stats.wins + stats.losses) > 0
    ? Math.round((stats.wins / (stats.wins + stats.losses)) * 100)
    : null;

  const recordsHTML = hasPlays ? renderBestRecords(gameId, stats.best) : '';

  const body = hasPlays ? `
    <div class="stats-card-row">
      <span class="stats-label">${t('전적')}</span>
      <span class="stats-value">
        <strong class="stats-wins">${t('{0}승', stats.wins)}</strong>
        · ${t('{0}패', stats.losses)}
        ${stats.draws > 0 ? `· ${t('{0}무', stats.draws)}` : ''}
        ${winRate !== null ? `<span class="stats-winrate">(${winRate}%)</span>` : ''}
      </span>
    </div>
    <div class="stats-card-row">
      <span class="stats-label">${t('플레이')}</span>
      <span class="stats-value">${t('{0}번', stats.plays)}</span>
    </div>
    ${recordsHTML}
  ` : `
    <div class="stats-card-empty">${t('아직 기록이 없어요')}</div>
  `;

  return `
    <div class="stats-card">
      <div class="stats-card-header">
        <img class="stats-card-thumb" src="${escapeAttr(thumbnail)}" alt="${escapeAttr(t(gameName))}" />
        <div class="stats-card-name">${escapeHtml(t(gameName))}</div>
      </div>
      ${body}
    </div>
  `;
}

/** 게임별 최고기록 라벨 매핑 */
function renderBestRecords(gameId: string, best?: Record<string, number>): string {
  if (!best || Object.keys(best).length === 0) return '';

  const items: Array<{ label: string; formatted: string }> = [];
  switch (gameId) {
    case 'battle-tetris':
      if (best['linesCleared'] != null) items.push({ label: t('최고 라인'), formatted: t('{0}줄', best['linesCleared']) });
      if (best['tetrisCount'] != null)  items.push({ label: t('최다 테트리스'), formatted: t('{0}회', best['tetrisCount']) });
      if (best['maxCombo'] != null)     items.push({ label: t('최대 콤보'), formatted: t('{0}연속', best['maxCombo']) });
      break;
    case 'apple-game':
      if (best['score'] != null) items.push({ label: t('최고 점수'), formatted: t('{0}점', best['score']) });
      break;
    case 'ramen-shop':
      if (best['bestEarnings'] != null) items.push({ label: t('최고 매출'), formatted: t('{0}원', best['bestEarnings'].toLocaleString()) });
      break;
    case 'reflex':
      if (best['bestMs'] != null) items.push({ label: t('최고 기록'), formatted: `${best['bestMs']}ms` });
      break;
    case 'darts':
      // X01 모드는 승리 시 걸린 라운드 수 (적을수록 좋음)
      if (best['bestX01_101_rounds'] != null) items.push({ label: t('101 최소 라운드'), formatted: `${best['bestX01_101_rounds']}R` });
      if (best['bestX01_201_rounds'] != null) items.push({ label: t('201 최소 라운드'), formatted: `${best['bestX01_201_rounds']}R` });
      if (best['bestX01_301_rounds'] != null) items.push({ label: t('301 최소 라운드'), formatted: `${best['bestX01_301_rounds']}R` });
      if (best['bestCountupHigh']   != null) items.push({ label: t('Count-up 최고점'), formatted: t('{0}점', best['bestCountupHigh']) });
      if (best['bestLowCountup']    != null) items.push({ label: t('Low Count-up 최저점'), formatted: t('{0}점', best['bestLowCountup']) });
      if (best['bestCricketScore']  != null) items.push({ label: t('Cricket 최고점'), formatted: t('{0}점', best['bestCricketScore']) });
      break;
    // 에어하키/오목은 승/패만
  }
  if (items.length === 0) return '';

  return `
    <div class="stats-card-records">
      ${items.map(it => `
        <div class="stats-record">
          <span class="stats-record-label">${escapeHtml(it.label)}</span>
          <span class="stats-record-value">${escapeHtml(it.formatted)}</span>
        </div>
      `).join('')}
    </div>
  `;
}

