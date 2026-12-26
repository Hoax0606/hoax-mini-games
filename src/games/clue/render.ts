/**
 * 클루 화면 — 판은 SVG, 나머지는 HTML
 *
 * 받은 판을 그리기만 한다. 할 수 있는 행동인지는 호스트가 다시 판단한다.
 * 볼 수 없는 카드는 애초에 null 로 와서 그릴 수도 없다.
 *
 * 크기는 창이 아니라 **게임 영역** 기준(cqw · cqh)이다. 채팅을 열면 창은 그대로인데 게임 영역만 좁아진다.
 */

import { escapeHtml } from '../../ui/escape';
import { showConfirm } from '../../ui/confirm';
import { t } from '../../core/i18n';
import { ROOM_ICON } from './icons';
import {
  CARD_COUNT, MAP, MAP_W, PASSAGES, REFUTE_MS, ROOM_COUNT, TURN_MS,
  cellAt, cellXY, kindOf, roomCard, spotOf, waitingOn, walkTo, walkable,
  type Action, type CardKind, type LogEntry, type Triple,
} from './rules';
import { cardName, PAWN_COLORS } from './cards';
import { autoMarks, noteKey, type NoteKey } from './notes';
import type { SeatView, TableView } from './netSync';

export interface ClueCallbacks {
  onAction: (action: Action) => void;
}

/** 이 아래로 남으면 시간 표시를 경고색으로 바꾼다 */
const HURRY_MS = 10_000;
/** 답이 안 오면 버튼을 다시 살린다. 거부된 행동에는 새 판이 안 온다 */
const RETRY_MS = 1500;
/** 판 한 칸의 크기 (SVG 좌표) */
const CELL = 20;
/** 판 바깥의 여백. 카드 모서리와 가장자리 말이 들어갈 자리 (SVG 좌표) */
const FRAME = 10;
/** 직접 적는 메모. 누를 때마다 다음 것으로 넘어간다 */
const MANUAL = ['', '○', '×', '?'] as const;
type Manual = (typeof MANUAL)[number];

const KINDS: readonly CardKind[] = ['suspect', 'tool', 'room'];
const cardsOf = (kind: CardKind): number[] =>
  Array.from({ length: CARD_COUNT }, (_, i) => i).filter((c) => kindOf(c) === kind);
const kindLabel = (kind: CardKind): string =>
  (kind === 'suspect' ? t('누가') : kind === 'tool' ? t('무엇으로') : t('어디서'));

/** 방마다 바닥 무늬 (10×10 타일 하나). 방 번호 순서 */
const FLOOR_PATS: readonly string[] = [
  '<rect class="cl-pat" x="0" y="0" width="5" height="5"/><rect class="cl-pat" x="5" y="5" width="5" height="5"/>', // 주방 체크
  '<rect class="cl-pat" x="0" y="0" width="3" height="10"/>', // 식당 세로줄
  '<circle class="cl-pat" cx="5" cy="5" r="1.6"/>', // 거실 점
  '<path class="cl-pat-line" d="M0 10L10 0M-5 5L5 -5M5 15L15 5"/>', // 온실 빗금
  '<path class="cl-pat-line" d="M0 2.5H10M0 7.5H10"/>', // 음악실 악보 줄
  '<rect class="cl-pat" x="1" y="0" width="2" height="10"/><rect class="cl-pat" x="6" y="0" width="1" height="10"/>', // 서재 책등
  '<path class="cl-pat-line" d="M0 0H10M0 0V10"/>', // 욕실 타일 줄
  '<path class="cl-pat" d="M5 2L8 5L5 8L2 5Z"/>', // 침실 마름모 러그
  '<rect class="cl-pat-accent" x="0" y="4.5" width="5" height="1"/>', // 차고 노란 점선
];

/** 방의 왼쪽 위 칸. MAP 을 한 번 훑어 찾는다 */
const ROOM_BOX = Array.from({ length: ROOM_COUNT }, (_, room) => {
  const ch = String(room);
  const y = MAP.findIndex((line) => line.includes(ch));
  return {
    x: MAP[y]!.indexOf(ch), y,
    w: MAP[y]!.lastIndexOf(ch) - MAP[y]!.indexOf(ch) + 1, h: MAP.filter((line) => line.includes(ch)).length,
  };
});

const CSS = `
.cl-root{position:absolute;inset:0;container:cl-root / size;font-family:var(--font-sans);color:var(--text-main);}
.cl-screen{height:100%;box-sizing:border-box;padding:8px;display:grid;gap:12px;justify-content:center;
  grid-template-columns:min(60cqw,calc((100cqh - 16px)*${MAP_W / MAP.length})) minmax(0,600px);}
.cl-root button{font:inherit;color:inherit;touch-action:manipulation;}
.cl-root button:focus-visible,.cl-room:focus-visible{outline:3px solid var(--highlight);outline-offset:2px;}

/* ── 판 ── */
.cl-board{align-self:center;width:100%;display:block;border-radius:var(--radius-sm);user-select:none;-webkit-user-select:none;touch-action:manipulation;}
.cl-frame{fill:var(--bg-card);stroke:var(--teal-300);stroke-width:3;filter:drop-shadow(0 2px 6px rgba(47,74,70,.08));}
/* 복도는 칸 선 없이 한 덩어리로 칠한다. 칸마다 선을 그으면 모눈종이처럼 보인다 */
.cl-hall{fill:var(--teal-100);}
/* 방 바닥 무늬. 방마다 다른 무늬를 옅게 깔고, 그림과 이름이 잘 읽히도록 흐리게 둔다 */
.cl-pat{fill:var(--teal-100);}
.cl-pat-line{fill:none;stroke:var(--teal-200);stroke-width:.9;}
.cl-pat-accent{fill:var(--yellow-200);}
.cl-floor-base{fill:var(--bg-card);}
/* 방마다 파스텔 한 가지. 노랑은 한 방만 (ui.md: 노랑은 아껴 쓴다) */
.cl-r0 .cl-floor-base{fill:var(--sky-100);}
.cl-r1 .cl-floor-base{fill:var(--mint-100);}
.cl-r2 .cl-floor-base{fill:var(--lavender-100);}
.cl-r3 .cl-floor-base{fill:var(--mint-100);}
.cl-r4 .cl-floor-base{fill:var(--yellow-100);}
.cl-r5 .cl-floor-base{fill:var(--lavender-100);}
.cl-r6 .cl-floor-base{fill:var(--sky-100);}
.cl-r7 .cl-floor-base{fill:var(--teal-50);}
.cl-r8 .cl-floor-base{fill:var(--sky-100);}
.cl-wall{fill:none;stroke:var(--teal-300);stroke-width:1.4;}
.cl-door{stroke:var(--teal-400);stroke-width:3.2;stroke-linecap:round;}
.cl-f1{fill:var(--teal-400);}.cl-f2{fill:var(--teal-200);}.cl-f3{fill:var(--yellow-300);}.cl-f4{fill:var(--bg-card);}
.cl-room text{font-size:11.5px;font-weight:800;fill:var(--text-main);text-anchor:middle;}
.cl-room text.pass{font-size:9px;font-weight:700;fill:var(--teal-500);}
.cl-walk .cl-room,.cl-walk .cl-hall{cursor:pointer;}
.cl-room.can .cl-wall{stroke:var(--highlight);stroke-width:2.6;}
.cl-room.can .cl-floor-base{fill:var(--highlight-soft);}
.cl-hall.can{fill:var(--yellow-200);}
.cl-walk .cl-room:active .cl-floor-base,.cl-walk .cl-hall:active{fill:var(--yellow-300);}
@media (hover:hover){.cl-room.can:hover .cl-floor-base,.cl-hall.can:hover{fill:var(--yellow-300);}}
.cl-pawn{transition:transform .35s cubic-bezier(.2,.8,.2,1);pointer-events:none;}
.cl-pawn text{font-size:10.5px;font-weight:800;text-anchor:middle;}
.cl-pawn .ring{fill:none;stroke:var(--text-main);stroke-width:2;visibility:hidden;}
.cl-pawn.turn .ring{visibility:visible;}
.cl-pawn.idle{opacity:.55;}

/* ── 오른쪽 ── */
.cl-side{min-width:0;min-height:0;display:flex;flex-direction:column;gap:6px;}
.cl-top{flex:none;display:flex;flex-direction:column;gap:6px;}
.cl-status{display:flex;align-items:center;gap:8px;min-height:30px;}
.cl-msg{min-width:0;font-size:16px;font-weight:800;line-height:1.3;word-break:keep-all;overflow-wrap:anywhere;}
.cl-dice{display:flex;gap:4px;flex:none;}
.cl-dice svg{width:26px;height:26px;display:block;}
.cl-dice.new svg{animation:cl-roll .3s cubic-bezier(.2,.8,.2,1);}
@keyframes cl-roll{from{opacity:0;transform:rotate(-70deg) scale(.7);}}
.cl-time{margin-left:auto;font-size:15px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;}
.cl-bar{flex:none;height:5px;border-radius:3px;background:var(--bg-subtle);overflow:hidden;}
.cl-bar i{display:block;height:100%;border-radius:3px;background:var(--accent);transform-origin:left;}
.cl-hurry .cl-time{color:var(--warn);}
.cl-hurry .cl-bar i{background:var(--warn);}
.cl-btns{display:flex;flex-wrap:wrap;gap:6px;}
.cl-btns:empty{display:none;}
.cl-btn{flex:1 1 auto;min-height:40px;padding:4px 14px;border:none;border-radius:var(--radius-md);font-size:15px!important;font-weight:800!important;
  background:var(--accent-soft);cursor:pointer;white-space:nowrap;transition:transform .1s ease-out;}
.cl-btn.main{background:var(--accent-hover);color:#fff!important;}
.cl-btn.risk{background:var(--danger-soft);color:var(--danger)!important;}
.cl-btn:active:not(:disabled){transform:scale(.97);}
.cl-btn:disabled{background:var(--bg-subtle);color:var(--text-muted)!important;cursor:default;}
.cl-news{font-size:13px;font-weight:500;line-height:1.45;padding:6px 10px;border-radius:var(--radius-sm);background:var(--bg-inset);word-break:keep-all;overflow-wrap:anywhere;}
.cl-news b{font-weight:800;}
.cl-news:empty{display:none;}
.cl-news.hot{background:var(--highlight-soft);box-shadow:inset 0 0 0 1.5px var(--highlight);}

.cl-people{display:grid;grid-template-columns:repeat(var(--per-row),minmax(0,1fr));gap:4px;}
.cl-person{display:flex;align-items:center;gap:5px;min-width:0;padding:3px 6px;border-radius:var(--radius-sm);font-size:13px;font-weight:700;background:var(--bg-inset);}
.cl-person.turn{background:var(--highlight-soft);box-shadow:inset 0 0 0 1.5px var(--highlight);}
.cl-person span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.cl-person em{margin-left:auto;flex:none;font-style:normal;font-weight:600;font-size:12px;}
.cl-person.out span{text-decoration:line-through;}
.cl-chip{flex:none;width:20px;height:20px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;line-height:1;}

.cl-tabs{display:flex;gap:4px;align-items:center;}
.cl-tab{min-height:28px;padding:2px 14px;border:none;border-radius:var(--radius-full);background:transparent;font-size:13px!important;font-weight:700!important;cursor:pointer;}
.cl-tab[aria-selected=true]{background:var(--accent-soft);font-weight:800!important;}
.cl-hint{margin-left:auto;font-size:12px;font-weight:500;}
.cl-pane{flex:1 1 0;min-height:0;overflow-y:auto;overscroll-behavior:contain;container:cl-pane / size;}
.cl-pane[hidden]{display:none;}

/* 메모장. 폭이 되면 두 단으로 접어 스크롤 없이 다 보인다 */
.cl-notes{display:flex;flex-direction:column;gap:6px;padding:8px 10px;border-radius:var(--radius-md);background:var(--bg-card);border:1px solid var(--border-soft);}
.cl-group{display:flex;flex-direction:column;}
.cl-row{display:grid;grid-template-columns:minmax(64px,1fr) repeat(var(--n),minmax(30px,48px));align-items:stretch;min-height:32px;border-bottom:1px solid var(--border-soft);}
.cl-row.head{min-height:26px;align-items:center;justify-items:center;border:none;position:sticky;top:0;background:var(--bg-main);z-index:1;}
.cl-row.head b{justify-self:start;font-size:12px;font-weight:800;color:var(--teal-500);}
.cl-row>span{align-self:center;font-size:13px;line-height:1.2;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.cl-row.found>span{font-weight:500;text-decoration:line-through;color:var(--text-muted);}
.cl-cell{min-width:0;padding:0;border:none;border-left:1px solid var(--border-soft);background:var(--bg-card);
  display:flex;align-items:center;justify-content:center;font-size:15px!important;font-weight:800!important;line-height:1;cursor:pointer;}
.cl-cell:active:not(:disabled){background:var(--highlight-soft);}
.cl-cell:disabled{background:var(--bg-inset);color:var(--text-muted);cursor:default;font-weight:600!important;}
.cl-cell.yes:disabled{background:var(--accent-soft);color:var(--accent-hover);font-weight:800!important;}
@container cl-pane (min-width:400px){
  .cl-notes{display:grid;grid-template-columns:1fr 1fr;gap:0 12px;align-items:start;}
  .cl-col{display:flex;flex-direction:column;}
  /* 왼쪽 단이 12줄 + 제목 둘이다. 남은 높이를 나눠 가져서 스크롤 없이 다 보인다 */
  .cl-row{min-height:clamp(17px,calc((100cqh - 56px)/12),32px);grid-template-columns:minmax(58px,1fr) repeat(var(--n),minmax(23px,40px));}
  .cl-row.head{min-height:21px;}
}
/* 폰: 메모 칸만 따로 스크롤하면 두세 줄밖에 안 보인다. 버튼만 붙여 두고 오른쪽(아래쪽)을 통째로 스크롤한다 */
@media (pointer:coarse){
  .cl-side{overflow-y:auto;overscroll-behavior:contain;}
  .cl-side>*{flex:none;}
  .cl-top{position:sticky;top:0;z-index:2;background:var(--bg-main);padding-bottom:4px;}
  .cl-pane{overflow:visible;container-type:inline-size;}
  .cl-row{min-height:36px;}
  .cl-row.head{position:static;}
  .cl-btn{min-height:44px;}
  .cl-tab{min-height:36px;}
  @container cl-pane (min-width:400px){.cl-row{min-height:32px;}}
}

.cl-log{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;}

/* ── 고르는 창 ── */
.cl-pick{position:absolute;inset:0;z-index:5;display:flex;align-items:center;justify-content:center;padding:8px;background:rgba(47,74,70,.42);animation:cl-in .16s ease-out;}
.cl-pick[hidden]{display:none;}
@keyframes cl-in{from{opacity:0;}}
.cl-sheet{width:min(640px,100%);max-height:100%;box-sizing:border-box;padding:14px;border-radius:var(--radius-lg);background:var(--bg-card);box-shadow:var(--shadow-lg);
  display:flex;flex-direction:column;gap:10px;}
.cl-sheet h3{margin:0;font-size:18px;font-weight:800;letter-spacing:-.01em;}
.cl-sheet p{margin:0;font-size:13px;font-weight:500;}
.cl-choices{flex:0 1 auto;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:8px;}
.cl-choices section>b{display:block;margin-bottom:4px;font-size:13px;font-weight:800;color:var(--teal-500);}
.cl-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(88px,1fr));gap:6px;}
.cl-card{min-height:44px;padding:2px 4px;border:2px solid var(--border);border-radius:var(--radius-sm);background:var(--bg-card);font-size:14px!important;font-weight:700!important;cursor:pointer;}
.cl-card.known{color:var(--text-muted)!important;text-decoration:line-through;background:var(--bg-inset);}
.cl-card[aria-pressed=true]{background:var(--highlight-soft);border-color:var(--highlight);font-weight:800!important;}

/* 세로로 길면 (폰 세로) 판을 위, 메모를 아래에 */
@container cl-root (max-aspect-ratio:1/1){
  .cl-screen{display:flex;flex-direction:column;gap:6px;padding:0 2px 4px;}
  .cl-board{flex:none;width:100%;}
  .cl-side{flex:1 1 0;gap:6px;}
}
/* 높이가 모자라면 (폰 가로) 여백과 줄을 줄인다 */
@container cl-root (max-height:400px){
  .cl-screen{padding:2px;gap:8px;}
  .cl-side{gap:4px;}
  .cl-status{min-height:26px;}
  .cl-msg{font-size:14px;}
  .cl-btn{min-height:40px;font-size:14px!important;}
  .cl-news{padding:3px 8px;font-size:12px;}
  .cl-person{padding:1px 5px;font-size:12px;}
  .cl-sheet{padding:10px;gap:6px;}
  .cl-card{min-height:38px;}
}
@media (prefers-reduced-motion:reduce){
  .cl-pawn,.cl-btn{transition:none;}
  .cl-dice.new svg,.cl-pick{animation:none;}
}
`;

/** 주사위 눈. 3×3 자리에 1~9 번을 매기고 찍을 자리를 고른다 */
const PIPS: Record<number, readonly number[]> = {
  1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9],
};
function dieSVG(n: number): string {
  const pips = (PIPS[n] ?? []).map((p) =>
    `<circle cx="${7 + ((p - 1) % 3) * 6}" cy="${6 + Math.floor((p - 1) / 3) * 6}" r="2.1" fill="#2f4a46"/>`).join('');
  return `<svg viewBox="0 0 26 26" aria-hidden="true"><rect x="1" y="3" width="24" height="22" rx="6" fill="#8ccfc6"/>
    <rect x="1" y="1" width="24" height="22" rx="6" fill="#fff" stroke="#3fb3a2" stroke-width="1.5"/>${pips}</svg>`;
}

/** 판의 바뀌지 않는 부분과 말. 매번 다시 그리지 않아야 말이 미끄러지듯 움직인다 */
function boardSVG(): string {
  let halls = '';
  let doors = '';
  MAP.forEach((line, y) => [...line].forEach((ch, x) => {
    if (ch !== '.' && ch !== '+') return;
    halls += `<rect class="cl-hall${ch === '+' ? ' door' : ''}" data-spot="${cellAt(x, y)}" x="${x * CELL}" y="${y * CELL}" width="${CELL}" height="${CELL}"/>`;
    if (ch !== '+') return;
    // 문은 방과 맞닿은 변에 긋는다
    const [px, py, m] = [x * CELL, y * CELL, 4];
    const isRoom = (cx: number, cy: number): boolean => /\d/.test(MAP[cy]?.[cx] ?? '');
    const d = isRoom(x - 1, y) ? `M${px} ${py + m}v${CELL - m * 2}`
      : isRoom(x + 1, y) ? `M${px + CELL} ${py + m}v${CELL - m * 2}`
        : isRoom(x, y - 1) ? `M${px + m} ${py}h${CELL - m * 2}` : `M${px + m} ${py + CELL}h${CELL - m * 2}`;
    doors += `<path class="cl-door" d="${d}"/>`;
  }));

  const rooms = ROOM_BOX.map(({ x, y, w, h }, room) => {
    const [px, py, pw] = [x * CELL, y * CELL, w * CELL];
    const to = PASSAGES[room];
    // 비밀 통로 표시는 방 맨 아래에 둔다. 그림과 겹치지 않게
    const pass = to === undefined ? '' : `<text class="pass" x="${px + pw / 2}" y="${py + h * CELL - 7}">⇄ ${escapeHtml(cardName(roomCard(to)))}</text>`;
    return `<g class="cl-room cl-r${room}" data-spot="${room}">
      <rect class="cl-floor-base" x="${px + 1}" y="${py + 1}" width="${pw - 2}" height="${h * CELL - 2}" rx="8"/>
      <rect x="${px + 1}" y="${py + 1}" width="${pw - 2}" height="${h * CELL - 2}" rx="8" fill="url(#cl-floor-${room})"/>
      <rect class="cl-wall" x="${px + 1}" y="${py + 1}" width="${pw - 2}" height="${h * CELL - 2}" rx="8"/>
      <text x="${px + pw / 2}" y="${py + 17}">${escapeHtml(cardName(roomCard(room)))}</text>
      <svg class="cl-ico" x="${px + pw / 2 - 18}" y="${py + 22}" width="36" height="36" viewBox="0 0 40 40">${ROOM_ICON[room]}</svg>${pass}</g>`;
  }).join('');

  const pawns = PAWN_COLORS.map((c, i) => `<g class="cl-pawn" data-pawn="${i}">
      <circle cy="1.5" r="8" fill="${c.side}"/><circle cy="-.5" r="8" fill="${c.fill}" stroke="${c.side}"/>
      <circle class="ring" r="10"/>
      <text y="3.4" fill="${c.ink}">${escapeHtml([...cardName(i)][0]!)}</text></g>`).join('');
  // 바깥 여백(FRAME)을 같이 그려서 가장자리 말이 카드 안에 머문다. 잘림 방지를 CSS 에 기대지 않는다
  const [fx, fy] = [-FRAME, -FRAME];
  const [fw, fh] = [MAP_W * CELL + FRAME * 2, MAP.length * CELL + FRAME * 2];
  const floors = FLOOR_PATS.map((pat, i) =>
    `<pattern id="cl-floor-${i}" width="10" height="10" patternUnits="userSpaceOnUse">${pat}</pattern>`).join('');
  return `<svg class="cl-board" viewBox="${fx} ${fy} ${fw} ${fh}" role="group" aria-label="${escapeHtml(t('저택 지도'))}">
    <defs>${floors}</defs>
    <rect class="cl-frame" x="${fx}" y="${fy}" width="${fw}" height="${fh}" rx="14"/>
    <g>${halls}</g>${rooms}${doors}${pawns}</svg>`;
}

interface Picking {
  mode: 'suggest' | 'accuse';
  chosen: Partial<Record<CardKind, number>>;
}

export class ClueRenderer {
  private root = document.createElement('div');
  private view: TableView | null = null;
  private paused = false;
  /** 이 단계가 끝나는 시각 (내 performance.now 기준). 정지 중에는 남은 ms 를 대신 들고 있는다 */
  private endsAt = 0;
  private frozenMs = 0;
  private tick: number;
  private retry: number | null = null;
  /** 직접 적은 메모. 이 화면에만 있고 아무에게도 안 보낸다 */
  private manual = new Map<NoteKey, Manual>();
  private picking: Picking | null = null;
  /** 마지막에 넣은 HTML. 같으면 그대로 둔다 — 새로 만들면 누르는 중인 버튼이 사라져 클릭이 씹힌다 */
  private drawn = new Map<string, string>();

  constructor(canvas: HTMLCanvasElement, private me: string, private cb: ClueCallbacks) {
    if (!document.getElementById('cl-style')) {
      const style = document.createElement('style');
      style.id = 'cl-style';
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    canvas.style.display = 'none';
    this.root.className = 'cl-root';
    this.root.innerHTML = `<div class="cl-screen">${boardSVG()}
      <div class="cl-side">
        <div class="cl-top"><div class="cl-status"><span class="cl-msg" aria-live="polite"></span><span class="cl-dice"></span><span class="cl-time"></span></div>
        <div class="cl-bar"><i></i></div>
        <div class="cl-btns"></div></div>
        <div class="cl-news" aria-live="polite"></div>
        <div class="cl-people"></div>
        <div class="cl-tabs" role="tablist">
          <button type="button" class="cl-tab" role="tab" data-tab="notes" aria-selected="true">${escapeHtml(t('메모'))}</button>
          <button type="button" class="cl-tab" role="tab" data-tab="log" aria-selected="false">${escapeHtml(t('추리 기록'))}</button>
          <span class="cl-hint"></span>
        </div>
        <div class="cl-pane" data-pane="notes"><div class="cl-notes"></div></div>
        <div class="cl-pane" data-pane="log" hidden><ol class="cl-log"></ol></div>
      </div>
    </div>
    <div class="cl-pick" hidden></div>`;
    canvas.parentElement!.appendChild(this.root);

    this.root.addEventListener('click', (e) => this.onClick(e.target as Element));
    this.root.addEventListener('keydown', (e) => {
      // Esc 로는 창을 닫지 않는다. Esc 는 보스키가 먼저 가로채서 함께 눌린다 (닫기 버튼 · 바깥 클릭으로 닫는다)
      const room = (e.target as Element).closest('.cl-room');
      if (room && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); this.onClick(room); }
    });
    this.tick = window.setInterval(() => this.renderTime(), 200);
  }

  setView(view: TableView): void {
    const prev = this.view;
    this.view = view;
    this.endsAt = performance.now() + view.remainMs;
    this.frozenMs = view.remainMs;
    this.unlock();

    const rolled = !!view.dice && !prev?.dice;
    this.html('.cl-dice', view.dice ? view.dice.map(dieSVG).join('') : '');
    this.el('.cl-dice').classList.toggle('new', rolled);
    this.html('.cl-msg', this.messageHTML(view));
    this.html('.cl-btns', this.buttonsHTML(view));
    // 여섯이면 세 명씩 두 줄, 넷까지는 한 줄
    this.el('.cl-people').style.setProperty('--per-row', String(view.seats.length > 4 ? 3 : view.seats.length));
    this.html('.cl-people', view.seats.map((s) => this.personHTML(view, s)).join(''));
    this.renderNews(view);
    this.renderBoard(view);
    this.renderNotes(view);
    this.html('.cl-log', [...view.log].reverse().map((e) => `<li class="cl-news">${this.entryHTML(e)}</li>`).join('')
      || `<li>${escapeHtml(t('아직 아무도 추리하지 않았어요'))}</li>`);
    this.el('.cl-hint').textContent = this.mySeat() ? t('칸을 눌러 ○ × ? 를 적어요') : t('관전 중이라 손패와 정답은 안 보여요');

    // 고르는 사이에 차례가 넘어갔으면 창을 닫는다
    const mode = this.picking?.mode;
    if (mode && !(mode === 'suggest' ? this.canSuggest(view) : this.canAccuse(view))) this.closePick();
    this.renderTime();
  }

  setPaused(paused: boolean): void {
    if (paused) this.frozenMs = Math.max(0, this.endsAt - performance.now());
    else this.endsAt = performance.now() + this.frozenMs;
    this.paused = paused;
  }

  destroy(): void {
    window.clearInterval(this.tick);
    if (this.retry !== null) window.clearTimeout(this.retry);
    this.picking = null; // 떠 있던 확인창이 나중에 행동을 보내지 않게
    this.root.remove();
  }

  // ── 작은 도구 ──

  private el(selector: string): HTMLElement {
    return this.root.querySelector<HTMLElement>(selector)!;
  }
  private html(selector: string, html: string): void {
    if (this.drawn.get(selector) === html) return;
    this.drawn.set(selector, html);
    this.el(selector).innerHTML = html;
  }
  private mySeat(): SeatView | undefined {
    return this.view?.seats.find((s) => s.peerId === this.me);
  }
  private name(peerId: string | null): string {
    if (peerId === this.me) return t('나');
    return this.view?.seats.find((s) => s.peerId === peerId)?.nickname ?? '';
  }
  private myTurn(v: TableView): boolean {
    return v.turn === this.me && v.step !== 'refute' && v.step !== 'over';
  }
  private canSuggest(v: TableView): boolean { return this.myTurn(v) && v.step === 'act' && v.canSuggest; }
  private canAccuse(v: TableView): boolean { return this.myTurn(v); }

  // ── 누르기 ──

  private send(action: Action): void {
    // 답이 오기 전에 또 누르지 않게 잠근다. 다음 판이 오면 풀린다
    this.root.querySelectorAll<HTMLButtonElement>('.cl-side .cl-btns button').forEach((b) => { b.disabled = true; });
    if (this.retry !== null) window.clearTimeout(this.retry);
    this.retry = window.setTimeout(() => this.unlock(), RETRY_MS);
    this.cb.onAction(action);
  }

  private unlock(): void {
    if (this.retry !== null) { window.clearTimeout(this.retry); this.retry = null; }
    this.root.querySelectorAll<HTMLButtonElement>('.cl-side .cl-btns button').forEach((b) => { b.disabled = false; });
  }

  private onClick(target: Element): void {
    const v = this.view;
    if (!v || this.paused) return;
    const hit = target.closest<HTMLElement>('[data-spot],[data-do],[data-show],[data-note],[data-tab],[data-pick]');
    if (!hit) {
      if (target.classList.contains('cl-pick')) this.closePick(); // 창 바깥
      return;
    }
    const d = hit.dataset;
    if (d['spot'] !== undefined) {
      if (this.myTurn(v) && v.step === 'walk' && walkTo(v, Number(d['spot'])) !== null) {
        this.send({ type: 'go', to: Number(d['spot']) });
      }
    } else if (d['show'] !== undefined) this.send({ type: 'show', card: Number(d['show']) });
    else if (d['note'] !== undefined) this.cycleNote(d['note'] as NoteKey);
    else if (d['tab'] !== undefined) this.openTab(d['tab']);
    else if (d['pick'] !== undefined) this.choose(Number(d['pick']));
    else this.doButton(d['do']!);
  }

  private doButton(what: string): void {
    switch (what) {
      case 'roll': case 'passage': case 'stay': case 'end': this.send({ type: what }); break;
      case 'suggest': case 'accuse':
        this.picking = { mode: what, chosen: {} };
        this.renderPick();
        this.root.querySelector<HTMLElement>('.cl-card')?.focus();
        break;
      case 'close': this.closePick(); break;
      case 'confirm': void this.confirmPick(); break;
    }
  }

  private openTab(tab: string): void {
    this.root.querySelectorAll<HTMLElement>('.cl-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset['tab'] === tab)));
    this.root.querySelectorAll<HTMLElement>('.cl-pane').forEach((p) => { p.hidden = p.dataset['pane'] !== tab; });
    this.el('.cl-hint').style.visibility = tab === 'notes' ? '' : 'hidden';
  }

  private cycleNote(key: NoteKey): void {
    const next = MANUAL[(MANUAL.indexOf(this.manual.get(key) ?? '') + 1) % MANUAL.length]!;
    this.manual.set(key, next);
    // 표를 통째로 다시 그리면 누른 칸이 새로 생겨 포커스가 날아간다. 그 칸만 고친다
    const cell = this.root.querySelector<HTMLElement>(`[data-note="${globalThis.CSS.escape(key)}"]`);
    if (cell) {
      // aria-label 은 '카드, 사람 표시' 형태라 예전 표시만 떼고 새 표시를 붙인다
      const prev = cell.textContent ?? '';
      const label = (cell.getAttribute('aria-label') ?? '').slice(0, -(prev.length + 1));
      cell.textContent = next;
      cell.setAttribute('aria-label', `${label} ${next}`);
    }
    this.drawn.delete('.cl-notes');
  }

  // ── 추리 · 고발 창 ──

  private closePick(): void {
    this.picking = null;
    this.el('.cl-pick').hidden = true;
  }

  private choose(card: number): void {
    const kind = kindOf(card);
    if (!this.picking || !kind) return;
    this.picking.chosen[kind] = card;
    this.root.querySelectorAll<HTMLElement>('[data-pick]').forEach((b) => {
      b.setAttribute('aria-pressed', String(Object.values(this.picking!.chosen).includes(Number(b.dataset['pick']))));
    });
    (this.el('.cl-pick [data-do=confirm]') as HTMLButtonElement).disabled = !this.pickReady();
  }

  private pickReady(): boolean {
    const { mode, chosen } = this.picking!;
    return chosen.suspect !== undefined && chosen.tool !== undefined && (mode === 'suggest' || chosen.room !== undefined);
  }

  private async confirmPick(): Promise<void> {
    if (!this.picking || !this.pickReady()) return;
    const { mode, chosen } = this.picking;
    if (mode === 'suggest') {
      this.closePick();
      this.send({ type: 'suggest', suspect: chosen.suspect!, tool: chosen.tool! });
      return;
    }
    const cards: Triple = [chosen.suspect!, chosen.tool!, chosen.room!];
    const ok = await showConfirm({
      title: t('이대로 고발할까요?'),
      message: `${cards.map(cardName).join(' · ')}\n${t('틀리면 탈락이에요. 되돌릴 수 없어요.')}`,
      confirmLabel: t('고발하기'), danger: true,
    });
    // 묻는 사이에 시간이 끝나 창이 닫혔으면 보내지 않는다
    if (!ok || !this.picking || this.paused) return;
    this.closePick();
    this.send({ type: 'accuse', cards });
  }

  private renderPick(): void {
    const v = this.view!;
    const { mode } = this.picking!;
    const marks = autoMarks(v);
    const known = (card: number): boolean => v.seats.some((s) => marks.get(noteKey(card, s.peerId)) === 'yes');
    const here = cardName(roomCard(spotOf(v)));
    const groups = KINDS.filter((k) => mode === 'accuse' || k !== 'room').map((kind) => `<section><b>${escapeHtml(kindLabel(kind))}</b>
      <div class="cl-cards">${cardsOf(kind).map((c) =>
    `<button type="button" class="cl-card${known(c) ? ' known' : ''}" data-pick="${c}" aria-pressed="false">${escapeHtml(cardName(c))}</button>`).join('')}</div></section>`).join('');
    this.el('.cl-pick').innerHTML = `<div class="cl-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(mode === 'suggest' ? t('추리하기') : t('고발하기'))}">
      <div class="cl-status"><h3>${escapeHtml(mode === 'suggest' ? t('{0}에서 추리하기', here) : t('범인 고발하기'))}</h3><span class="cl-time"></span></div>
      <p>${escapeHtml(mode === 'suggest' ? t('줄이 그어진 카드는 누가 가졌는지 이미 알아요') : t('맞히면 승리, 틀리면 탈락이에요. 줄이 그어진 카드는 정답이 아니에요'))}</p>
      <div class="cl-choices">${groups}</div>
      <div class="cl-btns"><button type="button" class="cl-btn" data-do="close">${escapeHtml(t('닫기'))}</button>
        <button type="button" class="cl-btn ${mode === 'suggest' ? 'main' : 'risk'}" data-do="confirm" disabled>${escapeHtml(mode === 'suggest' ? t('추리하기') : t('고발하기'))}</button></div></div>`;
    this.el('.cl-pick').hidden = false;
    this.renderTime();
  }

  // ── 그리기 ──

  private messageHTML(v: TableView): string {
    const turn = this.name(v.turn);
    if (v.step === 'over') {
      const solved = v.log.some((e) => e.kind === 'accuse' && e.ok);
      const mine = v.winner === this.me;
      return escapeHtml(solved ? (mine ? t('범인을 맞혔어요!') : t('{0} 님이 범인을 맞혔어요!', this.name(v.winner)))
        : mine ? t('혼자 남아서 이겼어요!') : t('{0} 님이 혼자 남아서 이겼어요!', this.name(v.winner)));
    }
    if (v.step === 'refute') {
      const who = waitingOn(v);
      return escapeHtml(who === this.me ? t('{0} 님에게 보여줄 카드를 골라요', turn) : t('{0} 님이 보여줄 카드를 고르고 있어요', this.name(who)));
    }
    if (v.turn !== this.me) return escapeHtml(t('{0} 님 차례예요', turn));
    if (v.step === 'move') return escapeHtml(t('내 차례예요'));
    if (v.step === 'walk') return escapeHtml(t('{0}칸까지 갈 수 있어요. 지도를 눌러요', v.dice![0] + v.dice![1]));
    return escapeHtml(v.canSuggest ? t('{0}에 왔어요. 추리해 볼까요?', cardName(roomCard(spotOf(v)))) : t('고발하거나 차례를 끝내요'));
  }

  private buttonsHTML(v: TableView): string {
    const btn = (what: string, label: string, cls = ''): string =>
      `<button type="button" class="cl-btn ${cls}" data-do="${what}">${escapeHtml(label)}</button>`;
    const ask = v.log.at(-1);
    if (v.step === 'refute' && ask?.kind === 'suggest' && ask.shownBy === this.me) {
      return (this.mySeat()?.hand ?? []).filter((c) => ask.cards.includes(c)).map((c) =>
        `<button type="button" class="cl-btn main" data-show="${c}">${escapeHtml(cardName(c))}</button>`).join('');
    }
    if (!this.myTurn(v)) return '';
    const accuse = btn('accuse', t('고발'), 'risk');
    const end = btn('end', t('차례 끝내기'));
    if (v.step === 'walk') return accuse + end;
    if (v.step === 'act') return (v.canSuggest ? btn('suggest', t('추리하기'), 'main') : '') + accuse + end;
    const to = PASSAGES[spotOf(v)];
    return btn('roll', t('주사위 굴리기'), 'main')
      + (this.mySeat()?.summoned ? btn('stay', t('여기서 추리')) : '')
      + (to === undefined ? '' : btn('passage', t('비밀 통로로 {0}', cardName(roomCard(to)))))
      + accuse;
  }

  private chip(suspect: number): string {
    const c = PAWN_COLORS[suspect]!;
    return `<i class="cl-chip" style="background:${c.fill};color:${c.ink};font-style:normal" title="${escapeHtml(cardName(suspect))}">${escapeHtml([...cardName(suspect)][0]!)}</i>`;
  }

  private personHTML(v: TableView, s: SeatView): string {
    const now = v.step !== 'over' && waitingOn(v) === s.peerId;
    const state = s.out === 'wrong' ? t('탈락') : s.out === 'left' ? t('나감') : t('{0}장', s.handCount);
    return `<div class="cl-person${now ? ' turn' : ''}${s.out ? ' out' : ''}">${this.chip(s.suspect)}<span>${escapeHtml(this.name(s.peerId))}</span><em>${escapeHtml(state)}</em></div>`;
  }

  /** 기록 한 줄. brief 는 최근 소식 칸 — 결과가 중요하니 "없음" 명단은 기록 탭에서만 보여준다 */
  private entryHTML(e: LogEntry, brief = false): string {
    const cards = escapeHtml(e.cards.map(cardName).join(' · '));
    const by = `<b>${escapeHtml(this.name(e.by))}</b>`;
    if (e.kind === 'accuse') return `${by} ${escapeHtml(t('고발'))}: ${cards} → <b>${escapeHtml(e.ok ? t('정답') : t('틀림'))}</b>`;
    const names = (ids: readonly string[]): string => escapeHtml(ids.map((id) => this.name(id)).join(', '));
    const parts = !brief && e.passed.length > 0 && e.state !== 'none' ? [`${escapeHtml(t('없음'))}: ${names(e.passed)}`] : [];
    if (e.state === 'none') parts.push(`<b>${escapeHtml(t('남은 사람 중에는 아무도 없었어요'))}</b>`);
    else if (e.state === 'cancelled') parts.push(escapeHtml(t('도중에 취소됐어요')));
    else if (e.state === 'shown') {
      const shower = this.name(e.shownBy);
      parts.push(e.card === null ? escapeHtml(t('{0} 님이 한 장 보여줬어요', shower))
        : `<b>${escapeHtml(e.shownBy === this.me ? t('내가 {0} 카드를 보여줬어요', cardName(e.card)) : t('{0} 님이 {1} 카드를 보여줬어요', shower, cardName(e.card)))}</b>`);
    }
    return `${by}: ${cards}${parts.length > 0 ? `<br>${parts.join(' / ')}` : ''}`;
  }

  private renderNews(v: TableView): void {
    const last = v.log.at(-1);
    // 정답을 아는 사람(탈락 · 관전 · 끝난 뒤)에게는 정답이 가장 중요한 소식이다
    const answer = v.answer ? `<b>${escapeHtml(t('정답'))}: ${escapeHtml(v.answer.map(cardName).join(' · '))}</b>` : '';
    this.html('.cl-news', [answer, last ? this.entryHTML(last, true) : ''].filter(Boolean).join('<br>'));
    const forMe = last?.kind === 'suggest' && last.by === this.me && last.state !== 'asking' && v.turn === this.me;
    this.el('.cl-news').classList.toggle('hot', forMe || v.step === 'over');
  }

  private renderBoard(v: TableView): void {
    const walking = this.myTurn(v) && v.step === 'walk';
    const reach = walking ? walkable(v) : new Map<number, number>();
    this.el('.cl-board').classList.toggle('cl-walk', walking);
    this.root.querySelectorAll<SVGElement>('.cl-board [data-spot]').forEach((node) => {
      const spot = Number(node.dataset['spot']);
      node.classList.toggle('can', reach.has(spot));
      if (spot >= ROOM_COUNT) return;
      // 방은 키보드로도 고를 수 있게
      if (walking && spot !== spotOf(v)) {
        node.setAttribute('tabindex', '0');
        node.setAttribute('role', 'button');
        node.setAttribute('aria-label', cardName(roomCard(spot)));
      } else for (const a of ['tabindex', 'role', 'aria-label']) node.removeAttribute(a);
    });

    const inRoom = new Map<number, number[]>();
    v.pawns.forEach((spot, i) => { if (spot < ROOM_COUNT) inRoom.set(spot, [...(inRoom.get(spot) ?? []), i]); });
    const turnPawn = v.step === 'over' ? -1 : v.seats.find((s) => s.peerId === v.turn)?.suspect;
    v.pawns.forEach((spot, i) => {
      let [x, y] = [0, 0];
      if (spot < ROOM_COUNT) {
        // 방 아래쪽에 한 줄로 세운다. 여섯이 다 모이면 살짝 겹친다
        const box = ROOM_BOX[spot]!;
        const crowd = inRoom.get(spot)!;
        const gap = Math.min(19, (box.w * CELL - 22) / Math.max(1, crowd.length - 1));
        x = (box.x + box.w / 2) * CELL + (crowd.indexOf(i) - (crowd.length - 1) / 2) * gap;
        y = (box.y + box.h) * CELL - 14;
      } else {
        const cell = cellXY(spot);
        x = (cell.x + 0.5) * CELL;
        y = (cell.y + 0.5) * CELL;
      }
      const pawn = this.root.querySelector<SVGElement>(`[data-pawn="${i}"]`)!;
      pawn.style.transform = `translate(${x}px,${y}px)`;
      pawn.classList.toggle('turn', i === turnPawn);
      pawn.classList.toggle('idle', !v.seats.some((s) => s.suspect === i && !s.out));
    });
  }

  private renderNotes(v: TableView): void {
    const marks = autoMarks(v);
    const editable = !!this.mySeat();
    const group = (kind: CardKind): string => {
      const head = `<div class="cl-row head"><b>${escapeHtml(kindLabel(kind))}</b>${v.seats.map((s) => this.chip(s.suspect)).join('')}</div>`;
      const rows = cardsOf(kind).map((card) => {
        const cells = v.seats.map((s) => {
          const key = noteKey(card, s.peerId);
          const auto = marks.get(key);
          const text = auto ? (auto === 'yes' ? '○' : '×') : this.manual.get(key) ?? '';
          const label = escapeHtml(`${cardName(card)}, ${this.name(s.peerId)}`);
          return `<button type="button" class="cl-cell${auto === 'yes' ? ' yes' : ''}" data-note="${escapeHtml(key)}" aria-label="${label} ${text}"${auto || !editable ? ' disabled' : ''}>${text}</button>`;
        }).join('');
        const found = v.seats.some((s) => marks.get(noteKey(card, s.peerId)) === 'yes');
        return `<div class="cl-row${found ? ' found' : ''}"><span>${escapeHtml(cardName(card))}</span>${cells}</div>`;
      }).join('');
      return `<div class="cl-group">${head}${rows}</div>`;
    };
    this.el('.cl-notes').style.setProperty('--n', String(v.seats.length));
    this.html('.cl-notes', `<div class="cl-col">${group('suspect')}${group('tool')}</div><div class="cl-col">${group('room')}</div>`);
  }

  private renderTime(): void {
    const v = this.view;
    if (!v || this.paused) return;
    const ms = Math.max(0, this.endsAt - performance.now());
    const over = v.step === 'over';
    this.root.querySelectorAll('.cl-time').forEach((n) => { n.textContent = over ? '' : t('{0}초', Math.ceil(ms / 1000)); });
    this.el('.cl-bar').style.visibility = over ? 'hidden' : '';
    this.el('.cl-bar i').style.transform = `scaleX(${Math.min(1, ms / (v.step === 'refute' ? REFUTE_MS : TURN_MS))})`;
    this.root.classList.toggle('cl-hurry', !over && ms <= HURRY_MS);
  }
}
