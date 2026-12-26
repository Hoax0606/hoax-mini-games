/**
 * 인디언 포커 화면 — DOM
 *
 * 버튼을 눌러 진행하는 게임이라 캔버스를 숨기고 그 부모에 DOM 을 붙인다 (페루도와 같은 방식).
 * 받은 판을 그리기만 하고 판단은 하지 않는다. 내 카드는 애초에 null 로 와서 그릴 수도 없다.
 *
 * 크기는 창이 아니라 **게임 영역** 기준(cqw · cqh)이다. 채팅을 열면 창은 그대로인데
 * 게임 영역만 좁아진다.
 */

import { escapeHtml } from '../../ui/escape';
import { t } from '../../core/i18n';
import { FOLD_TOP_PENALTY, MAX_RAISE, MAX_RAISES, TURN_MS, type Action } from './rules';
import type { SeatView, TableView } from './netSync';

export interface IndianPokerCallbacks {
  onAction(action: Action): void;
}

/** 이 아래로 남으면 시간 표시를 경고색으로 바꾼다 */
const HURRY_MS = 5000;

const CSS = `
.ip-root{position:absolute;inset:0;container-type:size;font-family:var(--font-sans);color:var(--text-main);}
/* 카드 높이. 폭 쪽 식은 상대 다섯 명이 한 줄에 들어가는 값이다 — 두 줄이 되면 세로가 넘친다 */
.ip-screen{--ip-h:clamp(58px,min(26cqh,(20cqw - 44px)/.72),220px);
  height:100%;box-sizing:border-box;padding:10px 14px 12px;overflow-y:auto;
  display:flex;flex-direction:column;align-items:center;justify-content:safe center;gap:clamp(8px,2cqh,28px);}

/* 위: 몇 판째인지와 판돈. 공개되면 같은 자리에 결과가 나온다 */
.ip-top{display:flex;flex-direction:column;align-items:center;gap:2px;text-align:center;min-height:86px;}
.ip-round{font-size:13px;font-weight:700;}
.ip-pot{font-size:clamp(26px,4.2cqh,38px);font-weight:800;line-height:1.2;letter-spacing:-.01em;font-variant-numeric:tabular-nums;}
.ip-pot small{font-size:14px;font-weight:700;letter-spacing:0;margin-right:8px;}
.ip-verdict{font-size:clamp(20px,3cqh,28px);font-weight:800;line-height:1.3;}
.ip-note{font-size:13px;font-weight:600;}

.ip-others{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;width:100%;}
.ip-seat{position:relative;display:flex;flex-direction:column;align-items:center;gap:4px;
  width:calc(var(--ip-h)*.72 + 28px);min-width:118px;box-sizing:border-box;padding:8px 6px;border-radius:var(--radius-md);
  border:2px solid transparent;}
.ip-seat.turn{background:var(--highlight-soft);border-color:var(--highlight);}
.ip-seat.win{background:var(--mint-100);border-color:var(--mint-300);}
.ip-name{max-width:100%;font-size:clamp(14px,1.9cqh,18px);font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.ip-chips{font-size:clamp(13px,1.7cqh,16px);font-weight:500;font-variant-numeric:tabular-nums;white-space:nowrap;}
.ip-chips b{font-weight:800;}
.ip-chips .up{color:var(--mint-500);}
.ip-chips .down{color:var(--danger);}

.ip-card{position:relative;height:var(--ip-h);aspect-ratio:.72;border-radius:calc(var(--ip-h)*.09);box-sizing:border-box;
  display:flex;align-items:center;justify-content:center;background:var(--bg-card);
  border:2px solid var(--teal-300);box-shadow:0 3px 0 var(--teal-200);
  font-size:calc(var(--ip-h)*.5);font-weight:800;line-height:1;letter-spacing:-.04em;font-variant-numeric:tabular-nums;}
.ip-card.back{background:var(--teal-400);border-color:var(--teal-500);box-shadow:0 3px 0 var(--teal-500);color:#fff;}
.ip-card.back::before{content:'';position:absolute;inset:7%;border:2px solid var(--teal-200);border-radius:calc(var(--ip-h)*.05);}
.ip-seat.out .ip-card{background:var(--bg-subtle);border-color:var(--border);box-shadow:none;color:var(--text-muted);}

/* 이번 판에 한 행동. 누가 올렸고 누가 따라왔는지가 추리 재료라 판이 끝날 때까지 남긴다.
   방금 한 사람만 진하게. 카드 아래쪽에 걸친다 */
.ip-tag{position:absolute;left:50%;bottom:1px;transform:translateX(-50%);padding:3px 10px;border-radius:var(--radius-full);
  background:var(--bg-subtle);color:var(--text-main);font-size:13px;font-weight:700;line-height:1.3;letter-spacing:0;white-space:nowrap;}
.ip-tag.now{background:var(--text-main);color:#fff;}
.ip-tag.die{background:var(--danger);color:#fff;}

/* 아래: 내 자리와 버튼 */
.ip-foot{display:flex;align-items:center;justify-content:center;gap:14px;width:100%;}
.ip-foot .ip-seat{flex:0 0 auto;}
.ip-panel{display:flex;flex-direction:column;gap:8px;min-width:0;flex:0 1 560px;}
.ip-status{display:flex;align-items:baseline;gap:8px;font-size:15px;font-weight:700;min-height:28px;}
.ip-mine-turn .ip-msg{font-size:20px;font-weight:800;}
.ip-time{margin-left:auto;font-variant-numeric:tabular-nums;white-space:nowrap;}
.ip-bar{height:6px;border-radius:3px;background:var(--bg-subtle);overflow:hidden;}
.ip-bar i{display:block;height:100%;border-radius:3px;background:var(--accent);transform-origin:left;}
.ip-hurry .ip-time{color:var(--warn);}
.ip-hurry .ip-bar i{background:var(--warn);}
.ip-btns{display:grid;grid-template-columns:2fr 3fr 1.3fr;gap:8px;}
.ip-raises{display:grid;grid-template-columns:repeat(${MAX_RAISE},1fr);gap:4px;}
.ip-btn{min-height:48px;padding:4px;white-space:nowrap;border:none;border-radius:var(--radius-md);font:inherit;font-size:15px;font-weight:800;
  line-height:1.2;cursor:pointer;transition:transform .1s ease-out,background-color .12s;touch-action:manipulation;}
.ip-btn small{display:block;font-size:12px;font-weight:700;}
.ip-btn:active:not(:disabled){transform:scale(.97);}
.ip-btn:focus-visible{outline:3px solid var(--highlight);outline-offset:2px;}
.ip-btn.call{background:var(--accent-hover);color:#fff;}
.ip-btn.raise{background:var(--accent-soft);color:var(--text-main);}
.ip-btn.die{background:var(--danger-soft);color:var(--danger);}
.ip-btn:disabled{background:var(--bg-subtle);color:var(--text-muted);cursor:default;}
@media (hover:hover){.ip-btn.raise:hover:not(:disabled){background:var(--teal-300);}}
.ip-left{min-height:20px;font-size:13px;font-weight:600;}
.ip-hurry.ip-mine-turn .ip-left{color:var(--warn);}

/* 폭이 좁으면 (폰 세로) 버튼을 두 줄로, 엄지가 닿게 맨 아래에 */
@container (max-width:520px){
  .ip-screen{--ip-h:clamp(58px,min(27cqh,27cqw),168px);padding:8px 6px 10px;justify-content:space-between;}
  .ip-foot{gap:8px;}
  .ip-panel{flex:1 1 0;}
  .ip-btns{grid-template-columns:1fr 1fr;}
  .ip-raises{grid-column:1 / -1;grid-row:1;}
}
/* 높이가 모자라면 (폰 가로) 줄 수를 줄인다 */
@container (max-height:380px){
  .ip-screen{gap:4px;padding-block:4px 6px;}
  .ip-top{min-height:0;flex-flow:row wrap;justify-content:center;align-items:baseline;gap:0 10px;}
  .ip-pot,.ip-verdict{font-size:17px;}
  .ip-seat{padding-block:4px;gap:2px;}
  .ip-tag{bottom:-5px;font-size:12px;padding:2px 8px;} /* 카드가 작아 숫자를 가린다 */
  .ip-panel{gap:5px;}
}

@keyframes ip-deal{from{opacity:0;transform:translateY(-14px);}}
/* 공개: 뒷면인 채 잠깐 뜸을 들이고 뒤집는다. 결과는 카드를 본 다음에 나온다 (.8s) */
@keyframes ip-flip{0%,40%{transform:none;}70%{transform:rotateY(90deg);}100%{transform:none;}}
@keyframes ip-cover{0%,70%{opacity:1;}70.1%,100%{opacity:0;}}
@keyframes ip-result{from{opacity:0;}}
@keyframes ip-win{from{background:transparent;border-color:transparent;}}
.ip-dealt .ip-card{animation:ip-deal .28s cubic-bezier(.2,.8,.2,1) backwards;}
.ip-opened .ip-mine .ip-card{animation:ip-flip .7s ease-in-out;}
.ip-opened .ip-mine .ip-card::after{content:'?';content:'?' / '';position:absolute;inset:-2px;border-radius:inherit;
  display:flex;align-items:center;justify-content:center;background:var(--teal-400);color:#fff;
  border:2px solid var(--teal-500);box-sizing:border-box;outline:2px solid var(--teal-200);outline-offset:calc(var(--ip-h)*-.07);
  opacity:0;animation:ip-cover .7s linear;}
.ip-opened .ip-mine .out .ip-card::after{background:var(--bg-subtle);border-color:var(--border);outline:none;color:var(--text-muted);}
.ip-opened .ip-verdict,.ip-opened .ip-note,.ip-opened .ip-chips,.ip-opened .ip-msg{animation:ip-result .2s ease-out .8s backwards;}
.ip-opened .ip-seat.win{animation:ip-win .2s ease-out .8s backwards;}
@media (prefers-reduced-motion:reduce){
  .ip-dealt .ip-card,.ip-opened .ip-mine .ip-card,.ip-opened .ip-mine .ip-card::after{animation:none;}
  .ip-btn{transition:none;}
}
`;

export class IndianPokerRenderer {
  private root = document.createElement('div');
  private view: TableView | null = null;
  private paused = false;
  /** 이 단계가 끝나는 시각 (내 performance.now 기준). 정지 중에는 남은 ms 를 대신 들고 있는다 */
  private endsAt = 0;
  private frozenMs = 0;
  private tick: number;

  constructor(canvas: HTMLCanvasElement, private myPeerId: string, private cb: IndianPokerCallbacks) {
    if (!document.getElementById('ip-style')) {
      const style = document.createElement('style');
      style.id = 'ip-style';
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    canvas.style.display = 'none';

    // 버튼은 여기서 한 번만 만들고 글자 · 상태만 바꾼다. 판이 올 때마다 새로 만들면
    // 누르는 도중에 버튼이 사라져서 클릭이 씹힌다. 첫 판이 오기 전에는 못 누르게 꺼둔다
    const raises = Array.from({ length: MAX_RAISE }, (_, i) =>
      `<button type="button" disabled class="ip-btn raise" data-raise="${i + 1}" >${escapeHtml(t('레이즈'))} +${i + 1}<small></small></button>`).join('');
    this.root.className = 'ip-root';
    this.root.innerHTML = `<div class="ip-screen">
      <div class="ip-top" aria-live="polite"></div>
      <div class="ip-others"></div>
      <div class="ip-foot">
        <div class="ip-mine"></div>
        <div class="ip-panel">
          <div class="ip-status"><span class="ip-msg" aria-live="polite"></span><span class="ip-time"></span></div>
          <div class="ip-bar"><i></i></div>
          <div class="ip-btns">
            <button type="button" disabled class="ip-btn call"></button>
            <div class="ip-raises">${raises}</div>
            <button type="button" disabled class="ip-btn die">${escapeHtml(t('다이'))}</button>
          </div>
          <div class="ip-left"></div>
        </div>
      </div>
    </div>`;
    canvas.parentElement!.appendChild(this.root);

    const send = (action: Action): void => {
      // 답이 오기 전에 또 누르면 한 바퀴 돌아온 다음 차례의 행동으로 먹힐 수 있다. 다음 판이 오면 풀린다
      this.root.querySelectorAll<HTMLButtonElement>('.ip-btn').forEach((b) => { b.disabled = true; });
      this.cb.onAction(action);
    };
    this.el('.ip-btn.call').addEventListener('click', () => send({ type: 'call' }));
    this.el('.ip-btn.die').addEventListener('click', () => send({ type: 'die' }));
    this.root.querySelectorAll<HTMLElement>('[data-raise]').forEach((b) => {
      b.addEventListener('click', () => send({ type: 'raise', amount: Number(b.dataset['raise']) }));
    });
    this.tick = window.setInterval(() => this.renderTime(), 200);
  }

  setView(view: TableView): void {
    const prev = this.view;
    this.view = view;
    this.endsAt = performance.now() + view.remainMs;
    this.frozenMs = view.remainMs;

    // 카드가 나뉘거나 뒤집힌 순간에만 움직인다. 같은 판이 다시 오면 가만히 있는다
    const screen = this.el('.ip-screen');
    screen.classList.toggle('ip-dealt', view.phase === 'bet' && prev?.round !== view.round);
    screen.classList.toggle('ip-opened', view.phase === 'reveal' && prev?.phase === 'bet');

    // 내 다음 자리부터 왼쪽에서 오른쪽으로. 차례가 화면에서도 같은 방향으로 흐른다
    const me = view.seats.findIndex((s) => s.peerId === this.myPeerId);
    const others = me < 0 ? view.seats : [...view.seats.slice(me + 1), ...view.seats.slice(0, me)];
    this.el('.ip-top').innerHTML = this.topHTML(view);
    this.el('.ip-others').innerHTML = others.map((s) => this.seatHTML(view, s)).join('');
    this.el('.ip-mine').innerHTML = me < 0 ? '' : this.seatHTML(view, view.seats[me]!);
    this.renderPanel(view, view.seats[me]);
    this.renderTime();
  }

  setPaused(paused: boolean): void {
    if (paused) this.frozenMs = Math.max(0, this.endsAt - performance.now());
    else this.endsAt = performance.now() + this.frozenMs;
    this.paused = paused;
  }

  destroy(): void {
    window.clearInterval(this.tick);
    this.root.remove();
  }

  private el(selector: string): HTMLElement {
    return this.root.querySelector<HTMLElement>(selector)!;
  }

  private topHTML(v: TableView): string {
    const round = `<div class="ip-round">${escapeHtml(t('{0} / {1}판', v.round, v.totalRounds))}</div>`;
    if (!v.result) {
      const pot = v.carry + v.seats.reduce((sum, s) => sum + s.paid, 0);
      const carry = v.carry > 0 ? `<div class="ip-note">${escapeHtml(t('지난 판에서 넘어온 {0}개 포함', v.carry))}</div>` : '';
      return `${round}<div class="ip-pot"><small>${escapeHtml(t('판돈'))}</small>${escapeHtml(t('{0}개', pot))}</div>${carry}`;
    }

    const names = (ids: string[]): string =>
      ids.map((id) => v.seats.find((s) => s.peerId === id)?.nickname ?? '').join(', ');
    const { winners, penalized, carry } = v.result;
    const alone = v.seats.filter((s) => !s.out).length === 1;
    // 한 사람이 가져가는 칩. 증감에는 자기가 낸 칩이 빠져 있어서 되돌려 더한다
    const first = v.seats.find((s) => s.peerId === winners[0]);
    const share = first ? v.result.delta[first.peerId]! + first.paid : 0;
    const mine = first?.peerId === this.myPeerId;
    const verdict = winners.length > 1 ? t('{0} 님이 비겨서 {1}개씩 가져가요', names(winners), share)
      : alone && mine ? t('혼자 남아서 내가 {0}개를 가져가요', share)
        : alone ? t('혼자 남은 {0} 님이 {1}개를 가져가요', names(winners), share)
          : mine ? t('내 카드가 가장 높아서 {0}개를 가져가요', share)
            : t('카드가 가장 높은 {0} 님이 {1}개를 가져가요', names(winners), share);
    const notes = [
      penalized.length > 0 ? t('10을 들고 다이한 {0} 님은 {1}개를 더 냈어요', names(penalized), FOLD_TOP_PENALTY) : '',
      carry > 0 && !v.final ? t('남은 {0}개는 다음 판으로 넘어가요', carry) : '',
    ].filter(Boolean).map((n) => `<div class="ip-note">${escapeHtml(n)}</div>`).join('');
    return `${round}<div class="ip-verdict">${escapeHtml(verdict)}</div>${notes}`;
  }

  private seatHTML(v: TableView, s: SeatView): string {
    const cls = [
      'ip-seat',
      s.out ? 'out' : '',
      v.phase === 'bet' && v.turn === s.peerId ? 'turn' : '',
      v.result?.winners.includes(s.peerId) ? 'win' : '',
    ].join(' ');
    const card = s.card === null
      ? `<div class="ip-card back" role="img" aria-label="${escapeHtml(t('내 카드는 나만 못 봐요'))}">?${this.tagHTML(v, s)}</div>`
      : `<div class="ip-card">${s.card}${this.tagHTML(v, s)}</div>`;

    // 베팅 중의 chips 는 낸 칩을 빼기 전 값이라 여기서 뺀다. 공개 때는 정산이 끝난 값이다
    const delta = v.result?.delta[s.peerId];
    const chips = delta === undefined
      ? `${escapeHtml(t('칩'))} <b>${s.chips - s.paid}</b> · ${escapeHtml(t('{0}개 냄', s.paid))}`
      : `${escapeHtml(t('칩'))} <b>${s.chips}</b> <b class="${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}">(${delta > 0 ? '+' : ''}${delta})</b>`;
    const name = s.peerId === this.myPeerId ? t('나') : s.nickname;
    return `<div class="${cls}">${card}<div class="ip-name">${escapeHtml(name)}</div><div class="ip-chips">${chips}</div></div>`;
  }

  private tagHTML(v: TableView, s: SeatView): string {
    if (s.out === 'left') return `<span class="ip-tag">${escapeHtml(t('나감'))}</span>`;
    if (s.out) return `<span class="ip-tag die">${escapeHtml(t('다이'))}</span>`;
    if (!s.act) return '';
    const text = s.act.type === 'raise' ? `${t('레이즈')} +${s.act.amount}` : t('콜');
    return `<span class="ip-tag${v.last === s.peerId ? ' now' : ''}">${escapeHtml(text)}</span>`;
  }

  private renderPanel(v: TableView, me: SeatView | undefined): void {
    const myTurn = v.phase === 'bet' && v.turn === this.myPeerId;
    const owed = me ? v.bet - me.paid : 0;
    const raisesLeft = MAX_RAISES - v.raises;

    const turnName = v.seats.find((s) => s.peerId === v.turn)?.nickname ?? '';
    this.el('.ip-msg').textContent = v.phase === 'reveal'
      ? (v.final ? t('곧 최종 결과가 나와요') : t('곧 다음 판을 시작해요'))
      : myTurn ? t('내 차례예요')
        : t('{0} 님 차례예요', turnName);

    this.el('.ip-panel').classList.toggle('ip-mine-turn', myTurn);

    const btns = this.el('.ip-btns');
    btns.style.display = me ? '' : 'none';
    // 이번 판에 더 누를 일이 없으면 감춘다. 자리는 남겨서 화면이 들썩이지 않게
    btns.style.visibility = v.phase === 'reveal' || me?.out ? 'hidden' : '';
    this.el('.ip-left').textContent = !me ? t('관전 중이라 모두의 카드가 보여요')
      : v.phase === 'reveal' ? ''
        : me.out ? t('이번 판은 다이했어요')
          : myTurn ? t('10을 들고 다이하면 {0}개를 더 내요', FOLD_TOP_PENALTY)
            : raisesLeft > 0 ? t('레이즈는 이번 판에 {0}번 더 할 수 있어요', raisesLeft)
              : t('이번 판은 더 레이즈할 수 없어요');

    const call = this.el('.ip-btn.call') as HTMLButtonElement;
    call.innerHTML = `${escapeHtml(t('콜'))}<small>${escapeHtml(owed > 0 ? t('{0}개 내기', owed) : t('그대로'))}</small>`;
    call.disabled = !myTurn;
    (this.el('.ip-btn.die') as HTMLButtonElement).disabled = !myTurn;
    this.root.querySelectorAll<HTMLButtonElement>('.raise').forEach((b) => {
      b.disabled = !myTurn || raisesLeft <= 0;
      // +2 를 눌러도 콜할 몫까지 같이 나간다. 실제로 내는 칩을 적어준다
      b.querySelector('small')!.textContent = t('{0}개 내기', owed + Number(b.dataset['raise']));
    });
  }

  private renderTime(): void {
    const v = this.view;
    if (!v || this.paused) return;
    const ms = Math.max(0, this.endsAt - performance.now());
    const bet = v.phase === 'bet';
    this.el('.ip-time').textContent = bet ? t('{0}초', Math.ceil(ms / 1000)) : '';
    this.el('.ip-bar').style.visibility = bet ? '' : 'hidden';
    this.el('.ip-bar i').style.transform = `scaleX(${Math.min(1, ms / TURN_MS)})`;
    const hurry = bet && ms <= HURRY_MS;
    this.el('.ip-panel').classList.toggle('ip-hurry', hurry);
    if (hurry && v.turn === this.myPeerId) {
      const paid = v.seats.find((s) => s.peerId === this.myPeerId)?.paid ?? v.bet;
      this.el('.ip-left').textContent = v.bet > paid ? t('시간이 지나면 자동으로 다이해요') : t('시간이 지나면 자동으로 콜해요');
    }
  }
}
