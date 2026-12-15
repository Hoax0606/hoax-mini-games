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

import { SLOTS, COLUMNS, ROWS, slotColumn, slotRow, slotAngleDeg } from './rules';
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
/**
 * 칼이 위로 들린 각도.
 *
 * 작게 두면 **정면 구멍의 칼이 카메라를 그대로 찔러서** 선 하나로 납작해진다
 * (22도로 해봤더니 거의 안 보였다). 40도쯤 세워야 앞칼도 비스듬한 막대로 읽힌다.
 */
const SWORD_TILT_SIDE_DEG = 26;
/**
 * 정면 구멍 칼을 얼마나 더 세울지.
 *
 * 옆쪽 칼은 길이가 화면에 그대로 비치지만 **정면 칼은 길이 방향이 카메라를
 * 향해서** 아무리 그려도 짧게 뭉친다. 26도로 두면 길이의 30% 남짓밖에 안 보여
 * 옆 칼과 차이가 너무 크다. 정면에 가까울수록 더 세워서 보이는 길이를 맞춘다.
 * 통을 돌리면 앞으로 오는 칼이 스르륵 들리는데, 그게 오히려 연출처럼 보인다.
 */
const SWORD_TILT_FRONT_DEG = 48;

/**
 * 통 높이 / 반지름. 실물 통아저씨는 키보다 폭이 넓은 **뭉툭한** 통이다.
 * 길쭉하게 만들면 아저씨가 솟을 자리까지 세로로 밀려서 통 자체가 작아진다.
 */
const BARREL_H_RATIO = 1.5;
/** 아저씨 폭 / 통 반지름 */
const PIRATE_W_RATIO = 0.95;
/** 아저씨 SVG 비율 (viewBox 120/120) */
const PIRATE_ASPECT = 1;
/** 쉴 때 통 위로 올라와 있는 정도 (아저씨 높이 기준). 수염까지 보여야 한다 */
const PIRATE_SIT = 0.72;
/** 터질 때 더 솟는 정도 (아저씨 높이 기준) */
const PIRATE_POP_RISE = 0.7;
/**
 * 통 아래로 더 비워둘 자리 (통 반지름 기준).
 * 바닥 매트가 통보다 넓은 데다 기울임 때문에 앞쪽이 통 바닥보다 더 내려온다.
 */
const FLOOR_ROOM_R = 0.55;
/** 카메라가 통을 살짝 내려다본다 */
const SCENE_TILT_DEG = 12;
/** 드래그 1px 당 도는 각도 */
const DRAG_DEG_PER_PX = 0.45;
/** 이만큼까지 움직인 건 누른 것으로 친다. 손 떨림으로 꽂기가 씹히면 안 된다 */
const DRAG_SLOP_PX = 8;
/** 화살표 버튼 한 번에 한 방향 */
const STEP_DEG = 360 / COLUMNS;

/** 널빤지 한 장이 차지하는 각도의 절반 — 폭을 구할 때 쓴다 */
const HALF_STAVE_RAD = Math.PI / SLOTS;

const normalizeDeg = (d: number): number => ((d % 360) + 540) % 360 - 180;

function pirateSVG(): string {
  // 검은수염. 이모지를 안 쓰는 프로젝트라 전부 인라인 SVG 다.
  //
  // **머리와 수염으로 상자를 꽉 채운다.** 몸통까지 그리면 그 몫만큼 요소가 길어지고,
  // 아래쪽은 어차피 통과 뚜껑에 가려서 안 보이는데 솟을 자리만 더 잡아먹는다.
  // 그리고 **수염이 얼굴만큼 커야** 해적으로 읽힌다 — 작으면 그냥 아기로 보인다.
  return `
    <svg viewBox="0 0 120 120" width="100%" height="100%" aria-hidden="true">
      <path d="M24 86 Q18 112 60 118 Q102 112 96 86 Z" fill="#eef2f7"/>
      <path d="M22 95 Q20 99 19.4 103 L100.6 103 Q100 99 98 95 Z" fill="#2e6fd9"/>
      <path d="M20 110 Q38 116 60 118 Q82 116 100 110 L100 114 Q80 119 60 119 Q40 119 20 114 Z" fill="#2e6fd9"/>
      <path d="M22 62 Q24 106 60 114 Q96 106 98 62 Q90 76 60 76 Q30 76 22 62 Z" fill="#23232b"/>
      <circle cx="60" cy="50" r="30" fill="#f2c9a0"/>
      <path d="M24 64 Q30 102 60 110 Q90 102 96 64 Q84 80 60 80 Q36 80 24 64 Z" fill="#2b2b33"/>
      <path d="M28 47 Q60 19 92 47 Q93 25 60 21 Q27 25 28 47 Z" fill="#cf3b4e"/>
      <path d="M92 42 Q105 46 107 58 Q97 54 91 52 Z" fill="#b22f41"/>
      <circle cx="41" cy="36" r="2.8" fill="#ffe9ec"/>
      <circle cx="60" cy="30" r="2.8" fill="#ffe9ec"/>
      <circle cx="79" cy="36" r="2.8" fill="#ffe9ec"/>
      <path d="M37 52 Q45 47 53 52" fill="none" stroke="#23232b" stroke-width="3.6" stroke-linecap="round"/>
      <path d="M67 52 Q75 47 83 52" fill="none" stroke="#23232b" stroke-width="3.6" stroke-linecap="round"/>
      <circle cx="46" cy="59" r="3.6" fill="#23232b"/>
      <circle cx="74" cy="59" r="3.6" fill="#23232b"/>
      <circle cx="47.2" cy="57.8" r="1.2" fill="#fff"/>
      <circle cx="75.2" cy="57.8" r="1.2" fill="#fff"/>
      <path d="M56 65 Q60 71 64 65" fill="none" stroke="#d99a72" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M50 78 Q60 87 70 78 Q60 83 50 78 Z" fill="#8c3b3b"/>
    </svg>
  `;
}

function swordSVG(color: string): string {
  // **왼쪽 끝(x=0)이 구멍 자리다.** 날은 거의 통 속에 들어가 있으니 조금만 내놓고,
  // 밖으로 보이는 건 코등이·손잡이·끝동이다. 날을 길게 그리면 덜 꽂힌 것처럼 보인다.
  return `
    <svg viewBox="0 0 100 24" width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">
      <rect x="0" y="9.5" width="18" height="5" fill="#dfe4ea"/>
      <rect x="16" y="2" width="7" height="20" rx="2.5" fill="#5d6471"/>
      <rect x="23" y="8" width="58" height="8" rx="4" fill="${color}"/>
      <rect x="23" y="9" width="58" height="2.6" rx="1.3" fill="#ffffff44"/>
      <circle cx="89" cy="12" r="9" fill="${color}"/>
      <circle cx="86.5" cy="9.5" r="3" fill="#ffffff66"/>
    </svg>
  `;
}

const CSS = `
.pp-screen{position:absolute;inset:0;display:flex;padding:8px 10px;box-sizing:border-box;
  overflow:hidden;
  font-family:'Pretendard','Apple SD Gothic Neo','Noto Sans KR',system-ui,sans-serif;}

/* 차례 표시와 사람 목록을 통 화면 **안에** 띄운다.
   아저씨가 솟을 자리라 위쪽이 비어 있는데, 밖에 두면 그만큼 통이 더 작아지고
   빈 자리는 빈 자리대로 남는다 */
.pp-top{position:absolute;left:0;right:0;top:12px;z-index:3;
  display:flex;align-items:center;justify-content:center;gap:12px;
  font-size:15px;font-weight:700;color:var(--text-main);pointer-events:none;}
.pp-turn{padding:5px 14px;border-radius:999px;background:#ffffffdd;
  border:1px solid var(--border-soft);box-shadow:0 2px 6px #3a6b6322;}
.pp-turn.is-me{background:var(--highlight-soft);border-color:var(--highlight);color:var(--highlight-ink);}
.pp-clock{font-variant-numeric:tabular-nums;color:var(--text-muted);font-weight:600;}
.pp-clock.urgent{color:var(--danger);}
.pp-count{color:var(--text-muted);font-weight:600;}

.pp-stage{flex:1 1 auto;position:relative;display:flex;align-items:safe center;justify-content:safe center;
  padding-top:34px;padding-bottom:30px;box-sizing:border-box;
  min-height:0;touch-action:none;user-select:none;border-radius:18px;overflow:hidden;
  /* 썸네일 규약과 같은 청록→연노랑. 이 사이트는 산리오풍 파스텔이라
     어두운 무대를 깔면 통아저씨만 혼자 다른 게임처럼 보인다 */
  background:
    radial-gradient(ellipse 52% 38% at 50% 24%,#ffffffcc 0 45%,#0000 100%),
    linear-gradient(160deg,#ddf2ef 0%,#eaf6ee 45%,#fff8e1 100%);}
.pp-scene{position:relative;perspective:1200px;}
.pp-world{position:relative;transform-style:preserve-3d;}

/** 통이 놓인 바닥. 없으면 통이 허공에 떠 있는 것처럼 보인다 */
.pp-floor{position:absolute;left:50%;border-radius:50%;
  background:radial-gradient(ellipse at 50% 42%,#cfeae4 0 45%,#b3dbd3 78%,#9ccdc3 100%);
  box-shadow:0 0 0 5px #ffffffaa,0 6px 18px #3a6b6333;}
.pp-shadow{position:absolute;left:50%;border-radius:50%;
  background:radial-gradient(ellipse at 50% 50%,#3a6b6355 0 45%,#0000 72%);}

.pp-barrel{position:absolute;left:50%;top:50%;transform-style:preserve-3d;}
.pp-stave{position:absolute;left:0;top:0;backface-visibility:hidden;
  /* 가운데 밝은 띠를 두지 않는다 — 구멍 가운데 단이 그 위에 올라앉아 지저분해진다 */
  background:linear-gradient(180deg,${WOOD_DARK} 0 5%,${HOOP} 5% 11%,${WOOD} 11% 89%,
    ${HOOP} 89% 95%,${WOOD_DARK} 95% 100%);
  box-shadow:inset -1px 0 0 #00000018;}
/* 널빤지 명암. **filter: brightness() 를 쓰면 안 된다** — 필터가 걸린 요소는
   형제와의 3D 앞뒤 정렬에서 빠져서, 통 앞면에 꽂힌 칼이 널빤지에 먹혀 사라진다
   (실제로 칼이 통째로 안 보였다). 덧씌운 그늘이면 정렬을 안 건드린다 */
.pp-shade{position:absolute;inset:0;background:#2a1708;pointer-events:none;}

/* 널빤지 안에 들어가므로 3D 변환이 없다. 가림은 널빤지가 대신 해준다 */
.pp-hole{position:absolute;border-radius:50%;
  background:radial-gradient(ellipse at 50% 35%,#120a04 0 60%,#3a2412 100%);
  box-shadow:inset 0 2px 3px #00000099,0 1px 0 #ffffff22;cursor:default;}
.pp-hole.hot{cursor:pointer;box-shadow:inset 0 2px 3px #00000099,0 0 0 3px var(--highlight);}
.pp-hole.hot:hover{box-shadow:inset 0 2px 3px #00000099,0 0 0 4px var(--highlight),0 0 14px var(--highlight);}
.pp-hole.spy{box-shadow:inset 0 2px 3px #00000099,0 0 0 4px #e2245e,0 0 16px #e2245ecc;}

/* 기준점이 **칼 안쪽 끝**이다. 가운데(기본값)로 두면 기울이는 순간 안쪽 끝이
   구멍 위로 들려서 허공에 떠 있는 칼이 된다 */
.pp-sword{position:absolute;left:0;top:0;pointer-events:none;transform-origin:0 50%;}
@keyframes pp-stab{from{transform:translateX(26px) scale(1.04);opacity:.4}to{transform:none;opacity:1}}
.pp-sword.fresh>div{animation:pp-stab .25s cubic-bezier(.2,.9,.3,1.2);}

.pp-lid{position:absolute;left:50%;top:0;border-radius:50%;
  background:radial-gradient(ellipse at 42% 36%,${WOOD_LIGHT} 0 30%,${WOOD} 55%,${WOOD_DARK} 100%);
  box-shadow:inset 0 0 0 4px ${HOOP},0 2px 6px #00000044;transition:transform .5s cubic-bezier(.3,1.6,.5,1),opacity .5s;}
.pp-pirate{position:absolute;left:50%;top:0;pointer-events:none;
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

.pp-players{position:absolute;left:0;right:0;bottom:8px;z-index:3;
  display:flex;flex-wrap:wrap;gap:5px 8px;justify-content:center;
  font-size:13px;color:var(--text-muted);pointer-events:none;}
.pp-p{display:flex;align-items:center;gap:5px;padding:3px 10px;border-radius:999px;
  background:#ffffffcc;border:1px solid var(--border-soft);}
.pp-dot{width:9px;height:9px;border-radius:50%;flex:0 0 auto;}
.pp-p.now{color:var(--text-main);font-weight:700;
  background:var(--highlight-soft);border-color:var(--highlight);}
.pp-p.gone{opacity:.45;text-decoration:line-through;}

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
  private floorEl!: HTMLElement;
  private shadowEl!: HTMLElement;
  private lidEl!: HTMLElement;
  private pirateEl!: HTMLElement;
  private topEl!: HTMLElement;
  private playersEl!: HTMLElement;
  private bannerEl!: HTMLElement;

  private staves: HTMLElement[] = [];
  private shades: HTMLElement[] = [];
  private holes: HTMLElement[] = [];
  /** 이미 그린 칼. 상태를 다시 받아도 기존 칼이 다시 꽂히면 안 된다 */
  private swordEls = new Map<number, HTMLElement>();

  /** 통 회전각(도). 0 이면 0번 방향이 정면 */
  private spin = 0;
  private R = 150;
  private H = 250;
  private swordLen = 64;
  private rowGap = 42;
  /** 통 중심의 장면 안 Y 좌표. 위쪽은 아저씨가 솟을 자리로 비워둔다 */
  private cy = 0;

  private state: PublicState | null = null;
  private myPeerId = '';
  private spySlot: number | null = null;
  private popped: PopPayload | null = null;

  private ro!: ResizeObserver;
  private tick: number;
  private dragId: number | null = null;
  private dragX = 0;
  /** 누른 뒤 포인터가 움직인 총 거리. 이만큼 넘으면 꽂기가 아니라 돌리기다 */
  private dragDist = 0;
  /** 누르기 시작한 구멍. 떼었을 때 같은 구멍이어야 꽂는다 */
  private downHole: HTMLElement | null = null;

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
      <div class="pp-stage" id="pp-stage">
        <div class="pp-top" id="pp-top"></div>
        <div class="pp-scene" id="pp-scene">
          <div class="pp-world" id="pp-world">
            <div class="pp-floor" id="pp-floor"></div>
            <div class="pp-shadow" id="pp-shadow"></div>
            <div class="pp-barrel" id="pp-barrel"></div>
            <div class="pp-lid" id="pp-lid"></div>
            <div class="pp-pirate" id="pp-pirate">${pirateSVG()}</div>
          </div>
        </div>
        <div class="pp-rot l" id="pp-rot-l">${arrowSVG('l')}</div>
        <div class="pp-rot r" id="pp-rot-r">${arrowSVG('r')}</div>
        <div class="pp-banner" id="pp-banner"></div>
        <div class="pp-players" id="pp-players"></div>
      </div>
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
    this.floorEl = q('pp-floor');
    this.shadowEl = q('pp-shadow');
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
      this.pirateEl.style.transform =
        `${this.pirateTransform()} translateY(${-this.pirateH() * PIRATE_POP_RISE}px)`;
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

  /**
   * 널빤지 24장을 둘러 세우고, **구멍은 널빤지 안에 넣는다.**
   *
   * 구멍을 통에 직접 붙이면 `translateZ(R)` 이 널빤지 표면과 **정확히 같은 깊이**라
   * 어느 쪽이 앞인지 보장되지 않는다 (z-fighting). 실제로 구멍이 통째로 널빤지에
   * 먹혀서 안 보이는 일이 있었다. 자식으로 넣으면 같은 평면 안의 평범한 2D 겹침이
   * 되어 항상 널빤지 위에 그려지고, 뒤로 돌아갔을 때 사라지는 것도 널빤지의
   * `backface-visibility` 가 같이 처리해준다.
   */
  private buildBarrel(): void {
    const perColumn = SLOTS / COLUMNS;   // 구멍 한 줄이 널빤지 몇 장마다 오는지
    for (let i = 0; i < SLOTS; i += 1) {
      const st = document.createElement('div');
      st.className = 'pp-stave';
      // 그늘을 **먼저** 넣는다. 뒤에 들어올 구멍이 그 위에 그려져야 한다
      const shade = document.createElement('div');
      shade.className = 'pp-shade';
      st.appendChild(shade);
      this.barrelEl.appendChild(st);
      this.staves.push(st);
      this.shades.push(shade);
    }
    this.holes = new Array<HTMLElement>(SLOTS);
    for (let s = 0; s < SLOTS; s += 1) {
      const h = document.createElement('div');
      h.className = 'pp-hole';
      h.dataset['slot'] = String(s);
      // 구멍 줄의 각도는 널빤지 하나의 **한가운데**와 맞물린다 (45도 = 15도 × 3)
      this.staves[slotColumn(s) * perColumn]!.appendChild(h);
      this.holes[s] = h;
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
    // clientHeight 는 padding 을 포함한다. 차례 표시·사람 목록이 그 위에 떠 있으니 뺀다
    const cs = getComputedStyle(this.stageEl);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const availW = Math.max(160, this.stageEl.clientWidth - 96);  // 양옆 회전 버튼 자리
    const availH = Math.max(140, this.stageEl.clientHeight - padY);

    // 가로: 통 지름(2R) + 양쪽으로 뻗은 칼(각 0.54R) ≈ 3.1R
    //
    // 세로는 **역산한다.** 솟는 높이를 상수로 박아두면 아저씨 크기를 건드릴 때마다
    // 머리가 잘린다 (실제로 잘렸다). 통 위로 필요한 자리는
    //   통 절반 + (앉은 높이 + 요소 절반 + 솟는 높이) × 아저씨 높이
    // 이고, 거기에 기울임·원근 때문에 아래가 더 내려오는 몫을 조금 더 얹는다.
    const pirateH_R = PIRATE_W_RATIO * PIRATE_ASPECT;
    const aboveCenter_R = BARREL_H_RATIO / 2
      + (PIRATE_SIT + 0.5 + PIRATE_POP_RISE) * pirateH_R;
    // 아래쪽도 통 바닥이 끝이 아니다. **바닥 매트가 통보다 넓게 깔리고**,
    // 기울임 때문에 앞쪽 가장자리가 통 바닥보다 더 내려온다. 이걸 안 세면
    // 매트가 잘리고 통이 화면 맨 아래에 붙어 보인다.
    const belowCenter_R = BARREL_H_RATIO / 2 + FLOOR_ROOM_R;
    const sceneH_R = aboveCenter_R + belowCenter_R;

    const R = Math.min(availW / 3.2, availH / sceneH_R);
    this.R = Math.max(60, Math.floor(R));
    this.H = Math.round(this.R * BARREL_H_RATIO);
    this.swordLen = Math.round(this.R * 0.52);
    // 3단이 통 높이에 고루 퍼지되 위아래 테(5~11%, 89~95%)는 안 건드리는 간격.
    // **정면 칼이 윗칸 구멍을 가리지 않을 만큼**은 벌려야 한다
    this.rowGap = Math.round(this.H * 0.23);

    const sceneH = Math.round(sceneH_R * this.R);
    // 통 중심은 장면 **아래쪽**에 둔다. 가운데 두면 솟을 자리가 안 나온다
    this.cy = Math.round(aboveCenter_R * this.R);

    this.sceneEl.style.width = `${Math.round(this.R * 2.95)}px`;
    this.sceneEl.style.height = `${sceneH}px`;
    this.worldEl.style.width = '100%';
    this.worldEl.style.height = '100%';
    this.worldEl.style.transform = `rotateX(${-SCENE_TILT_DEG}deg)`;

    for (const el of [this.barrelEl, this.lidEl, this.pirateEl, this.floorEl, this.shadowEl]) {
      el.style.top = `${this.cy}px`;
    }

    // 바닥 매트 — 통보다 넓게 깔아야 놓인 것처럼 보인다
    const floorW = Math.round(this.R * 2.9);
    const floorH = Math.round(this.R * 2.9);
    this.floorEl.style.width = `${floorW}px`;
    this.floorEl.style.height = `${floorH}px`;
    this.floorEl.style.marginLeft = `${-floorW / 2}px`;
    this.floorEl.style.marginTop = `${-floorH / 2}px`;
    this.floorEl.style.transform = `translateY(${this.H / 2}px) rotateX(90deg)`;

    const shW = Math.round(this.R * 2.3);
    const shH = Math.round(this.R * 2.3);
    this.shadowEl.style.width = `${shW}px`;
    this.shadowEl.style.height = `${shH}px`;
    this.shadowEl.style.marginLeft = `${-shW / 2}px`;
    this.shadowEl.style.marginTop = `${-shH / 2}px`;
    this.shadowEl.style.transform = `translateY(${this.H / 2 - 1}px) rotateX(90deg)`;

    // 널빤지 폭은 2·R·tan(π/24) 라야 틈 없이 맞물린다
    const staveW = Math.ceil(2 * this.R * Math.tan(HALF_STAVE_RAD)) + 1;
    for (const st of this.staves) {
      st.style.width = `${staveW}px`;
      st.style.height = `${this.H}px`;
      st.style.marginLeft = `${-staveW / 2}px`;
      st.style.marginTop = `${-this.H / 2}px`;
    }

    // 구멍은 널빤지 **안**이라 통 중심이 아니라 널빤지 좌표로 놓는다.
    // 널빤지는 높이 H 를 통 중심에 맞춰 걸쳐 있으므로 세로 가운데가 H/2 다.
    const holeD = Math.max(14, Math.round(this.R * 0.26));
    for (let s = 0; s < SLOTS; s += 1) {
      const h = this.holes[s]!;
      h.style.width = `${holeD}px`;
      h.style.height = `${holeD}px`;
      h.style.left = `${staveW / 2 - holeD / 2}px`;
      h.style.top = `${this.H / 2 + this.rowOffset(s) - holeD / 2}px`;
    }

    const lidD = this.R * 2;
    this.lidEl.style.width = `${lidD}px`;
    this.lidEl.style.height = `${lidD}px`;
    this.lidEl.style.marginLeft = `${-this.R}px`;
    this.lidEl.style.marginTop = `${-this.R}px`;
    this.lidEl.style.transform = this.lidTransform();

    const pw = Math.round(this.R * PIRATE_W_RATIO);
    this.pirateEl.style.width = `${pw}px`;
    this.pirateEl.style.height = `${Math.round(pw * PIRATE_ASPECT)}px`;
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
    // 실물처럼 머리와 수염까지만 통 밖으로 나오게 걸쳐 놓는다.
    // 더 내리면 수염이 통에 가려서 해적으로 안 보인다
    return `translateY(${-this.H / 2 - this.pirateH() * PIRATE_SIT}px)`;
  }

  private pirateH(): number {
    return Math.round(this.R * PIRATE_W_RATIO * PIRATE_ASPECT);
  }

  // ────────────────────── 회전 ──────────────────────

  /**
   * 통 돌리기와 칼 꽂기.
   *
   * ⚠️ **`click` 이벤트를 쓰지 않는다.** 드래그를 매끄럽게 하려고 `setPointerCapture`
   * 를 거는데, 포인터 캡처가 걸려 있으면 뒤따르는 `click` 의 타깃이 누른 구멍이
   * 아니라 **캡처한 무대**로 바뀐다. 그래서 `closest('.pp-hole')` 이 null 이 되고
   * 구멍을 눌러도 아무 일도 안 일어났다.
   * (코드로 `el.click()` 을 부르면 캡처를 안 거쳐서 멀쩡히 동작한다 — 그래서
   *  자동 테스트로는 안 잡히고 손으로 눌러봐야 드러났다.)
   *
   * 그래서 누른 구멍을 `pointerdown` 에서 기억해두고, `pointerup` 때 **그 사이
   * 거의 안 움직였으면** 꽂는다. 움직였으면 통을 돌린 것이다.
   */
  private bindInput(): void {
    this.stageEl.addEventListener('pointerdown', (e) => {
      this.dragId = e.pointerId;
      this.dragX = e.clientX;
      this.dragDist = 0;
      this.downHole = (e.target as HTMLElement).closest<HTMLElement>('.pp-hole');
      this.barrelEl.style.transition = 'none';
      this.stageEl.setPointerCapture(e.pointerId);
    });
    this.stageEl.addEventListener('pointermove', (e) => {
      if (this.dragId !== e.pointerId) return;
      const dx = e.clientX - this.dragX;
      this.dragDist += Math.abs(dx);
      this.dragX = e.clientX;
      this.spin += dx * DRAG_DEG_PER_PX;
      this.applySpin();
    });
    this.stageEl.addEventListener('pointerup', (e) => {
      if (this.dragId !== e.pointerId) return;
      this.dragId = null;
      const hole = this.downHole;
      this.downHole = null;
      // 손이 떨려 몇 px 흔들리는 건 누른 것으로 친다. 그 이상이면 돌린 것이다
      if (this.dragDist > DRAG_SLOP_PX || !hole) return;
      this.tryStab(hole);
    });
    this.stageEl.addEventListener('pointercancel', (e) => {
      if (this.dragId !== e.pointerId) return;
      this.dragId = null;
      this.downHole = null;
    });

    this.root.querySelector('#pp-rot-l')!.addEventListener('click', () => this.step(-1));
    this.root.querySelector('#pp-rot-r')!.addEventListener('click', () => this.step(1));
  }

  private tryStab(hole: HTMLElement): void {
    // 판이 끝났으면 더 못 꽂는다. hot 클래스로도 막히지만, 연출 중에 상태가
    // 한 박자 늦게 오는 순간이 있어서 여기서 한 번 더 본다
    if (this.popped || this.state?.over) return;
    if (!hole.classList.contains('hot')) return;
    this.cb.onStab(Number(hole.dataset['slot']));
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
      // 정면을 볼수록 그늘이 옅어진다. 예전 brightness(0.45~1) 과 같은 결과다
      this.shades[i]!.style.opacity = (0.55 * (1 - Math.max(0, facing))).toFixed(3);
    }

    const filled = new Set((this.state?.swords ?? []).map((s) => s.slot));
    const myTurn = !!this.state
      && !this.state.over
      && !this.popped
      && this.state.turnPeerId === this.myPeerId;

    for (let s = 0; s < this.holes.length; s += 1) {
      const h = this.holes[s]!;
      // 자리는 널빤지가 들고 있다 (layout 참고). 여기선 누를 수 있는지만 정한다.
      // 앞쪽 구멍만 누를 수 있다 — 옆으로 누운 건 정확히 못 눌러 오조작이 된다
      const rel = normalizeDeg(slotAngleDeg(s) + this.spin);
      const hot = myTurn && !filled.has(s) && Math.abs(rel) <= CLICKABLE_HALF_ANGLE;
      h.classList.toggle('hot', hot);
      h.classList.toggle('spy', this.spySlot === s || this.popped?.slot === s);
    }

    // 칼에는 filter 를 걸지 않는다 — 널빤지와 같은 이유로 앞뒤 정렬이 깨진다
    for (const [slot, el] of this.swordEls) {
      el.style.transform = this.swordTransform(slot);
    }
  }

  /**
   * 단을 통 중심 기준으로 **같은 간격으로** 벌린다.
   * 단 수가 바뀌어도 간격이 일정하도록 가운데를 기준으로 계산한다
   * (3단이면 아래·가운데·위가 정확히 rowGap 씩 떨어진다).
   */
  private rowOffset(slot: number): number {
    return ((ROWS - 1) / 2 - slotRow(slot)) * this.rowGap;
  }

  /**
   * 칼 변환. **축 순서가 까다로워서 두 번 틀렸던 자리다.**
   *
   * `translateZ` 로 통 표면 밖으로 밀어낸 뒤 눕히는데,
   *
   * · `rotateY(-90deg)` — 요소의 가로축(+X)을 **반지름 바깥쪽**으로 돌린다.
   *   `+90deg` 로 하면 +X 가 통 안쪽을 향해서 손잡이가 통 속에 박힌다.
   * · `rotateZ(-각도)` — 그 상태의 로컬 Z 는 접선이라, 이 축으로 돌려야 칼이
   *   위로 들린다. 여기서 `rotateX` 를 쓰면 로컬 X 가 **칼의 길이 방향**이라
   *   칼이 제자리에서 빙글 돌기만 하고 각도는 그대로다 (실제로 그렇게 짰다가
   *   앞쪽 칼이 선 하나로 납작해졌다).
   *
   * 안 들어주면 앞쪽 칼이 카메라를 정면으로 찔러서 안 보인다.
   *
   * `translateZ` 는 **딱 R 까지만** 간다. 칼 요소의 기준점이 안쪽 끝이라
   * (CSS 의 `transform-origin:0 50%`) 그 점이 구멍에 꽂히고 몸통은 바깥으로 뻗는다.
   * 예전엔 `R + 길이/2` 로 가운데를 놓고 돌렸는데, 그러면 기울이는 순간 안쪽 끝이
   * 구멍에서 떠서 **구멍도 없는 자리에 칼이 박힌 것처럼** 보였다.
   */
  private swordTransform(slot: number): string {
    // 칼은 **납작한 카드**다. 아무것도 안 하면 카드의 면이 통의 접선을 보기 때문에,
    // 옆쪽(±90도) 구멍 칼은 면이 보여 멀쩡한데 **정면 구멍 칼은 카드를 옆에서 본
    // 꼴이라 선 하나로 뭉개진다.** 그래서 칼을 제 길이축으로 굴려서 면이 늘
    // 카메라를 보게 한다 (빌보드). ±90도에서 0, 정면에서 90도 굴리면 되고,
    // 부호를 좌우 대칭으로 나눠야 반대쪽에서 카드가 뒤집히지 않는다.
    const rel = normalizeDeg(slotAngleDeg(slot) + this.spin);
    const roll = rel >= 0 ? rel - 90 : rel + 90;
    // 정면에 가까울수록 더 세운다 (상수 주석 참고). cos² 이라 돌릴 때 부드럽다
    const face = Math.cos((rel * Math.PI) / 180);
    const tilt = SWORD_TILT_SIDE_DEG
      + (SWORD_TILT_FRONT_DEG - SWORD_TILT_SIDE_DEG) * face * face;
    return `rotateY(${slotAngleDeg(slot)}deg)`
      + ` translateZ(${this.R}px)`
      + ` translateY(${this.rowOffset(slot)}px)`
      + ` rotateY(-90deg) rotateZ(${(-tilt).toFixed(1)}deg) rotateX(${roll.toFixed(1)}deg)`;
  }

  private sizeSword(slot: number, el: HTMLElement): void {
    const h = Math.max(10, Math.round(this.swordLen * 0.34));
    el.style.width = `${this.swordLen}px`;
    el.style.height = `${h}px`;
    // 가로 여백을 주지 않는다 — 왼쪽 끝이 곧 회전 기준점이자 구멍 자리다
    el.style.marginLeft = '0px';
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
