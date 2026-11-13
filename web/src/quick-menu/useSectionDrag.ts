// Quick menu: dragging a section by its handle in Edit (mouse and pen; on a
// touch screen the arrows move sections). The dragged row and the drop
// marker are moved straight on the page: a pointer move comes too often to
// draw through React, and the row and the card keep their classes while their
// own class names stay the same. The page's pointer listeners
// (./usePageListeners.ts) feed `move` and `end`.

import { useRef } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { reducedMotion } from "@starlove/ui/prefs";
import type { SectionId } from "./config.ts";
import { dropTarget } from "./dom.ts";
import type { DropTarget } from "./dom.ts";
import { DURATIONS, EASE } from "./flip.ts";

interface Drag {
  id: SectionId;
  item: HTMLElement;
  x: number;
  y: number;
  target: DropTarget | null;
  pid: number;
  marker: HTMLElement;
}

export interface SectionDrag {
  /** On a section's handle: starts a drag in Edit. */
  gripDown: (e: ReactPointerEvent<HTMLSpanElement>, id: SectionId) => void;
  /** A pointer move anywhere on the page. */
  move: (e: PointerEvent) => void;
  /** A pointer released anywhere on the page: where the section was dropped, or null (it slides back). */
  end: (e: PointerEvent) => { id: SectionId; target: DropTarget } | null;
  /** Ends a drag in progress where it is, the row sliding back; false when there was none. */
  cancel: () => boolean;
}

export function useSectionDrag(cardRef: RefObject<HTMLDivElement | null>, editing: boolean): SectionDrag {
  const drag = useRef<Drag | null>(null);

  /** Takes the drag off the page; returns where the row was dragged to. */
  const finish = (d: Drag): string => {
    d.marker.remove();
    cardRef.current?.classList.remove("is-dragging");
    d.item.classList.remove("is-dragging");
    const from = d.item.style.transform;
    d.item.style.transform = "";
    return from;
  };

  const slideBack = (d: Drag, from: string): void => {
    if (!reducedMotion() && from) d.item.animate([{ transform: from }, { transform: "none" }], { duration: DURATIONS.item, easing: EASE });
  };

  const gripDown = (e: ReactPointerEvent<HTMLSpanElement>, id: SectionId): void => {
    const card = cardRef.current;
    const item = e.currentTarget.closest<HTMLElement>(".qm-edit-item");
    if (e.pointerType === "touch" || !editing || !card || !item) return;
    e.preventDefault();
    const marker = document.createElement("div");
    marker.className = "qm-drop-marker";
    marker.setAttribute("aria-hidden", "true");
    card.append(marker);
    drag.current = { id, item, x: e.clientX, y: e.clientY, target: null, pid: e.pointerId, marker };
    item.classList.add("is-dragging");
    card.classList.add("is-dragging");
  };

  const move = (e: PointerEvent): void => {
    const d = drag.current;
    const card = cardRef.current;
    if (!d || !card || e.pointerId !== d.pid) return;
    d.item.style.transform = `translate(${e.clientX - d.x}px, ${e.clientY - d.y}px)`;
    const t = dropTarget(card, e.clientX, e.clientY);
    if (!t) return;
    // Past the card's edge, the last place shown stays the drop.
    d.target = t;
    const c = card.getBoundingClientRect();
    d.marker.style.left = `${t.left - c.left}px`;
    d.marker.style.width = `${t.width}px`;
    d.marker.style.top = `${t.y - c.top - 2}px`;
    d.marker.style.opacity = "1";
  };

  const end = (e: PointerEvent): { id: SectionId; target: DropTarget } | null => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pid) return null;
    drag.current = null;
    const from = finish(d);
    if (!d.target) {
      slideBack(d, from);
      return null;
    }
    return { id: d.id, target: d.target };
  };

  const cancel = (): boolean => {
    const d = drag.current;
    if (!d) return false;
    drag.current = null;
    slideBack(d, finish(d));
    return true;
  };

  return { gripDown, move, end, cancel };
}
