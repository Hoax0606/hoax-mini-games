/**
 * 페루도 네트워크 프로토콜
 *
 * 게스트 → 호스트   pd:hello / pd:bid / pd:call
 * 호스트 → 게스트   pd:state / pd:dice / pd:reveal / pd:reject / pd:end
 *
 * 게스트는 **의도만** 보낸다. 합법인지, 누가 이겼는지는 전부 호스트가 정한다.
 * GameMessage 에 보낸 사람 필드가 없어서 게스트 → 호스트 메시지는 `from` 을 직접 싣는다.
 *
 * ⚠️ **공개 전 메시지에는 남의 주사위 눈이 절대 들어가지 않는다.**
 *    `PublicState` 에 개수(diceCount)만 있고 눈이 없는 건 의도다 — 화면에 안 그려도
 *    메시지에 실리면 개발자도구로 보이고, 그러면 이 게임은 성립하지 않는다.
 *    `pd:dice` 는 1:1 로만 보내고, 전체 주사위는 `pd:reveal` 하나에만 들어간다.
 */

import type { GameMessage, GameResult } from '../types';
import type { Bid, CallAction, Face } from './rules';

const T_HELLO = 'pd:hello';
const T_STATE = 'pd:state';
const T_DICE = 'pd:dice';
const T_REVEAL = 'pd:reveal';
const T_BID = 'pd:bid';
const T_CALL = 'pd:call';
const T_REJECT = 'pd:reject';
const T_END = 'pd:end';

export interface PublicPlayer {
  peerId: string;
  nickname: string;
  /** 남은 주사위 **개수**. 눈은 공개 전까지 아무에게도 안 보낸다 */
  diceCount: number;
  /** 0개가 되어 탈락 */
  out: boolean;
}

export interface PublicState {
  players: PublicPlayer[];
  /** 지금 차례 */
  turnPeerId: string;
  /** 현재 베팅. 라운드 첫 차례면 null */
  bid: Bid | null;
  /** 현재 베팅을 한 사람 */
  bidderPeerId: string | null;
  /** 공용 더미에 쌓인 주사위 수 — 칼사로 가져갈 수 있는 양 */
  pool: number;
  /** 이 차례가 끝나는 시각 (Date.now 기준) */
  turnEndsAt: number;
  round: number;
}

export interface RevealPayload {
  /** 전원 주사위. **공개 순간에만** 존재한다 */
  dice: { peerId: string; faces: Face[] }[];
  bid: Bid;
  bidderPeerId: string;
  callerPeerId: string;
  action: CallAction;
  actual: number;
  loserPeerId: string | null;
  gainerPeerId: string | null;
}

// ── 게스트 → 호스트 ──

export const encodeHello = (from: string): GameMessage => ({ type: T_HELLO, payload: { from } });
export function decodeHello(msg: GameMessage): { from: string } | null {
  if (msg.type !== T_HELLO) return null;
  const p = msg.payload as { from?: unknown };
  return typeof p?.from === 'string' ? { from: p.from } : null;
}

export const encodeBid = (from: string, bid: Bid): GameMessage =>
  ({ type: T_BID, payload: { from, bid } });
export function decodeBid(msg: GameMessage): { from: string; bid: Bid } | null {
  if (msg.type !== T_BID) return null;
  const p = msg.payload as { from?: unknown; bid?: Bid };
  if (typeof p?.from !== 'string' || !p.bid) return null;
  return { from: p.from, bid: p.bid };
}

export const encodeCall = (from: string, action: CallAction): GameMessage =>
  ({ type: T_CALL, payload: { from, action } });
export function decodeCall(msg: GameMessage): { from: string; action: CallAction } | null {
  if (msg.type !== T_CALL) return null;
  const p = msg.payload as { from?: unknown; action?: unknown };
  if (typeof p?.from !== 'string') return null;
  if (p.action !== 'dudo' && p.action !== 'calza') return null;
  return { from: p.from, action: p.action };
}

// ── 호스트 → 게스트 ──

export const encodeState = (state: PublicState): GameMessage => ({ type: T_STATE, payload: state });
export function decodeState(msg: GameMessage): PublicState | null {
  if (msg.type !== T_STATE) return null;
  const p = msg.payload as PublicState | null;
  return p && typeof p === 'object' && Array.isArray(p.players) ? p : null;
}

/** ⚠️ 반드시 `{ target }` 을 붙여 1:1 로만 보낸다. 브로드캐스트하면 게임이 끝난다 */
export const encodeDice = (faces: Face[]): GameMessage => ({ type: T_DICE, payload: { faces } });
export function decodeDice(msg: GameMessage): Face[] | null {
  if (msg.type !== T_DICE) return null;
  const p = msg.payload as { faces?: unknown };
  return Array.isArray(p?.faces) ? (p.faces as Face[]) : null;
}

export const encodeReveal = (r: RevealPayload): GameMessage => ({ type: T_REVEAL, payload: r });
export function decodeReveal(msg: GameMessage): RevealPayload | null {
  if (msg.type !== T_REVEAL) return null;
  const p = msg.payload as RevealPayload | null;
  return p && typeof p === 'object' && Array.isArray(p.dice) ? p : null;
}

export const encodeReject = (reason: string): GameMessage =>
  ({ type: T_REJECT, payload: { reason } });
export function decodeReject(msg: GameMessage): string | null {
  if (msg.type !== T_REJECT) return null;
  const p = msg.payload as { reason?: unknown };
  return typeof p?.reason === 'string' ? p.reason : null;
}

export const encodeEnd = (r: GameResult): GameMessage => ({ type: T_END, payload: r });
export function decodeEnd(msg: GameMessage): GameResult | null {
  if (msg.type !== T_END) return null;
  const p = msg.payload as GameResult | null;
  return p && typeof p === 'object' && 'summary' in p ? p : null;
}
