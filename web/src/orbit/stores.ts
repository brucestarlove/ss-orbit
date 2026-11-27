// What the web app knows, in two zustand stores, and the one object that
// keeps them: OrbitApp. The board store holds the board as Orbit last
// answered (bootstrap), fed by the client and its live changes; the UI store
// holds what the person has open. Components read both through selectors, so
// a change redraws only the components whose slice changed.

import { createStore } from "zustand/vanilla";
import type { StoreApi } from "zustand/vanilla";
import type { Bootstrap, BootstrapTicket } from "../../../src/core/bootstrap.ts";
import type { Board, State } from "../../../src/core/model.ts";
import type { StreamState } from "../../../src/client/types.ts";
import { EMPTY_ROUTE, normalizeSettingsTab } from "../lib/routes.ts";
import type { Route, SettingsTab } from "../lib/routes.ts";

export type Ticket = BootstrapTicket;

export interface BoardState {
  /** The last bootstrap; unchanged tickets keep their objects from one read to the next. */
  data: Bootstrap | null;
  boardId: string;
  boardSlug: string;
  /** The current board's cards per lane id, in the board's order; an unchanged lane keeps its array. */
  lanes: Record<string, Ticket[]>;
  /** The live stream's state, for its notice. */
  stream: StreamState;
}

export type Popover = "board-menu" | "create" | "notes" | "quick-menu" | null;
export type BoardMenuPane = "list" | "new" | "export";

export interface CardMenu {
  ticketId: string;
  x: number;
  y: number;
}

export interface UiState {
  route: Route;
  /** Settings' last tab (mab_settings_tab). */
  settingsTab: SettingsTab;
  /** Show the priority pill on cards (mab_show_priority). */
  showPriority: boolean;
  /** Cards opened on the board, by id. */
  expanded: Record<string, true>;
  /** The one topbar popover open, if any. */
  popover: Popover;
  boardMenuPane: BoardMenuPane;
  /** The lane New Card was opened for ("" for the default). */
  createLaneId: string;
  helpOpen: boolean;
  /** An address named a card this Orbit doesn't have: a small dialog over the board says so. */
  missingCard: boolean;
  cardMenu: CardMenu | null;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function createBoardStore(): StoreApi<BoardState> {
  return createStore<BoardState>(() => ({ data: null, boardId: "", boardSlug: "", lanes: {}, stream: "connecting" }));
}

export function createUiStore(): StoreApi<UiState> {
  return createStore<UiState>(() => ({
    route: EMPTY_ROUTE,
    settingsTab: normalizeSettingsTab(read("mab_settings_tab")),
    showPriority: read("mab_show_priority") !== "false",
    expanded: {},
    popover: null,
    boardMenuPane: "list",
    createLaneId: "",
    helpOpen: false,
    missingCard: false,
    cardMenu: null
  }));
}

/** The board to show: the one asked for (by id, then slug), else Orbit's active board, else the first. */
export function pickBoard(data: Bootstrap, boardId: string, boardSlug: string): Board | null {
  const boards = data.boards;
  return (
    (boardId ? boards.find((b) => b.id === boardId) : undefined) ??
    (boardSlug ? (boards.find((b) => b.slug === boardSlug) ?? boards.find((b) => b.id === boardSlug)) : undefined) ??
    boards.find((b) => b.id === data.active_board_id) ??
    boards[0] ??
    null
  );
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The new bootstrap with every ticket that didn't change kept as the object
 * the board already holds, and each lane's array kept when its cards are the
 * same: what lets a live change redraw only what it changed.
 */
export function shareBoard(previous: BoardState, data: Bootstrap, boardId: string): Pick<BoardState, "data" | "lanes"> {
  const before = new Map((previous.data?.tickets ?? []).map((t) => [t.id, t]));
  const tickets = data.tickets.map((ticket) => {
    const old = before.get(ticket.id);
    return old && old.updated_at === ticket.updated_at && sameJson(old, ticket) ? old : ticket;
  });
  const lanes: Record<string, Ticket[]> = {};
  for (const state of data.states) if (state.board_id === boardId) lanes[state.id] = [];
  for (const ticket of tickets) {
    if (ticket.board_id !== boardId) continue;
    lanes[ticket.state_id]?.push(ticket);
  }
  for (const [id, list] of Object.entries(lanes)) {
    const old = previous.lanes[id];
    if (old && old.length === list.length && old.every((t, i) => t === list[i])) lanes[id] = old;
  }
  return { data: { ...data, tickets }, lanes };
}

export function isAiReadyState(state: Pick<State, "role" | "name"> | null | undefined): boolean {
  return state?.role === "ai_ready" || state?.name === "AI Ready";
}
