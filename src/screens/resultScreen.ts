import type { Screen } from '../core/screen';
import { router } from '../core/screen';
import type { HostSession, GuestSession, JoinRequest, JoinDecision } from '../core/peer';
import type { Player, RoomState, GameResult, ChatMsg } from '../games/types';
import { createMenuScreen } from './menu';
import { createGameScreenAsHostScreen, createGameScreenAsGuestScreen } from './gameScreen';
import { createWaitingRoomAsHostScreen, createWaitingRoomAsGuestScreen, attemptHostMigration, handOverAndLeave } from './waitingRoom';
import { storage } from '../core/storage';
import { getGameById, GLOBAL_MAX_PLAYERS, MAX_SPECTATORS } from '../games/registry';
import { buildChatPanelHTML, wireChatPanel, appendChatMessage, appendChatSystemMessage } from '../ui/chat';
import { escapeHtml } from '../ui/escape';
import { unpublishRoom } from '../core/roomDirectory';
import { showReconnectOverlay, hideReconnectOverlay } from '../ui/reconnectOverlay';
import { icon } from '../ui/icons';
import { t } from '../core/i18n';
import { cardName } from '../games/clue/cards';

/**
 * 결과 화면 (호스트/게스트 factory 2종)
 *
 * 호스트 측: 🔄 다시하기 / 메뉴로
 *   - 다시하기: 'game_start' 메시지 송신 → 양쪽 gameScreen 재진입
 *   - 게스트 연결 끊김 시 다시하기 비활성화
 *
 * 게스트 측: 방장의 결정 대기 / 메뉴로
 *   - 'game_start' 수신 시 자동 gameScreen 진입
 *   - 호스트 연결 끊김 시 "방장이 나갔어요" 후 메뉴로
 *
 * 소유권:
 *   gameScreen → resultScreen 전이 시 세션 이관 (closeOnDispose=false).
 *   다시하기로 gameScreen 복귀 시에도 마찬가지.
 *   메뉴로 나가면 dispose에서 세션 close.
 */

// ============================================
// 공통 유틸
// ============================================

/** 타이틀/이모지 — 내 승패 기준 */
/** 순위표에서 내 줄에 붙는 꼬리표. 게임마다 똑같이 쓰여서 한 군데로 모아뒀다 */
function meTag(): string {
  return `<span class="result-tetris-rank-me-tag">${t('나')}</span>`;
}

function winnerVisuals(myWinner: 'me' | 'opponent' | null): {
  emoji: string;
  title: string;
  titleClass: string;
} {
  // 이모지 대신 Solar 아이콘으로 톤 통일(승=트로피/금, 패=메달/뮤트, 무=사람/중립)
  if (myWinner === 'me')       return { emoji: icon('trophy', { size: 64, hue: '#ffb020' }), title: t('승리!'),   titleClass: 'result-title-win' };
  if (myWinner === 'opponent') return { emoji: icon('medal',  { size: 60, hue: '#b3a9bf' }), title: t('패배'),    titleClass: 'result-title-lose' };
  return                              { emoji: icon('users',  { size: 60, hue: '#9db4d6' }), title: t('무승부'),  titleClass: 'result-title-draw' };
}

/** 관전자용 중립 타이틀 — 이긴 것도 진 것도 아니다 */
function spectatorVisuals(): ReturnType<typeof winnerVisuals> {
  return { emoji: icon('games', { size: 56, hue: '#2a9488' }), title: t('게임 종료'), titleClass: 'result-title-draw' };
}

/** 액션 영역 HTML (호스트=다시하기/다른게임/메뉴, 게스트=대기/메뉴)
 *  type="button" 명시: 채팅 form 같은 form context 안에서 default submit 으로 동작하는 걸 차단. */
function buildActionsHTML(isHost: boolean): string {
  return isHost
    ? `
        <button type="button" class="btn btn-primary btn-lg btn-block" id="retry-btn">${icon('refresh', { size: 20, hue: '#fff' })} ${t('다시하기')}</button>
        <button type="button" class="btn btn-secondary btn-block" id="lobby-btn">${icon('home', { size: 20, hue: '#2a9488' })} ${t('대기실로 이동')}</button>
        <button type="button" class="btn btn-ghost btn-block" id="menu-btn">${t('메뉴로')}</button>
      `
    : `
        <div class="result-waiting-msg" id="waiting-msg">⏳ ${t('방장이 다음을 고르고 있어요')}</div>
        <button type="button" class="btn btn-ghost btn-block" id="menu-btn">${t('메뉴로 (방 나가기)')}</button>
      `;
}


function buildResultHTML(args: {
  hostNickname: string;
  guestNickname: string;
  hostScore: number;
  guestScore: number;
  /** 점수가 있는 게임인가. 없으면 0:0 대신 점수판을 감춘다 */
  hasScore: boolean;
  myWinner: 'me' | 'opponent' | null;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { hostNickname, guestNickname, hostScore, guestScore, hasScore, myWinner, isHost, isSpectator } = args;

  const { emoji, title, titleClass } = isSpectator ? spectatorVisuals() : winnerVisuals(myWinner);
  const hostWon = hostScore > guestScore;
  const guestWon = guestScore > hostScore;
  const actionsHTML = buildActionsHTML(isHost);

  return `
    <div class="result-card">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>

      ${hasScore ? `<div class="result-score">
        <div class="result-score-item">
          <div class="result-score-name">${escapeHtml(hostNickname)}</div>
          <div class="result-score-value ${hostWon ? 'result-score-win' : ''}">${hostScore}</div>
        </div>
        <div class="result-score-sep">:</div>
        <div class="result-score-item">
          <div class="result-score-name">${escapeHtml(guestNickname)}</div>
          <div class="result-score-value ${guestWon ? 'result-score-win' : ''}">${guestScore}</div>
        </div>
      </div>` : ''}

      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 스토리텔링 전용 결과 HTML (승패 없음)
// ============================================

/** story-draw 요약인지 (점수/랭킹 없음 — gameId 로만 식별) */
function isStoryDrawSummary(summary: Record<string, unknown>): boolean {
  return summary['gameId'] === 'story-draw';
}

/** 승패 없는 "감상 완료" 카드 — 2인 점수판(0:0) 대신 이걸 보여준다 */
function buildStoryDrawResultHTML(isHost: boolean): string {
  const actionsHTML = buildActionsHTML(isHost);
  return `
    <div class="result-card">
      <div class="result-emoji">${icon('pen', { size: 60, hue: '#a06bff' })}</div>
      <div class="result-title">${t('이야기 완성!')}</div>
      <p class="result-note">${t('모두가 이어 그린 그림 이야기, 재밌었나요?')}<br>${t('승패 없이 다 같이 감상하는 게임이에요.')}</p>
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 테트리스 전용 결과 HTML
// ============================================

/** 테트리스 summary에서 기대하는 타입 (런타임엔 unknown이라 안전 파싱) */
interface TetrisStats {
  linesCleared: number;
  garbageSent: number;
  garbageReceived: number;
  durationMs: number;
  piecesPlaced: number;
  tetrisCount: number;
  maxCombo: number;
}
interface TetrisRankEntry {
  peerId: string;
  nickname: string;
  rank: number;
}

/** summary를 테트리스 형식으로 안전하게 파싱. 실패 시 null. */
function parseTetrisSummary(summary: Record<string, unknown>): {
  myPeerId: string;
  rank: number;
  totalPlayers: number;
  myStats: TetrisStats;
  rankings: TetrisRankEntry[];
} | null {
  if (summary['gameId'] !== 'battle-tetris') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  const rawStats = summary['myStats'] as Partial<TetrisStats> | undefined;
  const rawRankings = summary['rankings'] as unknown;
  if (!myPeerId || rank === null || totalPlayers === null || !rawStats) return null;

  const myStats: TetrisStats = {
    linesCleared: Number(rawStats.linesCleared ?? 0),
    garbageSent: Number(rawStats.garbageSent ?? 0),
    garbageReceived: Number(rawStats.garbageReceived ?? 0),
    durationMs: Number(rawStats.durationMs ?? 0),
    piecesPlaced: Number(rawStats.piecesPlaced ?? 0),
    tetrisCount: Number(rawStats.tetrisCount ?? 0),
    maxCombo: Number(rawStats.maxCombo ?? 0),
  };

  const rankings: TetrisRankEntry[] = Array.isArray(rawRankings)
    ? (rawRankings as Partial<TetrisRankEntry>[])
        .filter((r) => typeof r.peerId === 'string' && typeof r.nickname === 'string' && typeof r.rank === 'number')
        .map((r) => ({ peerId: r.peerId!, nickname: r.nickname!, rank: r.rank! }))
    : [];

  return { myPeerId, rank, totalPlayers, myStats, rankings };
}

/** ms → "1분 23초" / "23초" 형식 */
function formatDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? t('{0}분 {1}초', m, s) : t('{0}초', s);
}

function buildTetrisResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number;
  totalPlayers: number;
  myStats: TetrisStats;
  rankings: TetrisRankEntry[];
  myPeerId: string;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, myStats, rankings, myPeerId, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator ? spectatorVisuals() : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  // 관전자에겐 "내 등수/기록"이 없다 — 방장 기록이 내 것처럼 뜨던 자리
  const statsHTML = isSpectator ? '' : `
    <div class="result-tetris-rank">
      <span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}
    </div>
    <div class="result-tetris-stats">
      ${statCard(t('지운 줄'), myStats.linesCleared, t('줄'))}
      ${statCard(t('공격'), myStats.garbageSent, t('줄'))}
      ${statCard(t('받은 공격'), myStats.garbageReceived, t('줄'))}
      ${statCard(t('플레이 시간'), formatDuration(myStats.durationMs), '')}
      ${statCard(t('최대 콤보'), myStats.maxCombo, myStats.maxCombo > 0 ? t('연속') : '')}
      ${statCard(t('테트리스'), myStats.tetrisCount, t('회'))}
      ${statCard(t('쌓은 피스'), myStats.piecesPlaced, t('개'))}
    </div>
  `;

  const rankingsHTML = rankings.length >= 2 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('전체 랭킹')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${statsHTML}
      ${rankingsHTML}

      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

function statCard(label: string, value: number | string, unit: string): string {
  return `
    <div class="result-tetris-stat">
      <div class="result-tetris-stat-label">${label}</div>
      <div class="result-tetris-stat-value">${value}${unit ? `<span class="result-tetris-stat-unit">${unit}</span>` : ''}</div>
    </div>
  `;
}

// ============================================
// 사과 게임 전용 결과 HTML
// ============================================

interface AppleRankEntry {
  peerId: string;
  nickname: string;
  rank: number;
  score: number;
}

function parseAppleSummary(summary: Record<string, unknown>): {
  myPeerId: string;
  rank: number;
  totalPlayers: number;
  myScore: number;
  rankings: AppleRankEntry[];
} | null {
  if (summary['gameId'] !== 'apple-game') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  const myScore = typeof summary['myScore'] === 'number' ? (summary['myScore'] as number) : 0;
  const rawRankings = summary['rankings'] as unknown;
  if (!myPeerId || rank === null || totalPlayers === null) return null;

  const rankings: AppleRankEntry[] = Array.isArray(rawRankings)
    ? (rawRankings as Partial<AppleRankEntry>[])
        .filter((r) =>
          typeof r.peerId === 'string' &&
          typeof r.nickname === 'string' &&
          typeof r.rank === 'number' &&
          typeof r.score === 'number'
        )
        .map((r) => ({ peerId: r.peerId!, nickname: r.nickname!, rank: r.rank!, score: r.score! }))
    : [];

  return { myPeerId, rank, totalPlayers, myScore, rankings };
}

function buildAppleResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number;
  totalPlayers: number;
  myScore: number;
  rankings: AppleRankEntry[];
  myPeerId: string;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, myScore, rankings, myPeerId, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator ? spectatorVisuals() : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  // 관전자는 "내 점수 / 등수"가 없으므로 랭킹만.
  const myBlockHTML = isSpectator ? '' : `
    <div class="result-tetris-rank">
      <span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}
    </div>
    <div class="result-apple-myscore">
      <div class="result-apple-myscore-label">${icon('apple', { size: 16, hue: '#e0533f' })} ${t('내 점수')}</div>
      <div class="result-apple-myscore-value">${myScore}</div>
    </div>
  `;

  const rankingsHTML = rankings.length >= 2 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('최종 랭킹')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${t('{0}점', r.score)}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  // 관전자는 메인 타이틀도 "게임 종료" 정도로
  const headerHTML = isSpectator ? `
    <div class="result-emoji">${icon('eye', { size: 58, hue: '#9db4d6' })}</div>
    <div class="result-title result-title-draw">${t('게임 종료')}</div>
  ` : `
    <div class="result-emoji">${emoji}</div>
    <div class="result-title ${titleClass}">${title}</div>
  `;

  return `
    <div class="result-card result-card-tetris">
      ${headerHTML}
      ${myBlockHTML}
      ${rankingsHTML}

      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 오목 전용 결과 HTML
// ============================================

interface GomokuSummary {
  myPeerId: string;
  reason: 'five' | 'timeout' | 'draw';
  moveCount: number;
  durationMs: number;
  hostNickname: string;
  guestNickname: string;
  /** 이번 판 호스트가 잡은 색 — 흑/백 닉네임 매핑에 사용 (다시하기마다 swap) */
  hostSide: 'B' | 'W';
  winnerNickname: string | null;
  winnerSide: 'B' | 'W' | null;
}

function parseGomokuSummary(summary: Record<string, unknown>): GomokuSummary | null {
  if (summary['gameId'] !== 'gomoku') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const reasonRaw = summary['reason'];
  const reason: GomokuSummary['reason'] =
    reasonRaw === 'five' || reasonRaw === 'timeout' || reasonRaw === 'draw'
      ? reasonRaw
      : 'five';
  const moveCount = typeof summary['moveCount'] === 'number' ? (summary['moveCount'] as number) : 0;
  const durationMs = typeof summary['durationMs'] === 'number' ? (summary['durationMs'] as number) : 0;
  const hostNickname = typeof summary['hostNickname'] === 'string' ? (summary['hostNickname'] as string) : '?';
  const guestNickname = typeof summary['guestNickname'] === 'string' ? (summary['guestNickname'] as string) : '?';
  const winnerNickname = typeof summary['winnerNickname'] === 'string' ? (summary['winnerNickname'] as string) : null;
  const winnerSideRaw = summary['winnerSide'];
  const winnerSide: GomokuSummary['winnerSide'] =
    winnerSideRaw === 'B' || winnerSideRaw === 'W' ? winnerSideRaw : null;
  // 구버전 summary 호환: hostSide 누락 시 'B' (기존 호스트=흑 고정 동작)
  const hostSideRaw = summary['hostSide'];
  const hostSide: 'B' | 'W' = hostSideRaw === 'W' ? 'W' : 'B';

  if (!myPeerId) return null;
  return { myPeerId, reason, moveCount, durationMs, hostNickname, guestNickname, hostSide, winnerNickname, winnerSide };
}

/** 오목 종료 사유를 한국어 뱃지 텍스트로 */
function gomokuReasonLabel(reason: 'five' | 'timeout' | 'draw'): string {
  switch (reason) {
    case 'five':    return `${icon('target', { size: 15, hue: '#2a9488' })} ${t('5목 완성')}`;
    case 'timeout': return `⏱ ${t('시간 초과')}`;
    case 'draw':    return `${icon('scale', { size: 15, hue: '#9db4d6' })} ${t('보드 가득참')}`;
  }
}

function buildGomokuResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  summary: GomokuSummary;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, summary, isHost, isSpectator } = args;
  const { reason, moveCount, durationMs, hostNickname, guestNickname, hostSide, winnerSide } = summary;

  // 관전자는 중립적 타이틀, 플레이어는 내 승/패/무 기준
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('target', { size: 58, hue: '#2a9488' }), title: t('승부!'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);

  const actionsHTML = buildActionsHTML(isHost);
  const reasonLabel = gomokuReasonLabel(reason);

  // hostSide 기반으로 흑/백 닉네임 매핑 (swap 된 게임 대응)
  const blackNickname = hostSide === 'B' ? hostNickname : guestNickname;
  const whiteNickname = hostSide === 'W' ? hostNickname : guestNickname;
  const blackWon = winnerSide === 'B';
  const whiteWon = winnerSide === 'W';

  const playerBlock = (args2: {
    side: 'B' | 'W';
    nickname: string;
    isWinner: boolean;
  }): string => {
    const stoneClass = args2.side === 'B' ? 'is-black' : 'is-white';
    const sideLabel = args2.side === 'B' ? t('흑 · 선공') : t('백 · 후공');
    return `
      <div class="result-gomoku-player ${args2.isWinner ? 'is-winner' : ''}">
        <div class="result-gomoku-stone ${stoneClass}"></div>
        <div class="result-gomoku-player-side">${sideLabel}</div>
        <div class="result-gomoku-player-name">${escapeHtml(args2.nickname)}</div>
        ${args2.isWinner ? '<div class="result-gomoku-winner-badge">WIN</div>' : ''}
      </div>
    `;
  };

  return `
    <div class="result-card result-card-gomoku">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>

      <div class="result-gomoku-reason">${reasonLabel}</div>

      <div class="result-gomoku-players">
        ${playerBlock({ side: 'B', nickname: blackNickname, isWinner: blackWon })}
        <div class="result-gomoku-vs">VS</div>
        ${playerBlock({ side: 'W', nickname: whiteNickname, isWinner: whiteWon })}
      </div>

      <div class="result-gomoku-stats">
        <span>${t('총 {0}수', moveCount)}</span>
        <span>·</span>
        <span>${formatDuration(durationMs)}</span>
      </div>

      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 반응속도 게임 전용 결과 HTML (간단한 랭킹 표)
// ============================================

interface ReflexRankEntry {
  peerId: string;
  nickname: string;
  rank: number;
  avgMs: number;       // -1 = 전부 실격
  foulCount: number;
}

interface ClueResultPlayer { peerId: string; nickname: string; suspect: number; out: 'wrong' | 'left' | null; }

function parseClueSummary(summary: Record<string, unknown>): {
  myPeerId: string; winnerId: string | null; answer: number[]; players: ClueResultPlayer[];
} | null {
  if (summary['gameId'] !== 'clue') return null;
  const { myPeerId, winnerId, answer, players: raw } = summary;
  if (typeof myPeerId !== 'string' || !Array.isArray(answer) || !Array.isArray(raw)) return null;
  const players = (raw as Partial<ClueResultPlayer>[])
    .filter((p) => typeof p.peerId === 'string' && typeof p.nickname === 'string' && typeof p.suspect === 'number')
    .map((p) => ({ peerId: p.peerId!, nickname: p.nickname!, suspect: p.suspect!, out: p.out ?? null }));
  return { myPeerId, winnerId: typeof winnerId === 'string' ? winnerId : null, answer: answer as number[], players };
}

function buildClueResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  winnerNickname: string | null;
  answer: number[];
  players: ClueResultPlayer[];
  myPeerId: string;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, winnerNickname, answer, players, myPeerId, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('medal', { size: 58, hue: '#ffb12e' }), title: t('클루 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  // 정답 세 장은 글자로만 보인다. 전용 스타일을 전역 CSS 에 더하지 않으려고 기존 줄 클래스를 쓴다
  const answerHTML = answer.map((card) => escapeHtml(cardName(card))).join(' · ');
  const rowsHTML = players.map((p) => {
    const isMe = p.peerId === myPeerId;
    const state = p.out === 'left' ? t('나감') : p.out === 'wrong' ? t('고발 실패') : t('남음');
    return `
      <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
        <span class="result-tetris-rank-name">${escapeHtml(p.nickname)}</span>
        <span class="result-apple-rank-score">${escapeHtml(state)}</span>
        ${isMe ? meTag() : ''}
      </div>`;
  }).join('');
  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${winnerNickname ? `<div class="result-subtitle">${escapeHtml(winnerNickname)} ${t('승리')}</div>` : ''}
      <div class="result-tetris-rankings">
        <div class="result-tetris-rankings-title">${t('정답')}</div>
        <div class="result-tetris-rank-row"><span class="result-tetris-rank-name">${answerHTML}</span></div>
      </div>
      <div class="result-tetris-rankings">
        <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('참가자')}</div>
        ${rowsHTML}
      </div>
      <div class="result-actions">${buildActionsHTML(isHost)}</div>
    </div>`;
}

function parseReflexSummary(summary: Record<string, unknown>): {
  myPeerId: string;
  rank: number;
  totalPlayers: number;
  rankings: ReflexRankEntry[];
} | null {
  if (summary['gameId'] !== 'reflex') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  const rawRankings = summary['rankings'] as unknown;
  if (!myPeerId || rank === null || totalPlayers === null) return null;

  const rankings: ReflexRankEntry[] = Array.isArray(rawRankings)
    ? (rawRankings as Partial<ReflexRankEntry>[])
        .filter((r) =>
          typeof r.peerId === 'string' &&
          typeof r.nickname === 'string' &&
          typeof r.rank === 'number' &&
          typeof r.avgMs === 'number'
        )
        .map((r) => ({
          peerId: r.peerId!,
          nickname: r.nickname!,
          rank: r.rank!,
          avgMs: r.avgMs!,
          foulCount: typeof r.foulCount === 'number' ? r.foulCount : 0,
        }))
    : [];

  return { myPeerId, rank, totalPlayers, rankings };
}

function buildReflexResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number;
  totalPlayers: number;
  rankings: ReflexRankEntry[];
  myPeerId: string;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, rankings, myPeerId, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('stopwatch', { size: 58, hue: '#5b9dff' }), title: t('반응 대결 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  const myEntry = rankings.find(r => r.peerId === myPeerId);
  const myBlock = isSpectator || !myEntry ? '' : `
    <div class="result-tetris-rank">
      <span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}
    </div>
    <div class="result-apple-myscore">
      <div class="result-apple-myscore-label">${icon('stopwatch', { size: 16, hue: '#5b9dff' })} ${t('내 평균 반응속도')}</div>
      <div class="result-apple-myscore-value">${myEntry.avgMs > 0 ? `${Math.round(myEntry.avgMs)}ms` : '—'}</div>
    </div>
  `;

  const rankingsHTML = rankings.length >= 1 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('최종 랭킹')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        const msText = r.avgMs > 0 ? `${Math.round(r.avgMs)}ms` : t('실격');
        const foulText = r.foulCount > 0 ? ` ${t('(실격 {0})', r.foulCount)}` : '';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${msText}${foulText}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      ${rankingsHTML}

      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 라이어 게임 전용 결과 HTML
// ============================================

interface LiarRankEntry {
  peerId: string;
  nickname: string;
  rank: number;
  score: number;
}

function parseLiarSummary(summary: Record<string, unknown>): {
  myPeerId: string;
  rank: number;
  totalPlayers: number;
  rankings: LiarRankEntry[];
} | null {
  if (summary['gameId'] !== 'liar-game') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  const rawRankings = summary['rankings'] as unknown;
  if (!myPeerId || rank === null || totalPlayers === null) return null;

  const rankings: LiarRankEntry[] = Array.isArray(rawRankings)
    ? (rawRankings as Partial<LiarRankEntry>[])
        .filter((r) =>
          typeof r.peerId === 'string' &&
          typeof r.nickname === 'string' &&
          typeof r.rank === 'number' &&
          typeof r.score === 'number')
        .map((r) => ({ peerId: r.peerId!, nickname: r.nickname!, rank: r.rank!, score: r.score! }))
    : [];

  return { myPeerId, rank, totalPlayers, rankings };
}

function buildLiarResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number;
  totalPlayers: number;
  rankings: LiarRankEntry[];
  myPeerId: string;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, rankings, myPeerId, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('search', { size: 56, hue: '#9c7aeb' }), title: t('라이어 게임 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  const myBlock = isSpectator ? '' : `
    <div class="result-tetris-rank">
      <span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}
    </div>
  `;

  const rankingsHTML = rankings.length >= 1 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('최종 순위')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${t('{0}점', r.score)}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      ${rankingsHTML}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 가짜 화가 전용 결과 HTML (라이어와 동일 구조 — 5라운드 누적 순위)
// ============================================

function parseFakeArtistSummary(summary: Record<string, unknown>): {
  myPeerId: string; rank: number; totalPlayers: number; rankings: LiarRankEntry[];
} | null {
  if (summary['gameId'] !== 'fake-artist') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  const rawRankings = summary['rankings'] as unknown;
  if (!myPeerId || rank === null || totalPlayers === null) return null;
  const rankings: LiarRankEntry[] = Array.isArray(rawRankings)
    ? (rawRankings as Partial<LiarRankEntry>[])
        .filter((r) => typeof r.peerId === 'string' && typeof r.nickname === 'string' && typeof r.rank === 'number' && typeof r.score === 'number')
        .map((r) => ({ peerId: r.peerId!, nickname: r.nickname!, rank: r.rank!, score: r.score! }))
    : [];
  return { myPeerId, rank, totalPlayers, rankings };
}

function buildFakeArtistResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number; totalPlayers: number; rankings: LiarRankEntry[];
  myPeerId: string; isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, rankings, myPeerId, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('pen', { size: 56, hue: '#9c7aeb' }), title: t('가짜 화가 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);
  const myBlock = isSpectator ? '' : `
    <div class="result-tetris-rank">
      <span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}
    </div>
  `;
  const rankingsHTML = rankings.length >= 1 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('최종 순위')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${t('{0}점', r.score)}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';
  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      ${rankingsHTML}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 꼬들 전용 결과 HTML
// ============================================

function parseKordleSummary(summary: Record<string, unknown>): {
  myPeerId: string; rank: number; totalPlayers: number; myScore: number;
  jamoLen: number; rounds: number; rankings: LiarRankEntry[];
} | null {
  if (summary['gameId'] !== 'kordle') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  if (!myPeerId || rank === null || totalPlayers === null) return null;
  const raw = summary['rankings'] as unknown;
  const rankings: LiarRankEntry[] = Array.isArray(raw)
    ? (raw as Partial<LiarRankEntry>[])
        .filter((r) => typeof r.peerId === 'string' && typeof r.nickname === 'string'
          && typeof r.rank === 'number' && typeof r.score === 'number')
        .map((r) => ({ peerId: r.peerId!, nickname: r.nickname!, rank: r.rank!, score: r.score! }))
    : [];
  return {
    myPeerId, rank, totalPlayers,
    myScore: typeof summary['myScore'] === 'number' ? (summary['myScore'] as number) : 0,
    jamoLen: typeof summary['jamoLen'] === 'number' ? (summary['jamoLen'] as number) : 6,
    rounds: typeof summary['rounds'] === 'number' ? (summary['rounds'] as number) : 0,
    rankings,
  };
}

function buildKordleResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number; totalPlayers: number; myScore: number; jamoLen: number; rounds: number;
  rankings: LiarRankEntry[]; myPeerId: string; isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, myScore, jamoLen, rounds, rankings, myPeerId, isHost, isSpectator } = args;
  // 혼자 한 판은 승패가 없으니 중립 타이틀
  const solo = totalPlayers < 2;
  const { emoji, title, titleClass } = isSpectator || solo
    ? { emoji: icon('abc', { size: 58, hue: '#2a9488' }), title: solo ? t('꼬들 연습 종료') : t('꼬들 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);
  const myBlock = isSpectator ? '' : `
    <div class="result-apple-myscore">
      <div class="result-apple-myscore-label">${icon('abc', { size: 16, hue: '#2a9488' })} ${t('자모 {0}칸 · {1}라운드', jamoLen, rounds)}</div>
      <div class="result-apple-myscore-value">${t('{0}점', myScore)}</div>
    </div>
    ${solo ? '' : `<div class="result-tetris-rank"><span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}</div>`}
  `;
  const rankingsHTML = rankings.length >= 2 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('최종 순위')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${t('{0}점', r.score)}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';
  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      ${rankingsHTML}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 지하철 타자 전용 결과 HTML
// ============================================

interface SbRankEntry {
  peerId: string; nickname: string; rank: number;
  timeMs: number | null; kpm: number; mistakes: number; index: number;
}

// ============================================
// 더 마인드 전용 결과 HTML (협동 — 승패가 갈리지 않는다)
// ============================================

interface TmRankEntry { peerId: string; nickname: string; rank: number; played: number }

function parseTheMindSummary(summary: Record<string, unknown>): {
  myPeerId: string; won: boolean; level: number; goal: number;
  lives: number; stars: number; rankings: TmRankEntry[];
} | null {
  if (summary['gameId'] !== 'the-mind') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  if (!myPeerId) return null;
  const num = (k: string): number => (typeof summary[k] === 'number' ? (summary[k] as number) : 0);
  const raw = summary['rankings'] as unknown;
  const rankings: TmRankEntry[] = Array.isArray(raw)
    ? (raw as Partial<TmRankEntry>[])
        .filter((r) => typeof r.peerId === 'string' && typeof r.nickname === 'string')
        .map((r, i) => ({
          peerId: r.peerId!, nickname: r.nickname!,
          rank: typeof r.rank === 'number' ? r.rank : i + 1,
          played: typeof r.played === 'number' ? r.played : 0,
        }))
    : [];
  return {
    myPeerId, won: summary['won'] === true,
    level: num('level'), goal: num('goal'), lives: num('lives'), stars: num('stars'),
    rankings,
  };
}

function buildTheMindResultHTML(args: {
  won: boolean; level: number; goal: number; lives: number;
  rankings: TmRankEntry[]; myPeerId: string; isHost: boolean; isSpectator: boolean;
}): string {
  const { won, level, goal, lives, rankings, myPeerId, isHost, isSpectator } = args;
  // 협동이라 개인 승패가 없다. 다 같이 깼거나 다 같이 못 깼거나
  const emoji = won
    ? icon('trophy', { size: 64, hue: '#ffb020' })
    : icon('medal', { size: 60, hue: '#b3a9bf' });
  const title = won ? t('다 같이 클리어!') : t('여기까지…');
  const titleClass = won ? 'result-title-win' : 'result-title-lose';
  const actionsHTML = buildActionsHTML(isHost);
  const topBlock = `
    <div class="result-apple-myscore">
      <div class="result-apple-myscore-label">${
        won ? t('목표 {0}레벨 전부 통과', goal) : t('도달한 레벨')
      }</div>
      <div class="result-apple-myscore-value">${t('레벨 {0}', level)}</div>
      <div class="result-gomoku-reason">${
        won ? t('생명 {0}개 남기고 성공', lives) : t('생명을 다 썼어요')
      }</div>
    </div>`;
  const rankingsHTML = rankings.length >= 2 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${
        icon('medal', { size: 18, hue: '#ffb12e' })} ${t('누가 많이 냈나')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${t('{0}장', r.played)}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';
  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${isSpectator ? '' : topBlock}
      ${rankingsHTML}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 양세찬 게임 전용 결과 HTML
// ============================================

interface CnRankEntry {
  peerId: string; nickname: string; rank: number;
  word: string; solved: boolean; tries: number;
}

function parseCallMyNameSummary(summary: Record<string, unknown>): {
  myPeerId: string; rank: number; totalPlayers: number; theme: string;
  myWord: string; mySolved: boolean; myTries: number; rankings: CnRankEntry[];
} | null {
  if (summary['gameId'] !== 'call-my-name') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  if (!myPeerId || rank === null || totalPlayers === null) return null;
  const raw = summary['rankings'] as unknown;
  const rankings: CnRankEntry[] = Array.isArray(raw)
    ? (raw as Partial<CnRankEntry>[])
        .filter((r) => typeof r.peerId === 'string' && typeof r.nickname === 'string' && typeof r.rank === 'number')
        .map((r) => ({
          peerId: r.peerId!, nickname: r.nickname!, rank: r.rank!,
          word: typeof r.word === 'string' ? r.word : '',
          solved: r.solved === true,
          tries: typeof r.tries === 'number' ? r.tries : 0,
        }))
    : [];
  return {
    myPeerId, rank, totalPlayers,
    theme: typeof summary['theme'] === 'string' ? (summary['theme'] as string) : '',
    myWord: typeof summary['myWord'] === 'string' ? (summary['myWord'] as string) : '',
    mySolved: summary['mySolved'] === true,
    myTries: typeof summary['myTries'] === 'number' ? (summary['myTries'] as number) : 0,
    rankings,
  };
}

function buildCallMyNameResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number; totalPlayers: number; theme: string;
  myWord: string; mySolved: boolean; myTries: number;
  rankings: CnRankEntry[]; myPeerId: string; isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, theme, myWord, mySolved, myTries,
          rankings, myPeerId, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('medal', { size: 58, hue: '#2a9488' }), title: t('양세찬 게임 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);
  const myBlock = isSpectator ? '' : `
    <div class="result-apple-myscore">
      <div class="result-apple-myscore-label">${t('내 이마에 붙어있던 건')} · ${escapeHtml(t(theme))}</div>
      <div class="result-apple-myscore-value">${escapeHtml(myWord)}</div>
      <div class="result-gomoku-reason">${
        mySolved ? t('{0}번 만에 맞혔어요', myTries) : t('끝내 못 맞혔어요')
      }</div>
    </div>
    <div class="result-tetris-rank"><span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}</div>
  `;
  const rankingsHTML = rankings.length >= 2 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('최종 순위')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${escapeHtml(r.word)} · ${
              r.solved ? t('{0}번', r.tries) : t('실패')
            }</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';
  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      ${rankingsHTML}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

function parseSubwaySummary(summary: Record<string, unknown>): {
  myPeerId: string; rank: number; totalPlayers: number; lineName: string;
  stationCount: number; myTimeMs: number | null; myKpm: number; myMistakes: number;
  rankings: SbRankEntry[];
} | null {
  if (summary['gameId'] !== 'subway-typing') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  if (!myPeerId || rank === null || totalPlayers === null) return null;
  const raw = summary['rankings'] as unknown;
  const rankings: SbRankEntry[] = Array.isArray(raw)
    ? (raw as Partial<SbRankEntry>[])
        .filter((r) => typeof r.peerId === 'string' && typeof r.nickname === 'string' && typeof r.rank === 'number')
        .map((r) => ({
          peerId: r.peerId!, nickname: r.nickname!, rank: r.rank!,
          timeMs: typeof r.timeMs === 'number' ? r.timeMs : null,
          kpm: typeof r.kpm === 'number' ? r.kpm : 0,
          mistakes: typeof r.mistakes === 'number' ? r.mistakes : 0,
          index: typeof r.index === 'number' ? r.index : 0,
        }))
    : [];
  return {
    myPeerId, rank, totalPlayers,
    lineName: typeof summary['lineName'] === 'string' ? (summary['lineName'] as string) : '',
    stationCount: typeof summary['stationCount'] === 'number' ? (summary['stationCount'] as number) : 0,
    myTimeMs: typeof summary['myTimeMs'] === 'number' ? (summary['myTimeMs'] as number) : null,
    myKpm: typeof summary['myKpm'] === 'number' ? (summary['myKpm'] as number) : 0,
    myMistakes: typeof summary['myMistakes'] === 'number' ? (summary['myMistakes'] as number) : 0,
    rankings,
  };
}

/** 기록 표기 — 1:23.4 */
function sbTime(ms: number | null): string {
  if (ms === null) return t('미완주');
  const sec = Math.floor(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}.${String(Math.floor((ms % 1000) / 100))}`;
}

function buildSubwayResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number; totalPlayers: number; lineName: string; stationCount: number;
  myTimeMs: number | null; myKpm: number; myMistakes: number;
  rankings: SbRankEntry[]; myPeerId: string; isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, lineName, stationCount, myTimeMs, myKpm, myMistakes,
          rankings, myPeerId, isHost, isSpectator } = args;
  const solo = totalPlayers < 2;
  const { emoji, title, titleClass } = isSpectator || solo
    ? { emoji: icon('stopwatch', { size: 58, hue: '#2a9488' }),
        title: solo ? t('지하철 타자 기록') : t('지하철 타자 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);
  const myBlock = isSpectator ? '' : `
    <div class="result-apple-myscore">
      <div class="result-apple-myscore-label">${icon('stopwatch', { size: 16, hue: '#2a9488' })} ${escapeHtml(t(lineName))} · ${t('{0}개 역', stationCount)}</div>
      <div class="result-apple-myscore-value">${sbTime(myTimeMs)}</div>
      <div class="result-gomoku-reason">${t('{0} 타/분 · 오타 {1}', myKpm, myMistakes)}</div>
    </div>
    ${solo ? '' : `<div class="result-tetris-rank"><span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}</div>`}
  `;
  const rankingsHTML = rankings.length >= 2 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('최종 순위')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${sbTime(r.timeMs)} · ${t('{0}타', r.kpm)}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';
  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      ${rankingsHTML}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 라면가게 전용 결과 HTML
// ============================================

interface RamenRankEntry {
  peerId: string;
  nickname: string;
  rank: number;
  score: number;
}

function parseRamenSummary(summary: Record<string, unknown>): {
  myPeerId: string;
  rank: number;
  totalPlayers: number;
  myScore: number;
  rankings: RamenRankEntry[];
} | null {
  if (summary['gameId'] !== 'ramen-shop') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  const myScore = typeof summary['myScore'] === 'number' ? (summary['myScore'] as number) : 0;
  const rawRankings = summary['rankings'] as unknown;
  if (!myPeerId || rank === null || totalPlayers === null) return null;

  const rankings: RamenRankEntry[] = Array.isArray(rawRankings)
    ? (rawRankings as Partial<RamenRankEntry>[])
        .filter((r) =>
          typeof r.peerId === 'string' &&
          typeof r.nickname === 'string' &&
          typeof r.rank === 'number' &&
          typeof r.score === 'number')
        .map((r) => ({ peerId: r.peerId!, nickname: r.nickname!, rank: r.rank!, score: r.score! }))
    : [];

  return { myPeerId, rank, totalPlayers, myScore, rankings };
}

function buildRamenResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number;
  totalPlayers: number;
  myScore: number;
  rankings: RamenRankEntry[];
  myPeerId: string;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, myScore, rankings, myPeerId, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('bowl', { size: 58, hue: '#ff9838' }), title: t('라면가게 영업 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  const myBlock = isSpectator ? '' : `
    <div class="result-tetris-rank">
      <span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}
    </div>
    <div class="result-apple-myscore">
      <div class="result-apple-myscore-label">${icon('coin', { size: 16, hue: '#f0a800' })} ${t('내 매출')}</div>
      <div class="result-apple-myscore-value">${t('{0}원', myScore.toLocaleString())}</div>
    </div>
  `;

  const rankingsHTML = rankings.length >= 1 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('매출 순위')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${t('{0}원', r.score.toLocaleString())}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      ${rankingsHTML}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 폭탄 끝말잇기 전용 결과 HTML
// ============================================

interface BombPlayerEntry {
  peerId: string;
  nickname: string;
  survived: boolean;
}

function parseBombSummary(summary: Record<string, unknown>): {
  myPeerId: string;
  loserPeerId: string | null;
  loserNickname: string;
  wordCount: number;
  players: BombPlayerEntry[];
} | null {
  if (summary['gameId'] !== 'bomb-wordchain') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  if (!myPeerId) return null;
  const loserPeerId = typeof summary['loserPeerId'] === 'string' ? (summary['loserPeerId'] as string) : null;
  const loserNickname = typeof summary['loserNickname'] === 'string' ? (summary['loserNickname'] as string) : '?';
  const wordCount = typeof summary['wordCount'] === 'number' ? (summary['wordCount'] as number) : 0;
  const rawPlayers = summary['players'] as unknown;
  const players: BombPlayerEntry[] = Array.isArray(rawPlayers)
    ? (rawPlayers as Partial<BombPlayerEntry>[])
        .filter((p) => typeof p.peerId === 'string' && typeof p.nickname === 'string')
        .map((p) => ({ peerId: p.peerId!, nickname: p.nickname!, survived: !!p.survived }))
    : [];
  return { myPeerId, loserPeerId, loserNickname, wordCount, players };
}

function buildBombResultHTML(args: {
  summary: ReturnType<typeof parseBombSummary>;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const s = args.summary!;
  const { isHost, isSpectator } = args;
  const iLost = !isSpectator && s.loserPeerId === s.myPeerId;
  const emoji = isSpectator
    ? icon('bomb', { size: 58, hue: '#5a5568' })
    : iLost ? icon('burst', { size: 58, hue: '#ff7a3d' }) : icon('trophy', { size: 58, hue: '#ffb020' });
  const title = isSpectator ? t('폭탄 터짐!') : iLost ? t('펑! 내가 폭탄을 들고 있었다') : t('살았다!');
  const titleClass = iLost ? 'result-title-lose' : 'result-title-win';
  const actionsHTML = buildActionsHTML(isHost);

  // 폭발한 사람 먼저(강조), 나머지 생존자.
  const sorted = [...s.players].sort((a, b) => Number(a.survived) - Number(b.survived));

  const rankingsHTML = `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('결과')}</div>
      ${sorted.map((p) => {
        const isMe = p.peerId === s.myPeerId;
        const badgeClass = p.survived ? '' : 'rank-1';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${p.survived ? icon('trophy', { size: 15, hue: '#2f9e44' }) : icon('burst', { size: 15, hue: '#ff7a3d' })}</span>
            <span class="result-tetris-rank-name">${escapeHtml(p.nickname)}</span>
            <span class="result-apple-rank-score">${p.survived ? t('생존') : t('폭발')}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;

  const reasonBadge = `<div class="result-gomoku-reason">${icon('bomb', { size: 15, hue: '#ff7a3d' })} ${t('{0} 폭발 · {1}단어 이어감', escapeHtml(s.loserNickname), s.wordCount)}</div>`;

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${reasonBadge}
      ${rankingsHTML}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 다트 전용 결과 HTML
// ============================================

interface DartsRankEntry {
  peerId: string;
  nickname: string;
  rank: number;
  score: number;
  scoreLabel: string;
}

interface DartsSummary {
  myPeerId: string;
  rank: number;
  totalPlayers: number;
  modeLabel: string;
  winnerNickname: string | null;
  rankings: DartsRankEntry[];
  rounds: number;
}

function parseDartsSummary(summary: Record<string, unknown>): DartsSummary | null {
  if (summary['gameId'] !== 'darts') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  const modeLabel = typeof summary['modeLabel'] === 'string' ? (summary['modeLabel'] as string) : '';
  const winnerNickname = typeof summary['winnerNickname'] === 'string' ? (summary['winnerNickname'] as string) : null;
  const rounds = typeof summary['rounds'] === 'number' ? (summary['rounds'] as number) : 0;
  if (!myPeerId || rank === null || totalPlayers === null) return null;

  const rawRankings = summary['rankings'] as unknown;
  const rankings: DartsRankEntry[] = Array.isArray(rawRankings)
    ? (rawRankings as Partial<DartsRankEntry>[])
        .filter((r) =>
          typeof r.peerId === 'string' &&
          typeof r.nickname === 'string' &&
          typeof r.rank === 'number' &&
          typeof r.score === 'number'
        )
        .map((r) => ({
          peerId: r.peerId!,
          nickname: r.nickname!,
          rank: r.rank!,
          score: r.score!,
          scoreLabel: typeof r.scoreLabel === 'string' ? r.scoreLabel : t('점수'),
        }))
    : [];

  return { myPeerId, rank, totalPlayers, modeLabel, winnerNickname, rankings, rounds };
}

function buildDartsResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  summary: DartsSummary;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, summary, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('target', { size: 58, hue: '#2a9488' }), title: t('다트 대결 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  const myEntry = summary.rankings.find((r) => r.peerId === summary.myPeerId);
  const myBlock = isSpectator || !myEntry ? '' : `
    <div class="result-tetris-rank">
      <span class="result-tetris-rank-num">${summary.rank}</span> / ${t('{0}위', summary.totalPlayers)}
    </div>
    <div class="result-apple-myscore">
      <div class="result-apple-myscore-label">${icon('target', { size: 16, hue: '#2a9488' })} ${escapeHtml(myEntry.scoreLabel)}</div>
      <div class="result-apple-myscore-value">${myEntry.score}</div>
    </div>
  `;

  const rankingsHTML = summary.rankings.length >= 1 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('최종 랭킹')}</div>
      ${summary.rankings.map((r) => {
        const isMe = r.peerId === summary.myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${r.score}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  const modeRoundBadge = summary.rounds > 0
    ? `<div class="result-gomoku-reason">${escapeHtml(t(summary.modeLabel))} · ${t('{0} 라운드', summary.rounds)}</div>`
    : `<div class="result-gomoku-reason">${escapeHtml(summary.modeLabel)}</div>`;

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${modeRoundBadge}
      ${myBlock}
      ${rankingsHTML}

      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 알까기 전용 결과 HTML
// ============================================

interface AlgagiPlayerEntry {
  peerId: string;
  nickname: string;
  liveCount: number;
}

interface AlgagiSummary {
  myPeerId: string;
  winnerNickname: string | null;
  turnCount: number;
  players: AlgagiPlayerEntry[];
}

function parseAlgagiSummary(summary: Record<string, unknown>): AlgagiSummary | null {
  if (summary['gameId'] !== 'algagi') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const winnerNickname = typeof summary['winnerNickname'] === 'string' ? (summary['winnerNickname'] as string) : null;
  const turnCount = typeof summary['turnCount'] === 'number' ? (summary['turnCount'] as number) : 0;
  if (!myPeerId) return null;

  const rawPlayers = summary['players'] as unknown;
  const players: AlgagiPlayerEntry[] = Array.isArray(rawPlayers)
    ? (rawPlayers as Partial<AlgagiPlayerEntry>[])
        .filter((p) =>
          typeof p.peerId === 'string' &&
          typeof p.nickname === 'string' &&
          typeof p.liveCount === 'number',
        )
        .map((p) => ({
          peerId: p.peerId!,
          nickname: p.nickname!,
          liveCount: p.liveCount!,
        }))
    : [];

  return { myPeerId, winnerNickname, turnCount, players };
}

function buildAlgagiResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  summary: AlgagiSummary;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, summary, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('shape-circle', { size: 56, hue: '#9a86c0' }), title: t('알까기 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  // 살아있는 알 많은 순 정렬 (= 우승자 먼저). 동률이면 닉네임 사전순.
  const sorted = [...summary.players].sort((a, b) => {
    if (b.liveCount !== a.liveCount) return b.liveCount - a.liveCount;
    return a.nickname.localeCompare(b.nickname);
  });

  const rankingsHTML = `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('남은 알')}</div>
      ${sorted.map((p, idx) => {
        const isMe = p.peerId === summary.myPeerId;
        const isWinner = summary.winnerNickname !== null && p.nickname === summary.winnerNickname;
        const badgeClass = isWinner ? 'rank-1' : '';
        const rankNum = isWinner ? 1 : idx + 1;
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${rankNum}</span>
            <span class="result-tetris-rank-name">${escapeHtml(p.nickname)}</span>
            <span class="result-apple-rank-score">${p.liveCount === 0 ? 'OUT' : t('{0}개', p.liveCount)}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;

  const reasonBadge = summary.winnerNickname
    ? `<div class="result-gomoku-reason">${t('{0} 승리 · {1}턴 진행', escapeHtml(summary.winnerNickname), summary.turnCount)}</div>`
    : `<div class="result-gomoku-reason">${t('무승부 · {0}턴 진행', summary.turnCount)}</div>`;

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${reasonBadge}
      ${rankingsHTML}

      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 끝말잇기 전용 결과 HTML
// ============================================

interface WordChainPlayerEntry {
  peerId: string;
  nickname: string;
  alive: boolean;
  outReason: string | null;
}

interface WordChainSummary {
  myPeerId: string;
  winnerNickname: string | null;
  totalRounds: number;
  players: WordChainPlayerEntry[];
}

function parseWordChainSummary(summary: Record<string, unknown>): WordChainSummary | null {
  if (summary['gameId'] !== 'word-chain') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const winnerNickname = typeof summary['winnerNickname'] === 'string' ? (summary['winnerNickname'] as string) : null;
  const totalRounds = typeof summary['totalRounds'] === 'number' ? (summary['totalRounds'] as number) : 0;
  if (!myPeerId) return null;

  const rawPlayers = summary['players'] as unknown;
  const players: WordChainPlayerEntry[] = Array.isArray(rawPlayers)
    ? (rawPlayers as Array<Partial<WordChainPlayerEntry>>)
        .filter((p) => typeof p.peerId === 'string' && typeof p.nickname === 'string')
        .map((p) => ({
          peerId: p.peerId!,
          nickname: p.nickname!,
          alive: !!p.alive,
          outReason: typeof p.outReason === 'string' ? p.outReason : null,
        }))
    : [];

  return { myPeerId, winnerNickname, totalRounds, players };
}

function wcReasonLabel(reason: string | null): string {
  switch (reason) {
    case 'timeout':    return t('시간 초과');
    case 'invalid':    return t('잘못된 형식');
    case 'wrongStart': return t('시작 글자 틀림');
    case 'duplicate':  return t('중복 사용');
    case 'notInDict':  return t('사전에 없음');
    default:           return '';
  }
}

function buildWordChainResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  summary: WordChainSummary;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, summary, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('abc', { size: 58, hue: '#5b9dff' }), title: t('끝말잇기 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  // 생존자 먼저, 그 다음 탈락자. 같은 그룹 안에선 닉네임 순.
  const sorted = [...summary.players].sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    return a.nickname.localeCompare(b.nickname);
  });

  const rankingsHTML = `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('결과')}</div>
      ${sorted.map((p, idx) => {
        const isMe = p.peerId === summary.myPeerId;
        const isWinner = summary.winnerNickname !== null && p.nickname === summary.winnerNickname;
        const badgeClass = isWinner ? 'rank-1' : '';
        const rankNum = isWinner ? 1 : idx + 1;
        const status = p.alive
          ? `${icon('trophy', { size: 14, hue: '#ffb020' })} ${t('생존')}`
          : `${icon('skull', { size: 14, hue: '#b3a9bf' })} ${wcReasonLabel(p.outReason)}`;
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${rankNum}</span>
            <span class="result-tetris-rank-name">${escapeHtml(p.nickname)}</span>
            <span class="result-apple-rank-score">${status}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;

  const reasonBadge = summary.winnerNickname
    ? `<div class="result-gomoku-reason">${t('{0} 승리 · {1}단어 진행', escapeHtml(summary.winnerNickname), summary.totalRounds)}</div>`
    : `<div class="result-gomoku-reason">${t('무승부 · {0}단어 진행', summary.totalRounds)}</div>`;

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${reasonBadge}
      ${rankingsHTML}

      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 그림 퀴즈 전용 결과 HTML
// ============================================

interface DrawQuizRankEntry {
  peerId: string;
  nickname: string;
  score: number;
  rank: number;
}

interface DrawQuizSummary {
  myPeerId: string;
  coWinnerNicknames: string[];
  isCoWin: boolean;
  rankings: DrawQuizRankEntry[];
}

function parseDrawQuizSummary(summary: Record<string, unknown>): DrawQuizSummary | null {
  if (summary['gameId'] !== 'draw-quiz') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  if (!myPeerId) return null;

  const rawWinners = summary['coWinnerNicknames'] as unknown;
  const coWinnerNicknames: string[] = Array.isArray(rawWinners)
    ? (rawWinners as unknown[]).filter((w): w is string => typeof w === 'string')
    : [];

  const rawRankings = summary['rankings'] as unknown;
  const rankings: DrawQuizRankEntry[] = Array.isArray(rawRankings)
    ? (rawRankings as Array<Partial<DrawQuizRankEntry>>)
        .filter((r) => typeof r.peerId === 'string' && typeof r.nickname === 'string' && typeof r.score === 'number')
        .map((r) => ({ peerId: r.peerId!, nickname: r.nickname!, score: r.score!, rank: typeof r.rank === 'number' ? r.rank : 0 }))
    : [];

  return { myPeerId, coWinnerNicknames, isCoWin: summary['isCoWin'] === true, rankings };
}

function buildDrawQuizResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  summary: DrawQuizSummary;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, summary, isHost, isSpectator } = args;
  // 공동 우승이면 승리 타이틀을 "공동 우승" 으로 (내가 그 안에 들면 강조)
  let visuals = isSpectator
    ? { emoji: icon('pen', { size: 56, hue: '#a06bff' }), title: t('그림 퀴즈 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  if (!isSpectator && summary.isCoWin && myWinner === 'me') {
    visuals = { emoji: icon('trophy', { size: 68, hue: '#ffb020' }), title: t('공동 우승!'), titleClass: 'result-title-win' };
  }
  const { emoji, title, titleClass } = visuals;
  const actionsHTML = buildActionsHTML(isHost);

  const rankingsHTML = `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('맞춘 개수')}</div>
      ${summary.rankings.map((r) => {
        const isMe = r.peerId === summary.myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${t('{0}개', r.score)}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;

  const reasonBadge = summary.coWinnerNicknames.length === 0
    ? `<div class="result-gomoku-reason">${t('무승부')} ${icon('handshake', { size: 15, hue: '#9db4d6' })}</div>`
    : summary.coWinnerNicknames.length >= 2
      ? `<div class="result-gomoku-reason">${icon('handshake', { size: 15, hue: '#2f9e44' })} ${t('공동 우승 · {0}', summary.coWinnerNicknames.map(escapeHtml).join(', '))}</div>`
      : `<div class="result-gomoku-reason">${t('{0} 우승', escapeHtml(summary.coWinnerNicknames[0]!))} ${icon('trophy', { size: 15, hue: '#ffb020' })}</div>`;

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${reasonBadge}
      ${rankingsHTML}

      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 포트리스 전용 결과 HTML
// ============================================

interface FortressRankEntry {
  peerId: string;
  nickname: string;
  hp: number;
  rank: number;
}

interface FortressSummary {
  myPeerId: string;
  coWinnerNicknames: string[];
  isCoWin: boolean;
  rankings: FortressRankEntry[];
}

function parseFortressSummary(summary: Record<string, unknown>): FortressSummary | null {
  if (summary['gameId'] !== 'fortress') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  if (!myPeerId) return null;
  const rawWinners = summary['coWinnerNicknames'] as unknown;
  const coWinnerNicknames: string[] = Array.isArray(rawWinners)
    ? (rawWinners as unknown[]).filter((w): w is string => typeof w === 'string')
    : [];
  const rawRankings = summary['rankings'] as unknown;
  const rankings: FortressRankEntry[] = Array.isArray(rawRankings)
    ? (rawRankings as Array<Partial<FortressRankEntry>>)
        .filter((r) => typeof r.peerId === 'string' && typeof r.nickname === 'string' && typeof r.hp === 'number')
        .map((r) => ({ peerId: r.peerId!, nickname: r.nickname!, hp: r.hp!, rank: typeof r.rank === 'number' ? r.rank : 0 }))
    : [];
  return { myPeerId, coWinnerNicknames, isCoWin: summary['isCoWin'] === true, rankings };
}

function buildFortressResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  summary: FortressSummary;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, summary, isHost, isSpectator } = args;
  let visuals = isSpectator
    ? { emoji: icon('burst', { size: 58, hue: '#ff7a3d' }), title: t('포트리스 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  if (!isSpectator && summary.isCoWin && myWinner === 'me') {
    visuals = { emoji: icon('trophy', { size: 68, hue: '#ffb020' }), title: t('공동 우승!'), titleClass: 'result-title-win' };
  }
  const { emoji, title, titleClass } = visuals;
  const actionsHTML = buildActionsHTML(isHost);

  const rankingsHTML = `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('결과')}</div>
      ${summary.rankings.map((r) => {
        const isMe = r.peerId === summary.myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        const status = r.hp > 0 ? `${icon('heart', { size: 14, hue: '#e0533f' })} ${r.hp}` : `${icon('burst', { size: 14, hue: '#b3a9bf' })} ${t('파괴')}`;
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${status}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;

  const reasonBadge = summary.coWinnerNicknames.length === 0
    ? `<div class="result-gomoku-reason">${t('무승부')} ${icon('handshake', { size: 15, hue: '#9db4d6' })}</div>`
    : summary.coWinnerNicknames.length >= 2
      ? `<div class="result-gomoku-reason">${icon('handshake', { size: 15, hue: '#2f9e44' })} ${t('공동 우승 · {0}', summary.coWinnerNicknames.map(escapeHtml).join(', '))}</div>`
      : `<div class="result-gomoku-reason">${t('{0} 승리', escapeHtml(summary.coWinnerNicknames[0]!))} ${icon('trophy', { size: 15, hue: '#ffb020' })}</div>`;

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${reasonBadge}
      ${rankingsHTML}

      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 똥 피하기 전용 결과 HTML
// ============================================

interface DodgeRankEntry {
  peerId: string;
  nickname: string;
  rank: number;
  survivalMs: number;
}

interface DodgeSummary {
  myPeerId: string;
  totalPlayers: number;
  rankings: DodgeRankEntry[];
}

function parseDodgeSummary(summary: Record<string, unknown>): DodgeSummary | null {
  if (summary['gameId'] !== 'dodge') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  if (!myPeerId || totalPlayers === null) return null;
  const rawRankings = summary['rankings'] as unknown;
  const rankings: DodgeRankEntry[] = Array.isArray(rawRankings)
    ? (rawRankings as Array<Partial<DodgeRankEntry>>)
        .filter((r) =>
          typeof r.peerId === 'string' &&
          typeof r.nickname === 'string' &&
          typeof r.rank === 'number' &&
          typeof r.survivalMs === 'number')
        .map((r) => ({ peerId: r.peerId!, nickname: r.nickname!, rank: r.rank!, survivalMs: r.survivalMs! }))
    : [];
  return { myPeerId, totalPlayers, rankings };
}

function buildDodgeResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  summary: DodgeSummary;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, summary, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('poop', { size: 58, hue: '#b58a5a' }), title: t('똥 피하기 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  const myEntry = summary.rankings.find((r) => r.peerId === summary.myPeerId);
  const myBlock = isSpectator || !myEntry ? '' : `
    <div class="result-tetris-rank">
      <span class="result-tetris-rank-num">${myEntry.rank}</span> / ${t('{0}위', summary.totalPlayers)}
    </div>
    <div class="result-apple-myscore">
      <div class="result-apple-myscore-label">${icon('stopwatch', { size: 16, hue: '#5b9dff' })} ${t('내 생존시간')}</div>
      <div class="result-apple-myscore-value">${t('{0}초', (myEntry.survivalMs / 1000).toFixed(1))}</div>
    </div>
  `;

  const rankingsHTML = summary.rankings.length >= 1 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('생존 순위')}</div>
      ${summary.rankings.map((r) => {
        const isMe = r.peerId === summary.myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${t('{0}초', (r.survivalMs / 1000).toFixed(1))}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      ${rankingsHTML}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 브루마블 전용 결과 HTML (최종 자산 순위)
// ============================================

/** money=현금 / estate=부동산(다 팔면 들어오는 돈) / assets=총자산 */
interface BMResultEntry { peerId: string; nickname: string; money: number; estate: number; assets: number; bankrupt: boolean; }

function parseBlueMarbleSummary(summary: Record<string, unknown>): {
  myPeerId: string; winnerPeerId: string | null; players: BMResultEntry[];
} | null {
  if (summary['gameId'] !== 'blue-marble') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  if (!myPeerId) return null;
  const raw = summary['players'] as unknown;
  const players: BMResultEntry[] = Array.isArray(raw)
    ? (raw as Array<Partial<BMResultEntry>>)
        .filter((p) => typeof p.peerId === 'string' && typeof p.nickname === 'string' && typeof p.money === 'number')
        .map((p) => {
          const money = p.money!;
          const estate = typeof p.estate === 'number' ? p.estate : 0;
          return {
            peerId: p.peerId!, nickname: p.nickname!, money, estate,
            assets: typeof p.assets === 'number' ? p.assets : money + estate,
            bankrupt: !!p.bankrupt,
          };
        })
    : [];
  if (!players.length) return null;
  const winnerPeerId = typeof summary['winnerPeerId'] === 'string' ? (summary['winnerPeerId'] as string) : null;
  return { myPeerId, winnerPeerId, players };
}

function buildBlueMarbleResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  summary: ReturnType<typeof parseBlueMarbleSummary>;
  isHost: boolean;
  isSpectator: boolean;
}): string {
  const { myWinner, summary, isHost, isSpectator } = args;
  if (!summary) return '';
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('globe', { size: 60, hue: '#9db4d6' }), title: t('브루마블 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);
  // 총자산 순위 (파산은 뒤로). 현금만으로 매기면 땅에 다 박은 사람이 억울하게 밀린다
  const ranked = [...summary.players].sort((a, b) => (a.bankrupt ? 1 : 0) - (b.bankrupt ? 1 : 0) || b.assets - a.assets);
  const asset = (p: BMResultEntry): string => (p.bankrupt ? t('파산') : `₩${p.assets.toLocaleString()}`);
  const breakdown = (p: BMResultEntry): string => (p.bankrupt ? ''
    : `<span class="result-bm-sub">${t('현금 ₩{0} · 부동산 ₩{1}', p.money.toLocaleString(), p.estate.toLocaleString())}</span>`);
  const rowsHTML = ranked.map((p, idx) => {
    const rank = idx + 1;
    const isMe = p.peerId === summary.myPeerId;
    const isWin = p.peerId === summary.winnerPeerId;
    const badgeClass = rank <= 3 ? `rank-${rank}` : '';
    return `
      <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
        <span class="result-tetris-rank-badge ${badgeClass}">${rank}</span>
        <span class="result-tetris-rank-name">${isWin ? icon('crown', { size: 15, hue: '#ffb020' }) + ' ' : ''}${escapeHtml(p.nickname)}</span>
        <span class="result-apple-rank-score">${asset(p)}</span>
        ${isMe ? meTag() : ''}
      </div>`;
  }).join('');
  const myEntry = ranked.find((p) => p.peerId === summary.myPeerId);
  const myBlock = isSpectator || !myEntry ? '' : `
    <div class="result-apple-myscore">
      <div class="result-apple-myscore-label">${icon('chart', { size: 16, hue: '#5b9dff' })} ${t('내 최종 총자산')}</div>
      <div class="result-apple-myscore-value">${asset(myEntry)}</div>
      ${breakdown(myEntry)}
    </div>`;
  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      <div class="result-tetris-rankings">
        <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('자산 순위')}</div>
        ${rowsHTML}
      </div>
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 원카드 전용 결과 HTML
// ============================================

interface OneCardRankEntry { peerId: string; nickname: string; rank: number; }

function parseOneCardSummary(summary: Record<string, unknown>): {
  myPeerId: string; rank: number; totalPlayers: number; rankings: OneCardRankEntry[];
} | null {
  if (summary['gameId'] !== 'onecard') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  if (!myPeerId || rank === null || totalPlayers === null) return null;
  const raw = summary['rankings'] as unknown;
  const rankings: OneCardRankEntry[] = Array.isArray(raw)
    ? (raw as Partial<OneCardRankEntry>[])
        .filter((r) => typeof r.peerId === 'string' && typeof r.nickname === 'string' && typeof r.rank === 'number')
        .map((r) => ({ peerId: r.peerId!, nickname: r.nickname!, rank: r.rank! }))
    : [];
  return { myPeerId, rank, totalPlayers, rankings };
}

function buildOneCardResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number; totalPlayers: number; rankings: OneCardRankEntry[];
  myPeerId: string; isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, rankings, myPeerId, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('games', { size: 56, hue: '#2a9488' }), title: t('원카드 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  const myBlock = isSpectator ? '' : `
    <div class="result-tetris-rank">
      <span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}
    </div>
  `;
  const last = totalPlayers;
  const rankingsHTML = rankings.length >= 1 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('순위 (먼저 비운 순)')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        const tag = r.rank === last ? `🃏 ${t('꼴등')}` : t('{0}등', r.rank);
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${tag}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      ${rankingsHTML}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}


// ============================================
// 다빈치 코드 전용 결과 HTML
// ============================================

interface CodenamesPlayer { peerId: string; nickname: string; team: 'red' | 'blue'; spymaster: boolean }

function parseCodenamesSummary(summary: Record<string, unknown>): {
  myPeerId: string; winnerTeam: 'red' | 'blue'; myTeam: 'red' | 'blue' | null;
  players: CodenamesPlayer[]; left: { red: number; blue: number };
} | null {
  if (summary['gameId'] !== 'codenames') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const winnerTeam = summary['winnerTeam'] === 'red' || summary['winnerTeam'] === 'blue'
    ? (summary['winnerTeam'] as 'red' | 'blue') : null;
  if (!myPeerId || !winnerTeam) return null;
  const raw = summary['players'] as unknown;
  const players: CodenamesPlayer[] = Array.isArray(raw)
    ? (raw as Partial<CodenamesPlayer>[])
        .filter((p) => typeof p.peerId === 'string' && typeof p.nickname === 'string'
          && (p.team === 'red' || p.team === 'blue'))
        .map((p) => ({ peerId: p.peerId!, nickname: p.nickname!, team: p.team!, spymaster: p.spymaster === true }))
    : [];
  const rawLeft = summary['left'] as { red?: unknown; blue?: unknown } | undefined;
  return {
    myPeerId, winnerTeam,
    myTeam: summary['myTeam'] === 'red' || summary['myTeam'] === 'blue'
      ? (summary['myTeam'] as 'red' | 'blue') : null,
    players,
    left: {
      red: typeof rawLeft?.red === 'number' ? rawLeft.red : 0,
      blue: typeof rawLeft?.blue === 'number' ? rawLeft.blue : 0,
    },
  };
}

function buildCodenamesResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  winnerTeam: 'red' | 'blue'; myTeam: 'red' | 'blue' | null;
  players: CodenamesPlayer[]; left: { red: number; blue: number };
  myPeerId: string; isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, winnerTeam, myTeam, players, left, myPeerId, isHost, isSpectator } = args;
  const label = (team: 'red' | 'blue'): string => (team === 'red' ? t('빨강') : t('파랑'));
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('games', { size: 56, hue: '#2a9488' }), title: t('{0} 팀 승리', label(winnerTeam)), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  const myBlock = isSpectator || !myTeam ? '' : `
    <div class="result-tetris-rank">${t('{0} 팀', label(myTeam))}</div>
  `;
  // 팀별로 묶어서 보여준다 — 누가 스파이마스터였는지가 제일 궁금하다
  const teamBlock = (team: 'red' | 'blue'): string => `
    <div class="result-tetris-rank-row ${team === winnerTeam ? 'is-me' : ''}">
      <span class="result-tetris-rank-badge ${team === winnerTeam ? 'rank-1' : ''}">${label(team)}</span>
      <span class="result-tetris-rank-name">${players.filter((p) => p.team === team)
        .map((p) => `${escapeHtml(p.nickname)}${p.spymaster ? ` · ${t('스파이마스터')}` : ''}${
          p.peerId === myPeerId ? ` ${t('(나)')}` : ''}`).join(', ')}</span>
      <span class="result-apple-rank-score">${team === winnerTeam ? t('승리') : t('{0}장 남김', left[team])}</span>
    </div>`;

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      <div class="result-tetris-rankings">
        <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('팀')}</div>
        ${teamBlock('red')}
        ${teamBlock('blue')}
      </div>
      ${actionsHTML}
    </div>
  `;
}

interface KrakenPlayer { peerId: string; nickname: string; role: 'crew' | 'pirate' }

function parseKrakenSummary(summary: Record<string, unknown>): {
  myPeerId: string; winnerRole: 'crew' | 'pirate' | null; myRole: 'crew' | 'pirate' | null;
  players: KrakenPlayer[]; treasureFound: number; totalTreasure: number; round: number;
} | null {
  if (summary['gameId'] !== 'kraken') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  if (!myPeerId) return null;
  const role = (v: unknown): 'crew' | 'pirate' | null => (v === 'crew' || v === 'pirate' ? v : null);
  const raw = summary['players'] as unknown;
  const players: KrakenPlayer[] = Array.isArray(raw)
    ? (raw as Partial<KrakenPlayer>[])
        .filter((p) => typeof p.peerId === 'string' && typeof p.nickname === 'string' && role(p.role) !== null)
        .map((p) => ({ peerId: p.peerId!, nickname: p.nickname!, role: p.role! }))
    : [];
  const found = summary['found'] as { treasure?: unknown } | undefined;
  const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
  return {
    myPeerId,
    winnerRole: role(summary['winnerRole']),
    myRole: role(summary['myRole']),
    players,
    treasureFound: num(found?.treasure),
    totalTreasure: num(summary['totalTreasure']),
    round: num(summary['round']),
  };
}

/** 이 게임의 결과 화면에서 제일 궁금한 건 "누가 해적이었냐" — 역할을 진영별로 묶어 보여준다 */
function buildKrakenResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  winnerRole: 'crew' | 'pirate' | null; myRole: 'crew' | 'pirate' | null;
  players: KrakenPlayer[]; treasureFound: number; totalTreasure: number; round: number;
  myPeerId: string; isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, winnerRole, myRole, players, treasureFound, totalTreasure, round,
    myPeerId, isHost, isSpectator } = args;
  const label = (r: 'crew' | 'pirate'): string => (r === 'crew' ? t('탐험대') : t('해적'));
  const { emoji, title, titleClass } = isSpectator || !winnerRole
    ? {
        emoji: icon('games', { size: 56, hue: '#2a9488' }),
        title: winnerRole ? t('{0} 승리', label(winnerRole)) : t('승부 없이 끝났어요'),
        titleClass: 'result-title-draw',
      }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  const myBlock = isSpectator || !myRole ? '' : `
    <div class="result-tetris-rank">${t('내 정체')} · ${label(myRole)}</div>
  `;
  const roleBlock = (r: 'crew' | 'pirate'): string => {
    const mates = players.filter((p) => p.role === r);
    if (mates.length === 0) return '';
    return `
    <div class="result-tetris-rank-row ${r === winnerRole ? 'is-me' : ''}">
      <span class="result-tetris-rank-badge ${r === winnerRole ? 'rank-1' : ''}">${label(r)}</span>
      <span class="result-tetris-rank-name">${mates
        .map((p) => `${escapeHtml(p.nickname)}${p.peerId === myPeerId ? ` ${t('(나)')}` : ''}`).join(', ')}</span>
      <span class="result-apple-rank-score">${r === winnerRole ? t('승리') : ''}</span>
    </div>`;
  };

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      <div class="result-tetris-rank">${t('{0}라운드까지 · 보물 {1}/{2} 발견', round, treasureFound, totalTreasure)}</div>
      <div class="result-tetris-rankings">
        <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('정체')}</div>
        ${roleBlock('crew')}
        ${roleBlock('pirate')}
      </div>
      ${actionsHTML}
    </div>
  `;
}

interface RummikubRankEntry {
  peerId: string; nickname: string; rank: number; left: number; penalty: number;
}

function parseRummikubSummary(summary: Record<string, unknown>): {
  myPeerId: string; rank: number; totalPlayers: number;
  myLeft: number; myPenalty: number; rankings: RummikubRankEntry[];
} | null {
  if (summary['gameId'] !== 'rummikub') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  if (!myPeerId || rank === null || totalPlayers === null) return null;
  const raw = summary['rankings'] as unknown;
  const rankings: RummikubRankEntry[] = Array.isArray(raw)
    ? (raw as Partial<RummikubRankEntry>[])
        .filter((r) => typeof r.peerId === 'string' && typeof r.nickname === 'string' && typeof r.rank === 'number')
        .map((r) => ({
          peerId: r.peerId!, nickname: r.nickname!, rank: r.rank!,
          left: typeof r.left === 'number' ? r.left : 0,
          penalty: typeof r.penalty === 'number' ? r.penalty : 0,
        }))
    : [];
  return {
    myPeerId, rank, totalPlayers,
    myLeft: typeof summary['myLeft'] === 'number' ? (summary['myLeft'] as number) : 0,
    myPenalty: typeof summary['myPenalty'] === 'number' ? (summary['myPenalty'] as number) : 0,
    rankings,
  };
}

function buildRummikubResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number; totalPlayers: number; myLeft: number; myPenalty: number;
  rankings: RummikubRankEntry[]; myPeerId: string; isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, myLeft, myPenalty, rankings, myPeerId, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('games', { size: 56, hue: '#2a9488' }), title: t('루미큐브 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  const myBlock = isSpectator ? '' : `
    <div class="result-tetris-rank">
      <span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}
    </div>
    <div class="result-tetris-stats">
      <div class="result-tetris-stat"><span>${t('남은 타일')}</span><b>${t('{0}장', myLeft)}</b></div>
      <div class="result-tetris-stat"><span>${t('벌점')}</span><b>${myPenalty}</b></div>
    </div>
  `;
  // 순위는 남은 타일 벌점이 적은 순. 다 낸 사람이 0점으로 1등이다.
  const rankingsHTML = rankings.length >= 1 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('순위 (벌점 적은 순)')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        const tag = r.left === 0 ? t('손패 비움!') : t('{0}장 · {1}점', r.left, r.penalty);
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${tag}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      ${rankingsHTML}
      ${actionsHTML}
    </div>
  `;
}

interface DavinciRankEntry { peerId: string; nickname: string; rank: number; }

function parseDavinciSummary(summary: Record<string, unknown>): {
  myPeerId: string; rank: number; totalPlayers: number; rankings: DavinciRankEntry[];
} | null {
  if (summary['gameId'] !== 'davinci-code') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  if (!myPeerId || rank === null || totalPlayers === null) return null;
  const raw = summary['rankings'] as unknown;
  const rankings: DavinciRankEntry[] = Array.isArray(raw)
    ? (raw as Partial<DavinciRankEntry>[])
        .filter((r) => typeof r.peerId === 'string' && typeof r.nickname === 'string' && typeof r.rank === 'number')
        .map((r) => ({ peerId: r.peerId!, nickname: r.nickname!, rank: r.rank! }))
    : [];
  return { myPeerId, rank, totalPlayers, rankings };
}

function buildDavinciResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number; totalPlayers: number; rankings: DavinciRankEntry[];
  myPeerId: string; isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, rankings, myPeerId, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('search', { size: 56, hue: '#2a9488' }), title: t('다빈치 코드 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  const myBlock = isSpectator ? '' : `
    <div class="result-tetris-rank">
      <span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}
    </div>
  `;
  // 순위는 점수가 아니라 "닫힌 타일을 끝까지 지킨 순서"다. 1등이 최후 생존자.
  const rankingsHTML = rankings.length >= 1 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('순위 (오래 버틴 순)')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        const tag = r.rank === 1 ? t('최후 생존') : t('{0}등', r.rank);
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${tag}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      ${rankingsHTML}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}


// ============================================
// 페루도 전용 결과 HTML
// ============================================

interface PerudoRankEntry { peerId: string; nickname: string; rank: number; }

function parsePerudoSummary(summary: Record<string, unknown>): {
  myPeerId: string; rank: number; totalPlayers: number; rankings: PerudoRankEntry[];
} | null {
  if (summary['gameId'] !== 'perudo') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const rank = typeof summary['rank'] === 'number' ? (summary['rank'] as number) : null;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : null;
  if (!myPeerId || rank === null || totalPlayers === null) return null;
  const raw = summary['rankings'] as unknown;
  const rankings: PerudoRankEntry[] = Array.isArray(raw)
    ? (raw as Partial<PerudoRankEntry>[])
        .filter((r) => typeof r.peerId === 'string' && typeof r.nickname === 'string' && typeof r.rank === 'number')
        .map((r) => ({ peerId: r.peerId!, nickname: r.nickname!, rank: r.rank! }))
    : [];
  return { myPeerId, rank, totalPlayers, rankings };
}

function buildPerudoResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number; totalPlayers: number; rankings: PerudoRankEntry[];
  myPeerId: string; isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, rankings, myPeerId, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('search', { size: 56, hue: '#2a9488' }), title: t('페루도 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  const myBlock = isSpectator ? '' : `
    <div class="result-tetris-rank">
      <span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}
    </div>
  `;
  // 점수가 아니라 "주사위를 끝까지 지킨 순서"다. 1등이 최후 생존자.
  const rankingsHTML = rankings.length >= 1 ? `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('순위 (오래 버틴 순)')}</div>
      ${rankings.map((r) => {
        const isMe = r.peerId === myPeerId;
        const badgeClass = r.rank <= 3 ? `rank-${r.rank}` : '';
        const tag = r.rank === 1 ? t('최후 생존') : t('{0}등', r.rank);
        return `
          <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
            <span class="result-tetris-rank-badge ${badgeClass}">${r.rank}</span>
            <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
            <span class="result-apple-rank-score">${tag}</span>
            ${isMe ? meTag() : ''}
          </div>
        `;
      }).join('')}
    </div>
  ` : '';

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      ${rankingsHTML}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}


// ============================================
// 인디언 포커 전용 결과 HTML
// ============================================

interface IndianPokerRankEntry { peerId: string; nickname: string; rank: number; chips: number; left: boolean; }

function parseIndianPokerSummary(summary: Record<string, unknown>): {
  myPeerId: string; rank: number; totalPlayers: number; rankings: IndianPokerRankEntry[];
} | null {
  if (summary['gameId'] !== 'indian-poker') return null;
  const { myPeerId, rank, totalPlayers, rankings: raw } = summary;
  if (typeof myPeerId !== 'string' || typeof rank !== 'number' || typeof totalPlayers !== 'number') return null;
  const rankings = Array.isArray(raw)
    ? (raw as Partial<IndianPokerRankEntry>[])
        .filter((r) => typeof r.peerId === 'string' && typeof r.nickname === 'string'
          && typeof r.rank === 'number' && typeof r.chips === 'number')
        .map((r) => ({ peerId: r.peerId!, nickname: r.nickname!, rank: r.rank!, chips: r.chips!, left: r.left === true }))
    : [];
  return { myPeerId, rank, totalPlayers, rankings };
}

function buildIndianPokerResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  rank: number; totalPlayers: number; rankings: IndianPokerRankEntry[];
  myPeerId: string; isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, rank, totalPlayers, rankings, myPeerId, isHost, isSpectator } = args;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('search', { size: 56, hue: '#2a9488' }), title: t('인디언 포커 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);

  const myBlock = isSpectator ? '' : `
    <div class="result-tetris-rank">
      <span class="result-tetris-rank-num">${rank}</span> / ${t('{0}위', totalPlayers)}
    </div>
  `;
  const rowsHTML = rankings.map((r) => {
    const isMe = r.peerId === myPeerId;
    // 나간 사람은 칩이 많아도 아래에 온다. 표시가 없으면 순서가 틀려 보인다
    const chips = r.left ? t('나감 · {0}개', r.chips) : t('{0}개', r.chips);
    return `
      <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
        <span class="result-tetris-rank-badge ${r.rank <= 3 ? `rank-${r.rank}` : ''}">${r.rank}</span>
        <span class="result-tetris-rank-name">${escapeHtml(r.nickname)}</span>
        <span class="result-apple-rank-score">${chips}</span>
        ${isMe ? meTag() : ''}
      </div>
    `;
  }).join('');

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${myBlock}
      <div class="result-tetris-rankings">
        <div class="result-tetris-rankings-title">${icon('medal', { size: 18, hue: '#ffb12e' })} ${t('순위 (칩 많은 순)')}</div>
        ${rowsHTML}
      </div>
      <div class="result-actions">
        ${buildActionsHTML(isHost)}
      </div>
    </div>
  `;
}


// ============================================
// 통아저씨 전용 결과 HTML
// ============================================

function parsePopUpPirateSummary(summary: Record<string, unknown>): {
  myPeerId: string; loserPeerId: string; loserNickname: string;
  stabCount: number; totalPlayers: number;
} | null {
  if (summary['gameId'] !== 'pop-up-pirate') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const loserPeerId = typeof summary['loserPeerId'] === 'string' ? (summary['loserPeerId'] as string) : null;
  const loserNickname = typeof summary['loserNickname'] === 'string' ? (summary['loserNickname'] as string) : null;
  if (!myPeerId || !loserPeerId || !loserNickname) return null;
  const stabCount = typeof summary['stabCount'] === 'number' ? (summary['stabCount'] as number) : 0;
  const totalPlayers = typeof summary['totalPlayers'] === 'number' ? (summary['totalPlayers'] as number) : 0;
  return { myPeerId, loserPeerId, loserNickname, stabCount, totalPlayers };
}

function buildPopUpPirateResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  myPeerId: string; loserPeerId: string; loserNickname: string;
  stabCount: number; totalPlayers: number;
  isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, myPeerId, loserPeerId, loserNickname, stabCount, isHost, isSpectator } = args;
  const iAmLoser = myPeerId === loserPeerId;
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('search', { size: 56, hue: '#2a9488' }), title: t('통아저씨 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);

  // 순위표를 만들지 않는다. 터뜨린 사람 하나만 보여준다 —
  // 나머지는 등수가 갈리는 게 아니라 다 같이 안 걸린 것뿐이다.
  const loserBlock = `
    <div class="result-tetris-rankings">
      <div class="result-tetris-rankings-title">${t('터뜨린 사람')}</div>
      <div class="result-tetris-rank-row ${iAmLoser ? 'is-me' : ''}">
        <span class="result-tetris-rank-name">${escapeHtml(loserNickname)}</span>
        <span class="result-apple-rank-score">${t('{0}번째 칼', stabCount)}</span>
        ${iAmLoser ? meTag() : ''}
      </div>
    </div>
  `;

  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      ${loserBlock}
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}


// ============================================
// 아발론 전용 결과 HTML
// ============================================

interface AvResultPlayer { peerId: string; nickname: string; role: string | null; roleName: string | null; side: 'good' | 'evil' | null; }

function parseAvalonSummary(summary: Record<string, unknown>): {
  myPeerId: string; winningSide: 'good' | 'evil'; myRoleName: string | null;
  reason: string; players: AvResultPlayer[];
} | null {
  if (summary['gameId'] !== 'avalon') return null;
  const myPeerId = typeof summary['myPeerId'] === 'string' ? (summary['myPeerId'] as string) : null;
  const winningSide = summary['winningSide'];
  if (!myPeerId || (winningSide !== 'good' && winningSide !== 'evil')) return null;
  const raw = summary['players'] as unknown;
  const players: AvResultPlayer[] = Array.isArray(raw)
    ? (raw as Array<Partial<AvResultPlayer>>)
        .filter((p) => typeof p.peerId === 'string' && typeof p.nickname === 'string')
        .map((p) => ({
          peerId: p.peerId!, nickname: p.nickname!,
          role: (p.role as string) ?? null, roleName: (p.roleName as string) ?? null,
          side: (p.side === 'good' || p.side === 'evil') ? p.side : null,
        }))
    : [];
  return {
    myPeerId, winningSide,
    myRoleName: typeof summary['myRoleName'] === 'string' ? (summary['myRoleName'] as string) : null,
    reason: typeof summary['reason'] === 'string' ? (summary['reason'] as string) : '',
    players,
  };
}

function buildAvalonResultHTML(args: {
  myWinner: 'me' | 'opponent' | null;
  summary: ReturnType<typeof parseAvalonSummary>;
  isHost: boolean; isSpectator: boolean;
}): string {
  const { myWinner, summary, isHost, isSpectator } = args;
  if (!summary) return '';
  const { emoji, title, titleClass } = isSpectator
    ? { emoji: icon('users', { size: 60, hue: '#9db4d6' }), title: t('아발론 종료'), titleClass: 'result-title-draw' }
    : winnerVisuals(myWinner);
  const actionsHTML = buildActionsHTML(isHost);
  const sideTxt = summary.winningSide === 'good' ? `🛡️ ${t('선(아서 진영) 승리')}` : `⚔️ ${t('악(모드레드 진영) 승리')}`;
  const reasonTxt = summary.reason === 'reject5' ? t('원정대 5연속 거부')
    : summary.reason === 'assassin' ? t('멀린 암살 판정')
    : summary.reason === 'left' ? t('사람이 너무 많이 나갔어요')
    : t('원정 3판 결과');
  const myBlock = isSpectator || !summary.myRoleName ? '' : `
    <div class="result-apple-myscore">
      <div class="result-apple-myscore-label">${t('내 역할')}</div>
      <div class="result-apple-myscore-value">${escapeHtml(summary.myRoleName)}</div>
    </div>`;
  // 선/악으로 나눠서 정체 공개
  const order = [...summary.players].sort((a, b) => (a.side === 'evil' ? 1 : 0) - (b.side === 'evil' ? 1 : 0));
  const rowsHTML = order.map((p) => {
    const isMe = p.peerId === summary.myPeerId;
    const evil = p.side === 'evil';
    return `
      <div class="result-tetris-rank-row ${isMe ? 'is-me' : ''}">
        <span class="result-tetris-rank-badge ${evil ? 'rank-3' : 'rank-1'}">${evil ? t('악') : t('선')}</span>
        <span class="result-tetris-rank-name">${escapeHtml(p.nickname)}</span>
        <span class="result-apple-rank-score">${escapeHtml(p.roleName ?? '?')}</span>
        ${isMe ? meTag() : ''}
      </div>`;
  }).join('');
  return `
    <div class="result-card result-card-tetris">
      <div class="result-emoji">${emoji}</div>
      <div class="result-title ${titleClass}">${title}</div>
      <div class="result-apple-myscore-label" style="text-align:center;font-weight:800;margin:2px 0 8px">${sideTxt} · ${reasonTxt}</div>
      ${myBlock}
      <div class="result-tetris-rankings">
        <div class="result-tetris-rankings-title">${icon('users', { size: 18, hue: '#5b9dff' })} ${t('모두의 정체')}</div>
        ${rowsHTML}
      </div>
      <div class="result-actions">
        ${actionsHTML}
      </div>
    </div>
  `;
}

// ============================================
// 호스트 결과 화면
// ============================================

export interface ResultScreenAsHostArgs {
  host: HostSession;
  roomState: RoomState;
  result: GameResult;
  /** 게임 재시작 시 gameScreen에 다시 넘길 방 비번 정보 */
  isPrivate: boolean;
  password: string;
}

/**
 * 결과 카드 HTML — **호스트와 게스트가 같은 한 벌을 쓴다.**
 *
 * 예전엔 이 27분기 체인이 호스트용·게스트용으로 **두 벌** 있었다. 게임을 하나
 * 추가할 때마다 양쪽에 똑같이 손대야 했고, 한쪽을 빠뜨리면 그 게임만 조용히
 * "0 : 0" 점수판으로 떨어졌다 (페루도에서 실제로 그랬다). 한 벌로 합쳐서
 * 그 실수가 아예 일어날 수 없게 만든다.
 *
 * 호스트는 "관전자가 아닌 참가자" 라는 특수한 경우일 뿐이다 — 분기마다 붙은
 * `!ctx.isHost &&` 가 관전 판정을 항상 false 로 만들어 예전 호스트 동작을 그대로 낸다.
 */
function buildResultCardHTML(
  result: GameResult,
  roomState: RoomState,
  ctx: {
    isHost: boolean;
    /** 관전 판정에 쓰는 내 peerId. 호스트는 쓸 일이 없어 빈 문자열 */
    myPeerIdForResult: string;
    /** 방 기준 내 관전 여부. 호스트는 항상 false */
    isSpectator: boolean;
  },
): string {
      const tetris = parseTetrisSummary(result.summary);
      const apple = parseAppleSummary(result.summary);
      const gomoku = parseGomokuSummary(result.summary);
      const reflex = parseReflexSummary(result.summary);
      const darts = parseDartsSummary(result.summary);
      const algagi = parseAlgagiSummary(result.summary);
      const wordChain = parseWordChainSummary(result.summary);
      const drawQuiz = parseDrawQuizSummary(result.summary);
      const fortress = parseFortressSummary(result.summary);
      const liar = parseLiarSummary(result.summary);
      const ramen = parseRamenSummary(result.summary);
      const bomb = parseBombSummary(result.summary);
      const dodge = parseDodgeSummary(result.summary);
      const onecard = parseOneCardSummary(result.summary);
      const davinci = parseDavinciSummary(result.summary);
      const perudo = parsePerudoSummary(result.summary);
      const indianPoker = parseIndianPokerSummary(result.summary);
      const clue = parseClueSummary(result.summary);
      const popUpPirate = parsePopUpPirateSummary(result.summary);
      const rummikub = parseRummikubSummary(result.summary);
      const codenames = parseCodenamesSummary(result.summary);
      const kraken = parseKrakenSummary(result.summary);
      const blueMarble = parseBlueMarbleSummary(result.summary);
      const avalon = parseAvalonSummary(result.summary);
      const fakeArtist = parseFakeArtistSummary(result.summary);
      const kordle = parseKordleSummary(result.summary);
      const subway = parseSubwaySummary(result.summary);
      const cmn = parseCallMyNameSummary(result.summary);
      const mind = parseTheMindSummary(result.summary);
      if (tetris) {
        return buildTetrisResultHTML({
          myWinner: result.winner,
          rank: tetris.rank,
          totalPlayers: tetris.totalPlayers,
          myStats: tetris.myStats,
          rankings: tetris.rankings,
          myPeerId: ctx.isSpectator ? ctx.myPeerIdForResult : tetris.myPeerId,
          isHost: ctx.isHost,
          isSpectator: ctx.isSpectator,
        });
      } else if (dodge) {
        const isSpec = !ctx.isHost && (!dodge.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildDodgeResultHTML({
          myWinner: result.winner,
          summary: isSpec ? { ...dodge, myPeerId: ctx.myPeerIdForResult } : dodge,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (onecard) {
        const isSpec = !ctx.isHost && (!onecard.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildOneCardResultHTML({
          myWinner: result.winner,
          rank: onecard.rank, totalPlayers: onecard.totalPlayers, rankings: onecard.rankings,
          myPeerId: isSpec ? ctx.myPeerIdForResult : onecard.myPeerId,
          isHost: ctx.isHost, isSpectator: isSpec,
        });
      } else if (davinci) {
        return buildDavinciResultHTML({
          myWinner: result.winner,
          rank: davinci.rank, totalPlayers: davinci.totalPlayers, rankings: davinci.rankings,
          myPeerId: ctx.isSpectator ? ctx.myPeerIdForResult : davinci.myPeerId,
          isHost: ctx.isHost, isSpectator: ctx.isSpectator,
        });
      } else if (perudo) {
        return buildPerudoResultHTML({
          myWinner: result.winner,
          rank: perudo.rank, totalPlayers: perudo.totalPlayers, rankings: perudo.rankings,
          myPeerId: ctx.isSpectator ? ctx.myPeerIdForResult : perudo.myPeerId,
          isHost: ctx.isHost, isSpectator: ctx.isSpectator,
        });
      } else if (clue) {
        const winnerNickname = clue.players.find((p) => p.peerId === clue.winnerId)?.nickname ?? null;
        const isSpec = !ctx.isHost && (!clue.players.some((p) => p.peerId === ctx.myPeerIdForResult));
        return buildClueResultHTML({
          myWinner: result.winner, winnerNickname, answer: clue.answer, players: clue.players,
          myPeerId: isSpec ? ctx.myPeerIdForResult : clue.myPeerId,
          isHost: ctx.isHost, isSpectator: isSpec,
        });
      } else if (indianPoker) {
        return buildIndianPokerResultHTML({
          myWinner: result.winner,
          rank: indianPoker.rank, totalPlayers: indianPoker.totalPlayers, rankings: indianPoker.rankings,
          myPeerId: ctx.isSpectator ? ctx.myPeerIdForResult : indianPoker.myPeerId,
          isHost: ctx.isHost, isSpectator: ctx.isSpectator,
        });
      } else if (popUpPirate) {
        return buildPopUpPirateResultHTML({
          myWinner: result.winner,
          myPeerId: ctx.isSpectator ? ctx.myPeerIdForResult : popUpPirate.myPeerId,
          loserPeerId: popUpPirate.loserPeerId,
          loserNickname: popUpPirate.loserNickname,
          stabCount: popUpPirate.stabCount,
          totalPlayers: popUpPirate.totalPlayers,
          isHost: ctx.isHost, isSpectator: ctx.isSpectator,
        });
      } else if (rummikub) {
        return buildRummikubResultHTML({
          myWinner: result.winner,
          rank: rummikub.rank, totalPlayers: rummikub.totalPlayers,
          myLeft: rummikub.myLeft, myPenalty: rummikub.myPenalty,
          rankings: rummikub.rankings,
          myPeerId: ctx.isSpectator ? ctx.myPeerIdForResult : rummikub.myPeerId,
          isHost: ctx.isHost, isSpectator: ctx.isSpectator,
        });
      } else if (codenames) {
        return buildCodenamesResultHTML({
          myWinner: result.winner,
          winnerTeam: codenames.winnerTeam, myTeam: codenames.myTeam,
          players: codenames.players, left: codenames.left,
          myPeerId: ctx.isSpectator ? ctx.myPeerIdForResult : codenames.myPeerId,
          isHost: ctx.isHost, isSpectator: ctx.isSpectator,
        });
      } else if (kraken) {
        return buildKrakenResultHTML({
          myWinner: result.winner,
          winnerRole: kraken.winnerRole, myRole: kraken.myRole,
          players: kraken.players, treasureFound: kraken.treasureFound,
          totalTreasure: kraken.totalTreasure, round: kraken.round,
          myPeerId: ctx.isSpectator ? ctx.myPeerIdForResult : kraken.myPeerId,
          isHost: ctx.isHost, isSpectator: ctx.isSpectator,
        });
      } else if (reflex) {
        const isSpec = !ctx.isHost && (!reflex.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildReflexResultHTML({
          myWinner: result.winner,
          rank: reflex.rank,
          totalPlayers: reflex.totalPlayers,
          rankings: reflex.rankings,
          myPeerId: isSpec ? ctx.myPeerIdForResult : reflex.myPeerId,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (darts) {
        const isSpec = !ctx.isHost && (!darts.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildDartsResultHTML({
          myWinner: result.winner,
          summary: isSpec ? { ...darts, myPeerId: ctx.myPeerIdForResult } : darts,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (algagi) {
        const isSpec = !ctx.isHost && (!algagi.players.some((p) => p.peerId === ctx.myPeerIdForResult));
        return buildAlgagiResultHTML({
          myWinner: result.winner,
          summary: isSpec ? { ...algagi, myPeerId: ctx.myPeerIdForResult } : algagi,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (wordChain) {
        const isSpec = !ctx.isHost && (!wordChain.players.some((p) => p.peerId === ctx.myPeerIdForResult));
        return buildWordChainResultHTML({
          myWinner: result.winner,
          summary: isSpec ? { ...wordChain, myPeerId: ctx.myPeerIdForResult } : wordChain,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (drawQuiz) {
        const isSpec = !ctx.isHost && (!drawQuiz.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildDrawQuizResultHTML({
          myWinner: result.winner,
          summary: isSpec ? { ...drawQuiz, myPeerId: ctx.myPeerIdForResult } : drawQuiz,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (fortress) {
        const isSpec = !ctx.isHost && (!fortress.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildFortressResultHTML({
          myWinner: result.winner,
          summary: isSpec ? { ...fortress, myPeerId: ctx.myPeerIdForResult } : fortress,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (liar) {
        const isSpec = !ctx.isHost && (!liar.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildLiarResultHTML({
          myWinner: result.winner,
          rank: liar.rank,
          totalPlayers: liar.totalPlayers,
          rankings: liar.rankings,
          myPeerId: isSpec ? ctx.myPeerIdForResult : liar.myPeerId,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (fakeArtist) {
        const isSpec = !ctx.isHost && (!fakeArtist.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildFakeArtistResultHTML({
          myWinner: result.winner,
          rank: fakeArtist.rank,
          totalPlayers: fakeArtist.totalPlayers,
          rankings: fakeArtist.rankings,
          myPeerId: isSpec ? ctx.myPeerIdForResult : fakeArtist.myPeerId,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (kordle) {
        const isSpec = !ctx.isHost && (!kordle.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildKordleResultHTML({
          myWinner: result.winner,
          rank: kordle.rank,
          totalPlayers: kordle.totalPlayers,
          myScore: kordle.myScore,
          jamoLen: kordle.jamoLen,
          rounds: kordle.rounds,
          rankings: kordle.rankings,
          myPeerId: isSpec ? ctx.myPeerIdForResult : kordle.myPeerId,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (subway) {
        const isSpec = !ctx.isHost && (!subway.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildSubwayResultHTML({
          myWinner: result.winner,
          rank: subway.rank,
          totalPlayers: subway.totalPlayers,
          lineName: subway.lineName,
          stationCount: subway.stationCount,
          myTimeMs: subway.myTimeMs,
          myKpm: subway.myKpm,
          myMistakes: subway.myMistakes,
          rankings: subway.rankings,
          myPeerId: isSpec ? ctx.myPeerIdForResult : subway.myPeerId,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (cmn) {
        const isSpecCmn = !ctx.isHost && (!cmn.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildCallMyNameResultHTML({
          myWinner: result.winner,
          rank: cmn.rank,
          totalPlayers: cmn.totalPlayers,
          theme: cmn.theme,
          myWord: cmn.myWord,
          mySolved: cmn.mySolved,
          myTries: cmn.myTries,
          rankings: cmn.rankings,
          myPeerId: isSpecCmn ? ctx.myPeerIdForResult : cmn.myPeerId,
          isHost: ctx.isHost,
          isSpectator: isSpecCmn,
        });
      } else if (mind) {
        const isSpecTm = !ctx.isHost && (!mind.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildTheMindResultHTML({
          won: mind.won,
          level: mind.level,
          goal: mind.goal,
          lives: mind.lives,
          rankings: mind.rankings,
          myPeerId: isSpecTm ? ctx.myPeerIdForResult : mind.myPeerId,
          isHost: ctx.isHost,
          isSpectator: isSpecTm,
        });
      } else if (ramen) {
        const isSpec = !ctx.isHost && (!ramen.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildRamenResultHTML({
          myWinner: result.winner,
          rank: ramen.rank,
          totalPlayers: ramen.totalPlayers,
          myScore: ramen.myScore,
          rankings: ramen.rankings,
          myPeerId: isSpec ? ctx.myPeerIdForResult : ramen.myPeerId,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (bomb) {
        const isSpec = !ctx.isHost && (!bomb.players.some((p) => p.peerId === ctx.myPeerIdForResult));
        return buildBombResultHTML({
          summary: isSpec ? { ...bomb, myPeerId: ctx.myPeerIdForResult } : bomb,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (apple) {
        const isSpec = !ctx.isHost && (!apple.rankings.some((r) => r.peerId === ctx.myPeerIdForResult));
        return buildAppleResultHTML({
          myWinner: result.winner,
          rank: apple.rank,
          totalPlayers: apple.totalPlayers,
          myScore: apple.myScore,
          rankings: apple.rankings,
          myPeerId: isSpec ? ctx.myPeerIdForResult : apple.myPeerId,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (gomoku) {
        // 오목은 2인 전용이라 관전자 감지는 roomState.players 로 판단.
        const mySelf = roomState.players.find((p) => p.peerId === ctx.myPeerIdForResult);
        const isSpec = !ctx.isHost && (mySelf?.role === 'spectator');
        return buildGomokuResultHTML({
          myWinner: result.winner,
          summary: gomoku,
          isHost: ctx.isHost,
          isSpectator: isSpec,
        });
      } else if (blueMarble) {
        return buildBlueMarbleResultHTML({ myWinner: result.winner, summary: blueMarble, isHost: ctx.isHost, isSpectator: ctx.isSpectator });
      } else if (avalon) {
        const isSpecAv = !ctx.isHost && (!avalon.players.some((p) => p.peerId === ctx.myPeerIdForResult));
        return buildAvalonResultHTML({
          myWinner: result.winner,
          summary: isSpecAv ? { ...avalon, myPeerId: ctx.myPeerIdForResult } : avalon,
          isHost: ctx.isHost, isSpectator: isSpecAv,
        });
      } else if (isStoryDrawSummary(result.summary)) {
        return buildStoryDrawResultHTML(ctx.isHost);
      } else {
        const hostScore = Number(result.summary['hostScore']) || 0;
        const guestScore = Number(result.summary['guestScore']) || 0;
        return buildResultHTML({
          hostNickname: roomState.hostNickname,
          guestNickname: roomState.guestNickname ?? (ctx.isHost ? t('상대') : t('나')),
          hostScore,
          guestScore,
          hasScore: 'hostScore' in result.summary,
          myWinner: result.winner,
          isHost: ctx.isHost,
          isSpectator: ctx.isSpectator,
        });
      }
}


export function createResultScreenAsHostScreen(args: ResultScreenAsHostArgs): Screen {
  const { host, roomState, result, isPrivate, password } = args;
  let closeOnDispose = true;
  let cleanupChat: (() => void) | null = null;

  // 전적 기록 (호스트는 관전자 될 일 없음 → isSpectator=false 고정)
  recordResultToStats(roomState.gameId, result.winner, result.summary, false);

  return {
    render() {
      const el = document.createElement('div');
      el.className = 'screen';

      // 게임별 전용 UI 우선 분기, 그 외는 기존 2인 점수판
      el.innerHTML = buildResultCardHTML(result, roomState, {
        isHost: true, myPeerIdForResult: '', isSpectator: false,
      });

      // 채팅 패널을 결과 카드 옆에 추가
      el.insertAdjacentHTML('beforeend', buildChatPanelHTML());

      const retryBtn = el.querySelector<HTMLButtonElement>('#retry-btn')!;
      const menuBtn = el.querySelector<HTMLButtonElement>('#menu-btn')!;
      const lobbyBtn = el.querySelector<HTMLButtonElement>('#lobby-btn')!;

      // 채팅 패널 — 호스트: 자기 화면 append + 모든 게스트 broadcast
      const hostNick = roomState.hostNickname;
      cleanupChat = wireChatPanel(el, {
        onSend: (text) => {
          const msg: ChatMsg = {
            type: 'chat',
            peerId: host.myPeerId,
            nickname: hostNick,
            text,
            timestamp: Date.now(),
          };
          appendChatMessage(el, msg, true);
          host.send(msg);
        },
      });

      retryBtn.addEventListener('click', () => {
        // 오목: 매 다시하기마다 호스트 흑/백 토글. 다른 게임은 그대로.
        let nextRoomOptions = roomState.roomOptions;
        if (roomState.gameId === 'gomoku') {
          const prev = roomState.roomOptions['gomoku_hostSide'] ?? 'B';
          nextRoomOptions = {
            ...roomState.roomOptions,
            gomoku_hostSide: prev === 'B' ? 'W' : 'B',
          };
        }
        // 관전은 본인이 고른 자리라 다음 판으로 넘어가도 그대로 둔다.
        // 예전엔 여기서 전원을 플레이어로 올렸는데, 구경만 하려던 사람이
        // 다시하기 한 번에 판에 끌려 들어갔다. 참가하려면 대기실에서 '참가하기'.
        const next = roomState.players.map((p) => ({ ...p }));
        const rs: RoomState = { ...roomState, players: next, roomOptions: nextRoomOptions, status: 'playing' };
        // 옵션 변경을 게스트에 반드시 알림 (game_start 전에)
        host.send({ type: 'room_state', roomState: rs });
        host.send({ type: 'game_start' });
        closeOnDispose = false;
        router.replace(() => createGameScreenAsHostScreen({ host, roomState: rs, isPrivate, password }));
      });

      menuBtn.addEventListener('click', () => {
        // 남은 사람이 있으면 방을 넘기고 나간다
        handOverAndLeave(host, roomState, () => router.reset(() => createMenuScreen()));
      });

      // 대기실로 이동 — 연결은 유지한 채 방장/게스트 모두 대기실로 복귀.
      //   거기서 게임을 (다시) 고르고 전원 준비 후 시작한다(즉석 시작 대신 정식 로비 흐름).
      lobbyBtn.addEventListener('click', () => {
        // 관전자 승격 + 준비 리셋한 대기 상태
        // 관전은 본인이 고르는 것이라 다음 판으로 넘어갈 때도 유지한다.
        // 참가하고 싶으면 대기실에서 '참가하기'를 누르면 된다 (안내 토스트도 뜨다).
        const players = roomState.players.map((p) => ({
          ...p,
          role: p.role === 'spectator' ? ('spectator' as const) : ('player' as const),
          ready: false,
        }));
        const lobbyState: RoomState = { ...roomState, players, status: 'waiting' };
        // 게스트도 대기실로 돌아가게 통지
        host.send({ type: 'return_to_lobby', roomState: lobbyState });
        closeOnDispose = false; // 연결 유지
        router.replace(() => createWaitingRoomAsHostScreen({
          host,
          gameId: roomState.gameId,
          isPrivate,
          password,
          roomOptions: roomState.roomOptions,
          initialPlayers: players,
        }));
      });

      const disableRetry = (): void => {
        retryBtn.disabled = true;
        retryBtn.textContent = t('상대가 나갔어요');
        retryBtn.classList.remove('btn-primary');
        retryBtn.classList.add('btn-secondary');
      };
      // 게임 도중에 나간 사람은 아래 onGuestDisconnected 로 안 온다. 남은 인원이 모자라면 처음부터 막는다
      // (AlphaTest 는 혼자 화면을 보는 개발용 닉네임이라 뺀다)
      const seated = roomState.players.filter((p) => p.role !== 'spectator').length;
      const minPlayers = getGameById(roomState.gameId)?.meta.minPlayers ?? 1;
      if (seated < minPlayers && hostNick !== 'AlphaTest') disableRetry();

      // 일시 끊김 후 유예 안에 재연결 — 현재 상태 재전송(상대가 나간 걸로 처리 안 되게 유지)
      host.onGuestReconnected = () => ({ roomState, phase: 'result' });

      // 상대가 먼저 나가면 다시하기 비활성('대기실로 이동'은 남은 인원과 계속 가능하니 유지)
      host.onGuestDisconnected = (peerId) => {
        const at = roomState.players.findIndex((p) => p.peerId === peerId);
        const [left] = at >= 0 ? roomState.players.splice(at, 1) : [];
        const wasLate = lateGuests.delete(peerId);
        syncLateGuests(); // 누가 나가든 알린다. 안 그러면 빈 자리가 나도 "자리가 꽉 찼어요" 로 막힌다
        // 구경꾼이나 방금 들어온 사람이 나간 건 다음 판과 상관없다
        if (left) host.send({ type: 'player_left', peerId, nickname: left.nickname }); // 방장을 넘길 때 나간 사람을 뽑지 않게
        if (wasLate || left?.role === 'spectator') return;
        disableRetry();
      };

      // 결과를 보는 동안에도 들어올 수 있다. 예전엔 받는 쪽이 아예 없어서
      // 빈 자리가 있어도 "방이 가득 찼어요" 로 튕겼다. 일단 관전으로 받아 대기실에서
      // 기다리게 하고, 거기서 '참가하기'를 누르면 다음 판에 앉는다.
      const lateGuests = new Set<string>();
      const seats = getGameById(roomState.gameId)?.meta.maxPlayers ?? GLOBAL_MAX_PLAYERS;
      const waitingState = (): RoomState => ({ ...roomState, status: 'waiting' });
      /** 대기실에서 먼저 기다리는 사람들에게만 명단을 보낸다 (결과 화면엔 쓸 데가 없다) */
      const syncLateGuests = (): void => {
        for (const pid of lateGuests) host.sendTo(pid, { type: 'room_state', roomState: waitingState() });
      };
      host.onJoinRequest = (req: JoinRequest, fromPeerId: string): JoinDecision => {
        if (host.bannedNicknames.has(req.nickname)) return { accept: false, reason: 'kicked' };
        if (isPrivate && req.password !== password) return { accept: false, reason: 'wrong_password' };
        if (roomState.players.filter((p) => p.role === 'spectator').length >= MAX_SPECTATORS) {
          return { accept: false, reason: 'room_full' };
        }
        const me: Player = { peerId: fromPeerId, nickname: req.nickname, isHost: false, role: 'spectator' };
        const preview = waitingState();
        return { accept: true, roomState: { ...preview, players: [...preview.players, me] }, asSpectator: true };
      };
      host.onGuestConnected = (nickname, peerId) => {
        const player: Player = { peerId, nickname, isHost: false, role: 'spectator' };
        roomState.players.push(player);
        lateGuests.add(peerId);
        host.send({ type: 'player_joined', player });
        syncLateGuests();
        appendChatSystemMessage(el, t('{0} 님이 들어왔어요', nickname));
      };

      // 결과 화면에선 게임 관련 메시지는 무시하고 chat 만 처리 + relay
      host.onMessage = (msg, fromPeerId) => {
        if (lateGuests.has(fromPeerId) && (msg.type === 'spectate' || msg.type === 'ready')) {
          const g = roomState.players.find((p) => p.peerId === fromPeerId);
          if (!g) return;
          if (msg.type === 'ready') g.ready = msg.ready;
          else if (msg.spectate) { g.role = 'spectator'; g.ready = false; }
          else if (roomState.players.filter((p) => p.role !== 'spectator').length < seats) g.role = 'player';
          syncLateGuests();
          return;
        }
        if (msg.type === 'chat') {
          appendChatMessage(el, msg, false);
          for (const pid of host.listGuestPeerIds()) {
            if (pid !== fromPeerId) host.sendTo(pid, msg);
          }
        }
      };

      return el;
    },

    dispose() {
      host.onJoinRequest = null;
      host.onGuestConnected = null;
      host.onGuestDisconnected = null;
      host.onGuestReconnected = null;
      host.onMessage = null;
      cleanupChat?.();
      cleanupChat = null;
      // 다시하기/대기실이동으로 넘기면(closeOnDispose=false) 항목 유지 → 다음 판도 목록 노출.
      // 메뉴 복귀 등 방을 닫을 때만 디렉토리에서 제거.
      if (closeOnDispose) {
        unpublishRoom(host.roomId).catch(() => {});
        host.close();
      }
    },
  };
}

// ============================================
// 게스트 결과 화면
// ============================================

export interface ResultScreenAsGuestArgs {
  guest: GuestSession;
  roomState: RoomState;
  result: GameResult;
}

export function createResultScreenAsGuestScreen(args: ResultScreenAsGuestArgs): Screen {
  const { guest } = args;
  // 호스트가 다른 게임을 고르면 room_state 메시지로 갱신될 수 있음 → mutable.
  // game_start 받을 때 이 최신 state 로 gameScreen 진입.
  let currentRoomState = args.roomState;
  let closeOnDispose = true;
  let cleanupChat: (() => void) | null = null;

  // 전적 기록 (내가 관전자인지 roomState.players 로 판정)
  const mySelf = currentRoomState.players.find((p) => p.peerId === guest.myPeerId);
  const isSpec = mySelf?.role === 'spectator';
  // 관전자가 받는 결과는 방장 기준이라 그대로 쓰면 방장이 진 판에 "패배"가 뜬다
  const result: GameResult = isSpec ? { ...args.result, winner: null } : args.result;
  recordResultToStats(currentRoomState.gameId, result.winner, result.summary, isSpec);

  return {
    render() {
      const el = document.createElement('div');
      el.className = 'screen';

      el.innerHTML = buildResultCardHTML(result, currentRoomState, {
        isHost: false, myPeerIdForResult: guest.myPeerId, isSpectator: isSpec,
      });

      // 채팅 패널 — 결과 카드 옆 우측 고정
      el.insertAdjacentHTML('beforeend', buildChatPanelHTML());

      const menuBtn = el.querySelector<HTMLButtonElement>('#menu-btn')!;
      const waitingMsgEl = el.querySelector<HTMLDivElement>('#waiting-msg');

      // 채팅 패널 와이어링 — 게스트는 호스트에게 송신
      const myNick = storage.getNickname();
      cleanupChat = wireChatPanel(el, {
        onSend: (text) => {
          const msg: ChatMsg = {
            type: 'chat',
            peerId: guest.myPeerId,
            nickname: myNick,
            text,
            timestamp: Date.now(),
          };
          appendChatMessage(el, msg, true);
          guest.send(msg);
        },
      });

      // 방장이 다른 게임 선택하면 room_state 먼저 옴 → 내부 state 갱신 + UI 안내 갱신.
      // 그 직후 game_start 받으면 갱신된 state 로 gameScreen 진입.
      guest.onMessage = (msg) => {
        if (msg.type === 'chat') {
          appendChatMessage(el, msg, false);
          return;
        }
        if (msg.type === 'player_left') {
          currentRoomState = { ...currentRoomState, players: currentRoomState.players.filter((p) => p.peerId !== msg.peerId) };
          return;
        }
        if (msg.type === 'room_state') {
          currentRoomState = msg.roomState;
          // 끊긴 사이에 다음 판이 시작됐거나 다들 대기실로 갔다 — 따라간다
          if (msg.phase === 'game' || msg.phase === 'lobby') {
            closeOnDispose = false;
            const args = { guest, roomState: msg.roomState };
            router.replace(() => msg.phase === 'game'
              ? createGameScreenAsGuestScreen(args)
              : createWaitingRoomAsGuestScreen({ guest, initialRoomState: args.roomState }));
            return;
          }
          if (waitingMsgEl) {
            const newGame = getGameById(currentRoomState.gameId);
            if (newGame) {
              waitingMsgEl.textContent = t('방장이 「{0}」 게임을 골랐어요', t(newGame.meta.name));
            }
          }
          return;
        }
        if (msg.type === 'game_start') {
          closeOnDispose = false;
          const rs: RoomState = { ...currentRoomState, status: 'playing' };
          router.replace(() => createGameScreenAsGuestScreen({ guest, roomState: rs }));
          return;
        }
        if (msg.type === 'return_to_lobby') {
          // 방장이 '대기실로 이동' — 나도 대기실(게스트)로 돌아가 다음 게임 선택/준비를 기다림
          closeOnDispose = false; // 연결 유지
          router.replace(() => createWaitingRoomAsGuestScreen({ guest, initialRoomState: msg.roomState }));
          return;
        }
        // 방장이 방장을 넘겼다 — 새 방장에게 붙어 대기실로
        if (msg.type === 'host_transfer') {
          closeOnDispose = false; // 이양에 guest 를 재활용하므로 닫으면 안 된다
          attemptHostMigration(
            guest, msg.roomState,
            () => { alert(t('방장이 방을 나갔어요')); router.reset(() => createMenuScreen()); },
            msg.toPeerId,
          );
        }
      };

      // 일시적 끊김 — 재연결 오버레이. peer.ts 가 유예 안에 자동 재연결 시도.
      guest.onReconnecting = () => showReconnectOverlay();
      guest.onReconnected = () => hideReconnectOverlay();

      guest.onDisconnect = () => {
        hideReconnectOverlay();
        // 예전엔 여기서 전원을 메뉴로 쫓아냈다 — 방장이 결과 화면에서 나가면
        // 그것만으로 방이 통째로 사라졌다. 대기실·게임 화면처럼 이양을 시도한다.
        closeOnDispose = false; // 이양 시 guest 를 닫으면 안 됨(승격/재연결에 재활용)
        attemptHostMigration(guest, currentRoomState, () => {
          alert(t('방장이 방을 나갔어요'));
          router.reset(() => createMenuScreen());
        });
      };

      menuBtn.addEventListener('click', () => {
        router.reset(() => createMenuScreen());
      });

      return el;
    },

    dispose() {
      hideReconnectOverlay();
      guest.onMessage = null;
      guest.onDisconnect = null;
      guest.onReconnecting = null;
      guest.onReconnected = null;
      cleanupChat?.();
      cleanupChat = null;
      if (closeOnDispose) guest.close();
    },
  };
}


/**
 * 결과 화면 진입 시 통계에 기록.
 * - 관전자는 기록 안 함 (isSpectator=true면 skip)
 * - 게임별 summary 에서 "최고기록 후보"를 뽑아 storage 에 전달
 */
export function recordResultToStats(
  gameId: string,
  winner: 'me' | 'opponent' | null,
  summary: Record<string, unknown>,
  isSpectator: boolean,
): void {
  if (isSpectator) return; // 관전자는 전적 기록 X

  const bestEntries: Array<{ key: string; value: number; higherIsBetter: boolean }> = [];

  // 게임별 best 기록 후보 추출 — summary 에 gameId 마커 있으면 해당 형식으로 파싱
  const id = summary['gameId'];
  if (id === 'battle-tetris') {
    const myStats = summary['myStats'] as Record<string, unknown> | undefined;
    if (myStats) {
      const lc = Number(myStats['linesCleared']);
      if (Number.isFinite(lc)) bestEntries.push({ key: 'linesCleared', value: lc, higherIsBetter: true });
      const tc = Number(myStats['tetrisCount']);
      if (Number.isFinite(tc)) bestEntries.push({ key: 'tetrisCount', value: tc, higherIsBetter: true });
      const mc = Number(myStats['maxCombo']);
      if (Number.isFinite(mc)) bestEntries.push({ key: 'maxCombo', value: mc, higherIsBetter: true });
    }
  } else if (id === 'apple-game') {
    const ms = Number(summary['myScore']);
    if (Number.isFinite(ms)) bestEntries.push({ key: 'score', value: ms, higherIsBetter: true });
  } else if (id === 'ramen-shop') {
    const ms = Number(summary['myScore']);
    if (Number.isFinite(ms)) bestEntries.push({ key: 'bestEarnings', value: ms, higherIsBetter: true });
  } else if (id === 'reflex') {
    const rankings = summary['rankings'] as Array<{ peerId: string; avgMs: number }> | undefined;
    const myPeerId = summary['myPeerId'] as string | undefined;
    const mine = rankings?.find(r => r.peerId === myPeerId);
    if (mine && mine.avgMs > 0) {
      // 낮을수록 좋음 (빠른 반응속도)
      bestEntries.push({ key: 'bestMs', value: Math.round(mine.avgMs), higherIsBetter: false });
    }
  } else if (id === 'darts') {
    // 모드별 최고기록 키 분리 — 각 모드가 "승리 의미"와 지표가 다르므로
    const mode = typeof summary['mode'] === 'string' ? (summary['mode'] as string) : '';
    const rounds = Number(summary['rounds']);
    const rankings = summary['rankings'] as Array<{ peerId: string; score: number }> | undefined;
    const myPeerId = summary['myPeerId'] as string | undefined;
    const mine = rankings?.find(r => r.peerId === myPeerId);
    const myScore = mine ? Number(mine.score) : NaN;
    const isWinner = winner === 'me';

    if (mode === '101' || mode === '201' || mode === '301') {
      // X01 은 이긴 판의 소요 라운드만 의미 있음 (적을수록 잘 침)
      if (isWinner && Number.isFinite(rounds) && rounds > 0) {
        bestEntries.push({ key: `bestX01_${mode}_rounds`, value: rounds, higherIsBetter: false });
      }
    } else if (mode === 'countup') {
      if (Number.isFinite(myScore)) {
        bestEntries.push({ key: 'bestCountupHigh', value: myScore, higherIsBetter: true });
      }
    } else if (mode === 'low-countup') {
      // 0점은 한 번도 못 던진 상태라 의미 없음 — 0 보다 클 때만 기록
      if (Number.isFinite(myScore) && myScore > 0) {
        bestEntries.push({ key: 'bestLowCountup', value: myScore, higherIsBetter: false });
      }
    } else if (mode === 'cricket') {
      if (Number.isFinite(myScore)) {
        bestEntries.push({ key: 'bestCricketScore', value: myScore, higherIsBetter: true });
      }
    }
  } else if (id === 'algagi') {
    // 알까기: 이긴 판의 최단 턴 수 (적은 턴에 정리할수록 잘 친 거)
    if (winner === 'me') {
      const tc = Number(summary['turnCount']);
      if (Number.isFinite(tc) && tc > 0) {
        bestEntries.push({ key: 'bestWinTurns', value: tc, higherIsBetter: false });
      }
    }
  } else if (id === 'word-chain') {
    // 끝말잇기: 게임에서 진행된 단어 수 (길수록 잘 굴린 판)
    const total = Number(summary['totalRounds']);
    if (Number.isFinite(total) && total > 0) {
      bestEntries.push({ key: 'longestChain', value: total, higherIsBetter: true });
    }
  } else if (id === 'draw-quiz') {
    // 그림 퀴즈: 내 최종 점수 (높을수록 좋음)
    const rankings = summary['rankings'] as Array<{ peerId: string; score: number }> | undefined;
    const myPeerId = summary['myPeerId'] as string | undefined;
    const mine = rankings?.find((r) => r.peerId === myPeerId);
    if (mine && Number.isFinite(mine.score)) {
      bestEntries.push({ key: 'bestScore', value: mine.score, higherIsBetter: true });
    }
  } else if (id === 'dodge') {
    // 똥 피하기: 내 최고 생존시간(초, 높을수록 좋음)
    const rankings = summary['rankings'] as Array<{ peerId: string; survivalMs: number }> | undefined;
    const myPeerId = summary['myPeerId'] as string | undefined;
    const mine = rankings?.find((r) => r.peerId === myPeerId);
    if (mine && Number.isFinite(mine.survivalMs) && mine.survivalMs > 0) {
      bestEntries.push({ key: 'bestSurvivalSec', value: Math.round(mine.survivalMs / 100) / 10, higherIsBetter: true });
    }
  }
  // 에어하키/오목은 승/패만 기록

  storage.recordGameResult(gameId, winner, bestEntries);
}
