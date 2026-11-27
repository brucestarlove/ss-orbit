/**
 * Orbit in another page's frame (the Suite's shell): the messages between
 * that page and Orbit, Starscape's shared ones (ss-suite contracts, section
 * 5). Loaded only when the page is in a frame.
 *
 * Orbit talks only to `window.parent`, with its own origin as the target, and
 * only when the parent is on that origin; it acts only on messages whose
 * source is `window.parent`, whose origin is its own, and which carry
 * `starscape: 1`. Anything else is ignored without a word.
 *
 * From the host: `hello` (the keys it keeps), `visibility` (shown or hidden),
 * `navigate` (by `link` or by `href` under Orbit's own page). To the host:
 * `ready` (once), `title` and `location` (when what Orbit shows changes),
 * `shortcut` (a kept key), `open` (a web address that isn't Orbit's) and
 * `sign-in` (the person chose to sign in again).
 */

import { boardLink, cardLink } from "../../../src/core/shared.ts";
import { isOrbitError } from "../../../src/core/errors.ts";
import { version } from "../config.ts";
import { buildHash, pagePath } from "../lib/routes.ts";
import type { OrbitApp } from "../orbit/app.ts";
import { toast } from "../ui/toast.ts";
import { onSessionEnded } from "./session.ts";

type Message = Record<string, unknown> & { type: string };

interface Shortcut {
  raw: string;
  key: string;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
}

/** Whether the page that frames this one is on this page's origin: only then can a message reach it. */
function parentSharesOrigin(): boolean {
  // Where the browser lists its ancestors, read them without touching the parent.
  const ancestors = location.ancestorOrigins as DOMStringList | undefined;
  if (ancestors?.length) return ancestors[0] === location.origin;
  try {
    return window.parent.location.origin === location.origin;
  } catch {
    return false;
  }
}

const isApple = (): boolean => /Mac|iPhone|iPad/.test(navigator.userAgent);

/** `Mod+K`, `Ctrl+Shift+P`, `Escape`: modifiers (`Mod` is Cmd on Apple devices, Ctrl elsewhere), then a `KeyboardEvent.key`. */
function parseShortcut(raw: string, apple: boolean): Shortcut | null {
  const parts = raw.split("+");
  const key = parts[parts.length - 1] || (raw.length ? "+" : "");
  if (!key) return null;
  const shortcut: Shortcut = { raw, key: key.toLowerCase(), ctrl: false, meta: false, alt: false, shift: false };
  for (const word of parts.slice(0, -1)) {
    switch (word.toLowerCase()) {
      case "":
        break;
      case "mod":
        if (apple) shortcut.meta = true;
        else shortcut.ctrl = true;
        break;
      case "ctrl":
      case "control":
        shortcut.ctrl = true;
        break;
      case "meta":
      case "cmd":
      case "command":
        shortcut.meta = true;
        break;
      case "alt":
      case "option":
        shortcut.alt = true;
        break;
      case "shift":
        shortcut.shift = true;
        break;
      default:
        return null;
    }
  }
  return shortcut;
}

function matches(event: KeyboardEvent, shortcut: Shortcut): boolean {
  return event.key.toLowerCase() === shortcut.key && event.ctrlKey === shortcut.ctrl && event.metaKey === shortcut.meta && event.altKey === shortcut.alt && event.shiftKey === shortcut.shift;
}

/** A key with no Ctrl, Cmd or Alt typed into a field is text, and stays Orbit's. */
function typingText(event: KeyboardEvent, shortcut: Shortcut): boolean {
  if (shortcut.ctrl || shortcut.meta || shortcut.alt) return false;
  const target = event.target;
  return target instanceof HTMLElement && (target.isContentEditable || /^(input|textarea|select)$/i.test(target.tagName));
}

interface Shown {
  title: string;
  /** The page's address and route: `<path>#/b/<slug>/t/<card id>`. */
  href: string;
  link?: string;
}

/**
 * What Orbit shows, as the host names it: a title, its address, and the link
 * of the card or board. Null while the board the address names is still being
 * read, so the host hears the settled view once, not each step towards it.
 */
function shown(app: OrbitApp): Shown | null {
  const { data, boardId } = app.board.getState();
  const route = app.ui.getState().route;
  if (!data) return null;
  const board = data.boards.find((b) => b.id === boardId);
  const href = `${location.pathname}${buildHash(board ? { ...route, boardSlug: board.slug } : route)}`;
  if (!board) return { title: "Orbit", href };
  if (!data.states.some((s) => s.board_id === board.id)) return null;
  if (route.view === "ticket") {
    const card = data.tickets.find((t) => t.id === route.ticketId);
    // A card that isn't on the board (archived, or not found) has its address but no link.
    return card ? { title: `${card.title} · ${board.name}`, href, link: cardLink(board.slug, card.number) } : { title: board.name, href };
  }
  return { title: route.view === "settings" ? `Settings · ${board.name}` : board.name, href, link: boardLink(board.slug) };
}

function segment(value: string | undefined): string {
  try {
    return decodeURIComponent(value ?? "");
  } catch {
    return "";
  }
}

/** Opens `orbit:card/<board>/<n>` (following a move) or `orbit:board/<slug>`; anything else is refused. */
async function openLink(app: OrbitApp, link: string): Promise<void> {
  const card = /^orbit:card\/([^/]+)\/(\d+)$/.exec(link);
  if (card) {
    const slug = segment(card[1]);
    const number = Number(card[2]);
    try {
      // The number is read on its board and followed through any move; the card then opens by its id.
      const found = await app.client.tickets.lookup({ board: slug }, { number });
      await app.navigate({ boardSlug: slug, view: "ticket", ticketId: found.ticket.id });
    } catch (error) {
      if (isOrbitError(error) && (error.code === "ticket_not_found" || error.code === "board_not_found")) toast.error(`Card not found: ${slug}#${number}`);
      else app.sayRefusal(error);
    }
    return;
  }
  const board = /^orbit:board\/([^/]+)$/.exec(link);
  if (!board) return;
  const slug = segment(board[1]);
  if (!app.board.getState().data?.boards.some((b) => b.slug === slug)) {
    toast.error(`Board not found: ${slug}`);
    return;
  }
  await app.navigate({ boardSlug: slug, view: "board" });
}

/** Opens an address on Orbit's own page (its origin and path); any other address is refused. */
async function openHref(app: OrbitApp, href: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(href, location.href);
  } catch {
    return;
  }
  // A `javascript:` or `data:` address has no origin of its own, so this refuses it too.
  if (url.origin !== location.origin || (url.pathname !== location.pathname && url.pathname !== pagePath())) return;
  const hash = url.hash || "#/";
  if (location.hash !== hash) history.pushState(null, "", hash);
  await app.applyRoute();
}

/** Starts talking to the page that frames Orbit; returns the stop. */
export function startFrame(app: OrbitApp): () => void {
  const own = location.origin;
  const parent = window.parent;
  const canSend = parentSharesOrigin();
  const send = (message: Message): void => {
    if (canSend) parent.postMessage({ starscape: 1, ...message }, own);
  };
  const controller = new AbortController();
  const { signal } = controller;
  const stops: (() => void)[] = [];
  let shortcuts: Shortcut[] = [];

  addEventListener(
    "message",
    (event: MessageEvent) => {
      if (event.source !== parent || event.origin !== own) return;
      const data: unknown = event.data;
      if (!data || typeof data !== "object") return;
      const message = data as Record<string, unknown>;
      if (message.starscape !== 1 || typeof message.type !== "string") return;
      switch (message.type) {
        case "hello": {
          // Each hello replaces the last list; an empty one gives the keys back.
          const list = Array.isArray(message.shortcuts) ? message.shortcuts.filter((s): s is string => typeof s === "string") : [];
          const apple = isApple();
          shortcuts = list.flatMap((raw) => parseShortcut(raw, apple) ?? []);
          return;
        }
        case "visibility":
          if (typeof message.visible === "boolean") app.setHostVisible(message.visible);
          return;
        case "navigate":
          if (typeof message.link === "string") void openLink(app, message.link);
          else if (typeof message.href === "string") void openHref(app, message.href);
          return;
        default:
          return;
      }
    },
    { signal }
  );

  // A key the host keeps: Orbit doesn't act on it, and sends it on.
  addEventListener(
    "keydown",
    (event: KeyboardEvent) => {
      if (event.isComposing || event.repeat) return;
      const shortcut = shortcuts.find((candidate) => matches(event, candidate));
      if (!shortcut || typingText(event, shortcut)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      send({ type: "shortcut", key: shortcut.raw });
    },
    { signal, capture: true }
  );

  if (canSend) {
    // A whole address the person stored, as `url`: an `href` would be a path on the host's own server.
    app.host = { open: (url) => send({ type: "open", url }) };
    // The host's session ended: say it once in a while, and let the person choose to sign in again.
    let saidAt = 0;
    stops.push(
      onSessionEnded(() => {
        if (Date.now() - saidAt < 10_000) return;
        saidAt = Date.now();
        toast.warning("Your session ended.", {
          duration: Infinity,
          action: {
            label: "Sign in again",
            onClick: () => {
              saidAt = 0;
              send({ type: "sign-in" });
            }
          }
        });
      })
    );
  }

  let lastTitle = "";
  let lastLocation = "";
  const tell = (): void => {
    const now = shown(app);
    if (!now) return;
    if (now.title !== lastTitle) {
      lastTitle = now.title;
      send({ type: "title", title: now.title });
    }
    const key = `${now.href} ${now.link ?? ""}`;
    if (key === lastLocation) return;
    lastLocation = key;
    send(now.link ? { type: "location", href: now.href, link: now.link } : { type: "location", href: now.href });
  };

  void app.ready.then(() => {
    if (signal.aborted) return;
    send({ type: "ready", app: "orbit", version });
    tell();
    stops.push(app.ui.subscribe(tell), app.board.subscribe(tell));
  });

  return () => {
    controller.abort();
    for (const stop of stops) stop();
    if (canSend) app.host = null;
  };
}
