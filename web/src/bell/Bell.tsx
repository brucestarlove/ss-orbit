// The bell, once the board is up: its button, its badge and the panel, which
// loads on first open. The counts come from the notification list (the
// Suite's shape: what others did on every board, unread and waiting) and are
// read again after each read of the board the live stream causes, when the tab
// comes back into view, and when the panel opens. Never on a timer: the list
// reads every board's recent events.
//
// The badge counts what waits on the person (an agent's question, a card held
// for review), in gold; with nothing waiting and something new, it shows the
// cards' purple unread dot. Agents write all day, so a count of new lines would
// sit at "9+"; the number that needs the person is the one worth reading.

import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { OrbitApp } from "../orbit/app.ts";
import { useOrbit } from "../orbit/context.tsx";
import { fitToViewport, useOutsideClick } from "../ui/outside.ts";

const BellPanel = lazy(() => import("./BellPanel.tsx"));

function BellIcon() {
  return (
    <svg className="topbar-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 8a6 6 0 0112 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 003.4 0" />
    </svg>
  );
}

export interface Counts {
  unread: number;
  waiting: number;
}

/** Where the panel is a sheet over the page (styles.css): the top bar's blur would hold a fixed sheet inside the bar, so it goes to the page's body. */
const SHEET = "(max-width: 640px)";

/** A burst of board reads is one read of the counts, this long after the last. */
const SETTLE_MS = 1000;

/** Reads the counts now and again whenever the board is read or the tab comes back; returns the stop. */
export function watchCounts(app: OrbitApp, set: (counts: Counts) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let busy = false;
  let again = false;
  let stopped = false;
  const read = (): void => {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    app.client.notifications
      .list({ limit: 1 })
      .then(
        (list) => {
          if (!stopped) set({ unread: list.unread, waiting: list.waiting });
        },
        // The last counts stay: the stream's own notice says when Orbit can't be reached.
        () => undefined
      )
      .finally(() => {
        busy = false;
        if (again && !stopped) {
          again = false;
          soon();
        }
      });
  };
  const soon = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(read, SETTLE_MS);
  };
  read();
  let data = app.board.getState().data;
  const unsubscribe = app.board.subscribe((state) => {
    if (state.data === data) return;
    data = state.data;
    soon();
  });
  const onVisibility = (): void => {
    if (!document.hidden) soon();
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    unsubscribe();
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

/** The button's name: what the badge shows, in words, exact past the cap. */
function nameOf(counts: Counts | null): string {
  const parts: string[] = [];
  if (counts?.waiting) parts.push(`${counts.waiting} waiting on you`);
  if (counts?.unread) parts.push(`${counts.unread} new`);
  return parts.length ? `Notifications: ${parts.join(", ")}` : "Notifications";
}

const capped = (n: number): string => (n > 9 ? "9+" : String(n));

function Badge({ counts }: { counts: Counts | null }) {
  if (!counts) return null;
  const { unread, waiting } = counts;
  if (waiting) return <span className="bell-badge" data-tone="waiting" aria-hidden="true">{capped(waiting)}</span>;
  if (unread) return <span className="bell-badge" data-tone="new" data-dot="" aria-hidden="true" />;
  return null;
}

export default function Bell() {
  const app = useOrbit();
  const [counts, setCounts] = useState<Counts | null>(null);
  const [heard, setHeard] = useState("");
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const lastWaiting = useRef<number | null>(null);

  useEffect(
    () =>
      watchCounts(app, (next) => {
        // A screen reader hears when something new waits on the person, never the first count.
        const before = lastWaiting.current;
        lastWaiting.current = next.waiting;
        if (before !== null && next.waiting > before) setHeard(`${next.waiting} waiting on you`);
        setCounts(next);
      }),
    [app]
  );
  useOutsideClick((target) => Boolean(target && (root.current?.contains(target) || document.getElementById("bellPanel")?.contains(target))), () => setOpen(false), open);
  useLayoutEffect(() => {
    if (!open) return;
    const panel = (): HTMLElement | null => document.getElementById("bellPanel");
    // On a phone the panel covers the screen (fixed, inset 0): it is already in view, and the flyout
    // nudge, which keeps a 12 px margin, would push it off the right edge.
    const fit = (): void => {
      const el = panel();
      if (el && getComputedStyle(el).position === "fixed") el.style.translate = "";
      else fitToViewport(el);
    };
    fit();
    addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, [open]);

  const close = (): void => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  };

  const panel = (
    <Suspense fallback={<div id="bellPanel" className="menu-flyout menu-flyout--align-end bell-panel" role="dialog" aria-label="Notifications" aria-busy="true" />}>
      <BellPanel app={app} onCounts={setCounts} onClose={close} />
    </Suspense>
  );

  return (
    <div
      className="topbar-menu bell"
      ref={root}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        // The workspace's own Escape closes the drawer; this one closes only the panel.
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <button
        ref={button}
        type="button"
        id="bellBtn"
        className="topbar-btn topbar-ctl-shrink bell-btn"
        data-variant="translucent"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls="bellPanel"
        aria-label={nameOf(counts)}
        onClick={() => {
          setSheet(matchMedia(SHEET).matches);
          setOpen(!open);
        }}
      >
        <BellIcon />
        <Badge counts={counts} />
      </button>
      {open ? (sheet ? createPortal(panel, document.body) : panel) : null}
      <span className="bell-sr" aria-live="polite">
        {heard}
      </span>
    </div>
  );
}
