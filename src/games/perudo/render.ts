/**
 * 페루도 보드 — DOM
 *
 * 캔버스를 숨기고 그 부모에 DOM 을 붙인다 (브루마블·더 마인드와 같은 방식).
 * 칸을 눌러서 베팅하는 게임이라 클릭 판정을 손으로 짜야 하는 캔버스보다 DOM 이 맞다.
 *
 * ## 고리 트랙
 * 실물 보드처럼 테두리를 한 바퀴 도는 40칸이다. **숫자칸과 해골칸이 번갈아** 들어간다.
 *   1 · 💀1 · 2 · 💀2 · 3 · 💀3 … 20 · 💀20
 * 숫자칸은 숫자 눈 베팅, 해골칸은 해골 베팅 자리다. 한 고리에 둘 다 있어서
 * **해골로 갈 때 말이 뒤로 점프하는 게 눈에 보인다** — 절반/2배+1 환산이 그림으로 설명된다.
 *
 * 시작은 **우측 하단, 거기서 시계방향**(= 아래쪽을 따라 왼쪽으로). 블루마블과 같은 방향.
 *
 * ## 누설 금지
 * **남의 주사위 눈은 어떤 경우에도 그리지 않는다.** 개수만 점으로 보여준다.
 * 애초에 `PublicState` 에 눈이 들어오지도 않는다 (netSync.ts 참고).
 *
 * 렌더러는 판단하지 않는다. 받은 state/reveal 을 그릴 뿐이고, 무엇이 합법인지는
 * 호스트가 정한다 (여기서 미리 막으면 "수를 알려주는" 꼴이 된다).
 */

import { SKULL, type Bid, type Face, type CallAction } from './rules';
import type { PublicState, RevealPayload } from './netSync';
import { PLAYER_COLORS } from '../fake-artist/rules';
import { escapeHtml } from '../../ui/escape';
import { t } from '../../core/i18n';

export interface PerudoCallbacks {
  onBid(bid: Bid): void;
  onCall(action: CallAction): void;
}

/** 숫자 트랙 끝. 실물 보드가 20이다 */
const MAX_NUMBER = 20;

/**
 * 트랙 한 바퀴 — 실물 보드 그대로.
 *
 *   1 · 💀1 · 2 · 3 · 💀2 · 4 · 5 · 💀3 · 6 · 7 · 💀4 · 8 · …  · 19 · 💀10 · 20
 *
 * 숫자는 1~20, **해골은 1~10** 이고 홀수 뒤에만 들어간다. 해골 개수는 숫자의 절반
 * 언저리라 트랙도 절반만 있으면 된다. 전부 30칸.
 */
const TRACK: { quantity: number; isSkull: boolean }[] = (() => {
  const out: { quantity: number; isSkull: boolean }[] = [];
  let skull = 1;
  for (let n = 1; n <= MAX_NUMBER; n += 1) {
    out.push({ quantity: n, isSkull: false });
    if (n % 2 === 1) out.push({ quantity: skull++, isSkull: true });
  }
  return out;
})();
const TRACK_CELLS = TRACK.length;   // 30

/**
 * 보드 격자. **모서리도 트랙 칸이다** (실물 보드가 그렇다).
 * 2*10 + 2*7 - 4 = 30 — 트랙 칸 수와 정확히 맞는다.
 */
const COLS = 10;
const ROWS = 7;

/**
 * 트랙 i 번째 칸이 놓이는 격자 자리.
 * **우측 하단 모서리에서 시작해 아래쪽을 따라 왼쪽으로** 간다 (= 시계방향).
 * 모서리는 먼저 지나간 변이 가져간다.
 */
function cellGridPos(i: number): { col: number; row: number } {
  const bottom = COLS;            // 10칸 (우하 모서리 → 좌하 모서리)
  const left = ROWS - 2;          // 5칸  (좌변, 모서리는 아래·위가 가져감)
  const top = COLS;               // 10칸 (좌상 모서리 → 우상 모서리)
  if (i < bottom) return { col: COLS - i, row: ROWS };
  if (i < bottom + left) return { col: 1, row: ROWS - 1 - (i - bottom) };
  if (i < bottom + left + top) return { col: 1 + (i - bottom - left), row: 1 };
  return { col: COLS, row: 2 + (i - bottom - left - top) };
}

/** 트랙 칸 → 그 칸이 뜻하는 베팅 */
function cellBid(i: number): { quantity: number; isSkull: boolean } {
  return TRACK[i] ?? { quantity: 1, isSkull: false };
}

/** 베팅 → 그게 놓이는 트랙 칸 번호. 트랙 밖이면 -1 */
function bidCellIndex(quantity: number, isSkull: boolean): number {
  return TRACK.findIndex((c) => c.quantity === quantity && c.isSkull === isSkull);
}

const CSS = `
.pd-screen{position:absolute;inset:0;display:flex;flex-direction:column;gap:6px;
  align-items:center;justify-content:safe center;padding:8px 10px 10px;overflow:hidden;
  background:radial-gradient(ellipse at 50% 38%, #3d2c1a 0%, #241a10 100%);
  font-family:'Pretendard','Apple SD Gothic Neo','Noto Sans KR',system-ui,sans-serif;}

/* 보드와 양옆 컵. 보드가 주인공이라 남은 높이를 전부 먹는다 */
.pd-stage{flex:1 1 auto;min-height:0;width:100%;display:flex;align-items:center;justify-content:center;gap:10px;}
.pd-side{display:flex;flex-direction:column;gap:10px;justify-content:center;flex:0 0 auto;width:124px;}

/* 실물 보드: 두꺼운 검정 프레임 + 안쪽 금선 + 주황 판.
   크기는 JS 가 실측해서 넣는다 — aspect-ratio 만으로는 가로·세로 양쪽 제약을
   동시에 지킬 수 없어서 판이 화면 밖으로 넘쳤다 */
.pd-board{position:relative;flex:0 0 auto;
  display:grid;grid-template-columns:repeat(${COLS},1fr);grid-template-rows:repeat(${ROWS},1fr);
  gap:2px;padding:9px;border-radius:14px;background:#17110a;
  box-shadow:0 10px 26px rgba(0,0,0,.45), inset 0 0 0 4px #17110a, inset 0 0 0 5.5px rgba(214,170,92,.55);}
.pd-board::before{content:'';position:absolute;inset:9px;border-radius:7px;
  background:linear-gradient(180deg,#e0a84a,#c4832c);z-index:0;}

.pd-cell{position:relative;z-index:1;display:flex;align-items:center;justify-content:center;
  border-radius:4px;border:1.5px solid #8a5a1e;font-weight:900;cursor:default;padding:0;
  font-family:inherit;line-height:1;font-size:var(--pd-fs,13px);}
.pd-cell.num{background:#f4c76a;color:#4a2f0e;}
/* 해골칸도 개수를 같이 보여준다 — 해골만 있으면 몇 개짜리 자리인지 모른다 */
.pd-cell.skull{background:#8a5a26;border-color:#2a1a08;color:#f4c76a;
  flex-direction:row;gap:2px;}
.pd-cell.skull svg{width:46%;height:46%;flex:0 0 auto;}
/* 세로변 칸은 눕힌다 — 실물이 둘러앉는 보드라 옆면 숫자가 돌아가 있다.
   해골칸은 아이콘까지 통째로 눕혀야 글자와 같이 돈다 */
.pd-cell.rot{flex-direction:column;}
.pd-cell.rot > span{transform:rotate(90deg);display:block;}
.pd-cell.rot.skull{flex-direction:column-reverse;gap:1px;}
.pd-cell.rot.skull svg{transform:rotate(90deg);width:40%;height:40%;}
.pd-cell.pickable{cursor:pointer;}
.pd-cell.pickable:hover{filter:brightness(1.12);transform:scale(1.06);}
/* 지금 말이 올라간 칸 */
.pd-cell.marked::after{content:'';position:absolute;inset:-3px;border-radius:7px;
  border:3px solid var(--pd-marker,#fff);box-shadow:0 0 0 2px rgba(0,0,0,.35);}

/* 가운데 패널 — 실물의 로고 자리 */
/* 격자 무늬와 바탕을 한 background-image 로 겹쳐 쌓는다.
   background 단축 뒤에 background-image 를 또 쓰면 바탕색이 날아간다 (주황이 비쳤던 이유) */
.pd-center{grid-column:2 / ${COLS};grid-row:2 / ${ROWS};z-index:1;
  display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;
  border-radius:9px;
  background-color:#26705f;
  background-image:
    linear-gradient(rgba(190,214,96,.1) 1px,transparent 1px),
    linear-gradient(90deg,rgba(190,214,96,.1) 1px,transparent 1px),
    linear-gradient(180deg,#2e7d6b,#1f5e50);
  background-size:13px 13px,13px 13px,100% 100%;
  box-shadow:inset 0 0 0 4px #0f3831, inset 0 0 0 5.5px rgba(214,170,92,.6);}
.pd-bid{display:flex;align-items:center;gap:10px;}
.pd-bid-count{font-size:clamp(22px,4.4vh,40px);font-weight:900;color:#fdf6e6;}
.pd-who{font-size:12px;font-weight:700;color:rgba(253,246,230,.62);}
.pd-firstbid{font-size:15px;font-weight:800;color:#fdf6e6;text-align:center;line-height:1.5;}
/* 지금 차례 — 가운데에서 제일 자주 보는 정보 */
.pd-turn{font-size:14px;font-weight:900;color:#ffd454;}
/* 빼앗긴 주사위 — 칼사로 되찾을 게 있는지가 판단 재료라 항상, 눈에 띄게 */
.pd-pool{margin-top:8px;padding:5px 14px;border-radius:999px;display:flex;align-items:center;gap:8px;
  background:rgba(0,0,0,.3);font-size:11.5px;font-weight:800;color:rgba(253,246,230,.65);}
.pd-pool.has{background:rgba(0,0,0,.42);box-shadow:inset 0 0 0 1px rgba(255,212,84,.3);}
.pd-pool-label{white-space:nowrap;}
/* 겹쳐 쌓은 주사위 뒷면 — 더미에 들어간 건 아직 안 굴렸으니 눈이 없다 */
.pd-pool-stack{display:flex;}
.pd-pool-die{width:13px;height:13px;border-radius:3px;background:#fdfbf4;
  box-shadow:0 0 0 1.5px #8a5a1e;margin-left:-4px;}
.pd-pool-die:first-child{margin-left:0;}
.pd-pool b{color:#ffd454;font-size:14px;}

/* 공개 — 세어지는 주사위만 선명하고 나머진 뒤로 물러난다 */
.pd-rv-rows{display:flex;flex-direction:column;gap:5px;align-items:center;}
.pd-rv-row{display:flex;align-items:center;gap:5px;}
.pd-rv-name{width:88px;text-align:right;font-size:11.5px;font-weight:800;
  color:rgba(253,246,230,.62);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.pd-rv-die{opacity:.2;filter:grayscale(1);transition:opacity .25s ease;}
.pd-rv-die.hit{opacity:1;filter:none;}

/* 선언과 실제를 나란히 — 실제만 띄우면 왜 허풍인지 알 수가 없다 */
.pd-rv-sum{display:flex;align-items:center;gap:12px;margin-top:8px;}
.pd-rv-part{display:flex;align-items:center;gap:6px;opacity:.65;}
.pd-rv-part.big{opacity:1;}
.pd-rv-part b{font-size:22px;font-weight:900;color:#fdf6e6;}
.pd-rv-part.big b{font-size:30px;}
.pd-rv-part i{font-style:normal;font-size:10.5px;font-weight:800;color:rgba(253,246,230,.55);}
.pd-rv-cmp{font-size:22px;font-weight:900;color:#ffd454;}
.pd-rv-verdict{margin-top:6px;font-size:13.5px;font-weight:900;color:#ffd454;text-align:center;}

/* 컵 — 남의 것. 눈은 안 그리고 개수만 점으로 */
.pd-cup{display:flex;flex-direction:column;align-items:center;gap:3px;}
.pd-cup-svg{width:72px;height:50px;display:block;}
.pd-cup.turn .pd-cup-svg{filter:drop-shadow(0 0 5px #ffd454);}
.pd-cup.out{opacity:.4;}
.pd-cup-name{font-size:12px;font-weight:800;color:#fdf6e6;max-width:120px;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap;}
.pd-dots{display:flex;gap:4px;}
.pd-dot{width:7px;height:7px;border-radius:50%;}
.pd-timer{font-size:11px;font-weight:800;color:#ffd454;}

/* 내 주사위 + 아냐/맞아 */
.pd-foot{flex:0 0 auto;display:flex;align-items:center;gap:14px;justify-content:center;flex-wrap:wrap;}
.pd-mine{display:flex;align-items:center;gap:6px;}
.pd-mine-label{font-size:11px;font-weight:800;color:rgba(253,246,230,.6);margin-right:2px;}
/* 굴리는 중 — 값이 슥 바뀌면 새 판이 시작된 줄 모른다 */
.pd-rolling{display:inline-block;animation:pd-shake .07s linear infinite;}
@keyframes pd-shake{0%{transform:translateY(-2px) rotate(-6deg);}50%{transform:translateY(2px) rotate(5deg);}100%{transform:translateY(-2px) rotate(-6deg);}}
.pd-btn{border:none;border-radius:999px;padding:8px 20px;font-size:14px;font-weight:800;
  cursor:pointer;font-family:inherit;color:#fff;}
.pd-btn.dudo{background:#c0392b;}
.pd-btn.calza{background:#ffd454;color:#4a2f0e;}
.pd-btn:disabled{opacity:.4;cursor:default;}
.pd-hint{font-size:12.5px;font-weight:700;color:rgba(253,246,230,.62);}
.pd-reject{font-size:12.5px;font-weight:800;color:#ff8a65;}

/* 주사위 한 알 */
.pd-die{background:#fdfbf4;border-radius:18%;display:inline-flex;align-items:center;justify-content:center;
  box-shadow:0 2px 5px rgba(0,0,0,.3);}
.pd-die svg{width:82%;height:82%;}

/* 눈 고르기 팝업 — 숫자칸을 누르면 그 자리에 뜬다 */
.pd-pick{position:absolute;z-index:20;display:flex;gap:6px;padding:8px;border-radius:12px;
  background:#17110a;box-shadow:0 8px 22px rgba(0,0,0,.5);}
.pd-pick button{border:none;background:none;padding:0;cursor:pointer;}
.pd-pick button:hover{transform:scale(1.1);}
`;

/**
 * 주사위 눈 SVG — 이모지는 안 쓴다 (프로젝트 방침).
 *
 * `bg` 는 **해골의 눈·코 구멍을 파낼 색**이다. 바탕색을 그대로 넣어야 한다 —
 * 크림색으로 박아뒀더니 흰 주사위 위에선 맞고 갈색 트랙 칸에선 어긋났다.
 */
function dieFaceSVG(face: Face, ink = '#2f4a46', bg = '#fdfbf4'): string {
  if (face === SKULL) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor" style="color:${ink}">
<path d="M12 2.5c-4.2 0-7.6 3.2-7.6 7.2 0 2.2 1 4.1 2.6 5.4v2.3a1 1 0 0 0 1 1h.9l.3 1.9a1 1 0 0 0 1 .8h3.6a1 1 0 0 0 1-.8l.3-1.9h.9a1 1 0 0 0 1-1v-2.3c1.6-1.3 2.6-3.2 2.6-5.4 0-4-3.4-7.2-7.6-7.2Z"/></g>
<ellipse cx="9.1" cy="10.2" rx="2" ry="2.3" fill="${bg}"/><ellipse cx="14.9" cy="10.2" rx="2" ry="2.3" fill="${bg}"/>
<path d="M12 12.6 10.6 15.2h2.8L12 12.6Z" fill="${bg}"/></svg>`;
  }
  const P: Record<number, [number, number][]> = {
    2: [[6, 6], [18, 18]],
    3: [[6, 6], [12, 12], [18, 18]],
    4: [[6, 6], [18, 6], [6, 18], [18, 18]],
    5: [[6, 6], [18, 6], [12, 12], [6, 18], [18, 18]],
    6: [[6, 6], [18, 6], [6, 12], [18, 12], [6, 18], [18, 18]],
  };
  const pips = (P[face] ?? []).map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.4"/>`).join('');
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="${ink}">${pips}</g></svg>`;
}

/**
 * 엎어놓은 주사위 컵.
 *
 * 그냥 사다리꼴만 그렸더니 컵으로 안 읽히고 평행사변형처럼 보였다.
 * 거꾸로 세운 컵이라 **바닥면이 위로** 오고, 테이블에 닿는 **아가리가 아래**다.
 * 그 둘을 타원으로 그려줘야 비로소 컵이 된다.
 */
function cupSVG(color: string): string {
  return `<svg class="pd-cup-svg" viewBox="0 0 64 44" aria-hidden="true">
<ellipse cx="32" cy="37" rx="27" ry="5.5" fill="rgba(0,0,0,.3)"/>
<path d="M17 7 H47 L53 37 H11 Z" fill="${color}"/>
<path d="M17 7 H47 L48.6 15 H15.4 Z" fill="rgba(255,255,255,.18)"/>
<ellipse cx="32" cy="7" rx="15" ry="4.2" fill="${color}"/>
<ellipse cx="32" cy="7" rx="15" ry="4.2" fill="rgba(255,255,255,.26)"/>
<ellipse cx="32" cy="37" rx="21" ry="4.6" fill="rgba(0,0,0,.26)"/>
</svg>`;
}

/**
 * 빼앗긴 주사위 더미.
 *
 * 숫자 하나로 뒀더니 아무도 못 찾았다. **엎어놓은 주사위를 실제로 쌓아서** 보여준다 —
 * 칼사로 되찾을 게 있는지가 한눈에 들어와야 하는 정보다.
 * 눈은 없다 (더미에 들어간 주사위는 아직 안 굴렸다).
 */
function poolHTML(pool: number): string {
  const SHOWN = 10;
  const stack = Array.from({ length: Math.min(pool, SHOWN) },
    () => '<span class="pd-pool-die"></span>').join('');
  return `<div class="pd-pool${pool > 0 ? ' has' : ''}">
    <span class="pd-pool-label">${escapeHtml(t('빼앗긴 주사위'))}</span>
    ${pool > 0 ? `<span class="pd-pool-stack">${stack}</span>` : ''}
    <b>${pool}</b>
  </div>`;
}

function dieHTML(face: Face, px: number, border: string): string {
  return `<span class="pd-die" style="width:${px}px;height:${px}px;box-shadow:0 0 0 2px ${border}, 0 2px 5px rgba(0,0,0,.3)">${dieFaceSVG(face)}</span>`;
}

export class PerudoRenderer {
  private root: HTMLDivElement;
  private boardEl!: HTMLElement;
  private centerEl!: HTMLElement;
  private sideL!: HTMLElement;
  private sideR!: HTMLElement;
  private footEl!: HTMLElement;
  private pickEl: HTMLElement | null = null;
  private pickAway: ((e: Event) => void) | null = null;
  private pickEsc: ((e: KeyboardEvent) => void) | null = null;

  private state: PublicState | null = null;
  private myDice: Face[] = [];
  private myPeerId = '';
  private reveal: RevealPayload | null = null;
  private rejectTimer: number | null = null;
  private rolling = false;
  private rollTimer: number | null = null;
  private rollSpins = 0;
  private tick: number;
  private ro!: ResizeObserver;
  private paused = false;

  constructor(canvas: HTMLCanvasElement, private cb: PerudoCallbacks) {
    if (!document.getElementById('pd-style')) {
      const st = document.createElement('style');
      st.id = 'pd-style';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    canvas.style.display = 'none';

    this.root = document.createElement('div');
    this.root.className = 'pd-screen';
    this.root.innerHTML = `
      <div class="pd-stage">
        <div class="pd-side" id="pd-left"></div>
        <div class="pd-board" id="pd-board"></div>
        <div class="pd-side" id="pd-right"></div>
      </div>
      <div class="pd-foot" id="pd-foot"></div>
    `;
    const parent = canvas.parentElement;
    if (parent) {
      if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
      parent.appendChild(this.root);
    }

    const q = <T extends HTMLElement>(id: string): T => this.root.querySelector<T>('#' + id)!;
    this.boardEl = q('pd-board');
    this.sideL = q('pd-left');
    this.sideR = q('pd-right');
    this.footEl = q('pd-foot');

    this.buildBoard();
    this.fitBoard();
    this.ro = new ResizeObserver(() => this.fitBoard());
    this.ro.observe(this.root);
    // 남은 시간 표시만 0.5초마다 — 판 전체를 다시 그리진 않는다
    this.tick = window.setInterval(() => this.renderTimer(), 500);
  }

  /**
   * 보드를 남은 자리에 꽉 채우되 13:9 비율은 지킨다.
   * CSS 의 aspect-ratio 는 높이가 정해지면 폭 제약을 무시해서 판이 밖으로 넘쳤다.
   */
  private fitBoard(): void {
    const stage = this.root.querySelector<HTMLElement>('.pd-stage');
    if (!stage) return;
    // 폰 세로에선 사람들이 판 위아래로 간다 (theme.css "폰 + 세로")
    const stacked = getComputedStyle(stage).flexDirection === 'column';
    const l = this.sideL.getBoundingClientRect();
    const r = this.sideR.getBoundingClientRect();
    const availW = Math.max(120, stage.clientWidth - (stacked ? 0 : l.width + r.width + 20));
    const availH = Math.max(90, stage.clientHeight - (stacked ? l.height + r.height + 20 : 0));
    const scale = Math.min(availW / COLS, availH / ROWS);
    this.boardEl.style.width = `${Math.floor(scale * COLS)}px`;
    this.boardEl.style.height = `${Math.floor(scale * ROWS)}px`;
    // 칸 글자도 같이 줄인다 — 해골칸은 아이콘과 개수를 한 칸에 담아야 한다
    this.boardEl.style.setProperty('--pd-fs', `${Math.max(9, Math.round(scale * 0.32))}px`);
  }

  /** 멈춘 동안 남은 시간 표시를 얼린다 */
  setPaused(p: boolean): void { this.paused = p; }

  setMyPeerId(id: string): void { this.myPeerId = id; }

  setState(s: PublicState): void {
    // 판이 넘어갔으면 주사위를 다시 굴린 것이다. 값만 슥 바뀌면 굴린 티가 안 나서
    // 새 판이 시작된 줄 모른다 → 아래 renderFoot 에서 짧게 돌려준다.
    if (this.state && s.round > this.state.round) this.rolling = true;
    this.state = s;
    this.reveal = null;
    this.closePick();
    this.renderAll();
  }

  setMyDice(f: Face[]): void { this.myDice = f; this.renderFoot(); }

  setReveal(r: RevealPayload | null): void {
    this.reveal = r;
    this.closePick();
    this.renderCenter();
    this.renderFoot();
  }

  showReject(msg: string): void {
    const el = this.root.querySelector<HTMLElement>('#pd-reject');
    if (!el) return;
    el.textContent = msg;
    if (this.rejectTimer !== null) window.clearTimeout(this.rejectTimer);
    this.rejectTimer = window.setTimeout(() => { el.textContent = ''; }, 3000);
  }

  destroy(): void {
    this.closePick();
    if (this.rollTimer !== null) window.clearInterval(this.rollTimer);
    window.clearInterval(this.tick);
    this.ro?.disconnect();
    if (this.rejectTimer !== null) window.clearTimeout(this.rejectTimer);
    this.root.remove();
  }

  // ────────────────────── 보드 ──────────────────────

  private buildBoard(): void {
    let html = '';
    for (let i = 0; i < TRACK_CELLS; i += 1) {
      const { col, row } = cellGridPos(i);
      const { quantity, isSkull } = cellBid(i);
      // 세로변(첫 열·마지막 열) 칸만 눕힌다. 아래쪽까지 뒤집으면 숫자를 못 읽는다
      const rot = (col === 1 || col === COLS) && row !== 1 && row !== ROWS ? ' rot' : '';
      // 해골칸도 **해골 + 개수**를 같이 보여준다. 해골만 있으면 몇 개짜리 자리인지 모른다.
      // 구멍은 칸 바탕색으로 파낸다 (크림색으로 박으면 갈색 칸 위에서 어긋난다)
      const inner = isSkull
        ? `${dieFaceSVG(SKULL, '#f4c76a', '#8a5a26')}<span>${quantity}</span>`
        : `<span>${quantity}</span>`;
      html += `<button type="button" class="pd-cell ${isSkull ? 'skull' : 'num'}${rot}"
        style="grid-column:${col};grid-row:${row}" data-i="${i}"
        aria-label="${isSkull ? t('해골 {0}개', quantity) : t('{0}개', quantity)}">${inner}</button>`;
    }
    // 진행 방향 화살표는 두지 않는다 — 숫자가 1→20 으로 도니까 방향은 이미 드러나고,
    // 모서리 자리는 숫자 칸이 써야 한다 (실물 보드도 모서리에 숫자가 있다).
    html += `<div class="pd-center" id="pd-center"></div>`;
    this.boardEl.innerHTML = html;
    this.centerEl = this.boardEl.querySelector<HTMLElement>('#pd-center')!;

    this.boardEl.querySelectorAll<HTMLElement>('.pd-cell').forEach((el) => {
      el.addEventListener('click', () => this.onCellClick(Number(el.dataset.i), el));
    });
  }

  /**
   * 칸을 눌렀을 때.
   * 해골칸은 눈이 정해져 있으니 바로 베팅, 숫자칸은 그 자리에 눈 고르기를 띄운다.
   *
   * **합법인지 미리 따지지 않는다.** 못 거는 자리를 눌러도 그냥 보내고, 호스트가
   * 거절하면 이유만 보여준다 (설계 결정: 도와주지 않는다).
   */
  private onCellClick(i: number, el: HTMLElement): void {
    if (!this.canAct()) return;
    const { quantity, isSkull } = cellBid(i);
    if (isSkull) { this.closePick(); this.cb.onBid({ quantity, face: SKULL }); return; }
    this.openPick(quantity, el);
  }

  private canAct(): boolean {
    const s = this.state;
    return !!s && this.reveal === null && s.turnPeerId === this.myPeerId
      && !(s.players.find((p) => p.peerId === this.myPeerId)?.out);
  }

  private openPick(quantity: number, anchor: HTMLElement): void {
    this.closePick();
    const pick = document.createElement('div');
    pick.className = 'pd-pick';
    pick.innerHTML = ([2, 3, 4, 5, 6] as Face[])
      .map((f) => `<button type="button" data-f="${f}" aria-label="${f}">${dieHTML(f, 34, '#8a5a1e')}</button>`)
      .join('');
    this.root.appendChild(pick);

    const rr = this.root.getBoundingClientRect();
    const ar = anchor.getBoundingClientRect();
    const pw = 5 * 34 + 4 * 6 + 16;
    let left = ar.left - rr.left + ar.width / 2 - pw / 2;
    left = Math.max(6, Math.min(rr.width - pw - 6, left));
    let top = ar.top - rr.top - 58;
    if (top < 4) top = ar.top - rr.top + ar.height + 6;
    pick.style.left = `${left}px`;
    pick.style.top = `${top}px`;

    pick.querySelectorAll<HTMLElement>('button').forEach((b) => {
      b.addEventListener('click', () => {
        this.closePick();
        this.cb.onBid({ quantity, face: Number(b.dataset.f) as Face });
      });
    });
    this.pickEl = pick;

    // 바깥을 누르면 닫는다. 지금 이 클릭(= 칸을 누른 그 클릭)이 바로 집어삼키지 않도록
    // 다음 프레임에 붙인다.
    this.pickAway = (e: Event): void => {
      if (this.pickEl && !this.pickEl.contains(e.target as Node)) this.closePick();
    };
    this.pickEsc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') this.closePick();
    };
    window.setTimeout(() => {
      if (!this.pickEl) return;
      document.addEventListener('pointerdown', this.pickAway!, true);
      document.addEventListener('keydown', this.pickEsc!);
    }, 0);
  }

  private closePick(): void {
    if (this.pickAway) document.removeEventListener('pointerdown', this.pickAway, true);
    if (this.pickEsc) document.removeEventListener('keydown', this.pickEsc);
    this.pickAway = null;
    this.pickEsc = null;
    this.pickEl?.remove();
    this.pickEl = null;
  }

  // ────────────────────── 그리기 ──────────────────────

  private renderAll(): void {
    this.renderCells();
    this.renderCenter();
    this.renderCups();
    this.renderFoot();
  }

  private colorOf(peerId: string): string {
    const i = this.state?.players.findIndex((p) => p.peerId === peerId) ?? 0;
    return PLAYER_COLORS[(i < 0 ? 0 : i) % PLAYER_COLORS.length]!;
  }

  /** 말 자리와 누를 수 있는 칸 표시 */
  private renderCells(): void {
    const s = this.state;
    const act = this.canAct();
    // 아무도 안 걸었으면 말은 **숫자 1 칸**에서 출발한다 (실물이 그렇다).
    // 그래서 첫 베팅은 숫자 2부터 — 1 은 말이 깔고 앉아 있다.
    const markIdx = s?.bid
      ? bidCellIndex(s.bid.quantity, s.bid.face === SKULL)
      : bidCellIndex(1, false);
    const color = s?.bid && s.bidderPeerId ? this.colorOf(s.bidderPeerId) : '#fdf6e6';

    this.boardEl.querySelectorAll<HTMLElement>('.pd-cell').forEach((el) => {
      const i = Number(el.dataset.i);
      el.classList.toggle('marked', i === markIdx);
      // 내 차례면 전부 누를 수 있다. 합법 여부는 호스트가 판정한다
      el.classList.toggle('pickable', act);
      if (i === markIdx) el.style.setProperty('--pd-marker', color);
      else el.style.removeProperty('--pd-marker');
    });
  }

  private renderCenter(): void {
    const s = this.state;
    if (!s) return;

    if (this.reveal) { this.renderRevealCenter(this.reveal); return; }

    // 누가 걸었는지는 보드 위 **말 색깔**이 이미 말해준다.
    // 가운데엔 더 자주 필요한 것 — 지금 누구 차례인지 — 를 둔다.
    const turn = s.players.find((p) => p.peerId === s.turnPeerId)?.nickname ?? '';
    const head = s.bid
      ? `<div class="pd-bid">${dieHTML(s.bid.face, 44, '#ffd454')}
           <span class="pd-bid-count">${t('{0}개', s.bid.quantity)}</span></div>`
      : `<div class="pd-firstbid">${escapeHtml(t('아직 아무도 안 걸었어요'))}</div>`;

    this.centerEl.innerHTML = `
      ${head}
      <div class="pd-turn">${escapeHtml(t('{0} 님 차례', turn))}</div>
      ${poolHTML(s.pool)}`;
  }

  /** 공개 — 전원 주사위를 중앙에 펼치고 세는 대상만 밝게 */
  private renderRevealCenter(r: RevealPayload): void {
    const counts = (f: Face): boolean => f === r.bid.face || (r.bid.face !== SKULL && f === SKULL);
    const rows = r.dice.map((d) => {
      const nick = this.state?.players.find((p) => p.peerId === d.peerId)?.nickname ?? '';
      const dice = d.faces
        .map((f) => `<span class="pd-rv-die${counts(f) ? ' hit' : ''}">${dieHTML(f, 34, this.colorOf(d.peerId))}</span>`)
        .join('');
      return `<div class="pd-rv-row"><span class="pd-rv-name">${escapeHtml(nick)}</span>${dice}</div>`;
    }).join('');

    // **선언과 실제를 나란히** 보여준다. 실제 개수만 띄우면 왜 허풍인지 알 수가 없다.
    const enough = r.actual >= r.bid.quantity;
    this.centerEl.innerHTML = `
      <div class="pd-rv-rows">${rows}</div>
      <div class="pd-rv-sum">
        <span class="pd-rv-part">${dieHTML(r.bid.face, 28, 'rgba(253,246,230,.5)')}
          <b>${t('{0}개', r.bid.quantity)}</b><i>${escapeHtml(t('선언'))}</i></span>
        <span class="pd-rv-cmp">${enough ? '≤' : '>'}</span>
        <span class="pd-rv-part big">${dieHTML(r.bid.face, 34, '#ffd454')}
          <b>${t('{0}개', r.actual)}</b><i>${escapeHtml(t('실제'))}</i></span>
      </div>
      <div class="pd-rv-verdict">${escapeHtml(this.verdictText(r))}</div>`;
  }

  private verdictText(r: RevealPayload): string {
    const nick = (id: string): string =>
      this.state?.players.find((p) => p.peerId === id)?.nickname ?? '';
    if (r.action === 'calza') {
      return r.gainerPeerId
        ? t('{0} 님이 정확히 맞혔어요 — 주사위를 하나 되찾아요', nick(r.gainerPeerId))
        : t('{0} 님이 틀렸어요 — 주사위를 하나 잃어요', nick(r.loserPeerId ?? ''));
    }
    return r.loserPeerId === r.bidderPeerId
      ? t('{0} 님의 허풍이었어요 — 주사위를 하나 잃어요', nick(r.bidderPeerId))
      : t('진짜였어요 — {0} 님이 주사위를 하나 잃어요', nick(r.callerPeerId));
  }

  /** 남의 컵 — 보드 양옆. 왼쪽부터 번갈아 채운다 */
  private renderCups(): void {
    const s = this.state;
    if (!s) return;
    const others = s.players.filter((p) => p.peerId !== this.myPeerId);
    const html = (p: typeof others[number]): string => {
      const c = this.colorOf(p.peerId);
      const dots = Array.from({ length: p.diceCount },
        () => `<span class="pd-dot" style="background:${c}"></span>`).join('');
      return `<div class="pd-cup${p.peerId === s.turnPeerId ? ' turn' : ''}${p.out ? ' out' : ''}" data-peer="${escapeHtml(p.peerId)}">
        ${cupSVG(c)}
        <div class="pd-cup-name">${escapeHtml(p.nickname)}</div>
        <div class="pd-dots">${dots}</div>
        ${p.out ? `<div class="pd-who">${escapeHtml(t('탈락'))}</div>` : '<div class="pd-timer"></div>'}
      </div>`;
    };
    this.sideL.innerHTML = others.filter((_, i) => i % 2 === 0).map(html).join('');
    this.sideR.innerHTML = others.filter((_, i) => i % 2 === 1).map(html).join('');
    this.renderTimer();
  }

  private renderTimer(): void {
    const s = this.state;
    if (!s || this.paused) return;
    const left = Math.max(0, Math.ceil((s.turnEndsAt - Date.now()) / 1000));
    this.root.querySelectorAll<HTMLElement>('.pd-cup').forEach((el) => {
      const on = el.dataset.peer === s.turnPeerId && this.reveal === null;
      const tm = el.querySelector<HTMLElement>('.pd-timer');
      if (tm) tm.textContent = on ? `${left}` : '';
    });
  }

  /** 내 주사위 + 아냐!/맞아! + 안내 */
  private renderFoot(): void {
    const s = this.state;
    if (!s) return;
    const me = s.players.find((p) => p.peerId === this.myPeerId);
    const act = this.canAct();
    const canCall = act && s.bid !== null;
    const color = this.colorOf(this.myPeerId);

    // 굴리는 중이면 아무 눈이나 보여준다. **내 주사위만** 쓰므로 정보는 안 샌다
    const shown = this.rolling
      ? this.myDice.map(() => (1 + Math.floor(Math.random() * 6)) as Face)
      : this.myDice;
    const dice = shown
      .map((f) => `<span class="${this.rolling ? 'pd-rolling' : ''}">${dieHTML(f, 34, color)}</span>`)
      .join('');
    const who = s.players.find((p) => p.peerId === s.turnPeerId)?.nickname ?? '';
    const hint = this.reveal ? t('공개 중이에요')
      : act ? t('내 차례예요 — 칸을 눌러요')
        : me?.out ? t('탈락했어요 — 구경해요')
          : t('{0} 님 차례', who);

    this.footEl.innerHTML = `
      ${me && !me.out ? `<div class="pd-mine"><span class="pd-mine-label">${escapeHtml(t('내 주사위'))}</span>${dice}</div>` : ''}
      <button type="button" class="pd-btn dudo" id="pd-dudo" ${canCall ? '' : 'disabled'}>${escapeHtml(t('아냐!'))}</button>
      <button type="button" class="pd-btn calza" id="pd-calza" ${canCall ? '' : 'disabled'}>${escapeHtml(t('맞아!'))}</button>
      <span class="pd-hint">${escapeHtml(hint)}</span>
      <span class="pd-reject" id="pd-reject"></span>`;

    this.footEl.querySelector('#pd-dudo')?.addEventListener('click', () => this.cb.onCall('dudo'));
    this.footEl.querySelector('#pd-calza')?.addEventListener('click', () => this.cb.onCall('calza'));

    if (this.rolling) this.spinOnce();
  }

  /** 굴리는 연출 — 눈을 몇 번 바꿔 그리다가 진짜 값에서 멈춘다 */
  private spinOnce(): void {
    if (this.rollTimer !== null) return;
    this.rollSpins = 0;
    this.rollTimer = window.setInterval(() => {
      this.rollSpins += 1;
      if (this.rollSpins >= 7) {
        window.clearInterval(this.rollTimer!);
        this.rollTimer = null;
        this.rolling = false;
      }
      this.renderFoot();
    }, 70);
  }
}
