/**
 * 손가락으로 쓰는 좁은 화면(폰)인가.
 * ⚠️ theme.css 맨 아래 "폰" 미디어 쿼리와 조건이 같아야 한다 — 하나를 바꾸면 같이 바꿀 것.
 */
export function isPhone(): boolean {
  return window.matchMedia('(pointer: coarse) and (max-width: 1000px)').matches;
}
