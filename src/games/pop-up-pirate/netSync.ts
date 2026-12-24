/**
 * 통아저씨 네트워크 프로토콜
 *
 * 게스트 → 호스트   pp:hello / pp:stab
 * 호스트 → 게스트   pp:state / pp:pop / pp:spy / pp:end
 *
 * 게스트는 **의도만** 보낸다. 어느 칸이 당첨인지, 누가 터뜨렸는지는 전부 호스트가 정한다.
 * GameMessage 에 보낸 사람 필드가 없어서 게스트 → 호스트 메시지는 `from` 을 직접 싣는다.
 *
 * ⚠️ **당첨 칸은 `PublicState` 에 없다. 그게 이 파일의 전부다.**
 *    화면에 안 그려도 메시지에 실리면 개발자도구로 보인다. 그러면 게임이 끝난다.
 *    당첨 칸이 나가는 건 터진 뒤의 `pp:pop` 과, 관전자에게 1:1 로 보내는 `pp:spy` 뿐이다.
 */

import type { GameMessage, GameResult } from '../types';

const T_HELLO = 'pp:hello';
const T_STAB = 'pp:stab';
const T_STATE = 'pp:state';
const T_POP = 'pp:pop';
const T_SPY = 'pp:spy';
const T_END = 'pp:end';

export interface PublicPlayer {
  peerId: string;
  nickname: string;
  /** 좌석 색. 꽂은 칼을 누가 꽂았는지 구분한다 */
  color: string;
  /** 중간에 나간 사람 */
  gone: boolean;
}

export interface PublicState {
  players: PublicPlayer[];
  /** 꽂힌 칼. slot 은 0~23 */
  swords: { slot: number; by: string }[];
  turnPeerId: string;
  /** 이 차례가 끝나는 시각 (**내 기기** Date.now 기준. 전선에는 남은 시간으로 바꿔 싣는다) */
  turnEndsAt: number;
  /** 터진 뒤에는 입력을 막는다 */
  over: boolean;
}

export interface PopPayload {
  /** 터진 칸. **여기서 처음 공개된다** */
  slot: number;
  /** 터뜨린 사람 */
  byPeerId: string;
  byNickname: string;
}

// ── 게스트 → 호스트 ──

export const encodeHello = (from: string): GameMessage => ({ type: T_HELLO, payload: { from } });
export function decodeHello(msg: GameMessage): { from: string } | null {
  if (msg.type !== T_HELLO) return null;
  const p = msg.payload as { from?: unknown };
  return typeof p?.from === 'string' ? { from: p.from } : null;
}

export const encodeStab = (from: string, slot: number): GameMessage =>
  ({ type: T_STAB, payload: { from, slot } });
export function decodeStab(msg: GameMessage): { from: string; slot: number } | null {
  if (msg.type !== T_STAB) return null;
  const p = msg.payload as { from?: unknown; slot?: unknown };
  if (typeof p?.from !== 'string' || typeof p?.slot !== 'number') return null;
  return { from: p.from, slot: p.slot };
}

// ── 호스트 → 게스트 ──

/** 시각 대신 남은 시간을 보낸다 — 기기마다 시계가 달라 시각을 그대로 보내면 초읽기가 어긋난다 */
export const encodeState = ({ turnEndsAt, ...rest }: PublicState): GameMessage =>
  ({ type: T_STATE, payload: { ...rest, turnLeftMs: turnEndsAt - Date.now() } });
export function decodeState(msg: GameMessage): PublicState | null {
  if (msg.type !== T_STATE) return null;
  const p = msg.payload as (Omit<PublicState, 'turnEndsAt'> & { turnLeftMs: number }) | null;
  if (!p || typeof p !== 'object' || !Array.isArray(p.players)) return null;
  const { turnLeftMs, ...rest } = p;
  return { ...rest, turnEndsAt: Date.now() + turnLeftMs };
}

export const encodePop = (p: PopPayload): GameMessage => ({ type: T_POP, payload: p });
export function decodePop(msg: GameMessage): PopPayload | null {
  if (msg.type !== T_POP) return null;
  const p = msg.payload as PopPayload | null;
  return p && typeof p === 'object' && typeof p.slot === 'number' ? p : null;
}

/** ⚠️ 반드시 `{ target }` 을 붙여 **관전자에게만** 보낸다. 플레이어가 받으면 게임이 끝난다 */
export const encodeSpy = (slot: number): GameMessage => ({ type: T_SPY, payload: { slot } });
export function decodeSpy(msg: GameMessage): number | null {
  if (msg.type !== T_SPY) return null;
  const p = msg.payload as { slot?: unknown };
  return typeof p?.slot === 'number' ? p.slot : null;
}

export const encodeEnd = (r: GameResult): GameMessage => ({ type: T_END, payload: r });
export function decodeEnd(msg: GameMessage): GameResult | null {
  if (msg.type !== T_END) return null;
  const p = msg.payload as GameResult | null;
  return p && typeof p === 'object' && 'summary' in p ? p : null;
}
