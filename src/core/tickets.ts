/**
 * Cards and their comments: making, changing, archiving, restoring and
 * deleting a card, and the discussion on it. Every change records an event,
 * keeps the card's search document current and moves its epic's
 * `updated_at`, so the epic sorts near its sub-cards' work.
 */

import { cardLinkFromInput } from "./card-paths.ts";
import type { BoardCtx } from "./context.ts";
import { OrbitError } from "./errors.ts";
import { record, reindex, searchDocument, touchTicket } from "./history.ts";
import type { Comment, Id, Label, OrbitEvent, Ticket, TicketType } from "./model.ts";
import { normalizeNebulaUrl } from "./nebula-link.ts";
import { normalizePriority, normalizeTicketType, requiredString, textOr, asText } from "./text.ts";
import { Lanes, ticketView } from "./views.ts";
import type { TicketView } from "./views.ts";
import type { BoardReader, BoardWriter, TicketPatch } from "../store/types.ts";

const LABEL_COLOR = "#64748b";

/** The label with this name, made when the board has none. */
async function ensureLabel(w: BoardWriter, c: BoardCtx, labels: Label[], name: string): Promise<Label> {
  const existing = labels.find((label) => label.name === name);
  if (existing) return existing;
  const label: Label = { id: c.ids.next(), board_id: c.board.id, name, color: LABEL_COLOR, created_at: c.clock.now() };
  await w.labels.insert(label);
  labels.push(label);
  return label;
}

/** The card's epic, checked: on this board, not itself or its own descendant, and the card isn't an epic. */
export async function checkParent(r: BoardReader, value: unknown, type: TicketType, ticketId = ""): Promise<Id | null> {
  if (value === undefined || value === null || value === "") return null;
  if (type === "epic") throw new OrbitError("epic_cannot_have_parent");
  if (value === ticketId) throw new OrbitError("ticket_cannot_parent_itself");
  const parent = await r.tickets.get(asText(value));
  if (!parent) throw new OrbitError("invalid_parent_ticket");
  if (parent.archived_at) await refuseForward(r, parent);
  // The whole chain up, not one hop: A under B under C under A is a cycle too.
  const seen = new Set<Id>();
  let ancestor: Ticket | null = parent;
  let guard = 0;
  while (ancestor) {
    if (ticketId && ancestor.id === ticketId) throw new OrbitError("ticket_parent_cycle");
    const next: Id | null = ancestor.parent_ticket_id;
    if (!next || seen.has(next) || guard++ > 1000) break;
    seen.add(next);
    ancestor = await r.tickets.get(next);
  }
  return parent.id;
}

export interface NewTicketInput {
  board_id?: unknown;
  title?: unknown;
  description?: unknown;
  type?: unknown;
  parent_ticket_id?: unknown;
  ai_plan?: unknown;
  plan_artifact_path?: unknown;
  implementation_summary?: unknown;
  implementation_artifact_path?: unknown;
  implementation_updates?: unknown;
  nebula_url?: unknown;
  state_id?: unknown;
  priority?: unknown;
  labels?: unknown;
}

/** Makes a card, in its lane or the board's default lane. */
export async function createTicket(c: BoardCtx, input: NewTicketInput): Promise<TicketView> {
  if (input.board_id && input.board_id !== c.board.id) throw new OrbitError("board_id_mismatch");
  const title = requiredString(input.title, "title");
  const view = await c.data.write(async (w) => {
    const lanes = await Lanes.of(w);
    const stateId = input.state_id ? asText(input.state_id) : (lanes.list.find((s) => s.is_default) ?? lanes.list[0])?.id;
    if (!stateId) throw new OrbitError("board_has_no_states");
    if (!lanes.get(stateId)) throw new OrbitError("invalid_state");
    const type = normalizeTicketType(input.type || (input.parent_ticket_id ? "feature" : "task"));
    const parentId = await checkParent(w, input.parent_ticket_id, type);
    const nebulaUrl = normalizeNebulaUrl(input.nebula_url);
    const at = c.clock.now();
    const ticket = await w.tickets.create({
      id: c.ids.next(),
      board_id: c.board.id,
      title,
      description: textOr(input.description),
      type,
      parent_ticket_id: parentId,
      ai_plan: textOr(input.ai_plan),
      plan_artifact_path: cardLinkFromInput(c, c.board.id, input.plan_artifact_path),
      implementation_summary: textOr(input.implementation_summary),
      implementation_artifact_path: cardLinkFromInput(c, c.board.id, input.implementation_artifact_path),
      implementation_updates: textOr(input.implementation_updates),
      nebula_url: nebulaUrl,
      state_id: stateId,
      priority: normalizePriority(input.priority),
      created_by: c.actor.name,
      created_at: at,
      updated_at: at,
      archived_at: null
    });
    const names = Array.isArray(input.labels) ? input.labels : [];
    if (names.length) {
      const labels = await w.labels.list();
      for (const name of names) {
        const label = await ensureLabel(w, c, labels, requiredString(name, "label"));
        await w.ticketLabels.add(ticket.id, label.id);
      }
    }
    await record(w, c, "ticket_created", ticket.id, { title, type, parent_ticket_id: parentId });
    await w.search.index(ticket.id, searchDocument(ticket, []));
    await touchTicket(w, parentId, at);
    return ticketView(ticket, lanes, c.board);
  });
  c.changed(c.board.id);
  return view;
}

const EDITABLE = [
  "title",
  "description",
  "type",
  "parent_ticket_id",
  "ai_plan",
  "plan_artifact_path",
  "implementation_summary",
  "implementation_artifact_path",
  "implementation_updates",
  "nebula_url",
  "state_id",
  "priority"
] as const;

export type TicketUpdate = Partial<Record<(typeof EDITABLE)[number] | "labels", unknown>>;

/**
 * Reads a card on this board, or `ticket_not_found`. A card that moved to
 * another board is refused (`ticket_moved`) with its new reference, so no
 * write meant for it lands on its forward.
 */
export async function ticketOn(r: BoardReader, ticketId: Id): Promise<Ticket> {
  const ticket = await r.tickets.get(ticketId);
  if (!ticket) throw new OrbitError("ticket_not_found");
  if (ticket.archived_at) await refuseForward(r, ticket);
  return ticket;
}

// A card moved to another board leaves a forward in its place: its own row,
// archived, its number kept, recognised by the event its move appended
// (src/core/move.ts). Event types are free text, so no
// stored field changes.

/** The event on a forward naming where its card went. */
export const MOVED_OUT = "ticket_moved_out";
/** The event on a moved card naming where it came from. */
export const MOVED_IN = "ticket_moved_in";
/** One event of a moved card's history, kept on its new board. */
export const MOVED_HISTORY = "moved_history";

/** Where a forward's card went. */
export interface ForwardTo {
  move_id: string;
  board_id: Id;
  board_slug: string;
  ticket_id: Id;
  number: number;
}

function bodyOf(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Where a card went, when it is a forward; null for any other card (an open card is never one, and costs no read). */
export async function forwardOf(r: BoardReader, ticket: Ticket): Promise<ForwardTo | null> {
  if (!ticket.archived_at) return null;
  const event = (await r.events.list({ ticketId: ticket.id, types: [MOVED_OUT] })).at(-1);
  if (!event) return null;
  const body = bodyOf(event.body_json);
  const boardId = asText(body.to_board_id);
  const id = asText(body.to_ticket_id);
  if (!boardId || !id) return null;
  return { move_id: asText(body.move_id), board_id: boardId, board_slug: asText(body.to_board), ticket_id: id, number: Number(body.to_number) || 0 };
}

/** "home#12 moved to life#14" */
export function movedText(fromSlug: string, fromNumber: number, to: Pick<ForwardTo, "board_slug" | "number">): string {
  return `${fromSlug}#${fromNumber} moved to ${to.board_slug}#${to.number}`;
}

async function refuseForward(r: BoardReader, ticket: Ticket): Promise<void> {
  const to = await forwardOf(r, ticket);
  if (!to) return;
  const slug = (await r.board.get()).slug;
  throw new OrbitError("ticket_moved", { message: `${movedText(slug, ticket.number, to)}; use ${to.board_slug}#${to.number}.` });
}

/**
 * Changes a card's fields; `labels` (names) replaces its labels. Moving a card
 * into a done lane deletes the relations that made it a blocker: the relation
 * is the record of what still blocks.
 */
export async function updateTicket(c: BoardCtx, ticketId: Id, input: TicketUpdate): Promise<TicketView> {
  const view = await c.data.write(async (w) => {
    const before = await ticketOn(w, ticketId);
    const lanes = await Lanes.of(w);
    const type = input.type !== undefined ? normalizeTicketType(input.type) : before.type;
    // Each field as it will be stored; the same values drive the event, so history shows what was saved.
    const applied: Record<string, unknown> = {};
    for (const field of EDITABLE) {
      const value = input[field];
      if (value === undefined) continue;
      if (field === "type") applied.type = type;
      else if (field === "title") applied.title = requiredString(value, "title");
      else if (field === "priority") applied.priority = normalizePriority(value);
      else if (field === "nebula_url") applied.nebula_url = normalizeNebulaUrl(value);
      else if (field === "parent_ticket_id") applied.parent_ticket_id = await checkParent(w, value, type, before.id);
      else if (field === "plan_artifact_path" || field === "implementation_artifact_path") applied[field] = cardLinkFromInput(c, c.board.id, value);
      else applied[field] = value;
    }
    // An epic has no parent, said or not.
    if (type === "epic" && applied.parent_ticket_id === undefined) applied.parent_ticket_id = null;
    const labelNames = Array.isArray(input.labels) ? input.labels : null;
    const fields = Object.keys(applied);
    if (!fields.length && !labelNames) return ticketView(before, lanes, c.board);
    if (applied.state_id && !lanes.get(asText(applied.state_id))) throw new OrbitError("invalid_state");

    const at = c.clock.now();
    let after = before;
    if (fields.length) after = await w.tickets.update(ticketId, { ...(applied as TicketPatch), updated_at: at });
    if (labelNames) {
      const labels = await w.labels.list();
      const ids: Id[] = [];
      for (const raw of labelNames) {
        const name = String(raw ?? "").trim().replace(/\s+/g, " ");
        if (!name) continue;
        const label = await ensureLabel(w, c, labels, name);
        if (!ids.includes(label.id)) ids.push(label.id);
      }
      await w.ticketLabels.set(ticketId, ids);
      if (!fields.length) after = await w.tickets.update(ticketId, { updated_at: at });
    }

    if (before.state_id !== after.state_id) {
      if (lanes.roleOf(after) === "done" && lanes.roleOf(before) !== "done") {
        for (const relation of await w.relations.list(ticketId)) {
          const blocker = (relation.source_ticket_id === ticketId && relation.type === "blocks") || (relation.target_ticket_id === ticketId && relation.type === "blocked_by");
          if (blocker) await w.relations.remove(relation.id);
        }
      }
      await record(w, c, "state_changed", ticketId, { from: lanes.nameOf(before), to: lanes.nameOf(after), actor_type: c.actor.type, actor_id: c.actor.id });
    } else {
      const body: Record<string, unknown> = { ...applied };
      if (labelNames) body.labels = labelNames;
      if (Object.keys(body).length) await record(w, c, "ticket_updated", ticketId, body);
    }
    await reindex(w, ticketId);
    // Both epics changed on a move between them: one lost a sub-card, the other gained one.
    await touchTicket(w, before.parent_ticket_id, at);
    if (after.parent_ticket_id && after.parent_ticket_id !== before.parent_ticket_id) await touchTicket(w, after.parent_ticket_id, at);
    return ticketView(after, lanes, c.board);
  });
  c.changed(c.board.id);
  return view;
}

async function setArchived(c: BoardCtx, ticketId: Id, archive: boolean): Promise<TicketView> {
  const { view, changed } = await c.data.write(async (w) => {
    const ticket = await ticketOn(w, ticketId);
    const lanes = await Lanes.of(w);
    if (Boolean(ticket.archived_at) === archive) return { view: ticketView(ticket, lanes, c.board), changed: false };
    const at = c.clock.now();
    const after = await w.tickets.update(ticketId, { archived_at: archive ? at : null, updated_at: at });
    await record(w, c, archive ? "ticket_archived" : "ticket_restored", ticketId, { title: ticket.title });
    await touchTicket(w, ticket.parent_ticket_id, at);
    return { view: ticketView(after, lanes, c.board), changed: true };
  });
  if (changed) c.changed(c.board.id);
  return view;
}

/** Puts a card in the archive: off the board, out of search and of agents' work, its data kept. */
export function archiveTicket(c: BoardCtx, ticketId: Id): Promise<TicketView> {
  return setArchived(c, ticketId, true);
}

export function restoreTicket(c: BoardCtx, ticketId: Id): Promise<TicketView> {
  return setArchived(c, ticketId, false);
}

/** Deletes an archived card for good, with its comments, links and images; its events stay. */
export async function deleteTicket(c: BoardCtx, ticketId: Id): Promise<{ ok: true; deleted_id: Id }> {
  const paths = await c.data.write(async (w) => {
    const ticket = await ticketOn(w, ticketId);
    if (!ticket.archived_at) throw new OrbitError("ticket_not_archived");
    const images = await w.attachments.list(ticketId);
    await record(w, c, "ticket_deleted", ticketId, { title: ticket.title, type: ticket.type, board_id: c.board.id });
    await w.tickets.remove(ticketId);
    await touchTicket(w, ticket.parent_ticket_id, c.clock.now());
    return images.map((image) => `attachments/${image.stored_path}`);
  });
  for (const path of paths) await c.blobs.remove(c.board.id, path);
  c.changed(c.board.id);
  return { ok: true, deleted_id: ticketId };
}

/** Adds a comment to a card: a person's, or an agent's note. */
export async function createComment(c: BoardCtx, ticketId: Id, input: { body?: unknown; author?: unknown; kind?: unknown }): Promise<Comment> {
  const comment = await c.data.write(async (w) => {
    const ticket = await ticketOn(w, ticketId);
    const body = requiredString(input.body, "body");
    const at = c.clock.now();
    const made: Comment = {
      id: c.ids.next(),
      ticket_id: ticketId,
      author: typeof input.author === "string" && input.author ? input.author : c.actor.name,
      kind: typeof input.kind === "string" && input.kind ? input.kind : c.actor.type === "agent" ? "agent_note" : "human_comment",
      body,
      omitted_for_ai: 0,
      created_at: at
    };
    await w.comments.insert(made);
    await w.tickets.update(ticketId, { updated_at: at });
    await record(w, c, "comment_created", ticketId, { kind: made.kind });
    await reindex(w, ticketId);
    await touchTicket(w, ticket.parent_ticket_id, at);
    return made;
  });
  c.changed(c.board.id);
  return comment;
}

/** Hides a comment from agents, or shows it again: it leaves (or rejoins) everything an agent can read or search. */
export async function setCommentHidden(c: BoardCtx, ticketId: Id, commentId: Id, input: { omitted_for_ai?: unknown; omittedForAi?: unknown }): Promise<Comment> {
  const comment = await c.data.write(async (w) => {
    const ticket = await ticketOn(w, ticketId);
    const existing = await w.comments.get(commentId);
    if (existing?.ticket_id !== ticketId) throw new OrbitError("comment_not_found");
    const hidden = input.omitted_for_ai ?? input.omittedForAi;
    if (typeof hidden !== "boolean") throw new OrbitError("omitted_for_ai_required");
    const at = c.clock.now();
    const after = await w.comments.update(commentId, { omitted_for_ai: hidden ? 1 : 0 });
    await w.tickets.update(ticketId, { updated_at: at });
    await record(w, c, "comment_ai_omission_changed", ticketId, { comment_id: commentId, omitted_for_ai: hidden });
    await reindex(w, ticketId);
    await touchTicket(w, ticket.parent_ticket_id, at);
    return after;
  });
  c.changed(c.board.id);
  return comment;
}

/** One event of a card's history, its data parsed as `body`. */
export type HistoryEntry = OrbitEvent & { body: unknown };

/** A change of a card's title, as its history tells it: `body` holds `from` (null when no earlier title is on record) and `to`. */
export const TITLE_CHANGED = "title_changed";

/**
 * A card's moves between lanes and changes of title, oldest first: moves,
 * takes that moved it (into In Progress), asks and finishes, each event's data
 * parsed as `body`. A change of title is read from the card's edits, its
 * earlier title being the one the event before it left, so cards edited before
 * history showed titles tell theirs too.
 */
export async function ticketHistory(c: BoardCtx, ticketId: Id): Promise<HistoryEntry[]> {
  const lanes = ["state_changed", "agent_claimed", "checkpoint_requested", "agent_completed"];
  return c.data.read(async (r) => {
    await ticketOn(r, ticketId);
    const events = await r.events.list({ ticketId, types: [...lanes, MOVED_IN, MOVED_HISTORY, "ticket_created", "ticket_updated"] });
    let title: string | null = null;
    const entries = events.flatMap((event): HistoryEntry[] => {
      // A moved card's history from its earlier board reads as it was there.
      const kept = event.type === MOVED_HISTORY ? bodyOf(event.body_json) : null;
      const type = kept ? asText(kept.type) : event.type;
      const body: unknown = kept ? (kept.body ?? {}) : JSON.parse(event.body_json);
      if (type === "ticket_created" || type === "ticket_updated") {
        const data = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
        const to = data.title;
        if (typeof to !== "string" || !to) return [];
        const from = title;
        title = to;
        if (type === "ticket_created" || from === to) return [];
        return [{ ...event, type: TITLE_CHANGED, body: { from, to, actor_type: data.actor_type, actor_id: data.actor_id } }];
      }
      return kept && !lanes.includes(type) ? [] : [{ ...event, type, body }];
    });
    // A take that left the card where it was (a takeover in place) moved nothing.
    return entries.filter((entry) => entry.type !== "agent_claimed" || movedLanes(entry.body));
  });
}

function movedLanes(body: unknown): boolean {
  const { from, to } = (body ?? {}) as { from?: unknown; to?: unknown };
  return typeof to === "string" && to !== "" && from !== to;
}
