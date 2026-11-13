// Quick menu: swiping a session row sideways dismisses it (touch and pen; a
// mouse uses the row's x). Past a third of the row's width it leaves from
// where the finger left it; short of that it slides back. A vertical move
// first is a scroll, not a swipe, and the tap that ends a swipe isn't a
// choice: `clickCapture` on the card swallows it.

import { useRef } from "react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { reducedMotion } from "@starlove/ui/prefs";
import { DURATIONS, EASE } from "./flip.ts";
import type { Exit } from "./flip.ts";

interface Swipe {
  row: HTMLElement;
  id: string;
  x: number;
  y: number;
  dx: number;
  active: boolean;
  pid: number;
  w: number;
}

type RowEvent = ReactPointerEvent<HTMLLIElement>;

export interface SwipeDismiss {
  down: (e: RowEvent, id: string) => void;
  move: (e: RowEvent) => void;
  end: (e: RowEvent) => void;
  cancel: (e: RowEvent) => void;
  clickCapture: (e: ReactMouseEvent) => void;
}

export function useSwipeDismiss(dismiss: (id: string, exit?: Exit) => void): SwipeDismiss {
  const swipe = useRef<Swipe | null>(null);
  const suppressClick = useRef(false);

  const down = (e: RowEvent, id: string): void => {
    if (e.pointerType === "mouse") return;
    if (e.target instanceof Element && e.target.closest(".qm-x")) return;
    const row = e.currentTarget;
    swipe.current = { row, id, x: e.clientX, y: e.clientY, dx: 0, active: false, pid: e.pointerId, w: row.getBoundingClientRect().width };
  };

  const move = (e: RowEvent): void => {
    const sw = swipe.current;
    if (!sw || e.pointerId !== sw.pid) return;
    const dx = e.clientX - sw.x;
    const dy = e.clientY - sw.y;
    if (!sw.active) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        swipe.current = null;
        return;
      }
      if (Math.abs(dx) > 10) {
        sw.active = true;
        sw.row.classList.add("is-swiping");
        try {
          sw.row.setPointerCapture(e.pointerId);
        } catch {
          // Synthetic events have no capture.
        }
      }
    }
    if (sw.active) {
      sw.dx = dx;
      sw.row.style.transform = `translateX(${dx}px)`;
      sw.row.style.opacity = String(Math.max(0.25, 1 - Math.abs(dx) / sw.w));
    }
  };

  const end = (e: RowEvent): void => {
    const sw = swipe.current;
    if (!sw || e.pointerId !== sw.pid) return;
    swipe.current = null;
    if (!sw.active) return;
    suppressClick.current = true;
    setTimeout(() => {
      suppressClick.current = false;
    }, 350);
    sw.row.classList.remove("is-swiping");
    const from = sw.row.style.transform;
    const fromOpacity = Number(sw.row.style.opacity);
    sw.row.style.transform = "";
    sw.row.style.opacity = "";
    if (Math.abs(sw.dx) > sw.w * 0.33) {
      dismiss(sw.id, { dx: Math.sign(sw.dx) * sw.w, from, fromOpacity });
      return;
    }
    if (!reducedMotion()) sw.row.animate([{ transform: from }, { transform: "none" }], { duration: DURATIONS.item, easing: EASE });
  };

  const cancel = (e: RowEvent): void => {
    const sw = swipe.current;
    if (!sw || e.pointerId !== sw.pid) return;
    sw.row.style.transform = "";
    sw.row.style.opacity = "";
    sw.row.classList.remove("is-swiping");
    swipe.current = null;
  };

  const clickCapture = (e: ReactMouseEvent): void => {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  return { down, move, end, cancel, clickCapture };
}
