/**
 * 페루도 캔버스 렌더
 *
 * 실제 보드게임 외형을 따른다 — 펠트 천 테이블 위에 색깔 컵과 같은 색 주사위.
 * (표준 아스모데 세트 구성: 색깔 컵 6개 + 같은 색 주사위 30개)
 *
 * ⚠️ **남의 주사위 눈은 어떤 경우에도 그리지 않는다.** 개수만 점으로 보여준다.
 *    몇 개 남았는지는 베팅의 근거라 항상 보여야 하지만, 눈은 공개 전까지 비밀이다.
 *    애초에 `PublicState` 에 눈이 들어오지도 않는다 (netSync.ts 참고).
 *
 * 렌더러는 상태를 판단하지 않는다. 받은 state/reveal 을 그대로 그릴 뿐이다.
 */

import { SKULL, type Face } from './rules';
import type { PublicState, RevealPayload } from './netSync';
import { PLAYER_COLORS } from '../fake-artist/rules';
import { t } from '../../core/i18n';

const FONT = `'Pretendard', 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif`;

/**
 * 실물 보드 색 — 캔버스라 하드코딩이 허용된다 (CLAUDE.md).
 * 실제 페루도 보드가 어두운 테두리 + 주황/황금 판 + 청록 중앙 패널이라 그대로 따랐다.
 */
const TABLE_DARK = '#241a10';
const TABLE_LIGHT = '#3d2c1a';
const BOARD_EDGE = '#17110a';
const BOARD_FIELD_1 = '#e0a84a';
const BOARD_FIELD_2 = '#c4832c';
const TRACK_CELL = '#f4c76a';
const TRACK_ORNAMENT = '#8a5a26';
const TRACK_LINE = '#8a5a1e';
const TRACK_INK = '#4a2f0e';
const CENTER_PANEL = '#2e7d6b';
const CENTER_PANEL_2 = '#1f5e50';
const DIE_BODY = '#fdfbf4';
const DIE_PIP = '#2f4a46';
const INK = '#fdf6e6';
const INK_DIM = 'rgba(253,246,230,0.6)';

/** 공개 연출 타임라인 (ms) */
const R_LIFT = 0;
const R_SPREAD = 400;
const R_DIM = 900;
const R_COUNT = 1200;
const R_PER_DIE = 90;
const R_VERDICT = 2900;

export class PerudoRenderer {
  private g: CanvasRenderingContext2D;
  private ro: ResizeObserver;
  private raf = 0;

  private state: PublicState | null = null;
  private myDice: Face[] = [];
  private myPeerId = '';
  /** 캔버스 아래쪽 DOM 베팅바가 먹는 높이. 상수로 박으면 바 높이가 변할 때 어긋난다 */
  private bottomInset = 115;
  private reveal: RevealPayload | null = null;
  private revealAt = 0;

  /** 논리 좌표계 크기 — 실제 캔버스는 dpr 배율로 따로 잡는다 */
  private w = 0;
  private h = 0;

  constructor(private canvas: HTMLCanvasElement) {
    const g = canvas.getContext('2d');
    if (!g) throw new Error('Canvas 2D context를 가져올 수 없어요');
    this.g = g;
    this.resize();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.loop();
  }

  setMyPeerId(id: string): void { this.myPeerId = id; }
  setBottomInset(px: number): void { this.bottomInset = Math.max(0, px); }
  setState(s: PublicState): void { this.state = s; this.reveal = null; }
  setMyDice(f: Face[]): void { this.myDice = f; }
  setReveal(r: RevealPayload | null): void {
    this.reveal = r;
    this.revealAt = performance.now();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.w = rect.width;
    this.h = rect.height;
  }

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    this.draw();
  };

  // ────────────────────────── 그리기 ──────────────────────────

  private draw(): void {
    const { g } = this;
    const dpr = window.devicePixelRatio || 1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawFelt();

    if (!this.state) return;
    if (this.reveal) this.drawReveal();
    else this.drawTable();
  }

  /** 테이블 바닥 — 보드가 얹히는 어두운 나무 */
  private drawFelt(): void {
    const { g, w, h } = this;
    const grad = g.createRadialGradient(w / 2, h * 0.4, h * 0.1, w / 2, h * 0.4, h);
    grad.addColorStop(0, TABLE_LIGHT);
    grad.addColorStop(1, TABLE_DARK);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  }

  /** 보드가 놓이는 사각형 */
  private boardRect(): { x: number; y: number; w: number; h: number } {
    const L = this.layout();
    const bh = L.boardH;
    // 실물 보드 비율(약 1.45:1). 양옆엔 컵이 설 여백을 남긴다.
    const bw = Math.min(this.w - 260, bh * 1.45);
    return { x: (this.w - bw) / 2, y: L.boardY, w: bw, h: bh };
  }

  /**
   * 고리 위의 한 점과 그 자리의 방향. t 는 0~1, 왼쪽 위에서 시계방향.
   * 실물 보드의 숫자 트랙이 네 변을 한 바퀴 도는 구조라 그대로 따랐다.
   *
   * `side` 는 칸을 어느 쪽으로 눕힐지 정하는 데 쓴다 — 실물은 둘러앉으니까
   * 옆면 숫자가 90도 돌아가 있다.
   */
  private ringPoint(
    r: { x: number; y: number; w: number; h: number }, t: number,
  ): { x: number; y: number; side: 'top' | 'right' | 'bottom' | 'left' } {
    const L = 2 * (r.w + r.h);
    let d = ((t % 1) + 1) % 1 * L;
    if (d < r.w) return { x: r.x + d, y: r.y, side: 'top' };
    d -= r.w;
    if (d < r.h) return { x: r.x + r.w, y: r.y + d, side: 'right' };
    d -= r.h;
    if (d < r.w) return { x: r.x + r.w - d, y: r.y + r.h, side: 'bottom' };
    d -= r.w;
    return { x: r.x, y: r.y + r.h - d, side: 'left' };
  }

  /**
   * 세로 배치. **겹치지 않는 띠 네 개**로 나눠서 한 군데서 정한다.
   * 1280×620 에서 스크롤 없이 들어가야 하고, 아래쪽 DOM 베팅바가 약 115px 를 먹는다.
   */
  private layout(): {
    cupH: number;
    boardY: number; boardH: number;
    mineLabelY: number; mineY: number; mineH: number;
  } {
    const usable = this.h - this.bottomInset - 6;

    // 보드가 주인공이다. 남들 컵은 **보드 양옆 여백**에 세우고(실제로 둘러앉는 모양),
    // 세로는 통째로 보드에 준다 — 칸이 작아지면 실물 느낌이 사라진다.
    const mineH = Math.min(38, Math.max(26, usable * 0.095));
    const mineY = usable - mineH - 2;
    const mineLabelY = mineY - 6;

    const boardY = 10;
    const boardH = Math.max(150, mineLabelY - 10 - boardY);

    return { cupH: 34, boardY, boardH, mineLabelY, mineY, mineH };
  }

  /** 좌석 색 — 가짜화가의 10색 팔레트를 그대로 쓴다 (서로 확실히 구분되는 색) */
  private colorOf(peerId: string): string {
    const i = this.state?.players.findIndex((p) => p.peerId === peerId) ?? 0;
    return PLAYER_COLORS[(i < 0 ? 0 : i) % PLAYER_COLORS.length]!;
  }

  // ── 평상시 테이블 ──

  private drawTable(): void {
    const s = this.state!;
    const others = s.players.filter((p) => p.peerId !== this.myPeerId);
    const me = s.players.find((p) => p.peerId === this.myPeerId);

    // 보드(판 + 고리 트랙) 를 먼저 깔고 그 위에 중앙 패널을 얹는다
    this.drawLadder(s);
    this.drawBidPanel(s);
    this.drawCups(others, s);
    if (me) this.drawMyDice(me.peerId);
  }

  /**
   * 남의 컵은 **보드 양옆 여백**에 세운다 — 실제로 보드를 둘러앉는 모양이다.
   * 위쪽 한 줄로 늘어놓으면 보드가 쓸 세로를 다 먹어서 판이 쪼그라든다.
   *
   * 왼쪽부터 번갈아 채운다. 5명이면 왼쪽 3 · 오른쪽 2.
   */
  private drawCups(others: PublicState['players'], s: PublicState): void {
    const b = this.boardRect();
    const L = this.layout();
    const marginL = b.x;
    const marginR = this.w - (b.x + b.w);
    const cupW = Math.max(74, Math.min(124, Math.min(marginL, marginR) - 22));

    const left: typeof others = [];
    const right: typeof others = [];
    others.forEach((p, i) => (i % 2 === 0 ? left : right).push(p));

    const place = (list: typeof others, cx: number): void => {
      if (list.length === 0) return;
      const slotH = L.cupH + 34;                 // 컵 + 닉네임 + 개수 점
      const totalH = list.length * slotH;
      let y = b.y + (b.h - totalH) / 2 + 6;
      for (const p of list) {
        this.drawCup(p, cx - cupW / 2, y, cupW, p.peerId === s.turnPeerId, s);
        y += slotH;
      }
    };

    place(left, marginL / 2);
    place(right, b.x + b.w + marginR / 2);
  }

  /**
   * 엎어진 컵 하나. **주사위 눈은 그리지 않는다** — 개수만 점으로.
   */
  private drawCup(
    p: PublicState['players'][number],
    x: number, y: number, w: number,
    isTurn: boolean, s: PublicState,
  ): void {
    const { g } = this;
    const color = this.colorOf(p.peerId);
    const h = this.layout().cupH;

    g.save();
    if (p.out) g.globalAlpha = 0.38;

    // 엎어진 컵 — 위가 좁은 사다리꼴
    const inset = w * 0.16;
    g.beginPath();
    g.moveTo(x + inset, y);
    g.lineTo(x + w - inset, y);
    g.lineTo(x + w, y + h);
    g.lineTo(x, y + h);
    g.closePath();
    g.fillStyle = color;
    g.fill();
    // 옆면 느낌 — 솔리드 단색 + 얇은 어두운 바닥 (젤리 광택 금지)
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fillRect(x, y + h - 7, w, 7);

    if (isTurn && !p.out) {
      g.strokeStyle = '#ffd454';
      g.lineWidth = 3;
      g.stroke();
      this.drawTurnArc(x + w / 2, y + h + 30, s);
    }
    g.restore();

    // 닉네임 — 어두운 테이블 위라 밝은 글자여야 읽힌다
    g.save();
    if (p.out) g.globalAlpha = 0.45;
    g.fillStyle = INK;
    g.font = `800 13px ${FONT}`;
    g.textAlign = 'center';
    g.fillText(this.clip(p.nickname, w), x + w / 2, y + h + 18);

    // 남은 개수 — 점으로. 눈은 절대 안 그린다
    const dots = p.diceCount;
    const dr = 4;
    const gap = 11;
    const dw = Math.max(0, dots - 1) * gap;
    let dx = x + w / 2 - dw / 2;
    g.fillStyle = p.out ? INK_DIM : color;
    for (let i = 0; i < dots; i += 1) {
      g.beginPath();
      g.arc(dx, y + h + 32, dr, 0, Math.PI * 2);
      g.fill();
      dx += gap;
    }
    if (p.out) {
      g.fillStyle = INK_DIM;
      g.font = `800 11px ${FONT}`;
      g.fillText(t('탈락'), x + w / 2, y + h + 36);
    }
    g.restore();
  }

  /** 지금 차례인 사람 아래에 남은 시간 아크 */
  private drawTurnArc(cx: number, cy: number, s: PublicState): void {
    const left = Math.max(0, s.turnEndsAt - Date.now());
    const ratio = Math.max(0, Math.min(1, left / 45_000));
    if (ratio <= 0) return;
    const { g } = this;
    g.save();
    g.strokeStyle = ratio < 0.25 ? '#ff9f43' : '#ffd454';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(cx, cy, 16, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
    g.stroke();
    g.restore();
  }

  /**
   * 현재 베팅 — 중앙 패널.
   *
   * **눈은 주사위 그림으로, 개수만 숫자로 쓴다.** 예전엔 `3 4개` 처럼 숫자 둘을
   * 나란히 뒀는데 `34개` 로도 `3, 4개` 로도 읽혀서 게임을 아는 사람도 헷갈렸다.
   */
  private drawBidPanel(s: PublicState): void {
    const { g } = this;
    const b = this.boardRect();
    // 실물 보드의 로고 자리. 고리 트랙 안쪽을 통째로 쓴다.
    const inset = 48;
    const px = b.x + inset;
    const py = b.y + inset * 0.72;
    const panelW = b.w - inset * 2;
    const panelH = b.h - inset * 1.44;

    g.save();
    this.roundRect(px, py, panelW, panelH, 10);
    const grad = g.createLinearGradient(0, py, 0, py + panelH);
    grad.addColorStop(0, CENTER_PANEL);
    grad.addColorStop(1, CENTER_PANEL_2);
    g.fillStyle = grad;
    g.fill();

    // 실물 중앙 패널의 격자(돗자리) 무늬 — 패널 안쪽만 칠한다
    g.save();
    this.roundRect(px, py, panelW, panelH, 10);
    g.clip();
    g.strokeStyle = 'rgba(190,214,96,0.16)';
    g.lineWidth = 1;
    const step = 13;
    for (let x = px; x < px + panelW; x += step) {
      g.beginPath(); g.moveTo(x, py); g.lineTo(x, py + panelH); g.stroke();
    }
    for (let y = py; y < py + panelH; y += step) {
      g.beginPath(); g.moveTo(px, y); g.lineTo(px + panelW, y); g.stroke();
    }
    g.restore();

    // 금테 두 겹
    this.roundRect(px, py, panelW, panelH, 10);
    g.strokeStyle = '#0f3831';
    g.lineWidth = 4;
    g.stroke();
    this.roundRect(px + 4, py + 4, panelW - 8, panelH - 8, 7);
    g.strokeStyle = 'rgba(214,170,92,0.6)';
    g.lineWidth = 1.5;
    g.stroke();

    const cx = px + panelW / 2;
    const cy = py + panelH / 2;
    g.textAlign = 'center';

    if (s.bid) {
      const bidder = s.players.find((p) => p.peerId === s.bidderPeerId);
      const die = Math.min(46, panelH * 0.46);
      this.drawDieAndCount(cx, cy - 6, die, s.bid.face, s.bid.quantity, Math.round(die * 0.86), INK, '#ffd454');
      g.fillStyle = INK_DIM;
      g.font = `700 12px ${FONT}`;
      g.fillText(t('{0} 님의 베팅', bidder?.nickname ?? ''), cx, cy + die * 0.62 + 14);
    } else {
      const turn = s.players.find((p) => p.peerId === s.turnPeerId);
      g.fillStyle = INK;
      g.font = `800 16px ${FONT}`;
      g.fillText(t('{0} 님이', turn?.nickname ?? ''), cx, cy - 6);
      g.fillText(t('첫 베팅을 해요'), cx, cy + 16);
    }

    if (s.pool > 0) {
      g.fillStyle = INK_DIM;
      g.font = `700 11px ${FONT}`;
      g.fillText(t('빼앗긴 주사위 {0}개', s.pool), cx, py + panelH - 8);
    }
    g.restore();
  }

  /**
   * 베팅 사다리 — 실물 보드의 숫자 트랙.
   *
   * 지금 베팅이 **어디 있는지만** 말로 표시한다. 다음에 어디로 갈 수 있는지는
   * 알려주지 않는다 (설계 결정: 도와주지 않는다). 실물 보드도 딱 그만큼만 해준다.
   * 해골 줄이 따로 떨어져 있는 걸 보는 것만으로 "저긴 계산이 다르다" 가 드러난다.
   */
  private drawLadder(s: PublicState): void {
    const { g } = this;
    const b = this.boardRect();
    const total = s.players.reduce((n, p) => n + p.diceCount, 0) + s.pool;
    // 실물 보드가 20칸이다. 사람이 많아 주사위가 더 많으면 그만큼 늘린다.
    const cells = Math.max(20, total);

    // ── 두꺼운 검정 프레임 ──
    g.save();
    this.roundRect(b.x, b.y, b.w, b.h, 14);
    g.fillStyle = BOARD_EDGE;
    g.fill();
    // 프레임 안쪽 금선
    this.roundRect(b.x + 4, b.y + 4, b.w - 8, b.h - 8, 11);
    g.strokeStyle = 'rgba(214,170,92,0.55)';
    g.lineWidth = 1.5;
    g.stroke();

    const inner = 14;
    const grad = g.createLinearGradient(0, b.y, 0, b.y + b.h);
    grad.addColorStop(0, BOARD_FIELD_1);
    grad.addColorStop(1, BOARD_FIELD_2);
    this.roundRect(b.x + inner, b.y + inner, b.w - inner * 2, b.h - inner * 2, 7);
    g.fillStyle = grad;
    g.fill();

    // ── 고리 트랙 ──
    // 칸은 실물처럼 큼직하게. 고리 둘레에 숫자칸 + 장식칸이 번갈아 들어가야 하므로
    // 둘레를 (칸수 × 2) 로 나눈 값이 한 칸이 차지할 수 있는 폭이다.
    const ringGuess = 2 * ((b.w - inner * 2) + (b.h - inner * 2));
    const slot = ringGuess / (cells * 2);
    const cellW = Math.max(18, Math.min(34, slot * 1.25));
    const cellH = Math.max(16, Math.min(26, cellW * 0.82));
    const ornSize = Math.max(11, Math.min(20, slot * 0.72));

    const ring = {
      x: b.x + inner + cellH / 2 + 3,
      y: b.y + inner + cellH / 2 + 3,
      w: b.w - inner * 2 - cellH - 6,
      h: b.h - inner * 2 - cellH - 6,
    };

    g.textAlign = 'center';
    g.textBaseline = 'middle';

    for (let i = 0; i < cells; i += 1) {
      const p = this.ringPoint(ring, i / cells);
      // 실물은 둘러앉는 보드라 옆면 칸이 90도 돌아가 있다.
      // 다만 화면은 다 같은 쪽에서 보므로 **아래쪽은 뒤집지 않는다** — 숫자가 거꾸로 되면 못 읽는다.
      const rot = p.side === 'right' ? Math.PI / 2 : p.side === 'left' ? -Math.PI / 2 : 0;

      g.save();
      g.translate(p.x, p.y);
      g.rotate(rot);
      this.roundRect(-cellW / 2, -cellH / 2, cellW, cellH, 4);
      g.fillStyle = TRACK_CELL;
      g.fill();
      g.strokeStyle = TRACK_LINE;
      g.lineWidth = 2;
      g.stroke();
      g.fillStyle = TRACK_INK;
      g.font = `900 ${Math.round(cellH * 0.68)}px ${FONT}`;
      g.fillText(String(i + 1), 0, 0.5);
      g.restore();

      // 숫자칸 사이 장식칸 — 실물 보드의 문양 메달
      const q = this.ringPoint(ring, (i + 0.5) / cells);
      this.drawMedallion(q.x, q.y, ornSize);
    }

    this.drawCornerArrows(b, inner);

    // ── 말 — 지금 베팅한 개수 자리 ──
    if (s.bid) {
      const idx = s.bid.quantity - 1;
      const color = this.colorOf(s.bidderPeerId ?? '');
      if (idx >= 0 && idx < cells) {
        const p = this.ringPoint(ring, idx / cells);
        // 꽉 찬 원으로 두면 숫자를 가려서 몇 번 칸인지 못 읽는다 → 고리 모양으로
        g.beginPath();
        g.arc(p.x, p.y, 11, 0, Math.PI * 2);
        g.strokeStyle = '#fff';
        g.lineWidth = 6;
        g.stroke();
        g.beginPath();
        g.arc(p.x, p.y, 11, 0, Math.PI * 2);
        g.strokeStyle = color;
        g.lineWidth = 3.5;
        g.stroke();
      } else {
        // 테이블 주사위보다 많이 걸면 트랙 밖이다. 막지 않는 대신 밖이라고 알린다
        g.fillStyle = TRACK_INK;
        g.font = `800 11px ${FONT}`;
        g.fillText(t('트랙 밖 ({0}개)', s.bid.quantity), b.x + b.w / 2, b.y + b.h - 16);
      }
    }
    g.restore();
    g.textBaseline = 'alphabetic';
  }

  /** 내 주사위 — 아래쪽에 크게 */
  private drawMyDice(myPeerId: string): void {
    const { g, w } = this;
    const n = this.myDice.length;
    if (n === 0) return;
    const L = this.layout();
    const gap = 10;
    // 칼사로 늘어나면 10개까지도 간다 — 넘치지 않게 줄인다
    const size = Math.min(L.mineH, (w - 80 - (n - 1) * gap) / n);
    const total = n * size + (n - 1) * gap;
    let x = (w - total) / 2;
    const y = L.mineY;
    const color = this.colorOf(myPeerId);

    g.save();
    g.fillStyle = INK_DIM;
    g.font = `800 12px ${FONT}`;
    g.textAlign = 'center';
    g.fillText(t('내 주사위'), w / 2, L.mineLabelY);
    g.restore();

    for (const f of this.myDice) {
      this.drawDie(x, y, size, f, color, 1);
      x += size + gap;
    }
  }

  // ── 주사위 한 알 ──

  /** 해골은 눈금 대신 해골을 그려서 한눈에 구분되게 한다 */
  private drawDie(x: number, y: number, size: number, face: Face, color: string, alpha: number): void {
    const { g } = this;
    const r = size * 0.18;
    g.save();
    g.globalAlpha = alpha;

    this.roundRect(x, y, size, size, r);
    g.fillStyle = DIE_BODY;
    g.fill();
    g.strokeStyle = color;
    g.lineWidth = Math.max(2, size * 0.06);
    g.stroke();

    // 윗면 안쪽 흰 하이라이트 (Canvas 렌더 규약) — 큰 셀만
    if (size > 28) {
      g.fillStyle = 'rgba(255,255,255,0.5)';
      this.roundRect(x + r * 0.6, y + r * 0.5, size - r * 1.2, size * 0.26, r * 0.5);
      g.fill();
    }

    if (face === SKULL) this.drawSkull(x + size / 2, y + size / 2, size * 0.42);
    else this.drawPips(x, y, size, face);

    g.restore();
  }

  /** 2~6 표준 배치. 1 자리는 해골이 차지하므로 여기선 안 쓴다 */
  private drawPips(x: number, y: number, size: number, face: Face): void {
    const { g } = this;
    const pr = size * 0.082;
    const a = size * 0.27;
    const b = size * 0.5;
    const c = size * 0.73;
    const map: Record<number, [number, number][]> = {
      2: [[a, a], [c, c]],
      3: [[a, a], [b, b], [c, c]],
      4: [[a, a], [c, a], [a, c], [c, c]],
      5: [[a, a], [c, a], [b, b], [a, c], [c, c]],
      6: [[a, a], [c, a], [a, b], [c, b], [a, c], [c, c]],
    };
    g.fillStyle = DIE_PIP;
    for (const [px, py] of map[face] ?? []) {
      g.beginPath();
      g.arc(x + px, y + py, pr, 0, Math.PI * 2);
      g.fill();
    }
  }

  /** 숫자칸 사이의 문양 메달 — 실물 보드의 갈색 장식칸 */
  private drawMedallion(cx: number, cy: number, size: number): void {
    const { g } = this;
    const r = size / 2;
    g.save();
    this.roundRect(cx - r, cy - r, size, size, 3);
    g.fillStyle = TRACK_ORNAMENT;
    g.fill();
    g.strokeStyle = 'rgba(28,17,8,0.55)';
    g.lineWidth = 1.5;
    g.stroke();

    // 꽃 모양 — 작아도 "무늬가 있다" 는 인상만 남으면 된다
    g.fillStyle = 'rgba(244,199,106,0.85)';
    const petals = 6;
    for (let i = 0; i < petals; i += 1) {
      const a = (i / petals) * Math.PI * 2;
      g.beginPath();
      g.arc(cx + Math.cos(a) * r * 0.42, cy + Math.sin(a) * r * 0.42, r * 0.2, 0, Math.PI * 2);
      g.fill();
    }
    g.beginPath();
    g.arc(cx, cy, r * 0.22, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  /** 네 모서리의 진행 방향 화살표 */
  private drawCornerArrows(b: { x: number; y: number; w: number; h: number }, inner: number): void {
    const { g } = this;
    const d = inner + 4;
    const corners: [number, number, number][] = [
      [b.x + d, b.y + d, 0],                       // 좌상 → 오른쪽
      [b.x + b.w - d, b.y + d, Math.PI / 2],       // 우상 → 아래
      [b.x + b.w - d, b.y + b.h - d, Math.PI],     // 우하 → 왼쪽
      [b.x + d, b.y + b.h - d, -Math.PI / 2],      // 좌하 → 위
    ];
    g.save();
    g.fillStyle = '#c0392b';
    for (const [cx, cy, rot] of corners) {
      g.save();
      g.translate(cx, cy);
      g.rotate(rot);
      g.beginPath();
      g.moveTo(-4, -5);
      g.lineTo(5, 0);
      g.lineTo(-4, 5);
      g.closePath();
      g.fill();
      g.restore();
    }
    g.restore();
  }

  /** 두개골 — 작게 줄여도 실루엣만으로 구분되게 단순하게 */
  private drawSkull(cx: number, cy: number, r: number): void {
    const { g } = this;
    g.save();
    g.fillStyle = DIE_PIP;

    // 머리
    g.beginPath();
    g.ellipse(cx, cy - r * 0.12, r * 0.82, r * 0.74, 0, 0, Math.PI * 2);
    g.fill();
    // 턱
    this.roundRect(cx - r * 0.42, cy + r * 0.42, r * 0.84, r * 0.4, r * 0.14);
    g.fill();

    // 눈구멍 — 몸통색으로 파낸다
    g.fillStyle = DIE_BODY;
    g.beginPath();
    g.ellipse(cx - r * 0.33, cy - r * 0.14, r * 0.24, r * 0.28, 0, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.ellipse(cx + r * 0.33, cy - r * 0.14, r * 0.24, r * 0.28, 0, 0, Math.PI * 2);
    g.fill();
    // 코
    g.beginPath();
    g.moveTo(cx, cy + r * 0.06);
    g.lineTo(cx - r * 0.13, cy + r * 0.32);
    g.lineTo(cx + r * 0.13, cy + r * 0.32);
    g.closePath();
    g.fill();
    g.restore();
  }

  // ── 공개 연출 ──

  private drawReveal(): void {
    const r = this.reveal!;
    const { g, w, h } = this;
    const el = performance.now() - this.revealAt;

    // 보드가 밝은 주황이라 그 위에 그대로 그리면 주사위도 글씨도 안 읽힌다.
    // 공개 순간엔 어두운 막을 덮어서 주사위에 시선이 몰리게 한다.
    const veil = Math.min(0.82, (el / 350) * 0.82);
    g.fillStyle = `rgba(28,22,14,${veil})`;
    g.fillRect(0, 0, w, h);

    // 세는 대상 — 숫자면 해골도 함께 센다
    const counts = (f: Face): boolean => f === r.bid.face || (r.bid.face !== SKULL && f === SKULL);

    const flat: { peerId: string; face: Face }[] = [];
    for (const d of r.dice) for (const f of d.faces) flat.push({ peerId: d.peerId, face: f });
    const marked = flat.filter((d) => counts(d.face));

    // 몇 개까지 세었나
    const shown = el < R_COUNT ? 0
      : Math.min(marked.length, Math.floor((el - R_COUNT) / R_PER_DIE) + 1);
    let countedSoFar = 0;

    const size = 40;
    const gap = 8;
    const perRow = Math.max(1, Math.floor((w - 60) / (size + gap)));
    const rows = Math.ceil(flat.length / perRow);
    const startY = h * 0.3 - (rows * (size + gap)) / 2;

    const spread = el < R_SPREAD ? 0 : Math.min(1, (el - R_SPREAD) / 350);
    const dimmed = el >= R_DIM;

    flat.forEach((d, i) => {
      const col = i % perRow;
      const row = Math.floor(i / perRow);
      const rowN = Math.min(perRow, flat.length - row * perRow);
      const rowW = rowN * size + (rowN - 1) * gap;
      const x = (w - rowW) / 2 + col * (size + gap);
      const y = startY + row * (size + gap);

      const isCounted = counts(d.face);
      let alpha = 1;
      if (dimmed && !isCounted) alpha = 0.22;
      if (isCounted && shown > 0) {
        countedSoFar += 1;
        if (countedSoFar > shown) alpha = 0.45;
      }
      // 펼쳐지는 동안 위에서 내려온다
      const dy = (1 - spread) * -24;
      this.drawDie(x, y + dy, size, d.face, this.colorOf(d.peerId), alpha * (0.3 + 0.7 * spread));
    });

    // 세어진 개수 — 눈은 그림으로
    const baseY = Math.max(startY + rows * (size + gap) + 60, h * 0.6);
    g.save();
    g.textAlign = 'center';
    if (el >= R_COUNT) {
      this.drawDieAndCount(w / 2, baseY, 46, r.bid.face, shown, 44, INK, '#ffd454');

      // 베팅은 작게 한 줄 — 비교 대상이라 같이 보여야 한다
      g.fillStyle = INK_DIM;
      g.font = `700 14px ${FONT}`;
      g.fillText(t('{0} 님의 베팅', this.nickOf(r.bidderPeerId)), w / 2, baseY + 44);
      this.drawDieAndCount(w / 2, baseY + 68, 22, r.bid.face, r.bid.quantity, 18, INK_DIM, '#b9a06a');
    }

    if (el >= R_VERDICT) {
      g.fillStyle = '#ffd454';
      g.font = `900 20px ${FONT}`;
      g.textAlign = 'center';
      g.fillText(this.verdictText(r), w / 2, baseY + 104);
    }
    g.restore();
  }

  private verdictText(r: RevealPayload): string {
    if (r.action === 'calza') {
      if (r.gainerPeerId) return t('{0} 님이 정확히 맞혔어요 — 주사위를 하나 되찾아요', this.nickOf(r.gainerPeerId));
      return t('{0} 님이 틀렸어요 — 주사위를 하나 잃어요', this.nickOf(r.loserPeerId ?? ''));
    }
    if (r.loserPeerId === r.bidderPeerId) {
      return t('{0} 님의 허풍이었어요 — 주사위를 하나 잃어요', this.nickOf(r.bidderPeerId));
    }
    return t('베팅이 맞았어요 — {0} 님이 주사위를 하나 잃어요', this.nickOf(r.callerPeerId));
  }

  /**
   * `주사위그림 + N개` 를 한 덩어리로 가운데 정렬해 그린다.
   *
   * 눈을 숫자로 쓰면 `3 6개` 가 `36개` 로도 `3, 6개` 로도 읽혀서 못 읽는다.
   * 눈은 그림, 개수는 숫자로 역할을 갈라놓는 게 핵심이다.
   */
  private drawDieAndCount(
    cx: number, cy: number, dieSize: number, face: Face, count: number,
    fontPx: number, inkColor: string, dieStroke: string,
  ): void {
    const { g } = this;
    const text = t('{0}개', count);
    g.save();
    g.font = `900 ${fontPx}px ${FONT}`;
    const gap = Math.round(fontPx * 0.35);
    const tw = g.measureText(text).width;
    const groupW = dieSize + gap + tw;
    const x = cx - groupW / 2;
    this.drawDie(x, cy - dieSize / 2, dieSize, face, dieStroke, 1);
    g.fillStyle = inkColor;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(text, x + dieSize + gap, cy + 1);
    g.restore();
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
  }

  private nickOf(peerId: string): string {
    return this.state?.players.find((p) => p.peerId === peerId)?.nickname ?? '';
  }

  // ── 잡다한 것 ──

  private roundRect(x: number, y: number, w: number, h: number, r: number): void {
    const { g } = this;
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  /** 긴 닉네임은 컵 너비에 맞춰 자른다 */
  private clip(text: string, maxW: number): string {
    const { g } = this;
    if (g.measureText(text).width <= maxW) return text;
    let s = text;
    while (s.length > 1 && g.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    return s + '…';
  }
}
