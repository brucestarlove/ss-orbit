// Orbit's side of the quick menu: the logo that opens it, and the adapter
// that gives the menu (./QuickMenuCard.tsx, which knows nothing of Orbit) its
// boards, sessions and ways to go somewhere.
//
// Whether it's open is the UI store's `popover`, so one topbar popover is
// open at a time: opening the menu closes New Card, and the reverse.

import { lazy, Suspense, useState } from "react";
import { features } from "../config.ts";
import { safeLink } from "../lib/host-link.ts";
import { buildHash } from "../lib/routes.ts";
import type { Board } from "../../../src/core/model.ts";
import { useBoard, useCurrentBoard, useOrbit, useUi } from "../orbit/context.tsx";
import { errorMessage } from "../ui/toast.ts";
import { boardColour } from "./colour.ts";
import type { MenuBoard, MenuLink, MenuSession, QuickMenuAdapter, QuickMenuLinks } from "./model.ts";

// The menu itself loads when first opened (the build's warm-up fetches it once
// the board is up), so the board paints sooner.
const QuickMenuCard = lazy(() => import("./QuickMenuCard.tsx").then((m) => ({ default: m.QuickMenuCard })));
const BoardNotes = lazy(() => import("./BoardNotes.tsx"));

/**
 * Nebula's app: where a board's default link, Notes in Nebula, goes. A board
 * doesn't know its Nebula project yet, so it opens the app's home.
 */
export const NEBULA_URL = "https://nebula.starscape.app/app";

/** What a board whose links were never changed shows: one link, Notes in Nebula. The core stores nothing for it. */
const DEFAULT_LINKS: MenuLink[] = [{ id: "nebula", name: "Notes in Nebula", url: NEBULA_URL }];

/**
 * The links of the board in view, and how a change to them is saved: the whole
 * list replaces the board's, and the board the server answered with is shown at
 * once. A refusal rejects with the server's words (the editor shows them under
 * its card), so no toast.
 */
function boardLinks(app: ReturnType<typeof useOrbit>, board: Board | undefined): QuickMenuLinks {
  if (!board) return { items: null, save: () => Promise.reject(new Error("Open a board to change its links.")) };
  const id = board.id;
  return {
    items: board.links ?? DEFAULT_LINKS,
    async save(next) {
      try {
        app.upsertBoard(await app.client.boards.update(id, { links: next.map(({ id: linkId, name, url }) => ({ id: linkId, name, url })) }));
      } catch (error) {
        throw new Error(errorMessage(error), { cause: error });
      }
    }
  };
}

/** This Orbit's place in pins. Place names come later; for now every pin is this computer's. */
const PLACE = "this-computer";

/** The dialog's id: the logo's aria-controls names it. */
const CARD_ID = "quickMenuCard";
const LOGO_ID = "brandFocusBtn";

const boardHash = (slug: string): string => buildHash({ boardSlug: slug, view: "board", ticketId: "", tab: "" });
const sessionHash = (s: MenuSession): string => (s.card ? buildHash({ boardSlug: s.board.slug, view: "ticket", ticketId: s.card.id, tab: "" }) : boardHash(s.board.slug));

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
  const board = useCurrentBoard();
  // Inside the Suite the host names its own home; anywhere else the link is the menu's own, to Starscape's Suite.
  const home = safeLink(useBoard((s) => s.data?.host?.home_url));
  // Once opened it stays in the page, so its close can fade.
  const [opened, setOpened] = useState(false);
  if (open && !opened) setOpened(true);
  const adapter: QuickMenuAdapter = {
    app: "orbit",
    place: PLACE,
    nebulaUrl: NEBULA_URL,
    suite: {
      ...(home ? { home } : {}),
      viaHost: (url) => {
        app.host?.open(url);
        return Boolean(app.host);
      }
    },
    links: boardLinks(app, board),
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
    // Orbit's own row under the title bar: the board's notes. It loads on demand; its stand-in
    // holds its height so the sections don't move when it arrives.
    headRow: boardId ? (
      <Suspense
        fallback={
          <div className="qm-notes qm-notes--holding" aria-hidden="true">
            <div className="qm-notes-field">
              <div className="qm-notes-line">{"\u00a0"}</div>
            </div>
          </div>
        }
      >
        <BoardNotes />
      </Suspense>
    ) : null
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
