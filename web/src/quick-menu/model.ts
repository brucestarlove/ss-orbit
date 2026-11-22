/**
 * Quick menu: what the menu shows, as data, and the adapter an app gives it.
 * No DOM and no app imports: the menu knows boards, sessions, links and ways
 * to go somewhere, and the app (Orbit today, Nebula later) supplies them.
 */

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

/** A card the New card row added: where it is, and its reference (`<slug>#<n>`). */
export interface CapturedCard {
  id: string;
  boardId: string;
  boardSlug: string;
  ref: string;
}

/** What the New card row needs of an app that can add cards; an app that can't leaves it out and the row isn't drawn. */
export interface QuickMenuCapture {
  /** The next time the menu opens, focus goes to the title field (a shortcut opened it). */
  focusField: boolean;
  /** The board cards go to when no other is chosen: the person's capture board, or null (none, or its board is gone). */
  getBoard(): Promise<string | null>;
  /** Chooses the capture board, or none. */
  setBoard(boardId: string | null): Promise<void>;
  add(title: string, boardId: string): Promise<CapturedCard>;
  /** Goes to the card in this tab. */
  open(card: CapturedCard): void;
}

export interface QuickMenuAdapter {
  /** The app and place its pins belong to ("orbit", "this-computer"). */
  app: string;
  place: string;
  /** The place in words ("This computer", or the server's name). */
  placeLabel: string;
  nebulaUrl: string;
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
  capture?: QuickMenuCapture;
}

export const TITLES = { sessions: "Sessions", pinned: "Pinned", recent: "Recent", nebula: "Nebula" } as const;
export const STATE_WORDS = { waiting: "Waiting for you", working: "Working now", finished: "Finished" } as const;
export const GROUPS = ["waiting", "working", "finished"] as const;
export const RECENT_COUNT = 5;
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
