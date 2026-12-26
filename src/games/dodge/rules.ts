/**
 * 똥 피하기 — 규칙 / 결정론적 낙하물 생성.
 *
 * 핵심: 낙하물(💩)의 위치·속도는 "시드 + 경과시간 t"의 순수 함수라 프레임레이트와 무관.
 *   - 동일 모드: 호스트가 시드 1개 broadcast → 전원 같은 패턴(공정)
 *   - 랜덤 모드: 각 클라가 자기 시드 → 사람마다 다른 패턴
 * 캐릭터 이동/대시는 각자 로컬(플레이어 입력)이고, 죽음은 "내 캐릭터가 낙하물에 닿은 시각".
 *   낙하물이 전원 동일(동일 모드)이라 순수 실력 승부. 마지막 생존자 승, 순위는 생존시간.
 */

// ── 필드 / 캐릭터 ──
export const FIELD_W = 560;
export const FIELD_H = 480;
export const PLAYER_W = 34;
export const PLAYER_H = 38;
/** 캐릭터 상단 y (바닥에서 살짝 위) */
export const PLAYER_Y = FIELD_H - PLAYER_H - 10;
/** 이동 속도(px/s) — 좌우 홀드 */
export const MOVE_SPEED = 340;

// ── 대시 (좌우 짧은 고속 회피 + 쿨다운) ──
export const DASH_SPEED = 880;
export const DASH_DUR_MS = 160;
export const DASH_CD_MS = 1500;

// ── 낙하물 ──
export const FALLER_SIZE = 30;
/** 충돌 판정 여유(px) — 히트박스를 살짝 줄여 "닿을락 말락"은 안 죽게(재미) */
export const HIT_PADDING = 6;
/** 낙하 속도: base + 경과초 × accel + 지터 (시간 지날수록 빨라짐 — 가속 상향) */
// 낙하속도: 시작을 올리고 가속을 낮춰 40초 지점(≈515)은 예전(≈510)과 거의 동일 → "시작만" 어렵게.
const FALL_BASE = 275;   // t=0: 230→275 (시작 빠름)
const FALL_ACCEL = 6.0;  // t=40: 275+240=515 ≈ 예전 510 (후반 유지)
const FALL_JITTER = 90;
/** 스폰 간격(초): start 에서 시작해 시간 지날수록 min 까지 촘촘 (더 빨리·더 촘촘하게) */
// start 낮추고(0.60→0.42) ramp 완화(0.011→0.0065) → t=40 에서 0.42-0.26=0.16 으로 예전과 같음.
// 즉 초반이 훨씬 촘촘, 40초 이후는 예전과 동일하게 수렴.
const SPAWN_START = 0.42;
const SPAWN_MIN = 0.14;
const SPAWN_RAMP = 0.0065;
/** 첫 스폰까지 딜레이(초) — 시작하자마자 안 맞게 (조금 앞당김) */
const FIRST_SPAWN_T = 0.35;
/** 동시 낙하 개수(버스트): 시간 지날수록 한 번에 여러 개 떨어짐. BURST_EVERY 초마다 +1, 상한 MAX_BURST */
const BURST_EVERY = 20;
const MAX_BURST = 4;

/** 호스트 안전장치 — 이 시간(ms) 지나면 강제 종료(생존시간 순위). 보통 그 전에 다 죽음. */
export const MAX_GAME_MS = 180_000;

export interface Faller {
  x: number;         // 좌상단 x (0..FIELD_W-size)
  size: number;
  spawnT: number;    // 스폰 시각(초)
  speed: number;     // px/s
}

/** 낙하물의 시각 t(초)에서의 y (좌상단). 화면 위(-size)에서 시작해 내려옴. */
export function fallerY(f: Faller, t: number): number {
  return -f.size + (t - f.spawnT) * f.speed;
}

/** Mulberry32 — 시드 하나로 결정론적 난수열 (사과게임과 같은 계열) */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 시드 기반 낙하물 스트림. ensure(t) 로 t+lookahead 까지 필요한 만큼 생성해 fallers 에 누적.
 * 같은 시드 → 같은 순서로 rand 소비 → 완전히 동일한 낙하물 목록.
 */
export function createSpawner(seed: number): { fallers: Faller[]; ensure(t: number): void } {
  const rand = mulberry32(seed);
  const fallers: Faller[] = [];
  let nextT = FIRST_SPAWN_T;
  return {
    fallers,
    ensure(t: number): void {
      // 현재 시각 + 2초 앞까지 미리 생성 (렌더 룩어헤드)
      while (nextT <= t + 2) {
        // 시간 지날수록 한 번에 여러 개(버스트) — 똥 개수 점점 증가
        const burst = Math.min(MAX_BURST, 1 + Math.floor(nextT / BURST_EVERY));
        for (let b = 0; b < burst; b++) {
          const x = rand() * (FIELD_W - FALLER_SIZE);
          const speed = FALL_BASE + nextT * FALL_ACCEL + (rand() - 0.5) * FALL_JITTER;
          fallers.push({ x, size: FALLER_SIZE, spawnT: nextT, speed });
        }
        const interval = Math.max(SPAWN_MIN, SPAWN_START - nextT * SPAWN_RAMP);
        nextT += interval;
      }
    },
  };
}

// ── 공격 아이템: ⭐ 을 먹으면 상대에게 왕똥 ──
export const STAR_SIZE = 28;
const STAR_FIRST_T = 6;
const STAR_EVERY = 8;
const STAR_JITTER = 3; // 간격 6.5 ~ 9.5초
const STAR_SPEED = 220; // 똥보다 느려야 노리고 먹으러 갈 수 있다

export const BOMB_SIZE = FALLER_SIZE * 3;
/** 경고가 뜨고 떨어지기까지(초) */
export const BOMB_WARN_S = 1;
/** 폭탄이 몰려도 이만큼은 띄운다(초) */
export const BOMB_GAP_S = 1.5;
const BOMB_SPEED = 700;

/**
 * ⭐ 스트림. 똥과 난수열을 따로 쓴다 — 같이 쓰면 똥 패턴이 바뀌고,
 * 아이템을 켠 방과 끈 방의 난이도가 달라진다.
 */
export function createStarSpawner(seed: number): { fallers: Faller[]; ensure(t: number): void } {
  const rand = mulberry32(seed ^ 0x57a2);
  const fallers: Faller[] = [];
  let nextT = STAR_FIRST_T;
  return {
    fallers,
    ensure(t: number): void {
      while (nextT <= t + 2) {
        fallers.push({ x: rand() * (FIELD_W - STAR_SIZE), size: STAR_SIZE, spawnT: nextT, speed: STAR_SPEED });
        nextT += STAR_EVERY + (rand() - 0.5) * STAR_JITTER;
      }
    },
  };
}

/** 새 폭탄의 경고를 띄울 시각. 앞 폭탄과 너무 붙으면 피할 자리가 없다 */
export function nextBombWarnT(lastWarnT: number | null, t: number): number {
  return lastWarnT === null ? t : Math.max(t, lastWarnT + BOMB_GAP_S);
}

/** 경고가 뜬 순간의 캐릭터 자리를 노리는 왕똥 */
export function aimBomb(playerX: number, warnT: number): Faller {
  const x = playerX + PLAYER_W / 2 - BOMB_SIZE / 2;
  return {
    x: Math.max(0, Math.min(FIELD_W - BOMB_SIZE, x)),
    size: BOMB_SIZE, spawnT: warnT + BOMB_WARN_S, speed: BOMB_SPEED,
  };
}

/** 폭탄 맞을 사람 — 보낸 사람 말고 살아 있는 사람 중 무작위. 없으면 null */
export function pickTarget(
  entries: { peerId: string; dead: boolean }[], from: string, rand: () => number = Math.random,
): string | null {
  const alive = entries.filter((e) => !e.dead && e.peerId !== from);
  return alive[Math.floor(rand() * alive.length)]?.peerId ?? null;
}

/**
 * 캐릭터(좌상단 playerX, PLAYER_Y)가 시각 t 에 낙하물에 닿았는지.
 * AABB + pad(양쪽 여유)로 살짝 관대하게. ⭐ 은 pad 0 으로 불러 스쳐도 먹힌다.
 */
export function touches(playerX: number, t: number, f: Faller, pad = HIT_PADDING): boolean {
  const fy = fallerY(f, t);
  if (fy > FIELD_H || fy + f.size < 0) return false; // 화면 밖
  return playerX + pad < f.x + f.size - pad && playerX + PLAYER_W - pad > f.x + pad
    && PLAYER_Y + pad < fy + f.size - pad && PLAYER_Y + PLAYER_H - pad > fy + pad;
}

export function isHit(playerX: number, t: number, fallers: Faller[]): boolean {
  return fallers.some((f) => touches(playerX, t, f));
}

/** 낙하 패턴 모드 */
export type DodgeMode = 'same' | 'random';
