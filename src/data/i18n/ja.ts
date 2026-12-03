/**
 * 일본어 사전 — 한국어 원문 → 일본어.
 *
 * 내용은 `ja.json` 에 있다. .ts 가 아니라 .json 인 건 `tools/i18n.mjs` 가
 * 읽고 다시 쓰기 위해서다 (미번역 칸을 자동으로 만들어 준다).
 * 값이 빈 문자열이면 아직 번역 안 한 것 — 화면엔 한국어가 그대로 나온다.
 *
 * 이 파일은 일본어로 볼 때만 받아간다 (core/i18n.ts 의 동적 import).
 * 한국어로 쓰는 사람은 사전을 아예 내려받지 않는다.
 */
import ja from './ja.json';

export const JA: Record<string, string> = ja;
