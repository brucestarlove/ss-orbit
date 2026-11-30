/**
 * History and search, as every write keeps them: each change appends an event
 * (the live stream, an agent's `changes` and the quick menu's sessions read
 * them), and each change to a card's text replaces its search document.
 */

import { cleanTab, isAgent } from "./context.ts";
import type { Ctx } from "./context.ts";
import { isOrbitError } from "./errors.ts";
import type { Comment, Id, OrbitEvent, Ticket } from "./model.ts";
import type { BoardWriter, SearchDocument } from "../store/types.ts";

/**
 * Appends an event by the acting actor, now. Every event says who made it by
 * id and type as well as by name, so a reader never has to guess from a name
 * (two actors can share one). The actor's own values win over any the caller
 * put in the body. A person's write also names the tab it came from, when
 * there is one (`Ctx.tab`); an agent's never does.
 */
export async function record(w: BoardWriter, c: Ctx, type: string, ticketId: Id | null, body: Record<string, unknown>): Promise<OrbitEvent> {
  const who: Record<string, unknown> = { ...body, actor_type: c.actor.type, actor_id: c.actor.id };
  const tab = isAgent(c.actor) ? undefined : cleanTab(c.tab);
  if (tab) who.tab = tab;
  else delete who.tab;
  const event: OrbitEvent = {
    id: c.ids.next(),
    ticket_id: ticketId,
    actor: c.actor.name,
    type,
    body_json: JSON.stringify(who),
    created_at: c.clock.now()
  };
  await w.events.append(event);
  return event;
}

/**
 * A card's search document: its text, and the comments agents may read. A
 * comment hidden from agents is never given to the index, so no search can
 * find it.
 */
export function searchDocument(ticket: Ticket, comments: readonly Comment[]): SearchDocument {
  return {
    title: ticket.title,
    description: ticket.description,
    type: ticket.type,
    details: [ticket.ai_plan, ticket.implementation_summary, ticket.implementation_updates].filter(Boolean).join("\n"),
    comments: comments.filter((comment) => !comment.omitted_for_ai).map((comment) => comment.body).join("\n")
  };
}

/** Rebuilds one card's search document from what the write sees. */
export async function reindex(w: BoardWriter, ticketId: Id): Promise<void> {
  const ticket = await w.tickets.get(ticketId);
  if (!ticket) return;
  await w.search.index(ticketId, searchDocument(ticket, await w.comments.list(ticketId)));
}

/** Moves a card's `updated_at` without an event: an epic follows its sub-cards' changes, so it sorts near them. */
export async function touchTicket(w: BoardWriter, ticketId: Id | null | undefined, at: string): Promise<void> {
  if (!ticketId) return;
  try {
    await w.tickets.update(ticketId, { updated_at: at });
  } catch (error) {
    // An epic deleted since keeps its id on its sub-cards; there's nothing to move.
    if (!(isOrbitError(error) && error.code === "ticket_not_found")) throw error;
  }
}
