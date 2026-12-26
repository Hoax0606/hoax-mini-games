/**
 * 클루 네트워크 프로토콜
 *
 * 게스트 → 호스트   cl:hello / cl:act
 * 호스트 → 게스트   cl:view / cl:end   (둘 다 사람마다 내용이 달라 **반드시 target**)
 *
 * ⚠️ 남의 손패 · 남이 본 카드 · 정답은 메시지에 담지 않는다. 화면에서만 가리면 개발자도구로 보인다.
 *    가리는 곳은 viewFor 한 군데다. 호스트 자신의 화면도 이걸 거친다.
 */

import type { GameMessage, GameResult } from '../types';
import { MAP, MAP_W, ROOM_COUNT, SUSPECT_COUNT, kindOf, type Action, type GameState, type LogEntry, type Seat, type Triple } from './rules';

const T_HELLO = 'cl:hello';
const T_ACT = 'cl:act';
const T_VIEW = 'cl:view';
const T_END = 'cl:end';

export interface SeatView extends Omit<Seat, 'hand'> {
  nickname: string;
  /** null = 보는 사람이 알면 안 되는 손패 */
  hand: readonly number[] | null;
  handCount: number;
}

/** 규칙의 GameState 에서 사람마다 달라지는 것(손패 · 정답)만 바꾸고, 화면에 필요한 걸 더했다 */
export interface TableView extends Omit<GameState, 'seats' | 'answer'> {
  seats: readonly SeatView[];
  /** null = 아직 모름 */
  answer: Triple | null;
  /** 차례가 바뀌거나 반박 · 추리가 시작될 때마다 는다. 행동에 실어 보내서, 늦게 도착한 지난 행동을 걸러낸다 */
  turnNo: number;
  /** 이 단계가 끝날 때까지 남은 ms. 시각으로 보내면 PC 마다 시계가 달라 어긋난다 */
  remainMs: number;
}

/**
 * 호스트가 가진 판을 viewer 가 봐도 되는 판으로 바꾼다.
 * 관전자는 자리가 없어서 me 가 undefined 다. 그래도 손패 · 정답은 가린다 (관전자끼리 음성으로 말하면 판이 깨진다)
 */
export function viewFor(table: TableView, viewer: string): TableView {
  if (table.step === 'over') return table;
  const me = table.seats.find((s) => s.peerId === viewer);
  return {
    ...table,
    seats: table.seats.map((s) => (s === me || s.out === 'left' ? s : { ...s, hand: null })),
    answer: me?.out === 'wrong' ? table.answer : null,
    log: table.log.map((e) =>
      (e.kind === 'accuse' || (me && (e.by === viewer || e.shownBy === viewer)) ? e : { ...e, card: null })),
  };
}

// ── 모양 검사 ──
// 남이 보낸 값이라 하나씩 본다. 화면이 숫자를 innerHTML 에 넣어서, 글자가 섞여 오면 스크립트가 돌 수 있다

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isCard = (v: unknown): v is number => isNum(v) && kindOf(v) !== null;
/** null 이거나, 검사를 통과하거나 */
const orNull = (v: unknown, check: (x: unknown) => boolean): boolean => v === null || check(v);
const isListOf = (v: unknown, check: (x: unknown) => boolean): boolean => Array.isArray(v) && v.every(check);
const isTriple = (v: unknown): v is Triple => Array.isArray(v) && v.length === 3
  && kindOf(v[0]) === 'suspect' && kindOf(v[1]) === 'tool' && kindOf(v[2]) === 'room';

function isSeat(v: unknown): boolean {
  const s = v as Partial<SeatView> | null;
  return !!s && isStr(s.peerId) && isStr(s.nickname) && isNum(s.suspect) && kindOf(s.suspect) === 'suspect'
    && orNull(s.hand, (h) => isListOf(h, isCard)) && isNum(s.handCount) && isBool(s.summoned)
    && (s.out === null || s.out === 'wrong' || s.out === 'left');
}

function isEntry(v: unknown): boolean {
  const e = v as LogEntry | null;
  if (!e || !isStr(e.by) || !isTriple(e.cards)) return false;
  if (e.kind === 'accuse') return isBool(e.ok);
  return e.kind === 'suggest' && isListOf(e.passed, isStr) && orNull(e.shownBy, isStr) && orNull(e.card, isCard)
    && ['asking', 'shown', 'none', 'cancelled'].includes(e.state);
}

// ── 게스트 → 호스트 ──

export const encodeHello = (from: string): GameMessage => ({ type: T_HELLO, payload: { from } });
export function decodeHello(msg: GameMessage): { from: string } | null {
  if (msg.type !== T_HELLO) return null;
  const p = msg.payload as { from?: unknown } | null;
  return isStr(p?.from) ? { from: p.from } : null;
}

/** 모르는 값을 Action 으로 바꾼다. 지금 할 수 있는 행동인지는 rules 의 act 가 정한다 */
function toAction(value: unknown): Action | null {
  const a = value as Record<string, unknown> | null | undefined;
  switch (a?.['type']) {
    case 'roll': return { type: 'roll' };
    case 'passage': return { type: 'passage' };
    case 'stay': return { type: 'stay' };
    case 'end': return { type: 'end' };
    case 'go': {
      const to = a['to'];
      return isNum(to) ? { type: 'go', to } : null;
    }
    case 'suggest': {
      const suspect = a['suspect'];
      const tool = a['tool'];
      return isCard(suspect) && isCard(tool) ? { type: 'suggest', suspect, tool } : null;
    }
    case 'show': {
      const card = a['card'];
      return isCard(card) ? { type: 'show', card } : null;
    }
    case 'accuse': {
      const cards = a['cards'];
      return isTriple(cards) ? { type: 'accuse', cards } : null;
    }
    default: return null;
  }
}

export const encodeAction = (from: string, action: Action, turnNo: number): GameMessage =>
  ({ type: T_ACT, payload: { from, action, turnNo } });
export function decodeAction(msg: GameMessage): { from: string; action: Action; turnNo: number } | null {
  if (msg.type !== T_ACT) return null;
  const p = msg.payload as { from?: unknown; action?: unknown; turnNo?: unknown } | null;
  const action = toAction(p?.action);
  return action && isStr(p?.from) && isNum(p.turnNo) ? { from: p.from, action, turnNo: p.turnNo } : null;
}

// ── 호스트 → 게스트 ──

export const encodeView = (view: TableView): GameMessage => ({ type: T_VIEW, payload: view });
export function decodeView(msg: GameMessage): TableView | null {
  if (msg.type !== T_VIEW) return null;
  const p = msg.payload as TableView | null;
  const ok = !!p && isListOf(p.seats, isSeat) && isListOf(p.log, isEntry)
    && isListOf(p.pawns, isNum) && p.pawns.length === SUSPECT_COUNT
    && ['move', 'walk', 'act', 'refute', 'over'].includes(p.step)
    && orNull(p.dice, (d) => isListOf(d, isNum)) && orNull(p.answer, isTriple) && orNull(p.winner, isStr)
    && isStr(p.turn) && isBool(p.canSuggest) && isNum(p.turnNo) && isNum(p.remainMs);
  // 화면이 turn 을 자리에서 찾고, 말 위치를 칸 표에서 찾는다. 없는 값이면 여기서 버린다
  return ok && p.seats.some((s) => s.peerId === p.turn) && p.pawns.every(isSpot) ? p : null;
}
const isSpot = (v: number): boolean => Number.isInteger(v) && v >= 0 && v < ROOM_COUNT + MAP.length * MAP_W;
const isPlayerLike = (v: unknown): boolean => !!v && typeof v === 'object' && isStr((v as { peerId?: unknown }).peerId);

export const encodeEnd = (result: GameResult): GameMessage => ({ type: T_END, payload: result });
export function decodeEnd(msg: GameMessage): GameResult | null {
  if (msg.type !== T_END) return null;
  const p = msg.payload as GameResult | null;
  const s = p?.summary as { players?: unknown } | undefined;
  const ok = !!p && (p.winner === 'me' || p.winner === 'opponent' || p.winner === null)
    && !!s && typeof s === 'object' && isListOf(s.players, isPlayerLike);
  return ok ? p : null;
}
