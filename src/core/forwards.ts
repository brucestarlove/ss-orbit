/**
 * Reading a moved card's forward (./move.ts moves it): following an old
 * reference to the card where it is now, and saying in the archive where
 * each forward's card went. Apart from the move itself so every read can
 * use it without loading the move.
 */

import type { BoardCtx, Ctx } from "./context.ts";
import { onBoard } from "./context.ts";
import { OrbitError } from "./errors.ts";
import type { Id, Ticket } from "./model.ts";
import { forwardOf, movedText } from "./tickets.ts";
import type { ForwardTo } from "./tickets.ts";

/** Where a forward's card is now, as the archive lists it. */
export interface MovedTo {
  board_id: Id;
  board_slug: string;
  ticket_id: Id;
  number: number;
}

/** The archive's cards, each forward with where its card went (`moved_to`): the board's move events, read once. */
export async function withMoves<T extends Ticket>(c: BoardCtx, tickets: T[]): Promise<(T & { moved_to?: MovedTo })[]> {
  const moves = await c.data.read(async (r) => {
    const found = new Map<Id, ForwardTo>();
    for (const ticket of tickets) {
      const to = await forwardOf(r, ticket);
      if (to) found.set(ticket.id, to);
    }
    return found;
  });
  if (!moves.size) return tickets;
  const slugs = new Map((await c.store.boards.list()).map((row) => [row.id, row.slug]));
  return tickets.map((ticket) => {
    const to = moves.get(ticket.id);
    return to ? { ...ticket, moved_to: { board_id: to.board_id, board_slug: slugs.get(to.board_id) ?? to.board_slug, ticket_id: to.ticket_id, number: to.number } } : ticket;
  });
}

/** Where a card was before a reference followed it to its new board. */
export interface MovedFrom {
  board_id: Id;
  board_slug: string;
  ticket_id: Id;
  number: number;
}

/**
 * The card a reference reaches: the card itself, or, when it is a forward,
 * the card it moved to, through every later move. A forward whose board this
 * Orbit doesn't have is `ticket_moved`, saying where the card went.
 */
export async function followForward(c: Ctx, bc: BoardCtx, ticketId: Id): Promise<{ bc: BoardCtx; ticketId: Id; moved_from: MovedFrom | null }> {
  let here = bc;
  let id = ticketId;
  let first: MovedFrom | null = null;
  for (let hop = 0; hop < 16; hop += 1) {
    const at = id;
    const found = await here.data.read(async (r) => {
      const ticket = await r.tickets.get(at);
      return ticket ? { ticket, to: await forwardOf(r, ticket) } : null;
    });
    if (!found?.to) return { bc: here, ticketId: id, moved_from: first };
    first ??= { board_id: here.board.id, board_slug: here.board.slug, ticket_id: id, number: found.ticket.number };
    const row = await c.store.boards.get(found.to.board_id);
    if (!row) throw new OrbitError("ticket_moved", { message: `${movedText(here.board.slug, found.ticket.number, found.to)}, a board this Orbit doesn't have.` });
    here = await onBoard(c, row);
    id = found.to.ticket_id;
  }
  throw new OrbitError("ticket_not_found");
}
