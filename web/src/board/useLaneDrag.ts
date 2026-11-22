// Reordering lanes by dragging a lane's header, with a marker between lanes
// where it will land. It uses the pointer, not the browser's drag and drop,
// so it never meets a card's drag (the board's drop handler moves cards) and
// the drop marker is ours to draw. The press is claimed on the header only
// (never its buttons or a name being typed), so the board's pan, which would
// start on the same press, never sees it. A touch press is left alone, since
// the board pans under a finger; the lane menu's Move left and Move right
// serve touch and the keyboard.

import { useEffect, useState } from "react";
import type { RefObject } from "react";
import type { OrbitApp } from "../orbit/app.ts";
import { moveLane } from "./lane-actions.ts";

const START_DISTANCE = 5;
const EDGE = 56;
const EDGE_STEP = 14;

export interface LaneDragState {
  id: string;
  name: string;
  /** Where the lane would go: before the shown lane at this index. */
  slot: number;
  /** The drop marker, in the board's own scrolling space. */
  marker: { left: number; top: number; height: number };
  /** The pointer, for the name that follows it. */
  x: number;
  y: number;
}

/** A press that may become a lane drag: on a lane's header, off its controls. */
function headerPress(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  if (target.closest("input, a, button:not(.lane-name-btn)")) return null;
  return target.closest<HTMLElement>("[data-lane-handle]");
}

function shown(board: HTMLElement): HTMLElement[] {
  return [...board.querySelectorAll<HTMLElement>(":scope > .lane[data-state-id]")];
}

/** Which gap between the lanes the pointer is in, and where to draw the marker for it. */
function slotAt(board: HTMLElement, clientX: number): { slot: number; marker: LaneDragState["marker"] } {
  const lanes = shown(board);
  const rects = lanes.map((lane) => lane.getBoundingClientRect());
  let slot = 0;
  for (const rect of rects) if (clientX > rect.left + rect.width / 2) slot += 1;
  const first = rects[0];
  const last = rects.at(-1);
  const box = board.getBoundingClientRect();
  let at = first?.left ?? box.left;
  if (slot > 0 && slot < rects.length) at = ((rects[slot - 1]?.right ?? 0) + (rects[slot]?.left ?? 0)) / 2;
  else if (slot > 0) at = (last?.right ?? at) + 6;
  else at -= 6;
  return {
    slot,
    marker: {
      left: Math.round(at - (box.left + board.clientLeft) + board.scrollLeft),
      top: Math.round((first?.top ?? box.top) - (box.top + board.clientTop) + board.scrollTop),
      height: Math.round(first?.height ?? 0)
    }
  };
}

export function useLaneDrag(boardRef: RefObject<HTMLElement | null>, app: OrbitApp): LaneDragState | null {
  const [drag, setDrag] = useState<LaneDragState | null>(null);

  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const controller = new AbortController();
    const { signal } = controller;
    let press: { id: string; name: string; pointerId: number; x: number; y: number } | null = null;
    let moving = false;
    let frame = 0;
    let pointer = { x: 0, y: 0 };
    let current: LaneDragState | null = null;

    const refresh = (): void => {
      if (!press) return;
      const { slot, marker } = slotAt(board, pointer.x);
      current = { id: press.id, name: press.name, slot, marker, x: pointer.x, y: pointer.y };
      setDrag(current);
    };
    const tick = (): void => {
      if (!moving) return;
      const box = board.getBoundingClientRect();
      if (pointer.x < box.left + EDGE) board.scrollLeft -= EDGE_STEP;
      else if (pointer.x > box.right - EDGE) board.scrollLeft += EDGE_STEP;
      refresh();
      frame = requestAnimationFrame(tick);
    };
    const stop = (): void => {
      cancelAnimationFrame(frame);
      moving = false;
      press = null;
      current = null;
      document.body.classList.remove("is-lane-dragging");
      setDrag(null);
    };

    board.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button !== 0 || event.pointerType === "touch") return;
        const head = headerPress(event.target);
        const lane = head?.closest<HTMLElement>(".lane[data-state-id]");
        if (!head || !lane?.dataset.stateId) return;
        press = { id: lane.dataset.stateId, name: lane.dataset.stateName ?? "", pointerId: event.pointerId, x: event.clientX, y: event.clientY };
        // The board's pan starts on any press that isn't on a card or a control.
        event.stopPropagation();
      },
      { capture: true, signal }
    );
    document.addEventListener(
      "pointermove",
      (event) => {
        if (!press || event.pointerId !== press.pointerId) return;
        pointer = { x: event.clientX, y: event.clientY };
        if (!moving) {
          if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < START_DISTANCE) return;
          moving = true;
          document.body.classList.add("is-lane-dragging");
          getSelection()?.removeAllRanges();
          frame = requestAnimationFrame(tick);
        }
        event.preventDefault();
        refresh();
      },
      { signal }
    );
    // The click a drag ends with would open the name for editing.
    const swallowNextClick = (): void => {
      const swallow = (click: MouseEvent): void => {
        click.stopPropagation();
        click.preventDefault();
      };
      board.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => board.removeEventListener("click", swallow, { capture: true }), 0);
    };
    const finish = (event: PointerEvent): void => {
      if (!press || event.pointerId !== press.pointerId) return;
      const landed = moving ? current : null;
      stop();
      if (!landed) return;
      swallowNextClick();
      moveLane(app, landed.id, landed.slot).catch(() => undefined);
    };
    // A drag cancelled: the release that follows moves nothing and opens nothing.
    const cancel = (): void => {
      if (moving) swallowNextClick();
      stop();
    };
    document.addEventListener("pointerup", finish, { signal });
    document.addEventListener("pointercancel", cancel, { signal });
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape" || !moving) return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
      },
      { signal, capture: true }
    );
    addEventListener("blur", cancel, { signal });
    return () => {
      controller.abort();
      stop();
    };
  }, [boardRef, app]);

  return drag;
}
