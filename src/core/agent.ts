/**
 * The agent flow: an agent takes a card (the next AI Ready one, or one it is
 * named), reads it with the board's rules, asks when the goal is unclear, and
 * finishes into Review. Context packs give an agent a card with what is
 * around it, capped to what it can afford to read.
 */

import { boardManual, manualOf } from "./boards.ts";
import type { BoardManual } from "./boards.ts";
import { cardLinkFromInput } from "./card-paths.ts";
import { crossBlockers, crossBlockersFor } from "./cross-board.ts";
import type { CrossCard } from "./cross-board.ts";
import { isAgent } from "./context.ts";
import type { BoardCtx } from "./context.ts";
import { OrbitError } from "./errors.ts";
import { record, reindex, touchTicket } from "./history.ts";
import type { Comment, Id, Label, Ticket } from "./model.ts";
import { normalizeTicketType, appendNote, cap, nonNegativeInt, positiveInt, requiredString, asText } from "./text.ts";
import { ticketOn } from "./tickets.ts";
import { Lanes, compactTicket, currentHolder, isHolder, labelsByTicket, laned, relationRows, ticketView, unresolvedBlockers } from "./views.ts";
import type { CompactTicket, LanedTicket, TicketView } from "./views.ts";
import type { BoardReader, BoardWriter } from "../store/types.ts";

/** Another board's blocking card, in the short form a claim's answer lists blockers in. */
function compactCross(card: CrossCard): CompactTicket {
  return { id: card.id, board_id: card.board_id, board_slug: card.board_slug, number: card.number, title: card.title, type: card.type, state_name: card.state_name, state_role: card.state_role, priority: card.priority };
}

/** The comment Orbit writes on every claim. */
export const CLAIM_NOTE = "Agent claimed this ticket and is starting work.";

export interface Lookup {
  ticket_id?: unknown;
  number?: unknown;
  title?: unknown;
}

/** A card by id, number or exact title (any case), on this board, or null. */
export async function lookupTicket(r: BoardReader, lookup: Lookup): Promise<Ticket | null> {
  if (lookup.ticket_id) return r.tickets.get(asText(lookup.ticket_id));
  if (lookup.number !== undefined && lookup.number !== null && lookup.number !== "") {
    const n = Number(lookup.number);
    if (!Number.isInteger(n)) throw new OrbitError("invalid_number");
    return r.tickets.byNumber(n);
  }
  if (lookup.title) return r.tickets.byTitle(asText(lookup.title));
  throw new OrbitError("ticket_id_or_number_or_title_required");
}

export interface ReadTicket {
  ticket: { id: Id; number: number; title: string; description: string; state_name: string; type: Ticket["type"]; priority: Ticket["priority"]; labels: Label[] };
  board_manual: BoardManual;
}

/** A card's title, description, lane and labels, with the board's rules and journal. */
export async function readTicket(c: BoardCtx, lookup: Lookup): Promise<ReadTicket> {
  return c.data.read(async (r) => {
    const ticket = await lookupTicket(r, lookup);
    if (!ticket) throw new OrbitError("ticket_not_found");
    const [lanes, labels, board, entries] = await Promise.all([Lanes.of(r), labelsByTicket(r, [ticket.id]), r.board.get(), r.entries.list()]);
    return {
      ticket: {
        id: ticket.id,
        number: ticket.number,
        title: ticket.title,
        description: ticket.description,
        state_name: lanes.nameOf(ticket),
        type: ticket.type,
        priority: ticket.priority,
        labels: labels.get(ticket.id) ?? []
      },
      board_manual: manualOf(c, board, entries)
    };
  });
}

/** A card's comments, oldest first, each with whether it is hidden from agents; an agent never gets a hidden one. */
export async function readComments(c: BoardCtx, lookup: Lookup): Promise<{ ticket_id: Id; comments: Comment[] }> {
  return c.data.read(async (r) => {
    const ticket = await lookupTicket(r, lookup);
    if (!ticket) throw new OrbitError("ticket_not_found");
    const comments = await r.comments.list(ticket.id);
    return { ticket_id: ticket.id, comments: isAgent(c.actor) ? comments.filter((comment) => !comment.omitted_for_ai) : comments };
  });
}

async function inProgressLane(lanes: Lanes): Promise<Lanes["list"][number]> {
  const lane = lanes.forRole("in_progress", "In Progress");
  if (!lane) throw new OrbitError("missing_in_progress_state");
  return Promise.resolve(lane);
}

async function noteComment(w: BoardWriter, c: BoardCtx, ticketId: Id, kind: string, body: string, at: string): Promise<void> {
  await w.comments.insert({ id: c.ids.next(), ticket_id: ticketId, author: c.actor.name, kind, body, omitted_for_ai: 0, created_at: at });
}

export type ClaimAnswer =
  | { claimed: true; ticket_id: Id; context: ReadTicket }
  | { claimed: false; reason: "no_schedulable_ticket" }
  | { claimed: false; reason: "blocked"; ticket: CompactTicket; blockers: CompactTicket[] }
  | { claimed: false; reason: "already_done"; ticket: CompactTicket };

/**
 * Takes the next card waiting in AI Ready on this board: highest priority,
 * then oldest, skipping epics (unless asked) and blocked cards. Moves it to
 * In Progress with a note.
 */
export async function claimNext(c: BoardCtx, input: { type?: unknown; include_epics?: unknown } = {}): Promise<ClaimAnswer> {
  const type = input.type ? normalizeTicketType(input.type) : "";
  const includeEpics = Boolean(input.include_epics);
  const claimed = await c.data.write(async (w) => {
    const lanes = await Lanes.of(w);
    const ready = lanes.list.filter((state) => state.role === "ai_ready" || (state.role === null && state.name === "AI Ready"));
    const candidates: Ticket[] = [];
    for (const lane of ready) candidates.push(...(await w.tickets.list({ state: lane.id, archived: false })));
    candidates.sort((a, b) => b.priority - a.priority || a.created_at.localeCompare(b.created_at) || a.number - b.number);
    // Cards waiting on another board's card: one read per other board, for every candidate at once.
    const elsewhere = await crossBlockers(c, await w.crossBoardRelations.list());
    for (const candidate of candidates) {
      if (type ? candidate.type !== type : !includeEpics && candidate.type === "epic") continue;
      if ((await unresolvedBlockers(w, candidate.id, lanes)).length || elsewhere.get(candidate.id)?.length) continue;
      const inProgress = await inProgressLane(lanes);
      const at = c.clock.now();
      await w.tickets.update(candidate.id, { state_id: inProgress.id, updated_at: at });
      await noteComment(w, c, candidate.id, "agent_note", CLAIM_NOTE, at);
      await record(w, c, "agent_claimed", candidate.id, { agent_id: c.actor.id, from: lanes.nameOf(candidate), to: inProgress.name });
      await reindex(w, candidate.id);
      await touchTicket(w, candidate.parent_ticket_id, at);
      return candidate.id;
    }
    return null;
  });
  if (!claimed) return { claimed: false, reason: "no_schedulable_ticket" };
  c.changed(c.board.id);
  return { claimed: true, ticket_id: claimed, context: await readTicket(c, { ticket_id: claimed }) };
}

/**
 * Takes one named card. A blocked or done card is refused unless `force`. A
 * card already In Progress stays where it is; with `becomeHolder` (the
 * command language's `take`) the caller becomes its holder, noting a takeover.
 */
export async function claimTicket(c: BoardCtx, input: Lookup & { force?: unknown }, options: { becomeHolder?: boolean } = {}): Promise<ClaimAnswer> {
  const force = Boolean(input.force);
  const result = await c.data.write(async (w): Promise<ClaimAnswer | { claimed: true; ticket_id: Id; wrote: boolean }> => {
    const ticket = await lookupTicket(w, input);
    if (!ticket || ticket.archived_at) throw new OrbitError("ticket_not_found");
    const lanes = await Lanes.of(w);
    const view = { ...laned(ticket, lanes), board_slug: c.board.slug };
    const blockers = [...(await unresolvedBlockers(w, ticket.id, lanes)).map(compactTicket), ...(await crossBlockersFor(c, w, ticket.id)).map(compactCross)];
    if (blockers.length && !force) return { claimed: false, reason: "blocked", ticket: compactTicket(view), blockers };
    if (lanes.roleOf(ticket) === "done" && !force) return { claimed: false, reason: "already_done", ticket: compactTicket(view) };
    const inProgress = await inProgressLane(lanes);
    const at = c.clock.now();
    if (ticket.state_id !== inProgress.id) {
      await w.tickets.update(ticket.id, { state_id: inProgress.id, updated_at: at });
      await noteComment(w, c, ticket.id, "agent_note", CLAIM_NOTE, at);
      await record(w, c, "agent_claimed", ticket.id, { agent_id: c.actor.id, from: lanes.nameOf(ticket), to: inProgress.name });
      await reindex(w, ticket.id);
      await touchTicket(w, ticket.parent_ticket_id, at);
      return { claimed: true, ticket_id: ticket.id, wrote: true };
    }
    if (options.becomeHolder) {
      const holder = await currentHolder(w, ticket.id);
      if (!isHolder(holder, c.actor)) {
        await w.tickets.update(ticket.id, { updated_at: at });
        if (holder) await noteComment(w, c, ticket.id, "agent_note", `Took over from @${holder.name}.`, at);
        await record(w, c, "agent_claimed", ticket.id, { agent_id: c.actor.id, from: lanes.nameOf(ticket), to: inProgress.name, ...(holder ? { took_over_from: holder.name } : {}) });
        await reindex(w, ticket.id);
        return { claimed: true, ticket_id: ticket.id, wrote: true };
      }
    }
    return { claimed: true, ticket_id: ticket.id, wrote: false };
  });
  if (!result.claimed) return result;
  if ("wrote" in result && result.wrote) c.changed(c.board.id);
  return { claimed: true, ticket_id: result.ticket_id, context: await readTicket(c, { ticket_id: result.ticket_id }) };
}

/** Pauses for a person: the card goes to Review with the question as a checkpoint comment. */
export async function checkpointTicket(c: BoardCtx, input: { ticket_id?: unknown; message?: unknown }): Promise<ContextPack> {
  const ticketId = requiredString(input.ticket_id, "ticket_id");
  await c.data.write(async (w) => {
    const ticket = await ticketOn(w, ticketId);
    const lanes = await Lanes.of(w);
    const review = lanes.forRole("review", "Review");
    if (!review) throw new OrbitError("missing_review_state");
    const message = requiredString(input.message, "message");
    const at = c.clock.now();
    await w.tickets.update(ticket.id, { state_id: review.id, updated_at: at });
    await noteComment(w, c, ticket.id, "checkpoint", message, at);
    await record(w, c, "checkpoint_requested", ticket.id, { from: lanes.nameOf(ticket), state: review.name, to: review.name, actor_type: c.actor.type, actor_id: c.actor.id });
    await reindex(w, ticket.id);
    await touchTicket(w, ticket.parent_ticket_id, at);
  });
  c.changed(c.board.id);
  return contextPack(c, ticketId);
}

export interface CompleteInput {
  ticket_id?: unknown;
  summary?: unknown;
  updates?: unknown;
  pr_url?: unknown;
  next_state?: unknown;
  implementation_artifact_path?: unknown;
  summary_artifact_path?: unknown;
}

/** Hands finished work to a person: the card goes to Review (or the lane named) with the summary saved. */
export async function completeTicket(c: BoardCtx, input: CompleteInput): Promise<ContextPack> {
  const ticketId = requiredString(input.ticket_id, "ticket_id");
  await c.data.write(async (w) => {
    const ticket = await ticketOn(w, ticketId);
    const lanes = await Lanes.of(w);
    const next = input.next_state ? lanes.byName(asText(input.next_state)) : lanes.forRole("review", "Review");
    if (!next) throw new OrbitError("missing_next_state");
    const summary = requiredString(input.summary, "summary");
    const prUrl = typeof input.pr_url === "string" ? input.pr_url : "";
    const at = c.clock.now();
    await noteComment(w, c, ticket.id, "completion", [summary, ...(prUrl ? [`PR: ${prUrl}`] : [])].join("\n\n"), at);
    const given = input.implementation_artifact_path || input.summary_artifact_path;
    const artifact = given ? cardLinkFromInput(c, c.board.id, given) : ticket.implementation_artifact_path;
    await w.tickets.update(ticket.id, {
      state_id: next.id,
      implementation_summary: summary,
      implementation_artifact_path: artifact,
      implementation_updates: input.updates ? appendNote(ticket.implementation_updates, input.updates) : ticket.implementation_updates,
      updated_at: at
    });
    await record(w, c, "agent_completed", ticket.id, { from: lanes.nameOf(ticket), next_state: next.name, to: next.name, pr_url: prUrl, actor_type: c.actor.type, actor_id: c.actor.id });
    await reindex(w, ticket.id);
    await touchTicket(w, ticket.parent_ticket_id, at);
  });
  c.changed(c.board.id);
  return contextPack(c, ticketId);
}

export interface ContextOptions {
  max_chars_per_field?: unknown;
  include_parent_full?: unknown;
  include_related_full?: unknown;
  comment_limit?: unknown;
}

const LONG_FIELDS = ["description", "ai_plan", "implementation_summary", "implementation_updates"] as const;

function capFields<T extends Partial<Record<(typeof LONG_FIELDS)[number], unknown>>>(ticket: T, max: number): T {
  if (!max) return ticket;
  const copy = { ...ticket };
  for (const field of LONG_FIELDS) if (Object.hasOwn(copy, field)) (copy as Record<string, unknown>)[field] = cap(copy[field], max);
  return copy;
}

export interface ContextPack {
  ticket: TicketView & { labels: Label[] };
  board: { id: Id; slug: string; name: string; default_branch: string };
  parent_ticket: unknown;
  child_tickets: unknown[];
  relations: unknown[];
  blockers: LanedTicket[];
  /** Cards on other boards this card waits on; present only when there are some. */
  waiting_on?: CrossCard[];
  related_tickets: unknown[];
  board_manual?: BoardManual;
}

/**
 * A card with what is around it: its board, epic, sub-cards (with their
 * labels and blockers), relations, blockers and related cards. `full` adds
 * the board's rules and journal.
 */
export async function contextPack(c: BoardCtx, ticketId: Id, options: ContextOptions = {}, full = false): Promise<ContextPack> {
  const max = positiveInt(options.max_chars_per_field, 0);
  const parentFull = Boolean(options.include_parent_full);
  const relatedFull = Boolean(options.include_related_full);
  const pack = await c.data.read(async (r) => {
    const ticket = await ticketOn(r, ticketId);
    const [lanes, board] = await Promise.all([Lanes.of(r), r.board.get()]);
    const view = (t: Ticket): TicketView => ticketView(t, lanes, c.board);
    const relations = await relationRows(r, ticketId, lanes, c.board);
    const blockers = await unresolvedBlockers(r, ticketId, lanes);
    const parent = ticket.parent_ticket_id ? await r.tickets.get(ticket.parent_ticket_id) : null;
    const children = await r.tickets.list({ parent: ticketId, archived: false });
    const grandchildren = children.length ? await r.tickets.list({ archived: false }) : [];
    const related = new Map<Id, TicketView>();
    for (const t of [...relations.map((row) => row.other_ticket), ...children.map(view), ...(parent ? [view(parent)] : [])]) if (!related.has(t.id)) related.set(t.id, t);
    const labels = await labelsByTicket(r, [ticketId, ...children.map((t) => t.id), ...(parent ? [parent.id] : []), ...related.keys()]);
    const labelsOf = (id: Id): Label[] => labels.get(id) ?? [];
    const childRows = [];
    for (const child of children) {
      childRows.push({
        ...capFields({ ...view(child), labels: labelsOf(child.id), blockers: await unresolvedBlockers(r, child.id, lanes) }, max),
        child_count: grandchildren.filter((t) => t.parent_ticket_id === child.id).length
      });
    }
    const pack: ContextPack = {
      ticket: capFields({ ...view(ticket), labels: labelsOf(ticketId) }, max),
      board: { id: board.id, slug: board.slug, name: board.name, default_branch: board.default_branch || "main" },
      parent_ticket: parent ? (parentFull ? capFields({ ...view(parent), labels: labelsOf(parent.id) }, max) : compactTicket(view(parent))) : null,
      child_tickets: childRows,
      relations: relations.map((row) => ({ ...row, other_ticket: relatedFull ? capFields({ ...row.other_ticket, labels: labelsOf(row.other_ticket.id) }, max) : compactTicket(row.other_ticket) })),
      blockers,
      related_tickets: [...related.values()].map((t) => (relatedFull ? capFields({ ...t, labels: labelsOf(t.id) }, max) : compactTicket(t)))
    };
    const elsewhere = await crossBlockersFor(c, r, ticketId);
    if (elsewhere.length) pack.waiting_on = elsewhere;
    if (full) pack.board_manual = manualOf(c, board, await r.entries.list());
    return pack;
  });
  return pack;
}

function acceptance(description: string): string {
  const match = /(?:^|\n)\s*(?:acceptance criteria|acceptance)\s*:?\s*\n([\s\S]*)/i.exec(description);
  return match?.[1]?.trim() ?? "";
}

/** A lean packet for handing one card to an agent: capped text, blockers, the lanes it will move through, recent visible comments. */
export async function dispatchPacket(c: BoardCtx, ticketId: Id, options: ContextOptions = {}): Promise<Record<string, unknown>> {
  const max = positiveInt(options.max_chars_per_field, 4000);
  const commentLimit = Math.min(nonNegativeInt(options.comment_limit, 5), 20);
  return c.data.read(async (r) => {
    const ticket = await ticketOn(r, ticketId);
    const [lanes, board, labels, comments] = await Promise.all([Lanes.of(r), r.board.get(), labelsByTicket(r, [ticketId]), r.comments.list(ticketId)]);
    const parent = ticket.parent_ticket_id ? await r.tickets.get(ticket.parent_ticket_id) : null;
    const blockers = [...(await unresolvedBlockers(r, ticketId, lanes)).map(compactTicket), ...(await crossBlockersFor(c, r, ticketId)).map(compactCross)];
    const visible = comments.filter((comment) => !comment.omitted_for_ai);
    const recent = (commentLimit ? visible.slice(-commentLimit) : [])
      .map((comment) => ({ id: comment.id, author: comment.author, kind: comment.kind, body: cap(comment.body, max), created_at: comment.created_at }));
    const id = (role: Parameters<Lanes["forRole"]>[0], name: string): Id | null => lanes.forRole(role, name)?.id ?? null;
    return {
      board: { id: board.id, slug: board.slug, name: board.name, default_branch: board.default_branch || "main", agent_instructions: cap(board.agent_instructions, max) },
      ticket: {
        id: ticket.id,
        ticket_id: ticket.id,
        number: ticket.number,
        title: ticket.title,
        type: ticket.type,
        priority: ticket.priority,
        state_id: ticket.state_id,
        state_name: lanes.nameOf(ticket),
        state_role: lanes.roleOf(ticket),
        description: cap(ticket.description, max),
        acceptance: cap(acceptance(ticket.description), max),
        ai_plan: cap(ticket.ai_plan, max),
        plan_artifact_path: ticket.plan_artifact_path,
        implementation_summary: cap(ticket.implementation_summary, max),
        implementation_artifact_path: ticket.implementation_artifact_path,
        implementation_updates: cap(ticket.implementation_updates, max),
        labels: (labels.get(ticketId) ?? []).map((label) => label.name)
      },
      blockers: { can_start: blockers.length === 0, blockers },
      parent_ticket: parent ? compactTicket({ ...laned(parent, lanes), board_slug: c.board.slug }) : null,
      relevant_state_ids: {
        current: ticket.state_id,
        current_role: lanes.roleOf(ticket),
        ai_ready: id("ai_ready", "AI Ready"),
        in_progress: id("in_progress", "In Progress"),
        review: id("review", "Review"),
        done: id("done", "Done"),
        todo: lanes.byName("Todo")?.id ?? null
      },
      recent_comments: recent
    };
  });
}

export { boardManual };
