/**
 * 지하철 타자 — 노선 하나를 골라 역 이름을 순서대로 치는 레이스
 *
 * 타이핑 자체는 각자 로컬에서 굴린다. 키 입력을 호스트로 넘기면 지연 때문에 손맛이 죽는다.
 * 호스트는 진행 보고(sb:progress/done)를 모아 순위만 판정한다.
 *
 * 역 통과 판정은 **입력값이 역 이름과 정확히 같아지는 순간** 자동으로 넘어간다.
 * 엔터를 안 치게 한 건 실제 타자 게임들이 그렇고, 한 글자라도 덜 누르는 게 빠르기 때문.
 */

import { t } from '../../core/i18n';
import type { GameContext, GameMessage, GameModule, GameResult, Player } from '../types';
import {
  buildCourse, buildKana, parseRoute, destLabel, type Region,
  isOnTrack, isComplete, emptyRecord, kpm, rankSort,
  type Direction, type Record as SbRecord,
} from './rules';
import { SubwayRenderer } from './render';
import {
  encodeHello, decodeHello, encodeStart, decodeStart,
  encodeProgress, decodeProgress, encodeDone, decodeDone,
  encodeStandings, decodeStandings, encodeEnd, decodeEnd,
  type Standing,
} from './netSync';
import { sound } from '../../core/sound';

const COUNTDOWN_MS = 3_000;
/** 1등이 들어온 뒤 남은 사람을 기다려주는 시간 */
const GRACE_MS = 25_000;
const HELLO_RETRY_MS = 1_500;
const END_DELAY_MS = 1_200;

interface Seat {
  peerId: string;
  nickname: string;
}

class SubwayTypingModule implements GameModule {
  private ctx!: GameContext;
  private myPeerId = '';
  private isHost = false;
  private isSpectator = false;
  private destroyed = false;
  private paused = false;
  private pauseAt = 0;

  private renderer: SubwayRenderer | null = null;
  private rafId: number | null = null;

  private region: Region = 'kr';
  private lineName = '2호선';
  private dir: Direction = 'down';
  private course: string[] = [];
  /** 일본 노선일 때만 채워진다 — 한자 위에 띄울 후리가나 */
  private kana: string[] = [];

  /** 출발 시각 (performance.now 기준). 카운트다운이 끝나는 순간 */
  private startAt = 0;
  private typed = '';
  private me: SbRecord = emptyRecord();
  private finished = false;

  private standings: Standing[] = [];
  private lastHelloAt = 0;
  private syncedOnce = false;

  // --- 호스트 전용 ---
  private seats: Seat[] = [];
  private leftPeers = new Set<string>();
  private records = new Map<string, SbRecord>();
  private firstDoneAt = 0;
  private ended = false;
  /** 사람별 결과. 끝나는 순간 끊겼던 사람이 다시 붙으면 이걸 보내준다 */
  private results = new Map<string, GameResult>();

  start(ctx: GameContext): void {
    this.ctx = ctx;
    this.myPeerId = ctx.myPlayerId;
    this.isHost = ctx.role === 'host';
    this.isSpectator = ctx.isSpectator === true;
    const route = parseRoute(ctx.roomOptions['line']);
    this.region = route.region;
    this.lineName = route.lineName;
    this.dir = route.dir;

    this.renderer = new SubwayRenderer(ctx.canvas, {
      onType: (v) => this.onType(v),
      onClear: () => this.onClear(),
    });
    sound.startBgm('apple-game');

    if (this.isHost) {
      this.seats = orderPlayersHostFirst(ctx.players.filter((p) => p.role === 'player'))
        .map((p) => ({ peerId: p.peerId, nickname: p.nickname }));
      this.records = new Map(this.seats.map((s) => [s.peerId, emptyRecord()]));
      this.course = buildCourse(this.region, this.lineName, this.dir);
      this.kana = buildKana(this.region, this.lineName, this.dir);
      this.startAt = performance.now() + COUNTDOWN_MS;
      this.ctx.sendToPeer(encodeStart({
        region: this.region,
        lineName: this.lineName,
        dir: this.dir,
        countdownMs: COUNTDOWN_MS,
      }));
      this.pushStandings();
    } else {
      this.ctx.sendToPeer(encodeHello(this.myPeerId));
      this.lastHelloAt = performance.now();
    }

    this.rafId = requestAnimationFrame(this.loop);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.renderer?.destroy();
    this.renderer = null;
    sound.stopBgm();
  }

  setPaused(paused: boolean): void {
    // 멈춘 동안은 출발 시각을 밀어서 기록이 손해 안 나게 한다
    if (paused && !this.paused) this.pauseAt = performance.now();
    if (!paused && this.paused) {
      const delta = performance.now() - this.pauseAt;
      this.startAt += delta;
      if (this.firstDoneAt > 0) this.firstDoneAt += delta; // 남은 사람 기다려주는 시간도 멈춘다
    }
    this.paused = paused;
  }

  /** 정지 중엔 멈춘 시각 */
  private clock(): number {
    return this.paused ? this.pauseAt : performance.now();
  }


  private loop = (): void => {
    if (this.destroyed) return;
    const now = performance.now();

    if (!this.isHost && !this.syncedOnce && now - this.lastHelloAt > HELLO_RETRY_MS) {
      this.ctx.sendToPeer(encodeHello(this.myPeerId));
      this.lastHelloAt = now;
    }
    if (this.isHost && !this.paused) this.tickHost(now);

    const countdown = Math.max(0, this.startAt - this.clock());
    if (this.renderer) {
      this.renderer.render({
        lineName: this.lineName,
        dest: destLabel(this.region, this.lineName, this.dir),
        kana: this.kana,
        region: this.region,
        course: this.course,
        index: this.me.index,
        typed: this.typed,
        mistakes: this.me.mistakes,
        chars: this.me.chars,
        countdownMs: countdown,
        elapsedMs: this.elapsed(),
        standings: this.standings,
        myPeerId: this.myPeerId,
        isSpectator: this.isSpectator,
        finished: this.finished,
        paused: this.paused,
      });
      if (countdown <= 0 && !this.finished && !this.isSpectator && !this.paused) this.renderer.focus();
    }
    this.rafId = requestAnimationFrame(this.loop);
  };

  private elapsed(): number {
    if (this.me.timeMs !== null) return this.me.timeMs;
    return Math.max(0, this.clock() - this.startAt);
  }

  private tickHost(now: number): void {
    if (this.ended) return;
    const active = this.seats.filter((s) => !this.leftPeers.has(s.peerId));
    if (active.length === 0) return;
    const allDone = active.every((s) => (this.records.get(s.peerId)?.timeMs ?? null) !== null);
    // 전원 완주했거나, 1등 나온 뒤 유예 시간이 지나면 끝
    if (allDone || (this.firstDoneAt > 0 && now - this.firstDoneAt > GRACE_MS)) {
      this.finishAsHost();
    }
  }

  // ============================================
  // 입력
  // ============================================

  /**
   * 역 이름을 다 치면 **자동으로** 다음 역으로 넘어간다 (엔터 안 쳐도 됨).
   *
   * 넘어갈 때 입력창은 **비우지 않는다.** 그 순간 마지막 글자가 아직 IME 조합 중이라
   * value 를 건드리면 조합이 깨진다. renderer.markStationPassed 가 표시만 옮기고,
   * 다음 역 입력은 그 뒤에 이어 쳐진 글자로 읽힌다. 자세한 건 render.ts 상단 주석 참고.
   */
  private onType(value: string): void {
    if (this.finished || this.isSpectator) return;
    if (this.clock() < this.startAt) return; // 카운트다운 중엔 안 받는다

    const target = this.course[this.me.index] ?? '';
    // 글자가 늘어난 만큼만 타수로 센다 (지우고 다시 치는 건 안 쳐준다)
    if (value.length > this.typed.length) this.me.chars += value.length - this.typed.length;

    const wasOk = isOnTrack(this.typed, target);
    const nowOk = isOnTrack(value, target);
    // 멀쩡하다가 길을 벗어난 순간에만 오타 1회 (틀린 채로 계속 치는 건 추가로 안 센다)
    if (wasOk && !nowOk) this.me.mistakes++;
    this.typed = value;

    if (isComplete(value, target)) {
      this.me.index++;
      this.typed = '';
      this.renderer?.markStationPassed();
      sound.play('tetris_lock');
      if (this.me.index >= this.course.length) this.completeRace();
      else this.report();
    }
  }

  /** 엔터로 입력창을 비웠다 — 게임 쪽 버퍼도 맞춰 비운다 (오타로는 안 센다) */
  private onClear(): void {
    this.typed = '';
  }

  private completeRace(): void {
    this.finished = true;
    this.me.timeMs = this.elapsed();
    sound.play('tetris_tetris');
    if (this.isHost) this.hostDone(this.myPeerId, this.me.timeMs, this.me.chars, this.me.mistakes);
    else this.ctx.sendToPeer(encodeDone(this.myPeerId, this.me.timeMs, this.me.chars, this.me.mistakes));
  }

  private report(): void {
    if (this.isHost) this.hostProgress(this.myPeerId, this.me.index, this.me.chars, this.me.mistakes);
    else this.ctx.sendToPeer(encodeProgress(this.myPeerId, this.me.index, this.me.chars, this.me.mistakes));
  }

  // ============================================
  // 호스트 집계
  // ============================================

  private hostProgress(from: string, index: number, chars: number, mistakes: number): void {
    const r = this.records.get(from);
    if (!r || r.timeMs !== null) return;
    r.index = index; r.chars = chars; r.mistakes = mistakes;
    this.pushStandings();
  }

  private hostDone(from: string, timeMs: number, chars: number, mistakes: number): void {
    const r = this.records.get(from);
    if (!r || r.timeMs !== null) return;
    r.index = this.course.length; r.chars = chars; r.mistakes = mistakes; r.timeMs = timeMs;
    if (this.firstDoneAt === 0) this.firstDoneAt = this.clock();
    this.pushStandings();
  }

  private pushStandings(): void {
    this.standings = this.seats
      .filter((s) => !this.leftPeers.has(s.peerId))
      .map((s) => {
        const r = this.records.get(s.peerId) ?? emptyRecord();
        return {
          peerId: s.peerId, nickname: s.nickname,
          index: r.index, chars: r.chars, mistakes: r.mistakes, timeMs: r.timeMs,
        };
      });
    this.ctx.sendToPeer(encodeStandings(this.standings));
  }

  private finishAsHost(): void {
    if (this.ended) return;
    this.ended = true;

    const rows = this.seats
      .filter((s) => !this.leftPeers.has(s.peerId))
      .map((s) => {
        const r = this.records.get(s.peerId) ?? emptyRecord();
        return {
          peerId: s.peerId, nickname: s.nickname,
          timeMs: r.timeMs, index: r.index, chars: r.chars, mistakes: r.mistakes,
          kpm: kpm(r.chars, r.timeMs ?? Math.max(1, this.clock() - this.startAt)),
        };
      })
      .sort(rankSort);
    const rankings = rows.map((r, i) => ({ ...r, rank: i + 1, score: r.timeMs ?? 0 }));

    window.setTimeout(() => {
      if (this.destroyed) return;
      for (const s of this.seats) {
        const mine = rankings.find((r) => r.peerId === s.peerId);
        const result: GameResult = {
          winner: rankings.length < 2 ? null : mine && mine.rank === 1 ? 'me' : 'opponent',
          summary: {
            gameId: 'subway-typing',
            myPeerId: s.peerId,
            rank: mine?.rank ?? rankings.length,
            totalPlayers: rankings.length,
            stationCount: this.course.length,
            myTimeMs: mine?.timeMs ?? null,
            myKpm: mine?.kpm ?? 0,
            myMistakes: mine?.mistakes ?? 0,
            rankings,
          },
        };
        if (s.peerId === this.myPeerId) {
          this.endWith(result);
        } else {
          this.results.set(s.peerId, result);
          this.ctx.sendToPeer(encodeEnd(result), { target: s.peerId });
        }
      }
    }, END_DELAY_MS);
  }

  /** 노선 이름은 받는 쪽에서 붙인다 — 완성된 문구를 보내면 남의 화면에 호스트 언어로 뜬다 */
  private endWith(result: GameResult): void {
    const lineName = `${t(this.lineName)} ${destLabel(this.region, this.lineName, this.dir)}`;
    this.ctx.endGame({ ...result, summary: { ...result.summary, lineName } });
  }

  // ============================================
  // 수신
  // ============================================

  onPeerMessage(msg: GameMessage): void {
    if (this.destroyed) return;

    if (this.isHost) {
      const hello = decodeHello(msg);
      if (hello) {
        // 늦게 합류한 사람에게도 같은 코스를 내려보낸다
        this.ctx.sendToPeer(encodeStart({
          region: this.region,
          lineName: this.lineName,
          dir: this.dir,
          countdownMs: this.startAt - this.clock(), // 이미 출발했으면 음수 = 흐른 시간
        }), { target: hello.peerId });
        this.ctx.sendToPeer(encodeStandings(this.standings), { target: hello.peerId });
        const result = this.results.get(hello.peerId);
        if (result) this.ctx.sendToPeer(encodeEnd(result), { target: hello.peerId });
        return;
      }
      const pg = decodeProgress(msg);
      if (pg) { this.hostProgress(pg.from, pg.index, pg.chars, pg.mistakes); return; }
      const dn = decodeDone(msg);
      if (dn) { this.hostDone(dn.from, dn.timeMs, dn.chars, dn.mistakes); return; }
      return;
    }

    const st = decodeStart(msg);
    if (st) {
      if (this.syncedOnce) return; // 다시 붙은 것 — 달리던 기록과 출발 시각을 그대로 둔다
      this.syncedOnce = true;
      this.region = st.region;
      this.lineName = st.lineName;
      this.dir = st.dir;
      this.course = buildCourse(st.region, st.lineName, st.dir);
      this.kana = buildKana(st.region, st.lineName, st.dir);
      // 늦게 열린 참가자는 지금부터 재고, 관전자는 실제로 흐른 시간을 본다
      this.startAt = this.clock() + (this.isSpectator ? st.countdownMs : Math.max(0, st.countdownMs));
      return;
    }
    const sd = decodeStandings(msg);
    if (sd) { this.standings = sd; return; }
    const end = decodeEnd(msg);
    if (end) { this.endWith(end); return; }
  }

  onPeerLeft(peerId: string): void {
    if (!this.isHost || this.destroyed) return;
    this.leftPeers.add(peerId);
    this.records.delete(peerId);
    // 완주한 사람이 나가서 아무도 완주 안 한 상태가 됐으면 마감 시계도 물린다
    if (![...this.records.values()].some((r) => r.timeMs !== null)) this.firstDoneAt = 0;
    this.pushStandings();
  }

  /** 다시 붙음 — 끊긴 사이의 내 진행·완주 보고는 사라졌으니 다시 보낸다 */
  onReconnected(): void {
    this.ctx.sendToPeer(encodeHello(this.myPeerId));
    if (this.isSpectator || !this.syncedOnce) return;
    if (this.me.timeMs !== null) this.ctx.sendToPeer(encodeDone(this.myPeerId, this.me.timeMs, this.me.chars, this.me.mistakes));
    else this.report();
  }
}

/** 좌석 순서 = 방장 먼저, 나머지는 peerId 사전순 */
function orderPlayersHostFirst(players: Player[]): Player[] {
  const host = players.find((p) => p.isHost);
  const guests = players.filter((p) => !p.isHost).sort((a, b) => a.peerId.localeCompare(b.peerId));
  return host ? [host, ...guests] : players.slice();
}

export function createSubwayTyping(): GameModule {
  return new SubwayTypingModule();
}
