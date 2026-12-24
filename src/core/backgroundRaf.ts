/**
 * 탭이 가려져도 게임 루프가 돌게 한다.
 *
 * 브라우저는 안 보이는 탭의 requestAnimationFrame 을 통째로 멈춘다. 우리 게임은 전부
 * rAF 로 돌아서, 탭만 바꾸면 똥 피하기에서 안 죽고, 방장이 바꾸면 모두의 게임이 멈췄다.
 * 워커의 타이머는 가려져도 안 느려지므로, 가려진 동안만 워커가 대신 프레임을 깨운다.
 * 게임마다 고치지 않으려고 rAF 자체를 감싼다 (main.ts 에서 한 번만 호출).
 *
 * shortcut: 폰에서 화면을 끄면 페이지가 통째로 얼어 이걸로도 못 살린다 — 그땐 재연결 유예가 맡는다.
 */
const HIDDEN_FRAME_MS = 33;

export function installBackgroundRaf(): void {
  const native = window.requestAnimationFrame.bind(window);
  const pending = new Map<number, FrameRequestCallback>();
  let nextId = 0;
  let worker: Worker | null = null;

  const run = (id: number, now: number): void => {
    const cb = pending.get(id);
    if (!cb) return; // 취소됐거나 워커가 먼저 돌렸다
    pending.delete(id);
    cb(now);
  };

  window.requestAnimationFrame = (cb) => {
    const id = ++nextId;
    pending.set(id, cb);
    native((now) => run(id, now));
    return id;
  };
  window.cancelAnimationFrame = (id) => { pending.delete(id); };

  document.addEventListener('visibilitychange', () => {
    worker?.terminate();
    worker = null;
    if (!document.hidden) return;
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${HIDDEN_FRAME_MS})`]));
    worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = () => {
      const now = performance.now();
      for (const id of [...pending.keys()]) run(id, now);
    };
  });
}
