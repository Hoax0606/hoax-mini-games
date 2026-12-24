/** 실격 한 번을 이 기록으로 친다. 빼고 평균 내면 미리 막 눌러도 손해가 없다 */
export const FOUL_MS = 1000;

/** 실격 벌칙까지 넣은 평균(ms). 성공이 하나도 없으면 0 = 기록 없음 */
export function averageMs(results: number[], foulCount: number): number {
  if (results.length === 0) return 0;
  return (results.reduce((a, b) => a + b, 0) + foulCount * FOUL_MS) / (results.length + foulCount);
}
