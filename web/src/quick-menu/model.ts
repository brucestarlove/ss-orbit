/**
 * Quick menu: what the menu shows, as data, and the adapter an app gives it.
 * No DOM and no app imports: the menu knows boards, sessions, links and ways
 * to go somewhere, and the app (Orbit today, Nebula later) supplies them.
 */

import type { ReactNode } from "react";

/** A board as the menu lists it. */
export interface MenuBoard {
  id: string;
  slug: string;
  name: string;
  lastActiveAt: string | null;
  colour: string;
}

/** An agent's session, in `GET /api/sessions`'s shape (the fields the menu reads). */
export interface MenuSession {
  id: string;
  board: { id: string; slug: string; name: string };
  agent: string;
  unnamed: boolean;
  state: "waiting" | "working" | "finished";
  reason: string | null;
  what: string;
  detail: string;
  card: { id: string } | null;
  at: string;
}

/** A link as the menu lists it. */
export interface MenuLink {
  id: string;
  name: string;
  url: string;
}

/** The links of the board in view, from the app. */
export interface QuickMenuLinks {
  /** The list as it stands now; null when no board is in view. */
  items: MenuLink[] | null;
  /** Saves the whole list. Rejects with words the editor can show. */
  save(next: MenuLink[]): Promise<void>;
}

export interface QuickMenuAdapter {
  /** The app and place its pins belong to ("orbit", "this-computer"). */
  app: string;
  place: string;
  /** Nebula's address: the default link, and the host whose links wear Nebula's glyph. */
  nebulaUrl: string;
  /**
   * The title bar's Suite link. `home`: the host's own home, where the link goes in this tab;
   * without one it opens Starscape's Suite in a new tab. `viaHost`: in another page's frame, hands
   * the address to that page and says whether it took it.
   */
  suite?: { home?: string; viaHost?: (url: string) => boolean };
  /** The links of the board in view (Related Links). Left out: the section has none to show. */
  links?: QuickMenuLinks;
  /** The board on screen, or null. */
  currentBoardId: string | null;
  listBoards(): Promise<MenuBoard[]>;
  listSessions(): Promise<MenuSession[]>;
  /** Links, for opening in a new tab. */
  boardHref(board: MenuBoard): string;
  sessionHref(session: MenuSession): string;
  /** Goes there in this tab. */
  openBoard(board: MenuBoard): void;
  openSession(session: MenuSession): void;
  /** A row the app draws under the title bar (Orbit's board notes). The menu keeps it mounted: a refresh, a resize or a moved section never remounts it. */
  headRow?: ReactNode;
}

export const TITLES = { sessions: "Sessions", pinned: "Pinned Boards", recent: "Recent Boards", nebula: "Related Links" } as const;
export const STATE_WORDS = { waiting: "Waiting for you", working: "Working now", finished: "Finished" } as const;
export const GROUPS = ["waiting", "working", "finished"] as const;
export const REFRESH_MS = 30_000;
export const UNDO_MS = 5_000;
export const FIRST_LOAD_WAIT_MS = 600;
export const PHONE = "(max-width: 639px)";
export const THREE = "(min-width: 1000px)";

export function ago(iso: string, nowMs = Date.now()): string {
  const minutes = Math.floor((nowMs - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

export const agentName = (s: MenuSession): string => (s.unnamed ? "Unnamed agent" : s.agent);

/** describeEvent's words, with its arrow kept on one line ("In Progress -> Review"). */
export const whatWords = (what: string | null | undefined): string => (what ?? "").replace(/ -> /g, "\u00a0\u2192 ");

/** The line under an agent's words: an ask is quoted. */
export const detailWords = (s: MenuSession): string => (s.reason === "ask" && s.detail ? `\u201c${s.detail}\u201d` : s.detail || "");

/** How the screen fits the menu: a phone's tabs, or two or three columns. */
export type Layout = "phone" | "two" | "three";

export function currentLayout(): Layout {
  if (matchMedia(PHONE).matches) return "phone";
  return matchMedia(THREE).matches ? "three" : "two";
}
