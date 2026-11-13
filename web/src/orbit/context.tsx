// The app's controller for the components under it, and hooks that read its
// stores through selectors. A selector that builds a new array or object
// each time goes through useShallow, so the component redraws only when
// what it picked changed.

import { createContext, use } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/shallow";
import type { Board, State } from "../../../src/core/model.ts";
import type { OrbitApp } from "./app.ts";
import { isAiReadyState } from "./stores.ts";
import type { BoardState, Ticket, UiState } from "./stores.ts";

export const OrbitContext = createContext<OrbitApp | null>(null);

export function useOrbit(): OrbitApp {
  const app = use(OrbitContext);
  if (!app) throw new Error("useOrbit needs an OrbitBoardView around it");
  return app;
}

export function useBoard<T>(selector: (state: BoardState) => T): T {
  return useStore(useOrbit().board, selector);
}

export function useUi<T>(selector: (state: UiState) => T): T {
  return useStore(useOrbit().ui, selector);
}

export function currentBoardOf(state: BoardState): Board | undefined {
  return state.data?.boards.find((b) => b.id === state.boardId);
}

/** The board being shown. */
export function useCurrentBoard(): Board | undefined {
  return useBoard(currentBoardOf);
}

/** The current board's lanes, in order. */
export function useBoardStates(): State[] {
  return useBoard(useShallow((s) => (s.data?.states ?? []).filter((state) => state.board_id === s.boardId)));
}

/** The lanes the board shows: AI Ready only on a board with agents. */
export function useVisibleStates(): State[] {
  return useBoard(
    useShallow((s) => {
      const states = (s.data?.states ?? []).filter((state) => state.board_id === s.boardId);
      return currentBoardOf(s)?.ai_enabled !== 0 ? states : states.filter((state) => !isAiReadyState(state));
    })
  );
}

/** The lanes a card may be moved to; a card already in AI Ready keeps it as a choice. */
export function selectableStates(states: State[], board: Board | undefined, currentStateId = ""): State[] {
  if (board?.ai_enabled !== 0) return states;
  return states.filter((state) => !isAiReadyState(state) || state.id === currentStateId);
}

/** The current board's cards (archived ones aren't in the bootstrap). */
export function useBoardTickets(): Ticket[] {
  return useBoard(useShallow((s) => (s.data?.tickets ?? []).filter((t) => t.board_id === s.boardId)));
}

/** One card of the loaded boards, by id. */
export function useTicket(id: string): Ticket | undefined {
  return useBoard((s) => (id ? s.data?.tickets.find((t) => t.id === id) : undefined));
}

/** Labels the current board has, for suggestions. */
export function useBoardLabels(): { id: string; name: string; color: string }[] {
  return useBoard(useShallow((s) => (s.data?.labels ?? []).filter((label) => label.board_id === s.boardId)));
}
