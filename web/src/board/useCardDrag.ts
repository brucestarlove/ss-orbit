// Moving a card to another lane by dragging it (the browser's own drag and
// drop, as before). The board listens once, on its container; each card
// starts and ends its own drag. A drop opens nothing: the browser follows a
// drag with a click on the card, which is swallowed.
//
// The keyboard and touch have the card's menu (its context menu: the menu
// key or Shift+F10, a long press), whose "Move to" moves it the same way.

import { useState } from "react";
import type { DragEvent } from "react";
import type { OrbitApp } from "../orbit/app.ts";
import { showLane } from "./show-lane.ts";

export interface CardDrag {
  start: (event: DragEvent<HTMLElement>, ticketId: string) => void;
  end: () => void;
  /** True once, for the click a drag ends with. */
  swallowClick: () => boolean;
  inFlight: () => boolean;
  /** For the board's container. */
  over: (event: DragEvent<HTMLElement>) => void;
  drop: (event: DragEvent<HTMLElement>) => void;
}

export async function moveCard(app: OrbitApp, ticketId: string, stateId: string): Promise<void> {
  const updated = await app.call(() => app.client.tickets.update(ticketId, { state_id: stateId }, app.hint()));
  app.upsertTicket(updated);
  showLane(updated.state_id);
}

export function useCardDrag(app: OrbitApp): CardDrag {
  const [drag] = useState<CardDrag>(() => {
    let dragging = false;
    let suppress = false;
    let overColumn: Element | null = null;
    const setOver = (column: Element | null): void => {
      if (overColumn === column) return;
      overColumn?.classList.remove("drag-over");
      overColumn = column;
      overColumn?.classList.add("drag-over");
    };
    return {
      start: (event, ticketId) => {
        app.ui.setState({ cardMenu: null });
        dragging = true;
        event.dataTransfer.setData("text/plain", ticketId);
        event.dataTransfer.effectAllowed = "move";
      },
      end: () => {
        dragging = false;
        setOver(null);
        suppress = true;
        // If no click follows (a drag cancelled oddly), don't eat the next real one.
        setTimeout(() => {
          suppress = false;
        }, 0);
      },
      swallowClick: () => {
        if (!suppress) return false;
        suppress = false;
        return true;
      },
      inFlight: () => dragging,
      over: (event) => {
        const column = event.target instanceof Element ? event.target.closest(".column") : null;
        if (!column) return;
        event.preventDefault();
        setOver(column);
      },
      drop: (event) => {
        const column = event.target instanceof Element ? event.target.closest<HTMLElement>(".column") : null;
        if (!column) return;
        event.preventDefault();
        setOver(null);
        const ticketId = event.dataTransfer.getData("text/plain");
        const stateId = column.dataset.stateId;
        if (!ticketId || !stateId) return;
        app.closePopover("create");
        moveCard(app, ticketId, stateId).catch(() => undefined);
      }
    };
  });
  return drag;
}
