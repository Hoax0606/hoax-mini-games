/**
 * 메모장에서 저절로 채워지는 칸.
 *
 * 화면이 받은 판(가려진 것)만 보고 매번 새로 계산한다. 따로 저장하지 않으니 재접속해도 그대로다.
 * **직접 보거나 들은 사실만** 적는다. "셋 중 하나는 저 사람 것" 같은 추리는 플레이어 몫이라 대신 해 주지 않는다.
 */

import type { TableView } from './netSync';
import { CARD_COUNT } from './rules';

export type Mark = 'yes' | 'no';
/** "카드번호:사람" */
export type NoteKey = `${number}:${string}`;
export const noteKey = (card: number, peerId: string): NoteKey => `${card}:${peerId}`;

export function autoMarks(view: TableView): Map<NoteKey, Mark> {
  const marks = new Map<NoteKey, Mark>();
  const no = (card: number, peerId: string): void => { marks.set(noteKey(card, peerId), 'no'); };
  const nobody = (card: number): void => { for (const s of view.seats) no(card, s.peerId); };
  /** 카드는 한 장씩뿐이라 누가 가졌는지 알면 나머지 사람은 없는 거다 */
  const yes = (card: number, peerId: string): void => {
    nobody(card);
    marks.set(noteKey(card, peerId), 'yes');
  };

  // 손패가 보이는 사람은 줄을 통째로 안다. 우선 다 "없다" 로 두고 아래에서 가진 것만 바꾼다
  for (const { peerId, hand } of view.seats) {
    if (hand) for (let card = 0; card < CARD_COUNT; card += 1) no(card, peerId);
  }
  for (const card of view.answer ?? []) nobody(card);
  for (const e of view.log) {
    if (e.kind === 'suggest') for (const peerId of e.passed) for (const card of e.cards) no(card, peerId);
  }

  for (const { peerId, hand } of view.seats) for (const card of hand ?? []) yes(card, peerId);
  for (const e of view.log) {
    if (e.kind === 'suggest' && e.card !== null && e.shownBy) yes(e.card, e.shownBy);
  }
  return marks;
}
