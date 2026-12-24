/**
 * 라면가게 렌더러.
 *
 * 논리 좌표 800×400 고정 + 균일 스케일 + 레터박스(draw-quiz 방식). HUD 까지 전부 논리 좌표에
 * 그려서 해상도가 달라도 같은 비율로 같이 줄어든다.
 *
 * 조작의 뼈대가 "냄비를 고른다" 라서, 화면이 답해줘야 하는 건 세 가지다.
 *   1. 지금 **어느 냄비가 골라져 있나** (청록 테두리)
 *   2. 그 냄비가 **지금 어느 단계인가** (링 + 밑에 글자)
 *   3. 지금 든 그릇을 **누구에게 낼 수 있나** (손님 초록 테두리)
 * 그래서 냄비·손님·토핑이 전부 클릭 대상이고, 전부 히트박스를 가진다.
 */

import { t } from '../../core/i18n';
import { TOPPING_BY_ID, TOPPINGS, type ToppingId } from './defs';
import { potPhase, potProgress, type Customer, type Pot, type PotPhase, type ShopMode } from './rules';

const LOGICAL_W = 800;
const LOGICAL_H = 400;
const FONT = `'Pretendard', 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif`;

const C = {
  bg: '#fff5ee',
  counter: '#f3d9b8',
  counterEdge: '#d9b483',
  seatEmpty: '#e8dccb',
  custBody: '#ffd9a8',
  custBodyStroke: '#d9a86a',
  bubble: '#ffffff',
  bubbleBorder: '#e3d3c0',
  potBody: '#8a8f99',
  potBodyDark: '#6b7079',
  cook: '#e8b96a',
  ready: '#f0c674',
  soggyFill: '#d8c69a',
  burnt: '#5c4632',
  noodle: '#f6e6b8',
  ringBg: '#e7dccd',
  teal: '#3fb3a2',
  tealDeep: '#2a8577',
  hot: '#e2703a',
  warn: '#e0533f',
  ok: '#2eb872',
  tile: '#ffffff',
  tileBorder: '#e3d3c0',
  tileOn: '#3fb3a2',
  tileOnFill: '#e4f5f1',
  selPlate: '#ffeeb8',
  selPlateEdge: '#e2b93d',
  text: '#5a4636',
  textMuted: '#9c8873',
  textLight: '#fffaf3',
  money: '#2e9e6b',
  hudCard: 'rgba(255,255,255,0.92)',
  hudBorder: '#f0c9a8',
} as const;

/** 손님 좌석 레이아웃 — 상단 가로 정렬(HUD 아래). render/index(팝업)/히트박스 공용. */
export function seatLayout(seats: number): { x: number; y: number; r: number }[] {
  const r = 28;
  const y = 116;
  // 인원 많으면 간격 좁혀 화면 안에 (양끝 여백 60)
  const gap = Math.min(150, (LOGICAL_W - 120) / Math.max(1, seats));
  const out: { x: number; y: number; r: number }[] = [];
  for (let i = 0; i < seats; i++) {
    out.push({ x: LOGICAL_W / 2 + (i - (seats - 1) / 2) * gap, y, r });
  }
  return out;
}

/** 냄비 레이아웃 — 중앙 가로 정렬. render/hitTest 공용. */
export function potLayout(count: number): { x: number; y: number; r: number }[] {
  // 냄비 바깥에 받침(선택)과 진행 링이 겹치지 않게 두 겹 들어가서, 본체는 좀 작게 잡는다
  const r = 40;
  const gap = Math.min(150, (LOGICAL_W - 120) / Math.max(1, count));
  const y = 220;
  const out: { x: number; y: number; r: number }[] = [];
  for (let i = 0; i < count; i++) {
    out.push({ x: LOGICAL_W / 2 + (i - (count - 1) / 2) * gap, y, r });
  }
  return out;
}

/** 토핑 타일 레이아웃 (하단 7개). render/hitTest 공용. */
export function toppingLayout(): { id: ToppingId; x: number; y: number; w: number; h: number }[] {
  const gap = 8;
  const margin = 24;
  const n = TOPPINGS.length;
  const w = (LOGICAL_W - margin * 2 - gap * (n - 1)) / n;
  const h = 58;
  const y = 330;
  return TOPPINGS.map((top, i) => ({ id: top.id, x: margin + i * (w + gap), y, w, h }));
}

export interface MoneyPopup {
  x: number;
  y: number;
  text: string;
  good: boolean;
  start: number;
}

export type HitResult =
  | { kind: 'pot'; id: number }
  | { kind: 'topping'; id: ToppingId }
  | { kind: 'seat'; id: number };

export interface RenderState {
  pots: Pot[];
  customers: Customer[];
  seats: number;
  earnings: number;
  mode: ShopMode;
  /** 목표액 모드의 목표 금액. 영업시간 모드면 0 */
  targetMoney: number;
  remainMs: number;
  totalMs: number;
  /** 영업 시작 후 흐른 시간(ms). 목표액 모드에서 화면에 띄운다 */
  elapsedMs: number;
  boilMs: number;
  /** 지금 골라둔 냄비 index. 없으면 null */
  selectedPot: number | null;
  /** 화면 위쪽에 띄우는 "지금 뭘 해야 하나" 한 줄 */
  hint: string;
  isSpectator: boolean;
  /** 관전자일 때만 — 실시간 매출 순위표 */
  board?: { peerId: string; nickname: string; score: number }[];
  gameTime: number;
  now: number;
  popups: MoneyPopup[];
  ended: boolean;
}

export interface RamenRendererArgs {
  canvas: HTMLCanvasElement;
}

const PHASE_LABEL: Record<PotPhase, string> = {
  empty: t('눌러서 끓이기'),
  boiling: t('끓는 중'),
  golden: t('지금이에요!'),
  soggy: t('면이 퍼졌어요'),
  burnt: t('탔어요 · 눌러 버리기'),
};

export class RamenRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private ro: ResizeObserver;
  private scale = 1;
  private offX = 0;
  private offY = 0;

  constructor(args: RamenRendererArgs) {
    this.canvas = args.canvas;
    const ctx = args.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D 컨텍스트를 가져올 수 없어요');
    this.ctx = ctx;
    this.resize();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.canvas);
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
  }

  destroy(): void {
    this.ro.disconnect();
  }

  screenToLogical(px: number, py: number): { x: number; y: number } {
    return { x: (px - this.offX) / this.scale, y: (py - this.offY) / this.scale };
  }

  hitTest(x: number, y: number, potCount: number, seats: number): HitResult | null {
    const pots = potLayout(potCount);
    for (let i = 0; i < pots.length; i++) {
      const p = pots[i]!;
      if (Math.hypot(x - p.x, y - p.y) <= p.r + 14) return { kind: 'pot', id: i };
    }
    // 손님은 머리 원보다 넉넉히 — 주문 말풍선을 눌러도 그 손님에게 내지도록
    const seatPts = seatLayout(seats);
    for (let i = 0; i < seatPts.length; i++) {
      const s = seatPts[i]!;
      if (x >= s.x - s.r - 10 && x <= s.x + s.r + 10 && y >= s.y - s.r - 44 && y <= s.y + s.r + 8) {
        return { kind: 'seat', id: i };
      }
    }
    for (const top of toppingLayout()) {
      if (x >= top.x && x <= top.x + top.w && y >= top.y && y <= top.y + top.h) return { kind: 'topping', id: top.id };
    }
    return null;
  }

  render(state: RenderState): void {
    const ctx = this.ctx;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0) return;
    const dpr = window.devicePixelRatio || 1;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const scale = Math.min(rect.width / LOGICAL_W, rect.height / LOGICAL_H);
    this.scale = scale;
    this.offX = (rect.width - LOGICAL_W * scale) / 2;
    this.offY = (rect.height - LOGICAL_H * scale) / 2;
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, this.offX * dpr, this.offY * dpr);

    this.drawBackground(ctx);
    if (!state.isSpectator) this.drawSeats(ctx, state); // 관전자는 제 가게가 없다
    if (!state.isSpectator) {
      for (let i = 0; i < state.pots.length; i++) this.drawPot(ctx, state, i);
      this.drawToppingTiles(ctx, state);
    } else {
      this.drawSpectatorBoard(ctx, state);
    }
    this.drawPopups(ctx, state);
    this.drawHUD(ctx, state);
  }

  // ── 배경 ──
  private drawBackground(ctx: CanvasRenderingContext2D): void {
    // 손님 카운터(좌석 아래 띠)
    ctx.fillStyle = C.counter;
    ctx.fillRect(0, 150, LOGICAL_W, 12);
    ctx.fillStyle = C.counterEdge;
    ctx.fillRect(0, 150, LOGICAL_W, 4);
    // 조리대(냄비 아래 띠)
    ctx.fillStyle = C.counter;
    ctx.fillRect(0, 266, LOGICAL_W, 34);
    ctx.fillStyle = C.counterEdge;
    ctx.fillRect(0, 266, LOGICAL_W, 5);
  }

  // ── 손님 좌석 ──
  private drawSeats(ctx: CanvasRenderingContext2D, state: RenderState): void {
    const seats = seatLayout(state.seats);
    const bySeat = new Map<number, Customer>();
    for (const c of state.customers) if (c.state === 'waiting') bySeat.set(c.seatIndex, c);

    // 지금 고른 냄비를 낼 수 있는 손님인지 미리 계산 — 맞는 손님만 초록으로 띄워준다.
    // 예전엔 완성 냄비를 누르면 알아서 배달돼서, 안 나가면 뭐가 틀렸는지 알 수가 없었다.
    const sel = state.selectedPot !== null ? state.pots[state.selectedPot] : undefined;
    const selPhase = sel ? potPhase(sel, state.gameTime, state.boilMs) : 'empty';
    const canServe = sel !== undefined && (selPhase === 'golden' || selPhase === 'soggy');

    for (let i = 0; i < seats.length; i++) {
      const s = seats[i]!;
      const cust = bySeat.get(i);
      if (!cust) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = C.seatEmpty;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.setLineDash([]);
        continue;
      }
      const remain = Math.max(0, cust.patienceMs - (state.gameTime - cust.seatedGt));
      const ratio = remain / cust.patienceMs;
      const match = canServe && sel !== undefined && sameSet(sel.toppings, cust.order.toppings);

      // 인내심 링
      this.drawRing(ctx, s.x, s.y, s.r + 6, ratio, ratio < 0.3 ? C.warn : C.teal);

      // 낼 수 있는 손님이면 바깥에 초록 테두리 하나 더
      if (match) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r + 13, 0, Math.PI * 2);
        ctx.strokeStyle = C.ok;
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fillStyle = C.custBody;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = match ? C.ok : C.custBodyStroke;
      ctx.stroke();

      ctx.fillStyle = C.text;
      ctx.font = `18px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ratio < 0.3 ? '😣' : '🙂', s.x, s.y + 1);

      this.drawOrderBubble(ctx, s.x, s.y - s.r - 26, cust, match);
    }
  }

  private drawOrderBubble(
    ctx: CanvasRenderingContext2D, cx: number, cy: number, cust: Customer, match: boolean,
  ): void {
    const toppings = cust.order.toppings;
    const iconStr = toppings.length === 0 ? t('🍜 기본') : toppings.map((top) => TOPPING_BY_ID[top].icon).join(' ');
    ctx.font = toppings.length === 0 ? `700 14px ${FONT}` : `18px ${FONT}`;
    const w = Math.max(52, ctx.measureText(iconStr).width + 22);
    const h = 30;
    this.roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 9);
    ctx.fillStyle = C.bubble;
    ctx.fill();
    ctx.lineWidth = match ? 2.5 : 1.5;
    ctx.strokeStyle = match ? C.ok : C.bubbleBorder;
    ctx.stroke();
    // 말풍선 꼬리
    ctx.beginPath();
    ctx.moveTo(cx - 5, cy + h / 2 - 1);
    ctx.lineTo(cx + 5, cy + h / 2 - 1);
    ctx.lineTo(cx, cy + h / 2 + 7);
    ctx.closePath();
    ctx.fillStyle = C.bubble;
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C.text;
    ctx.fillText(iconStr, cx, cy);
  }

  // ── 냄비 ──
  private drawPot(ctx: CanvasRenderingContext2D, state: RenderState, idx: number): void {
    const layout = potLayout(state.pots.length)[idx]!;
    const pot = state.pots[idx]!;
    const { x, y, r } = layout;
    const phase = potPhase(pot, state.gameTime, state.boilMs);
    const selected = state.selectedPot === idx;

    // 고른 냄비 = 밑에 깔리는 연노랑 받침. 테두리로 했더니 바로 바깥 진행 링(청록)과
    // 색이 붙어서 둘이 한 덩어리로 보였다. 면으로 깔면 링과 절대 안 섞인다.
    // 노랑인 건 팔레트 규약 — "지금 여기(선택됨)" 는 노랑이다.
    if (selected) {
      ctx.beginPath();
      ctx.arc(x, y, r + 12, 0, Math.PI * 2);
      ctx.fillStyle = C.selPlate;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = C.selPlateEdge;
      ctx.stroke();
    }

    // 진행 링은 받침 바깥에 — 받침(r+12) 과 겹치지 않게 r+18
    if (phase !== 'empty' && phase !== 'burnt') {
      const ratio = potProgress(pot, state.gameTime, state.boilMs);
      const ringColor = phase === 'boiling' ? C.teal : phase === 'golden' ? C.hot : C.warn;
      this.drawRing(ctx, x, y, r + 18, ratio, ringColor);
    }

    // 손잡이
    ctx.fillStyle = C.potBodyDark;
    ctx.fillRect(x - r - 11, y - 4, 11, 8);
    ctx.fillRect(x + r, y - 4, 11, 8);

    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = phase === 'burnt' ? C.burnt : C.potBody;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = phase === 'burnt' ? '#3d2e1f' : C.potBodyDark;
    ctx.stroke();

    const ir = r - 8;
    if (phase === 'boiling') {
      this.fillCircle(ctx, x, y, ir, C.cook);
      this.drawNoodle(ctx, x, y, ir, state.now);
      this.drawBubbles(ctx, x, y, ir, state.now);
    } else if (phase === 'golden') {
      this.fillCircle(ctx, x, y, ir, C.ready);
      this.drawNoodle(ctx, x, y, ir, 0);
      this.drawToppingDots(ctx, x, y, ir, pot.toppings);
      this.drawSteam(ctx, x, y - r, state.now);
    } else if (phase === 'soggy') {
      this.fillCircle(ctx, x, y, ir, C.soggyFill);
      this.drawNoodle(ctx, x, y, ir, 0);
      this.drawToppingDots(ctx, x, y, ir, pot.toppings);
    } else if (phase === 'burnt') {
      this.fillCircle(ctx, x, y, ir, '#7a5c3a');
      ctx.fillStyle = C.textLight;
      ctx.font = `900 18px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t('탐'), x, y);
    }

    // 단계 글자 — 도움말 안 봐도 다음 손이 가도록
    ctx.font = phase === 'golden' ? `900 13px ${FONT}` : `700 12px ${FONT}`;
    ctx.fillStyle = phase === 'golden' ? C.hot : phase === 'burnt' || phase === 'soggy' ? C.warn : C.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(PHASE_LABEL[phase], x, y + r + 26);
  }

  private drawToppingTiles(ctx: CanvasRenderingContext2D, state: RenderState): void {
    const sel = state.selectedPot !== null ? state.pots[state.selectedPot] : undefined;
    const selPhase = sel ? potPhase(sel, state.gameTime, state.boilMs) : 'empty';
    // 토핑을 받을 수 있는 냄비가 골라져 있나 — 아니면 타일을 흐리게 해 "지금은 아님"을 보여준다
    const active = sel !== undefined && (selPhase === 'golden' || selPhase === 'soggy');

    for (const top of toppingLayout()) {
      const def = TOPPING_BY_ID[top.id];
      const on = active && sel !== undefined && sel.toppings.includes(top.id);
      ctx.globalAlpha = active ? 1 : 0.45;
      this.roundRect(ctx, top.x, top.y, top.w, top.h, 10);
      ctx.fillStyle = on ? C.tileOnFill : C.tile;
      ctx.fill();
      ctx.lineWidth = on ? 3.5 : 2;
      ctx.strokeStyle = on ? C.tileOn : C.tileBorder;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `24px ${FONT}`;
      ctx.fillText(def.icon, top.x + top.w / 2, top.y + 22);
      ctx.fillStyle = on ? C.tealDeep : C.text;
      ctx.font = `700 12px ${FONT}`;
      ctx.fillText(`${def.name} +${def.price}`, top.x + top.w / 2, top.y + top.h - 13);
      ctx.globalAlpha = 1;
    }
  }

  // ── 관전 ──
  private drawSpectatorBoard(ctx: CanvasRenderingContext2D, state: RenderState): void {
    // 각자 제 가게만 보는 게임이라 관전자가 볼 판이 없다 — 호스트가 모아주는 매출로 순위만 보여준다.
    const cx = LOGICAL_W / 2;
    const rows = [...(state.board ?? [])].sort((a, b) => b.score - a.score);
    const panelH = 64 + Math.max(1, rows.length) * 30;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    this.roundRect(ctx, cx - 150, 206, 300, panelH, 16);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C.text;
    ctx.font = `800 18px ${FONT}`;
    ctx.fillText(t('관전 중'), cx, 232);
    if (rows.length === 0) {
      ctx.font = `700 13px ${FONT}`;
      ctx.fillText(t('장사가 시작되면 매출이 여기 떠요'), cx, 262);
      return;
    }
    let y = 268;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      ctx.textAlign = 'right';
      ctx.font = `800 15px ${FONT}`;
      ctx.fillText(`${i + 1}. ${r.nickname}`, cx - 12, y);
      ctx.textAlign = 'left';
      ctx.font = `900 17px ${FONT}`;
      ctx.fillText(t('{0}원', r.score.toLocaleString()), cx + 12, y);
      y += 30;
    }
  }

  private drawPopups(ctx: CanvasRenderingContext2D, state: RenderState): void {
    for (const p of state.popups) {
      const top = Math.min(1, (state.now - p.start) / 900);
      ctx.globalAlpha = 1 - top;
      ctx.fillStyle = p.good ? C.money : C.warn;
      ctx.font = `900 18px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.text, p.x, p.y - top * 34);
      ctx.globalAlpha = 1;
    }
  }

  // ── HUD (좌상단 매출 / 중앙 안내 / 우상단 타이머·목표) ──
  private drawHUD(ctx: CanvasRenderingContext2D, state: RenderState): void {
    const goalMode = state.mode === 'goal' && state.targetMoney > 0;
    const moneyText = goalMode
      ? `💰 ${state.earnings.toLocaleString()} / ${state.targetMoney.toLocaleString()}`
      : `💰 ${t('{0}원', state.earnings.toLocaleString())}`;

    // 관전자는 제 매출이 없다 — 가운데 순위판이 대신한다
    if (!state.isSpectator) {
      ctx.font = `900 19px ${FONT}`;
      const cardW = Math.max(176, ctx.measureText(moneyText).width + 26);
      const cardH = 34;
      this.roundRect(ctx, 12, 8, cardW, cardH, 12);
      ctx.fillStyle = C.hudCard;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = C.hudBorder;
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = C.money;
      ctx.fillText(moneyText, 25, 8 + cardH / 2);
    }

    // 중앙 안내 한 줄 — 양옆 HUD 사이 빈 자리. 손님 말풍선(y 47~)보다 위라 안 겹친다.
    if (state.hint && !state.isSpectator) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 14px ${FONT}`;
      ctx.fillStyle = C.textMuted;
      ctx.fillText(state.hint, LOGICAL_W / 2 + 40, 25);
    }

    // 우상단 링 — 영업시간이면 남은 시간, 목표액이면 달성률
    const rcx = LOGICAL_W - 40;
    const rcy = 32;
    const rr = 22;
    let ratio: number;
    let label: string;
    let hot: boolean;
    if (goalMode) {
      // 관전자에겐 1등의 달성률
      const best = state.isSpectator ? Math.max(0, ...(state.board ?? []).map((r) => r.score)) : state.earnings;
      ratio = Math.min(1, best / state.targetMoney);
      label = `${Math.floor(ratio * 100)}%`;
      hot = false;
    } else {
      ratio = state.totalMs > 0 ? Math.max(0, state.remainMs / state.totalMs) : 0;
      const remainSec = Math.max(0, Math.ceil(state.remainMs / 1000));
      label = String(remainSec);
      hot = remainSec <= 10;
    }
    ctx.strokeStyle = C.ringBg;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(rcx, rcy, rr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = hot ? C.warn : goalMode ? C.money : C.teal;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(rcx, rcy, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
    ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.fillStyle = hot ? C.warn : C.text;
    ctx.font = `900 ${goalMode ? 13 : 15}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, rcx, rcy);

    // 목표액 모드엔 카운트다운이 없으니 흐른 시간을 링 밑에 작게
    if (goalMode) {
      const sec = Math.max(0, Math.floor(state.elapsedMs / 1000));
      ctx.font = `700 11px ${FONT}`;
      ctx.fillStyle = C.textMuted;
      ctx.fillText(`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`, rcx, rcy + rr + 10);
    }
  }

  // ── 그리기 헬퍼 ──
  private drawRing(
    ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, ratio: number, color: string,
  ): void {
    ctx.strokeStyle = C.ringBg;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(1, ratio)));
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  private fillCircle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  private drawNoodle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, now: number): void {
    ctx.strokeStyle = C.noodle;
    ctx.lineWidth = 2.5;
    const wobble = now ? Math.sin(now / 160) * 2 : 0;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(x + i * 6, y - r * 0.5);
      ctx.quadraticCurveTo(x + i * 6 + wobble, y, x + i * 6, y + r * 0.5);
      ctx.stroke();
    }
  }

  private drawBubbles(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, now: number): void {
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    for (let i = 0; i < 4; i++) {
      const ph = (now / 600 + i * 0.27) % 1;
      const bx = x + Math.sin(i * 2.1) * r * 0.5;
      const by = y + r * 0.4 - ph * r * 0.9;
      ctx.beginPath();
      ctx.arc(bx, by, 2 + (1 - ph) * 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawToppingDots(
    ctx: CanvasRenderingContext2D, x: number, y: number, r: number, toppings: ToppingId[],
  ): void {
    toppings.forEach((tid, i) => {
      const ang = -Math.PI / 2 + (i - (toppings.length - 1) / 2) * 0.7;
      const dx = x + Math.cos(ang) * r * 0.5;
      const dy = y + Math.sin(ang) * r * 0.5;
      ctx.beginPath();
      ctx.arc(dx, dy, 6, 0, Math.PI * 2);
      ctx.fillStyle = TOPPING_BY_ID[tid].color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(90,70,54,0.4)';
      ctx.stroke();
    });
  }

  private drawSteam(ctx: CanvasRenderingContext2D, x: number, topY: number, now: number): void {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 3;
    for (let i = -1; i <= 1; i++) {
      const ph = (now / 700 + i * 0.3) % 1;
      const sx = x + i * 12;
      ctx.globalAlpha = 0.6 * (1 - ph);
      ctx.beginPath();
      ctx.moveTo(sx, topY - ph * 14);
      ctx.quadraticCurveTo(sx + Math.sin(now / 300 + i) * 6, topY - 10 - ph * 14, sx, topY - 22 - ph * 14);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  private roundRect(
    ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number,
  ): void {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
}

function sameSet(a: ToppingId[], b: ToppingId[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(b);
  return a.every((x) => s.has(x));
}
