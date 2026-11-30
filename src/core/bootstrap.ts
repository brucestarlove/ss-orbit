/**
 * What the app loads first: the list of boards, and one board whole (its
 * lanes, open cards with their labels and counts, labels and journal). The
 * board is the one asked for, else the one used last.
 */

import { isAgent } from "./context.ts";
import { crossBlockers } from "./cross-board.ts";
import type { CrossCard } from "./cross-board.ts";
import type { Ctx } from "./context.ts";
import type { Actor, Board, BoardEntry, Id, Label, RegisteredBoard, State, Ticket } from "./model.ts";
import { Lanes, byCodePoint, compactTicket, ticketView } from "./views.ts";
import type { CompactTicket, TicketView } from "./views.ts";

export type PublicActor = Pick<Actor, "id" | "name" | "type" | "role" | "permissions">;

export function publicActor(actor: Actor): PublicActor {
  return { id: actor.id, name: actor.name, type: actor.type, role: actor.role, permissions: actor.permissions };
}

export interface BootstrapTicket extends TicketView {
  labels: { ticket_id: Id; id: Id; name: string; color: string }[];
  comment_count: number;
  child_count: number;
  parent_ticket: CompactTicket | null;
  /** Cards on other boards this card waits on; present only when there are some. */
  waiting_on?: CrossCard[];
}

/**
 * What a host with accounts adds to the person's app (never to an agent's):
 * who is signed in, and its own links, shown as an account menu. Absent on a
 * computer and in the browser edition. Every link is the host's own address.
 */
export interface OrbitHost {
  /** The signed-in person as the host names them, and a short line under it (their plan). */
  account: { name: string; detail?: string };
  /** The host's account page (agent tokens, your data). */
  account_url?: string;
  /** Where to get more room (the plan's upgrade). */
  upgrade_url?: string;
  /** The host's help. */
  help_url?: string;
  /** The host's own home (the Suite's home page): where the quick menu's Suite link goes, in this tab. */
  home_url?: string;
  /** Signing out: a form posted to `url` with these fields (a CSRF token). */
  sign_out?: { url: string; fields?: Record<string, string> };
}

export interface Bootstrap {
  actor: PublicActor;
  /** The host's account and links (OrbitHost); only for a person, only where a host gives them. */
  host?: OrbitHost;
  active_board_id?: Id;
  /**
   * Where the board's data is, for the person's own app; empty for an agent.
   * `older_data` is there, true, only while no board exists and an older
   * Orbit's boards wait for `orbit migrate` (the welcome says so).
   */
  meta: { db_path?: string | null; export_dir?: string; older_data?: true };
  boards: Board[];
  board_entries: BoardEntry[];
  states: State[];
  labels: Label[];
  tickets: BootstrapTicket[];
}

/** A listed board as the boards list shows one that isn't loaded: its settings left blank. */
function summary(row: RegisteredBoard): Board {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    repo_url: row.repo_url,
    default_branch: row.default_branch,
    project_notes: "",
    agent_instructions: "",
    ai_enabled: 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
    links: null
  };
}

export async function bootstrap(c: Ctx, request: { board_id?: string | null; board?: string | null } = {}): Promise<Bootstrap> {
  const agent = isAgent(c.actor);
  const rows = await c.store.boards.list();
  const meta = (dbPath: string | null): Bootstrap["meta"] => (agent ? {} : { db_path: dbPath, export_dir: c.deployment.export_dir });
  if (!rows.length) {
    const older = !agent && c.deployment.older_data ? { older_data: true as const } : {};
    return { actor: publicActor(c.actor), meta: { ...meta(null), ...older }, boards: [], board_entries: [], states: [], labels: [], tickets: [] };
  }

  const chosen =
    (request.board_id ? rows.find((row) => row.id === request.board_id) : undefined) ??
    (request.board ? rows.find((row) => row.slug === request.board) : undefined) ??
    (await c.store.boards.latest()) ??
    rows[0];
  if (!chosen) throw new Error("A board list with boards has a first board.");
  await c.store.boards.touch(chosen.id, c.clock.now());

  const data = await c.store.board(chosen.id);
  const loaded = await data.read(async (r) => {
    const [board, states, tickets, labels, links, comments, entries, crossLinks] = await Promise.all([
      r.board.get(),
      r.states.list(),
      r.tickets.list({ archived: false }),
      r.labels.list(),
      r.ticketLabels.list(),
      r.comments.countByTicket(),
      r.entries.list(),
      r.crossBoardRelations.list()
    ]);
    const open = new Map(tickets.map((ticket) => [ticket.id, ticket]));
    const missing = [...new Set(tickets.map((ticket) => ticket.parent_ticket_id).filter((id): id is Id => id !== null && !open.has(id)))];
    const archivedParents = missing.length ? await r.tickets.list({ ids: missing }) : [];
    return { board, states, tickets, labels, links, comments, entries, crossLinks, parents: new Map<Id, Ticket>([...open, ...archivedParents.map((t) => [t.id, t] as const)]) };
  });
  // Cards waiting on other boards' cards: one read per other board, after this board's own.
  const waiting = await crossBlockers(c, loaded.crossLinks);

  const lanes = new Lanes(loaded.states);
  const labelById = new Map(loaded.labels.map((label) => [label.id, label]));
  const labelsOf = new Map<Id, BootstrapTicket["labels"]>();
  for (const link of loaded.links) {
    const label = labelById.get(link.label_id);
    if (!label) continue;
    const list = labelsOf.get(link.ticket_id) ?? [];
    list.push({ ticket_id: link.ticket_id, id: label.id, name: label.name, color: label.color });
    labelsOf.set(link.ticket_id, list);
  }
  const commentCount = new Map(loaded.comments.map((row) => [row.ticket_id, row.count]));
  const childCount = new Map<Id, number>();
  for (const ticket of loaded.tickets) if (ticket.parent_ticket_id) childCount.set(ticket.parent_ticket_id, (childCount.get(ticket.parent_ticket_id) ?? 0) + 1);

  const tickets = [...loaded.tickets]
    .sort((a, b) => byCodePoint(b.updated_at, a.updated_at) || byCodePoint(a.id, b.id))
    .map((ticket): BootstrapTicket => {
      const parent = ticket.parent_ticket_id ? loaded.parents.get(ticket.parent_ticket_id) : undefined;
      return {
        ...ticketView(ticket, lanes, loaded.board),
        labels: labelsOf.get(ticket.id) ?? [],
        comment_count: commentCount.get(ticket.id) ?? 0,
        child_count: childCount.get(ticket.id) ?? 0,
        parent_ticket: parent ? compactTicket(ticketView(parent, lanes, loaded.board)) : null,
        ...(waiting.has(ticket.id) ? { waiting_on: waiting.get(ticket.id) } : {})
      };
    });

  return {
    actor: publicActor(c.actor),
    active_board_id: chosen.id,
    meta: meta(chosen.db_path),
    boards: rows.map((row) => (row.id === loaded.board.id ? loaded.board : summary(row))),
    board_entries: [...loaded.entries].reverse(),
    states: loaded.states,
    labels: loaded.labels,
    tickets
  };
}
