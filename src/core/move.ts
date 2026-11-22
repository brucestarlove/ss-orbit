/**
 * Moving a card, with what belongs to it, to another board of the same Orbit
 * (docs/ARCHITECTURE.md, "Moving a card to another board"). Two boards are two stores and nothing
 * commits on both at once, so the target is written first and the source
 * only after: a failure in between leaves a copy, never a loss, and a retry
 * finds that copy (by the move's id, or as an unfinished copy of the same
 * card) and brings it up to date instead of making another.
 *
 * The source keeps a forward in the card's place: its own row, with its id
 * and number, archived and emptied, recognised by its `ticket_moved_out`
 * event (`forwardOf` in ./tickets.ts; ./forwards.ts follows it on reads).
 * Nothing stored changes shape, so an older Orbit reads the data as an
 * archived card.
 */

import { ARTIFACTS, ownArtifactName } from "./card-paths.ts";
import { sha256Hex } from "./bytes.ts";
import type { BoardCtx, Ctx } from "./context.ts";
import { findBoard, onBoard } from "./context.ts";
import { OrbitError, isOrbitError } from "./errors.ts";
import { record, reindex, touchTicket } from "./history.ts";
import type { Attachment, Comment, CrossBoardRelation, Id, Label, LaneRole, OrbitEvent, Relation, ReviewVerdict, State, Ticket } from "./model.ts";
import { asText } from "./text.ts";
import { MOVED_HISTORY, MOVED_IN, MOVED_OUT, forwardOf, ticketOn } from "./tickets.ts";
import { Lanes, labelsByTicket } from "./views.ts";
import type { BoardReader, BoardWriter } from "../store/types.ts";

export interface MoveInput {
  /** The board to move to, by id or slug. */
  to?: unknown;
  /** Its lane there; by default the lane with the same role, then the same name, then the default lane. */
  state_id?: unknown;
  /** The move's id, to finish a move that stopped part way; a new one when absent. */
  move_id?: unknown;
}

/** A card that moved: its old number, and its id, number and lane on the new board. */
export interface MovedCard {
  from_number: number;
  ticket_id: Id;
  number: number;
  state_name: string;
}

export interface MoveAnswer {
  move_id: Id;
  from: { board_id: Id; board_slug: string; ticket_id: Id; number: number };
  to: { board_id: Id; board_slug: string; ticket_id: Id; number: number; state_id: Id; state_name: string };
  /** Every card that moved: the one named, then an epic's sub-cards. */
  cards: MovedCard[];
}

/** What a move would do, for the person choosing: the board, its lanes and the lane the card would take. */
export interface MovePlan {
  board: { id: Id; slug: string; name: string };
  lanes: { id: Id; name: string; role: LaneRole | null }[];
  state_id: Id;
  /** How many cards would move: the card, and an epic's sub-cards. */
  cards: number;
}

/** What the source holds of the cards that move, read once. */
interface Source {
  slug: string;
  lanes: Lanes;
  /** The card named first, then an epic's sub-cards (those still here). */
  cards: Ticket[];
  /** The epic a sub-card moved alone leaves. */
  epic: Ticket | null;
  labels: Map<Id, Label[]>;
  comments: Comment[];
  verdicts: ReviewVerdict[];
  attachments: Attachment[];
  relations: Relation[];
  crossOut: CrossBoardRelation[];
  events: OrbitEvent[];
}

/** Where each card goes on the target: its id there, and whether a copy from an earlier try is already there. */
interface TargetPlan {
  moveId: Id;
  ids: Map<Id, Id>;
  existing: Set<Id>;
}

/** A source that changed while it was copied: the move reads it again. */
class SourceChanged extends Error {}

function bodyOf(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const mapped = (ids: Map<Id, Id>, id: Id): Id => ids.get(id) ?? id;

async function targetBoard(c: BoardCtx, value: unknown): Promise<BoardCtx> {
  const ident = asText(value ?? "").trim();
  if (!ident) throw new OrbitError("move_target_required", { message: "Name the board to move the card to." });
  const row = await findBoard(c, ident);
  if (!row) throw new OrbitError("board_not_found");
  if (row.id === c.board.id) throw new OrbitError("move_same_board", { message: "The card is on that board already: move it to a lane instead." });
  return onBoard(c, row);
}

/** The lane a card takes on the target: the same role, then the same name, then the default lane. */
function laneFor(target: Lanes, from: State | undefined): State {
  const name = from?.name.trim().toLowerCase() ?? "";
  const lane = (from?.role ? target.byRole(from.role) : undefined) ?? (name ? target.list.find((s) => s.name.trim().toLowerCase() === name) : undefined) ?? target.list.find((s) => s.is_default) ?? target.list[0];
  if (!lane) throw new OrbitError("board_has_no_states");
  return lane;
}

async function readSource(c: BoardCtx, ticketId: Id): Promise<Source> {
  return c.data.read(async (r) => {
    const card = await ticketOn(r, ticketId);
    const lanes = await Lanes.of(r);
    const cards = [card];
    if (card.type === "epic") for (const kid of await r.tickets.list({ parent: card.id })) if (!(await forwardOf(r, kid))) cards.push(kid);
    const ids = cards.map((t) => t.id);
    const each = async <T>(list: (id: Id) => Promise<T[]>): Promise<T[]> => (await Promise.all(ids.map(list))).flat();
    const relations = new Map<Id, Relation>();
    for (const relation of await each((id) => r.relations.list(id))) relations.set(relation.id, relation);
    return {
      slug: c.board.slug,
      lanes,
      cards,
      epic: card.parent_ticket_id ? await r.tickets.get(card.parent_ticket_id) : null,
      labels: await labelsByTicket(r, ids),
      comments: await each((id) => r.comments.list(id)),
      verdicts: await each((id) => r.verdicts.list(id)),
      attachments: await each((id) => r.attachments.list(id)),
      relations: [...relations.values()],
      crossOut: await each((id) => r.crossBoardRelations.list(id)),
      events: await each((id) => r.events.list({ ticketId: id }))
    };
  });
}

/** The cards' ids on the target, and the copy an earlier try left there, if any. */
async function planTarget(c: Ctx, target: BoardCtx, sourceId: Id, src: Source, given: string): Promise<TargetPlan> {
  return target.data.read(async (r) => {
    const arrived = (await r.events.list({ types: [MOVED_IN] })).map((event) => ({ event, body: bodyOf(event.body_json) }));
    const named = src.cards[0]?.id ?? "";
    let moveId = given;
    if (!moveId) {
      // A copy of this card made by a move that stopped before its source changed: the source isn't a forward yet.
      const prior = arrived.filter(({ event, body }) => event.ticket_id && body.from_board_id === sourceId && body.from_ticket_id === named).at(-1);
      if (prior?.event.ticket_id && (await r.tickets.get(prior.event.ticket_id))) moveId = asText(prior.body.move_id);
    }
    const ids = new Map<Id, Id>();
    const existing = new Set<Id>();
    if (moveId) {
      for (const { event, body } of arrived) {
        const from = asText(body.from_ticket_id);
        if (body.move_id !== moveId || !event.ticket_id || !from) continue;
        if (await r.tickets.get(event.ticket_id)) {
          ids.set(from, event.ticket_id);
          existing.add(from);
        }
      }
    }
    for (const card of src.cards) if (!ids.has(card.id)) ids.set(card.id, c.ids.next());
    return { moveId: moveId || c.ids.next(), ids, existing };
  });
}

/** Stores bytes on the target and reads them back: the copy must hash the same. */
async function putChecked(target: BoardCtx, path: string, bytes: Uint8Array): Promise<string> {
  const sha = await sha256Hex(bytes);
  await target.blobs.put(target.board.id, path, bytes);
  const back = await target.blobs.get(target.board.id, path);
  if (!back || (await sha256Hex(back)) !== sha) throw new OrbitError("storage_failed", { message: "A copied file didn't read back the same." });
  return sha;
}

interface Files {
  /** Each image's place and hash on the target, by its id on the source. */
  images: Map<Id, { stored_path: string; sha256: string; size_bytes: number }>;
  /** Each card's plan and summary links as they read on the target. */
  links: Map<Id, { plan: string; summary: string }>;
  /** What the source no longer needs once it has its forward. */
  sourcePaths: string[];
}

/** Copies the cards' images and their own plan and summary files onto the target, before any record names them. */
async function copyBytes(c: BoardCtx, target: BoardCtx, src: Source, plan: TargetPlan): Promise<Files> {
  const files: Files = { images: new Map(), links: new Map(), sourcePaths: [] };
  for (const image of src.attachments) {
    const name = image.stored_path.split("/").pop() || image.id;
    const storedPath = `tickets/${mapped(plan.ids, image.ticket_id)}/${name}`;
    const bytes = await c.blobs.get(c.board.id, `attachments/${image.stored_path}`);
    // An image whose bytes are already missing moves as it is: missing.
    if (!bytes) {
      files.images.set(image.id, { stored_path: storedPath, sha256: image.sha256, size_bytes: image.size_bytes });
      continue;
    }
    const sha = await putChecked(target, `attachments/${storedPath}`, bytes);
    files.images.set(image.id, { stored_path: storedPath, sha256: sha, size_bytes: bytes.length });
    files.sourcePaths.push(`attachments/${image.stored_path}`);
  }
  for (const card of src.cards) {
    const links = { plan: card.plan_artifact_path, summary: card.implementation_artifact_path };
    for (const key of ["plan", "summary"] as const) {
      const link = links[key];
      const name = ownArtifactName(link, card.id);
      if (!name) continue;
      links[key] = `tickets/${mapped(plan.ids, card.id)}/${name}`;
      const bytes = await c.blobs.get(c.board.id, ARTIFACTS + link);
      if (!bytes) continue;
      await putChecked(target, ARTIFACTS + links[key], bytes);
      if (!files.sourcePaths.includes(ARTIFACTS + link)) files.sourcePaths.push(ARTIFACTS + link);
    }
    files.links.set(card.id, links);
  }
  return files;
}

/** A relation said as who waits on whom: the card that waits, the other card, and the cross-board type. */
function waiting(relation: Relation): { waiter: Id; other: Id; type: CrossBoardRelation["type"] } {
  if (relation.type === "blocked_by") return { waiter: relation.source_ticket_id, other: relation.target_ticket_id, type: "blocked_by" };
  if (relation.type === "blocks") return { waiter: relation.target_ticket_id, other: relation.source_ticket_id, type: "blocked_by" };
  return { waiter: relation.source_ticket_id, other: relation.target_ticket_id, type: "relates_to" };
}

async function addCrossLink(w: BoardWriter, link: CrossBoardRelation): Promise<boolean> {
  if (!(await w.tickets.get(link.source_ticket_id))) return false;
  const have = await w.crossBoardRelations.list(link.source_ticket_id);
  if (have.some((x) => x.target_board_id === link.target_board_id && x.target_ticket_id === link.target_ticket_id && x.type === link.type)) return false;
  await w.crossBoardRelations.insert(link);
  return true;
}

async function addRelation(c: Ctx, w: BoardWriter, relation: Relation): Promise<void> {
  if (relation.source_ticket_id === relation.target_ticket_id) return;
  if (!(await w.tickets.get(relation.source_ticket_id)) || !(await w.tickets.get(relation.target_ticket_id))) return;
  const have = await w.relations.list(relation.source_ticket_id);
  if (have.some((x) => x.source_ticket_id === relation.source_ticket_id && x.target_ticket_id === relation.target_ticket_id && x.type === relation.type)) return;
  await w.relations.insert({ ...relation, id: (await w.relations.get(relation.id)) ? c.ids.next() : relation.id });
}

/**
 * The target's write: the cards (or the copy an earlier try left, brought up
 * to date), with their labels, comments, verdicts, images, relations and
 * history. Records the card brought keep their ids where the target has none
 * by those ids, so a retry can tell what is already there.
 */
async function writeTarget(c: BoardCtx, target: BoardCtx, src: Source, plan: TargetPlan, files: Files, wanted: Id): Promise<Map<Id, { ticket: Ticket; lane: string }>> {
  const moving = new Set(src.cards.map((card) => card.id));
  return target.data.write(async (w) => {
    const lanes = await Lanes.of(w);
    const labels = await w.labels.list();
    const at = c.clock.now();
    const placed = new Map<Id, { ticket: Ticket; lane: string }>();
    const fresh = (exists: boolean, id: Id): Id => (exists ? c.ids.next() : id);
    for (const [i, card] of src.cards.entries()) {
      const id = mapped(plan.ids, card.id);
      const chosen = i === 0 && wanted ? lanes.get(wanted) : laneFor(lanes, src.lanes.get(card.state_id));
      if (!chosen) throw new OrbitError("invalid_state");
      const links = files.links.get(card.id) ?? { plan: card.plan_artifact_path, summary: card.implementation_artifact_path };
      const fields = {
        title: card.title,
        description: card.description,
        type: card.type,
        // The card named leaves any epic (epics are per board); an epic's sub-cards keep theirs.
        parent_ticket_id: i === 0 || !card.parent_ticket_id ? null : mapped(plan.ids, card.parent_ticket_id),
        ai_plan: card.ai_plan,
        plan_artifact_path: links.plan,
        implementation_summary: card.implementation_summary,
        implementation_artifact_path: links.summary,
        implementation_updates: card.implementation_updates,
        nebula_url: card.nebula_url,
        state_id: chosen.id,
        priority: card.priority,
        archived_at: card.archived_at
      };
      const there = plan.existing.has(card.id) ? await w.tickets.get(id) : null;
      const ticket = there
        ? await w.tickets.update(id, { ...fields, updated_at: at })
        : await w.tickets.create({ id, board_id: target.board.id, ...fields, created_by: card.created_by, created_at: card.created_at, updated_at: at });
      placed.set(card.id, { ticket, lane: chosen.name });
      const labelIds: Id[] = [];
      for (const label of src.labels.get(card.id) ?? []) {
        let found = labels.find((l) => l.name === label.name);
        if (!found) {
          found = { id: c.ids.next(), board_id: target.board.id, name: label.name, color: label.color, created_at: at };
          await w.labels.insert(found);
          labels.push(found);
        }
        if (!labelIds.includes(found.id)) labelIds.push(found.id);
      }
      await w.ticketLabels.set(id, labelIds);
    }

    for (const card of src.cards) {
      const id = mapped(plan.ids, card.id);
      const comments = await w.comments.list(id);
      for (const k of src.comments.filter((x) => x.ticket_id === card.id)) {
        const same = comments.find((x) => x.id === k.id || (x.created_at === k.created_at && x.author === k.author && x.body === k.body));
        if (!same) await w.comments.insert({ ...k, id: fresh(Boolean(await w.comments.get(k.id)), k.id), ticket_id: id });
        else if (same.omitted_for_ai !== k.omitted_for_ai) await w.comments.update(same.id, { omitted_for_ai: k.omitted_for_ai });
      }
      const verdicts = await w.verdicts.list(id);
      const verdictIds = new Map<Id, Id>();
      for (const v of src.verdicts.filter((x) => x.ticket_id === card.id)) {
        const same = verdicts.find((x) => x.id === v.id || (x.created_at === v.created_at && x.verdict === v.verdict && x.created_by === v.created_by));
        if (same) {
          verdictIds.set(v.id, same.id);
          continue;
        }
        const vid = fresh(Boolean(await w.verdicts.get(v.id)), v.id);
        verdictIds.set(v.id, vid);
        const prior = v.supersedes_prior_review_id ? (verdictIds.get(v.supersedes_prior_review_id) ?? null) : null;
        await w.verdicts.insert({ ...v, id: vid, ticket_id: id, supersedes_prior_review_id: prior });
      }
      const images = await w.attachments.list(id);
      for (const a of src.attachments.filter((x) => x.ticket_id === card.id)) {
        const file = files.images.get(a.id);
        if (!file || images.some((x) => x.id === a.id || x.stored_path === file.stored_path)) continue;
        await w.attachments.insert({ ...a, id: fresh(Boolean(await w.attachments.get(a.id)), a.id), ticket_id: id, board_id: target.board.id, ...file });
      }
    }

    // Links: kept between cards that move together; to a card staying behind, a cross-board link where the waiting card is.
    for (const relation of src.relations) {
      const both = moving.has(relation.source_ticket_id) && moving.has(relation.target_ticket_id);
      if (both) {
        await addRelation(c, w, { ...relation, source_ticket_id: mapped(plan.ids, relation.source_ticket_id), target_ticket_id: mapped(plan.ids, relation.target_ticket_id) });
        continue;
      }
      const { waiter, other, type } = waiting(relation);
      if (moving.has(waiter)) await addCrossLink(w, { id: c.ids.next(), source_ticket_id: mapped(plan.ids, waiter), target_board_id: c.board.id, target_ticket_id: other, type, created_at: relation.created_at });
    }
    // The cards' own links to other boards: to a card on this board, now a link on one board.
    for (const link of src.crossOut) {
      const source = mapped(plan.ids, link.source_ticket_id);
      if (link.target_board_id === target.board.id) await addRelation(c, w, { id: link.id, source_ticket_id: source, target_ticket_id: link.target_ticket_id, type: link.type, created_at: link.created_at });
      else await addCrossLink(w, { ...link, id: c.ids.next(), source_ticket_id: source });
    }
    // This board's links to the moving cards become links on one board.
    for (const link of await w.crossBoardRelations.list()) {
      if (link.target_board_id !== c.board.id || !moving.has(link.target_ticket_id)) continue;
      await w.crossBoardRelations.remove(link.id);
      await addRelation(c, w, { id: c.ids.next(), source_ticket_id: link.source_ticket_id, target_ticket_id: mapped(plan.ids, link.target_ticket_id), type: link.type, created_at: link.created_at });
    }

    for (const [i, card] of src.cards.entries()) {
      const id = mapped(plan.ids, card.id);
      await reindex(w, id);
      if (plan.existing.has(card.id)) continue;
      // The card's history, kept as it was on its board, apart from this board's own events.
      for (const event of src.events.filter((e) => e.ticket_id === card.id)) {
        const kept = event.type === MOVED_HISTORY ? bodyOf(event.body_json) : { type: event.type, body: bodyOf(event.body_json), board: src.slug };
        await w.events.append({ id: c.ids.next(), ticket_id: id, actor: event.actor, type: MOVED_HISTORY, body_json: JSON.stringify(kept), created_at: event.created_at });
      }
      const left = i === 0 && src.epic ? { left_epic: src.epic.number } : {};
      await record(w, c, MOVED_IN, id, {
        move_id: plan.moveId,
        from_board_id: c.board.id,
        from_board: src.slug,
        from_ticket_id: card.id,
        from_number: card.number,
        from: `${src.slug}#${card.number}`,
        to: placed.get(card.id)?.lane ?? "",
        source_updated_at: card.updated_at,
        ...left
      });
    }
    return placed;
  });
}

/** Ids of what a card's links are, to tell a link made mid-move. */
async function linkIds(r: BoardReader, ids: Id[]): Promise<string> {
  const rows = [...(await Promise.all(ids.map((id) => r.relations.list(id)))).flat(), ...(await Promise.all(ids.map((id) => r.crossBoardRelations.list(id)))).flat()];
  return [...new Set(rows.map((row) => row.id))].sort().join(",");
}

/** The source's write: each card becomes its forward, and links to cards staying behind become cross-board links here. */
async function writeSource(c: BoardCtx, target: BoardCtx, src: Source, plan: TargetPlan, placed: Map<Id, { ticket: Ticket; lane: string }>): Promise<void> {
  const moving = new Set(src.cards.map((card) => card.id));
  const ids = src.cards.map((card) => card.id);
  const before = [...new Set([...src.relations.map((x) => x.id), ...src.crossOut.map((x) => x.id)])].sort().join(",");
  await c.data.write(async (w) => {
    // Anything that changed since the copy was read would be lost: read and copy again.
    for (const card of src.cards) {
      const now = await w.tickets.get(card.id);
      if (now?.updated_at !== card.updated_at || now.archived_at !== card.archived_at) throw new SourceChanged();
    }
    const named = src.cards[0];
    if (named?.type === "epic") for (const kid of await w.tickets.list({ parent: named.id })) if (!moving.has(kid.id) && !(await forwardOf(w, kid))) throw new SourceChanged();
    if ((await linkIds(w, ids)) !== before) throw new SourceChanged();

    const at = c.clock.now();
    for (const card of src.cards) {
      const to = placed.get(card.id);
      if (!to) continue;
      // The port can't remove one comment or verdict: the card goes with all it holds, and its forward takes its id and number.
      await w.tickets.remove(card.id);
      await w.tickets.insert({
        id: card.id,
        board_id: card.board_id,
        number: card.number,
        title: card.title,
        description: `Moved to ${target.board.slug}#${to.ticket.number}.`,
        type: card.type,
        parent_ticket_id: null,
        ai_plan: "",
        plan_artifact_path: "",
        implementation_summary: "",
        implementation_artifact_path: "",
        implementation_updates: "",
        nebula_url: "",
        state_id: card.state_id,
        priority: card.priority,
        created_by: card.created_by,
        created_at: card.created_at,
        updated_at: at,
        archived_at: at
      });
      await record(w, c, MOVED_OUT, card.id, {
        move_id: plan.moveId,
        to_board_id: target.board.id,
        to_board: target.board.slug,
        to_ticket_id: to.ticket.id,
        to_number: to.ticket.number,
        from: src.lanes.nameOf(card),
        to: `${target.board.slug}#${to.ticket.number}`,
        title: card.title
      });
    }
    for (const relation of src.relations) {
      const { waiter, other, type } = waiting(relation);
      if (moving.has(waiter) || !moving.has(other)) continue;
      const to = placed.get(other)?.ticket;
      if (!to) continue;
      const made = await addCrossLink(w, { id: c.ids.next(), source_ticket_id: waiter, target_board_id: target.board.id, target_ticket_id: to.id, type, created_at: relation.created_at });
      if (made) await record(w, c, "relation_created", waiter, { target_board_id: target.board.id, target_board: target.board.slug, target_ticket_id: to.id, target_number: to.number, type });
    }
    if (src.epic && !moving.has(src.epic.id)) await touchTicket(w, src.epic.id, at);
  });
}

/** A move already finished with this id: its answer again, from the forward. */
async function finished(c: BoardCtx, ticketId: Id, moveId: string): Promise<MoveAnswer | null> {
  const found = await c.data.read(async (r) => {
    const ticket = await r.tickets.get(ticketId);
    return ticket ? { ticket, to: await forwardOf(r, ticket) } : null;
  });
  if (found?.to?.move_id !== moveId) return null;
  const to = found.to;
  const board = await c.store.boards.get(to.board_id);
  const lane = board ? await (await onBoard(c, board)).data.read(async (r) => {
    const ticket = await r.tickets.get(to.ticket_id);
    return ticket ? (await Lanes.of(r)).get(ticket.state_id) : undefined;
  }) : undefined;
  return {
    move_id: moveId,
    from: { board_id: c.board.id, board_slug: c.board.slug, ticket_id: ticketId, number: found.ticket.number },
    to: { board_id: to.board_id, board_slug: board?.slug ?? to.board_slug, ticket_id: to.ticket_id, number: to.number, state_id: lane?.id ?? "", state_name: lane?.name ?? "" },
    cards: [{ from_number: found.ticket.number, ticket_id: to.ticket_id, number: to.number, state_name: lane?.name ?? "" }]
  };
}

/**
 * Moves a card to another board, an epic with its sub-cards. Anyone may:
 * nothing is lost, and the forward keeps every link to it working.
 */
export async function moveTicket(c: BoardCtx, ticketId: Id, input: MoveInput): Promise<MoveAnswer> {
  const target = await targetBoard(c, input.to);
  const wanted = asText(input.state_id ?? "").trim();
  let moveId = asText(input.move_id ?? "").trim();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let src: Source;
    try {
      src = await readSource(c, ticketId);
    } catch (error) {
      // A retry of a move that went through answers as the move did.
      const done = isOrbitError(error) && error.code === "ticket_moved" && moveId ? await finished(c, ticketId, moveId) : null;
      if (done) return done;
      throw error;
    }
    const plan = await planTarget(c, target, c.board.id, src, moveId);
    moveId = plan.moveId;
    const files = await copyBytes(c, target, src, plan);
    const placed = await writeTarget(c, target, src, plan, files, wanted);
    target.changed(target.board.id);
    try {
      await writeSource(c, target, src, plan, placed);
    } catch (error) {
      if (error instanceof SourceChanged) continue;
      throw error;
    }
    for (const path of files.sourcePaths) await c.blobs.remove(c.board.id, path).catch(() => undefined);
    c.changed(c.board.id);
    const cards = src.cards.flatMap((card): MovedCard[] => {
      const to = placed.get(card.id);
      return to ? [{ from_number: card.number, ticket_id: to.ticket.id, number: to.ticket.number, state_name: to.lane }] : [];
    });
    const first = src.cards[0];
    const head = first ? placed.get(first.id) : undefined;
    if (!first || !head) break;
    return {
      move_id: moveId,
      from: { board_id: c.board.id, board_slug: c.board.slug, ticket_id: first.id, number: first.number },
      to: { board_id: target.board.id, board_slug: target.board.slug, ticket_id: head.ticket.id, number: head.ticket.number, state_id: head.ticket.state_id, state_name: head.lane },
      cards
    };
  }
  throw new OrbitError("move_source_changed", { message: `The card kept changing while it moved. Its copy is on ${target.board.slug}; move it again to finish.` });
}

/** The board a card would move to, its lanes, and the lane it would take there. */
export async function movePlan(c: BoardCtx, ticketId: Id, board: unknown): Promise<MovePlan> {
  const target = await targetBoard(c, board);
  const { from, cards } = await c.data.read(async (r) => {
    const card = await ticketOn(r, ticketId);
    const kids = card.type === "epic" ? await r.tickets.list({ parent: card.id }) : [];
    let count = 1;
    for (const kid of kids) if (!(await forwardOf(r, kid))) count += 1;
    return { from: (await Lanes.of(r)).get(card.state_id), cards: count };
  });
  const lanes = await target.data.read((r) => Lanes.of(r));
  return {
    board: { id: target.board.id, slug: target.board.slug, name: target.board.name },
    lanes: lanes.list.map((lane) => ({ id: lane.id, name: lane.name, role: lane.role })),
    state_id: laneFor(lanes, from).id,
    cards
  };
}
