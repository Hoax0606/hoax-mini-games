/**
 * 클루 순수 로직 — 네트워크도 DOM 도 모른다.
 *
 * 판(GameState)은 고치지 않고 매번 새로 만들어 돌려준다. 거부된 행동은 null 이다.
 *
 * 카드도 말의 위치도 숫자 하나로 다룬다. 그대로 메시지에 실을 수 있고 비교도 쉽다.
 *   카드  0~5 인물 · 6~11 도구 · 12~20 장소
 *   Spot  0~8 방 · 9 이상 복도 칸 (cellAt 참고)
 */

export const TURN_MS = 60_000;
export const REFUTE_MS = 20_000;

export const SUSPECT_COUNT = 6;
const TOOL_COUNT = 6;
export const ROOM_COUNT = 9;
const FIRST_ROOM = SUSPECT_COUNT + TOOL_COUNT;
export const CARD_COUNT = FIRST_ROOM + ROOM_COUNT;

export type CardKind = 'suspect' | 'tool' | 'room';
/** 카드가 아닌 값이면 null. 남이 보낸 숫자를 거르는 데도 쓴다 */
export function kindOf(card: number): CardKind | null {
  if (!Number.isInteger(card) || card < 0 || card >= CARD_COUNT) return null;
  return card < SUSPECT_COUNT ? 'suspect' : card < FIRST_ROOM ? 'tool' : 'room';
}
export const roomCard = (room: number): number => FIRST_ROOM + room;

// ── 판 ──

/**
 * 숫자는 방 번호, `.` 은 복도, `+` 는 문 앞 칸.
 * 문 앞 칸은 방 하나에만 붙어 있어서, 어느 방의 문인지 따로 적지 않아도 된다.
 */
export const MAP: readonly string[] = [
  '.........................',
  '............+............',
  '..00000..1111111..22222..',
  '..00000+.1111111.+22222..',
  '..00000..1111111..22222..',
  '..00000..1111111..22222..',
  '....+.......+.......+....',
  '............+............',
  '..33333..4444444..55555..',
  '..33333..4444444..55555..',
  '..33333++4444444++55555..',
  '..33333..4444444..55555..',
  '..33333..4444444..55555..',
  '..33333..4444444..55555..',
  '............+.......+....',
  '....+.......+.......+....',
  '..66666..7777777..88888..',
  '..66666+.7777777.+88888..',
  '..66666.+7777777.+88888..',
  '..66666..7777777..88888..',
  '.........................',
  '.........................',
];
export const MAP_W = 25;

/** 옆방이 멀어서 주사위로 가기 힘든 거실(2) · 욕실(6)과, 대각선 끝의 주방(0) · 차고(8)를 잇는다 */
export const PASSAGES: Readonly<Record<number, number>> = { 0: 8, 8: 0, 2: 6, 6: 2 };

export type Spot = number;
export const cellAt = (x: number, y: number): Spot => ROOM_COUNT + y * MAP_W + x;
export const cellXY = (spot: Spot): { x: number; y: number } => ({
  x: (spot - ROOM_COUNT) % MAP_W, y: Math.floor((spot - ROOM_COUNT) / MAP_W),
});

/** 인물 카드 순서대로 말이 출발하는 칸 */
const STARTS: readonly Spot[] = [
  cellAt(4, 0), cellAt(20, 0), cellAt(24, 10), cellAt(20, 21), cellAt(4, 21), cellAt(0, 10),
];

/** 한 칸에 갈 수 있는 곳들. 방 안과 문 앞 칸 사이도 한 칸으로 친다 */
const NEXT: ReadonlyMap<Spot, readonly Spot[]> = (() => {
  const next = new Map<Spot, Spot[]>();
  for (let room = 0; room < ROOM_COUNT; room += 1) next.set(room, []);
  const isRoom = (ch: string): boolean => ch !== '.' && ch !== '+';

  MAP.forEach((line, y) => [...line].forEach((ch, x) => {
    if (isRoom(ch)) return;
    const here = cellAt(x, y);
    const around: Spot[] = [];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const to = MAP[y + dy]?.[x + dx];
      if (to === undefined) continue;
      if (!isRoom(to)) around.push(cellAt(x + dx, y + dy));
      else if (ch === '+') {
        around.push(Number(to));
        next.get(Number(to))!.push(here);
      }
    }
    next.set(here, around);
  }));
  return next;
})();

/** from 에서 각 자리까지의 칸 수. 방에 들어가면 거기서 멈추니 방을 뚫고 지나가지 않는다 */
function distances(from: Spot): Map<Spot, number> {
  const dist = new Map<Spot, number>([[from, 0]]);
  const queue = [from];
  for (const at of queue) { // 도는 중에 뒤에 붙인 것까지 이어서 돈다
    if (at < ROOM_COUNT && at !== from) continue;
    for (const to of NEXT.get(at) ?? []) {
      if (dist.has(to)) continue;
      dist.set(to, dist.get(at)! + 1);
      queue.push(to);
    }
  }
  return dist;
}

// ── 상태 ──

/** [인물, 도구, 장소] */
export type Triple = readonly [number, number, number];

export interface Seat {
  peerId: string;
  /** 이 사람의 말 (인물 카드 번호와 같다) */
  suspect: number;
  hand: readonly number[];
  /** 'wrong' = 고발에 실패. 카드는 계속 보여준다. 'left' = 나감. 카드가 모두에게 공개된다 */
  out: 'wrong' | 'left' | null;
  /** 남의 추리로 지금 방에 불려 왔다. 다음 차례에 움직이지 않고 추리할 수 있다 */
  summoned: boolean;
}

export interface SuggestLog {
  kind: 'suggest';
  by: string;
  cards: Triple;
  /** 세 장 다 없다고 넘긴 사람들 */
  passed: readonly string[];
  shownBy: string | null;
  /** 보여준 카드. 비밀이라 보낼 때 가린다 */
  card: number | null;
  /** 'cancelled' = 기다리던 사람이 나감. 'none'(아무도 없음)과 섞이면 엉뚱한 단서가 된다 */
  state: 'asking' | 'shown' | 'none' | 'cancelled';
}
export interface AccuseLog {
  kind: 'accuse';
  by: string;
  cards: Triple;
  ok: boolean;
}
export type LogEntry = SuggestLog | AccuseLog;

export interface GameState {
  /** 자리 순서 그대로. 나가도 빼지 않는다 — 빼면 다음 차례 계산이 어긋난다 */
  seats: readonly Seat[];
  /** 인물별 말의 위치. 주인 없는 말도 판에 있다 */
  pawns: readonly Spot[];
  answer: Triple;
  turn: string;
  /** move 굴리기 전 · walk 굴린 뒤 갈 곳 고르기 · act 움직인 뒤 · refute 반박을 기다림 */
  step: 'move' | 'walk' | 'act' | 'refute' | 'over';
  dice: readonly [number, number] | null;
  canSuggest: boolean;
  log: readonly LogEntry[];
  winner: string | null;
}

export type Action =
  | { type: 'roll' }
  | { type: 'passage' }
  | { type: 'stay' }
  | { type: 'go'; to: Spot }
  | { type: 'suggest'; suspect: number; tool: number }
  | { type: 'show'; card: number }
  | { type: 'accuse'; cards: Triple }
  | { type: 'end' };

/** 0 이상 1 미만. 테스트에서 결과를 정하려고 바꿔 끼운다 */
type Rand = () => number;

const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

function shuffle(xs: readonly number[], rand: Rand): number[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export function newGame(peerIds: readonly string[], starter: string, rand: Rand = Math.random): GameState {
  const deck = shuffle(upTo(CARD_COUNT), rand);
  const draw = (kind: CardKind): number => deck.splice(deck.findIndex((c) => kindOf(c) === kind), 1)[0]!;
  const answer: Triple = [draw('suspect'), draw('tool'), draw('room')];

  const n = peerIds.length;
  const first = peerIds.indexOf(starter);
  const hands: number[][] = peerIds.map(() => []);
  // 맨 나중에 하는 사람부터 거꾸로 돌린다. 장수가 안 맞을 때 늦게 하는 쪽이 단서를 더 갖는다
  deck.forEach((card, i) => hands[(first + n - 1 - (i % n)) % n]!.push(card));

  const suspects = shuffle(upTo(SUSPECT_COUNT), rand);
  // 인원 제한(3~6명)은 방 설정에서 막는다. 여기서는 혼자 남으면 바로 끝나게만 한다
  return checkLast({
    seats: peerIds.map((peerId, i) => ({
      peerId, suspect: suspects[i]!, hand: hands[i]!.sort((a, b) => a - b), out: null, summoned: false,
    })),
    pawns: STARTS, answer, turn: starter, step: 'move', dice: null, canSuggest: false, log: [], winner: null,
  });
}

// ── 조회 ──

const seatOf = (s: GameState, peerId: string): Seat => s.seats.find((x) => x.peerId === peerId)!;

/** 이동을 따지는 데 필요한 것만. 화면은 손패가 가려진 판을 들고 있어서 GameState 를 통째로 못 준다 */
export type BoardState = Pick<GameState, 'pawns' | 'turn' | 'step' | 'dice'>
  & { seats: readonly Pick<Seat, 'peerId' | 'suspect'>[] };

/** 지금 차례인 사람의 말이 있는 곳 */
export const spotOf = (s: BoardState): Spot => s.pawns[s.seats.find((x) => x.peerId === s.turn)!.suspect]!;

/** 지금 반박을 기다리는 추리 */
function pending(s: Pick<GameState, 'step' | 'log'>): SuggestLog | null {
  const last = s.log.at(-1);
  return s.step === 'refute' && last?.kind === 'suggest' ? last : null;
}

/** 지금 모두가 기다리는 사람. 반박 중이면 카드를 보여줄 사람이고, 아니면 차례인 사람이다 */
export const waitingOn = (s: Pick<GameState, 'step' | 'log' | 'turn'>): string => pending(s)?.shownBy ?? s.turn;

/** 굴린 뒤 갈 수 있는 곳과 칸 수. 남의 말이 선 복도 칸은 지나갈 수만 있다 */
export function walkable(s: BoardState): Map<Spot, number> {
  if (s.step !== 'walk' || !s.dice) return new Map();
  const from = spotOf(s);
  const max = s.dice[0] + s.dice[1];
  return new Map([...distances(from)].filter(([to, d]) =>
    to !== from && d <= max && (to < ROOM_COUNT || !s.pawns.includes(to))));
}

/** 누른 곳으로 갈 때 실제로 멈출 자리. 멀면 그쪽으로 갈 수 있는 만큼 간다. 갈 수 없는 곳이면 null */
export function walkTo(s: BoardState, to: Spot): Spot | null {
  if (!NEXT.has(to) || to === spotOf(s)) return null;
  const options = walkable(s);
  if (options.has(to)) return to;
  // 가는 길에 있는 다른 방으로 들어가 버리면 안 되니 복도 칸만 본다
  const cells = [...options.keys()].filter((c) => c >= ROOM_COUNT);
  if (cells.length === 0) return null;
  const left = distances(to);
  return cells.reduce((a, b) => (left.get(b)! < left.get(a)! ? b : a));
}

/** 지금 반박할 사람이 보여줄 수 있는 카드 */
export function showable(s: GameState): number[] {
  const ask = pending(s);
  return ask?.shownBy ? seatOf(s, ask.shownBy).hand.filter((c) => ask.cards.includes(c)) : [];
}

// ── 진행 ──

const patchSeat = (s: GameState, peerId: string, patch: Partial<Seat>): GameState =>
  ({ ...s, seats: s.seats.map((x) => (x.peerId === peerId ? { ...x, ...patch } : x)) });
const movePawn = (s: GameState, suspect: number, to: Spot): GameState =>
  ({ ...s, pawns: s.pawns.map((p, i) => (i === suspect ? to : p)) });
/** 마지막 기록(= entry)을 고친다 */
const patchLog = (s: GameState, entry: SuggestLog, patch: Partial<SuggestLog>): GameState =>
  ({ ...s, log: [...s.log.slice(0, -1), { ...entry, ...patch }] });

/** peerId 다음 자리부터 한 바퀴. 자기 자신은 빠진다 */
function after(s: GameState, peerId: string): Seat[] {
  const at = s.seats.findIndex((x) => x.peerId === peerId);
  return [...s.seats.slice(at + 1), ...s.seats.slice(0, at)];
}

/** 고발할 수 있는 사람이 한 명만 남았으면 그 사람이 이긴다 */
function checkLast(s: GameState): GameState {
  const alive = s.seats.filter((x) => !x.out);
  return alive.length === 1 ? { ...s, step: 'over', winner: alive[0]!.peerId } : s;
}

function nextTurn(s: GameState): GameState {
  const next = after(s, s.turn).find((x) => !x.out)?.peerId ?? s.turn;
  // 불려 온 방에서 추리할 기회는 바로 다음 자기 차례 한 번뿐이다
  return { ...patchSeat(s, s.turn, { summoned: false }), turn: next, step: 'move', dice: null, canSuggest: false };
}

/** 차례인 사람의 말을 옮기고 "움직인 뒤" 로 넘어간다 */
const arrive = (s: GameState, to: Spot): GameState =>
  ({ ...movePawn(s, seatOf(s, s.turn).suspect, to), step: 'act', canSuggest: to < ROOM_COUNT });

/** candidates 중 카드를 가진 첫 사람에게 묻는다. 아무도 없으면 추리가 끝난다 */
function ask(s: GameState, entry: SuggestLog, candidates: readonly Seat[]): GameState {
  const passed = [...entry.passed];
  for (const seat of candidates) {
    if (seat.out === 'left') continue; // 카드가 이미 다 공개됐다
    if (seat.hand.some((c) => entry.cards.includes(c))) {
      return patchLog({ ...s, step: 'refute' }, entry, { passed, shownBy: seat.peerId });
    }
    passed.push(seat.peerId);
  }
  // 나간 사람이 카드를 가졌어도 '남은 사람' 중에는 없다. 나간 사람 손패는 이미 공개됐다
  return patchLog({ ...s, step: 'act' }, entry, { passed, shownBy: null, state: 'none' });
}

function suggest(s: GameState, suspect: number, tool: number): GameState | null {
  if (s.step !== 'act' || !s.canSuggest || kindOf(suspect) !== 'suspect' || kindOf(tool) !== 'tool') return null;
  const room = spotOf(s);
  const entry: SuggestLog = {
    kind: 'suggest', by: s.turn, cards: [suspect, tool, roomCard(room)],
    passed: [], shownBy: null, card: null, state: 'asking',
  };
  let next: GameState = { ...movePawn(s, suspect, room), canSuggest: false, log: [...s.log, entry] };
  const owner = s.seats.find((x) => x.suspect === suspect);
  if (owner && s.pawns[suspect] !== room) next = patchSeat(next, owner.peerId, { summoned: true });
  return ask(next, entry, after(next, s.turn));
}

function accuse(s: GameState, cards: Triple): GameState | null {
  if (kindOf(cards[0]) !== 'suspect' || kindOf(cards[1]) !== 'tool' || kindOf(cards[2]) !== 'room') return null;
  const ok = cards.every((c, i) => c === s.answer[i]);
  const told: GameState = { ...s, log: [...s.log, { kind: 'accuse', by: s.turn, cards, ok }] };
  if (ok) return { ...told, step: 'over', winner: s.turn };
  // 더는 안 움직이는 말이 복도 칸을 차지하지 않게 고발한 방으로 치운다
  const moved = movePawn(told, seatOf(s, s.turn).suspect, cards[2] - FIRST_ROOM);
  const out = checkLast(patchSeat(moved, s.turn, { out: 'wrong' }));
  return out.step === 'over' ? out : nextTurn(out);
}

/** 할 수 없는 행동이면 null */
export function act(s: GameState, peerId: string, action: Action, rand: Rand = Math.random): GameState | null {
  if (action.type === 'show') {
    const entry = pending(s);
    if (!entry || entry.shownBy !== peerId || !showable(s).includes(action.card)) return null;
    return patchLog({ ...s, step: 'act' }, entry, { card: action.card, state: 'shown' });
  }
  if (s.turn !== peerId || s.step === 'over' || s.step === 'refute') return null;

  switch (action.type) {
    case 'roll': {
      const die = (): number => 1 + Math.floor(rand() * 6);
      return s.step === 'move' ? { ...s, step: 'walk', dice: [die(), die()] } : null;
    }
    case 'passage': {
      const to = PASSAGES[spotOf(s)];
      return s.step === 'move' && to !== undefined ? arrive(s, to) : null;
    }
    case 'stay':
      return s.step === 'move' && seatOf(s, peerId).summoned ? arrive(s, spotOf(s)) : null;
    case 'go': {
      const to = s.step === 'walk' ? walkTo(s, action.to) : null;
      return to === null ? null : arrive(s, to);
    }
    case 'suggest':
      return suggest(s, action.suspect, action.tool);
    case 'accuse':
      return accuse(s, action.cards);
    case 'end':
      return s.step === 'move' ? null : nextTurn(s);
  }
}

/** 시간이 다 됐을 때. 반박이면 아무거나 보여주고, 차례면 그냥 넘긴다 */
export function timeout(s: GameState, rand: Rand = Math.random): GameState {
  if (s.step === 'over') return s;
  const entry = pending(s);
  if (!entry) return nextTurn(s);
  const cards = showable(s);
  return patchLog({ ...s, step: 'act' }, entry, { card: cards[Math.floor(rand() * cards.length)]!, state: 'shown' });
}

/** 나간 사람 처리. 카드는 손에 그대로 두고, 공개는 보내는 쪽이 out 을 보고 한다 */
export function leave(s: GameState, peerId: string): GameState {
  const seat = s.seats.find((x) => x.peerId === peerId);
  if (!seat || seat.out === 'left' || s.step === 'over') return s;

  const entry = pending(s);
  const cancel = (x: GameState): GameState =>
    (entry ? patchLog(x, entry, { shownBy: null, state: 'cancelled' }) : x);

  const gone = checkLast(patchSeat(s, peerId, { out: 'left' }));
  if (gone.step === 'over') return cancel(gone);
  if (s.turn === peerId) return nextTurn(cancel(gone));
  if (entry?.shownBy !== peerId) return gone;
  // 나간 사람 다음부터 추리한 사람 바로 앞까지만 다시 묻는다
  const rest = after(gone, peerId);
  return ask(gone, entry, rest.slice(0, rest.findIndex((x) => x.peerId === s.turn)));
}
