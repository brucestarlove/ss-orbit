// What opens the move dialog (./MoveDialog.tsx): the card it is open for,
// one store per app so two Orbits on a page (a host's) keep their own.

import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { StoreApi } from "zustand/vanilla";
import type { OrbitApp } from "../orbit/app.ts";
import { useBoard } from "../orbit/context.tsx";

const stores = new WeakMap<OrbitApp, StoreApi<{ ticketId: string | null }>>();

function storeOf(app: OrbitApp): StoreApi<{ ticketId: string | null }> {
  let store = stores.get(app);
  if (!store) {
    store = createStore<{ ticketId: string | null }>(() => ({ ticketId: null }));
    stores.set(app, store);
  }
  return store;
}

/** Opens the dialog for a card. */
export function openMoveDialog(app: OrbitApp, ticketId: string): void {
  storeOf(app).setState({ ticketId });
}

export function closeMoveDialog(app: OrbitApp): void {
  storeOf(app).setState({ ticketId: null });
}

/** The card the dialog is open for, or null. */
export function useMoveDialogCard(app: OrbitApp): string | null {
  return useStore(storeOf(app), (s) => s.ticketId);
}

/** Whether this Orbit has another board to move a card to. */
export function useHasOtherBoard(): boolean {
  return useBoard((s) => (s.data?.boards ?? []).some((b) => b.id !== s.boardId));
}
