// Quick menu: what it holds while it's in the page (boards, sessions, the
// arrangement, Edit, the phone tab, Undo), and what it shows from that,
// worked out on each draw. No React and no DOM.

import { isDismissed, pinsOf, readConfig, readDismissed, sectionsOf } from "./config.ts";
import type { ConfigDoc, ConfigStorage, Dismissal, Section, SectionId } from "./config.ts";
import { agentName } from "./model.ts";
import type { Layout, MenuBoard, MenuSession } from "./model.ts";

export interface Toast {
  id: number;
  text: string;
  /** The session Undo brings back. */
  undo: string;
}

export interface MenuState {
  editing: boolean;
  tab: number;
  boards: MenuBoard[];
  sessions: MenuSession[];
  loaded: boolean;
  sessionsFailed: boolean;
  doc: ConfigDoc;
  writable: boolean;
  dismissed: Dismissal[];
  toast: Toast | null;
  /** When the data was read: "3 min ago" counts from here. */
  now: number;
}

/** Merges a change into the state, as a patch or worked out from the state before it. */
export type Update = (patch: Partial<MenuState> | ((prev: MenuState) => Partial<MenuState>)) => void;

/** Where this app's pins belong: the app, and the place it runs. */
export interface Here {
  app: string;
  place: string;
}

export function defaultStorage(): ConfigStorage {
  try {
    return globalThis.localStorage;
  } catch {
    return null; // storage blocked: the menu keeps its arrangement for this page
  }
}

export function initialState(storage: ConfigStorage): MenuState {
  const first = readConfig(storage);
  return { editing: false, tab: 0, boards: [], sessions: [], loaded: false, sessionsFailed: false, doc: first.doc, writable: first.writable, dismissed: readDismissed(storage), toast: null, now: Date.now() };
}

/** What a board row says is happening on it: an agent waiting for you comes first. */
export interface Activity {
  state: "waiting" | "working";
  words: string;
}

/** What the menu shows, from its state, the window's layout and where its pins belong. */
export interface MenuView {
  mode: "phone" | "wide";
  sections: Section[];
  pinnedBoards: MenuBoard[];
  recentBoards: MenuBoard[];
  /** Sessions not dismissed in this browser. */
  shownSessions: MenuSession[];
  hiddenCount: number;
  waitingCount: number;
  /** The visible sections by column, empty columns left out. */
  columns: SectionId[][];
  /** The columns as drawn: three, or two (the third under the first) between 640 and 999 px. */
  displayColumns: SectionId[][];
  /** The phone tab shown: a tab past the last column (one was hidden) shows the first. */
  tab: number;
  isPinned: (board: MenuBoard) => boolean;
  boardById: (id: string | null) => MenuBoard | undefined;
  activity: (board: MenuBoard) => Activity | null;
}

const isBoard = (b: MenuBoard | undefined): b is MenuBoard => b !== undefined;

/** Last active first; boards never opened follow, by name. */
function byRecent(a: MenuBoard, b: MenuBoard): number {
  const at = Date.parse(a.lastActiveAt ?? "");
  const bt = Date.parse(b.lastActiveAt ?? "");
  const aOpened = Number.isFinite(at);
  const bOpened = Number.isFinite(bt);
  if (aOpened && bOpened && at !== bt) return bt - at;
  if (aOpened !== bOpened) return aOpened ? -1 : 1;
  return a.name.localeCompare(b.name);
}

export function viewOf(s: MenuState, layout: Layout, here: Here): MenuView {
  const mode = layout === "phone" ? "phone" : "wide";
  const sections = sectionsOf(s.doc);
  const pinnedSlugs = pinsOf(s.doc, here);
  const isPinned = (board: MenuBoard): boolean => pinnedSlugs.includes(board.slug);
  const pinnedBoards = pinnedSlugs.map((slug) => s.boards.find((b) => b.slug === slug)).filter(isBoard);
  // Every board that isn't pinned: the menu's column scrolls, so nothing is cut.
  const recentBoards = s.boards.filter((b) => !isPinned(b)).sort(byRecent);
  const shownSessions = s.sessions.filter((x) => !isDismissed(s.dismissed, x));

  const columns: SectionId[][] = [];
  const cols: SectionId[][] = [[], [], []];
  for (const x of sections) if (x.visible) cols[x.column - 1]?.push(x.id);
  for (const c of cols) if (c.length) columns.push(c);
  const [a = [], b = [], c = []] = columns;
  // Two columns: the third goes under the first, since the boards column is the long one.
  const displayColumns = mode === "phone" || layout === "three" || columns.length < 3 ? columns : [[...a, ...c], b];

  const activity = (board: MenuBoard): Activity | null => {
    const on = shownSessions.filter((x) => x.board.id === board.id && x.state !== "finished");
    const waiting = on.find((x) => x.state === "waiting");
    if (waiting) return { state: "waiting", words: `${agentName(waiting)} waiting` };
    const first = on[0];
    if (first) return { state: "working", words: `${agentName(first)} working` };
    return null;
  };

  return {
    mode,
    sections,
    pinnedBoards,
    recentBoards,
    shownSessions,
    hiddenCount: s.sessions.length - shownSessions.length,
    waitingCount: shownSessions.filter((x) => x.state === "waiting").length,
    columns,
    displayColumns,
    tab: s.tab < columns.length ? s.tab : 0,
    isPinned,
    boardById: (id) => (id ? s.boards.find((board) => board.id === id) : undefined),
    activity
  };
}
