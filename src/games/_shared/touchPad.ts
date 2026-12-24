/**
 * 키보드로만 하던 게임에 붙이는 화면 버튼 (터치 기기 전용).
 *
 * 누르면 **진짜 키 이벤트를 흉내 내서** 보낸다. 게임마다 이미 있는 키 처리
 * (꾹 누르면 반복, 좌우 동시 입력, 일시정지 확인)를 그대로 타라고 일부러 이렇게 했다.
 */
import { t } from '../../core/i18n';

export interface PadKey {
  /** KeyboardEvent.code */
  code: string;
  /** KeyboardEvent.key */
  key: string;
  label: string;
  /** 스크린리더용 설명 (한국어 원문) */
  title: string;
}

/** 터치 기기가 아니면 아무것도 안 만든다. 반환값은 제거 함수. */
export function mountTouchPad(canvas: HTMLCanvasElement, left: PadKey[], right: PadKey[]): () => void {
  const wrap = canvas.parentElement;
  if (!wrap || !window.matchMedia('(pointer: coarse)').matches) return () => {};

  const releases: Array<() => void> = [];
  const build = (keys: PadKey[], side: 'left' | 'right'): HTMLElement => {
    const pad = document.createElement('div');
    pad.className = `touch-pad is-${side}`;
    for (const k of keys) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'touch-pad-btn';
      btn.textContent = k.label;
      btn.setAttribute('aria-label', t(k.title));

      let held = false;
      const send = (type: 'keydown' | 'keyup'): void => {
        window.dispatchEvent(new KeyboardEvent(type, { code: k.code, key: k.key, cancelable: true }));
      };
      const release = (): void => {
        if (!held) return;
        held = false;
        btn.classList.remove('is-held');
        send('keyup');
      };
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        // 손가락이 버튼 밖으로 살짝 미끄러져도 떼는 순간을 놓치지 않게
        btn.setPointerCapture(e.pointerId);
        held = true;
        btn.classList.add('is-held');
        send('keydown');
      });
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
      releases.push(release);
      pad.appendChild(btn);
    }
    wrap.appendChild(pad);
    return pad;
  };

  const pads = [build(left, 'left'), build(right, 'right')];
  wrap.classList.add('has-touch-pad');
  return () => {
    releases.forEach((r) => r());
    pads.forEach((p) => p.remove());
    wrap.classList.remove('has-touch-pad');
  };
}
