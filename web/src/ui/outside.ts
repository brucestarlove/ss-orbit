// "Click outside" for popovers that hold text people select.
//
// Browsers fire the click that ends a drag on the nearest common ancestor of
// where the press began and where it ended. So when someone selects text in a
// popover and lets go past its edge, that click lands outside the popover,
// and a plain "click outside closes" would shut it on their selection. This
// remembers where the press began: a click counts as outside only when its
// press began outside too. A click with no press (from the keyboard) is
// judged by its target alone.

import { useEffect, useEffectEvent } from "react";

/**
 * Calls `onOutside` for a click outside, while `enabled`. `isInside` says
 * whether a node is part of the popover (its trigger usually counts).
 */
export function useOutsideClick(isInside: (target: Node | null) => boolean, onOutside: () => void, enabled = true): void {
  const inside = useEffectEvent((target: EventTarget | null) => isInside(target instanceof Node ? target : null));
  const outside = useEffectEvent(() => onOutside());
  useEffect(() => {
    if (!enabled) return;
    let pressBeganInside = false;
    const down = (event: PointerEvent): void => {
      pressBeganInside = inside(event.target);
    };
    // A press that never becomes a click (a cancelled touch, a key typed
    // before the next click) must not shield the click after it.
    const reset = (): void => {
      pressBeganInside = false;
    };
    const click = (event: MouseEvent): void => {
      const began = pressBeganInside;
      pressBeganInside = false;
      if (began || inside(event.target)) return;
      outside();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointercancel", reset, true);
    document.addEventListener("keydown", reset, true);
    document.addEventListener("click", click);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointercancel", reset, true);
      document.removeEventListener("keydown", reset, true);
      document.removeEventListener("click", click);
    };
  }, [enabled]);
}

/** True when text is selected (not just a caret) and the selection starts or ends inside `node`. */
export function hasSelectionWithin(node: Node | null, selection: Selection | null = getSelection()): boolean {
  if (!node || !selection || selection.isCollapsed || !selection.rangeCount) return false;
  const { anchorNode, focusNode } = selection;
  return Boolean((anchorNode && node.contains(anchorNode)) || (focusNode && node.contains(focusNode)));
}

/** How far (px) to move a flyout whose box is `rect` so it sits inside a screen `viewportWidth` wide. */
export function flyoutShift(rect: DOMRect, viewportWidth: number, margin = 12): number {
  let shift = 0;
  if (rect.right > viewportWidth - margin) shift = viewportWidth - margin - rect.right;
  if (rect.left + shift < margin) shift = margin - rect.left;
  return Math.round(shift);
}

/** Moves an open flyout sideways into view (and back, when it already fits). */
export function fitToViewport(el: HTMLElement | null): void {
  if (!el || el.hidden) return;
  el.style.translate = "";
  const shift = flyoutShift(el.getBoundingClientRect(), document.documentElement.clientWidth);
  if (shift) el.style.translate = `${shift}px 0`;
}
