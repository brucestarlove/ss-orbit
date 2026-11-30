/**
 * One client for every Orbit: `OrbitClient`. `orbit.client(actor)` calls the
 * core in this process (the CLI, `orbit mcp` on a computer); `createHttpClient`
 * calls an Orbit over `fetch` (remote agents, the web app, the Suite). Its
 * methods mirror the JSON API, one route to one method, and each answer is
 * that route's answer.
 */

import type { ClaimAnswer, CompleteInput, ContextOptions, ContextPack, Lookup, ReadTicket } from "../core/agent.ts";
import type { BoardListing, BoardManual, BoardUpdate, NewBoardInput, NewEntryInput, RemovedBoard } from "../core/boards.ts";
import type { Bootstrap } from "../core/bootstrap.ts";
import type { CaptureAnswer, CaptureInput, CapturedCard } from "../core/capture.ts";
import type { NotificationsInput, SeenAnswer, SeenInput } from "../core/notifications.ts";
import type { SharedNotificationList } from "../core/shared.ts";
import type { CrossBoardRelationAnswer } from "../core/cross-board.ts";
import type { AttachmentView, StoredArtifact } from "../core/files.ts";
import type { AgentSession, Board, BoardChange, BoardEntry, Comment, Id, Relation, State } from "../core/model.ts";
import type { TicketBlockers, TicketRelations } from "../core/relations.ts";
import type { SearchAnswer, SearchInput } from "../core/search.ts";
import type { SearchAllAnswer, SearchAllInput } from "../core/search-all.ts";
import type { ImportInput, ImportResult } from "../core/snapshots.ts";
import type { HistoryEntry, NewTicketInput, TicketUpdate } from "../core/tickets.ts";
import type { MovedFrom, MovedTo } from "../core/forwards.ts";
import type { MoveAnswer, MoveInput, MovePlan } from "../core/move.ts";
import type { NewVerdictInput, VerdictView } from "../core/verdicts.ts";
import type { TicketView } from "../core/views.ts";

/** A command line, as `POST /api/cmd` takes it. */
export interface CommandInput {
  /** The line: `view`, `take #12`, `finish #12`. */
  command?: string;
  /** The words, already split (a shell's argv), instead of `command`. */
  argv?: string[];
  /** Long text: a summary, note, description or question. */
  text?: string;
  /** Answer with JSON data instead of text. */
  json?: boolean;
  /** Refuse anything that changes the board (the `orbit_read` tool). */
  readOnly?: boolean;
  /** How the answer's hints are written: `orbit view` in a shell, `view` elsewhere. */
  transport?: "cli" | "mcp" | "http";
}

/** What a command answers: `ok` false means the line was refused, and `text` says how to put it right. */
export interface CommandReply {
  ok: boolean;
  text: string;
  /** The board the session has chosen, if any. */
  board: string | null;
  kind: "read" | "write";
  data?: unknown;
}

export interface VersionInfo {
  current: string;
  deployMode: string;
  selfUpdate: boolean;
  repoUrl: string;
  changesUrl: string;
  enabled: boolean;
  latest: string | null;
  updateAvailable: boolean;
  error: string | null;
  checkedAt: string | null;
}

/**
 * What the computer Orbit runs on can do for the app open on it. A host
 * without one (the browser edition) leaves it out, and its route answers 404.
 */
export interface HostServices {
  version?: (options: { force: boolean }) => Promise<VersionInfo>;
  /** Starts a self-update, or null when the operator didn't turn it on (the route answers 404). */
  selfUpdate?: () => Record<string, unknown> | null;
  /** Opens a folder picker on this computer; `unsupported` when it has none. */
  pickFolder?: () => Promise<Record<string, unknown> & { unsupported?: boolean }>;
}

/** The state of a live stream of changes, for a notice when it drops. */
export type StreamState = "connecting" | "live" | "down";

export interface ChangesOptions {
  /** Told each time the stream's state changes. In process, it is live at once and stays so. */
  onState?: (state: StreamState) => void;
  /**
   * The id of the last change already heard: where the changes are replayed
   * (a server's stream), what came after it arrives first. Ignored elsewhere.
   */
  after?: string | null;
}

/**
 * An image's address for an `<img>`: a route of the server, or an object URL
 * where the bytes come from no server (the browser edition). Call `release()`
 * when the image is no longer shown, so an object URL's bytes can go.
 */
export interface ImageUrl {
  url: string;
  release(): void;
}

/** Where to look first for a record named by id (a board's id or slug); a hint naming no board is refused with `board_not_found`. */
export interface Hint {
  board?: string | null;
  board_id?: Id | null;
}

export interface OrbitClient {
  health(): Promise<{ ok: true }>;
  /** This Orbit's version, and whether a newer one is out (`refresh` checks again now). Refused with `not_found` where the host has no version check. */
  version(options?: { refresh?: boolean }): Promise<VersionInfo>;
  /** Starts updating the computer's Orbit. Refused with `not_found` where self-update is off (always in the browser). */
  update(): Promise<Record<string, unknown>>;
  bootstrap(options?: Hint): Promise<Bootstrap>;
  sessions(options?: { since?: unknown }): Promise<{ since: string; sessions: AgentSession[] }>;
  command(input: CommandInput): Promise<CommandReply>;
  search(board: Hint, query: SearchInput): Promise<SearchAnswer>;
  /** Every board's matches for a person, grouped by board with the board in view first. Refused for an agent with `all_boards_search_for_people_only`. */
  searchAll(query: SearchAllInput): Promise<SearchAllAnswer>;
  boards: {
    list(): Promise<{ boards: BoardListing[] }>;
    create(input: NewBoardInput): Promise<Board>;
    update(board: string, patch: BoardUpdate): Promise<Board>;
    remove(board: string, input: { confirm_slug?: unknown; delete_files?: unknown }): Promise<RemovedBoard>;
    context(board: string, options?: { include_struck?: boolean }): Promise<BoardManual>;
    /** The board's archived cards; a card that moved to another board says where (`moved_to`). */
    archive(board: string): Promise<{ tickets: (TicketView & { moved_to?: MovedTo })[] }>;
    export(board: string, options?: { include_attachments?: boolean }): Promise<Record<string, unknown>>;
    import(input: ImportInput & Hint): Promise<ImportResult>;
  };
  states: {
    create(board: string, input: { name?: unknown; role?: unknown; before?: unknown; after?: unknown }): Promise<State>;
    update(id: Id, patch: { name?: string; is_default?: boolean; role?: string | null }, hint?: Hint): Promise<State>;
    reorder(board: string, input: { state_ids?: unknown }): Promise<State[]>;
    remove(id: Id, hint?: Hint): Promise<{ ok: true; deleted_state_id: Id }>;
  };
  tickets: {
    create(input: NewTicketInput & Hint): Promise<TicketView>;
    lookup(board: Hint, by: { number?: unknown; title?: unknown }): Promise<ReadTicket>;
    read(id: Id, hint?: Hint): Promise<ReadTicket>;
    update(id: Id, patch: TicketUpdate, hint?: Hint): Promise<TicketView>;
    archive(id: Id, hint?: Hint): Promise<TicketView>;
    restore(id: Id, hint?: Hint): Promise<TicketView>;
    remove(id: Id, hint?: Hint): Promise<{ ok: true; deleted_id: Id }>;
    /** A card that moved to another board answers as the card it is now, with `moved_from` saying where it was. */
    context(id: Id, options?: ContextOptions, hint?: Hint): Promise<ContextPack & { moved_from?: MovedFrom }>;
    contextFull(id: Id, options?: ContextOptions, hint?: Hint): Promise<ContextPack>;
    dispatchPacket(id: Id, options?: ContextOptions, hint?: Hint): Promise<Record<string, unknown>>;
    history(id: Id, hint?: Hint): Promise<HistoryEntry[]>;
    relations(id: Id, hint?: Hint): Promise<TicketRelations>;
    blockers(id: Id, hint?: Hint): Promise<TicketBlockers>;
    /** Where a card would go on another board (by id or slug): its lanes, and the lane it would take. */
    movePlan(id: Id, board: string, hint?: Hint): Promise<MovePlan>;
    /** Moves a card (an epic with its sub-cards) to another board; the old reference forwards to it. */
    move(id: Id, input: MoveInput, hint?: Hint): Promise<MoveAnswer>;
  };
  comments: {
    list(ticketId: Id, hint?: Hint): Promise<{ ticket_id: Id; comments: Comment[] }>;
    create(ticketId: Id, input: { body?: unknown; author?: unknown; kind?: unknown }, hint?: Hint): Promise<Comment>;
    update(ticketId: Id, commentId: Id, patch: { omitted_for_ai?: unknown }, hint?: Hint): Promise<Comment>;
  };
  attachments: {
    list(ticketId: Id, hint?: Hint): Promise<{ attachments: AttachmentView[] }>;
    create(ticketId: Id, bytes: Uint8Array, meta: { mime_type: string; original_name?: string }, hint?: Hint): Promise<AttachmentView>;
    /** Its bytes; a type Orbit won't show comes as `application/octet-stream`, with `download_only` set. */
    content(ticketId: Id, attachmentId: Id, hint?: Hint): Promise<{ bytes: Uint8Array; mime_type: string; download_only: boolean; original_name: string }>;
    /** An address to show the image at (see ImageUrl). */
    url(ticketId: Id, attachmentId: Id, hint?: Hint): Promise<ImageUrl>;
    remove(ticketId: Id, attachmentId: Id, hint?: Hint): Promise<{ ok: true; deleted_id: Id }>;
  };
  artifacts: {
    read(ticketId: Id, path: string, hint?: Hint): Promise<StoredArtifact & { content: string }>;
    write(ticketId: Id, input: { filename?: unknown; path?: unknown; content?: unknown }, hint?: Hint): Promise<StoredArtifact>;
  };
  verdicts: {
    list(ticketId: Id, options?: { limit?: unknown }, hint?: Hint): Promise<{ review_verdicts: VerdictView[] }>;
    create(ticketId: Id, input: NewVerdictInput, hint?: Hint): Promise<VerdictView>;
    get(id: Id, board: Hint): Promise<VerdictView>;
  };
  entries: {
    create(board: string, input: NewEntryInput): Promise<BoardEntry>;
    update(id: Id, patch: { struck?: unknown }, hint?: Hint): Promise<BoardEntry>;
    /** Deletes a struck entry: a person's call (`forbidden` for an agent, `entry_not_struck` for a live one). */
    remove(id: Id, hint?: Hint): Promise<{ ok: true; deleted_id: Id }>;
  };
  relations: {
    /** With `target_board` naming another board (slug or id), a link across boards, made on the waiting card's board. */
    create(input: { source_ticket_id?: unknown; target_ticket_id?: unknown; type?: unknown; target_board?: unknown } & Hint): Promise<Relation | CrossBoardRelationAnswer>;
    remove(id: Id, hint?: Hint): Promise<{ ok: true }>;
  };
  capture: {
    /** The capture board, or none (unset, or its board is gone). */
    get(): Promise<CaptureAnswer>;
    /** Chooses it (a board's id or slug), or none with `null`. A person's call: `capture_board_person_only` for an agent. */
    set(board: string | null): Promise<CaptureAnswer>;
    /** Adds a card to the board named, else the capture board (`capture_board_not_set` when there is none). */
    add(input: CaptureInput): Promise<CapturedCard>;
  };
  notifications: {
    /** What others did on every board, newest first, in the Suite's shape. A person's call: `notifications_for_people_only` for an agent. `base` is read in process only; over HTTP the server's own page address is used. */
    list(input?: NotificationsInput): Promise<SharedNotificationList>;
    /** Marks everything up to a list's `cursor` as seen; the position never moves back (`invalid_notification_cursor` for a cursor that isn't one). */
    seen(input: SeenInput): Promise<SeenAnswer>;
  };
  agent: {
    claimNext(board: Hint, filters?: { type?: unknown; include_epics?: unknown }): Promise<ClaimAnswer>;
    claim(input: Lookup & { force?: unknown } & Hint): Promise<ClaimAnswer>;
    checkpoint(input: { ticket_id?: unknown; message?: unknown } & Hint): Promise<ContextPack>;
    complete(input: CompleteInput & Hint): Promise<ContextPack>;
  };
  /**
   * A board's committed changes, from any writer: watch() in process, the
   * event stream over HTTP (which reconnects by itself, resuming after the
   * last change heard). Returns the function that stops.
   */
  changes(board: Id, listener: (change: BoardChange) => void, options?: ChangesOptions): () => void;
}
