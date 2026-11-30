/**
 * Boards: making one with its lanes, its settings, its journal, its context
 * for agents, and deleting it.
 */

import { isAgent } from "./context.ts";
import type { BoardCtx, Ctx } from "./context.ts";
import { OrbitError, isOrbitError } from "./errors.ts";
import { record } from "./history.ts";
import type { Board, BoardEntry, Id, LaneRole, RegisteredBoard, State } from "./model.ts";
import { CAPTURE_BOARD_KEY, getCaptureBoard } from "./capture.ts";
import { BOARD_TEMPLATES, DEFAULT_TEMPLATE_ID, templateNamed } from "./templates.ts";
import { normalizeEntryType, requiredString, slugify, asText } from "./text.ts";
import { Lanes, ticketView } from "./views.ts";
import type { TicketView } from "./views.ts";
import type { BoardPatch, BoardWriter } from "../store/types.ts";

export interface NewBoardInput {
  name?: unknown;
  slug?: unknown;
  repo_url?: unknown;
  default_branch?: unknown;
  /** Whether AI starts on; the template's own answer when absent (on for Standard). */
  ai_enabled?: unknown;
  /** The id of a template in `BOARD_TEMPLATES`; Standard when absent. */
  template?: unknown;
  /**
   * The lanes to start with, as [name, role] pairs, a third `true` marking the
   * lane new cards land in (the first lane when none is marked). Not with a template.
   */
  states?: unknown;
}

interface Starting {
  lanes: [string, LaneRole | null][];
  /** Which of `lanes` new cards land in. */
  defaultIndex: number;
  ai: boolean;
  /** Whether the board becomes its person's capture board when none is set. */
  capture: boolean;
}

/** The lanes, default lane and AI setting a new board starts with: from its template, or the `states` it was given. */
function startingLanes(input: NewBoardInput): Starting {
  const given = input.template !== undefined && input.template !== null && input.template !== "";
  if (given && input.states !== undefined) {
    throw new OrbitError("invalid_board_template", { message: "Give a template or the lanes to start with, not both." });
  }
  if (Array.isArray(input.states)) {
    const pairs = input.states.filter(Array.isArray) as unknown[][];
    const marked = pairs.findIndex((pair) => pair[2]);
    return {
      lanes: pairs.map((pair) => [String(pair[0]), (pair[1] ?? null) as LaneRole | null]),
      defaultIndex: Math.max(marked, 0),
      ai: input.ai_enabled === undefined ? true : Boolean(input.ai_enabled),
      capture: false
    };
  }
  const template = given ? templateNamed(input.template) : templateNamed(DEFAULT_TEMPLATE_ID);
  if (!template) {
    const said = JSON.stringify(String(input.template).slice(0, 40));
    throw new OrbitError("invalid_board_template", { message: `No board template ${said}. Templates: ${BOARD_TEMPLATES.map((t) => t.id).join(", ")}.` });
  }
  const ai = input.ai_enabled === undefined ? template.ai : Boolean(input.ai_enabled);
  // AI Ready is the agents' lane: a board with AI off starts without it.
  const lanes = template.lanes.filter((lane) => ai || lane.role !== "ai_ready");
  return {
    lanes: lanes.map((lane) => [lane.name, lane.role]),
    defaultIndex: Math.max(lanes.findIndex((lane) => lane.name === template.default_lane), 0),
    ai,
    capture: template.capture === true
  };
}

/** Makes a board with its lanes, and lists it. Answers the board's own record. */
export async function createBoard(c: Ctx, input: NewBoardInput): Promise<Board> {
  const name = requiredString(input.name, "name");
  const slug = slugify(input.slug || name);
  if (await c.store.boards.bySlug(slug)) throw new OrbitError("board_slug_taken");
  const at = c.clock.now();
  const starting = startingLanes(input);
  if (!starting.lanes.length) throw new OrbitError("board_has_no_states");
  const aiEnabled = starting.ai;
  const board: Board = {
    id: c.ids.next(),
    slug,
    name,
    repo_url: typeof input.repo_url === "string" ? input.repo_url : "",
    default_branch: typeof input.default_branch === "string" && input.default_branch ? input.default_branch : "main",
    project_notes: "",
    agent_instructions: "",
    ai_enabled: aiEnabled ? 1 : 0,
    created_at: at,
    updated_at: at,
    links: null
  };
  await c.store.boards.create(board, async (w) => {
    for (const [position, [laneName, role]] of starting.lanes.entries()) {
      await w.states.insert({ id: c.ids.next(), board_id: board.id, name: laneName, position, is_default: position === starting.defaultIndex ? 1 : 0, role, created_at: at });
    }
    if (aiEnabled) await ensureAgentLanes(w, c, board.id);
    await record(w, c, "board_created", null, { board_id: board.id, slug });
  });
  c.changed(board.id);
  // A person's first To do and Done board is where their quick captures go; an agent never chooses it.
  if (starting.capture && !isAgent(c.actor) && !(await getCaptureBoard(c)).board) await c.store.settings.set(CAPTURE_BOARD_KEY, board.id);
  return board;
}

const AGENT_LANES: { name: string; role: LaneRole }[] = [
  { name: "AI Ready", role: "ai_ready" },
  { name: "In Progress", role: "in_progress" },
  { name: "Review", role: "review" }
];

function desiredPosition(states: State[], role: LaneRole): number {
  if (role === "ai_ready") {
    const todo = states.find((state) => state.name === "Todo");
    if (todo) return todo.position + 1;
    const inProgress = states.find((state) => state.role === "in_progress");
    if (inProgress) return inProgress.position;
    const landing = states.find((state) => state.is_default);
    if (landing) return landing.position + 1;
  } else {
    // The agents' working lanes come before the lane work ends in.
    const review = states.find((state) => state.role === "review");
    if (role === "in_progress" && review) return review.position;
    const done = states.find((state) => state.role === "done");
    if (done) return done.position;
  }
  return states.reduce((max, state) => Math.max(max, state.position), -1) + 1;
}

/** In position order, ties by when each was written (the list's own order), with positions 0 to n-1. */
function compact(states: State[]): void {
  const order = states.map((state, index) => ({ state, index })).sort((a, b) => a.state.position - b.state.position || a.index - b.index);
  order.forEach(({ state }, position) => {
    state.position = position;
  });
}

/**
 * Makes sure the lanes the agent flow needs exist: AI Ready right after Todo
 * (so taking work has a predictable lane), In Progress and Review. Changes
 * only what isn't so.
 */
export async function ensureAgentLanes(w: BoardWriter, c: Ctx, boardId: Id): Promise<void> {
  const before = await w.states.list();
  const states = before.map((state) => ({ ...state }));
  const added: State[] = [];
  for (const lane of AGENT_LANES) {
    const existing = states.find((state) => state.role === lane.role);
    if (existing) {
      if (lane.role !== "ai_ready" || existing.position === desiredPosition(states, lane.role)) continue;
      existing.position = -1;
      compact(states);
      const position = desiredPosition(states, lane.role);
      for (const state of states) if (state !== existing && state.position >= position) state.position += 1;
      existing.position = position;
      continue;
    }
    const position = desiredPosition(states, lane.role);
    for (const state of states) if (state.position >= position) state.position += 1;
    const state: State = { id: c.ids.next(), board_id: boardId, name: lane.name, position, is_default: 0, role: lane.role, created_at: c.clock.now() };
    states.push(state);
    added.push(state);
  }
  for (const state of states) {
    const old = before.find((b) => b.id === state.id);
    if (old && old.position !== state.position) await w.states.update(state.id, { position: state.position });
  }
  for (const state of added) await w.states.insert(state);
}

export interface BoardUpdate {
  name?: unknown;
  repo_url?: unknown;
  default_branch?: unknown;
  project_notes?: unknown;
  agent_instructions?: unknown;
  ai_enabled?: unknown;
  /** The board's whole list of links, replacing the one it has; null puts it back to never changed. A person's only. */
  links?: unknown;
}

const BOARD_FIELDS = ["name", "repo_url", "default_branch", "project_notes", "agent_instructions"] as const;

/** Changes a board's settings; turning AI on adds the agent lanes. */
export async function updateBoard(c: BoardCtx, input: BoardUpdate): Promise<Board> {
  // The links open in people's browsers from their own menu, so an agent that read hostile text can't plant one.
  if (input.links !== undefined && isAgent(c.actor)) throw new OrbitError("board_links_person_only", { message: "Only a person changes a board's links." });
  const patch: BoardPatch = {};
  const applied: string[] = [];
  for (const field of BOARD_FIELDS) {
    const value = input[field];
    if (value === undefined) continue;
    patch[field] = field === "name" ? requiredString(value, "name") : asText(value ?? "");
    applied.push(field);
  }
  const aiTurningOn = input.ai_enabled !== undefined && Boolean(input.ai_enabled);
  if (input.ai_enabled !== undefined) {
    patch.ai_enabled = input.ai_enabled ? 1 : 0;
    applied.push("ai_enabled");
  }
  if (input.links !== undefined) {
    const links = (await import("./links.ts")).strictLinks(input.links, () => c.ids.next());
    if (links && "fault" in links) throw new OrbitError("invalid_board_links", { message: links.fault });
    patch.links = links;
    applied.push("links");
  }
  if (!applied.length) return c.data.read((r) => r.board.get());
  const after = await c.data.write(async (w) => {
    const board = await w.board.update({ ...patch, updated_at: c.clock.now() });
    if (aiTurningOn) await ensureAgentLanes(w, c, c.board.id);
    await record(w, c, "board_updated", null, { board_id: c.board.id, fields: applied });
    return board;
  });
  c.changed(c.board.id);
  return after;
}

/** The board as agents may read it: no notes or links meant for people only. */
function agentBoard(board: Board): AgentBoard {
  return {
    id: board.id,
    slug: board.slug,
    name: board.name,
    repo_url: board.repo_url,
    default_branch: board.default_branch,
    agent_instructions: board.agent_instructions,
    ai_enabled: board.ai_enabled,
    created_at: board.created_at,
    updated_at: board.updated_at
  };
}

/** A board as agents read it. */
export type AgentBoard = Omit<Board, "project_notes" | "links">;

export interface BoardManual {
  board: AgentBoard;
  entries: BoardEntry[];
  /** Where this Orbit runs, for the person's own app; never in an agent's answer. */
  deployment?: { app_root: string; data_dir: string; data_dir_default: boolean; mcp_server_path: string; db_path: string };
}

/** The board's rules for agents and its journal (newest first; struck entries only when asked). */
export async function boardManual(c: BoardCtx, options: { includeStruck?: boolean } = {}): Promise<BoardManual> {
  const [board, entries] = await c.data.read(async (r) => [await r.board.get(), await r.entries.list()] as const);
  return manualOf(c, board, entries, options);
}

export function manualOf(c: BoardCtx, board: Board, entries: BoardEntry[], options: { includeStruck?: boolean } = {}): BoardManual {
  const newestFirst = [...entries].reverse();
  const manual: BoardManual = {
    board: agentBoard(board),
    entries: options.includeStruck ? newestFirst : newestFirst.filter((entry) => !entry.struck_at)
  };
  if (!isAgent(c.actor)) {
    const { app_root, data_dir, data_dir_default, mcp_server_path } = c.deployment;
    manual.deployment = { app_root, data_dir, data_dir_default, mcp_server_path, db_path: c.board.db_path };
  }
  return manual;
}

export interface NewEntryInput {
  type?: unknown;
  title?: unknown;
  body?: unknown;
  ticket_id?: unknown;
}

/** A decision or a lesson in the board's journal, optionally about a card. */
export async function createEntry(c: BoardCtx, input: NewEntryInput): Promise<BoardEntry> {
  const type = normalizeEntryType(input.type);
  const title = requiredString(input.title, "title");
  const ticketId = typeof input.ticket_id === "string" && input.ticket_id ? input.ticket_id : null;
  const entry = await c.data.write(async (w) => {
    const at = c.clock.now();
    const made: BoardEntry = {
      id: c.ids.next(),
      board_id: c.board.id,
      type,
      title,
      body: typeof input.body === "string" ? input.body : "",
      ticket_id: ticketId,
      created_by: c.actor.name,
      created_at: at,
      updated_at: at,
      struck_at: null
    };
    await w.entries.insert(made);
    await record(w, c, "board_entry_created", ticketId, { board_id: c.board.id, entry_id: made.id, type });
    return made;
  });
  c.changed(c.board.id);
  return entry;
}

/** Strikes a journal entry, or brings it back. */
export async function strikeEntry(c: BoardCtx, entryId: Id, input: { struck?: unknown }): Promise<BoardEntry> {
  const strike = Boolean(input.struck);
  const entry = await c.data.write(async (w) => {
    const before = await w.entries.get(entryId);
    if (!before) throw new OrbitError("board_entry_not_found");
    const at = c.clock.now();
    const after = await w.entries.update(entryId, { struck_at: strike ? (before.struck_at ?? at) : null, updated_at: at });
    await record(w, c, strike ? "board_entry_struck" : "board_entry_restored", before.ticket_id, { board_id: c.board.id, entry_id: before.id, type: before.type });
    return after;
  });
  c.changed(c.board.id);
  return entry;
}

/**
 * Deletes a struck journal entry for good. Only a person may: an agent strikes
 * an entry, which takes it out of agents' context and leaves the person to
 * decide. An entry still live is refused, so nothing goes in one step.
 */
export async function deleteEntry(c: BoardCtx, entryId: Id): Promise<{ ok: true; deleted_id: Id }> {
  if (isAgent(c.actor)) throw new OrbitError("forbidden", { message: "Deleting a journal entry is the person's call, not an agent's: strike it instead." });
  await c.data.write(async (w) => {
    const before = await w.entries.get(entryId);
    if (!before) throw new OrbitError("board_entry_not_found");
    if (!before.struck_at) throw new OrbitError("entry_not_struck", { message: "Strike the entry before you delete it." });
    await w.entries.remove(entryId);
    await record(w, c, "board_entry_deleted", before.ticket_id, { board_id: c.board.id, entry_id: before.id, type: before.type });
  });
  c.changed(c.board.id);
  return { ok: true, deleted_id: entryId };
}

/** A board's archived cards, most recently archived first. */
export async function archivedTickets(c: BoardCtx): Promise<TicketView[]> {
  return c.data.read(async (r) => {
    const [lanes, tickets] = await Promise.all([Lanes.of(r), r.tickets.list({ archived: true })]);
    return tickets
      .sort((a, b) => (b.archived_at ?? "").localeCompare(a.archived_at ?? ""))
      .map((ticket) => ticketView(ticket, lanes, c.board));
  });
}

export interface BoardListing {
  id: Id;
  slug: string;
  name: string;
  repo_url: string;
  default_branch: string;
  /** Where the board's data is, for the person's own app; never for an agent. */
  db_path?: string;
  last_active_at: string | null;
}

/** Every board, by name: a small list without opening any board. */
export async function listBoards(c: Ctx): Promise<{ boards: BoardListing[] }> {
  const agent = isAgent(c.actor);
  return {
    boards: (await c.store.boards.list()).map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      repo_url: row.repo_url,
      default_branch: row.default_branch,
      ...(agent ? {} : { db_path: row.db_path }),
      last_active_at: row.last_active_at
    }))
  };
}

export interface RemovedBoard {
  ok: true;
  deleted_board_id: Id;
  deleted_board_slug: string;
  deleted_files: boolean;
  /** What was deleted, for the person's own app; never for an agent. */
  artifacts?: { path: string; removed: true }[];
}

/**
 * Deletes a board once its slug is typed back. A copy is kept first where the
 * storage can make one. With `delete_files: false` the board leaves the list
 * and its data stays. Never an agent's, as with a replace: refused before
 * anything is read, whatever the transport (the JSON API, or a host's
 * in-process client).
 */
export async function deleteBoard(c: Ctx, board: RegisteredBoard, input: { confirm_slug?: unknown; delete_files?: unknown }): Promise<RemovedBoard> {
  if (isAgent(c.actor)) throw new OrbitError("forbidden", { message: "Deleting a board is the person's call, not an agent's: ask them to delete it in Orbit." });
  if (asText(input.confirm_slug ?? "").trim() !== board.slug) throw new OrbitError("board_slug_confirmation_required");
  const deleteFiles = input.delete_files !== false;
  // A board whose file is gone has nothing to copy, and deleting it is the way out.
  if (deleteFiles) await c.store.backups?.board(board.id, "pre-board-delete").catch((error: unknown) => {
    if (!(isOrbitError(error) && error.code === "board_file_missing")) throw error;
  });
  await c.store.backups?.directory("pre-board-delete");
  const { removed } = await c.store.boards.remove(board.id, { keepData: !deleteFiles });
  if (deleteFiles) await c.blobs.removeBoard(board.id);
  return { ok: true, deleted_board_id: board.id, deleted_board_slug: board.slug, deleted_files: deleteFiles, artifacts: removed.map((path) => ({ path, removed: true as const })) };
}
