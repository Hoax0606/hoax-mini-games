/**
 * 인디언 포커 네트워크 프로토콜
 *
 * 게스트 → 호스트   ip:hello / ip:act
 * 호스트 → 게스트   ip:view / ip:end   (둘 다 사람마다 내용이 달라 **반드시 target**)
 *
 * ⚠️ **공개 전에는 받는 사람 본인의 카드를 메시지에 담지 않는다.** 화면에서만 가리면
 *    개발자도구로 자기 카드가 보이고, 그러면 이 게임은 성립하지 않는다.
 *
 * 공개 상태와 비밀을 따로 보내지 않고 "그 사람이 보는 판" 하나를 통째로 보낸다.
 * 가리는 곳이 viewFor 한 군데라 새로 추가한 메시지에서 깜빡할 일이 없고,
 * 재접속한 사람에게도 같은 걸 한 번 더 보내면 끝난다.
 */

import type { GameMessage, GameResult } from '../types';
import type { Action, RoundSeat, Settlement } from './rules';

const T_HELLO = 'ip:hello';
const T_ACT = 'ip:act';
const T_VIEW = 'ip:view';
const T_END = 'ip:end';

export interface SeatView extends Pick<RoundSeat, 'peerId' | 'paid' | 'out' | 'act'> {
  nickname: string;
  /** 가진 칩. 베팅 중에는 이번 판에 낸 칩(paid)을 아직 빼지 않은 값이다 */
  chips: number;
  /** null = 보는 사람 본인의 카드라 가려짐 */
  card: number | null;
}

export interface TableView {
  phase: 'bet' | 'reveal';
  seats: SeatView[];
  turn: string;
  bet: number;
  raises: number;
  carry: number;
  /** 차례가 바뀔 때마다 1씩 는다. 행동에 실어 보내서, 늦게 도착한 지난 차례의 행동을 걸러낸다 */
  turnNo: number;
  /** 1부터 */
  round: number;
  totalRounds: number;
  /** 이 단계가 끝날 때까지 남은 ms. 시각으로 보내면 PC 마다 시계가 달라 어긋난다 */
  remainMs: number;
  /** 방금 행동한 사람. 무엇을 했는지는 그 자리의 act 에 있다 */
  last: string | null;
  /** 이 판이 끝나면 게임도 끝나나. 판 수가 남아도 혼자 남으면 true 라 방장만 안다 */
  final: boolean;
  /** 공개 단계에서만 채운다. 벌칙 · 승자로 자기 카드를 짐작할 수 있다 */
  result: Settlement | null;
}

/**
 * 호스트가 가진 판(카드가 다 채워진 것)을 viewer 가 봐도 되는 판으로 바꾼다.
 * 관전자는 자리에 없으니 저절로 전부 보게 된다.
 */
export function viewFor(table: TableView, viewer: string): TableView {
  if (table.phase === 'reveal') return table;
  return { ...table, seats: table.seats.map((s) => (s.peerId === viewer ? { ...s, card: null } : s)) };
}

// ── 게스트 → 호스트 ──

export const encodeHello = (from: string): GameMessage => ({ type: T_HELLO, payload: { from } });
export function decodeHello(msg: GameMessage): { from: string } | null {
  if (msg.type !== T_HELLO) return null;
  const p = msg.payload as { from?: unknown } | null;
  return typeof p?.from === 'string' ? { from: p.from } : null;
}

/** 모르는 값을 Action 으로 바꾼다. 모양이 안 맞으면 null */
function toAction(value: unknown): Action | null {
  const a = value as { type?: unknown; amount?: unknown } | null | undefined;
  if (a?.type === 'call' || a?.type === 'die') return { type: a.type };
  return a?.type === 'raise' && typeof a.amount === 'number' ? { type: 'raise', amount: a.amount } : null;
}

export const encodeAction = (from: string, action: Action, turnNo: number): GameMessage =>
  ({ type: T_ACT, payload: { from, action, turnNo } });
/** 모양만 본다. 차례가 맞는지, 몇 개까지 올릴 수 있는지는 rules 의 act 가 정한다 */
export function decodeAction(msg: GameMessage): { from: string; action: Action; turnNo: number } | null {
  if (msg.type !== T_ACT) return null;
  const p = msg.payload as { from?: unknown; action?: unknown; turnNo?: unknown } | null;
  const action = toAction(p?.action);
  if (!action || typeof p?.from !== 'string' || typeof p.turnNo !== 'number') return null;
  return { from: p.from, action, turnNo: p.turnNo };
}

// ── 호스트 → 게스트 ──

export const encodeView = (view: TableView): GameMessage => ({ type: T_VIEW, payload: view });
const isNum = (v: unknown): boolean => typeof v === 'number';

/** 숫자까지 다 본다. 화면이 숫자를 그대로 innerHTML 에 넣어서, 글자가 섞여 오면 스크립트가 돌 수 있다 */
export function decodeView(msg: GameMessage): TableView | null {
  if (msg.type !== T_VIEW) return null;
  const p = msg.payload as TableView | null;
  if (!p || !Array.isArray(p.seats)) return null;
  const seatsOk = p.seats.every((s: SeatView | null) => s && typeof s.peerId === 'string' && typeof s.nickname === 'string'
    && isNum(s.chips) && isNum(s.paid) && (s.card === null || isNum(s.card)) && (s.act === null || toAction(s.act)));
  const numbersOk = [p.bet, p.raises, p.carry, p.turnNo, p.round, p.totalRounds, p.remainMs].every(isNum);
  const r = p.result;
  const resultOk = r === null || (Array.isArray(r?.winners) && Array.isArray(r.penalized) && isNum(r.carry)
    && typeof r.delta === 'object' && r.delta !== null && Object.values(r.delta).every(isNum));
  return seatsOk && numbersOk && resultOk ? p : null;
}

export const encodeEnd = (result: GameResult): GameMessage => ({ type: T_END, payload: result });
export function decodeEnd(msg: GameMessage): GameResult | null {
  if (msg.type !== T_END) return null;
  const p = msg.payload as GameResult | null;
  return p?.summary && typeof p.summary === 'object' ? p : null;
}
