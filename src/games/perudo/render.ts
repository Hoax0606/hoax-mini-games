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

/** 펠트 천 — 캔버스라 하드코딩이 허용된다 (CLAUDE.md) */
const FELT_DARK = '#1e5b4f';
const FELT_LIGHT = '#2a7a69';
const DIE_BODY = '#fdfbf4';
const DIE_PIP = '#2f4a46';
const INK = '#eaf6f2';
const INK_DIM = 'rgba(234,246,242,0.55)';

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

  private drawFelt(): void {
    const { g, w, h } = this;
    const grad = g.createRadialGradient(w / 2, h * 0.42, h * 0.1, w / 2, h * 0.42, h * 0.9);
    grad.addColorStop(0, FELT_LIGHT);
    grad.addColorStop(1, FELT_DARK);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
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

    this.drawCupRow(others, s);
    this.drawBidPanel(s);
    if (me) this.drawMyDice(me.peerId);
  }

  /** 남의 컵들을 위쪽에 한 줄로. 6명이면 최대 5개라 한 줄에 들어간다 */
  private drawCupRow(others: PublicState['players'], s: PublicState): void {
    const { w } = this;
    const n = Math.max(1, others.length);
    const cupW = Math.min(150, (w - 48) / n - 12);
    const total = n * cupW + (n - 1) * 12;
    let x = (w - total) / 2;
    const y = 28;

    for (const p of others) {
      this.drawCup(p, x, y, cupW, p.peerId === s.turnPeerId, s);
      x += cupW + 12;
    }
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
    const h = 72;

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

    // 닉네임
    g.save();
    if (p.out) g.globalAlpha = 0.45;
    g.fillStyle = INK;
    g.font = `700 13px ${FONT}`;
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
      g.font = `700 11px ${FONT}`;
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

  /** 테이블 중앙 — 현재 베팅 */
  private drawBidPanel(s: PublicState): void {
    const { g, w, h } = this;
    const cy = h * 0.46;

    g.save();
    g.textAlign = 'center';

    if (s.bid) {
      const bidder = s.players.find((p) => p.peerId === s.bidderPeerId);
      g.fillStyle = INK;
      g.font = `900 40px ${FONT}`;
      const label = s.bid.face === SKULL ? t('해골') : String(s.bid.face);
      g.fillText(t('{0} {1}개', label, s.bid.quantity), w / 2, cy);
      g.fillStyle = INK_DIM;
      g.font = `700 14px ${FONT}`;
      g.fillText(t('{0} 님의 베팅', bidder?.nickname ?? ''), w / 2, cy + 26);
    } else {
      const turn = s.players.find((p) => p.peerId === s.turnPeerId);
      g.fillStyle = INK_DIM;
      g.font = `800 20px ${FONT}`;
      g.fillText(t('{0} 님이 첫 베팅을 해요', turn?.nickname ?? ''), w / 2, cy);
    }

    if (s.pool > 0) {
      g.fillStyle = INK_DIM;
      g.font = `700 12px ${FONT}`;
      g.fillText(t('빼앗긴 주사위 {0}개', s.pool), w / 2, cy + 50);
    }
    g.restore();
  }

  /** 내 주사위 — 아래쪽에 크게 */
  private drawMyDice(myPeerId: string): void {
    const { g, w, h } = this;
    const size = 46;
    const gap = 10;
    const n = this.myDice.length;
    if (n === 0) return;
    const total = n * size + (n - 1) * gap;
    let x = (w - total) / 2;
    const y = h - 150;
    const color = this.colorOf(myPeerId);

    g.save();
    g.fillStyle = INK_DIM;
    g.font = `700 12px ${FONT}`;
    g.textAlign = 'center';
    g.fillText(t('내 주사위'), w / 2, y - 10);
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

    // 세어진 숫자
    g.save();
    g.textAlign = 'center';
    if (el >= R_COUNT) {
      g.fillStyle = INK;
      g.font = `900 48px ${FONT}`;
      const label = r.bid.face === SKULL ? t('해골') : String(r.bid.face);
      g.fillText(t('{0} {1}개', label, shown), w / 2, h * 0.68);
      g.fillStyle = INK_DIM;
      g.font = `700 15px ${FONT}`;
      g.fillText(
        t('{0} 님의 베팅: {1} {2}개', this.nickOf(r.bidderPeerId), label, r.bid.quantity),
        w / 2, h * 0.68 + 26,
      );
    }

    if (el >= R_VERDICT) {
      g.fillStyle = '#ffd454';
      g.font = `900 22px ${FONT}`;
      g.fillText(this.verdictText(r), w / 2, h * 0.68 + 62);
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
