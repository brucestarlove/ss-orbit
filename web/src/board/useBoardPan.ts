// Panning the board sideways: drag its empty space, hold both mouse buttons
// anywhere (over cards too), drag two fingers, or turn a sideways wheel. A
// right-click on the board outside a card shows no browser menu. A pan ends
// with a click, which is swallowed so nothing opens.

import { useEffect } from "react";
import type { RefObject } from "react";
import { snaps } from "./show-lane.ts";

const DRAG_THRESHOLD = 4;
const LINE_SCROLL_PX = 16;

export function useBoardPan(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const board = ref.current;
    if (!board) return;
    const controller = new AbortController();
    const { signal } = controller;
    let active = false;
    let dragged = false;
    let startX = 0;
    let startScroll = 0;
    let pointerId = 0;
    const ignore = (target: EventTarget | null): boolean =>
      target instanceof Element && Boolean(target.closest(".card") ?? target.closest("a, button, input, select, textarea, [draggable='true']"));

    board.addEventListener(
      "wheel",
      (event) => {
        // Where the board snaps to lanes, the browser's own wheel moves it a lane at a time; a step made here would be snapped back.
        if (event.defaultPrevented || event.ctrlKey || snaps(board)) return;
        const sideways = event.deltaX || (event.shiftKey ? event.deltaY : 0);
        if (!sideways) return;
        if (!(Math.abs(sideways) >= Math.abs(event.deltaY) || event.shiftKey) || board.scrollWidth <= board.clientWidth) return;
        event.preventDefault();
        board.scrollLeft += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? sideways * LINE_SCROLL_PX : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? sideways * Math.max(board.clientWidth, 1) : sideways;
      },
      { passive: false, signal }
    );

    board.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button !== 0) return;
        // A fresh press clears a swallow left by a pan that ended with no click.
        dragged = false;
        if (ignore(event.target)) return;
        active = true;
        pointerId = event.pointerId;
        startX = event.clientX;
        startScroll = board.scrollLeft;
        board.classList.add("is-grabbing");
      },
      { signal }
    );
    board.addEventListener(
      "pointermove",
      (event) => {
        if (!active || event.pointerId !== pointerId) return;
        const delta = event.clientX - startX;
        if (!dragged && Math.abs(delta) > DRAG_THRESHOLD) {
          dragged = true;
          try {
            board.setPointerCapture(pointerId);
          } catch {
            // Some browsers can't capture here; the pan still follows.
          }
        }
        if (dragged) {
          event.preventDefault();
          board.scrollLeft = startScroll - delta;
        }
      },
      { signal }
    );
    const end = (event: PointerEvent): void => {
      if (!active || event.pointerId !== pointerId) return;
      active = false;
      board.classList.remove("is-grabbing");
      try {
        board.releasePointerCapture(pointerId);
      } catch {
        // Nothing was captured.
      }
    };
    board.addEventListener("pointerup", end, { signal });
    board.addEventListener("pointercancel", end, { signal });
    board.addEventListener("pointerleave", end, { signal });
    board.addEventListener(
      "click",
      (event) => {
        if (!dragged) return;
        event.stopPropagation();
        event.preventDefault();
        dragged = false;
      },
      { capture: true, signal }
    );

    // Both mouse buttons held: pan anywhere, over cards too.
    let bothPanning = false;
    let bothLastX = 0;
    let swallowMenu = false;
    const beginBoth = (x: number): void => {
      bothPanning = true;
      bothLastX = x;
      swallowMenu = true;
      active = false;
      board.classList.add("is-grabbing");
    };
    board.addEventListener(
      "pointerdown",
      (event) => {
        if (event.pointerType === "mouse" && (event.buttons & 3) === 3) beginBoth(event.clientX);
      },
      { signal }
    );
    board.addEventListener(
      "pointermove",
      (event) => {
        if (event.pointerType !== "mouse") return;
        if ((event.buttons & 3) === 3) {
          event.preventDefault();
          if (!bothPanning) {
            beginBoth(event.clientX);
            return;
          }
          const delta = event.clientX - bothLastX;
          if (delta) {
            board.scrollLeft -= delta;
            bothLastX = event.clientX;
            dragged = true;
          }
        } else if (bothPanning) {
          bothPanning = false;
          board.classList.remove("is-grabbing");
        }
      },
      { signal }
    );
    board.addEventListener(
      "pointerup",
      (event) => {
        if (event.pointerType === "mouse" && bothPanning && (event.buttons & 3) !== 3) {
          bothPanning = false;
          board.classList.remove("is-grabbing");
        }
      },
      { signal }
    );
    board.addEventListener(
      "contextmenu",
      (event) => {
        if (swallowMenu) {
          event.preventDefault();
          event.stopPropagation();
          swallowMenu = false;
          return;
        }
        const onCard = event.target instanceof Element && event.target.closest(".card");
        if (!onCard) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      { capture: true, signal }
    );

    // Two fingers: touch events, so the browser's own two-finger scroll can be stopped.
    let touchPanning = false;
    let touchLastX = 0;
    const centre = (touches: TouchList): number => ((touches[0]?.clientX ?? 0) + (touches[1]?.clientX ?? 0)) / 2;
    board.addEventListener(
      "touchstart",
      (event) => {
        dragged = false;
        if (event.touches.length === 2) {
          touchPanning = true;
          touchLastX = centre(event.touches);
          active = false;
          board.classList.add("is-grabbing");
        } else {
          touchPanning = false;
        }
      },
      { passive: true, signal }
    );
    board.addEventListener(
      "touchmove",
      (event) => {
        if (!touchPanning || event.touches.length !== 2) return;
        const x = centre(event.touches);
        const delta = x - touchLastX;
        if (delta) {
          event.preventDefault();
          board.scrollLeft -= delta;
          touchLastX = x;
          dragged = true;
        }
      },
      { passive: false, signal }
    );
    const endTouch = (event: TouchEvent): void => {
      if (event.touches.length < 2 && touchPanning) {
        touchPanning = false;
        board.classList.remove("is-grabbing");
      }
    };
    board.addEventListener("touchend", endTouch, { passive: true, signal });
    board.addEventListener("touchcancel", endTouch, { passive: true, signal });
    return () => controller.abort();
  }, [ref]);
}
