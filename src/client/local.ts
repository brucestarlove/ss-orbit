/**
 * The in-process OrbitClient: every use case, acting as one actor, in this
 * process (the CLI, `orbit mcp` on a computer, the HTTP app's routes). Each
 * method finds its board the way the JSON API always has: a route naming a
 * board uses it; a record named by id is looked for on the hinted board
 * first, then on the others; a route that needs a board and gets no hint is
 * refused with `board_id_required`.
 */

import { checkpointTicket, claimNext, claimTicket, completeTicket, contextPack, dispatchPacket, readComments, readTicket } from "../core/agent.ts";
import { archivedTickets, boardManual, createBoard, createEntry, deleteBoard, deleteEntry, listBoards, strikeEntry, updateBoard } from "../core/boards.ts";
import { bootstrap } from "../core/bootstrap.ts";
import { addCapturedCard, getCaptureBoard, setCaptureBoard } from "../core/capture.ts";
import { boardFromHints, boardHolding, onBoard } from "../core/context.ts";
import type { BoardCtx, Ctx } from "../core/context.ts";
import { OrbitError } from "../core/errors.ts";
import { attachmentContent, createAttachment, deleteAttachment, listAttachments, readArtifact, writeArtifact } from "../core/files.ts";
import type { Id, RegisteredBoard } from "../core/model.ts";
import { createRelation, deleteRelation, ticketBlockers, ticketRelations } from "../core/relations.ts";
import { boardHoldingCrossLink, linkAcrossBoards, unlinkAcrossBoards } from "../core/cross-board.ts";
import { followForward, withMoves } from "../core/forwards.ts";
import { searchTickets } from "../core/search.ts";
import { searchAllBoards } from "../core/search-all.ts";
import { importAsNewBoard, importReplacing, exportBoard, refuseAgentReplace } from "../core/snapshots.ts";
import { createState, deleteState, reorderStates, updateState } from "../core/states.ts";
import { asText } from "../core/text.ts";
import { archiveTicket, createComment, createTicket, deleteTicket, restoreTicket, setCommentHidden, ticketHistory, updateTicket } from "../core/tickets.ts";
import { createVerdict, getVerdict, listVerdicts } from "../core/verdicts.ts";
import type { RepoSource, Session, Transport } from "../commands/index.ts";
import { objectUrl } from "./object-url.ts";
import type { Hint, HostServices, OrbitClient } from "./types.ts";

export interface LocalClientOptions {
  transport?: Transport;
  /** A command over HTTP to an Orbit others use. */
  shared?: boolean;
  /** The board the command session starts on (ORBIT_BOARD). */
  board?: string | null;
  /** Where the caller's orbit.json comes from. */
  repo?: RepoSource | null;
  /** Every board's committed changes, from any process. */
  watch: (boardId: Id, listener: Parameters<OrbitClient["changes"]>[1]) => () => void;
  /** What the computer can do: the version check, self-update. */
  host?: HostServices;
}


export function createLocalClient(c: Ctx, options: LocalClientOptions): OrbitClient {
  // The command language loads with the first command, so a host that never runs one (the browser edition) never loads it.
  const commands = (): Promise<typeof import("../commands/index.ts")> => import("../commands/index.ts");
  let session: Promise<Session> | null = null;
  const commandSession = (): Promise<Session> =>
    (session ??= commands().then(({ createSession }) => createSession(c, { transport: options.transport ?? "mcp", shared: options.shared ?? false, board: options.board ?? null, repo: options.repo ?? null })));

  const hinted = (hint: Hint | undefined): Promise<RegisteredBoard | null> => boardFromHints(c, hint?.board_id, hint?.board);

  /** The board a route needs: the hinted one, else `board_id_required`. */
  async function required(hint: Hint | undefined): Promise<BoardCtx> {
    const row = await hinted(hint);
    if (!row) throw new OrbitError("board_id_required");
    return onBoard(c, row);
  }

  /** The board a path names by id or slug, marked as used (the app opens it). */
  /** A board as the list has it, by id or slug, without opening its data. */
  async function listed(ident: string): Promise<RegisteredBoard> {
    const row = (await c.store.boards.get(ident)) ?? (await c.store.boards.bySlug(ident));
    if (!row) throw new OrbitError("board_not_found");
    return row;
  }

  async function named(ident: string, touch = true): Promise<BoardCtx> {
    const row = await listed(ident);
    if (touch) await c.store.boards.touch(row.id, c.clock.now());
    return onBoard(c, row);
  }

  const ticketBoard = async (id: Id, hint?: Hint): Promise<BoardCtx> => boardHolding(c, "ticket", id, await hinted(hint), "ticket_not_found");

  /** The hinted board, else the board holding `ticketId`, else `board_id_required`. */
  async function hintedOrHolding(hint: Hint, ticketId: unknown): Promise<BoardCtx> {
    const row = await hinted(hint);
    if (row) return onBoard(c, row);
    const id = asText(ticketId);
    if (id) return boardHolding(c, "ticket", id, null, "ticket_not_found");
    throw new OrbitError("board_id_required");
  }

  const hintOf = (input: Hint): Hint => ({ board: input.board ?? null, board_id: input.board_id ?? null });

  /** A card to read: itself, or, when it moved to another board, the card it is now (writes are refused in the core). */
  const reading = async (id: Id, hint?: Hint): Promise<{ bc: BoardCtx; id: Id; moved_from: Awaited<ReturnType<typeof followForward>>["moved_from"] }> => {
    const found = await followForward(c, await ticketBoard(id, hint), id);
    return { bc: found.bc, id: found.ticketId, moved_from: found.moved_from };
  };

  return {
    health: () => Promise.resolve({ ok: true }),
    async version(opts = {}) {
      const check = options.host?.version;
      if (!check) throw new OrbitError("not_found");
      return check({ force: Boolean(opts.refresh) });
    },
    update() {
      const started = options.host?.selfUpdate?.() ?? null;
      return started ? Promise.resolve(started) : Promise.reject(new OrbitError("not_found"));
    },
    bootstrap: (hint = {}) => bootstrap(c, { board_id: hint.board_id ?? null, board: hint.board ?? null }),
    // Agents' sessions are for the quick menu, opened after the board is up: they load then.
    sessions: async (opts = {}) => (await import("../core/sessions.ts")).listSessions(c, opts),
    command: async (input) => {
      const [s, { runCommand }] = await Promise.all([commandSession(), commands()]);
      if (input.transport) s.transport = input.transport;
      return runCommand(input, s);
    },
    search: async (hint, query) => searchTickets(await required(hint), query),
    searchAll: (query) => searchAllBoards(c, query),
    boards: {
      list: () => listBoards(c),
      create: (input) => createBoard(c, input),
      update: async (board, patch) => updateBoard(await named(board), patch),
      // Without opening its data: a board whose file is gone can still be deleted.
      remove: async (board, input) => deleteBoard(c, await listed(board), input),
      context: async (board, opts = {}) => boardManual(await named(board), { includeStruck: Boolean(opts.include_struck) }),
      archive: async (board) => {
        const bc = await named(board);
        return { tickets: await withMoves(bc, await archivedTickets(bc)) };
      },
      export: async (board, opts = {}) => exportBoard(await named(board), { includeAttachments: Boolean(opts.include_attachments) }),
      import: async (input) => {
        // First, so an agent asking to replace is told so before its board is looked up, whatever else it asks.
        refuseAgentReplace(c, input);
        if (input.create_new) return importAsNewBoard(c, input);
        return importReplacing(await required(hintOf(input)), input);
      }
    },
    states: {
      create: async (board, input) => createState(await named(board), input),
      update: async (id, patch, hint) => updateState(await boardHolding(c, "state", id, await hinted(hint), "state_not_found"), id, patch),
      reorder: async (board, input) => reorderStates(await named(board), input),
      remove: async (id, hint) => deleteState(await boardHolding(c, "state", id, await hinted(hint), "state_not_found"), id)
    },
    tickets: {
      create: async (input) => createTicket(await required(hintOf(input)), input),
      lookup: async (hint, by) => {
        const lookup: { number?: unknown; title?: unknown } = {};
        if (by.number !== undefined && by.number !== null) lookup.number = by.number;
        if (by.title !== undefined && by.title !== null) lookup.title = by.title;
        const board = await required(hint);
        const found = await readTicket(board, lookup);
        const now = await followForward(c, board, found.ticket.id);
        return now.moved_from ? readTicket(now.bc, { ticket_id: now.ticketId }) : found;
      },
      read: async (id, hint) => {
        const r = await reading(id, hint);
        return readTicket(r.bc, { ticket_id: r.id });
      },
      update: async (id, patch, hint) => updateTicket(await ticketBoard(id, hint), id, patch),
      archive: async (id, hint) => archiveTicket(await ticketBoard(id, hint), id),
      restore: async (id, hint) => restoreTicket(await ticketBoard(id, hint), id),
      remove: async (id, hint) => deleteTicket(await ticketBoard(id, hint), id),
      context: async (id, opts = {}, hint) => {
        const r = await reading(id, hint);
        const pack = await contextPack(r.bc, r.id, opts);
        return r.moved_from ? { ...pack, moved_from: r.moved_from } : pack;
      },
      contextFull: async (id, opts = {}, hint) => {
        const r = await reading(id, hint);
        return contextPack(r.bc, r.id, opts, true);
      },
      dispatchPacket: async (id, opts = {}, hint) => {
        const r = await reading(id, hint);
        return dispatchPacket(r.bc, r.id, opts);
      },
      history: async (id, hint) => {
        const r = await reading(id, hint);
        return ticketHistory(r.bc, r.id);
      },
      relations: async (id, hint) => {
        const r = await reading(id, hint);
        return ticketRelations(r.bc, r.id);
      },
      blockers: async (id, hint) => {
        const r = await reading(id, hint);
        return ticketBlockers(r.bc, r.id);
      },
      // Moving a card to another board: what it would do, then the move.
      // The move loads when first used: the browser edition's first load doesn't carry it.
      movePlan: async (id, board, hint) => (await import("../core/move.ts")).movePlan(await ticketBoard(id, hint), id, board),
      move: async (id, input, hint) => (await import("../core/move.ts")).moveTicket(await ticketBoard(id, hint), id, input)
    },
    comments: {
      list: async (ticketId, hint) => {
        const r = await reading(ticketId, hint);
        return readComments(r.bc, { ticket_id: r.id });
      },
      create: async (ticketId, input, hint) => createComment(await ticketBoard(ticketId, hint), ticketId, input),
      update: async (ticketId, commentId, patch, hint) => setCommentHidden(await ticketBoard(ticketId, hint), ticketId, commentId, patch)
    },
    attachments: {
      list: async (ticketId, hint) => {
        const r = await reading(ticketId, hint);
        return listAttachments(r.bc, r.id);
      },
      create: async (ticketId, bytes, meta, hint) => createAttachment(await ticketBoard(ticketId, hint), ticketId, { bytes, mime_type: meta.mime_type, original_name: meta.original_name }),
      content: async (ticketId, attachmentId, hint) => {
        const r = await reading(ticketId, hint);
        return attachmentContent(r.bc, r.id, attachmentId);
      },
      url: async (ticketId, attachmentId, hint) => {
        const r = await reading(ticketId, hint);
        const file = await attachmentContent(r.bc, r.id, attachmentId);
        return objectUrl(file.bytes, file.mime_type);
      },
      remove: async (ticketId, attachmentId, hint) => deleteAttachment(await ticketBoard(ticketId, hint), ticketId, attachmentId)
    },
    artifacts: {
      read: async (ticketId, path, hint) => {
        const r = await reading(ticketId, hint);
        return readArtifact(r.bc, r.id, path);
      },
      write: async (ticketId, input, hint) => writeArtifact(await ticketBoard(ticketId, hint), ticketId, input)
    },
    verdicts: {
      list: async (ticketId, opts = {}, hint) => {
        const r = await reading(ticketId, hint);
        return { review_verdicts: await listVerdicts(r.bc, r.id, opts) };
      },
      create: async (ticketId, input, hint) => createVerdict(await ticketBoard(ticketId, hint), ticketId, input),
      get: async (id, hint) => getVerdict(await required(hint), id)
    },
    entries: {
      create: async (board, input) => createEntry(await named(board), input),
      update: async (id, patch, hint) => strikeEntry(await boardHolding(c, "entry", id, await hinted(hint), "board_entry_not_found"), id, patch),
      remove: async (id, hint) => deleteEntry(await boardHolding(c, "entry", id, await hinted(hint), "board_entry_not_found"), id)
    },
    relations: {
      create: async (input) => {
        const from = await hintedOrHolding(hintOf(input), input.source_ticket_id);
        const other = typeof input.target_board === "string" && input.target_board ? await listed(input.target_board) : null;
        if (!other || other.id === from.board.id) return createRelation(from, input);
        return linkAcrossBoards(c, from, asText(input.source_ticket_id), await onBoard(c, other), asText(input.target_ticket_id), input.type);
      },
      remove: async (id, hint) => {
        const board = await hinted(hint);
        // A link on one board, else one across boards (each lives on one board).
        const holder = (await c.store.locate("relation", id, board?.id)) ?? null;
        if (holder) return deleteRelation(await onBoard(c, holder), id);
        const crossHolder = await boardHoldingCrossLink(c, id, board);
        if (!crossHolder) throw new OrbitError("relation_not_found");
        return unlinkAcrossBoards(await onBoard(c, crossHolder), id);
      }
    },
    capture: {
      get: () => getCaptureBoard(c),
      set: (board) => setCaptureBoard(c, board),
      add: (input) => addCapturedCard(c, input)
    },
    // Loaded on first use: no screen reads them yet, and the browser edition's first load stays as it was.
    notifications: {
      list: async (input) => (await import("../core/notifications.ts")).listNotifications(c, input),
      seen: async (input) => (await import("../core/notifications.ts")).markNotificationsSeen(c, input)
    },
    agent: {
      claimNext: async (hint, filters = {}) => claimNext(await required(hint), filters),
      claim: async (input) => claimTicket(await hintedOrHolding(hintOf(input), input.ticket_id), input),
      checkpoint: async (input) => checkpointTicket(await hintedOrHolding(hintOf(input), input.ticket_id), input),
      complete: async (input) => completeTicket(await hintedOrHolding(hintOf(input), input.ticket_id), input)
    },
    changes: (boardId, listener, opts = {}) => {
      opts.onState?.("live");
      return options.watch(boardId, listener);
    }
  };
}
