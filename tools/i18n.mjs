/**
 * 번역 보조 도구 — 의존성 없음, node 내장만 쓴다.
 *
 *   node tools/i18n.mjs          현황 (미번역 / 아직 t() 로 안 감싼 한국어)
 *   node tools/i18n.mjs sync     t() 로 감싼 문구를 사전에 빈 칸으로 추가
 *   node tools/i18n.mjs todo     아직 t() 로 안 감싼 한국어를 파일별로 출력
 *
 * 사전을 .ts 가 아니라 .json 으로 둔 건 이 도구 때문이다. 이 도구가 사전을
 * 그대로 읽고 다시 쓸 수 있어야 손으로 옮겨 적는 일이 없다.
 */

import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const DICT = path.join(SRC, 'data', 'i18n', 'ja.json');

const HANGUL = /[가-힣]/;

/** 소스에서 주석을 뺀 문자열 리터럴만 뽑는다 (한국어 주석이 많아서 정규식만으론 안 된다) */
function literals(src) {
  const out = [];
  let i = 0, line = 1;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i + 1 < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; }
      i += 2; continue;
    }
    if (c === '"' || c === "'") {
      const q = c; let j = i + 1; let buf = '';
      while (j < n && src[j] !== q) {
        if (src[j] === '\\') { buf += src[j] + (src[j + 1] ?? ''); j += 2; continue; }
        if (src[j] === '\n') break;
        buf += src[j]; j++;
      }
      out.push({ line, text: buf, quote: q, at: i });
      i = j + 1; continue;
    }
    if (c === '`') {
      // 템플릿은 **`${}` 바깥의 글자만** 모은다. 안쪽은 식(expression)이라
      // 거기 한국어가 있으면 이미 `${t('...')}` 로 감싼 것이고, 통째로 세면
      // HTML 덩어리 하나가 통째로 "아직 안 감쌈" 으로 잡혀 잔량이 거짓으로 부푼다.
      const start = line; let j = i + 1; let buf = ''; let depth = 0;
      while (j < n) {
        const ch = src[j];
        if (ch === '\\') { if (depth === 0) buf += ch + (src[j + 1] ?? ''); j += 2; continue; }
        if (ch === '`' && depth === 0) break;
        if (ch === '$' && src[j + 1] === '{') { depth++; j += 2; continue; }
        if (ch === '{' && depth > 0) { depth++; j++; continue; }
        if (ch === '}' && depth > 0) { depth--; j++; continue; }
        if (ch === '\n') line++;
        if (depth === 0) buf += ch;
        j++;
      }
      out.push({ line: start, text: buf, quote: '`', at: i });
      i = j + 1; continue;
    }
    i++;
  }
  return out;
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

/**
 * t('...') 로 감싼 문구들.
 *
 * `raw` 는 소스에 적힌 그대로(이스케이프 포함), `text` 는 실제 문자열이다.
 * 둘 다 필요하다 — 사전 키는 실제 문자열이어야 하고, "이미 감쌌나" 를 가릴 때는
 * literals() 가 raw 를 주기 때문에 raw 끼리 맞춰봐야 한다.
 * (안 그러면 \n 이 든 문구가 매번 "아직 안 감쌈" 으로 잡힌다)
 */
function calls(src) {
  const out = [];
  const push = (raw) => {
    const text = raw
      .replace(/\\n/g, '\n').replace(/\\t/g, '\t')
      .replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    out.push({ raw, text });
  };

  const re = /\bt\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1/g;
  let m;
  while ((m = re.exec(src)) !== null) push(m[2]);

  // Phrase — 전선에 싣는 문구는 t() 로 감싸지 않고 ['키', 값…] 모양으로 둔다.
  // 그 첫 칸도 사전 키라서 같이 긁는다 (core/i18n 의 Phrase 주석 참고).
  const reArr = /\[\s*(['"])((?:\\.|(?!\1)[^\\])*)\1\s*[,\]]/g;
  while ((m = reArr.exec(src)) !== null) {
    if (HANGUL.test(m[2])) push(m[2]);
  }

  // 값이 안 끼는 Phrase 는 민낯 문자열로 둔다. 대입하거나 넘기는 자리를 보고 집는다.
  // 이 둘은 문맥만 보고 집는 거라 주석에 적힌 사용 예시까지 긁어온다. 주석은 미리 지운다
  const bare = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
  const reBare = /(?:news|reason|message|text)\s*[:=]\s*(['"])((?:\\.|(?!\1)[^\\])*)\1/g;
  while ((m = reBare.exec(bare)) !== null) {
    if (HANGUL.test(m[2])) push(m[2]);
  }
  const reArg = /\b(?:say|reject|showReject|finishMission)\(\s*(?:[A-Za-z0-9_$.]+\s*,\s*)?(['"])((?:\\.|(?!\1)[^\\])*)\1/g;
  while ((m = reArg.exec(bare)) !== null) {
    if (HANGUL.test(m[2])) push(m[2]);
  }
  return out;
}

/** HTML 주석은 화면에 안 나오니 번역 대상이 아니다 */
function stripHtmlComments(s) {
  return s.replace(/<!--[\s\S]*?-->/g, '');
}

/**
 * 순수 데이터 파일 — 코드가 아니라 **내용**이다.
 *
 * 여기 적힌 한국어는 전부 화면에 그대로 나가는 글이고, 비교값이나 키로 쓰이는 게
 * 하나도 없다. 그래서 t() 로 감싸지 않는다 — 감싸면 모듈을 읽는 순간 번역이
 * 돌아가는데, 그때는 사전이 아직 안 왔을 수도 있다. 대신 **보여주는 쪽**에서
 * t(meta.name) 처럼 씌우고, 사전 키는 여기서 통째로 긁어다 만든다.
 */
const DATA_FILES = new Set([
  'games/registry.ts',
  'data/changelog.ts',
  'games/blue-marble/rules.ts',
  'games/werewolf/rules.ts',
  'games/avalon/rules.ts',
  // 제시어 — 순수 데이터. 보여주는 쪽에서 t() 를 씌우고, 정답 판정은
  // answerForms 가 원문과 번역을 둘 다 받아준다.
  'games/liar-game/words.ts',
  'games/draw-quiz/words.ts',
  'games/story-draw/prompts.ts',
]);

/**
 * 번역 자체가 필요 없는 곳.
 *
 * · 한국어가 규칙인 게임(끝말잇기·폭탄 끝말잇기·꼬들)은 일본어로 보면 목록에서
 *   아예 빠진다. 일본어 화면에 뜰 일이 없으니 옮길 이유도 없다.
 * · 지하철 타자의 한국 역 이름은 **직접 쳐야 하는 글자**라 번역하면 게임이 깨진다.
 *   (일본 노선은 stationsJa.ts 에 따로 있다)
 */
const SKIP = [
  'games/word-chain/',
  'games/bomb-wordchain/',
  'games/kordle/',
  'games/subway-typing/stations.ts',
];

const files = walk(SRC);
const used = new Set();
const todo = new Map(); // file -> [{line, text}]

for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  const rel = path.relative(SRC, f).replace(/\\/g, '/');
  // 사전과 i18n 모듈 자신은 세지 않는다 (주석 속 예시까지 잡힌다)
  if (rel.startsWith('data/i18n/') || rel === 'core/i18n.ts') continue;
  // 테스트는 화면에 안 나간다. describe/it 설명이 전부 미번역으로 잡혀서 묻힌다
  if (rel.endsWith('.test.ts')) continue;
  if (SKIP.some((s) => rel.startsWith(s))) continue;
  if (DATA_FILES.has(rel)) {
    for (const lit of literals(src)) {
      if (lit.quote === '`' || !HANGUL.test(lit.text)) continue;
      // 화면에 안 나가는 값은 빼야 한다. 지하철 노선 옵션의 value 가
      // `kr:1호선|down` 처럼 한국어를 품고 있는데, 이걸 번역하면 방 옵션이
      // 통째로 깨진다 (고른 값이 어느 노선인지 못 찾는다).
      const before = src.slice(Math.max(0, lit.at - 40), lit.at);
      if (/\b(value|when|key|id|gameId|kind|type|date|defaultValue)\s*:\s*$/.test(before)) continue;
      used.add(lit.text);
    }
    continue;
  }
  const found = calls(src);
  const wrapped = new Set();
  for (const c of found) {
    wrapped.add(c.raw);
    wrapped.add(c.text);
    if (HANGUL.test(c.text)) used.add(c.text);
  }
  for (const lit of literals(src)) {
    const text = lit.quote === '`' ? stripHtmlComments(lit.text) : lit.text;
    if (!HANGUL.test(text)) continue;
    if (wrapped.has(lit.text)) continue;      // 이미 t() 안
    if (!todo.has(rel)) todo.set(rel, []);
    todo.get(rel).push({ ...lit, text });
  }
}

const dict = fs.existsSync(DICT) ? JSON.parse(fs.readFileSync(DICT, 'utf8')) : {};
const missing = [...used].filter((k) => !dict[k]);
const stale = Object.keys(dict).filter((k) => !used.has(k));

const cmd = process.argv[2] ?? 'status';

if (cmd === 'sync') {
  const next = {};
  for (const k of [...used].sort()) next[k] = dict[k] ?? '';
  // 아직 t() 로 안 감싼 곳에서 쓰일 수 있으니 **번역된** 건 버리지 않는다.
  // 빈 칸은 버린다 — 쓰이지도 않는데 미번역으로 잡히면 끝이 안 난다.
  for (const k of Object.keys(dict)) if (!(k in next) && dict[k]) next[k] = dict[k];
  fs.writeFileSync(DICT, JSON.stringify(next, null, 2) + '\n', 'utf8');
  console.log(`sync: ${Object.keys(next).length} keys (${missing.length} empty)`);
} else if (cmd === 'todo') {
  const filter = process.argv[3] ?? '';
  const rows = [...todo.entries()]
    .filter(([f]) => f.includes(filter))
    .sort((a, b) => b[1].length - a[1].length);
  for (const [f, list] of rows) {
    console.log(`\n--- ${f} (${list.length})`);
    for (const l of list) console.log(`  ${l.line}: ${l.text.replace(/\s+/g, ' ').slice(0, 100)}`);
  }
} else {
  let left = 0;
  for (const [, list] of todo) left += list.length;
  console.log(`t() 적용됨      : ${used.size}`);
  console.log(`사전 미번역     : ${missing.length}`);
  console.log(`아직 안 감쌈    : ${left} (${todo.size} files)`);
  if (stale.length) console.log(`안 쓰이는 번역  : ${stale.length}`);
  if (missing.length) {
    console.log('\n미번역 (앞 20개)');
    for (const k of missing.slice(0, 20)) console.log('  ' + k.replace(/\s+/g, ' ').slice(0, 90));
  }
  const rows = [...todo.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 20);
  if (rows.length) {
    console.log('\n아직 안 감싼 파일 (상위 20)');
    for (const [f, list] of rows) console.log(`  ${String(list.length).padStart(4)}  ${f}`);
  }
}
