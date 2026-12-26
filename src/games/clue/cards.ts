/** 카드 이름과 말 색. 게임 화면과 결과 화면이 같이 쓴다 */

import { t } from '../../core/i18n';

/** 카드 번호 순서 그대로다 (rules.ts 참고) */
// 'node tools/i18n.mjs' 가 이 이름들을 빠진 번역으로 잘못 세는데, 실제로는 아래 t() 가 ja.json 에서 찾는다
const NAMES = [
  '요리사', '집사', '정원사', '화가', '탐험가', '피아니스트',
  '포크', '숟가락', '젓가락', '빨대', '국자', '집게',
  '주방', '식당', '거실', '온실', '음악실', '서재', '욕실', '침실', '차고',
];
export const cardName = (card: number): string => t(NAMES[card] ?? '');

/** 인물 카드 번호 순서의 말 색 */
export const PAWN_COLORS: readonly { fill: string; side: string; ink: string }[] = [
  { fill: '#6ed9b3', side: '#2e8a70', ink: '#1d3532' },
  { fill: '#ffd454', side: '#c49a1f', ink: '#1d3532' },
  { fill: '#b89aff', side: '#7a5fc7', ink: '#1d3532' },
  { fill: '#7db2ff', side: '#3f78c9', ink: '#1d3532' },
  { fill: '#ff9f43', side: '#cf7417', ink: '#1d3532' },
  { fill: '#5d7186', side: '#3d4d5e', ink: '#ffffff' },
];
