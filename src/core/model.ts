/**
 * The records Orbit keeps, typed with the names the JSON API, the export
 * format (`.orbit.json`) and the database already use: one name per field
 * everywhere, snake_case, so nothing maps between layers.
 *
 * Each record is what storage holds, field for field, in the order answers list
 * them. Flags are 0 or 1 and JSON columns stay strings, because answers and
 * exports carry them that way. What the core derives for an answer (a card's
 * lane name, its comment count) is built from these and is not stored.
 *
 * This file has no logic but the one helper every adapter needs to turn a
 * stored event into the change it announces.
 */

/** A record's id: a UUID for anything Orbit made, any string an import brought. */
export type Id = string;

/** An instant as `Date.prototype.toISOString()` writes it (UTC, milliseconds). */
export type Timestamp = string;

/** A yes or no as storage and answers carry it. */
export type Flag = 0 | 1;

/** 0 to 4. People and agents read them as words: maybe, low, med, high, urgent. */
export type Priority = 0 | 1 | 2 | 3 | 4;

export type TicketType = "epic" | "feature" | "task" | "bug";

/** What a lane does in the agent flow. At most one lane per board holds each role. */
export type LaneRole = "ai_ready" | "in_progress" | "review" | "done";

/** A journal entry's kind. */
export type EntryType = "decision" | "lesson";

export type Verdict = "PASS" | "BLOCK" | "QUESTION";

/** A board's own record: what its settings hold. */
export interface Board {
  id: Id;
  slug: string;
  name: string;
  repo_url: string;
  default_branch: string;
  project_notes: string;
  agent_instructions: string;
  ai_enabled: Flag;
  created_at: Timestamp;
  updated_at: Timestamp;
  /**
   * The links people keep on the board (the quick menu's Related Links), in
   * their order; null while they were never changed, which the app shows as
   * its default list. Only a person changes them (`src/core/links.ts` says
   * what a list may hold).
   */
  links: BoardLink[] | null;
}

/** One of a board's links: a name and an http or https address. */
export interface BoardLink {
  id: string;
  name: string;
  url: string;
}

/**
 * A board as the list of boards shows it. `db_path` says where the adapter
 * keeps the board's data, for people to read (a file for SQLite); adapters
 * without files leave it empty. Nothing parses it.
 */
export interface RegisteredBoard {
  id: Id;
  slug: string;
  name: string;
  db_path: string;
  repo_url: string;
  default_branch: string;
  last_active_at: Timestamp | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

/** A lane. The code calls lanes states, as the API does. */
export interface State {
  id: Id;
  board_id: Id;
  name: string;
  position: number;
  is_default: Flag;
  role: LaneRole | null;
  created_at: Timestamp;
}

/** A card. The code calls cards tickets, as the API does. */
export interface Ticket {
  id: Id;
  board_id: Id;
  /** Unique on its board, assigned by storage when the card is made. */
  number: number;
  title: string;
  description: string;
  type: TicketType;
  /** An epic on the same board. */
  parent_ticket_id: Id | null;
  ai_plan: string;
  plan_artifact_path: string;
  implementation_summary: string;
  implementation_artifact_path: string;
  implementation_updates: string;
  /** A link to a Nebula file or folder, or ''. */
  nebula_url: string;
  state_id: Id;
  priority: Priority;
  /** The actor's name. */
  created_by: string;
  created_at: Timestamp;
  /** Every change to the card moves it, a sub-card's change moves its epic's too. */
  updated_at: Timestamp;
  archived_at: Timestamp | null;
}

export interface Label {
  id: Id;
  board_id: Id;
  /** Unique on its board. */
  name: string;
  color: string;
  created_at: Timestamp;
}

export interface TicketLabel {
  ticket_id: Id;
  label_id: Id;
}

/**
 * A comment on a card. `kind` is free text: Orbit writes human_comment,
 * agent_note, checkpoint and completion, and an import may bring others.
 */
export interface Comment {
  id: Id;
  ticket_id: Id;
  author: string;
  kind: string;
  body: string;
  /** 1: hidden from agents. Kept out of everything an agent can read or search. */
  omitted_for_ai: Flag;
  created_at: Timestamp;
}

/**
 * A link between two cards on one board. Orbit writes blocks, blocked_by and
 * relates_to; the JSON API stores any type it is sent.
 */
export interface Relation {
  id: Id;
  source_ticket_id: Id;
  target_ticket_id: Id;
  type: string;
  created_at: Timestamp;
}

/**
 * A link from a card on this board to a card on another board of the same
 * Orbit. It lives on the source card's board and names the target by board
 * and id; nothing on the target's board changes. Whether a cross-board blocker
 * still blocks is read from the target card when asked, so nothing has to
 * clean it up when that card is done.
 */
export interface CrossBoardRelation {
  id: Id;
  source_ticket_id: Id;
  target_board_id: Id;
  target_ticket_id: Id;
  type: "blocked_by" | "relates_to";
  created_at: Timestamp;
}

/** A journal entry: a decision or a lesson, optionally about a card. A struck entry stays, out of agents' context, until a person deletes it. */
export interface BoardEntry {
  id: Id;
  board_id: Id;
  type: EntryType;
  title: string;
  body: string;
  ticket_id: Id | null;
  created_by: string;
  created_at: Timestamp;
  updated_at: Timestamp;
  struck_at: Timestamp | null;
}

/** A reviewer's verdict on a card. The `_json` fields hold JSON arrays as text. */
export interface ReviewVerdict {
  id: Id;
  ticket_id: Id;
  verdict: Verdict;
  blocking_findings_json: string;
  optional_findings_json: string;
  evidence_commands_json: string;
  reviewer_profile: string;
  reviewer_session_id: string;
  reviewed_commit_sha: string;
  dispatch_run_id: string;
  supersedes_prior_review_id: Id | null;
  created_by: string;
  created_at: Timestamp;
}

/** An image on a card. Its bytes are in the BlobStore at `attachments/<stored_path>`. */
export interface Attachment {
  id: Id;
  ticket_id: Id;
  board_id: Id;
  original_name: string;
  /** Relative to the board's attachments, POSIX-style: tickets/<ticket id>/<attachment id>.png */
  stored_path: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  created_by: string;
  created_at: Timestamp;
}

/** What Orbit records as it changes a board. Imports may bring other types. */
export type EventType =
  | "board_created"
  | "board_updated"
  | "board_imported"
  | "board_entry_created"
  | "board_entry_struck"
  | "board_entry_restored"
  | "board_entry_deleted"
  | "state_created"
  | "state_updated"
  | "states_reordered"
  | "state_deleted"
  | "ticket_created"
  | "ticket_updated"
  | "state_changed"
  | "ticket_archived"
  | "ticket_restored"
  | "ticket_deleted"
  | "comment_created"
  | "comment_ai_omission_changed"
  | "relation_created"
  | "relation_deleted"
  | "attachment_created"
  | "attachment_deleted"
  | "review_verdict_created"
  | "agent_claimed"
  | "checkpoint_requested"
  | "agent_completed";

/**
 * One entry in a board's history. `body_json` is the event's data as JSON
 * text. Every write that changes a board appends at least one, and the live
 * stream, an agent's `changes` and the quick menu's sessions are read from
 * them.
 */
export interface OrbitEvent {
  id: Id;
  ticket_id: Id | null;
  /** The actor's name. */
  actor: string;
  type: EventType | (string & {});
  body_json: string;
  created_at: Timestamp;
}

/**
 * A committed change, as `BoardStore.watch()` and the live event stream
 * (`GET /api/events/stream`) announce it: the event, with its board and its
 * data parsed.
 */
export interface BoardChange {
  id: Id;
  type: OrbitEvent["type"];
  ticket_id: Id | null;
  board_id: Id;
  /** The actor's name. */
  actor: string;
  /** Who made it, by id and type: what tells two actors with one name apart. */
  actor_id: string;
  actor_type: "human" | "agent";
  /** The tab a person's write came from, when the web app sent one; a tab skips its own. */
  tab?: string;
  data: Record<string, unknown>;
  timestamp: Timestamp;
}

/** The keys every event's data carries about who made it, beside what the event itself says. */
export const WHO_KEYS: readonly string[] = ["actor_type", "actor_id", "tab"];

/**
 * Who made an event, by type and id, as `record()` writes them. An event
 * without them (from an older Orbit) reads as a person when it is by `local`
 * (Orbit's own owner), by the asker (matched by name, all an old event has),
 * or a person's comment, and as an agent otherwise, its name standing for its
 * id.
 */
export function eventWho(event: Pick<OrbitEvent, "actor" | "type">, data: Record<string, unknown>, asker?: { id: string; name: string }): { type: "human" | "agent"; id: string } {
  const isAsker = asker !== undefined && event.actor === asker.name;
  let type: "human" | "agent" = "agent";
  if (data.actor_type === "human" || data.actor_type === "agent") type = data.actor_type;
  else if (isAsker || event.actor === "local" || (event.type === "comment_created" && data.kind === "human_comment")) type = "human";
  const id = typeof data.actor_id === "string" && data.actor_id ? data.actor_id : isAsker ? asker.id : event.actor;
  return { type, id };
}

/** The change a stored event announces. Unreadable data announces as `{}`. */
export function changeOf(boardId: Id, event: OrbitEvent): BoardChange {
  const data = parseData(event.body_json);
  const who = eventWho(event, data);
  const change: BoardChange = {
    id: event.id,
    type: event.type,
    ticket_id: event.ticket_id,
    board_id: boardId,
    actor: event.actor,
    actor_id: who.id,
    actor_type: who.type,
    data,
    timestamp: event.created_at
  };
  if (typeof data.tab === "string" && data.tab) change.tab = data.tab;
  return change;
}

/** An event's data: its JSON body as an object, `{}` when it isn't one. */
export function parseData(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json || "{}");
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Who is acting. Orbit has no accounts: a person at the computer is `local`,
 * and an agent is named by `ORBIT_AGENT_NAME` or the `x-orbit-agent-name`
 * header. Hosts that add accounts resolve their own actor here.
 */
export interface Actor {
  id: string;
  name: string;
  type: "human" | "agent";
  role: string;
  permissions: string[];
  /** Board slugs the actor may open; ["*"] for all. */
  boards: string[];
}

/**
 * An agent's run of writes on one board, for the quick menu (`GET
 * /api/sessions`). Derived from events; never stored.
 */
export interface AgentSession {
  /** `<board id>:<agent>:<first event id>` */
  id: string;
  board: { id: Id; slug: string; name: string };
  agent: string;
  /** True when the agent never said its name. */
  unnamed: boolean;
  state: "waiting" | "working" | "finished";
  reason: "ask" | "review" | null;
  what: string;
  detail: string;
  card: { id: Id; number: number; title: string } | null;
  started_at: Timestamp;
  at: Timestamp;
  writes: number;
}
