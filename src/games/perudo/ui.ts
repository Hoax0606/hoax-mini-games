/**
 * 페루도 베팅 입력 — 캔버스 위에 얹는 DOM
 *
 * **도와주지 않는 게 요구사항이다.**
 *   - 눈 버튼을 눌러도 개수는 안 바뀐다 (최소값 자동 채움 없음).
 *     미리 띄우면 전원이 그 값만 누르게 되어 사실상 게임이 수를 제안하는 꼴이 된다.
 *   - 테이블 총 주사위보다 많이 걸어도 경고하지 않는다. 그건 실력 문제다.
 *   - 거부 사유는 **베팅 버튼을 누른 뒤에만** 뜬다 (호스트가 판정해서 돌려준다).
 *
 * 해골은 이모지를 쓰지 않는다 — 프로젝트 방침대로 인라인 SVG.
 */

import { SKULL, type Bid, type Face, type CallAction } from './rules';
import { t } from '../../core/i18n';

export interface PerudoUICallbacks {
  onBid(bid: Bid): void;
  onCall(action: CallAction): void;
}

/** 버튼 안에 넣는 해골 아이콘 */
const SKULL_SVG = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
<path fill="currentColor" d="M12 2C7.6 2 4 5.4 4 9.6c0 2.3 1 4.3 2.7 5.7V18a1 1 0 0 0 1 1h1.1l.3 2a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.3-2H16a1 1 0 0 0 1-1v-2.7c1.7-1.4 2.7-3.4 2.7-5.7C19.7 5.4 16.1 2 12 2Z"/>
<ellipse cx="9" cy="10" rx="1.9" ry="2.2" fill="var(--bg-card)"/>
<ellipse cx="15" cy="10" rx="1.9" ry="2.2" fill="var(--bg-card)"/>
<path d="M12 12.6 10.7 15h2.6L12 12.6Z" fill="var(--bg-card)"/>
</svg>`;

const CSS = `
/* safe center — 내용이 넘칠 때 center 는 위아래로 똑같이 밀어내는데 스크롤은 아래로만 돼서
   위쪽을 영영 못 본다 (CLAUDE.md 의 그 금기) */
.pd-bar{position:absolute;left:0;right:0;bottom:0;display:flex;flex-direction:column;
  align-items:center;justify-content:safe center;gap:8px;padding:10px 16px 14px;
  font-family:'Pretendard','Apple SD Gothic Neo','Noto Sans KR',system-ui,sans-serif;}
.pd-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center;}

.pd-qty{display:flex;align-items:center;gap:6px;background:var(--bg-card);
  border:1.5px solid var(--border);border-radius:999px;padding:4px 6px;}
.pd-step{width:30px;height:30px;border:none;border-radius:50%;cursor:pointer;
  background:var(--bg-subtle);color:var(--text-main);font-size:17px;font-weight:800;
  font-family:inherit;line-height:1;}
.pd-step:hover{background:var(--accent-soft);}
.pd-qty-num{min-width:36px;text-align:center;font-size:19px;font-weight:900;color:var(--text-main);}

.pd-face{width:38px;height:38px;border-radius:10px;cursor:pointer;font-family:inherit;
  border:1.5px solid var(--border);background:var(--bg-card);color:var(--text-main);
  font-size:16px;font-weight:900;display:inline-flex;align-items:center;justify-content:center;}
.pd-face:hover{border-color:var(--accent);}
.pd-face.on{background:var(--highlight);color:var(--highlight-ink);border-color:var(--highlight);}

.pd-btn{border:none;border-radius:999px;padding:9px 22px;font-size:15px;font-weight:800;
  cursor:pointer;font-family:inherit;background:var(--accent);color:#fff;}
.pd-btn:hover:not(:disabled){background:var(--accent-hover);}
.pd-btn:disabled{opacity:.42;cursor:default;}
.pd-btn.warn{background:var(--warn);}
.pd-btn.ok{background:var(--highlight);color:var(--highlight-ink);}

.pd-reject{min-height:17px;margin:0;font-size:13px;font-weight:800;color:var(--danger);}
.pd-hint{min-height:17px;margin:0;font-size:13px;font-weight:700;color:var(--text-muted);}
`;

export class PerudoUI {
  private root: HTMLDivElement;
  private qtyEl: HTMLElement;
  private rejectEl: HTMLElement;
  private hintEl: HTMLElement;
  private bidBtn: HTMLButtonElement;
  private dudoBtn: HTMLButtonElement;
  private calzaBtn: HTMLButtonElement;
  private faceBtns: HTMLButtonElement[];

  private quantity = 1;
  private face: Face = 2;
  private rejectTimer: number | null = null;

  constructor(canvas: HTMLCanvasElement, private cb: PerudoUICallbacks) {
    if (!document.getElementById('pd-style')) {
      const st = document.createElement('style');
      st.id = 'pd-style';
      st.textContent = CSS;
      document.head.appendChild(st);
    }

    this.root = document.createElement('div');
    this.root.className = 'pd-bar';
    this.root.innerHTML = `
      <p class="pd-hint" id="pd-hint"></p>
      <div class="pd-row">
        <div class="pd-qty">
          <button class="pd-step" data-step="-1" type="button" aria-label="${t('개수 줄이기')}">−</button>
          <span class="pd-qty-num" id="pd-qty">1</span>
          <button class="pd-step" data-step="1" type="button" aria-label="${t('개수 늘리기')}">+</button>
        </div>
        <div class="pd-row" id="pd-faces">
          <button class="pd-face" data-face="1" type="button" aria-label="${t('해골')}">${SKULL_SVG}</button>
          <button class="pd-face on" data-face="2" type="button">2</button>
          <button class="pd-face" data-face="3" type="button">3</button>
          <button class="pd-face" data-face="4" type="button">4</button>
          <button class="pd-face" data-face="5" type="button">5</button>
          <button class="pd-face" data-face="6" type="button">6</button>
        </div>
      </div>
      <div class="pd-row">
        <button class="pd-btn" id="pd-bid" type="button">${t('베팅')}</button>
        <button class="pd-btn warn" id="pd-dudo" type="button">${t('아냐!')}</button>
        <button class="pd-btn ok" id="pd-calza" type="button">${t('맞아!')}</button>
      </div>
      <p class="pd-reject" id="pd-reject" role="status"></p>
    `;

    const parent = canvas.parentElement;
    if (parent) {
      if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
      parent.appendChild(this.root);
    }

    const q = <T extends HTMLElement>(id: string): T => this.root.querySelector<T>('#' + id)!;
    this.qtyEl = q('pd-qty');
    this.rejectEl = q('pd-reject');
    this.hintEl = q('pd-hint');
    this.bidBtn = q<HTMLButtonElement>('pd-bid');
    this.dudoBtn = q<HTMLButtonElement>('pd-dudo');
    this.calzaBtn = q<HTMLButtonElement>('pd-calza');
    this.faceBtns = [...this.root.querySelectorAll<HTMLButtonElement>('.pd-face')];

    for (const b of this.root.querySelectorAll<HTMLButtonElement>('.pd-step')) {
      b.addEventListener('click', () => {
        const d = Number(b.dataset.step);
        // 상한은 두지 않는다 — 테이블보다 많이 거는 것도 합법이다
        this.quantity = Math.max(1, this.quantity + d);
        this.qtyEl.textContent = String(this.quantity);
      });
    }

    for (const b of this.faceBtns) {
      b.addEventListener('click', () => {
        // 눈만 바꾼다. **개수는 건드리지 않는다** (최소값 자동 채움 금지)
        this.face = Number(b.dataset.face) as Face;
        for (const o of this.faceBtns) o.classList.toggle('on', o === b);
      });
    }

    this.bidBtn.addEventListener('click', () => {
      // 로컬 검증을 하지 않는다 — 합법성은 호스트가 판정한다
      this.cb.onBid({ quantity: this.quantity, face: this.face });
    });
    this.dudoBtn.addEventListener('click', () => this.cb.onCall('dudo'));
    this.calzaBtn.addEventListener('click', () => this.cb.onCall('calza'));
  }

  /**
   * @param myTurn   내 차례인가
   * @param hasBid   앞 베팅이 있는가 (없으면 아냐!/맞아! 를 부를 수 없다)
   * @param hint     차례가 아닐 때 보여줄 안내
   */
  setEnabled(myTurn: boolean, hasBid: boolean, hint: string): void {
    this.bidBtn.disabled = !myTurn;
    this.dudoBtn.disabled = !myTurn || !hasBid;
    this.calzaBtn.disabled = !myTurn || !hasBid;
    for (const b of this.faceBtns) b.disabled = !myTurn;
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('.pd-step')) b.disabled = !myTurn;
    this.hintEl.textContent = hint;
  }

  showReject(msg: string): void {
    this.rejectEl.textContent = msg;
    if (this.rejectTimer !== null) window.clearTimeout(this.rejectTimer);
    this.rejectTimer = window.setTimeout(() => { this.rejectEl.textContent = ''; }, 3000);
  }

  /** 관전자·탈락자는 아예 안 보여준다 */
  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
  }

  /**
   * 이 바가 캔버스 아래쪽에서 먹는 높이.
   * 렌더러가 이만큼을 빼고 배치해야 내 주사위가 바에 깔리지 않는다.
   * 글자 수·줄바꿈에 따라 변해서 상수로 박으면 어긋난다.
   */
  height(): number {
    return this.root.getBoundingClientRect().height;
  }

  destroy(): void {
    if (this.rejectTimer !== null) window.clearTimeout(this.rejectTimer);
    this.root.remove();
  }
}

export { SKULL };
