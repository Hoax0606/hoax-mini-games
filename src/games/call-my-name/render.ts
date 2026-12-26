/**
 * 양세찬 게임 렌더러 (HTML DOM — 라이어 게임/꼬들과 통일, 캔버스는 숨긴다)
 *
 * 위에서 아래로 읽히게 짰다.
 *   · 주제 / 누구 차례          — 지금 상황
 *   · 내 이마 큰 카드(???)      — 내가 모르는 것
 *   · 지금 질문 + 진행(3/4·남은 시간)
 *   · 사람별 카드               — 그 사람 이마 + 그 사람 대답이 쌓인다
 *   · 입력                      — 지금 내가 할 일 하나만
 *
 * 대답을 한 피드에 시간순으로 섞어 쌓던 걸 걷어냈다. 누가 뭐라고 했는지 눈으로 좇아야 해서
 * 판이 안 읽혔다. 이제 대답은 **그 사람 카드 안에** 쌓이고, 최근 것이 맨 위에 온다.
 *
 * 입력 영역은 **내 할 일이 바뀔 때만** 다시 그린다.
 * 남이 대답할 때마다 새로 그리면 내가 치던 글자가 날아간다.
 */

import { t, tp } from '../../core/i18n';
import type { Phrase } from '../../core/i18n';
import type { Round, PlayerState } from './rules';
import { NO_ANSWER } from './rules';
import type { CnPhase } from './netSync';
import { escapeHtml } from '../../ui/escape';

export interface CnRenderState {
  players: PlayerState[];
  turnPeerId: string | null;
  theme: string;
  phase: CnPhase;
  rounds: Round[];
  /** 대답 제한이 끝나는 시각(Date.now 기준). 0 이면 무제한 */
  answerDeadline: number;
  news: Phrase;
  myPeerId: string;
  isSpectator: boolean;
  notice: string;
}

export interface CnCallbacks {
  onAsk(text: string): void;
  onAnswer(text: string): void;
  onGuess(word: string): void;
  onPass(): void;
}

/** 대답 입력 옆에 붙는 빠른 버튼 — 자유 입력이 본체고 이건 거들기만 한다 */
const QUICK = [t('응'), t('아니'), t('글쎄')];

export class CallMyNameRenderer {
  private canvas: HTMLCanvasElement;
  private cb: CnCallbacks;
  private root: HTMLDivElement;
  private styleEl: HTMLStyleElement;

  private themeEl: HTMLSpanElement;
  private turnEl: HTMLDivElement;
  private qEl: HTMLDivElement;
  private timerEl: HTMLSpanElement;
  private cardsEl: HTMLDivElement;
  private newsEl: HTMLDivElement;
  private actionEl: HTMLDivElement;
  private noticeEl: HTMLDivElement;

  /** 바뀐 것만 다시 그린다 — 매 프레임 재생성하면 입력창 포커스가 날아간다 */
  private cardsKey = '';
  private actionKey = '';
  private qKey = '';

  constructor(canvas: HTMLCanvasElement, cb: CnCallbacks) {
    this.canvas = canvas;
    this.cb = cb;
    canvas.style.display = 'none';

    this.styleEl = document.createElement('style');
    this.styleEl.textContent = CSS;
    document.head.appendChild(this.styleEl);

    this.root = document.createElement('div');
    this.root.className = 'cn-screen';
    this.root.innerHTML = `
      <div class="cn-top">
        <span class="cn-pill" id="cn-theme"></span>
        <div class="cn-turn" id="cn-turn"></div>
      </div>
      <div class="cn-q" id="cn-q" hidden>
        <div class="cn-q-text" id="cn-q-text"></div>
        <div class="cn-q-meta"><span id="cn-q-count"></span><span class="cn-timer" id="cn-timer"></span></div>
      </div>
      <div class="cn-cards" id="cn-cards"></div>
      <div class="cn-news" id="cn-news" hidden></div>
      <div class="cn-notice" id="cn-notice" hidden></div>
      <div class="cn-action" id="cn-action"></div>
    `;
    const parent = canvas.parentElement;
    if (parent) {
      if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
      parent.appendChild(this.root);
    }
    const q = <T extends HTMLElement>(id: string): T => this.root.querySelector<T>('#' + id)!;
    this.themeEl = q('cn-theme');
    this.turnEl = q('cn-turn');
    this.qEl = q('cn-q');
    this.timerEl = q('cn-timer');
    this.cardsEl = q('cn-cards');
    this.newsEl = q('cn-news');
    this.actionEl = q('cn-action');
    this.noticeEl = q('cn-notice');
  }

  destroy(): void {
    this.root.remove();
    this.styleEl.remove();
    this.canvas.style.display = '';
  }

  render(s: CnRenderState): void {
    const me = s.players.find((p) => p.peerId === s.myPeerId) ?? null;
    const turn = s.players.find((p) => p.peerId === s.turnPeerId) ?? null;
    const myTurn = !s.isSpectator && s.turnPeerId === s.myPeerId;
    const round = s.rounds[s.rounds.length - 1] ?? null;

    this.themeEl.textContent = t('주제 · {0}', t(s.theme));
    this.turnEl.textContent = s.turnPeerId === null
      ? t('모두 맞혔어요!')
      : myTurn ? t('내가 물어볼 차례') : t('{0} 님 차례', turn?.nickname ?? '');
    this.turnEl.classList.toggle('is-mine', myTurn);


    // 지금 질문 + 몇 명 답했나
    this.drawQuestion(s, round);

    // 사람별 카드 — 대답이 여기에 쌓인다
    const cardsKey = s.players.map((p) => `${p.peerId}:${p.word}:${p.solved}:${p.rank}:${p.tries}`).join('|')
      + '#' + s.rounds.map((r) => `${r.askerPeerId}/${r.askNo}:${r.question}:${r.answers.map((a) => a.peerId + '=' + a.text).join(',')}`).join(';')
      + `#${s.turnPeerId}|${s.myPeerId}`;
    if (cardsKey !== this.cardsKey) { this.cardsKey = cardsKey; this.drawCards(s); }

    // 내가 할 일이 바뀔 때만 입력을 다시 그린다
    const iAnswered = round?.answers.find((a) => a.peerId === s.myPeerId)?.text ?? '';
    const amAnswerer = !!round?.answers.some((a) => a.peerId === s.myPeerId);
    const actionKey = `${s.phase}|${myTurn}|${s.isSpectator}|${amAnswerer}|${iAnswered !== ''}|${s.turnPeerId}|${round?.no ?? 0}`;
    if (actionKey !== this.actionKey) {
      this.actionKey = actionKey;
      this.drawAction(s, me, myTurn, { amAnswerer, answered: iAnswered !== '' });
    }

    const newsText = tp(s.news);
    this.newsEl.textContent = newsText;
    this.newsEl.hidden = !newsText;
    this.noticeEl.textContent = s.notice;
    this.noticeEl.hidden = !s.notice;
  }

  // ------------------------------------------------

  /**
   * 지금 질문 배너. 남은 시간은 매 프레임 갱신하되(숫자만 갈아끼움),
   * 질문 글자는 바뀔 때만 건드린다 — 매 프레임 innerHTML 을 새로 쓰면 글자가 깜빡인다.
   */
  private drawQuestion(s: CnRenderState, round: Round | null): void {
    const show = round !== null && round.question !== '' && s.phase !== 'over';
    this.qEl.hidden = !show;
    if (!show || !round) { this.qKey = ''; return; }

    const done = round.answers.filter((a) => a.text).length;
    const total = round.answers.length;
    const key = `${round.no}|${round.question}|${done}/${total}|${s.phase}`;
    if (key !== this.qKey) {
      this.qKey = key;
      this.root.querySelector<HTMLDivElement>('#cn-q-text')!.textContent = `“${round.question}”`;
      const countEl = this.root.querySelector<HTMLSpanElement>('#cn-q-count')!;
      countEl.textContent = total === 0
        ? t('답할 사람이 없어요')
        : s.phase === 'answer' ? t('{0} / {1} 답함', done, total) : t('{0}명 대답 완료', total);
    }

    // 남은 시간 — 0.5초 단위로 줄어드는 숫자만 바꾼다
    if (s.phase === 'answer' && s.answerDeadline > 0) {
      const left = Math.max(0, Math.ceil((s.answerDeadline - Date.now()) / 1000));
      const txt = t('{0}초', left);
      if (this.timerEl.textContent !== txt) this.timerEl.textContent = txt;
      this.timerEl.classList.toggle('is-hot', left <= 5);
      this.timerEl.hidden = false;
    } else {
      this.timerEl.hidden = true;
    }
  }

  /**
   * 사람 기둥. **그 사람이 물어본 질문**과 거기 달린 대답이 그 밑에만 쌓인다.
   *
   * 예전엔 "대답한 사람" 으로 묶었는데, 라운드마다 질문자가 달라서 한 카드 안에
   * 서로 다른 사람의 단어 얘기가 섞여 쌓였다 — 추리에 쓸 수 없는 배열이었다.
   * 질문자로 묶으면 내 차례에 내 기둥만 봐도 내 단서가 다 모여 있다.
   */
  private drawCards(s: CnRenderState): void {
    if (s.players.length === 0) {
      this.cardsEl.innerHTML = `<div class="cn-empty">${t('혼자서는 서로 물어볼 사람이 없어요')}</div>`;
      return;
    }
    const nameOf = (peerId: string): string =>
      s.players.find((p) => p.peerId === peerId)?.nickname ?? '';

    this.cardsEl.innerHTML = s.players.map((p) => {
      const isMe = p.peerId === s.myPeerId;
      const isTurn = p.peerId === s.turnPeerId;
      // 내 단어는 맞히기 전까지 나한테만 가린다. 관전자는 다 본다
      const word = isMe && !p.solved && !s.isSpectator ? '???' : escapeHtml(p.word);

      // 이 사람이 물어본 질문들 — 최신이 위
      const mine = s.rounds.filter((r) => r.askerPeerId === p.peerId && r.question !== '');
      const qs = [...mine].reverse().map((r) => {
        const rows = r.answers.map((a) => {
          const who = escapeHtml(nameOf(a.peerId));
          if (!a.text) return `<div class="cn-a is-wait"><i>${who}</i><b>${t('대답 기다리는 중')}</b></div>`;
          const none = a.text === NO_ANSWER;
          return `<div class="cn-a${none ? ' is-none' : ''}"><i>${who}</i><b>${escapeHtml(a.text)}</b></div>`;
        }).join('');
        return `<div class="cn-q-item">
            <div class="cn-q-head"><span class="cn-qno">Q${r.askNo}</span>${escapeHtml(r.question)}</div>
            <div class="cn-a-list">${rows}</div>
          </div>`;
      }).join('');

      const asking = isTurn && s.phase === 'ask'
        ? `<div class="cn-col-wait">${t('질문을 쓰는 중…')}</div>` : '';

      return `
        <div class="cn-col${isMe ? ' is-me' : ''}${isTurn ? ' is-turn' : ''}${p.solved ? ' is-solved' : ''}">
          <div class="cn-col-head">
            <div class="cn-label">${escapeHtml(p.nickname)}${
              isMe ? `<span class="cn-tag">${t('나')}</span>` : ''}${
              isTurn ? `<span class="cn-tag">${t('차례')}</span>` : ''}${
              p.solved ? `<span class="cn-tag is-ok">${t('{0}등', p.rank)}</span>` : ''}</div>
            <div class="cn-word${word === '???' ? ' is-hidden' : ''}">${word}</div>
          </div>
          ${asking}
          ${qs ? `<div class="cn-qs">${qs}</div>`
               : (asking ? '' : `<div class="cn-col-wait">${t('아직 물어본 게 없어요')}</div>`)}
        </div>`;
    }).join('');
  }

  private drawAction(
    s: CnRenderState, me: PlayerState | null, myTurn: boolean,
    mine: { amAnswerer: boolean; answered: boolean },
  ): void {
    if (s.isSpectator) {
      this.actionEl.innerHTML = `<p class="cn-hint">${t('관전 중이에요 · 답을 알고 있으니 조용히!')}</p>`;
      return;
    }
    if (s.phase === 'over' || s.turnPeerId === null) {
      this.actionEl.innerHTML = `<p class="cn-hint">${t('곧 결과가 나와요…')}</p>`;
      return;
    }
    const turnName = s.players.find((p) => p.peerId === s.turnPeerId)?.nickname ?? '';

    if (myTurn) {
      if (s.phase === 'ask') { this.drawAskForm(); return; }
      if (s.phase === 'answer') {
        this.actionEl.innerHTML = `<p class="cn-hint">${t('모두의 대답을 기다리는 중이에요')}</p>`;
        return;
      }
      this.drawDecideForm(); // decide
      return;
    }

    // 남의 차례
    if (s.phase === 'ask') {
      this.actionEl.innerHTML = `<p class="cn-hint">${t('{0} 님이 질문을 쓰는 중…', escapeHtml(turnName))}</p>`;
      return;
    }
    if (s.phase === 'decide') {
      this.actionEl.innerHTML = `<p class="cn-hint">${t('{0} 님이 정답을 고민하는 중…', escapeHtml(turnName))}</p>`;
      return;
    }
    // answer 단계
    if (!mine.amAnswerer) {
      const why = me?.solved ? t('맞혀서 이번 판은 쉬어요') : t('이번 질문은 대답하지 않아도 돼요');
      this.actionEl.innerHTML = `<p class="cn-hint">${why}</p>`;
      return;
    }
    if (mine.answered) {
      this.actionEl.innerHTML = `<p class="cn-hint">${t('대답했어요 · 남은 사람을 기다리는 중')}</p>`;
      return;
    }
    this.drawAnswerForm();
  }

  /** 내 차례 1단계 — 질문 하나 */
  private drawAskForm(): void {
    this.actionEl.innerHTML = `
      <p class="cn-hint">${t('질문은 한 번 · 모두가 한 번씩 대답해요')}</p>
      <form class="cn-form" id="cn-ask-form">
        <input class="cn-input" id="cn-ask-input" type="text" maxlength="60" autocomplete="off"
               placeholder="${t('예: 나 먹을 수 있는 거야?')}" />
        <button type="submit" class="cn-btn">${t('물어보기')}</button>
      </form>`;
    this.wireForm('cn-ask-form', 'cn-ask-input', (v) => this.cb.onAsk(v));
    this.focusSoon('cn-ask-input');
  }

  /** 내 차례 3단계 — 대답을 다 들었으니 정답을 말하거나 넘긴다 */
  private drawDecideForm(): void {
    this.actionEl.innerHTML = `
      <p class="cn-hint">${t('대답을 보고 정답을 말하거나, 다음 사람에게 넘겨요')}</p>
      <form class="cn-form" id="cn-guess-form">
        <input class="cn-input" id="cn-guess-input" type="text" maxlength="20" autocomplete="off"
               placeholder="${t('내 이마에 뭐가 붙어있을까?')}" />
        <button type="submit" class="cn-btn cn-btn-hl">${t('정답!')}</button>
        <button type="button" class="cn-btn cn-btn-ghost" id="cn-pass">${t('넘기기')}</button>
      </form>`;
    this.wireForm('cn-guess-form', 'cn-guess-input', (v) => this.cb.onGuess(v));
    this.actionEl.querySelector<HTMLButtonElement>('#cn-pass')
      ?.addEventListener('click', () => this.cb.onPass());
    this.focusSoon('cn-guess-input');
  }

  /** 남 차례 2단계 — 나도 한 번은 꼭 대답해야 한다 */
  private drawAnswerForm(): void {
    this.actionEl.innerHTML = `
      <p class="cn-hint">${t('거짓말은 금지 · 애매하게 답하는 건 OK')}</p>
      <form class="cn-form" id="cn-ans-form">
        <input class="cn-input" id="cn-ans-input" type="text" maxlength="60" autocomplete="off"
               placeholder="${t('그건 좀 애매한데…')}" />
        <button type="submit" class="cn-btn">${t('대답')}</button>
      </form>
      <div class="cn-quick">${QUICK.map((q) =>
        `<button type="button" class="cn-btn cn-btn-ghost cn-quick-btn" data-q="${escapeHtml(q)}">${escapeHtml(q)}</button>`,
      ).join('')}</div>`;
    this.wireForm('cn-ans-form', 'cn-ans-input', (v) => this.cb.onAnswer(v));
    this.actionEl.querySelectorAll<HTMLButtonElement>('.cn-quick-btn').forEach((b) => {
      b.addEventListener('click', () => this.cb.onAnswer(b.dataset['q'] ?? ''));
    });
    this.focusSoon('cn-ans-input');
  }

  private wireForm(formId: string, inputId: string, send: (v: string) => void): void {
    const form = this.actionEl.querySelector<HTMLFormElement>('#' + formId);
    const input = this.actionEl.querySelector<HTMLInputElement>('#' + inputId);
    if (!form || !input) return;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) return;
      input.value = '';
      send(v);
    });
  }

  /** 채팅 등 다른 곳을 치고 있으면 포커스를 뺏지 않는다 */
  private focusSoon(inputId: string): void {
    const a = document.activeElement;
    if (a && a !== document.body && !this.root.contains(a)) return;
    window.setTimeout(() => {
      const b = document.activeElement;
      if (b && b !== document.body && !this.root.contains(b)) return;
      this.actionEl.querySelector<HTMLInputElement>('#' + inputId)?.focus();
    }, 40);
  }
}

/* 색은 theme.css 변수를 쓴다 (하드코딩 금지 규약) */
const CSS = `
.cn-screen{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;
  justify-content:safe center;gap:8px;padding:12px 14px;box-sizing:border-box;overflow:auto;
  font-family:var(--font-sans);color:var(--text-main);}
.cn-top{display:flex;flex-direction:column;align-items:center;gap:5px;flex:0 0 auto;}
.cn-pill{font-size:13px;font-weight:800;padding:4px 12px;border-radius:var(--radius-full);
  background:var(--bg-subtle);color:var(--text-muted);}
.cn-turn{font-size:18px;font-weight:800;color:var(--text-muted);}
.cn-turn.is-mine{color:var(--highlight-ink);background:var(--highlight-soft);
  padding:3px 14px;border-radius:var(--radius-full);}

.cn-me{flex:0 0 auto;}
.cn-card{background:var(--bg-card);border:2px solid var(--border-soft);
  border-radius:var(--radius-md);padding:8px 11px;text-align:center;
  box-shadow:var(--shadow-sm);}
.cn-card.is-turn{border-color:var(--highlight);background:var(--highlight-soft);}
.cn-card.is-solved{border-color:var(--mint-300);background:var(--mint-100);}
.cn-label{font-size:11.5px;font-weight:800;color:var(--text-muted);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.cn-word{font-size:17px;font-weight:900;margin-top:2px;}
.cn-sub{font-size:10.5px;font-weight:700;color:var(--text-muted);margin-top:1px;}

/* 내 이마 — 가장 크게. 여기만 ??? 로 가려진다 */
.cn-card-me{min-width:200px;padding:11px 24px;border-width:2.5px;border-color:var(--accent);
  box-shadow:var(--shadow-md);}
.cn-card-me .cn-word{font-size:clamp(24px, 5vh, 34px);letter-spacing:1px;}
.cn-card-me.is-solved{border-color:var(--mint-500);}

/* 지금 질문 */
.cn-q{flex:0 0 auto;width:100%;max-width:520px;display:flex;flex-direction:column;
  align-items:center;gap:3px;padding:8px 16px;box-sizing:border-box;
  background:var(--accent-soft);border-radius:var(--radius-md);}
.cn-q[hidden]{display:none;}
.cn-q-text{font-size:15px;font-weight:800;text-align:center;word-break:break-word;}
.cn-q-meta{display:flex;align-items:center;gap:10px;font-size:11.5px;font-weight:800;
  color:var(--text-muted);}
.cn-timer{color:var(--accent);}
.cn-timer.is-hot{color:var(--danger);}
.cn-timer[hidden]{display:none;}

/* 사람별 카드 — 대답이 이 안에 쌓인다 */
/* flex:0 1 auto — 내용만큼만 차지한다. 1 1 auto 로 두면 사람이 적을 때
   카드와 입력란 사이가 터무니처럼 비어버린다 */
/* 사람 기둥 — 그 사람이 물어본 질문이 밑에 쌓인다 */
.cn-cards{flex:1 1 auto;min-height:0;display:grid;gap:8px;width:100%;max-width:980px;
  grid-template-columns:repeat(auto-fit,minmax(176px,1fr));align-items:start;
  /* 질문이 쌓이기 전에는 카드가 위에 몰려 가운데가 텅 빈다 → 가운데에 두고, 넘치면 위부터 */
  align-content:safe center;
  overflow-y:auto;scrollbar-width:thin;padding:2px;box-sizing:border-box;}
.cn-col{background:var(--bg-card);border:2px solid var(--border-soft);border-radius:var(--radius-md);
  display:flex;flex-direction:column;min-width:0;overflow:hidden;box-shadow:var(--shadow-sm);}
.cn-col.is-me{border-color:var(--accent);}
.cn-col.is-turn{border-color:var(--highlight);}
.cn-col.is-solved{border-color:var(--mint-300);}
.cn-col-head{padding:7px 10px 6px;border-bottom:1px solid var(--border-soft);}
.cn-col.is-me .cn-col-head{background:var(--accent-soft);}
.cn-col.is-turn .cn-col-head{background:var(--highlight-soft);}
.cn-col.is-solved .cn-col-head{background:var(--mint-100);}
.cn-col .cn-label{display:flex;gap:5px;align-items:baseline;flex-wrap:wrap;
  font-size:13px;font-weight:700;color:var(--text-muted);}
.cn-tag{font-size:11px;font-weight:900;padding:0 6px;border-radius:var(--radius-full);
  background:var(--bg-card);border:1px solid var(--border-soft);color:var(--text-muted);}
.cn-tag.is-ok{color:var(--mint-500);border-color:var(--mint-300);}
.cn-col .cn-word{font-size:24px;font-weight:900;margin-top:1px;word-break:break-all;line-height:1.25;}
.cn-col .cn-word.is-hidden{color:var(--text-muted);letter-spacing:2px;}
.cn-col-wait{padding:11px 10px;font-size:13px;color:var(--text-muted);}

.cn-qs{display:flex;flex-direction:column;max-height:30vh;overflow-y:auto;scrollbar-width:thin;}
.cn-q-item{padding:7px 10px;border-bottom:1px solid var(--border-soft);}
.cn-q-item:last-child{border-bottom:0;}
.cn-q-head{display:flex;gap:5px;align-items:baseline;font-size:14px;font-weight:700;
  word-break:break-word;line-height:1.35;}
.cn-qno{flex:0 0 auto;font-size:10px;font-weight:900;color:var(--accent);}
.cn-a-list{display:flex;flex-direction:column;gap:1px;margin-top:4px;}
.cn-a{display:flex;gap:5px;align-items:baseline;font-size:12px;line-height:1.4;}
.cn-a i{font-style:normal;flex:0 0 auto;min-width:3.2em;color:var(--text-muted);font-size:10.5px;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.cn-a b{font-weight:900;word-break:break-word;}
.cn-a.is-wait b{font-weight:600;color:var(--text-muted);}
.cn-a.is-none b{color:var(--text-muted);}
.cn-empty{font-size:12.5px;color:var(--text-muted);}

.cn-news{flex:0 0 auto;font-size:13px;font-weight:700;color:var(--text-muted);text-align:center;}
.cn-news[hidden]{display:none;}

.cn-action{display:flex;flex-direction:column;align-items:center;gap:6px;flex:0 0 auto;
  width:100%;max-width:460px;}
.cn-hint{font-size:14px;color:var(--text-muted);margin:0;text-align:center;}
.cn-form{display:flex;gap:6px;align-items:center;width:100%;}
/* flex 자식 input 은 min-width:0 을 꼭 붙인다 — 안 그러면 고유 폭 밑으로 안 줄어서 버튼이 밀려난다 */
.cn-input{flex:1 1 0;min-width:0;padding:9px 15px;border:1.5px solid var(--border);
  border-radius:var(--radius-full);font:inherit;font-size:14px;background:var(--bg-inset);
  color:var(--text-main);outline:none;}
.cn-input:focus{border-color:var(--accent);box-shadow:0 0 0 3px rgba(63,179,162,.20);}
.cn-btn{font:inherit;font-weight:800;font-size:13.5px;color:#fff;background:var(--accent);
  border:none;border-radius:var(--radius-full);padding:9px 16px;cursor:pointer;white-space:nowrap;}
.cn-btn:hover{background:var(--accent-hover);}
.cn-btn-hl{background:var(--highlight);color:var(--highlight-ink);padding:7px 15px;font-size:13px;}
.cn-btn-hl:hover{background:var(--highlight);filter:brightness(.95);}
.cn-btn-ghost{background:transparent;color:var(--text-muted);border:1.5px solid var(--border);
  padding:6px 13px;font-size:13px;}
.cn-btn-ghost:hover{background:var(--bg-subtle);}
.cn-quick{display:flex;gap:6px;}
.cn-quick-btn{padding:4px 14px;font-size:12.5px;}

.cn-notice{font-size:12.5px;font-weight:700;color:var(--danger);text-align:center;flex:0 0 auto;}
.cn-notice[hidden]{display:none;}
`;
