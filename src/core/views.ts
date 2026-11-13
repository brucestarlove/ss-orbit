/**
 * The shapes answers carry, built from records: a card with its lane's name
 * and its board (`TicketView`), a short card, a card's blockers and who holds
 * it. Each helper reads what it needs as sets, never one query per card.
 */

import type { Board, Id, Label, LaneRole, OrbitEvent, RegisteredBoard, Relation, State, Ticket } from "./model.ts";
import type { BoardReader } from "../store/types.ts";

/** A card as answers show it: its record, its lane's name and role, and its board. */
export interface TicketView extends Ticket {
  state_name: string;
  state_role: LaneRole | null;
  board_slug: string;
  board_name: string;
}

/** A card with its lane, as blockers list them. */
export interface LanedTicket extends Ticket {
  state_name: string;
  state_role: LaneRole | null;
  /** Set when the card blocks because it is an open sub-card of a blocking epic. */
  via_epic_id?: Id;
}

/** A card in a few words, for lists inside answers. */
export interface CompactTicket {
  id: Id;
  board_id: Id;
  board_slug: string | undefined;
  number: number;
  title: string;
  type: Ticket["type"];
  state_name: string;
  state_role: LaneRole | null;
  priority: Ticket["priority"];
}

/** The board as answers name it: its slug and name. */
export type BoardName = Pick<RegisteredBoard | Board, "slug" | "name">;

/** A board's lanes, by id. */
export class Lanes {
  readonly list: State[];
  private readonly byId: Map<Id, State>;

  constructor(list: State[]) {
    this.list = list;
    this.byId = new Map(list.map((state) => [state.id, state]));
  }

  static async of(r: BoardReader): Promise<Lanes> {
    return new Lanes(await r.states.list());
  }

  get(id: Id): State | undefined {
    return this.byId.get(id);
  }

  /** The first lane, by position, with this role. */
  byRole(role: LaneRole): State | undefined {
    return this.list.find((state) => state.role === role);
  }

  byName(name: string): State | undefined {
    return this.list.find((state) => state.name === name);
  }

  /** The lane holding a role, or by its usual name on a board that never set one. */
  forRole(role: LaneRole, name: string): State | undefined {
    return this.byRole(role) ?? this.byName(name);
  }

  nameOf(ticket: Ticket): string {
    return this.byId.get(ticket.state_id)?.name ?? "";
  }

  roleOf(ticket: Ticket): LaneRole | null {
    return this.byId.get(ticket.state_id)?.role ?? null;
  }
}

export function ticketView(ticket: Ticket, lanes: Lanes, board: BoardName): TicketView {
  return { ...ticket, state_name: lanes.nameOf(ticket), state_role: lanes.roleOf(ticket), board_slug: board.slug, board_name: board.name };
}

export function laned(ticket: Ticket, lanes: Lanes): LanedTicket {
  return { ...ticket, state_name: lanes.nameOf(ticket), state_role: lanes.roleOf(ticket) };
}

export function compactTicket(ticket: LanedTicket & { board_slug?: string }): CompactTicket {
  return {
    id: ticket.id,
    board_id: ticket.board_id,
    board_slug: ticket.board_slug,
    number: ticket.number,
    title: ticket.title,
    type: ticket.type,
    state_name: ticket.state_name,
    state_role: ticket.state_role,
    priority: ticket.priority
  };
}

/** Each card's labels, by name, for these cards (all when absent). */
export async function labelsByTicket(r: BoardReader, ticketIds?: readonly Id[]): Promise<Map<Id, Label[]>> {
  const [labels, links] = await Promise.all([r.labels.list(), r.ticketLabels.list(ticketIds)]);
  const byId = new Map(labels.map((label) => [label.id, label]));
  const out = new Map<Id, Label[]>();
  for (const link of links) {
    const label = byId.get(link.label_id);
    if (!label) continue;
    const list = out.get(link.ticket_id) ?? [];
    list.push(label);
    out.set(link.ticket_id, list);
  }
  for (const list of out.values()) list.sort((a, b) => byCodePoint(a.name, b.name));
  return out;
}

export function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The ids of the cards blocking `ticketId` directly: "this blocked_by X" on the card, or "X blocks this" on the blocker. */
export function blockerIds(relations: readonly Relation[], ticketId: Id): Id[] {
  const ids: Id[] = [];
  for (const relation of relations) {
    if (relation.source_ticket_id === ticketId && relation.type === "blocked_by") ids.push(relation.target_ticket_id);
    else if (relation.target_ticket_id === ticketId && relation.type === "blocks") ids.push(relation.source_ticket_id);
  }
  return ids;
}

/**
 * What blocks a card: its open blockers by number, where an epic stands for
 * its open sub-cards not in a done lane (each with `via_epic_id`). The
 * relation is the record: finishing a blocker deletes it.
 */
export async function unresolvedBlockers(r: BoardReader, ticketId: Id, lanes: Lanes): Promise<LanedTicket[]> {
  const ids = blockerIds(await r.relations.list(ticketId), ticketId);
  if (!ids.length) return [];
  const direct = (await r.tickets.list({ ids, archived: false })).sort((a, b) => a.number - b.number);
  const seen = new Set<Id>();
  const out: LanedTicket[] = [];
  for (const blocker of direct) {
    if (blocker.type === "epic") {
      for (const child of await r.tickets.list({ parent: blocker.id, archived: false })) {
        if (lanes.roleOf(child) === "done" || seen.has(child.id)) continue;
        seen.add(child.id);
        out.push({ ...laned(child, lanes), via_epic_id: blocker.id });
      }
      continue;
    }
    if (seen.has(blocker.id)) continue;
    seen.add(blocker.id);
    out.push(laned(blocker, lanes));
  }
  return out;
}

/**
 * Blockers for many cards at once, from the board's relations and open
 * cards already read: what `view` shows for every open card.
 */
export function blockersFromSets(ticketId: Id, relations: readonly Relation[], open: ReadonlyMap<Id, Ticket>, childrenOf: ReadonlyMap<Id, Ticket[]>, lanes: Lanes): Ticket[] {
  const direct = blockerIds(relations, ticketId)
    .map((id) => open.get(id))
    .filter((ticket): ticket is Ticket => ticket !== undefined)
    .sort((a, b) => a.number - b.number);
  const seen = new Set<Id>();
  const out: Ticket[] = [];
  for (const blocker of direct) {
    const list = blocker.type === "epic" ? (childrenOf.get(blocker.id) ?? []).filter((child) => lanes.roleOf(child) !== "done") : [blocker];
    for (const ticket of list) {
      if (seen.has(ticket.id)) continue;
      seen.add(ticket.id);
      out.push(ticket);
    }
  }
  return out;
}

/** The events that start or end an agent's hold on a card. */
export const WORK_EVENTS = ["agent_claimed", "state_changed", "agent_completed", "checkpoint_requested"] as const;

export interface Holder {
  name: string;
  id: string | null;
  since: string;
}

/** Who holds a card: the agent whose claim is the card's latest work event, from that event. */
export function holderFrom(event: OrbitEvent | undefined): Holder | null {
  if (event?.type !== "agent_claimed") return null;
  let id: string | null = null;
  try {
    const body = JSON.parse(event.body_json || "{}") as { agent_id?: unknown };
    id = typeof body.agent_id === "string" && body.agent_id ? body.agent_id : null;
  } catch {
    id = null;
  }
  return { name: event.actor, id, since: event.created_at };
}

export async function currentHolder(r: BoardReader, ticketId: Id): Promise<Holder | null> {
  const [event] = await r.events.latest([ticketId], WORK_EVENTS);
  return holderFrom(event);
}

/** Whether a holder is this actor: by id when the claim recorded one, else by name. */
export function isHolder(holder: Holder | null, actor: { id: string; name: string }): boolean {
  if (!holder) return false;
  return holder.id ? holder.id === actor.id : holder.name === actor.name;
}

/** A lane that closes work: a done lane, or one named Cancelled or Won't. */
export function isClosedLane(state: Pick<State, "name" | "role">): boolean {
  return state.role === "done" || /^(cancel|won['\u2019]?t)/i.test(state.name);
}

/** The cards on either side of a card's relations, both open, oldest relation first. */
export async function relationRows(r: BoardReader, ticketId: Id, lanes: Lanes, board: BoardName): Promise<{ id: Id; type: string; direction: "outgoing" | "incoming"; other_ticket: TicketView }[]> {
  const relations = await r.relations.list(ticketId);
  if (!relations.length) return [];
  const ids = [...new Set(relations.flatMap((relation) => [relation.source_ticket_id, relation.target_ticket_id]))];
  const open = new Map((await r.tickets.list({ ids, archived: false })).map((ticket) => [ticket.id, ticket]));
  const out = [];
  for (const relation of relations) {
    const source = open.get(relation.source_ticket_id);
    const target = open.get(relation.target_ticket_id);
    if (!source || !target) continue;
    const outgoing = relation.source_ticket_id === ticketId;
    out.push({ id: relation.id, type: relation.type, direction: outgoing ? ("outgoing" as const) : ("incoming" as const), other_ticket: ticketView(outgoing ? target : source, lanes, board) });
  }
  return out;
}
