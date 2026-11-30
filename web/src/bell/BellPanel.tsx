// The bell's panel: what others did on your boards in the last 30 days. The
// lines still waiting on you come first (an agent's question, a card held for
// your review), then what is new since you last opened the bell, then the
// rest. Opening it marks everything up to the newest line as seen: one
// position for the person, kept by Orbit, so the Suite's bell and another
// device agree. A line that waits keeps waiting until it is answered. Each
// line is a link to its card; following it closes the panel. While open, it
// reads the list again whenever the board is read again (the live stream).
//
// Names, titles and an agent's question are text someone else wrote, drawn as
// text.

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { SharedNotification, SharedNotificationList } from "../../../src/core/shared.ts";
import type { OrbitApp } from "../orbit/app.ts";
import { parseHash } from "../lib/routes.ts";
import { ago } from "../quick-menu/model.ts";
import type { Counts } from "./Bell.tsx";

/** Lines asked for at once; waiting lines further back are paged in, up to MOST. */
const PAGE = 30;
const MOST = 200;
const SETTLE_MS = 1000;

type Status = "loading" | "ready" | "error" | "offline";

/** The last list this page was given: shown again, marked as such, while Orbit can't be reached. */
let kept: SharedNotificationList | null = null;

const isWaiting = (item: SharedNotification): boolean => item.waiting === true;

/** The newest lines, then older pages until every waiting line the counts name is in hand. */
export async function readList(app: OrbitApp): Promise<SharedNotificationList> {
  let list = await app.client.notifications.list({ limit: PAGE });
  while (list.next && list.items.length < MOST && list.items.filter(isWaiting).length < list.waiting) {
    const older = await app.client.notifications.list({ limit: 100, next: list.next });
    list = { ...list, items: [...list.items, ...older.items], next: older.next };
  }
  return list;
}

async function readOlder(app: OrbitApp, list: SharedNotificationList): Promise<SharedNotificationList> {
  if (!list.next) return list;
  const older = await app.client.notifications.list({ limit: PAGE, next: list.next });
  return { ...list, items: [...list.items, ...older.items.filter((item) => !list.items.some((had) => had.id === item.id))], next: older.next };
}

function unreachable(app: OrbitApp): boolean {
  return !navigator.onLine || app.board.getState().stream === "down";
}

/** A line's words with who and the card set apart; an ask's question on a line of its own. */
function LineText({ item }: { item: SharedNotification }) {
  const who = item.who.name && item.text.startsWith(item.who.name) ? item.who.name : "";
  const rest = item.text.slice(who.length);
  const at = item.title ? rest.indexOf(item.title) : -1;
  if (at < 0) {
    return (
      <span className="bell-line-text">
        {who ? <strong>{who}</strong> : null}
        {rest}
      </span>
    );
  }
  const after = rest.slice(at + item.title.length);
  const question = item.kind === "card.ask" && after.startsWith(": ") ? after.slice(2) : "";
  return (
    <>
      <span className="bell-line-text">
        {who ? <strong>{who}</strong> : null}
        {rest.slice(0, at)}
        <strong>{item.title}</strong>
        {question ? "" : after}
      </span>
      {question ? <span className="bell-line-quote">{`\u201c${question}\u201d`}</span> : null}
    </>
  );
}

function Line({ item, fresh, now, onOpen }: { item: SharedNotification; fresh: boolean; now: number; onOpen: (item: SharedNotification) => void }) {
  const initial = (item.who.name.trim()[0] ?? "?").toUpperCase();
  return (
    <li>
      <a
        className="flyout-item bell-line"
        href={item.href}
        data-kind={item.kind}
        data-waiting={isWaiting(item) ? "" : undefined}
        data-new={fresh ? "" : undefined}
        onClick={(event) => {
          // A new tab or window keeps the browser's own way.
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
          event.preventDefault();
          onOpen(item);
        }}
      >
        <span className="bell-who" data-type={item.who.type} aria-hidden="true">
          {initial}
        </span>
        <span className="bell-line-body">
          <LineText item={item} />
          <span className="bell-line-meta">
            {isWaiting(item) ? <span className="bell-needs">{item.kind === "card.ask" ? "Asks you" : "Needs your review"}</span> : null}
            <span className="bell-place">
              <span className="bell-place-dot" aria-hidden="true" style={{ background: item.place.color }} />
              {item.place.name}
            </span>
            {/* A waiting line's lane is the one its chip already names. */}
            {item.trail[0] && !isWaiting(item) ? <span className="bell-trail">{item.trail[0]}</span> : null}
            <time dateTime={item.time}>{ago(item.time, now)}</time>
          </span>
        </span>
        {fresh ? <span className="bell-sr">New.</span> : null}
      </a>
    </li>
  );
}

function Group({ name, title, items, fresh, now, onOpen }: { name: string; title: string; items: SharedNotification[]; fresh: ReadonlySet<string>; now: number; onOpen: (item: SharedNotification) => void }) {
  if (!items.length) return null;
  return (
    <section className="bell-group" data-group={name} aria-labelledby={`bell-group-${name}`}>
      <h3 className="bell-group-title" id={`bell-group-${name}`}>
        {title} <span className="bell-group-count">{items.length}</span>
      </h3>
      <ul className="bell-list" role="list">
        {items.map((item) => (
          <Line key={item.id} item={item} fresh={fresh.has(item.id)} now={now} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  );
}

function Skeleton() {
  return (
    <div className="bell-skeleton" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

export default function BellPanel({ app, onCounts, onClose }: { app: OrbitApp; onCounts: (counts: Counts) => void; onClose: () => void }) {
  const [status, setStatus] = useState<Status>("loading");
  const [list, setList] = useState<SharedNotificationList | null>(kept);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const [older, setOlder] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const panel = useRef<HTMLDivElement>(null);

  const shown = useEffectEvent((next: SharedNotificationList) => {
    kept = next;
    setList(next);
    setNow(Date.now());
    setStatus("ready");
    // What was new when it first showed stays marked new for as long as the panel is open.
    const unread = next.items.filter((item) => !item.read).map((item) => item.id);
    if (unread.length) setFresh((had) => new Set([...had, ...unread]));
    onCounts({ unread: next.unread, waiting: next.waiting });
    if (next.cursor && next.unread) {
      app.client.notifications.seen({ cursor: next.cursor }).then(
        (answer) => onCounts({ unread: answer.unread, waiting: answer.waiting }),
        () => undefined
      );
    }
  });
  const failed = useEffectEvent(() => setStatus(unreachable(app) ? "offline" : "error"));
  const load = useEffectEvent(() => {
    readList(app).then(shown, failed);
  });

  // A try again asks for the list once more.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    load();
  }, [attempt]);

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    // Read again whenever the board is read again: the live stream heard a change.
    let timer: ReturnType<typeof setTimeout> | null = null;
    let data = app.board.getState().data;
    const unsubscribe = app.board.subscribe((state) => {
      if (state.data === data) return;
      data = state.data;
      if (timer) clearTimeout(timer);
      timer = setTimeout(load, SETTLE_MS);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [app]);

  const open = (item: SharedNotification): void => {
    onClose();
    const route = item.href ? parseHash(new URL(item.href, location.href).hash) : null;
    if (route?.ticketId) void app.navigate({ boardSlug: route.boardSlug, view: "ticket", ticketId: route.ticketId });
    else if (item.href) location.assign(item.href);
  };

  const items = list?.items ?? [];
  const waiting = items.filter(isWaiting);
  const recent = items.filter((item) => !isWaiting(item) && fresh.has(item.id));
  const earlier = items.filter((item) => !isWaiting(item) && !fresh.has(item.id));
  const shownStale = status === "offline" && list !== null;

  return (
    <div
      ref={panel}
      id="bellPanel"
      className="menu-flyout menu-flyout--align-end bell-panel"
      role="dialog"
      aria-label="Notifications"
      aria-busy={status === "loading"}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
        const lines = [...(panel.current?.querySelectorAll<HTMLElement>(".bell-line") ?? [])];
        if (!lines.length) return;
        event.preventDefault();
        const at = lines.indexOf(document.activeElement as HTMLElement);
        const to = event.key === "Home" ? 0 : event.key === "End" ? lines.length - 1 : event.key === "ArrowDown" ? Math.min(at + 1, lines.length - 1) : Math.max(at - 1, 0);
        lines[to]?.focus();
      }}
    >
      <div className="menu-flyout-head bell-head">
        <span>Notifications</span>
        <button type="button" className="bell-close" data-variant="ghost" aria-label="Close notifications" onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
      <div className="bell-body">
        {status === "offline" ? (
          <p className="bell-note" role="status">
            {shownStale ? "Orbit can't be reached right now. These are the lines from when it last answered." : "Orbit can't be reached right now. What's new shows here when it answers again."}
          </p>
        ) : null}
        {status === "error" ? (
          <p className="bell-note" role="status">
            {"Couldn't load what's new. "}
            <button
              type="button"
              className="bell-link-btn"
              data-variant="ghost"
              onClick={() => {
                setStatus("loading");
                setAttempt(attempt + 1);
              }}
            >
              Try again
            </button>
          </p>
        ) : null}
        {status === "loading" && !list ? <Skeleton /> : null}
        <Group name="waiting" title="Waiting on you" items={waiting} fresh={fresh} now={now} onOpen={open} />
        <Group name="new" title="New" items={recent} fresh={fresh} now={now} onOpen={open} />
        <Group name="earlier" title="Earlier" items={earlier} fresh={fresh} now={now} onOpen={open} />
        {status === "ready" && !items.length ? <p className="bell-empty">Nothing here yet. When an agent or someone else adds, finishes or comments on a card on your boards, it shows here.</p> : null}
        {list?.next ? (
          <button
            type="button"
            className="bell-more"
            data-variant="ghost"
            disabled={older}
            onClick={() => {
              setOlder(true);
              readOlder(app, list).then(
                (next) => {
                  kept = next;
                  setList(next);
                  setOlder(false);
                },
                () => setOlder(false)
              );
            }}
          >
            {older ? "Loading…" : "Show older"}
          </button>
        ) : status === "ready" && items.length ? (
          <p className="bell-end">That's everything from the last 30 days.</p>
        ) : null}
      </div>
    </div>
  );
}
