// Changes that glow: when a change made elsewhere (another device, another
// person, an agent) arrives, what shows it glows once: the card on the board
// and, in the open card, the part that changed. OrbitApp decides that a change
// glows and names its card and parts (want); once the board's read that the
// same change causes has landed (land), the glow goes on the element that
// shows it, as an attribute React doesn't own, so later redraws keep it. A
// part of the open card glows when its new text shows (the drawer reads after
// the board), and a new comment is a row that wasn't there before. What isn't
// on screen keeps only its unread dot, and a burst lights at most a dozen.
// Loaded on demand: nothing here can show before the board has painted.

/** At most this many things glow at once. */
const MAX = 12;
/** How long a glow stays: its motion takes 1.5 s, the still look under reduced motion two seconds. */
const HOLD_MS = 2000;
/** How long a part of the open card may take to show its new text. */
const WAIT_MS = 3000;

/** Where the open card shows each field a change names. */
const PARTS: Record<string, string> = {
  title: ".drawer-title",
  description: ".detail-description-body",
  state: ".detail-state-badge",
  state_id: ".detail-state-badge",
  type: ".detail-type-badge",
  priority: ".detail-priority-badge"
};

interface Part {
  selector: string;
  /** Its text when the change arrived; the glow waits for the new text. */
  before: string | null;
  /** For a new comment: the rows the open card showed when it arrived. */
  rows: Set<string> | null;
}

interface Want {
  ticketId: string;
  at: number;
  parts: Part[];
}

let wants: Want[] = [];
const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

/** What a part shows: a select's chosen value, else its text. */
const shownText = (element: Element | null): string => (element instanceof HTMLSelectElement ? element.value : (element?.textContent ?? ""));

const rowIds = (): Set<string> => new Set(Array.from(document.querySelectorAll("#drawer .comment[data-comment-id]"), (row) => row.getAttribute("data-comment-id") ?? ""));

/** A change heard at `at` glows on its card and, when the card is open, on these parts of it. */
export function want(ticketId: string, parts: string[], at: number): void {
  const found: Part[] = [];
  for (const name of parts) {
    if (name === "comment") found.push({ selector: "", before: null, rows: rowIds() });
    else if (PARTS[name]) found.push({ selector: PARTS[name], before: shownText(document.querySelector(`#drawer ${PARTS[name]}`)), rows: null });
  }
  wants.push({ ticketId, at, parts: found });
}

/** The board's read that started at `started` has landed: what was heard before it glows. */
export function land(started: number): void {
  const now = wants.filter((w) => w.at <= started);
  wants = wants.filter((w) => w.at > started);
  // A hidden tab shows nothing, and a capture shows no glow.
  if (!now.length || document.hidden || document.documentElement.hasAttribute("data-shot")) return;
  // React commits the read's redraw before a task queued now runs. Not a frame: a tab that draws
  // no frames until it's shown again would light old changes then.
  setTimeout(() => {
    for (const id of new Set(now.map((w) => w.ticketId))) {
      for (const card of document.querySelectorAll(`#kanban .card[data-ticket-id="${CSS.escape(id)}"]`)) light(card);
    }
    const parts = now.flatMap((w) => w.parts);
    if (parts.length) watch(parts);
  }, 0);
}

/** Lights each part once its new value or row shows, for a few seconds at most. */
function watch(parts: Part[]): void {
  const drawer = document.getElementById("drawer");
  if (!drawer) return;
  let left = parts;
  const look = (): void => {
    left = left.filter((part) => {
      if (part.rows) {
        const added = Array.from(drawer.querySelectorAll(".comment[data-comment-id]")).filter((row) => !part.rows?.has(row.getAttribute("data-comment-id") ?? ""));
        added.forEach(light);
        return !added.length;
      }
      const shown = drawer.querySelector(part.selector);
      if (!shown || shownText(shown) === part.before) return true;
      light(shown);
      return false;
    });
    if (!left.length || Date.now() > until) clearInterval(timer);
  };
  // A look every tenth of a second: a select's new value changes no attribute an observer could hear.
  const until = Date.now() + WAIT_MS;
  const timer = setInterval(look, 100);
  look();
}

function light(element: Element): void {
  if (!onScreen(element)) return;
  const was = timers.get(element);
  if (was) {
    // Glowing already: it starts again.
    clearTimeout(was);
    element.removeAttribute("data-glow");
    // A layout read between the two, so the browser starts the animation over.
    element.getBoundingClientRect();
  } else if (document.querySelectorAll("[data-glow]").length >= MAX) return;
  element.setAttribute("data-glow", "");
  timers.set(
    element,
    setTimeout(() => {
      element.removeAttribute("data-glow");
      timers.delete(element);
    }, HOLD_MS)
  );
}

/** Whether any of it shows: inside the window and every box around it that clips. */
function onScreen(element: Element): boolean {
  const box = element.getBoundingClientRect();
  if (!box.width || !box.height) return false;
  let top = 0;
  let left = 0;
  let bottom = innerHeight;
  let right = innerWidth;
  for (let up = element.parentElement; up; up = up.parentElement) {
    if (getComputedStyle(up).overflow === "visible") continue;
    const clip = up.getBoundingClientRect();
    top = Math.max(top, clip.top);
    left = Math.max(left, clip.left);
    bottom = Math.min(bottom, clip.bottom);
    right = Math.min(right, clip.right);
  }
  return box.bottom > top && box.top < bottom && box.right > left && box.left < right;
}
