// Orbit's side of the quick menu: the logo that opens it, and the adapter
// that gives the menu (./QuickMenuCard.tsx, which knows nothing of Orbit) its
// boards, sessions and ways to go somewhere.
//
// Whether it's open is the UI store's `popover`, so one topbar popover is
// open at a time: opening the menu closes Notes For You, and the reverse.

import { lazy, Suspense, useEffect, useEffectEvent, useState } from "react";
import { features } from "../config.ts";
import { buildHash } from "../lib/routes.ts";
import { useBoard, useOrbit, useUi } from "../orbit/context.tsx";
import { boardColour } from "./colour.ts";
import type { CapturedCard, MenuBoard, MenuSession, QuickMenuAdapter } from "./model.ts";

// The menu itself loads when first opened (the build's warm-up fetches it once
// the board is up), so the board paints sooner.
const QuickMenuCard = lazy(() => import("./QuickMenuCard.tsx").then((m) => ({ default: m.QuickMenuCard })));

/**
 * Where the Nebula row goes. A board doesn't know its Nebula project yet
 * (boards have no `project_id` yet), so it opens Nebula's home.
 */
export const NEBULA_URL = "https://nebula.starscape.app/";

/** This Orbit's place in pins. Place names come later; for now every pin is this computer's. */
const PLACE = "this-computer";

/** The dialog's id: the logo's aria-controls names it. */
const CARD_ID = "quickMenuCard";
const LOGO_ID = "brandFocusBtn";

/** The place's words: this computer when the app runs here, else the server's name. */
function placeLabel(hostname = location.hostname): string {
  return ["localhost", "127.0.0.1", "::1", "[::1]", ""].includes(hostname) ? "This computer" : hostname;
}

const boardHash = (slug: string): string => buildHash({ boardSlug: slug, view: "board", ticketId: "", tab: "" });
const sessionHash = (s: MenuSession): string => (s.card ? buildHash({ boardSlug: s.board.slug, view: "ticket", ticketId: s.card.id, tab: "" }) : boardHash(s.board.slug));

/** Where a key press is typing: a field, a menu's search, an editor. The shortcut leaves those alone. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLInputElement) return !["button", "checkbox", "radio", "range", "color", "file", "submit", "reset", "image"].includes(target.type);
  return Boolean(target.closest("textarea, select, [contenteditable]:not([contenteditable=\"false\"]), [role=\"textbox\"], [role=\"combobox\"]"));
}

/** The logo: it opens the quick menu, and closes it again. */
export function QuickMenuLogo() {
  const app = useOrbit();
  const open = useUi((s) => s.popover === "quick-menu");
  return (
    <button
      id={LOGO_ID}
      type="button"
      className="brand-focus-btn"
      data-variant="brand-focus"
      aria-label="Quick menu"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={CARD_ID}
      aria-keyshortcuts="n"
      onClick={(event) => {
        // No stopPropagation: other popovers close on this click.
        event.preventDefault();
        if (open) {
          app.closePopover("quick-menu");
          event.currentTarget.focus({ preventScroll: true });
        } else {
          app.ui.setState({ popover: "quick-menu" });
        }
      }}
    >
      <img className="mark" src="./orbits-logo.png" alt="Orbits logo" />
    </button>
  );
}

/** The menu, in its mount after the topbar. */
export function QuickMenu() {
  const app = useOrbit();
  const open = useUi((s) => s.popover === "quick-menu");
  const boardId = useBoard((s) => s.boardId);
  // Once opened it stays in the page, so its close can fade.
  const [opened, setOpened] = useState(false);
  if (open && !opened) setOpened(true);
  // The shortcut opens the menu with its title field focused; the logo doesn't ask for that.
  const [fieldAsked, setFieldAsked] = useState(false);
  if (!open && fieldAsked) setFieldAsked(false);

  // N, when nothing is being typed and nothing else is in front, makes a card from anywhere.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "n" && event.key !== "N") return;
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.repeat || event.isComposing) return;
    if (isTyping(event.target)) return;
    const ui = app.ui.getState();
    if (ui.helpOpen || ui.cardMenu || document.querySelector("dialog[open], .attachment-lightbox-panel")) return;
    event.preventDefault();
    if (ui.popover === "quick-menu") {
      document.querySelector<HTMLElement>(`#${CARD_ID} .qm-new-title`)?.focus();
      return;
    }
    setFieldAsked(true);
    app.ui.setState({ popover: "quick-menu" });
  });
  useEffect(() => {
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const adapter: QuickMenuAdapter = {
    app: "orbit",
    place: PLACE,
    placeLabel: placeLabel(),
    nebulaUrl: NEBULA_URL,
    currentBoardId: boardId || null,
    // Reads go straight to the client, not through app.call: the menu reads
    // every 30 seconds while open and says a failure itself, so no toast.
    async listBoards(): Promise<MenuBoard[]> {
      const { boards } = await app.client.boards.list();
      return boards.map((b) => ({ id: b.id, slug: b.slug, name: b.name, lastActiveAt: b.last_active_at || null, colour: boardColour(b.id) }));
    },
    async listSessions(): Promise<MenuSession[]> {
      // The browser edition has no agents.
      if (!features.ai) return [];
      const { sessions } = await app.client.sessions({ since: "2h" });
      return sessions;
    },
    boardHref: (board) => boardHash(board.slug),
    sessionHref: sessionHash,
    openBoard: (board) => void app.navigate({ boardSlug: board.slug, boardId: board.id, view: "board" }),
    openSession: (s) => void app.navigate(s.card ? { boardSlug: s.board.slug, boardId: s.board.id, view: "ticket", ticketId: s.card.id } : { boardSlug: s.board.slug, boardId: s.board.id, view: "board" }),
    capture: {
      focusField: fieldAsked,
      // Straight to the client, as the reads above: the row says a refusal itself, in the menu.
      getBoard: async () => (await app.client.capture.get()).board?.id ?? null,
      setBoard: async (id) => {
        await app.client.capture.set(id);
      },
      add: async (title, boardId): Promise<CapturedCard> => {
        // The row's own toast names the card; the board's "Card created" would say it twice.
        app.announceOwnCard(title);
        const made = await app.client.capture.add({ title, board: boardId });
        return { id: made.ticket.id, boardId: made.ticket.board_id, boardSlug: made.board, ref: made.ref };
      },
      open: (card) => void app.navigate({ boardSlug: card.boardSlug, boardId: card.boardId, view: "ticket", ticketId: card.id })
    }
  };
  return (
    <div id="quickMenu" className="qm-mount">
      {opened ? (
        <Suspense fallback={null}>
          <QuickMenuCard adapter={adapter} open={open} onClose={() => app.closePopover("quick-menu")} opener={() => document.getElementById(LOGO_ID)} cardId={CARD_ID} />
        </Suspense>
      ) : null}
    </div>
  );
}
