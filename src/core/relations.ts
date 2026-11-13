/**
 * Links between cards on one board: blocks, blocked_by and relates_to. An
 * epic and its sub-cards are linked by the sub-card's `parent_ticket_id`,
 * which answers show as read-only `child_of` and `parent_of` entries.
 */

import type { BoardCtx } from "./context.ts";
import { crossBlockersFor, crossLinks } from "./cross-board.ts";
import type { CrossCard, CrossLink } from "./cross-board.ts";
import { OrbitError } from "./errors.ts";
import { record } from "./history.ts";
import type { Id, Relation } from "./model.ts";
import { ticketOn } from "./tickets.ts";
import { requiredString } from "./text.ts";
import { Lanes, laned, relationRows, ticketView, unresolvedBlockers } from "./views.ts";
import type { LanedTicket, TicketView } from "./views.ts";

/** The relation types Orbit keeps. */
export const RELATION_TYPES = ["blocks", "blocked_by", "relates_to"] as const;

export async function createRelation(c: BoardCtx, input: { source_ticket_id?: unknown; target_ticket_id?: unknown; type?: unknown }): Promise<Relation> {
  const sourceId = requiredString(input.source_ticket_id, "source_ticket_id");
  const relation = await c.data.write(async (w) => {
    const source = await ticketOn(w, sourceId);
    // A relation lives on one board; a card on another board is no card here.
    const target = await ticketOn(w, requiredString(input.target_ticket_id, "target_ticket_id"));
    if (source.id === target.id) throw new OrbitError("relation_self");
    if (source.parent_ticket_id === target.id || target.parent_ticket_id === source.id) throw new OrbitError("relation_redundant_with_parent");
    const type = typeof input.type === "string" && input.type ? input.type : "relates_to";
    // Epics and sub-cards are linked by parent_ticket_id, not by relations.
    if (type === "child_of" || type === "parent_of") throw new OrbitError("hierarchy_uses_parent_ticket_id");
    if (!(RELATION_TYPES as readonly string[]).includes(type)) throw new OrbitError("invalid_relation_type");
    const lanes = await Lanes.of(w);
    // A blocker already done would block nothing.
    if (type === "blocked_by" && lanes.roleOf(target) === "done") throw new OrbitError("blocker_target_already_done");
    if (type === "blocks" && lanes.roleOf(source) === "done") throw new OrbitError("blocker_source_already_done");
    if ((await w.relations.list(source.id)).some((r) => r.source_ticket_id === source.id && r.target_ticket_id === target.id && r.type === type)) {
      throw new OrbitError("relation_exists");
    }
    const made: Relation = { id: c.ids.next(), source_ticket_id: source.id, target_ticket_id: target.id, type, created_at: c.clock.now() };
    await w.relations.insert(made);
    await record(w, c, "relation_created", source.id, { target_ticket_id: target.id, type });
    return made;
  });
  c.changed(c.board.id);
  return relation;
}

export async function deleteRelation(c: BoardCtx, relationId: Id): Promise<{ ok: true }> {
  await c.data.write(async (w) => {
    const relation = await w.relations.get(relationId);
    if (!relation) throw new OrbitError("relation_not_found");
    await w.relations.remove(relationId);
    await record(w, c, "relation_deleted", relation.source_ticket_id, { target_ticket_id: relation.target_ticket_id, type: relation.type });
  });
  c.changed(c.board.id);
  return { ok: true };
}

/** The other card of a link, as a card's relations and blockers name it. */
export interface LinkedCard {
  id: Id;
  number: number;
  title: string;
  type: string;
  state_id: Id;
  state_name: string;
  state_role: string | null;
  parent_ticket_id: Id | null;
}

function linkedCard(other: TicketView | LanedTicket): LinkedCard {
  return {
    id: other.id,
    number: other.number,
    title: other.title,
    type: other.type,
    state_id: other.state_id,
    state_name: other.state_name,
    state_role: other.state_role,
    parent_ticket_id: other.parent_ticket_id
  };
}

/** One link as a card's relations list it. */
export interface RelationLine {
  id: Id | null;
  type: string;
  direction: string;
  source: "relation" | "hierarchy";
  other_ticket: LinkedCard;
}

/** Every link touching a card: its relations, then its epic (`child_of`) and its open sub-cards (`parent_of`). */
export async function ticketRelations(c: BoardCtx, ticketId: Id): Promise<TicketRelations> {
  const found = await c.data.read(async (r) => {
    const ticket = await ticketOn(r, ticketId);
    const lanes = await Lanes.of(r);
    const relations = (await relationRows(r, ticketId, lanes, c.board)).map((row): RelationLine => ({
      id: row.id,
      type: row.type,
      direction: row.direction,
      source: "relation",
      other_ticket: linkedCard(row.other_ticket)
    }));
    if (ticket.parent_ticket_id) {
      const parent = await r.tickets.get(ticket.parent_ticket_id);
      if (parent && !parent.archived_at) relations.push({ id: null, type: "child_of", direction: "outgoing", source: "hierarchy", other_ticket: linkedCard(ticketView(parent, lanes, c.board)) });
    }
    for (const child of await r.tickets.list({ parent: ticketId, archived: false })) {
      relations.push({ id: null, type: "parent_of", direction: "outgoing", source: "hierarchy", other_ticket: linkedCard(laned(child, lanes)) });
    }
    return { ticket_id: ticket.id, relations };
  });
  // Read after this board's own read: links across boards read the other boards.
  return { ...found, cross_board: await crossLinks(c, ticketId) };
}

/** A card's links: its relations, its epic and its open sub-cards, and its links to cards on other boards. */
export interface TicketRelations {
  ticket_id: Id;
  relations: RelationLine[];
  cross_board: CrossLink[];
}

/** A card still blocking another; `via_epic_id` when it blocks the card's epic rather than the card. */
export type Blocker = Omit<LinkedCard, "parent_ticket_id"> & { via_epic_id: Id | null };

/** What still blocks a card, on its board and on others, and whether it can start. */
export interface TicketBlockers {
  ticket_id: Id;
  can_start: boolean;
  blockers: Blocker[];
  waiting_on: CrossCard[];
}

/** What still blocks a card, and whether it can start. */
export async function ticketBlockers(c: BoardCtx, ticketId: Id): Promise<TicketBlockers> {
  return c.data.read(async (r) => {
    const ticket = await ticketOn(r, ticketId);
    const blockers = (await unresolvedBlockers(r, ticketId, await Lanes.of(r))).map((row) => ({
      id: row.id,
      number: row.number,
      title: row.title,
      type: row.type,
      state_id: row.state_id,
      state_name: row.state_name,
      state_role: row.state_role,
      via_epic_id: row.via_epic_id ?? null
    }));
    const waiting = await crossBlockersFor(c, r, ticket.id);
    return { ticket_id: ticket.id, can_start: blockers.length === 0 && waiting.length === 0, blockers, waiting_on: waiting };
  });
}
