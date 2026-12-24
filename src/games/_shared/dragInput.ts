/**
 * 캔버스 드래그 입력 — 마우스와 손가락을 한 벌로 받는다.
 *
 * 왜 마우스 이벤트를 안 쓰나: 터치에서 손가락을 끌면 브라우저가 mousemove 를 아예 안 보낸다.
 * 그래서 드래그로 하는 게임이 폰에서 통째로 안 됐다. 포인터 이벤트는 둘 다 온다.
 */
export interface DragHandlers {
  down: (e: PointerEvent) => void;
  /** 누르지 않은 마우스 이동(호버)에도 불린다 */
  move: (e: PointerEvent) => void;
  up: (e: PointerEvent) => void;
  /**
   * 알림창·전화 등으로 시스템이 터치를 뺏어갔을 때. 안 주면 up 으로 처리한다.
   * 놓는 순간 발사되는 게임은 꼭 줄 것 — 안 그러면 전화가 왔다고 알이 날아간다.
   */
  cancel?: () => void;
}

/** 반환값은 해제 함수. move/up 은 캔버스 밖에서 놓아도 끝나도록 window 에 단다. */
export function bindDrag(canvas: HTMLCanvasElement, h: DragHandlers): () => void {
  // 두 번째 손가락(화면을 쥔 손 등)이 진행 중인 드래그를 건드리지 못하게 첫 손가락만 본다
  const primary = (fn: (e: PointerEvent) => void) => (e: PointerEvent): void => {
    if (e.isPrimary) fn(e);
  };
  const down = primary(h.down);
  const move = primary(h.move);
  const up = primary(h.up);
  const cancel = primary((e) => (h.cancel ? h.cancel() : h.up(e)));

  canvas.addEventListener('pointerdown', down);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  return () => {
    canvas.removeEventListener('pointerdown', down);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
  };
}
