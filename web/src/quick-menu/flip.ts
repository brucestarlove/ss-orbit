/**
 * Quick menu: FLIP motion for keyed elements.
 *
 * measure() every element carrying data-k inside a root, change the DOM, then
 * play(): an element that stayed moves from its old place, one that arrived
 * materializes (fade, rise 6 px, scale from 0.97, un-blur, staggered), and one
 * that left is drawn as a ghost at its old place while the rest close the gap.
 * A child that moved with its parent animates only the difference, so a row
 * inside a moving section doesn't move twice. Durations stay under 250 ms.
 *
 * Plain DOM, no app imports, in @starlove/ui's shape. The caller decides about
 * reduced motion: call play() only when motion is allowed.
 */

export const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
export const DURATIONS = Object.freeze({ move: 220, enter: 200, leave: 180, open: 200, close: 140, item: 180 });
const STAGGER_MS = 28;
const STAGGER_CAP_MS = 140;

/** How a leaving element goes: { dx } keeps going sideways (a swipe), { from, fromOpacity } starts where a gesture left it. */
export interface Exit {
  dx?: number;
  from?: string;
  fromOpacity?: number;
}

export interface Measured {
  el: Element;
  rect: DOMRect;
  parent: string | null;
}

const keyOf = (el: Element): string => el.getAttribute("data-k") ?? "";

function parentKey(el: Element): string | null {
  const parent = el.parentElement?.closest("[data-k]");
  return parent ? keyOf(parent) : null;
}

/** Where every keyed element is now: key -> { el, rect, parent }. */
export function measure(root: Element): Map<string, Measured> {
  const map = new Map<string, Measured>();
  for (const el of root.querySelectorAll("[data-k]")) {
    if (el.closest("[data-flip-ghosts]")) continue;
    map.set(keyOf(el), { el, rect: el.getBoundingClientRect(), parent: parentKey(el) });
  }
  return map;
}

/**
 * Animates from `before` (a measure() taken before the change) to now.
 * `exits` maps a key to how it leaves; `ghosts` is the layer (position:
 * absolute, inset 0, inside root) where leavers are drawn.
 */
export function play(before: Map<string, Measured>, root: Element, { exits = {}, ghosts = null }: { exits?: Record<string, Exit>; ghosts?: Element | null } = {}): void {
  const after = new Map<string, Element>();
  for (const el of root.querySelectorAll("[data-k]")) {
    if (!el.closest("[data-flip-ghosts]")) after.set(keyOf(el), el);
  }
  // A key on both sides is the same thing, even when its element is new:
  // React makes a fresh element when a row changes parent (Recent to Pinned,
  // a section to another column), and that row should travel, not arrive.
  const deltas = new Map<string, { dx: number; dy: number }>();
  for (const [k, el] of after) {
    const b = before.get(k);
    if (!b) continue;
    const r = el.getBoundingClientRect();
    deltas.set(k, { dx: b.rect.left - r.left, dy: b.rect.top - r.top });
  }
  let entering = 0;
  for (const [k, el] of after) {
    const pk = parentKey(el);
    const d = deltas.get(k);
    if (d) {
      const pd = (pk ? deltas.get(pk) : undefined) ?? { dx: 0, dy: 0 };
      const dx = d.dx - pd.dx;
      const dy = d.dy - pd.dy;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: DURATIONS.move, easing: EASE });
    } else {
      // A child of an element that arrived comes in with it, a beat later.
      const parentArrived = pk !== null && after.has(pk) && !deltas.has(pk);
      const delay = Math.min(entering++ * STAGGER_MS, STAGGER_CAP_MS) + (parentArrived ? 30 : 0);
      el.animate(
        [
          { opacity: 0, transform: "translateY(6px) scale(0.97)", filter: "blur(3px)" },
          { opacity: 1, transform: "none", filter: "blur(0)" }
        ],
        { duration: DURATIONS.enter, delay, easing: EASE, fill: "backwards" }
      );
    }
  }
  if (!ghosts) return;
  const rootRect = root.getBoundingClientRect();
  for (const [k, b] of before) {
    if (after.has(k)) continue; // stayed, or came back as a new element: it moved above
    if (b.parent && !after.has(b.parent)) continue; // its parent leaves as one piece
    if (b.rect.width === 0 && b.rect.height === 0) continue;
    const ghost = b.el.cloneNode(true);
    if (!(ghost instanceof HTMLElement)) continue;
    for (const n of [ghost, ...ghost.querySelectorAll("[data-k], [id], [data-fk]")]) {
      n.removeAttribute("data-k");
      n.removeAttribute("id");
      n.removeAttribute("data-fk");
    }
    ghost.setAttribute("aria-hidden", "true");
    ghost.setAttribute("inert", "");
    ghost.classList.add("qm-ghost");
    ghost.style.left = `${b.rect.left - rootRect.left}px`;
    ghost.style.top = `${b.rect.top - rootRect.top}px`;
    ghost.style.width = `${b.rect.width}px`;
    ghost.style.height = `${b.rect.height}px`;
    ghosts.append(ghost);
    const exit = exits[k] ?? {};
    const to = exit.dx ? `translateX(${exit.dx}px)` : "scale(0.96)";
    const animation = ghost.animate(
      [
        { opacity: exit.fromOpacity ?? 1, transform: exit.from || "none", filter: "blur(0)" },
        { opacity: 0, transform: to, filter: "blur(2px)" }
      ],
      { duration: DURATIONS.leave, easing: EASE, fill: "forwards" }
    );
    const remove = (): void => ghost.remove();
    animation.onfinish = remove;
    // WebKit can deliver finish late: a timer as well, whichever comes first.
    setTimeout(remove, DURATIONS.leave + 80);
  }
}
