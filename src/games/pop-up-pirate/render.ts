/**
 * 통아저씨 보드 — DOM + CSS 3D
 *
 * 캔버스를 숨기고 그 부모에 붙인다 (페루도·브루마블과 같은 방식).
 *
 * ## 통을 CSS 로 세우는 법
 * 세로 널빤지 24장을 `rotateY(i×15°) translateZ(R)` 로 둘러 세워 원기둥을 만든다.
 * three.js 를 안 쓴 건 통이 단순한 원기둥이고 카메라도 고정이라 얻을 게 그림자
 * 정도뿐인데 의존성이 150KB 넘게 붙기 때문이다.
 *
 * 가림 처리는 `backface-visibility: hidden` 이 공짜로 해준다 — 뒤로 돌아간 널빤지는
 * 앞면이 카메라 반대쪽을 보게 되어 저절로 사라진다. 바깥에서 통을 보면 앞쪽 절반만
 * 보이는 게 맞으니 이게 정확한 동작이다.
 *
 * 명암은 손으로 계산해 입힌다. **이게 빠지면 원통이 아니라 납작한 띠로 보인다.**
 *
 * ## 누설 금지
 * **당첨 칸은 호스트만 안다.** 이 렌더러는 `setSpySlot()` 으로 받았을 때만 표시하고,
 * 그 호출은 관전자에게만 간다 (index.ts 참고). 그 밖에 "여기는 안전해요" 같은
 * 힌트는 어떤 형태로도 그리지 않는다 — 수를 알려주는 건 게임을 망치는 일이다.
 */

import { SLOTS, COLUMNS, slotRow, slotAngleDeg } from './rules';
import type { PublicState, PopPayload } from './netSync';
import { escapeHtml } from '../../ui/escape';
import { t } from '../../core/i18n';

export interface PirateCallbacks {
  onStab(slot: number): void;
}

/** 통 나무색 — 게임 고유 아트라 theme.css 변수를 쓰지 않는다 (페루도 보드와 같은 취급) */
const WOOD_LIGHT = '#c98c4b';
const WOOD = '#b5793c';
const WOOD_DARK = '#8a5526';
const HOOP = '#7d828a';

/** 앞쪽 몇 도까지 클릭을 받을지. 옆으로 누운 구멍은 정확히 누르기 어려워 오조작이 된다 */
const CLICKABLE_HALF_ANGLE = 75;
/** 칼이 위로 들린 각도. 0 이면 앞쪽 칼이 카메라를 정면으로 찔러 안 보인다 */
const SWORD_TILT_DEG = 22;
/** 카메라가 통을 살짝 내려다본다 */
const SCENE_TILT_DEG = 12;
/** 드래그 1px 당 도는 각도 */
const DRAG_DEG_PER_PX = 0.45;
/** 화살표 버튼 한 번에 한 방향 */
const STEP_DEG = 360 / COLUMNS;

/** 널빤지 한 장이 차지하는 각도의 절반 — 폭을 구할 때 쓴다 */
const HALF_STAVE_RAD = Math.PI / SLOTS;

const normalizeDeg = (d: number): number => ((d % 360) + 540) % 360 - 180;

function pirateSVG(): string {
  // 검은수염. 이모지를 안 쓰는 프로젝트라 전부 인라인 SVG 다.
  return `
    <svg viewBox="0 0 120 140" width="100%" height="100%" aria-hidden="true">
      <ellipse cx="60" cy="132" rx="26" ry="7" fill="#00000022"/>
      <path d="M38 60 Q36 104 60 118 Q84 104 82 60 Z" fill="#2b2b33"/>
      <circle cx="60" cy="52" r="30" fill="#f2c9a0"/>
      <path d="M30 46 Q60 22 90 46 Q90 30 60 26 Q30 30 30 46 Z" fill="#cf3b4e"/>
      <circle cx="42" cy="38" r="2.6" fill="#ffe9ec"/>
      <circle cx="60" cy="33" r="2.6" fill="#ffe9ec"/>
      <circle cx="78" cy="38" r="2.6" fill="#ffe9ec"/>
      <path d="M34 60 Q60 118 86 60 Q74 72 60 72 Q46 72 34 60 Z" fill="#2b2b33"/>
      <circle cx="49" cy="53" r="3.4" fill="#2b2b33"/>
      <circle cx="71" cy="53" r="3.4" fill="#2b2b33"/>
      <path d="M56 58 Q60 64 64 58" fill="none" stroke="#d99a72" stroke-width="2.4" stroke-linecap="round"/>
    </svg>
  `;
}

function swordSVG(color: string): string {
  // 손잡이가 바깥(오른쪽), 날이 안쪽(왼쪽). 통에 박히면 날은 안 보인다.
  return `
    <svg viewBox="0 0 100 24" width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 12 L46 7 L46 17 Z" fill="#dfe4ea"/>
      <rect x="46" y="4" width="8" height="16" rx="2" fill="#5d6471"/>
      <rect x="54" y="9" width="34" height="6" rx="3" fill="${color}"/>
      <circle cx="92" cy="12" r="7" fill="${color}"/>
      <circle cx="92" cy="12" r="3" fill="#ffffff55"/>
    </svg>
  `;
}

const CSS = `
.pp-screen{position:absolute;inset:0;display:flex;flex-direction:column;gap:8px;
  padding:10px 12px;box-sizing:border-box;overflow:hidden;
  font-family:'Pretendard','Apple SD Gothic Neo','Noto Sans KR',system-ui,sans-serif;}

.pp-top{display:flex;align-items:center;justify-content:center;gap:14px;flex:0 0 auto;
  min-height:30px;font-size:15px;font-weight:700;color:var(--text-main);}
.pp-turn{padding:4px 12px;border-radius:999px;background:var(--bg-inset);border:1px solid var(--border-soft);}
.pp-turn.is-me{background:var(--highlight-soft);border-color:var(--highlight);color:var(--highlight-ink);}
.pp-clock{font-variant-numeric:tabular-nums;color:var(--text-muted);font-weight:600;}
.pp-clock.urgent{color:var(--danger);}
.pp-count{color:var(--text-muted);font-weight:600;}

.pp-stage{flex:1 1 auto;position:relative;display:flex;align-items:safe center;justify-content:safe center;
  min-height:0;touch-action:none;user-select:none;}
.pp-scene{position:relative;perspective:1200px;}
.pp-world{position:relative;transform-style:preserve-3d;}

.pp-barrel{position:absolute;left:50%;top:50%;transform-style:preserve-3d;}
.pp-stave{position:absolute;left:0;top:0;backface-visibility:hidden;
  background:linear-gradient(180deg,${WOOD_DARK} 0 6%,${HOOP} 6% 12%,${WOOD} 12% 44%,
    ${WOOD_LIGHT} 44% 56%,${WOOD} 56% 88%,${HOOP} 88% 94%,${WOOD_DARK} 94% 100%);
  box-shadow:inset -1px 0 0 #00000022;}

.pp-hole{position:absolute;left:0;top:0;backface-visibility:hidden;border-radius:50%;
  background:radial-gradient(ellipse at 50% 35%,#120a04 0 60%,#3a2412 100%);
  box-shadow:inset 0 2px 3px #00000099,0 1px 0 #ffffff22;cursor:default;}
.pp-hole.hot{cursor:pointer;box-shadow:inset 0 2px 3px #00000099,0 0 0 3px var(--highlight);}
.pp-hole.hot:hover{box-shadow:inset 0 2px 3px #00000099,0 0 0 4px var(--highlight),0 0 14px var(--highlight);}
.pp-hole.spy{box-shadow:inset 0 2px 3px #00000099,0 0 0 4px #e2245e,0 0 16px #e2245ecc;}

.pp-sword{position:absolute;left:0;top:0;pointer-events:none;}
@keyframes pp-stab{from{transform:translateX(26px) scale(1.04);opacity:.4}to{transform:none;opacity:1}}
.pp-sword.fresh>div{animation:pp-stab .25s cubic-bezier(.2,.9,.3,1.2);}

.pp-lid{position:absolute;left:0;top:0;border-radius:50%;
  background:radial-gradient(ellipse at 42% 36%,${WOOD_LIGHT} 0 30%,${WOOD} 55%,${WOOD_DARK} 100%);
  box-shadow:inset 0 0 0 4px ${HOOP},0 2px 6px #00000044;transition:transform .5s cubic-bezier(.3,1.6,.5,1),opacity .5s;}
.pp-pirate{position:absolute;left:0;top:0;pointer-events:none;
  transition:transform .55s cubic-bezier(.17,1.5,.4,1);}

.pp-rot{position:absolute;top:50%;transform:translateY(-50%);width:38px;height:56px;
  display:flex;align-items:center;justify-content:center;cursor:pointer;
  border:1px solid var(--border);border-radius:12px;background:var(--bg-card);color:var(--text-main);}
.pp-rot:hover{background:var(--accent-soft);border-color:var(--accent);}
.pp-rot.l{left:2px}.pp-rot.r{right:2px}

.pp-banner{position:absolute;left:50%;top:14%;transform:translateX(-50%);
  padding:10px 20px;border-radius:14px;background:var(--danger);color:#fff;
  font-size:21px;font-weight:800;white-space:nowrap;box-shadow:0 6px 18px #0003;opacity:0;
  transition:opacity .25s;pointer-events:none;}
.pp-banner.on{opacity:1}

.pp-players{flex:0 0 auto;display:flex;flex-wrap:wrap;gap:6px 12px;justify-content:center;
  min-height:22px;font-size:13px;color:var(--text-muted);}
.pp-p{display:flex;align-items:center;gap:5px;}
.pp-dot{width:10px;height:10px;border-radius:50%;flex:0 0 auto;}
.pp-p.now{color:var(--text-main);font-weight:700;}
.pp-p.gone{opacity:.4;text-decoration:line-through;}

@keyframes pp-shake{
  0%,100%{transform:translate(0,0)}
  20%{transform:translate(-7px,3px)}40%{transform:translate(6px,-4px)}
  60%{transform:translate(-5px,-2px)}80%{transform:translate(4px,3px)}}
.pp-shake{animation:pp-shake .4s;}
`;

export class PirateRenderer {
  private root: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private canvasDisplay: string;
  private stageEl!: HTMLElement;
  private sceneEl!: HTMLElement;
  private worldEl!: HTMLElement;
  private barrelEl!: HTMLElement;
  private lidEl!: HTMLElement;
  private pirateEl!: HTMLElement;
  private topEl!: HTMLElement;
  private playersEl!: HTMLElement;
  private bannerEl!: HTMLElement;

  private staves: HTMLElement[] = [];
  private holes: HTMLElement[] = [];
  /** 이미 그린 칼. 상태를 다시 받아도 기존 칼이 다시 꽂히면 안 된다 */
  private swordEls = new Map<number, HTMLElement>();

  /** 통 회전각(도). 0 이면 0번 방향이 정면 */
  private spin = 0;
  private R = 150;
  private H = 250;
  private swordLen = 64;
  private rowGap = 42;

  private state: PublicState | null = null;
  private myPeerId = '';
  private spySlot: number | null = null;
  private popped: PopPayload | null = null;

  private ro!: ResizeObserver;
  private tick: number;
  private dragId: number | null = null;
  private dragX = 0;
  private dragMoved = false;

  constructor(canvas: HTMLCanvasElement, private cb: PirateCallbacks) {
    if (!document.getElementById('pp-style')) {
      const st = document.createElement('style');
      st.id = 'pp-style';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    this.canvas = canvas;
    this.canvasDisplay = canvas.style.display;
    canvas.style.display = 'none';

    this.root = document.createElement('div');
    this.root.className = 'pp-screen';
    this.root.innerHTML = `
      <div class="pp-top" id="pp-top"></div>
      <div class="pp-stage" id="pp-stage">
        <div class="pp-scene" id="pp-scene">
          <div class="pp-world" id="pp-world">
            <div class="pp-barrel" id="pp-barrel"></div>
            <div class="pp-lid" id="pp-lid"></div>
            <div class="pp-pirate" id="pp-pirate">${pirateSVG()}</div>
          </div>
        </div>
        <div class="pp-rot l" id="pp-rot-l">${arrowSVG('l')}</div>
        <div class="pp-rot r" id="pp-rot-r">${arrowSVG('r')}</div>
        <div class="pp-banner" id="pp-banner"></div>
      </div>
      <div class="pp-players" id="pp-players"></div>
    `;
    const parent = canvas.parentElement;
    if (parent) {
      if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
      parent.appendChild(this.root);
    }

    const q = <T extends HTMLElement>(id: string): T => this.root.querySelector<T>('#' + id)!;
    this.stageEl = q('pp-stage');
    this.sceneEl = q('pp-scene');
    this.worldEl = q('pp-world');
    this.barrelEl = q('pp-barrel');
    this.lidEl = q('pp-lid');
    this.pirateEl = q('pp-pirate');
    this.topEl = q('pp-top');
    this.playersEl = q('pp-players');
    this.bannerEl = q('pp-banner');

    this.buildBarrel();
    this.bindInput();
    this.layout();
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(this.root);
    // 남은 시간만 0.5초마다. 통 전체를 다시 그리진 않는다
    this.tick = window.setInterval(() => this.renderTop(), 500);
  }

  setMyPeerId(id: string): void { this.myPeerId = id; }

  setState(s: PublicState): void {
    this.state = s;
    this.renderSwords();
    this.renderTop();
    this.renderPlayers();
    this.applySpin();
  }

  /** 관전자에게만 호출된다. 그 외에는 null 이라 아무 일도 안 일어난다 */
  setSpySlot(slot: number | null): void {
    this.spySlot = slot;
    this.applySpin();
  }

  playPop(p: PopPayload): void {
    if (this.popped) return;
    this.popped = p;

    // 터진 칸을 정면으로 돌려준다 — 어디서 터졌는지 못 보면 허무하다
    this.spin = -slotAngleDeg(p.slot);
    this.barrelEl.style.transition = 'transform .45s ease-out';
    this.applySpin();

    window.setTimeout(() => {
      // 뚜껑이 날아가고
      this.lidEl.style.transform = `${this.lidTransform()} translateZ(170px) rotate(28deg)`;
      this.lidEl.style.opacity = '0';
      // 아저씨가 솟았다가 흔들리며 멈춘다 (overshoot 없이 멈추면 장난감 느낌이 안 난다)
      this.pirateEl.style.transform = `${this.pirateTransform()} translateY(${-this.H * 0.78}px)`;
      this.stageEl.classList.add('pp-shake');
      this.bannerEl.textContent = t('{0} 님이 터뜨렸어요!', p.byNickname);
      this.bannerEl.classList.add('on');
      window.setTimeout(() => this.stageEl.classList.remove('pp-shake'), 450);
    }, 480);

    this.renderTop();
    this.applySpin();
  }

  destroy(): void {
    window.clearInterval(this.tick);
    this.ro?.disconnect();
    this.root.remove();
    this.canvas.style.display = this.canvasDisplay;
  }

  // ────────────────────── 통 만들기 ──────────────────────

  private buildBarrel(): void {
    for (let i = 0; i < SLOTS; i += 1) {
      const st = document.createElement('div');
      st.className = 'pp-stave';
      this.barrelEl.appendChild(st);
      this.staves.push(st);
    }
    for (let s = 0; s < SLOTS; s += 1) {
      const h = document.createElement('div');
      h.className = 'pp-hole';
      h.dataset['slot'] = String(s);
      this.barrelEl.appendChild(h);
      this.holes.push(h);
    }
  }

  /**
   * 통을 남은 자리에 맞춘다.
   *
   * CSS `aspect-ratio` 를 쓰면 높이가 정해졌을 때 폭 제약을 무시해서 넘친다
   * (페루도에서 겪은 것). 그래서 재서 px 로 직접 박는다.
   * 세로는 통 높이뿐 아니라 **아저씨가 솟을 자리**까지 계산에 넣어야 한다.
   */
  private layout(): void {
    const availW = Math.max(160, this.stageEl.clientWidth - 96);  // 양옆 회전 버튼 자리
    const availH = Math.max(140, this.stageEl.clientHeight);

    // 가로: 통 지름 + 양쪽으로 뻗은 칼. 세로: 통 높이 + 아저씨가 솟을 여유
    // (H = 1.74R, 솟는 높이 0.78H, 머리 크기까지 더해 대략 2.9R)
    const R = Math.min(availW / 2.9, availH / 2.95);
    this.R = Math.max(70, Math.floor(R));
    this.H = Math.floor(this.R * 1.74);
    this.swordLen = Math.round(this.R * 0.46);
    this.rowGap = Math.round(this.H * 0.17);

    this.sceneEl.style.width = `${this.R * 2.9}px`;
    this.sceneEl.style.height = `${this.R * 2.95}px`;
    this.worldEl.style.width = '100%';
    this.worldEl.style.height = '100%';
    this.worldEl.style.transform = `rotateX(${-SCENE_TILT_DEG}deg)`;

    // 널빤지 폭은 2·R·tan(π/24) 라야 틈 없이 맞물린다
    const staveW = Math.ceil(2 * this.R * Math.tan(HALF_STAVE_RAD)) + 1;
    for (const st of this.staves) {
      st.style.width = `${staveW}px`;
      st.style.height = `${this.H}px`;
      st.style.marginLeft = `${-staveW / 2}px`;
      st.style.marginTop = `${-this.H / 2}px`;
    }

    const holeD = Math.max(12, Math.round(this.R * 0.17));
    for (const h of this.holes) {
      h.style.width = `${holeD}px`;
      h.style.height = `${holeD}px`;
      h.style.marginLeft = `${-holeD / 2}px`;
      h.style.marginTop = `${-holeD / 2}px`;
    }

    const lidD = this.R * 2;
    this.lidEl.style.width = `${lidD}px`;
    this.lidEl.style.height = `${lidD}px`;
    this.lidEl.style.marginLeft = `${-this.R}px`;
    this.lidEl.style.marginTop = `${-this.R}px`;
    this.lidEl.style.left = '50%';
    this.lidEl.style.top = '50%';
    this.lidEl.style.transform = this.lidTransform();

    const pw = Math.round(this.R * 1.05);
    this.pirateEl.style.width = `${pw}px`;
    this.pirateEl.style.height = `${Math.round(pw * 140 / 120)}px`;
    this.pirateEl.style.left = '50%';
    this.pirateEl.style.top = '50%';
    this.pirateEl.style.marginLeft = `${-pw / 2}px`;
    this.pirateEl.style.transform = this.pirateTransform();

    for (const [slot, el] of this.swordEls) this.sizeSword(slot, el);
    this.applySpin();
  }

  /** 통 윗면 — 눕혀서 뚜껑으로 쓴다 */
  private lidTransform(): string {
    return `translateY(${-this.H / 2}px) rotateX(90deg)`;
  }

  /** 아저씨는 **회전 그룹 밖**이다. 통 축 위라 돌려봤자 제자리고, 고정이 훨씬 잘 보인다 */
  private pirateTransform(): string {
    const h = Math.round(this.R * 1.05 * 140 / 120);
    return `translateY(${-this.H / 2 - h * 0.62}px)`;
  }

  // ────────────────────── 회전 ──────────────────────

  private bindInput(): void {
    this.stageEl.addEventListener('pointerdown', (e) => {
      this.dragId = e.pointerId;
      this.dragX = e.clientX;
      this.dragMoved = false;
      this.barrelEl.style.transition = 'none';
      this.stageEl.setPointerCapture(e.pointerId);
    });
    this.stageEl.addEventListener('pointermove', (e) => {
      if (this.dragId !== e.pointerId) return;
      const dx = e.clientX - this.dragX;
      if (Math.abs(dx) > 3) this.dragMoved = true;
      this.dragX = e.clientX;
      this.spin += dx * DRAG_DEG_PER_PX;
      this.applySpin();
    });
    const endDrag = (e: PointerEvent): void => {
      if (this.dragId !== e.pointerId) return;
      this.dragId = null;
    };
    this.stageEl.addEventListener('pointerup', endDrag);
    this.stageEl.addEventListener('pointercancel', endDrag);

    this.root.querySelector('#pp-rot-l')!.addEventListener('click', () => this.step(-1));
    this.root.querySelector('#pp-rot-r')!.addEventListener('click', () => this.step(1));

    // 구멍 클릭. 드래그로 돌린 직후의 클릭은 무시한다 (돌리다 손 떼면 꽂혀버린다)
    this.barrelEl.addEventListener('click', (e) => {
      if (this.dragMoved) { this.dragMoved = false; return; }
      const el = (e.target as HTMLElement).closest<HTMLElement>('.pp-hole');
      if (!el || !el.classList.contains('hot')) return;
      this.cb.onStab(Number(el.dataset['slot']));
    });
  }

  private step(dir: number): void {
    this.barrelEl.style.transition = 'transform .28s ease-out';
    this.spin += dir * STEP_DEG;
    this.applySpin();
  }

  /**
   * 회전을 화면에 반영한다.
   *
   * 널빤지 명암을 여기서 계산한다 — `cos(널빤지각 + spin)` 이 카메라를 보는 정도다.
   * 이게 없으면 통이 원통으로 안 보인다.
   */
  private applySpin(): void {
    this.barrelEl.style.transform = `rotateY(${this.spin}deg)`;

    for (let i = 0; i < this.staves.length; i += 1) {
      const st = this.staves[i]!;
      const facing = Math.cos(((i * (360 / SLOTS) + this.spin) * Math.PI) / 180);
      st.style.transform = `rotateY(${i * (360 / SLOTS)}deg) translateZ(${this.R}px)`;
      st.style.filter = `brightness(${(0.45 + 0.55 * Math.max(0, facing)).toFixed(3)})`;
    }

    const filled = new Set((this.state?.swords ?? []).map((s) => s.slot));
    const myTurn = !!this.state
      && !this.state.over
      && !this.popped
      && this.state.turnPeerId === this.myPeerId;

    for (let s = 0; s < this.holes.length; s += 1) {
      const h = this.holes[s]!;
      h.style.transform =
        `rotateY(${slotAngleDeg(s)}deg) translateZ(${this.R}px) translateY(${this.rowOffset(s)}px)`;
      // 앞쪽 구멍만 누를 수 있다. 옆으로 누운 건 정확히 못 눌러 오조작이 된다
      const rel = normalizeDeg(slotAngleDeg(s) + this.spin);
      const hot = myTurn && !filled.has(s) && Math.abs(rel) <= CLICKABLE_HALF_ANGLE;
      h.classList.toggle('hot', hot);
      h.classList.toggle('spy', this.spySlot === s || this.popped?.slot === s);
    }

    for (const [slot, el] of this.swordEls) {
      el.style.transform = this.swordTransform(slot);
      const facing = Math.cos(((slotAngleDeg(slot) + this.spin) * Math.PI) / 180);
      el.style.filter = `brightness(${(0.55 + 0.45 * Math.max(0, facing)).toFixed(3)})`;
    }
  }

  /** 단(0=아래, 1=위)을 통 중심 기준 위아래로 벌린다 */
  private rowOffset(slot: number): number {
    return slotRow(slot) === 0 ? this.rowGap : -this.rowGap;
  }

  /**
   * 칼 변환.
   *
   * `translateZ` 로 통 표면 밖으로 밀어낸 뒤 `rotateY(90deg)` 로 눕힌다 —
   * 이게 요소의 가로축(X)을 반지름 방향(Z)으로 돌려서, 가로로 그린 칼이 통에서
   * 바깥으로 뻗는다. `rotateX` 로 위로 들어주지 않으면 **앞쪽 칼이 카메라를
   * 정면으로 찔러 안 보인다.**
   */
  private swordTransform(slot: number): string {
    return `rotateY(${slotAngleDeg(slot)}deg)`
      + ` translateZ(${this.R + this.swordLen / 2}px)`
      + ` translateY(${this.rowOffset(slot)}px)`
      + ` rotateY(90deg) rotateX(${-SWORD_TILT_DEG}deg)`;
  }

  private sizeSword(slot: number, el: HTMLElement): void {
    const h = Math.max(8, Math.round(this.swordLen * 0.26));
    el.style.width = `${this.swordLen}px`;
    el.style.height = `${h}px`;
    el.style.marginLeft = `${-this.swordLen / 2}px`;
    el.style.marginTop = `${-h / 2}px`;
    el.style.transform = this.swordTransform(slot);
  }

  // ────────────────────── 그리기 ──────────────────────

  /** 새로 꽂힌 칼만 추가한다. 상태를 다시 받을 때마다 전부 다시 꽂히면 안 된다 */
  private renderSwords(): void {
    const s = this.state;
    if (!s) return;
    const colorOf = (peerId: string): string =>
      s.players.find((p) => p.peerId === peerId)?.color ?? '#888';

    for (const sw of s.swords) {
      if (this.swordEls.has(sw.slot)) continue;
      const el = document.createElement('div');
      el.className = 'pp-sword fresh';
      el.style.left = '50%';
      el.style.top = '50%';
      el.innerHTML = `<div style="width:100%;height:100%">${swordSVG(colorOf(sw.by))}</div>`;
      this.sizeSword(sw.slot, el);
      this.barrelEl.appendChild(el);
      this.swordEls.set(sw.slot, el);
      window.setTimeout(() => el.classList.remove('fresh'), 300);
    }
  }

  private renderTop(): void {
    const s = this.state;
    if (!s) { this.topEl.innerHTML = `<span class="pp-clock">${t('기다리는 중…')}</span>`; return; }

    if (this.popped || s.over) {
      this.topEl.innerHTML = `<span class="pp-turn">${t('끝났어요')}</span>`;
      return;
    }

    const me = s.turnPeerId === this.myPeerId;
    const who = s.players.find((p) => p.peerId === s.turnPeerId)?.nickname ?? '';
    const left = Math.max(0, Math.ceil((s.turnEndsAt - Date.now()) / 1000));
    const turnText = me ? t('내 차례') : t('{0} 님 차례', who);

    this.topEl.innerHTML = `
      <span class="pp-turn ${me ? 'is-me' : ''}">${escapeHtml(turnText)}</span>
      <span class="pp-clock ${left <= 5 ? 'urgent' : ''}">${left}${t('초')}</span>
      <span class="pp-count">${t('칼 {0} / {1}', s.swords.length, SLOTS)}</span>
    `;
  }

  private renderPlayers(): void {
    const s = this.state;
    if (!s) { this.playersEl.innerHTML = ''; return; }
    this.playersEl.innerHTML = s.players.map((p) => {
      const cls = [p.gone ? 'gone' : '', p.peerId === s.turnPeerId && !s.over ? 'now' : ''].join(' ');
      return `<span class="pp-p ${cls}">
        <span class="pp-dot" style="background:${p.color}"></span>${escapeHtml(p.nickname)}
      </span>`;
    }).join('');
  }
}

function arrowSVG(dir: 'l' | 'r'): string {
  const d = dir === 'l' ? 'M15 6 L9 12 L15 18' : 'M9 6 L15 12 L9 18';
  return `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
    <path d="${d}" fill="none" stroke="currentColor" stroke-width="2.4"
      stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
