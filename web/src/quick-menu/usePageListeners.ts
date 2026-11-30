// Quick menu: the page around it while it's open. A press that began and
// ended outside closes it; Escape cancels a section drag, else closes; Tab
// and Shift+Tab stay inside the card, in every browser's Tab order; a section drag follows the pointer
// anywhere on the page; a resize lays the card out again.

import { useEffect, useEffectEvent } from "react";
import type { RefObject } from "react";
import type { SectionId } from "./config.ts";
import { focusables } from "./dom.ts";
import type { DropTarget } from "./dom.ts";
import type { SectionDrag } from "./useSectionDrag.ts";

interface PageOptions {
  open: boolean;
  cardRef: RefObject<HTMLDivElement | null>;
  opener: () => HTMLElement | null;
  close: (options?: { returnFocus?: boolean }) => void;
  drag: SectionDrag;
  onDrop: (id: SectionId, target: DropTarget) => void;
  onResize: () => void;
}

export function usePageListeners({ open, cardRef, opener, close, drag, onDrop, onResize }: PageOptions): void {
  const isInside = useEffectEvent((target: EventTarget | null): boolean => {
    if (!(target instanceof Node)) return false;
    return Boolean(cardRef.current?.contains(target) || opener()?.contains(target));
  });

  const onKeydown = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      // A layer inside the card (the board picker) closes before the menu does.
      const layer = cardRef.current?.querySelector("[data-layer]");
      if (layer) layer.dispatchEvent(new Event("qm-dismiss"));
      else if (!drag.cancel()) close();
      return;
    }
    const card = cardRef.current;
    if (e.key !== "Tab" || !card) return;
    const items = focusables(card);
    const firstItem = items[0];
    const lastItem = items.at(-1);
    if (!firstItem || !lastItem) return;
    if (!card.contains(document.activeElement)) {
      e.preventDefault();
      (e.shiftKey ? lastItem : firstItem).focus();
    } else if (e.shiftKey && document.activeElement === firstItem) {
      e.preventDefault();
      lastItem.focus();
    } else if (!e.shiftKey && document.activeElement === lastItem) {
      e.preventDefault();
      firstItem.focus();
    }
  });

  const onOutside = useEffectEvent(() => close({ returnFocus: false }));
  const onTabbedOut = useEffectEvent((e: FocusEvent, back: boolean) => {
    const card = cardRef.current;
    if (!card || !(e.target instanceof Node) || !card.contains(e.target)) return;
    if (e.relatedTarget instanceof Node && card.contains(e.relatedTarget)) return;
    setTimeout(() => {
      if (card.contains(document.activeElement)) return;
      const items = focusables(card);
      (back ? items.at(-1) : items[0])?.focus();
    });
  });
  const onDragMove = useEffectEvent((e: PointerEvent) => drag.move(e));
  const onDragUp = useEffectEvent((e: PointerEvent) => {
    const drop = drag.end(e);
    if (drop) onDrop(drop.id, drop.target);
  });
  const resized = useEffectEvent(() => onResize());

  useEffect(() => {
    if (!open) return;
    // Close only on a press that began outside and ended outside: a drag
    // from inside (selecting text, moving a section) that ends past the edge
    // fires its click on a common ancestor, outside the card.
    let began = false;
    let ended = false;
    // The direction of a Tab the trap let through, until its key comes up.
    let tabbed: "forward" | "back" | null = null;
    const down = (e: PointerEvent): void => {
      began = isInside(e.target);
      ended = false;
    };
    const up = (e: PointerEvent): void => {
      ended = isInside(e.target);
    };
    // A press that never becomes a click, or a key typed before the next
    // click, must not shield the click after it.
    const reset = (): void => {
      began = false;
    };
    const click = (e: MouseEvent): void => {
      const wasBegun = began;
      const wasEnded = ended;
      began = false;
      ended = false;
      if (wasBegun || wasEnded || isInside(e.target)) return;
      onOutside();
    };
    const key = (e: KeyboardEvent): void => {
      onKeydown(e);
      tabbed = e.key === "Tab" && !e.defaultPrevented ? (e.shiftKey ? "back" : "forward") : null;
    };
    const keyup = (): void => {
      tabbed = null;
    };
    // Where Tab passes over buttons and links (Safari's default), it never
    // lands on the card's last control, so the wrap above never runs and focus
    // leaves for the page behind. Pull it back to the far end instead.
    const left = (e: FocusEvent): void => {
      if (tabbed) onTabbedOut(e, tabbed === "back");
    };
    const move = (e: PointerEvent): void => onDragMove(e);
    const drop = (e: PointerEvent): void => onDragUp(e);
    const resize = (): void => resized();
    document.addEventListener("keydown", key, true);
    document.addEventListener("keyup", keyup, true);
    document.addEventListener("focusout", left, true);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", reset, true);
    document.addEventListener("keydown", reset, true);
    document.addEventListener("click", click, true);
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", drop);
    addEventListener("resize", resize);
    return () => {
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("keyup", keyup, true);
      document.removeEventListener("focusout", left, true);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", reset, true);
      document.removeEventListener("keydown", reset, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", drop);
      removeEventListener("resize", resize);
    };
  }, [open]);
}
