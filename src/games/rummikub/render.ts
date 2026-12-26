/**
 * 루미큐브 렌더러 (HTML DOM — 타일을 끌어 옮겨야 해서 캔버스는 숨긴다)
 *
 * 바닥도 내 판도 **격자**다. 조합 상자 같은 건 없다. 실물처럼 아무 칸에나 늘어놓고,
 * 가로로 딱 붙은 것끼리가 한 조합이 된다 (한 칸만 띄면 남남).
 * "조합을 만든다" 는 조작이 따로 없어서, 손이 하는 일이 실물과 똑같아진다.
 *
 * 턴 중의 조작은 전부 여기 안에서만 벌어진다. 호스트가 준 판을 복사해서 `board` 에
 * 두고, 끌어 옮기는 건 `board` 만 바꾼다. 턴 끝내기를 누를 때 `board` 를 통째로
 * 호스트에 보낸다. 퇴짜를 맞으면 그냥 되돌리면 된다.
 *
 * 옮기는 방법 세 가지를 다 지원한다.
 *   · 끌기      — 실물에 가장 가깝다. 누른 채 움직이면 타일이 손끝을 따라온다
 *   · 꾹 눌러 쓸기 — 누르고 있다가 옆으로 쓸면 연속된 타일이 통째로 골라진다
 *   · 탭 → 탭   — 타일을 누르고 놓을 칸을 누른다. 오작동이 적다
 *
 * 규칙상 **바닥에 있던 타일은 내 판으로 못 가져온다**. 그래서 어디서 온 타일인지를
 * (serverBoardIds) 기억해두고 내 판으로 돌아가는 건 내 타일만 허용한다.
 */

import { t, tp } from '../../core/i18n';
import type { Phrase } from '../../core/i18n';
import type { Placed, Tile } from './rules';
import {
  sortByColor, sortByNumber, validateSet, setScore, deriveGroups, cellKey,
  FIRST_MELD_MIN, MIN_SET, BOARD_COLS, BOARD_ROWS,
} from './rules';
import type { SyncPlayer } from './netSync';
import { escapeHtml } from '../../ui/escape';

/** 내 판은 두 줄 (실물 거치대와 같다). 가로 칸수는 바닥과 같아서 타일 크기가 안 바뀐다 */
const RACK_WIDE = { rows: 2, cols: BOARD_COLS };
/** 폰 세로 — 24칸을 폭에 맞추면 손패가 안 읽힌다. 내 판만 칸을 줄여 크게 그린다 (담는 장수는 비슷) */
const RACK_TALL = { rows: 5, cols: 10 };
/** 타일 세로/가로 비 — 실물 타일은 세로로 길다 */
const TILE_RATIO = 1.18;
/** 이만큼 누르고 있으면 "꾹 누름" (ms). 넘기면 쓸어서 연속 선택이 된다 */
const HOLD_MS = 220;
/** 이만큼 움직이면 끌기로 본다 (px). 손떨림으로 끌려가지 않게 */
const DRAG_SLOP = 5;

/** 폰 세로에서 바닥을 크게 볼 때 한 화면에 들어오는 칸 수 (전체 24칸의 절반) */
const ZOOM_COLS = 12;
/** 타일을 끌고 바닥 가장자리 이만큼 안에 들어오면 바닥이 따라 움직인다 (px) */
const EDGE = 32;
const EDGE_SPEED = 320; // px/s, 맨 끝에 댔을 때
/** 이만큼 머물러야 움직이기 시작한다 (ms). 맨 끝 칸에 그냥 놓으려는 손과 구분한다 */
const EDGE_DWELL_MS = 300;

const PAD = 10;
const GAP = 7;

export interface RkRenderState {
  players: SyncPlayer[];
  turnPeerId: string | null;
  board: Placed[];
  myHand: Tile[];
  poolLeft: number;
  turnDeadline: number;
  news: Phrase;
  myPeerId: string;
  isSpectator: boolean;
}

export interface RkCallbacks {
  onCommit(board: Placed[]): void;
  onDraw(): void;
  /** 내 차례에 바닥을 건드릴 때마다 — 남들에게 중계하라고 알린다 */
  onWorkChanged(board: Placed[]): void;
}

/**
 * 조커 얼굴. 실물 루미큐브 조커는 별이 아니라 **웃는 얼굴**이다 (빨강·검정 한 장씩).
 * stroke/fill 을 currentColor 로 두면 타일 색(c-red / c-black)을 그대로 따라간다.
 */
const JOKER_FACE = `<svg class="rk-joker" viewBox="0 0 24 24" aria-label="${t('조커')}">
  <circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="1.9"/>
  <circle cx="8.9" cy="9.9" r="1.35" fill="currentColor"/>
  <circle cx="15.1" cy="9.9" r="1.35" fill="currentColor"/>
  <path d="M7.4 13.6c1.3 2.6 7.9 2.6 9.2 0" fill="none" stroke="currentColor"
        stroke-width="1.9" stroke-linecap="round"/>
</svg>`;

type Zone = 'board' | 'rack';
interface Cell { zone: Zone; row: number; col: number }

export class RummikubRenderer {
  private canvas: HTMLCanvasElement;
  private cb: RkCallbacks;
  private root: HTMLDivElement;
  private styleEl: HTMLStyleElement;

  private topEl: HTMLDivElement;
  private boardWrap: HTMLDivElement;
  private boardEl: HTMLDivElement;
  private rackEl: HTMLDivElement;
  private actionEl: HTMLDivElement;
  private noticeEl: HTMLDivElement;
  private ghostEl: HTMLDivElement;
  private dropEl: HTMLDivElement;
  private zoomEl: HTMLButtonElement;

  private last: RkRenderState | null = null;
  private ro: ResizeObserver | null = null;

  /** 턴 중 작업본 — 확정 전까지 여기만 바뀐다 */
  private board: Placed[] = [];
  /** 내 판. 동기화하지 않는다 — 어떻게 늘어놓든 나만 본다 */
  private rack: Placed[] = [];
  /** 이번 턴 시작 시점에 바닥에 있던 타일 (내 판으로 되돌릴 수 없는 것들) */
  private serverBoardIds = new Set<number>();
  /** 골라 둔 타일들 */
  private picked: number[] = [];

  // --- 집는 중 ---
  private press: { id: number; x0: number; y0: number; pointerId: number } | null = null;
  private tapCell: Cell | null = null;
  private holdTimer: number | null = null;
  /** 꾹 눌러 쓸기 중인 기준 타일. null 이면 쓸기 아님 */
  private sweepFrom: number | null = null;
  /** 끌고 있는 타일들. 손을 떼면 null */
  private dragIds: number[] | null = null;
  /** 잡은 지점이 묶음 왼쪽 끝에서 얼마나 떨어졌나 (px) */
  private grabDx = 0;
  private grabDy = 0;
  /** 끌고 있는 손끝. 가만히 대고 있어도 바닥을 밀어야 해서 기억해 둔다 */
  private dragAt = { x: 0, y: 0 };
  private lastFrameAt = 0;
  /** 가장자리에 들어온 시각. 밖이면 null */
  private edgeSince: number | null = null;

  private cw = 36;
  /** 내 판 칸 크기 — 폰 세로에서만 바닥과 다르다 */
  private rcw = 0;
  private rch = 0;
  private rackSize = RACK_WIDE;
  private ghostZone: Zone = 'rack';
  private ch = 42;

  private sortMode: 'color' | 'number' = loadSortMode();
  private rejectText: Phrase = '';
  private rejectUntil = 0;
  private myTurnBefore = false;
  private viewKey = '';
  /** 바닥 크게 보기 — 폰 세로에서만 쓴다 */
  private zoomed = false;

  constructor(canvas: HTMLCanvasElement, cb: RkCallbacks) {
    this.canvas = canvas;
    this.cb = cb;
    canvas.style.display = 'none';

    this.styleEl = document.createElement('style');
    this.styleEl.textContent = CSS;
    document.head.appendChild(this.styleEl);

    this.root = document.createElement('div');
    this.root.className = 'rk-screen';
    this.root.innerHTML = `
      <div class="rk-top" id="rk-top"></div>
      <button class="rk-zoom" id="rk-zoom" hidden></button>
      <div class="rk-gridwrap" id="rk-boardwrap"><div class="rk-grid rk-board" id="rk-board"></div></div>
      <div class="rk-notice" id="rk-notice"></div>
      <div class="rk-actions" id="rk-actions"></div>
      <div class="rk-gridwrap"><div class="rk-grid rk-rack" id="rk-rack"></div></div>
      <div class="rk-ghost" id="rk-ghost" hidden></div>
    `;
    const parent = canvas.parentElement;
    if (parent) {
      if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
      parent.appendChild(this.root);
    }
    const q = <T extends HTMLElement>(id: string): T => this.root.querySelector<T>('#' + id)!;
    this.topEl = q('rk-top');
    this.boardEl = q('rk-board');
    this.boardWrap = q('rk-boardwrap');
    this.zoomEl = q<HTMLButtonElement>('rk-zoom');
    this.zoomEl.addEventListener('click', () => this.toggleZoom());
    this.rackEl = q('rk-rack');
    this.actionEl = q('rk-actions');
    this.noticeEl = q('rk-notice');
    this.ghostEl = q('rk-ghost');

    // 끌고 가는 동안 "여기에 놓인다" 를 보여주는 칸. 격자 위에 떠 있다
    this.dropEl = document.createElement('div');
    this.dropEl.className = 'rk-drop';
    this.dropEl.hidden = true;

    this.ro = new ResizeObserver(() => { this.measure(); this.viewKey = ''; });
    this.ro.observe(this.root);

    this.wirePointer();
  }

  destroy(): void {
    this.ro?.disconnect();
    this.ro = null;
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.root.remove();
    this.styleEl.remove();
    this.canvas.style.display = '';
  }

  /**
   * 호스트에서 새 상태가 왔다. 작업본은 여기서 안 건드린다 — 턴·바닥·손패가 바뀌었을 때만
   * render() 가 다시 깐다. 무조건 깔면 남이 나가기만 해도 내가 만지던 판이 날아간다.
   */
  onNewState(myTurn: boolean): void {
    if (myTurn && !this.myTurnBefore) this.rejectText = '';
    this.myTurnBefore = myTurn;
  }

  /**
   * 남이 자기 차례에 바닥을 만지는 중 — 받은 모습을 그대로 깐다.
   * 검증은 안 한다(깨진 조합이면 빨갛게 보일 뿐이다). 내 차례면 무시한다.
   */
  applyPreview(board: Placed[]): void {
    const s = this.last;
    if (!s || s.turnPeerId === s.myPeerId) return;
    this.board = board.map((p) => ({ tile: p.tile, row: p.row, col: p.col }));
    this.viewKey = '';
  }

  showReject(reason: Phrase): void {
    this.rejectText = reason;
    this.rejectUntil = performance.now() + 4_000;
  }

  // ------------------------------------------------
  // 크기 재기
  // ------------------------------------------------

  /**
   * 칸 크기를 가로·세로 **둘 다** 보고 정한다.
   * 가로만 보면 노트북(세로 600px)에서 격자 여덟 줄이 화면 밖으로 밀려난다.
   */
  private measure(): void {
    // 폰 가로에선 안내·버튼이 오른쪽 칸으로 빠진다 (theme.css "폰 + 가로") → 세로 대신 가로를 뺀다
    const sideBySide = getComputedStyle(this.root).display === 'grid';
    const w = this.root.clientWidth - PAD * 2 - (sideBySide ? this.actionEl.offsetWidth + GAP : 0);
    const h = this.root.clientHeight - PAD * 2 - (sideBySide
      ? GAP * 2
      : this.topEl.offsetHeight + this.noticeEl.offsetHeight + this.actionEl.offsetHeight + GAP * 4);
    if (w <= 0 || h <= 0) return;
    const byWidth = w / BOARD_COLS;
    const byHeight = h / (BOARD_ROWS + RACK_WIDE.rows) / TILE_RATIO;
    const tall = this.root.clientHeight > this.root.clientWidth;
    const small = Math.floor(byWidth);
    const zoomed = tall && this.zoomed;
    const cw = zoomed ? Math.floor(w / ZOOM_COLS) : tall ? small : Math.max(16, Math.floor(Math.min(byWidth, byHeight)));
    if ((this.rackSize === RACK_TALL) !== tall) {
      this.rackSize = tall ? RACK_TALL : RACK_WIDE;
      this.reflowRack();
      this.viewKey = '';
    }
    const { rows, cols } = this.rackSize;
    const rcw = tall ? Math.min(Math.floor(w / cols), Math.floor(h * 0.5 / rows / TILE_RATIO)) : cw;
    const rch = Math.round(rcw * TILE_RATIO);
    // 바닥은 폭이 묶여 있으니 남는 높이만큼 타일을 길쭉하게 해서 누르기 쉽게
    const ch = tall ? Math.min(Math.round(small * 2.4), Math.floor((h - rch * rows) / BOARD_ROWS)) : Math.round(cw * TILE_RATIO);
    this.root.classList.toggle('is-tall', tall);
    const zoomIn = zoomed && !this.boardWrap.classList.contains('is-zoomed');
    this.boardWrap.classList.toggle('is-zoomed', zoomed);
    this.zoomEl.hidden = !tall;
    this.zoomEl.textContent = zoomed ? t('전체 보기') : t('크게 보기');
    this.rcw = rcw;
    this.rch = rch;
    this.cw = cw;
    this.ch = ch;
    const gw = `${cw * BOARD_COLS}px`;
    this.boardEl.style.width = gw;
    this.boardEl.style.height = `${ch * BOARD_ROWS}px`;
    this.rackEl.style.width = `${rcw * cols}px`;
    this.rackEl.style.height = `${rch * rows}px`;
    // 격자 눈금은 배경으로 그린다 — 칸마다 div 를 두면 180개가 된다
    const grid = (cw: number, ch: number): string => `repeating-linear-gradient(to right,var(--rk-line) 0 1px,transparent 1px ${cw}px),`
      + `repeating-linear-gradient(to bottom,var(--rk-line) 0 1px,transparent 1px ${ch}px)`;
    this.boardEl.style.backgroundImage = grid(cw, ch);
    this.rackEl.style.backgroundImage = grid(rcw, rch);
    // 크게 볼 때는(폰을 돌렸다 와도) 타일이 있는 곳부터. 빈 왼쪽 끝이 뜨면 바닥이 사라진 줄 안다
    if (zoomIn && this.board.length > 0) {
      this.boardWrap.scrollLeft = (Math.min(...this.board.map((p) => p.col)) - 1) * cw;
    }
  }

  private toggleZoom(): void {
    this.zoomed = !this.zoomed;
    this.measure();
    this.viewKey = '';
  }

  /** 타일을 끌고 가장자리에 대고 있으면 바닥을 그쪽으로 민다 — 안 보이는 칸에도 놓을 수 있게 */
  private edgeScroll(): void {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastFrameAt) / 1000);
    this.lastFrameAt = now;
    const { x, y } = this.dragAt;
    const r = this.boardWrap.getBoundingClientRect();
    // 가장자리에 얼마나 깊이 들어갔나 (-1 왼쪽 끝 ~ 1 오른쪽 끝, 0 이면 밖)
    const push = !this.dragIds || !this.boardWrap.classList.contains('is-zoomed') || y < r.top || y > r.bottom ? 0
      : clamp((x - r.right + EDGE) / EDGE, 0, 1) - clamp((r.left + EDGE - x) / EDGE, 0, 1);
    if (push === 0) { this.edgeSince = null; return; }
    this.edgeSince ??= now;
    if (now - this.edgeSince < EDGE_DWELL_MS) return;
    this.boardWrap.scrollLeft += push * EDGE_SPEED * dt;
    this.moveGhost(x, y); // 바닥이 움직였으니 놓일 칸도 다시 잡는다
  }

  // ------------------------------------------------
  // 그리기
  // ------------------------------------------------

  render(s: RkRenderState): void {
    this.edgeScroll();
    const first = this.last === null;
    const prev = this.last;
    this.last = s;

    // 서버 상태가 바뀌면(턴 교대/남의 커밋) 작업본을 새로 깐다.
    // 차례가 넘어갈 때도 다시 깐다 — 앞사람이 만지다 만 중간 상태(work 중계분)가
    // 그대로 남아 보이면 안 된다. 한 장 가져가고 끝낸 턴은 바닥이 그대로라
    // boardKey 만으로는 못 걸러낸다.
    if (first || !prev || prev.turnPeerId !== s.turnPeerId
      || boardKey(prev.board) !== boardKey(s.board)
      || handKey(prev.myHand) !== handKey(s.myHand)) {
      this.resetFrom(s);
    }

    const myTurn = !s.isSpectator && s.turnPeerId === s.myPeerId;
    this.drawTop(s, myTurn);

    const key = [
      boardKey(this.board), boardKey(this.rack), this.picked.join('.'),
      this.dragIds?.join('.') ?? '', myTurn, s.isSpectator, this.sortMode, this.cw, this.ch, this.rcw,
    ].join('#');
    if (key !== this.viewKey) {
      this.viewKey = key;
      this.drawBoard(myTurn);
      this.drawRack(s);
      this.drawActions(s, myTurn);
      // 칸 크기는 **다 그린 뒤에** 잰다 — 위아래 줄(차례 표시·버튼)의 실제 높이를
      // 빼고 남은 만큼을 격자 여덟 줄이 나눠 가져야 한다. 아직 비어 있을 때 재면
      // 남은 높이를 과하게 잡아서 노트북에서 내 판이 화면 밖으로 밀린다.
      // cw 가 바뀌면 key 도 바뀌니 다음 프레임에 한 번 더 그려지고 거기서 멈춘다.
      this.measure();
    }

    if (this.rejectText && performance.now() > this.rejectUntil) this.rejectText = '';
    const notice = tp(this.rejectText || s.news);
    this.noticeEl.textContent = notice;
    this.noticeEl.classList.toggle('is-bad', !!this.rejectText);
  }

  private drawTop(s: RkRenderState, myTurn: boolean): void {
    const turn = s.players.find((p) => p.peerId === s.turnPeerId);
    const left = s.turnDeadline > 0 ? Math.max(0, Math.ceil((s.turnDeadline - Date.now()) / 1000)) : null;
    this.topEl.innerHTML = `
      <div class="rk-turn${myTurn ? ' is-mine' : ''}">${
        s.turnPeerId === null ? t('게임 끝') : myTurn ? t('내 차례') : t('{0} 님 차례', escapeHtml(turn?.nickname ?? ''))
      }${left !== null ? ` <span class="rk-timer${left <= 10 ? ' is-hot' : ''}">${t('{0}초', left)}</span>` : ''}</div>
      <div class="rk-players">${s.players.map((p) => `
        <span class="rk-pchip${p.peerId === s.turnPeerId ? ' is-turn' : ''}${p.gone ? ' is-gone' : ''}">
          ${escapeHtml(p.nickname)}
          <b>${p.handCount}</b>${p.melded ? '' : `<i class="rk-nomeld">${t('미등록')}</i>`}
        </span>`).join('')}
        <span class="rk-pool">${t('더미 {0}', s.poolLeft)}</span>
      </div>`;
  }

  private tileHTML(p: Placed, movable: boolean, bad: boolean, zone: Zone): string {
    const item = p.tile;
    const cls = ['rk-tile', `c-${item.color}`, item.joker ? 'is-joker' : '',
      movable ? 'is-movable' : '', bad ? 'is-bad' : '',
      this.picked.includes(item.id) ? 'is-picked' : '',
      this.dragIds?.includes(item.id) ? 'is-lifted' : ''].filter(Boolean).join(' ');
    const { cw, ch } = this.cellSize(zone);
    // 좁은 칸은 여백을 아껴서라도 숫자를 키운다
    const fs = Math.round(cw * (cw < 20 ? 0.68 : 0.47));
    const style = `left:${p.col * cw + 1}px;top:${p.row * ch + 1}px;`
      + `width:${cw - 2}px;height:${ch - 2}px;font-size:${fs}px${cw < 20 ? ';border-width:1px;border-radius:4px;letter-spacing:-.5px' : ''}`;
    return `<div class="${cls}" data-tile="${item.id}" style="${style}">${
      item.joker ? JOKER_FACE : item.num}</div>`;
  }

  /**
   * 바닥. 붙어 있는 덩어리마다 테두리를 하나 둘러서 "여기까지가 한 조합" 을 보여준다.
   * 격자에 그냥 늘어놓기만 하면 어디서 끊기는지 눈으로 세야 한다.
   */
  private drawBoard(myTurn: boolean): void {
    const groups = deriveGroups(this.board);
    const badIds = new Set<number>();
    let frames = '';
    for (const g of groups) {
      const tiles = g.map((x) => x.tile);
      const ok = validateSet(tiles);
      // 세 장이 안 되면 "틀렸다" 기보다 "아직 모자라다" 라서 색을 다르게 쓴다
      const state = ok ? 'ok' : g.length < MIN_SET ? 'short' : 'bad';
      if (!ok) for (const x of g) badIds.add(x.tile.id);
      const head = g[0]!;
      frames += `<div class="rk-frame is-${state}" style="left:${head.col * this.cw}px;`
        + `top:${head.row * this.ch}px;width:${g.length * this.cw}px;height:${this.ch}px"></div>`;
    }
    const tiles = this.board
      .map((p) => this.tileHTML(p, myTurn, badIds.has(p.tile.id), 'board')).join('');
    this.boardEl.innerHTML = frames + tiles;
    this.boardEl.appendChild(this.dropEl);
  }

  private drawRack(s: RkRenderState): void {
    if (s.isSpectator) {
      this.rackEl.innerHTML = `<div class="rk-empty">${t('관전 중이에요')}</div>`;
      return;
    }
    // 내 판 타일은 **내 차례가 아니어도** 끌 수 있다. 기다리는 동안 뭘 낼지
    // 미리 맞춰보는 게 이 게임에서 기다리는 시간의 전부다.
    this.rackEl.innerHTML = this.rack.length === 0
      ? `<div class="rk-empty">${t('손패를 다 냈어요!')}</div>`
      : this.rack.map((p) => this.tileHTML(p, true, false, 'rack')).join('');
  }

  private drawActions(s: RkRenderState, myTurn: boolean): void {
    if (s.isSpectator) {
      this.actionEl.innerHTML = `<span class="rk-hint">${t('관전 중이에요')}</span>`;
      return;
    }
    if (!myTurn) {
      this.actionEl.innerHTML =
        `<span class="rk-hint">${t('내 차례를 기다리는 중… 내 판은 지금도 맞춰볼 수 있어요')}</span>`
        + SORT_BTN(this.sortMode);
      this.wireButtons(false);
      return;
    }
    const bad = deriveGroups(this.board).filter((g) => !validateSet(g.map((x) => x.tile))).length;
    const played = this.board.some((p) => !this.serverBoardIds.has(p.tile.id));
    // 되돌리기는 **뭐라도 건드렸으면** 살아 있어야 한다. 한 장도 안 냈어도
    // 바닥 조합을 쪼개 놨으면 되돌릴 수 있어야 한다.
    const dirty = played || boardKey(this.board) !== boardKey(this.last?.board ?? []);

    const info = bad > 0
      ? `<span class="rk-pickinfo is-bad">${t('조합이 안 된 묶음 {0}개 — 완성하거나 되돌려야 턴을 끝낼 수 있어요', bad)}</span>`
      : this.picked.length > 0
        ? `<span class="rk-pickinfo">${t('{0}장 고름 · 놓을 칸을 누르세요', this.picked.length)}</span>`
        : `<span class="rk-hint">${t('꾹 누른 채 옆으로 쓸면 여러 장이 골라져요')}</span>`;

    // 첫 등록 전에만 — 지금 깐 내 타일의 점수를 숫자로 보여준다.
    // 30점을 암산으로 세고 있으면 재미가 아니라 귀찮다. 등록 후엔 안 보여준다.
    const me = s.players.find((p) => p.peerId === s.myPeerId);
    let meldInfo = '';
    if (me && !me.melded) {
      const score = deriveGroups(this.board)
        .filter((g) => g.every((x) => !this.serverBoardIds.has(x.tile.id)))
        .reduce((sum, g) => sum + setScore(g.map((x) => x.tile)), 0);
      const ok = score >= FIRST_MELD_MIN;
      meldInfo = `<span class="rk-meldscore${ok ? ' is-ok' : ''}">${score} / ${FIRST_MELD_MIN}</span>`;
    }

    this.actionEl.innerHTML = info + meldInfo + SORT_BTN(this.sortMode) + `
      <button class="rk-btn ghost" id="rk-undo"${dirty ? '' : ' disabled'}>${t('되돌리기')}</button>
      <button class="rk-btn" id="rk-commit"${played && bad === 0 ? '' : ' disabled'}>${t('턴 끝내기')}</button>
      <button class="rk-btn warn" id="rk-draw">${t('한 장 가져오기')}</button>`;
    this.wireButtons(true);
  }

  private wireButtons(myTurn: boolean): void {
    this.actionEl.querySelector('#rk-sort')?.addEventListener('click', () => {
      this.sortMode = this.sortMode === 'color' ? 'number' : 'color';
      saveSortMode(this.sortMode);
      this.layoutRack(this.sortMode === 'color'
        ? sortByColor(this.rack.map((p) => p.tile))
        : sortByNumber(this.rack.map((p) => p.tile)));
      this.picked = [];
      this.viewKey = '';
    });
    if (!myTurn) return;
    this.actionEl.querySelector('#rk-undo')?.addEventListener('click', () => this.resetWork());
    this.actionEl.querySelector('#rk-commit')?.addEventListener('click', () => {
      this.cb.onCommit(this.board.map((p) => ({ tile: p.tile, row: p.row, col: p.col })));
    });
    this.actionEl.querySelector('#rk-draw')?.addEventListener('click', () => {
      this.resetWork();
      this.cb.onDraw();
    });
  }

  // ------------------------------------------------
  // 작업본 / 내 판 정리
  // ------------------------------------------------

  private isMyTurn(): boolean {
    const s = this.last;
    return !!s && !s.isSpectator && s.turnPeerId === s.myPeerId;
  }

  private resetFrom(s: RkRenderState): void {
    this.board = s.board.map((p) => ({ tile: p.tile, row: p.row, col: p.col }));
    this.serverBoardIds = new Set(s.board.map((p) => p.tile.id));
    this.syncRack(s.myHand);
    this.picked = [];
    this.cancelPress();
    this.viewKey = '';
  }

  private resetWork(): void {
    const s = this.last;
    if (!s) return;
    this.resetFrom(s);
    this.announceWork();
  }

  /**
   * 서버가 준 손패를 내 판에 맞춘다.
   * **내가 늘어놓은 자리는 그대로 둔다** — 기다리는 동안 맞춰둔 모양이 턴마다
   * 흐트러지면 미리 짜보는 의미가 없다. 새로 뽑은 타일만 빈 칸에 꽂는다.
   */
  private syncRack(hand: Tile[]): void {
    const onBoard = new Set(this.board.map((p) => p.tile.id));
    const want = new Map(hand.filter((item) => !onBoard.has(item.id)).map((item) => [item.id, item]));
    const kept: Placed[] = [];
    const taken = new Set<number>();
    for (const p of this.rack) {
      const item = want.get(p.tile.id);
      if (!item) continue;
      want.delete(item.id);
      kept.push({ tile: item, row: p.row, col: p.col });
      taken.add(cellKey(p.row, p.col));
    }
    for (const tile of want.values()) {
      const spot = this.freeRackSpot(taken);
      kept.push({ tile: tile, row: spot.row, col: spot.col });
      taken.add(cellKey(spot.row, spot.col));
    }
    this.rack = kept;
  }

  private freeRackSpot(taken: Set<number>): { row: number; col: number } {
    for (let row = 0; row < this.rackSize.rows; row++) {
      for (let col = 0; col < this.rackSize.cols; col++) {
        if (!taken.has(cellKey(row, col))) return { row, col };
      }
    }
    return { row: 0, col: 0 };
  }

  /**
   * 폰을 돌려 칸 수가 바뀌었을 때 다시 깐다.
   * 붙여 둔 묶음은 붙은 채로 한 칸씩 띄워 옮긴다. 미리 짜둔 조합이 돌리는 순간 뭉개지면 안 된다
   */
  private reflowRack(): void {
    const { rows, cols } = this.rackSize;
    const tiles = this.rack.slice().sort((a, b) => (a.row - b.row) || (a.col - b.col));
    const next: Placed[] = [];
    let row = 0;
    let col = 0;
    for (let i = 0; i < tiles.length;) {
      let end = i + 1;
      while (end < tiles.length && end - i < cols
        && tiles[end]!.row === tiles[i]!.row && tiles[end]!.col === tiles[end - 1]!.col + 1) end++;
      if (col + (end - i) > cols) { row++; col = 0; }
      for (; i < end; i++) next.push({ tile: tiles[i]!.tile, row, col: col++ });
      col++;
    }
    if (row < rows) this.rack = next;
    else this.layoutRack(tiles.map((p) => p.tile)); // 띄우면 다 안 들어간다 → 빈칸 없이
  }

  /** 정렬 버튼 — 왼쪽부터 차례로 다시 깐다 */
  private layoutRack(tiles: Tile[]): void {
    this.rack = tiles.map((tile, i) => ({
      tile,
      row: Math.floor(i / this.rackSize.cols),
      col: i % this.rackSize.cols,
    }));
  }

  /** 내 차례일 때만 중계한다. 솎아내기(throttle)는 받는 쪽(index.ts)이 한다 */
  private announceWork(): void {
    if (!this.isMyTurn()) return;
    this.cb.onWorkChanged(this.board.map((p) => ({ tile: p.tile, row: p.row, col: p.col })));
  }

  // ------------------------------------------------
  // 옮기기
  // ------------------------------------------------

  private zoneOf(id: number): Zone | null {
    if (this.board.some((p) => p.tile.id === id)) return 'board';
    if (this.rack.some((p) => p.tile.id === id)) return 'rack';
    return null;
  }

  private rowsOf(zone: Zone): number {
    return zone === 'board' ? BOARD_ROWS : this.rackSize.rows;
  }

  private colsOf(zone: Zone): number {
    return zone === 'board' ? BOARD_COLS : this.rackSize.cols;
  }

  private cellSize(zone: Zone): { cw: number; ch: number } {
    return zone === 'board' ? { cw: this.cw, ch: this.ch } : { cw: this.rcw, ch: this.rch };
  }

  /**
   * 고른 타일들을 (zone,row,col) 부터 가로로 나란히 놓는다.
   *
   * 자리가 이미 찼으면 **그 줄을 옆으로 밀어서** 자리를 만든다. 줄 전체를 같은 폭으로
   * 밀기 때문에 다른 조합들의 간격은 그대로 유지된다 — 끼워넣어도 남의 조합이 안 깨진다.
   */
  private moveTo(ids: number[], zone: Zone, row: number, col: number): void {
    if (ids.length === 0) return;
    if (zone === 'rack' && ids.some((id) => this.serverBoardIds.has(id))) {
      this.showReject('바닥 타일은 내 판으로 가져올 수 없어요');
      return;
    }
    // 내 차례가 아니면 바닥은 못 건드린다 (내 판 안에서 정리하는 건 언제든 된다)
    if (!this.isMyTurn() && (zone === 'board' || ids.some((id) => this.zoneOf(id) === 'board'))) return;

    // 지금 놓인 순서(왼쪽→오른쪽, 윗줄→아랫줄)대로 집어 든다
    const picks = ids
      .map((id) => {
        const from = this.zoneOf(id);
        const at = this.placedById(id);
        return from && at ? { at, from } : null;
      })
      .filter((x): x is { at: Placed; from: Zone } => !!x)
      .sort((a, b) => (a.at.row - b.at.row) || (a.at.col - b.at.col));
    if (picks.length === 0) return;
    const moving = picks.map((x) => x.at.tile);
    const movingIds = new Set(moving.map((item) => item.id));
    this.board = this.board.filter((p) => !movingIds.has(p.tile.id));
    this.rack = this.rack.filter((p) => !movingIds.has(p.tile.id));

    const k = moving.length;
    const target = zone === 'board' ? this.board : this.rack;
    row = clamp(row, 0, this.rowsOf(zone) - 1);
    col = clamp(col, 0, this.colsOf(zone) - k);

    const line = target.filter((p) => p.row === row);
    const busy = (c: number): boolean => line.some((p) => p.col === c);
    let ok = true;
    for (let c = col; c < col + k; c++) if (busy(c)) { ok = false; break; }

    if (!ok) {
      const maxCol = Math.max(...line.map((p) => p.col));
      const minCol = Math.min(...line.map((p) => p.col));
      if (maxCol + k <= this.colsOf(zone) - 1) {
        for (const p of line) if (p.col >= col) p.col += k; // 오른쪽으로 밀어 자리를 낸다
        ok = true;
      } else if (minCol - k >= 0) {
        for (const p of line) if (p.col < col + k) p.col -= k;
        ok = true;
      } else {
        const spot = this.nearestFree(target, zone, row, col, k);
        if (spot) { row = spot.row; col = spot.col; ok = true; }
      }
    }
    if (!ok) {
      // 원래 있던 자리로 되돌려 놓는다 — 빈손으로 사라지면 타일을 잃은 것처럼 보인다
      for (const x of picks) (x.from === 'board' ? this.board : this.rack).push(x.at);
      this.showReject('놓을 자리가 없어요');
      this.viewKey = '';
      return;
    }

    moving.forEach((tile, i) => target.push({ tile, row, col: col + i }));
    this.picked = [];
    this.viewKey = '';
    this.announceWork();
  }

  /** 줄을 못 밀 때 — 가장 가까운 빈 칸 k개를 찾는다 */
  private nearestFree(
    target: Placed[], zone: Zone, row: number, col: number, k: number,
  ): { row: number; col: number } | null {
    const rows = this.rowsOf(zone);
    let best: { row: number; col: number; d: number } | null = null;
    for (let r = 0; r < rows; r++) {
      const line = target.filter((p) => p.row === r);
      for (let c = 0; c <= this.colsOf(zone) - k; c++) {
        let free = true;
        for (let i = 0; i < k; i++) if (line.some((p) => p.col === c + i)) { free = false; break; }
        if (!free) continue;
        const d = Math.abs(r - row) * BOARD_COLS + Math.abs(c - col);
        if (!best || d < best.d) best = { row: r, col: c, d };
      }
    }
    return best ? { row: best.row, col: best.col } : null;
  }

  // ------------------------------------------------
  // 집기 — 끌기 / 꾹 눌러 쓸기 / 탭
  // ------------------------------------------------

  private cellAt(x: number, y: number): Cell | null {
    for (const zone of ['board', 'rack'] as Zone[]) {
      const el = zone === 'board' ? this.boardEl : this.rackEl;
      const r = el.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      return {
        zone,
        row: clamp(Math.floor((y - r.top) / this.cellSize(zone).ch), 0, this.rowsOf(zone) - 1),
        col: clamp(Math.floor((x - r.left) / this.cellSize(zone).cw), 0, this.colsOf(zone) - 1),
      };
    }
    return null;
  }

  private placedById(id: number): Placed | null {
    return this.board.find((p) => p.tile.id === id) ?? this.rack.find((p) => p.tile.id === id) ?? null;
  }

  private wirePointer(): void {
    this.root.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const tileEl = (e.target as HTMLElement).closest<HTMLElement>('[data-tile]');
      if (tileEl && tileEl.classList.contains('is-movable')) {
        e.preventDefault();
        const id = Number(tileEl.dataset['tile']);
        this.press = { id, x0: e.clientX, y0: e.clientY, pointerId: e.pointerId };
        this.tapCell = null;
        this.root.setPointerCapture(e.pointerId);
        // 꾹 — 안 움직이고 버티면 쓸어서 연속 선택하는 모드로 들어간다
        this.holdTimer = window.setTimeout(() => {
          this.holdTimer = null;
          if (!this.press) return;
          this.sweepFrom = id;
          this.picked = [id];
          this.viewKey = '';
        }, HOLD_MS);
        return;
      }
      // 빈 칸을 눌렀다 — 손을 뗄 때 고른 타일을 여기로 옮긴다
      this.tapCell = this.cellAt(e.clientX, e.clientY);
      this.press = null;
    });

    this.root.addEventListener('pointermove', (e) => {
      if (this.dragIds) { this.moveGhost(e.clientX, e.clientY); return; }
      if (!this.press) return;
      if (this.sweepFrom !== null) { this.sweepTo(e.clientX, e.clientY); return; }
      const far = Math.abs(e.clientX - this.press.x0) > DRAG_SLOP
        || Math.abs(e.clientY - this.press.y0) > DRAG_SLOP;
      if (far) this.startDrag(e.clientX, e.clientY);
    });

    this.root.addEventListener('pointerup', (e) => {
      if (this.dragIds) { this.drop(e.clientX, e.clientY); return; }
      if (this.sweepFrom !== null) { this.cancelPress(); return; } // 고른 채로 둔다
      if (this.press) { this.tapTile(this.press.id); this.cancelPress(); return; }
      if (this.tapCell && this.picked.length > 0) {
        const c = this.tapCell;
        this.moveTo(this.picked.slice(), c.zone, c.row, c.col);
      }
      this.tapCell = null;
    });

    this.root.addEventListener('pointercancel', () => {
      if (this.dragIds) this.hideGhost();
      this.cancelPress();
      this.viewKey = '';
    });
  }

  private cancelPress(): void {
    if (this.holdTimer !== null) { clearTimeout(this.holdTimer); this.holdTimer = null; }
    this.press = null;
    this.sweepFrom = null;
    this.tapCell = null;
    this.dragIds = null;
  }

  /** 탭 한 번 — 고르기/풀기. 이미 고른 게 있으면 그 자리로 보낸다 */
  private tapTile(id: number): void {
    if (this.picked.includes(id)) {
      this.picked = this.picked.filter((x) => x !== id);
    } else if (this.picked.length > 0) {
      const p = this.placedById(id);
      if (p) { this.moveTo(this.picked.slice(), this.zoneOf(id)!, p.row, p.col); return; }
    } else {
      this.picked.push(id);
    }
    this.viewKey = '';
  }

  /** 꾹 누른 채 쓸기 — 기준 타일부터 지금 가리키는 칸까지, 같은 줄에 붙어 있는 것들 */
  private sweepTo(x: number, y: number): void {
    const from = this.placedById(this.sweepFrom!);
    if (!from) return;
    const cell = this.cellAt(x, y);
    if (!cell || cell.zone !== this.zoneOf(from.tile.id)) return;
    if (cell.row !== from.row) return; // 줄이 다르면 무시 — 세로로 이어진 조합은 없다
    const lo = Math.min(from.col, cell.col);
    const hi = Math.max(from.col, cell.col);
    const zone = cell.zone;
    const src = zone === 'board' ? this.board : this.rack;
    const next = src
      .filter((p) => p.row === from.row && p.col >= lo && p.col <= hi)
      .sort((a, b) => a.col - b.col)
      .map((p) => p.tile.id);
    if (next.join('.') === this.picked.join('.')) return;
    this.picked = next;
    this.viewKey = '';
  }

  private startDrag(x: number, y: number): void {
    const id = this.press!.id;
    if (this.holdTimer !== null) { clearTimeout(this.holdTimer); this.holdTimer = null; }
    const ids = this.picked.includes(id) ? this.picked.slice() : [id];
    if (!this.picked.includes(id)) this.picked = [];
    const order = ids
      .map((i) => this.placedById(i))
      .filter((p): p is Placed => !!p)
      .sort((a, b) => (a.row - b.row) || (a.col - b.col));
    if (order.length === 0) { this.cancelPress(); return; }
    this.dragIds = order.map((p) => p.tile.id);

    // 잡은 지점이 묶음 왼쪽 끝에서 얼마나 떨어졌는지 — 그대로 손끝에 붙여 끌려고
    const idx = Math.max(0, this.dragIds.indexOf(id));
    const el = this.root.querySelector<HTMLElement>(`[data-tile="${id}"]`);
    const r = el?.getBoundingClientRect();
    // 들고 있는 묶음은 집은 곳의 칸 크기로 그린다
    this.ghostZone = this.zoneOf(id) ?? 'rack';
    const { cw, ch } = this.cellSize(this.ghostZone);
    this.grabDx = (r ? x - r.left : cw / 2) + idx * cw;
    this.grabDy = r ? y - r.top : ch / 2;

    this.ghostEl.innerHTML = order.map((p, i) => {
      const g: Placed = { tile: p.tile, row: 0, col: i };
      return this.tileHTML(g, false, false, this.ghostZone);
    }).join('');
    this.ghostEl.style.width = `${order.length * cw}px`;
    this.ghostEl.style.height = `${ch}px`;
    this.ghostEl.hidden = false;
    this.moveGhost(x, y);
    this.viewKey = ''; // 들린 타일을 흐리게 다시 그린다
  }

  private moveGhost(x: number, y: number): void {
    this.dragAt = { x, y };
    this.ghostEl.style.left = `${x - this.grabDx}px`;
    this.ghostEl.style.top = `${y - this.grabDy}px`;
    const cell = this.dropCell(x, y);
    if (!cell) { this.dropEl.hidden = true; return; }
    const k = this.dragIds?.length ?? 1;
    const host = cell.zone === 'board' ? this.boardEl : this.rackEl;
    if (this.dropEl.parentElement !== host) host.appendChild(this.dropEl);
    this.dropEl.hidden = false;
    const { cw, ch } = this.cellSize(cell.zone);
    this.dropEl.style.left = `${cell.col * cw}px`;
    this.dropEl.style.top = `${cell.row * ch}px`;
    this.dropEl.style.width = `${k * cw}px`;
    this.dropEl.style.height = `${ch}px`;
  }

  /** 떨어질 칸 — 묶음의 **왼쪽 끝**이 어디에 닿는지로 정한다 */
  private dropCell(x: number, y: number): Cell | null {
    // 폰 세로에선 바닥과 내 판의 칸 크기가 다르다 → 잡은 지점을 놓을 곳의 칸 크기로 환산한다
    const from = this.cellSize(this.ghostZone);
    const to = this.cellSize(this.cellAt(x, y)?.zone ?? this.ghostZone);
    const left = x - this.grabDx * (to.cw / from.cw);
    const cell = this.cellAt(left + to.cw / 2, y - this.grabDy * (to.ch / from.ch) + to.ch / 2);
    if (!cell) return this.cellAt(x, y);
    const k = this.dragIds?.length ?? 1;
    return { zone: cell.zone, row: cell.row, col: clamp(cell.col, 0, this.colsOf(cell.zone) - k) };
  }

  private drop(x: number, y: number): void {
    const ids = this.dragIds ?? [];
    const cell = this.dropCell(x, y);
    this.hideGhost();
    this.cancelPress();
    if (cell && ids.length > 0) this.moveTo(ids, cell.zone, cell.row, cell.col);
    this.viewKey = '';
  }

  private hideGhost(): void {
    this.ghostEl.hidden = true;
    this.ghostEl.innerHTML = '';
    this.dropEl.hidden = true;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * 손패를 어떤 순서로 볼지는 취향이라 판이 끝나도 들고 간다.
 * 매판 색깔순으로 되돌아가면 숫자순으로 보는 사람은 매번 다시 눌러야 한다.
 */
const SORT_KEY = 'hoax:rkSort';

function loadSortMode(): 'color' | 'number' {
  try {
    return localStorage.getItem(SORT_KEY) === 'number' ? 'number' : 'color';
  } catch {
    return 'color';
  }
}

function saveSortMode(mode: 'color' | 'number'): void {
  try {
    localStorage.setItem(SORT_KEY, mode);
  } catch {
    /* 사생활 보호 모드 등 — 못 저장하면 이번 판만 유지되는 것뿐이라 무시 */
  }
}

const SORT_BTN = (mode: 'color' | 'number'): string =>
  `<button class="rk-btn ghost" id="rk-sort">${mode === 'color' ? t('숫자순') : t('색깔순')}</button>`;

function boardKey(board: Placed[]): string {
  return board.map((p) => `${p.tile.id}@${p.row},${p.col}`).sort().join('|');
}
function handKey(hand: Tile[]): string {
  return hand.map((item) => item.id).sort((a, b) => a - b).join('.');
}

/* 색은 theme.css 변수를 쓰되, 타일 4색은 루미큐브 고유색이라 여기서 정한다 */
const CSS = `
.rk-screen{position:absolute;inset:0;display:flex;flex-direction:column;gap:${GAP}px;
  padding:${PAD}px;box-sizing:border-box;overflow:hidden;font-family:var(--font-sans);
  color:var(--text-main);--rk-line:rgba(58,107,99,.10);
  touch-action:none;user-select:none;-webkit-user-select:none;}

.rk-top{flex:0 0 auto;display:flex;flex-direction:column;align-items:center;gap:5px;}
.rk-turn{font-size:15px;font-weight:900;color:var(--text-muted);}
.rk-turn.is-mine{color:var(--highlight-ink);background:var(--highlight-soft);
  padding:3px 14px;border-radius:var(--radius-full);}
.rk-timer{font-size:12.5px;font-weight:800;color:var(--accent);margin-left:6px;}
.rk-timer.is-hot{color:var(--danger);}
.rk-players{display:flex;flex-wrap:wrap;gap:6px;justify-content:center;}
.rk-pchip{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:800;
  color:var(--text-muted);background:var(--bg-inset);border:1px solid var(--border-soft);
  padding:2px 9px;border-radius:var(--radius-full);}
.rk-pchip b{color:var(--text-main);}
.rk-pchip.is-turn{border-color:var(--highlight);background:var(--highlight-soft);
  color:var(--highlight-ink);}
.rk-pchip.is-gone{opacity:.45;text-decoration:line-through;}
.rk-nomeld{font-style:normal;font-size:10px;color:var(--warn);}
.rk-pool{font-size:11.5px;font-weight:800;color:var(--text-muted);}

/* 격자 두 장 — 가운데 정렬만 하고 크기는 JS 가 잰다 */
.rk-gridwrap{flex:0 0 auto;display:flex;justify-content:center;}
.rk-gridwrap.is-zoomed{overflow-x:auto;justify-content:flex-start;
  touch-action:pan-x;overscroll-behavior-x:contain;}
.rk-gridwrap.is-zoomed .rk-tile.is-movable{touch-action:none;} /* 내 차례엔 타일을 끌면 타일이 움직인다 */
.rk-screen.is-tall .rk-top{padding-right:58px;min-height:44px;} /* 오른쪽 위 보기 버튼 자리 */
.rk-zoom{position:absolute;top:${PAD}px;right:${PAD}px;width:52px;height:44px;padding:0 4px;
  font:inherit;font-size:12.5px;font-weight:800;line-height:1.2;color:var(--accent);word-break:keep-all;
  background:var(--bg-card);border:1.5px solid var(--border);border-radius:var(--radius-md);cursor:pointer;}
.rk-zoom[hidden]{display:none;}
.game-screen:has(.rk-screen.is-tall) .net-badge{right:70px;} /* 연결 배지가 보기 버튼을 덮지 않게 */
.rk-zoom:active{background:var(--accent-soft);}
.rk-grid{flex:none;position:relative;box-sizing:content-box;border-radius:var(--radius-md);
  background-color:var(--bg-inset);background-position:0 0;}
.rk-board{border:1.5px solid var(--border-soft);}
.rk-rack{border:1.5px solid var(--border);background-color:var(--bg-card);}
.rk-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;
  font-size:13px;font-weight:800;color:var(--text-muted);}

/* 조합 테두리 — 붙어 있는 덩어리를 통째로 감싼다 */
.rk-frame{position:absolute;border-radius:7px;pointer-events:none;box-sizing:border-box;}
.rk-frame.is-ok{border:2px solid var(--mint-300);background:var(--mint-100);}
/* 세 장이 안 됨 = 아직 모자람(주황), 세 장인데 안 맞음 = 틀림(빨강) */
.rk-frame.is-short{border:2px dashed var(--warn);background:var(--warn-soft);}
.rk-frame.is-bad{border:2px solid var(--danger);background:var(--danger-soft);}

/* 떨어질 자리 */
.rk-drop{position:absolute;border-radius:7px;pointer-events:none;
  border:2px solid var(--accent);background:var(--accent-soft);
  box-shadow:0 0 0 3px rgba(63,179,162,.18);}

/* 타일 */
.rk-tile{position:absolute;font:inherit;font-weight:900;line-height:1;
  display:flex;align-items:center;justify-content:center;border-radius:7px;
  background:#fffdf6;border:2px solid #e4dcc8;color:#333;cursor:default;box-sizing:border-box;
  box-shadow:0 1px 2px rgba(0,0,0,.12);padding:0;}
/* 네 색 — 숫자만 칠하면 작은 타일에서 빨강/주황, 파랑/검정이 잘 안 갈린다.
   테두리와 바탕까지 같은 계열로 물들여서 멀리서도 색 덩어리로 읽히게 했다. */
.rk-tile.c-red{color:#c62828;border-color:#e2928b;background:#fff0ee;}
.rk-tile.c-blue{color:#1b57c0;border-color:#9ab5e8;background:#edf3fe;}
.rk-tile.c-black{color:#26262b;border-color:#a6a6b0;background:#f1f1f4;}
.rk-tile.c-orange{color:#d9820a;border-color:#eec472;background:#fff6e0;}
.rk-joker{width:68%;height:68%;display:block;}
.rk-tile.is-movable{cursor:grab;}
.rk-tile.is-bad{box-shadow:0 1px 2px rgba(0,0,0,.12),0 0 0 2px var(--danger-soft);}
/* 고른 타일 — 살짝 들어올린다. 두 번째 줄은 끌고 있는 동안에도 유지하려고 */
.rk-tile.is-picked{outline:3px solid var(--accent);outline-offset:1px;
  box-shadow:0 7px 12px rgba(42,148,136,.35);z-index:2;}
.rk-tile.is-lifted{opacity:.3;}

.rk-notice{flex:0 0 auto;height:16px;line-height:16px;font-size:12.5px;font-weight:700;
  color:var(--text-muted);text-align:center;}
.rk-notice.is-bad{color:var(--danger);}

.rk-actions{flex:0 0 auto;display:flex;gap:6px;justify-content:center;align-items:center;}
.rk-hint{font-size:12px;color:var(--text-muted);}
.rk-pickinfo{font-size:12px;font-weight:800;color:var(--accent);margin-right:4px;}
.rk-pickinfo.is-bad{color:var(--danger);}
/* 첫 등록 점수 — 30 넘기면 초록으로 바뀐다 */
.rk-meldscore{font-size:12.5px;font-weight:900;color:var(--text-muted);
  background:var(--bg-inset);border:1px solid var(--border-soft);
  padding:3px 10px;border-radius:var(--radius-full);margin-right:4px;}
.rk-meldscore.is-ok{color:var(--mint-500);border-color:var(--mint-300);background:var(--mint-100);}
.rk-btn{font:inherit;font-weight:800;font-size:13px;color:#fff;background:var(--accent);
  border:none;border-radius:var(--radius-full);padding:7px 15px;cursor:pointer;}
.rk-btn:hover{background:var(--accent-hover);}
.rk-btn:disabled{opacity:.45;cursor:default;}
.rk-btn.ghost{background:transparent;color:var(--text-muted);border:1.5px solid var(--border);}
.rk-btn.ghost:hover:not(:disabled){background:var(--bg-subtle);}
.rk-btn.warn{background:var(--warn);}
.rk-btn.warn:hover{filter:brightness(.95);}

/* 손끝을 따라다니는 묶음 */
.rk-ghost{position:fixed;z-index:50;pointer-events:none;filter:drop-shadow(0 8px 14px rgba(0,0,0,.3));}
.rk-ghost[hidden]{display:none;}
`;
