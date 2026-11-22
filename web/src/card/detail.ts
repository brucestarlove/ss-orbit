// What the card's drawer reads, beyond the board: its context (epic,
// sub-cards, relations), lane history, comments and images, read together.
// The context's lists come typed loosely from the core, so each row is
// checked here before the drawer draws it.

import type { HistoryEntry, TicketUpdate } from "../../../src/core/tickets.ts";
import type { AttachmentView } from "../../../src/core/files.ts";
import type { Comment } from "../../../src/core/model.ts";
import type { TicketView } from "../../../src/core/views.ts";
import type { OrbitApp } from "../orbit/app.ts";
import type { DetailCardTicket } from "../ui/DetailCard.tsx";

export type { TicketUpdate };

/** The card as the drawer shows it: from the board, or from its own read, whichever is newer. */
export type CardTicket = TicketView & { labels: readonly { id: string; name: string; color: string }[] };

export interface RelationRow {
  id: string;
  type: string;
  direction: string;
  other_ticket: DetailCardTicket;
}

/** A link to a card on another board: the other card, and the board it is on. */
export interface CrossRow {
  id: string;
  /** The board the link lives on: this card's for its own links, the other card's for one into it. */
  holder_board_id: string;
  type: string;
  direction: string;
  blocking: boolean;
  board_slug: string;
  other_ticket: DetailCardTicket & { board_slug: string };
}

export interface Detail {
  ticket: CardTicket;
  /** Set when the card asked for moved to another board: where it was. `ticket` is the card where it is now. */
  movedFrom: { board_slug: string; number: number } | null;
  parent: DetailCardTicket | null;
  children: DetailCardTicket[];
  relations: RelationRow[];
  /** Links to cards on other boards; a link whose card is gone isn't listed. */
  crossBoard: CrossRow[];
  history: HistoryEntry[];
  comments: Comment[];
  attachments: AttachmentView[];
}

/** Writes the drawer's parts make, and how they ask for a fresh read. */
export interface CardActions {
  /** Changes the card; answers whether it was saved (a refusal is said in a toast). */
  patch: (body: TicketUpdate) => Promise<boolean>;
  /** Reads the drawer's parts again (after a write that isn't to the card itself). */
  refresh: () => void;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isCard(value: unknown): value is DetailCardTicket {
  return isRecord(value) && typeof value.id === "string" && typeof value.number === "number" && typeof value.title === "string";
}

function isRelation(value: unknown): value is RelationRow {
  return isRecord(value) && typeof value.id === "string" && typeof value.type === "string" && isCard(value.other_ticket);
}

export async function readDetail(app: OrbitApp, ticketId: string): Promise<Detail> {
  const hint = app.hint();
  const [context, history, comments, attachments, links] = await Promise.all([
    app.client.tickets.context(ticketId, undefined, hint),
    app.client.tickets.history(ticketId, hint),
    app.client.comments.list(ticketId, hint),
    // A card's images are a nicety: the card opens without them.
    app.client.attachments.list(ticketId, hint).catch(() => ({ attachments: [] })),
    app.client.tickets.relations(ticketId, hint)
  ]);
  return {
    ticket: context.ticket,
    movedFrom: context.moved_from ? { board_slug: context.moved_from.board_slug, number: context.moved_from.number } : null,
    parent: isCard(context.parent_ticket) ? context.parent_ticket : null,
    children: context.child_tickets.filter(isCard),
    relations: context.relations.filter(isRelation),
    crossBoard: links.cross_board.flatMap((link) => (link.other_ticket ? [{ id: link.id, holder_board_id: link.direction === "incoming" ? link.other_board_id : context.ticket.board_id, type: link.type, direction: link.direction, blocking: link.blocking, board_slug: link.other_ticket.board_slug, other_ticket: link.other_ticket }] : [])),
    history,
    comments: comments.comments,
    attachments: attachments.attachments
  };
}

/** The newer of the board's copy of the card and the drawer's own read; on a tie the drawer's, whose labels are its own. */
export function newerTicket(fromBoard: CardTicket | undefined, fromDetail: CardTicket | undefined): CardTicket | undefined {
  if (!fromBoard) return fromDetail;
  if (!fromDetail) return fromBoard;
  return fromBoard.updated_at > fromDetail.updated_at ? fromBoard : fromDetail;
}
