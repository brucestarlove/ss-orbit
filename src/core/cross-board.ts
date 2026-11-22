/**
 * Cards linked to cards on other boards of the same Orbit: a card blocked by
 * another board's card (a game waiting on an identity board's payments), or
 * related to one. Each board is its own store, which nothing can change at
 * once with another, so a link lives on its source card's board
 * (`CrossBoardRelation`) and nothing on the other board changes. Whether a
 * link still blocks is read from the other card when asked: it blocks until
 * that card is in a closed lane (done, cancelled), archived or gone, and an
 * epic blocks through its open sub-cards, as on one board. So nothing has to
 * clean a link up when the other card is done.
 */

import type { BoardCtx, Ctx } from "./context.ts";
import { OrbitError, isOrbitError } from "./errors.ts";
import { record } from "./history.ts";
import type { CrossBoardRelation, Id, LaneRole, RegisteredBoard, Ticket } from "./model.ts";
import { MOVED_IN, forwardOf, ticketOn } from "./tickets.ts";
import type { ForwardTo } from "./tickets.ts";
import { Lanes, isClosedLane } from "./views.ts";
import type { BoardReader } from "../store/types.ts";

/** The link types that cross boards: a blocker, or a relation. */
export const CROSS_BOARD_TYPES = ["blocked_by", "relates_to"] as const;

/** A card on another board, as a link names it. */
export interface CrossCard {
  board_id: Id;
  board_slug: string;
  id: Id;
  number: number;
  title: string;
  type: Ticket["type"];
  priority: Ticket["priority"];
  state_name: string;
  state_role: LaneRole | null;
  /** Set when it blocks because it is an open sub-card of the epic the link names. */
  via_epic_id: Id | null;
}

/** One cross-board link as a card's relations list it. */
export interface CrossLink {
  id: Id;
  type: CrossBoardRelation["type"];
  /** outgoing: this card's link to the other card; incoming: the other card's link to this one. */
  direction: "outgoing" | "incoming";
  /** Whether the other card still blocks this one (outgoing blocked_by), or this card blocks it (incoming). */
  blocking: boolean;
  /** The other card; null when it is gone, or its board is. */
  other_ticket: Omit<CrossCard, "via_epic_id"> | null;
  other_board_id: Id;
}

/** What one other board says about the cards links name on it. */
interface BoardRead {
  board: RegisteredBoard;
  lanes: Lanes;
  tickets: Map<Id, Ticket>;
  children: Map<Id, Ticket[]>;
  /** The named cards that moved to another board, and where they went. */
  moved: Map<Id, ForwardTo>;
}

/**
 * Reads the named cards on each board once (an epic's open sub-cards with
 * them), and then, for a card that moved, the card it moved to. A board that
 * is gone, or can't be read, reads as having none of them.
 */
async function readBoards(c: Ctx, wanted: Map<Id, Set<Id>>): Promise<Map<Id, BoardRead>> {
  const out = new Map<Id, BoardRead>();
  let next = wanted;
  // A card can move more than once; each round reads the boards the last one's forwards name.
  for (let round = 0; round < 8 && next.size; round += 1) {
    const later = new Map<Id, Set<Id>>();
    for (const [boardId, ids] of next) {
      const board = await c.store.boards.get(boardId);
      if (!board) continue;
      try {
        const data = await c.store.board(boardId);
        const read = await data.read(async (r: BoardReader) => {
          const lanes = await Lanes.of(r);
          const tickets = await r.tickets.list({ ids: [...ids] });
          const children = new Map<Id, Ticket[]>();
          for (const epic of tickets.filter((t) => t.type === "epic" && !t.archived_at)) children.set(epic.id, await r.tickets.list({ parent: epic.id, archived: false }));
          const moved = new Map<Id, ForwardTo>();
          for (const ticket of tickets) {
            const to = await forwardOf(r, ticket);
            if (to) moved.set(ticket.id, to);
          }
          return { lanes, tickets: new Map(tickets.map((t) => [t.id, t])), children, moved };
        });
        const known = out.get(boardId);
        if (known) {
          for (const [id, ticket] of read.tickets) known.tickets.set(id, ticket);
          for (const [id, list] of read.children) known.children.set(id, list);
          for (const [id, to] of read.moved) known.moved.set(id, to);
        } else out.set(boardId, { board, ...read });
        for (const to of read.moved.values()) {
          if (out.get(to.board_id)?.tickets.has(to.ticket_id)) continue;
          later.set(to.board_id, (later.get(to.board_id) ?? new Set<Id>()).add(to.ticket_id));
        }
      } catch (error) {
        // A board whose file is gone, or that went meanwhile, blocks nothing.
        if (!isOrbitError(error)) throw error;
      }
    }
    next = later;
  }
  return out;
}

/** The card a link names, followed through any move to where it is now, with its board's read. */
function reach(boards: Map<Id, BoardRead>, boardId: Id, cardId: Id): { read: BoardRead; ticket: Ticket } | null {
  let read = boards.get(boardId);
  let id = cardId;
  for (let hop = 0; hop < 8 && read; hop += 1) {
    const to: ForwardTo | undefined = read.moved.get(id);
    if (!to) break;
    read = boards.get(to.board_id);
    id = to.ticket_id;
  }
  const ticket = read?.tickets.get(id);
  return read && ticket ? { read, ticket } : null;
}

const closed = (read: BoardRead, ticket: Ticket): boolean => {
  const state = read.lanes.get(ticket.state_id);
  return Boolean(ticket.archived_at) || (state ? isClosedLane(state) : false);
};

function linkedCard(read: BoardRead, ticket: Ticket): Omit<CrossCard, "via_epic_id"> {
  return {
    board_id: read.board.id,
    board_slug: read.board.slug,
    id: ticket.id,
    number: ticket.number,
    title: ticket.title,
    type: ticket.type,
    priority: ticket.priority,
    state_name: read.lanes.nameOf(ticket),
    state_role: read.lanes.roleOf(ticket)
  };
}

function crossCard(read: BoardRead, ticket: Ticket, viaEpic: Id | null): CrossCard {
  return { ...linkedCard(read, ticket), via_epic_id: viaEpic };
}

/** What still blocks the card each link starts from: the other card (where it is now), or an epic's open sub-cards. */
function blockersOf(boards: Map<Id, BoardRead>, relation: CrossBoardRelation): CrossCard[] {
  const found = reach(boards, relation.target_board_id, relation.target_ticket_id);
  if (!found || closed(found.read, found.ticket)) return [];
  const { read, ticket: target } = found;
  if (target.type !== "epic") return [crossCard(read, target, null)];
  return (read.children.get(target.id) ?? []).filter((child) => !closed(read, child)).map((child) => crossCard(read, child, target.id));
}

function wantedBy(relations: readonly CrossBoardRelation[]): Map<Id, Set<Id>> {
  const wanted = new Map<Id, Set<Id>>();
  for (const relation of relations) {
    const ids = wanted.get(relation.target_board_id) ?? new Set<Id>();
    ids.add(relation.target_ticket_id);
    wanted.set(relation.target_board_id, ids);
  }
  return wanted;
}

/**
 * What blocks each card from other boards, from the board's cross-board
 * links already read: one read per other board, never one per card.
 */
export async function crossBlockers(c: Ctx, relations: readonly CrossBoardRelation[]): Promise<Map<Id, CrossCard[]>> {
  const blocking = relations.filter((relation) => relation.type === "blocked_by");
  const out = new Map<Id, CrossCard[]>();
  if (!blocking.length) return out;
  const boards = await readBoards(c, wantedBy(blocking));
  for (const relation of blocking) {
    const found = blockersOf(boards, relation);
    if (!found.length) continue;
    const list = out.get(relation.source_ticket_id) ?? [];
    for (const card of found) if (!list.some((other) => other.id === card.id && other.board_id === card.board_id)) list.push(card);
    out.set(relation.source_ticket_id, list);
  }
  for (const list of out.values()) list.sort((a, b) => (a.board_slug < b.board_slug ? -1 : a.board_slug > b.board_slug ? 1 : a.number - b.number));
  return out;
}

/** What blocks one card from other boards (`r` is its own board's reader, inside a read or a write). */
export async function crossBlockersFor(c: Ctx, r: BoardReader, ticketId: Id): Promise<CrossCard[]> {
  return (await crossBlockers(c, await r.crossBoardRelations.list(ticketId))).get(ticketId) ?? [];
}

/** A card's links across boards: its own (outgoing), and other boards' links to it (incoming). */
export async function crossLinks(c: BoardCtx, ticketId: Id): Promise<CrossLink[]> {
  const here = await c.data.read(async (r) => {
    const [outgoing, lanes, ticket] = await Promise.all([r.crossBoardRelations.list(ticketId), Lanes.of(r), r.tickets.get(ticketId)]);
    const state = ticket ? lanes.get(ticket.state_id) : undefined;
    const arrived = (await r.events.list({ ticketId, types: [MOVED_IN] })).map((event) => JSON.parse(event.body_json || "{}") as { from_board_id?: unknown; from_ticket_id?: unknown });
    return { outgoing, arrived, open: Boolean(ticket && !ticket.archived_at && !(state && isClosedLane(state))) };
  });
  const incoming = (await c.store.relationsInto(c.board.id)).filter((row) => row.relation.target_ticket_id === ticketId);
  // Other boards' links to where the card was before it moved here still name it there.
  for (const from of here.arrived) {
    if (typeof from.from_board_id !== "string" || typeof from.from_ticket_id !== "string" || from.from_board_id === c.board.id) continue;
    const before = from.from_ticket_id;
    incoming.push(...(await c.store.relationsInto(from.from_board_id)).filter((row) => row.relation.target_ticket_id === before && row.board_id !== c.board.id));
  }
  return crossLinksFrom(c, here.outgoing, incoming, here.open);
}

/**
 * A card's links across boards from what was read on its own board (its
 * links, and whether it is still open), reading only the other boards: safe
 * inside a read of the card's board.
 */
export async function crossLinksFrom(c: Ctx, outgoing: readonly CrossBoardRelation[], incoming: readonly { board_id: Id; relation: CrossBoardRelation }[], open: boolean): Promise<CrossLink[]> {
  const wanted = wantedBy(outgoing);
  for (const row of incoming) {
    const ids = wanted.get(row.board_id) ?? new Set<Id>();
    ids.add(row.relation.source_ticket_id);
    wanted.set(row.board_id, ids);
  }
  const boards = await readBoards(c, wanted);
  const other = (boardId: Id, cardId: Id): CrossLink["other_ticket"] => {
    const found = reach(boards, boardId, cardId);
    if (!found || found.ticket.archived_at) return null;
    return linkedCard(found.read, found.ticket);
  };
  const links: CrossLink[] = outgoing.map((relation) => ({
    id: relation.id,
    type: relation.type,
    direction: "outgoing" as const,
    blocking: relation.type === "blocked_by" && blockersOf(boards, relation).length > 0,
    other_ticket: other(relation.target_board_id, relation.target_ticket_id),
    other_board_id: relation.target_board_id
  }));
  for (const { board_id, relation } of incoming) {
    links.push({ id: relation.id, type: relation.type, direction: "incoming", blocking: relation.type === "blocked_by" && open, other_ticket: other(board_id, relation.source_ticket_id), other_board_id: board_id });
  }
  return links;
}

/**
 * Links a card to a card on another board. `blocks` is said from the other
 * side: the link is made on the blocked card's board, as `blocked_by`.
 */
/** A cross-board link as it was made, with the board it lives on. */
export type CrossBoardRelationAnswer = CrossBoardRelation & { board_id: Id };

export async function linkAcrossBoards(c: Ctx, from: BoardCtx, fromId: Id, to: BoardCtx, toId: Id, type: unknown): Promise<CrossBoardRelationAnswer> {
  if (from.board.id === to.board.id) throw new OrbitError("invalid_relation_type", { message: "Both cards are on one board: link them as one board's cards." });
  const kind = typeof type === "string" && type ? type : "relates_to";
  if (kind === "child_of" || kind === "parent_of") throw new OrbitError("hierarchy_uses_parent_ticket_id");
  if (kind !== "blocks" && !(CROSS_BOARD_TYPES as readonly string[]).includes(kind)) throw new OrbitError("invalid_relation_type");
  // The link lives on the card that waits (or, for a relation, the card it starts from).
  const [source, sourceId, target, targetId] = kind === "blocks" ? [to, toId, from, fromId] : [from, fromId, to, toId];
  const linkType = kind === "relates_to" ? "relates_to" : "blocked_by";
  const other = await target.data.read(async (r) => {
    const ticket = await ticketOn(r, targetId);
    const lanes = await Lanes.of(r);
    const state = lanes.get(ticket.state_id);
    return { ticket, done: Boolean(ticket.archived_at) || (state ? isClosedLane(state) : false) };
  });
  if (other.ticket.archived_at) throw new OrbitError("ticket_not_found");
  // A blocker already done would block nothing.
  if (linkType === "blocked_by" && other.done) throw new OrbitError("blocker_target_already_done");
  const relation = await source.data.write(async (w) => {
    const card = await ticketOn(w, sourceId);
    const existing = await w.crossBoardRelations.list(card.id);
    if (existing.some((x) => x.target_board_id === target.board.id && x.target_ticket_id === targetId && x.type === linkType)) throw new OrbitError("relation_exists");
    const made: CrossBoardRelation = { id: c.ids.next(), source_ticket_id: card.id, target_board_id: target.board.id, target_ticket_id: targetId, type: linkType, created_at: c.clock.now() };
    await w.crossBoardRelations.insert(made);
    await record(w, c, "relation_created", card.id, { target_board_id: target.board.id, target_board: target.board.slug, target_ticket_id: targetId, target_number: other.ticket.number, type: linkType });
    return made;
  });
  source.changed(source.board.id);
  return { ...relation, board_id: source.board.id };
}

/**
 * The board holding a cross-board link with this id, or null. The `hint`
 * board is asked first: a caller that knows where the link lives (the card
 * drawer names it for a link into its card) removes it there.
 */
export async function boardHoldingCrossLink(c: Ctx, id: Id, hint: RegisteredBoard | null): Promise<RegisteredBoard | null> {
  const rows = await c.store.boards.list();
  const ordered = hint ? [hint, ...rows.filter((row) => row.id !== hint.id)] : rows;
  for (const row of ordered) {
    try {
      const data = await c.store.board(row.id);
      if ((await data.read((r) => r.crossBoardRelations.list())).some((relation) => relation.id === id)) return row;
    } catch (error) {
      if (!isOrbitError(error)) throw error;
    }
  }
  return null;
}

/** Removes a cross-board link from the board it lives on. */
export async function unlinkAcrossBoards(c: BoardCtx, relationId: Id): Promise<{ ok: true }> {
  await c.data.write(async (w) => {
    const relation = (await w.crossBoardRelations.list()).find((x) => x.id === relationId);
    if (!relation) throw new OrbitError("relation_not_found");
    await w.crossBoardRelations.remove(relationId);
    await record(w, c, "relation_deleted", relation.source_ticket_id, { target_board_id: relation.target_board_id, target_ticket_id: relation.target_ticket_id, type: relation.type });
  });
  c.changed(c.board.id);
  return { ok: true };
}

/** Another board's card as the command language names it: `garden#3`. */
export function crossRef(card: Pick<CrossCard, "board_slug" | "number">): string {
  return `${card.board_slug}#${card.number}`;
}
