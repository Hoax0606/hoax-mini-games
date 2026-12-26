/**
 * 원카드 Canvas 렌더러. 논리 800×400 + 균일 레터박스(canvasFit 공용).
 *
 * 배치:
 *   상단  — 상대 플레이어들(닉/카드수/차례 하이라이트/완료 순위)
 *   중앙  — 뽑을더미(클릭 뽑기) · 버린더미 맨위 카드 · 활성색 · 방향 화살표
 *   하단  — 내 손패(클릭해서 냄). 카드 많으면 겹쳐서 표시
 *   오버레이 — 와일드 낼 때 4색 선택
 */

import { fitContain, fitScreenToLogical, isTall, type FitView } from '../_shared/canvasFit';
import { isWild, type Card, type Color } from './rules';
import type { OneCardPublic } from './netSync';
import { t, tp } from '../../core/i18n';

const FONT = `'Pretendard', 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif`;

const CARD_COLOR: Record<string, string> = {
  r: '#ff6b81', b: '#5b9be6', g: '#57c777', y: '#f2c94c', w: '#3a3242',
};
const C = {
  bg: '#f5fffd',
  cardFace: '#ffffff',
  cardBack: '#b89aff',
  text: '#4a3a4a',
  muted: '#9a8a9a',
  turnHi: '#2a9488',
  mint: '#5cc9a2',
  frost: 'rgba(255,255,255,0.66)',
  frostLine: 'rgba(216,199,255,0.8)',
  panel: '#faf5ff',
  panelBorder: '#e0d0f0',
  drawPile: '#9c7aeb',
} as const;

/** 카드 기호 라벨 */
function cardLabel(card: Card): string {
  switch (card.kind) {
    case 'skip': return '⊘';
    case 'reverse': return '⇄';
    case 'draw2': return '+2';
    case 'wild': return t('색');
    case 'wild4': return '+4';
    default: return card.kind; // 숫자
  }
}

export interface RenderState {
  pub: OneCardPublic;
  myPeerId: string;
  myHand: Card[];
  isSpectator: boolean;
  /** 관전자일 때만 채워진다 — 전원 손패 */
  specHands?: { peerId: string; nickname: string; cards: Card[] }[];
  /** 와일드 색 선택 대기 중이면 그 카드 인덱스, 아니면 -1 */
  wildPickIndex: number;
  /** 내 차례 남은 시간(ms) — 손패 위 타이머 바 */
  turnRemainMs: number;
  now: number;
}

export type Hit =
  | { kind: 'card'; index: number }
  | { kind: 'draw' }
  | { kind: 'color'; color: Color }
  | { kind: 'surrender' };

/** 가로 배치 */
const WIDE = { W: 800, H: 400, pileX: 0, pileY: 0, actionY: 286, handY: 316, surX: 10, surY: 372 };
/** 폰 세로 — 폭이 좁아 손패를 두 줄로 놓는다 */
const TALL = { W: 420, H: 700, pileX: -208, pileY: 60, actionY: 372, handY: 424, surX: 173, surY: 650 };
const SURRENDER_RECT = { w: 74, h: 22 };

const HAND_CARD_W = 56;
const HAND_CARD_H = 78;
const DRAW_RECT = { x: 250, y: 150, w: 66, h: 92 };
const DISCARD_RECT = { x: 400, y: 150, w: 74, h: 100 };

export class OneCardRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private ro: ResizeObserver;
  private L = WIDE;
  private view: FitView = { scale: 1, offX: 0, offY: 0 };
  /** 내 손패 카드들의 논리 사각형 (히트테스트용) */
  private handRects: { x: number; y: number; w: number; h: number }[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D 컨텍스트를 가져올 수 없어요');
    this.ctx = ctx;
    this.resize();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
  }

  destroy(): void { this.ro.disconnect(); }

  /** 논리 좌표에서 무엇을 눌렀는지 */
  hitTest(sx: number, sy: number, state: RenderState): Hit | null {
    const { x, y } = fitScreenToLogical(this.view, sx, sy);
    // 와일드 색 선택 중이면 4색 버튼만
    if (state.wildPickIndex >= 0) {
      const btns = this.wildButtons();
      for (const b of btns) {
        if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return { kind: 'color', color: b.color };
      }
      return null;
    }
    // 내 손패
    for (let i = this.handRects.length - 1; i >= 0; i--) {
      const r = this.handRects[i]!;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return { kind: 'card', index: i };
    }
    // 뽑을더미
    const d = this.shifted(DRAW_RECT);
    if (x >= d.x && x <= d.x + d.w && y >= d.y && y <= d.y + d.h) {
      return { kind: 'draw' };
    }
    // 기권 버튼
    const s = this.surrenderRect();
    if (x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h) return { kind: 'surrender' };
    return null;
  }

  /** 가운데 더미 자리 — 폰 세로면 통째로 옮긴다 */
  private shifted(r: { x: number; y: number; w: number; h: number }): { x: number; y: number; w: number; h: number } {
    return { ...r, x: r.x + this.L.pileX, y: r.y + this.L.pileY };
  }

  private twoRows(opponents: number): boolean {
    return this.L === TALL && opponents > 4;
  }

  private surrenderRect(): { x: number; y: number; w: number; h: number } {
    // 폰에선 손가락으로 눌러야 하니 키운다
    const tall = this.L === TALL;
    return { x: this.L.surX, y: this.L.surY, w: SURRENDER_RECT.w, h: tall ? 38 : SURRENDER_RECT.h };
  }

  private wildButtons(): { color: Color; x: number; y: number; w: number; h: number }[] {
    const cols: Color[] = ['r', 'b', 'g', 'y'];
    const bw = 84, bh = 84, gap = 16;
    const total = cols.length * bw + (cols.length - 1) * gap;
    const startX = (this.L.W - total) / 2;
    const y = (this.L.H - bh) / 2;
    return cols.map((color, i) => ({ color, x: startX + i * (bw + gap), y, w: bw, h: bh }));
  }

  render(state: RenderState): void {
    const ctx = this.ctx;
    this.L = isTall(this.canvas.getBoundingClientRect()) ? TALL : WIDE;
    this.view = fitContain(ctx, this.canvas, this.L.W, this.L.H, C.bg);
    const pub = state.pub;

    this.drawOpponents(ctx, state);
    this.drawDrawPile(ctx, pub);
    this.drawDiscard(ctx, pub);
    this.drawDirection(ctx, pub);
    this.drawMyHand(ctx, state);
    this.drawTurnBanner(ctx, state);

    if (pub.lastAction) {
      ctx.fillStyle = C.muted;
      ctx.font = `600 13px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tp(pub.lastAction), this.L.W / 2, this.L.actionY);
    }

    // 기권 버튼 (내가 아직 안 끝났고 관전 아니면)
    const iAmOut = pub.finished.includes(state.myPeerId) || pub.outPeers.includes(state.myPeerId);
    if (!state.isSpectator && pub.phase === 'playing' && !iAmOut) {
      const s = this.surrenderRect();
      this.roundRect(ctx, s.x, s.y, s.w, s.h, 7);
      ctx.fillStyle = '#e0f3f0';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#d99';
      ctx.stroke();
      ctx.fillStyle = '#b05068';
      ctx.font = `700 12px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t('기권'), s.x + s.w / 2, s.y + s.h / 2);
    }

    if (state.wildPickIndex >= 0) this.drawWildPicker(ctx);
    if (pub.phase === 'ended') this.drawEnd(ctx, state);
  }

  // ── 상대들 (상단 가로, 턴 순서대로 · 지금/다음 강조) ──
  private drawOpponents(ctx: CanvasRenderingContext2D, state: RenderState): void {
    const pub = state.pub;
    const len = pub.order.length;
    const myIdx = pub.order.indexOf(state.myPeerId);

    // 상대를 "내 다음부터" 진행 방향 순서로 나열 → 왼→오 = 턴 순서
    let ordered: string[];
    if (myIdx >= 0) {
      ordered = [];
      for (let c = 1; c < len; c++) {
        ordered.push(pub.order[(((myIdx + c * pub.direction) % len) + len) % len]!);
      }
    } else {
      ordered = pub.order.filter((pid) => pid !== state.myPeerId);
    }
    const n = ordered.length;
    if (n === 0) return;

    // 지금 차례 / 다음 차례(진행방향 + 완료자 건너뜀) 계산
    const fin = new Set(pub.finished);
    const stepActive = (from: number, dir: number): string => {
      let idx = from;
      for (let c = 0; c < len; c++) {
        idx = (idx + dir + len) % len;
        if (!fin.has(pub.order[idx]!)) return pub.order[idx]!;
      }
      return '';
    };
    const curPid = pub.phase === 'playing' ? pub.order[pub.currentTurn] ?? '' : '';
    const nextPid = pub.phase === 'playing' ? stepActive(pub.currentTurn, pub.direction) : '';

    // 폰 세로에서 다섯 명이 넘으면 이름이 안 읽힌다 → 두 줄로
    const per = this.twoRows(n) ? Math.ceil(n / 2) : n;
    const cw = Math.min(92, (this.L.W - 28) / per);
    const gap = Math.min(10, cw * 0.12);
    const cardW = cw - gap;
    const total = per * cw - gap;
    const startX = (this.L.W - total) / 2;

    for (let i = 0; i < n; i++) {
      const pid = ordered[i]!;
      const p = pub.players.find((pp) => pp.peerId === pid);
      const ch = 78;
      const x = startX + (i % per) * cw;
      const y = 14 + Math.floor(i / per) * (ch + 6);
      const cx = x + cardW / 2;
      const isTurn = pid === curPid;
      const isNext = pid === nextPid && pid !== curPid;
      const finRank = pub.finished.indexOf(pid);
      const isOut = pub.outPeers.includes(pid);
      const done = finRank >= 0 || isOut;

      // 카드 배경 (프로스티드 / 지금=핑크 채움)
      ctx.save();
      ctx.shadowColor = isTurn ? 'rgba(42,148,136,0.28)' : 'rgba(120,80,140,0.1)';
      ctx.shadowBlur = isTurn ? 12 : 5;
      ctx.shadowOffsetY = isTurn ? 4 : 2;
      this.roundRect(ctx, x, y, cardW, ch, 14);
      ctx.fillStyle = isTurn ? C.turnHi : C.frost;
      ctx.fill();
      ctx.restore();
      if (!isTurn) {
        this.roundRect(ctx, x, y, cardW, ch, 14);
        ctx.strokeStyle = isNext ? C.mint : C.frostLine;
        ctx.lineWidth = isNext ? 2 : 1;
        ctx.stroke();
      }

      // 남은 카드 수 뱃지
      const bw = Math.min(34, cardW * 0.5);
      ctx.fillStyle = isTurn ? 'rgba(255,255,255,0.9)' : done ? C.muted : C.cardBack;
      this.roundRect(ctx, cx - bw / 2, y + 8, bw, 20, 5);
      ctx.fill();
      ctx.fillStyle = isTurn ? C.turnHi : '#fff';
      ctx.font = `800 12px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t('{0}장', pub.handCounts[pid] ?? 0), cx, y + 18);

      // 닉네임 (폭 맞춰 말줄임)
      ctx.fillStyle = isTurn ? '#fff' : done ? C.muted : C.text;
      ctx.font = `${isTurn ? 800 : 600} 12px ${FONT}`;
      ctx.fillText(this.ellipsize(ctx, p?.nickname ?? '?', cardW - 10), cx, y + 42);

      // 상태 태그 (지금 / 다음만 · 완료·기권)
      ctx.font = `800 11px ${FONT}`;
      if (finRank >= 0) {
        ctx.fillStyle = C.muted;
        ctx.font = `700 11px ${FONT}`;
        ctx.fillText(t('{0}등', finRank + 1), cx, y + 62);
      } else if (isOut) {
        ctx.fillStyle = C.muted;
        ctx.font = `700 11px ${FONT}`;
        ctx.fillText(t('기권'), cx, y + 62);
      } else if (isTurn) {
        ctx.fillStyle = '#fff';
        ctx.fillText(t('지금 차례'), cx, y + 62, cardW - 6);
      } else if (isNext) {
        ctx.fillStyle = C.mint;
        ctx.fillText(t('다음'), cx, y + 62);
      }

      // 진행 화살표 (카드 사이)
      if (i < n - 1 && (i + 1) % per !== 0) {
        ctx.fillStyle = 'rgba(138,154,151,0.6)';
        ctx.font = `700 14px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('›', x + cardW + gap / 2, y + ch / 2);
      }
    }
  }

  /** 폭 맞춰 말줄임 (현재 ctx.font 기준) */
  private ellipsize(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
    if (ctx.measureText(text).width <= maxW) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }

  private drawDrawPile(ctx: CanvasRenderingContext2D, pub: OneCardPublic): void {
    const r = this.shifted(DRAW_RECT);
    ctx.fillStyle = C.drawPile;
    this.roundRect(ctx, r.x, r.y, r.w, r.h, 9);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    this.roundRect(ctx, r.x + 5, r.y + 5, r.w - 10, r.h - 10, 7);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = `800 15px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(t('뽑기'), r.x + r.w / 2, r.y + r.h / 2 - 8);
    ctx.font = `600 11px ${FONT}`;
    ctx.fillText(t('{0}장', pub.drawPileCount), r.x + r.w / 2, r.y + r.h / 2 + 12);
  }

  private drawDiscard(ctx: CanvasRenderingContext2D, pub: OneCardPublic): void {
    const r = this.shifted(DISCARD_RECT);
    // 활성색 후광
    ctx.fillStyle = CARD_COLOR[pub.activeColor] ?? '#ccc';
    this.roundRect(ctx, r.x - 6, r.y - 6, r.w + 12, r.h + 12, 14);
    ctx.fill();
    this.drawCardFace(ctx, pub.discardTop, r.x, r.y, r.w, r.h);
  }

  private drawDirection(ctx: CanvasRenderingContext2D, pub: OneCardPublic): void {
    const bx = 560 + this.L.pileX, by = 196 + this.L.pileY;
    ctx.fillStyle = 'rgba(156,122,235,0.14)';
    ctx.beginPath();
    ctx.arc(bx, by, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.drawPile;
    ctx.font = `800 30px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pub.direction === 1 ? '↻' : '↺', bx, by + 1);
    ctx.fillStyle = C.muted;
    ctx.font = `700 11px ${FONT}`;
    ctx.fillText(pub.direction === 1 ? t('시계 방향') : t('반시계 방향'), bx, by + 36);
  }

  // ── 내 손패 (하단, 클릭) ──
  private drawMyHand(ctx: CanvasRenderingContext2D, state: RenderState): void {
    this.handRects = [];
    if (state.isSpectator) {
      // 관전자는 전원 손패를 한 줄씩 본다. 카드를 크게 그리면 8명을 못 담으니
      // 이름 + 작은 카드 라벨로 압축해 그린다.
      const rows = state.specHands ?? [];
      if (rows.length === 0) {
        ctx.fillStyle = C.muted;
        ctx.font = `700 15px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(t('관전 중'), this.L.W / 2, this.L.handY + HAND_CARD_H / 2);
        return;
      }
      const nameX = this.L === TALL ? 92 : this.L.W / 2 - 150;
      const rowH = Math.min(26, (this.L.H - this.L.handY + 6) / rows.length);
      let y = this.L.handY - 6;
      ctx.textBaseline = 'middle';
      for (const r of rows) {
        ctx.textAlign = 'right';
        ctx.fillStyle = C.muted;
        ctx.font = `800 12px ${FONT}`;
        ctx.fillText(r.nickname, nameX, y + rowH / 2, 84);
        ctx.textAlign = 'left';
        let x = nameX + 8;
        for (const c of r.cards) {
          const label = cardLabel(c);
          ctx.font = `900 12px ${FONT}`;
          const w = ctx.measureText(label).width + 10;
          ctx.fillStyle = CARD_COLOR[c.color] ?? '#999';
          this.roundRect(ctx, x, y + 2, w, rowH - 6, 5);
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.fillText(label, x + 5, y + rowH / 2);
          x += w + 4;
          if (x > this.L.W - 30) break;
        }
        y += rowH;
      }
      return;
    }
    const hand = state.myHand;
    const n = hand.length;
    if (n === 0) return;
    // 폭 초과 시 겹쳐서 (마지막 카드는 온전히 보이게)
    const full = n * HAND_CARD_W + (n - 1) * 6;
    const avail = this.L.W - 40;
    // 폰 세로는 한 줄에 다 넣으면 너무 겹친다 → 두 줄로 나눈다
    const rows = this.L === TALL && full > avail ? 2 : 1;
    const per = Math.ceil(n / rows);
    const step = Math.min(HAND_CARD_W + 6, (avail - HAND_CARD_W) / (per - 1 || 1));
    const totalW = HAND_CARD_W + step * (per - 1);
    const startX = (this.L.W - totalW) / 2;
    const myTurn = state.pub.phase === 'playing' && state.pub.order[state.pub.currentTurn] === state.myPeerId;
    for (let i = 0; i < n; i++) {
      const x = startX + (i % per) * step;
      const y = this.L.handY + Math.floor(i / per) * (HAND_CARD_H + 10);
      this.handRects.push({ x, y, w: HAND_CARD_W, h: HAND_CARD_H });
      this.drawCardFace(ctx, hand[i]!, x, y, HAND_CARD_W, HAND_CARD_H);
    }
    // 내 차례면 손패 위 "타이머 바" — 남은 시간만큼 줄어듦(빨강). 10% 이하 경고색.
    if (myTurn && state.pub.phase === 'playing') {
      const ratio = Math.max(0, Math.min(1, state.turnRemainMs / (state.pub.turnMs || 1)));
      const barY = this.L.handY - 9;
      ctx.fillStyle = '#eadff0';
      this.roundRect(ctx, startX, barY, totalW, 5, 2.5);
      ctx.fill();
      ctx.fillStyle = ratio < 0.25 ? '#e5484d' : C.turnHi;
      this.roundRect(ctx, startX, barY, totalW * ratio, 5, 2.5);
      ctx.fill();
    }
  }

  private drawTurnBanner(ctx: CanvasRenderingContext2D, state: RenderState): void {
    const pub = state.pub;
    if (pub.phase !== 'playing') return;
    const curId = pub.order[pub.currentTurn];
    const mine = curId === state.myPeerId && !state.isSpectator;
    const curNick = pub.players.find((p) => p.peerId === curId)?.nickname ?? '?';
    ctx.fillStyle = mine ? C.turnHi : C.text;
    ctx.font = `800 16px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let msg: string;
    if (pub.pendingDraw > 0) {
      msg = mine ? t('누적 {0}장', pub.pendingDraw) : `${curNick} · ${t('누적 {0}장', pub.pendingDraw)}`;
    } else {
      msg = mine ? t('내 차례') : t('{0} 차례', curNick);
    }
    ctx.fillText(msg, this.L.W / 2, this.twoRows(pub.order.filter((id) => id !== state.myPeerId).length) ? 192 : 118);
  }

  private drawWildPicker(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = 'rgba(40,30,50,0.55)';
    ctx.fillRect(0, 0, this.L.W, this.L.H);
    ctx.fillStyle = '#fff';
    ctx.font = `800 18px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(t('색을 골라요'), this.L.W / 2, this.L.H / 2 - 74);
    for (const b of this.wildButtons()) {
      ctx.fillStyle = CARD_COLOR[b.color]!;
      this.roundRect(ctx, b.x, b.y, b.w, b.h, 14);
      ctx.fill();
    }
  }

  private drawEnd(ctx: CanvasRenderingContext2D, state: RenderState): void {
    ctx.fillStyle = 'rgba(40,30,50,0.6)';
    ctx.fillRect(0, 0, this.L.W, this.L.H);
    ctx.fillStyle = '#fff';
    ctx.font = `900 30px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(t('게임 종료!'), this.L.W / 2, this.L.H / 2);
    void state;
  }

  // ── 카드 한 장 그리기 ──
  private drawCardFace(ctx: CanvasRenderingContext2D, card: Card, x: number, y: number, w: number, h: number): void {
    ctx.fillStyle = C.cardFace;
    this.roundRect(ctx, x, y, w, h, 8);
    ctx.fill();
    // 색 띠 (와일드는 4색 조각)
    if (isWild(card)) {
      const cols: Color[] = ['r', 'b', 'g', 'y'];
      cols.forEach((col, i) => {
        ctx.fillStyle = CARD_COLOR[col]!;
        ctx.beginPath();
        ctx.rect(x + 6 + (i % 2) * (w - 12) / 2, y + 6 + Math.floor(i / 2) * (h - 12) / 2, (w - 12) / 2, (h - 12) / 2);
        ctx.fill();
      });
    } else {
      ctx.fillStyle = CARD_COLOR[card.color] ?? '#ccc';
      this.roundRect(ctx, x + 5, y + 5, w - 10, h - 10, 6);
      ctx.fill();
    }
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(58,74,71,0.3)';
    this.roundRect(ctx, x, y, w, h, 8);
    ctx.stroke();
    // 라벨
    ctx.fillStyle = '#fff';
    ctx.font = `900 ${Math.round(h * 0.32)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cardLabel(card), x + w / 2, y + h / 2);
  }

  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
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
