/**
 * 양세찬 게임 네트워크 프로토콜
 *
 * 클라 → 호스트:  cn:hello / cn:ask(질문) / cn:ans(대답) / cn:guess(정답 말하기) / cn:pass(넘기기)
 * 호스트 → 클라:  cn:sync(진행 상황) / cn:end
 *
 * 질문·대답도 호스트를 거친다. 서로 직접 보내면 star 토폴로지라 전달이 안 되기도 하고,
 * 무엇보다 **모두가 같은 순서로 같은 대화를 봐야** 한다 (누가 뭘 물었는지가 게임의 전부라서).
 *
 * ⚠️ sync 는 **사람마다 다르게** 보낸다. 받는 사람 자기 단어만 빈 문자열로 지워서 보낸다.
 *    전원에게 같은 걸 뿌리면 개발자도구로 자기 단어를 볼 수 있어서 게임이 성립하지 않는다.
 *    (다른 게임들은 조작 방지를 신경 쓰지 않지만, 여기선 자기 단어를 모르는 게 게임 전부다.)
 */

import type { GameMessage, GameResult } from '../types';
import type { Round, PlayerState } from './rules';
import { isPhrase } from '../../core/i18n';
import type { Phrase } from '../../core/i18n';

const T_HELLO = 'cn:hello';
const T_SYNC = 'cn:sync';
const T_ASK = 'cn:ask';
const T_ANS = 'cn:ans';
const T_GUESS = 'cn:guess';
const T_PASS = 'cn:pass';
const T_END = 'cn:end';

/**
 * 한 차례의 진행 단계.
 *   ask     차례인 사람이 질문을 쓰는 중
 *   answer  나머지가 각자 한 번씩 대답하는 중 (전원 끝나거나 시간이 다 되면 다음)
 *   decide  질문자가 정답을 말할지 넘길지 고르는 중
 *   over    끝
 */
export type CnPhase = 'ask' | 'answer' | 'decide' | 'over';

export interface SyncPayload {
  players: PlayerState[];
  /** 지금 차례인 사람(= 질문권을 가진 사람). 전원이 맞혔으면 null */
  turnPeerId: string | null;
  /** 주제 이름 (전원 공개). '랜덤' 으로 시작했어도 여기엔 확정된 주제가 담긴다 */
  theme: string;
  phase: CnPhase;
  /**
   * 바퀴 기록. 사람별 기둥은 이걸로 그린다.
   *
   * `fullRounds` 가 true 면 **전부**(받는 쪽이 통째로 교체), false 면 **바뀐 것만**
   * (받는 쪽이 no 를 키로 합친다). 평소 sync 는 마지막 한 칸만 담는다 —
   * 9명이면 전부 싣는 것만으로 한 번에 수십 KB 가 나가고, 그걸 사람 수만큼 뿌린다.
   */
  rounds: Round[];
  /** 위 rounds 가 전체인가 (합류·재접속 때만 true) */
  fullRounds: boolean;
  /** 대답 제한 시간이 끝나는 시각(Date.now 기준). 0 이면 무제한 */
  answerDeadline: number;
  /** 한 줄 소식 (정답·퇴장 같은 알림) */
  news: Phrase;
}

export function encodeHello(peerId: string): GameMessage {
  return { type: T_HELLO, payload: { peerId } };
}
export function decodeHello(msg: GameMessage): { peerId: string } | null {
  if (msg.type !== T_HELLO) return null;
  const p = msg.payload as { peerId?: unknown } | null;
  return p && typeof p.peerId === 'string' ? { peerId: p.peerId } : null;
}

export function encodeSync(p: SyncPayload): GameMessage {
  return { type: T_SYNC, payload: p };
}
export function decodeSync(msg: GameMessage): SyncPayload | null {
  if (msg.type !== T_SYNC) return null;
  const p = msg.payload as Partial<SyncPayload> | null;
  if (!p || !Array.isArray(p.players)) return null;
  return {
    players: p.players as PlayerState[],
    turnPeerId: typeof p.turnPeerId === 'string' ? p.turnPeerId : null,
    theme: typeof p.theme === 'string' ? p.theme : '',
    phase: (['ask', 'answer', 'decide', 'over'] as const).includes(p.phase as CnPhase)
      ? (p.phase as CnPhase) : 'ask',
    rounds: Array.isArray(p.rounds) ? (p.rounds as Round[]) : [],
    // 모양이 틀어진 값이 오면 '전체'로 쳐서 통째로 덮는 쪽이 안전하다 —
    // 부분으로 오해하면 없는 기록을 영영 못 메운다
    fullRounds: p.fullRounds !== false,
    answerDeadline: typeof p.answerDeadline === 'number' ? p.answerDeadline : 0,
    news: isPhrase(p.news) ? p.news : '',
  };
}

/** 질문과 대답은 모양이 같아서 인코더를 공유한다 */
function encodeSay(type: string, from: string, text: string): GameMessage {
  return { type, payload: { from, text } };
}
function decodeSay(msg: GameMessage, type: string): { from: string; text: string } | null {
  if (msg.type !== type) return null;
  const p = msg.payload as Record<string, unknown> | null;
  if (!p || typeof p['from'] !== 'string' || typeof p['text'] !== 'string') return null;
  return { from: p['from'] as string, text: p['text'] as string };
}

export function encodeAsk(from: string, text: string): GameMessage {
  return encodeSay(T_ASK, from, text);
}
export function decodeAsk(msg: GameMessage): { from: string; text: string } | null {
  return decodeSay(msg, T_ASK);
}

export function encodeAnswer(from: string, text: string): GameMessage {
  return encodeSay(T_ANS, from, text);
}
export function decodeAnswer(msg: GameMessage): { from: string; text: string } | null {
  return decodeSay(msg, T_ANS);
}

export function encodeGuess(from: string, word: string): GameMessage {
  return { type: T_GUESS, payload: { from, word } };
}
export function decodeGuess(msg: GameMessage): { from: string; word: string } | null {
  if (msg.type !== T_GUESS) return null;
  const p = msg.payload as Record<string, unknown> | null;
  if (!p || typeof p['from'] !== 'string' || typeof p['word'] !== 'string') return null;
  return { from: p['from'] as string, word: p['word'] as string };
}

export function encodePass(from: string): GameMessage {
  return { type: T_PASS, payload: { from } };
}
export function decodePass(msg: GameMessage): { from: string } | null {
  if (msg.type !== T_PASS) return null;
  const p = msg.payload as { from?: unknown } | null;
  return p && typeof p.from === 'string' ? { from: p.from } : null;
}

export function encodeEnd(result: GameResult): GameMessage {
  return { type: T_END, payload: result };
}
export function decodeEnd(msg: GameMessage): GameResult | null {
  if (msg.type !== T_END) return null;
  const p = msg.payload as Partial<GameResult> | null;
  if (!p) return null;
  const w = p.winner;
  if (w !== 'me' && w !== 'opponent' && w !== null) return null;
  return { winner: w, summary: (p.summary ?? {}) as Record<string, unknown> };
}
