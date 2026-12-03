/**
 * 아주 얇은 다국어 레이어.
 *
 * **키는 한국어 원문 자체다.** `t('방 만들기')` 로 쓰면 일본어 사전에서 찾아보고,
 * 없으면 원문을 그대로 돌려준다. 키 이름을 따로 짓지 않는 데엔 이유가 있다 —
 * 게임이 29개라 번역할 문구가 2천 개쯤 되는데 `lobby.createRoom` 같은 이름을
 * 하나하나 붙이면 작업이 끝나지 않고 코드도 읽기 어려워진다. 원문을 키로 두면
 * 코드만 봐도 무슨 말인지 바로 보이고, **번역이 빠져도 한국어로 나올 뿐 안 깨진다.**
 * 그래서 게임을 한 번에 다 번역하지 않고 하나씩 옮겨갈 수 있다.
 *
 * 대신 원문을 고치면 그 줄의 번역이 끊긴다. `node tools/i18n.mjs` 로 사전에 없는
 * 문구를 뽑아볼 수 있게 해뒀으니, 문구를 손봤으면 한 번 돌려볼 것.
 *
 * 값 끼워넣기는 `{0}`, `{1}` 로 한다. 어순이 언어마다 달라서 자리를 번호로
 * 잡아야 번역문에서 순서를 바꿀 수 있다.
 *   t('{0} 님이 {1}장 냈어요', nick, n)  →  '{0}さんが{1}枚出しました'
 */

export type Lang = 'ko' | 'ja';

export const LANGS: Lang[] = ['ko', 'ja'];
export const LANG_LABEL: Record<Lang, string> = { ko: '한국어', ja: '日本語' };
/** 게임 카드의 언어 칩에 쓰는 두 글자. 카드가 좁아서 이름은 안 들어간다 */
export const LANG_CODE: Record<Lang, string> = { ko: 'KO', ja: 'JP' };

const KEY = 'hoax:lang';

let current: Lang = 'ko';
let dict: Record<string, string> | null = null;
/** 일본어 사전 원본. 보는 언어와 상관없이 들고 있다 (answerForms 가 쓴다) */
let jaDict: Record<string, string> | null = null;

function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'ko' || saved === 'ja') return saved;
  } catch {
    /* 사생활 보호 모드 — 못 읽으면 브라우저 언어로 간다 */
  }
  // 처음 온 사람은 브라우저 언어대로. 일본 친구가 아무것도 안 눌러도 일본어로 뜬다
  const nav = typeof navigator !== 'undefined' ? navigator.language : '';
  return nav.toLowerCase().startsWith('ja') ? 'ja' : 'ko';
}

export function getLang(): Lang {
  return current;
}

/**
 * 부팅 때 딱 한 번. 첫 화면을 그리기 **전에** 끝나야 한다 —
 * 사전이 늦게 오면 한국어로 한 번 그렸다가 바뀌는 게 보인다.
 *
 * 사전은 **언어와 상관없이** 받아둔다. 한국어로 보는 사람에게도 필요한 이유는
 * `answerForms` 때문이다 — 그림 퀴즈처럼 정답을 쳐서 맞히는 게임에서,
 * 한국어로 보는 방장이 일본어로 보는 친구의 답을 판정해야 한다.
 */
export async function initI18n(): Promise<void> {
  current = detect();
  try {
    jaDict = (await import('../data/i18n/ja')).JA;
  } catch {
    // 사전을 못 받아도 한국어로는 멀쩡히 돌아간다. 화면이 안 뜨는 것보단 낫다
    jaDict = null;
  }
  dict = current === 'ja' ? jaDict : null;
  document.documentElement.lang = current;
}

/**
 * 정답으로 받아줄 표기들 — 한국어 원문과 일본어 번역.
 *
 * 제시어는 보는 사람 언어로 뜨는데 판정은 한 곳(호스트)에서 한다. 둘의 언어가
 * 다르면 아무리 제대로 쳐도 영영 못 맞히게 되므로, 양쪽 표기를 다 받아준다.
 * 방 안에 한국어와 일본어가 섞여 있어도 각자 자기 화면에 보이는 대로 치면 된다.
 */
export function answerForms(ko: string): string[] {
  const ja = jaDict ? jaDict[ko] : '';
  return ja && ja !== ko ? [ko, ja] : [ko];
}

/**
 * 언어를 바꾸고 화면을 새로 불러온다.
 *
 * 살아 있는 화면을 통째로 다시 그리는 길은 일부러 안 만들었다. 게임 29개가
 * 각자 DOM/Canvas 를 들고 있어서 다시 그리기를 지원하려면 게임마다 손을 봐야 하고,
 * 그러면 어딘가는 반드시 옛 언어가 남는다. 새로 불러오면 그런 구멍이 없다.
 */
export function setLang(next: Lang): void {
  if (next === current) return;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* 못 저장하면 새로고침 후 원래 언어로 돌아간다 — 막을 방법이 없으니 그냥 둔다 */
  }
  location.reload();
}

/**
 * 번역. 사전에 없으면 원문 그대로.
 *
 * 빈 문자열도 원문으로 되돌린다(`||`). 번역 도구가 아직 안 채운 칸을 `''` 로
 * 만들어두기 때문에, 그걸 그대로 쓰면 화면에서 글자가 사라진다.
 */
export function t(ko: string, ...args: Array<string | number>): string {
  const s = (dict && dict[ko]) || ko;
  if (args.length === 0) return s;
  return s.replace(/\{(\d+)\}/g, (whole, i: string) => {
    const v = args[Number(i)];
    return v === undefined ? whole : String(v);
  });
}

/**
 * 전선에 싣는 문구.
 *
 * 호스트가 `t()` 로 **완성한 문장**을 그대로 보내면, 한국어로 보는 친구 화면에도
 * 호스트 언어가 그대로 뜬다. 그래서 문장을 만들지 말고 **원문 키와 값만** 싣고,
 * 번역은 받는 쪽에서 각자 한다.
 *
 *   보내는 쪽:  this.news = ['{0} 님이 {1}장 냈어요', nick, 3]
 *   받는 쪽:    tp(s.news)
 *
 * 값 중에도 번역해야 하는 게 있다(팀 이름·제시어 같은 것). 그건 **배열로 감싸면**
 * 받는 쪽에서 한 번 더 푼다. 값 자리에 Phrase 를 통째로 넣어도 되니 문장을 겹쳐
 * 쓸 수도 있다.
 *
 *   ['{0} 팀 힌트: {1}', ['빨강'], word]   →   赤 チームのヒント: …
 *   ['{0}  ·  {1}', 앞소식, ['{0}라운드', 3]]
 *
 * 인자가 없으면 그냥 문자열이어도 된다. 기존 코드가 거의 그대로 산다.
 */
export type Arg = string | number | Phrase;
export type Phrase = string | [string, ...Arg[]];

/** Phrase 를 지금 보는 언어로 푼다. 빈 값은 빈 문자열 */
export function tp(p: Phrase | null | undefined): string {
  if (!p) return '';
  if (typeof p === 'string') return t(p);
  // 전선에서 온 값이라 모양이 틀어져 있을 수 있다. 화면에 undefined 를 찍느니 빈 칸이 낫다
  if (!Array.isArray(p) || typeof p[0] !== 'string') return '';
  const [key, ...args] = p;
  return t(key, ...args.map((a) => (typeof a === 'object' ? tp(a) : a)));
}

/**
 * 남이 보낸 값이 Phrase 인지 확인. netSync 의 경계 검증용 —
 * 전선으로 들어온 건 믿지 않는다.
 */
export function isPhrase(v: unknown, depth = 0): v is Phrase {
  if (typeof v === 'string') return true;
  // 깊이 제한 — 남이 보낸 값이라 끝없이 중첩된 배열이 올 수도 있다
  if (depth > 4) return false;
  if (!Array.isArray(v) || typeof v[0] !== 'string') return false;
  return v.slice(1).every(
    (a) => typeof a === 'number' || isPhrase(a, depth + 1),
  );
}
