// Quick menu: what the menu reads off its own page. Focus order, the first
// thing to focus, scrolling a control into view, and where a dragged section
// would land. Plain DOM, so the gestures and the focus trap see exactly what
// is drawn.

import type { Column } from "./config.ts";

export const findFk = (card: Element, fk: string): HTMLElement | null => card.querySelector<HTMLElement>(`[data-fk="${CSS.escape(fk)}"]`);

export const isDisabled = (el: Element): boolean => el instanceof HTMLButtonElement && el.disabled;

/** The card's focusable controls in page order, leaving out ghosts and anything hidden. */
export function focusables(card: Element): HTMLElement[] {
  return [...card.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter(
    (el) => !el.closest(".qm-ghosts") && el.getClientRects().length > 0 && !el.closest("[hidden]")
  );
}

/** The title field when a shortcut opened the menu, else the first session waiting for you, else the selected tab, else the first row, else Close. */
export function firstFocusable(card: Element): HTMLElement | null {
  const main = card.querySelector(".qm-main");
  // A shortcut for a new card opened the menu: its title field comes first.
  const field = card.hasAttribute("data-focus-field") ? card.querySelector<HTMLElement>(".qm-new-title") : null;
  if (field && !field.closest("[hidden]") && !(field instanceof HTMLInputElement && field.disabled)) return field;
  return (
    card.querySelector<HTMLElement>('.qm-ses[data-state="waiting"] .qm-ses-main') ??
    card.querySelector<HTMLElement>('.qm-main [role="tab"][aria-selected="true"]') ??
    focusables(card).find((el) => main?.contains(el)) ??
    card.querySelector<HTMLElement>(".qm-close")
  );
}

/** Scrolls the column, panel or Edit body holding `el` just enough to show it. */
export function keepInView(el: Element): void {
  const box = el.closest(".qm-col, .qm-panel, .qm-scroll");
  if (!box) return;
  const r = el.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  if (r.bottom > b.bottom - 8) box.scrollTop += r.bottom - b.bottom + 16;
  else if (r.top < b.top + 8) box.scrollTop -= b.top - r.top + 16;
}

export interface DropTarget {
  col: Column;
  /** The section it lands before, or null for the column's end. */
  before: string | null;
  /** Where the marker goes, in the viewport. */
  y: number;
  left: number;
  width: number;
}

const toColumn = (n: number): Column => (n === 2 ? 2 : n === 3 ? 3 : 1);

/** The nearest Edit column to a point, and the place in it; null when Edit isn't showing. */
export function dropTarget(card: Element, x: number, y: number): DropTarget | null {
  let best: HTMLElement | null = null;
  let bestDist = Infinity;
  for (const l of card.querySelectorAll<HTMLElement>(".qm-edit-list")) {
    const r = l.getBoundingClientRect();
    let dist = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    dist += y < r.top - 40 ? r.top - 40 - y : y > r.bottom + 40 ? y - r.bottom - 40 : 0;
    if (dist < bestDist) {
      bestDist = dist;
      best = l;
    }
  }
  if (!best) return null;
  const col = toColumn(Number(best.dataset.col));
  const items = [...best.querySelectorAll<HTMLElement>(".qm-edit-item")].filter((el) => !el.classList.contains("is-dragging"));
  const lr = best.getBoundingClientRect();
  for (const item of items) {
    const r = item.getBoundingClientRect();
    if (y < r.top + r.height / 2) return { col, before: item.dataset.sec ?? null, y: r.top - 3, left: lr.left, width: lr.width };
  }
  const last = items.at(-1);
  return { col, before: null, y: last ? last.getBoundingClientRect().bottom + 3 : lr.top + 4, left: lr.left, width: lr.width };
}
