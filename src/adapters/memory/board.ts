/**
 * One board's records in memory, and the reader and writer over them. The
 * tables are arrays in the order records were written, so "then by when it
 * was written" is array order, and every sort here is stable.
 */

import { OrbitError } from "../../core/errors.ts";
import type {
  Attachment,
  Board,
  BoardEntry,
  Comment,
  CrossBoardRelation,
  Id,
  Label,
  OrbitEvent,
  Relation,
  ReviewVerdict,
  State,
  Ticket,
  TicketLabel
} from "../../core/model.ts";
import type { BoardReader, BoardWriter, SearchDocument, TicketFilter } from "../../store/types.ts";
import { matches } from "./search.ts";

export interface Tables {
  board: Board | null;
  states: State[];
  labels: Label[];
  tickets: Ticket[];
  ticketLabels: TicketLabel[];
  comments: Comment[];
  relations: Relation[];
  crossBoardRelations: CrossBoardRelation[];
  entries: BoardEntry[];
  verdicts: ReviewVerdict[];
  attachments: Attachment[];
  events: OrbitEvent[];
  search: Map<Id, SearchDocument>;
}

export function emptyTables(): Tables {
  return {
    board: null,
    states: [],
    labels: [],
    tickets: [],
    ticketLabels: [],
    comments: [],
    relations: [],
    crossBoardRelations: [],
    entries: [],
    verdicts: [],
    attachments: [],
    events: [],
    search: new Map()
  };
}

/** What a writer reports to its store: the board's record changed, events appended. */
export interface WriteLog {
  events: OrbitEvent[];
}

/** Checks a writer makes against the rest of the data: another board's slug. */
export interface WriteChecks {
  slugTaken(slug: string): boolean;
}

/**
 * Every call gives other callers a turn first, as a real database's I/O does,
 * so the conformance cases see the interleavings an adapter has to survive.
 */
const yieldTurn = (): Promise<void> => Promise.resolve();

const copy = <T extends object>(record: T): T => ({ ...record });

/**
 * The board's record as handed out: its links copied too, since they're the
 * one field that isn't flat, and a record stored before boards had links
 * reads as never changed.
 */
export const copyBoard = (board: Board): Board => ({ ...board, links: board.links?.map((link) => ({ ...link })) ?? null });

/** Sets the fields a patch names; a field given as undefined is not named. */
function apply<T extends object>(record: T, patch: Partial<T>): void {
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) Object.assign(record, { [key]: value });
  }
}
const copies = <T extends object>(records: readonly T[]): T[] => records.map(copy);

/** Code-point order, as SQLite compares text. */
export function byCodePoint(a: string, b: string): number {
  let at = 0;
  while (at < a.length && at < b.length) {
    const left = a.codePointAt(at) ?? 0;
    const right = b.codePointAt(at) ?? 0;
    if (left !== right) return left - right;
    at += left > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}

const byCreated = <T extends { created_at: string }>(records: readonly T[]): T[] =>
  [...records].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));

const asciiLower = (text: string): string => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

function find<T extends { id: Id }>(records: readonly T[], id: Id): T | undefined {
  return records.find((record) => record.id === id);
}

function filterTickets(tickets: readonly Ticket[], filter: TicketFilter): Ticket[] {
  const ids = filter.ids ? new Set(filter.ids) : null;
  return tickets
    .filter((ticket) =>
      (filter.archived === undefined || (ticket.archived_at !== null) === filter.archived) &&
      (filter.parent === undefined || ticket.parent_ticket_id === filter.parent) &&
      (filter.state === undefined || ticket.state_id === filter.state) &&
      (ids === null || ids.has(ticket.id))
    )
    .sort((a, b) => a.number - b.number);
}

/** A reader over `tables()`: committed tables for a read, the draft for a write. */
export function reader(tables: () => Tables, ready: () => Promise<void> = yieldTurn): BoardReader {
  const t = async (): Promise<Tables> => {
    await ready();
    return tables();
  };
  return {
    board: {
      async get() {
        const { board } = await t();
        if (!board) throw new OrbitError("board_not_found");
        return copyBoard(board);
      }
    },
    states: {
      async list() {
        return copies([...(await t()).states].sort((a, b) => a.position - b.position));
      },
      async get(id) {
        const state = find((await t()).states, id);
        return state ? copy(state) : null;
      }
    },
    labels: {
      async list() {
        return copies([...(await t()).labels].sort((a, b) => byCodePoint(a.name, b.name)));
      }
    },
    tickets: {
      async get(id) {
        const ticket = find((await t()).tickets, id);
        return ticket ? copy(ticket) : null;
      },
      async byNumber(number) {
        const ticket = (await t()).tickets.find((candidate) => candidate.number === number);
        return ticket ? copy(ticket) : null;
      },
      async byTitle(title) {
        const wanted = asciiLower(title);
        const found = (await t()).tickets
          .filter((ticket) => asciiLower(ticket.title) === wanted)
          .sort((a, b) => Number(a.archived_at !== null) - Number(b.archived_at !== null) || b.number - a.number)[0];
        return found ? copy(found) : null;
      },
      async list(filter = {}) {
        return copies(filterTickets((await t()).tickets, filter));
      },
      async lastNumber() {
        return (await t()).tickets.reduce((top, ticket) => Math.max(top, ticket.number), 0);
      }
    },
    ticketLabels: {
      async list(ticketIds) {
        const { ticketLabels } = await t();
        const wanted = ticketIds ? new Set(ticketIds) : null;
        return copies(ticketLabels.filter((link) => wanted === null || wanted.has(link.ticket_id)));
      }
    },
    comments: {
      async get(id) {
        const comment = find((await t()).comments, id);
        return comment ? copy(comment) : null;
      },
      async list(ticketId) {
        const all = (await t()).comments;
        return copies(byCreated(ticketId === undefined ? all : all.filter((comment) => comment.ticket_id === ticketId)));
      },
      async countByTicket(options = {}) {
        const counts = new Map<Id, number>();
        for (const comment of (await t()).comments) {
          if (options.forAgents && comment.omitted_for_ai === 1) continue;
          if (options.exceptBody !== undefined && comment.body === options.exceptBody) continue;
          counts.set(comment.ticket_id, (counts.get(comment.ticket_id) ?? 0) + 1);
        }
        return [...counts].map(([ticket_id, count]) => ({ ticket_id, count }));
      }
    },
    relations: {
      async get(id) {
        const relation = find((await t()).relations, id);
        return relation ? copy(relation) : null;
      },
      async list(ticketId) {
        const all = (await t()).relations;
        return copies(byCreated(ticketId === undefined ? all : all.filter((r) => r.source_ticket_id === ticketId || r.target_ticket_id === ticketId)));
      }
    },
    crossBoardRelations: {
      async list(ticketId) {
        const all = (await t()).crossBoardRelations;
        return copies(byCreated(ticketId === undefined ? all : all.filter((r) => r.source_ticket_id === ticketId)));
      }
    },
    entries: {
      async get(id) {
        const entry = find((await t()).entries, id);
        return entry ? copy(entry) : null;
      },
      async list() {
        return copies(byCreated((await t()).entries));
      }
    },
    verdicts: {
      async get(id) {
        const verdict = find((await t()).verdicts, id);
        return verdict ? copy(verdict) : null;
      },
      async list(ticketId) {
        const all = (await t()).verdicts;
        return copies(byCreated(ticketId === undefined ? all : all.filter((v) => v.ticket_id === ticketId)));
      }
    },
    attachments: {
      async get(id) {
        const attachment = find((await t()).attachments, id);
        return attachment ? copy(attachment) : null;
      },
      async list(ticketId) {
        const all = (await t()).attachments;
        return copies(byCreated(ticketId === undefined ? all : all.filter((a) => a.ticket_id === ticketId)));
      }
    },
    events: {
      async list(filter = {}) {
        const types = filter.types ? new Set(filter.types) : null;
        return copies(
          byCreated(
            (await t()).events.filter((event) =>
              (filter.ticketId === undefined || event.ticket_id === filter.ticketId) &&
              (types === null || types.has(event.type)) &&
              (filter.since === undefined || event.created_at >= filter.since)
            )
          )
        );
      },
      async latest(ticketIds, types) {
        const wanted = new Set(ticketIds);
        const kinds = new Set(types);
        const newest = new Map<Id, OrbitEvent>();
        for (const event of byCreated((await t()).events)) {
          if (event.ticket_id !== null && wanted.has(event.ticket_id) && kinds.has(event.type)) newest.set(event.ticket_id, event);
        }
        return copies([...newest.values()]);
      },
      async after(id, limit) {
        const { events } = await t();
        const at = events.findIndex((event) => event.id === id);
        return at < 0 ? [] : copies(events.slice(at + 1, at + 1 + limit));
      },
      async last() {
        const { events } = await t();
        const event = events[events.length - 1];
        return event ? copy(event) : null;
      }
    },
    search: {
      async query(text, options) {
        const { search, tickets } = await t();
        const open = filterTickets(tickets, { archived: false });
        return open
          .filter((ticket) => {
            const document = search.get(ticket.id);
            return document !== undefined && matches(document, text);
          })
          .slice(0, options.limit)
          .map((ticket) => ({ ticket_id: ticket.id, rank: 0 }));
      }
    }
  };
}

/**
 * A writer over a draft. Every check the port names is made here, in the
 * order the port lists them, so a write that breaks one throws before it
 * changes anything.
 */
export function writer(boardId: Id, draft: Tables, log: WriteLog, checks: WriteChecks, guard: () => Promise<void>): BoardWriter {
  const read = reader(() => draft, guard);

  const fresh = <T extends { id: Id }>(records: readonly T[], record: T): void => {
    if (find(records, record.id)) throw new OrbitError("duplicate_id");
  };
  const onBoard = (id: Id): void => {
    if (id !== boardId) throw new OrbitError("invalid_reference");
  };
  const ticketHere = (id: Id | null): void => {
    if (id !== null && !find(draft.tickets, id)) throw new OrbitError("invalid_reference");
  };
  const stateHere = (id: Id): void => {
    if (!find(draft.states, id)) throw new OrbitError("invalid_reference");
  };
  const setBoard = (board: Board): void => {
    onBoard(board.id);
    if (checks.slugTaken(board.slug)) throw new OrbitError("board_slug_taken");
    draft.board = copyBoard(board);
  };
  function mustFind<T extends { id: Id }>(records: readonly T[], id: Id, code: ConstructorParameters<typeof OrbitError>[0]): T {
    const record = find(records, id);
    if (!record) throw new OrbitError(code);
    return record;
  }
  function removeTicket(id: Id): void {
    mustFind(draft.tickets, id, "ticket_not_found");
    const doomedVerdicts = new Set(draft.verdicts.filter((verdict) => verdict.ticket_id === id).map((verdict) => verdict.id));
    draft.tickets = draft.tickets.filter((ticket) => ticket.id !== id);
    draft.comments = draft.comments.filter((comment) => comment.ticket_id !== id);
    draft.ticketLabels = draft.ticketLabels.filter((link) => link.ticket_id !== id);
    draft.relations = draft.relations.filter((relation) => relation.source_ticket_id !== id && relation.target_ticket_id !== id);
    draft.crossBoardRelations = draft.crossBoardRelations.filter((relation) => relation.source_ticket_id !== id);
    draft.verdicts = draft.verdicts
      .filter((verdict) => !doomedVerdicts.has(verdict.id))
      .map((verdict) => (verdict.supersedes_prior_review_id !== null && doomedVerdicts.has(verdict.supersedes_prior_review_id) ? { ...verdict, supersedes_prior_review_id: null } : verdict));
    draft.attachments = draft.attachments.filter((attachment) => attachment.ticket_id !== id);
    draft.events = draft.events.map((event) => (event.ticket_id === id ? { ...event, ticket_id: null } : event));
    draft.entries = draft.entries.map((entry) => (entry.ticket_id === id ? { ...entry, ticket_id: null } : entry));
    draft.search.delete(id);
  }

  return {
    async clear() {
      await guard();
      Object.assign(draft, emptyTables());
    },
    board: {
      ...read.board,
      async set(board) {
        await guard();
        setBoard(board);
      },
      async update(patch) {
        await guard();
        if (!draft.board) throw new OrbitError("board_not_found");
        const next = copyBoard(draft.board);
        apply(next, patch);
        setBoard(next);
        return copyBoard(draft.board);
      }
    },
    states: {
      ...read.states,
      async insert(state) {
        await guard();
        fresh(draft.states, state);
        onBoard(state.board_id);
        if (draft.states.some((other) => other.name === state.name)) throw new OrbitError("state_name_taken");
        draft.states.push(copy(state));
      },
      async update(id, patch) {
        await guard();
        const state = mustFind(draft.states, id, "state_not_found");
        if (patch.name !== undefined && draft.states.some((other) => other.id !== id && other.name === patch.name)) throw new OrbitError("state_name_taken");
        apply(state, patch);
        return copy(state);
      },
      async remove(id) {
        await guard();
        mustFind(draft.states, id, "state_not_found");
        if (draft.tickets.some((ticket) => ticket.state_id === id)) throw new OrbitError("state_has_tickets");
        draft.states = draft.states.filter((state) => state.id !== id);
      }
    },
    labels: {
      ...read.labels,
      async insert(label) {
        await guard();
        fresh(draft.labels, label);
        onBoard(label.board_id);
        if (draft.labels.some((other) => other.name === label.name)) throw new OrbitError("label_name_taken");
        draft.labels.push(copy(label));
      }
    },
    tickets: {
      ...read.tickets,
      async create(ticket) {
        await guard();
        const number = draft.tickets.reduce((top, other) => Math.max(top, other.number), 0) + 1;
        const made: Ticket = { ...ticket, number };
        fresh(draft.tickets, made);
        onBoard(made.board_id);
        stateHere(made.state_id);
        draft.tickets.push(made);
        return copy(made);
      },
      async insert(ticket) {
        await guard();
        fresh(draft.tickets, ticket);
        onBoard(ticket.board_id);
        stateHere(ticket.state_id);
        if (draft.tickets.some((other) => other.number === ticket.number)) throw new OrbitError("ticket_number_taken");
        draft.tickets.push(copy(ticket));
      },
      async update(id, patch) {
        await guard();
        const ticket = mustFind(draft.tickets, id, "ticket_not_found");
        if (patch.state_id !== undefined) stateHere(patch.state_id);
        apply(ticket, patch);
        return copy(ticket);
      },
      async remove(id) {
        await guard();
        removeTicket(id);
      }
    },
    ticketLabels: {
      ...read.ticketLabels,
      async set(ticketId, labelIds) {
        await guard();
        ticketHere(ticketId);
        for (const labelId of labelIds) if (!find(draft.labels, labelId)) throw new OrbitError("invalid_reference");
        draft.ticketLabels = draft.ticketLabels.filter((link) => link.ticket_id !== ticketId);
        for (const labelId of new Set(labelIds)) draft.ticketLabels.push({ ticket_id: ticketId, label_id: labelId });
      },
      async add(ticketId, labelId) {
        await guard();
        ticketHere(ticketId);
        if (!find(draft.labels, labelId)) throw new OrbitError("invalid_reference");
        if (!draft.ticketLabels.some((link) => link.ticket_id === ticketId && link.label_id === labelId)) {
          draft.ticketLabels.push({ ticket_id: ticketId, label_id: labelId });
        }
      }
    },
    comments: {
      ...read.comments,
      async insert(comment) {
        await guard();
        fresh(draft.comments, comment);
        ticketHere(comment.ticket_id);
        draft.comments.push(copy(comment));
      },
      async update(id, patch) {
        await guard();
        const comment = mustFind(draft.comments, id, "comment_not_found");
        comment.omitted_for_ai = patch.omitted_for_ai;
        return copy(comment);
      }
    },
    relations: {
      ...read.relations,
      async insert(relation) {
        await guard();
        fresh(draft.relations, relation);
        ticketHere(relation.source_ticket_id);
        ticketHere(relation.target_ticket_id);
        const repeat = draft.relations.some((other) =>
          other.source_ticket_id === relation.source_ticket_id && other.target_ticket_id === relation.target_ticket_id && other.type === relation.type
        );
        if (repeat) throw new OrbitError("relation_exists");
        draft.relations.push(copy(relation));
      },
      async remove(id) {
        await guard();
        mustFind(draft.relations, id, "relation_not_found");
        draft.relations = draft.relations.filter((relation) => relation.id !== id);
      }
    },
    crossBoardRelations: {
      ...read.crossBoardRelations,
      async insert(relation) {
        await guard();
        fresh(draft.crossBoardRelations, relation);
        ticketHere(relation.source_ticket_id);
        const repeat = draft.crossBoardRelations.some((other) =>
          other.source_ticket_id === relation.source_ticket_id &&
          other.target_board_id === relation.target_board_id &&
          other.target_ticket_id === relation.target_ticket_id &&
          other.type === relation.type
        );
        if (repeat) throw new OrbitError("relation_exists");
        draft.crossBoardRelations.push(copy(relation));
      },
      async remove(id) {
        await guard();
        mustFind(draft.crossBoardRelations, id, "relation_not_found");
        draft.crossBoardRelations = draft.crossBoardRelations.filter((relation) => relation.id !== id);
      }
    },
    entries: {
      ...read.entries,
      async insert(entry) {
        await guard();
        fresh(draft.entries, entry);
        onBoard(entry.board_id);
        ticketHere(entry.ticket_id);
        draft.entries.push(copy(entry));
      },
      async update(id, patch) {
        await guard();
        const entry = mustFind(draft.entries, id, "board_entry_not_found");
        apply(entry, patch);
        return copy(entry);
      },
      async remove(id) {
        await guard();
        mustFind(draft.entries, id, "board_entry_not_found");
        draft.entries = draft.entries.filter((entry) => entry.id !== id);
      }
    },
    verdicts: {
      ...read.verdicts,
      async insert(verdict) {
        await guard();
        fresh(draft.verdicts, verdict);
        ticketHere(verdict.ticket_id);
        if (verdict.supersedes_prior_review_id !== null && !find(draft.verdicts, verdict.supersedes_prior_review_id)) throw new OrbitError("invalid_reference");
        draft.verdicts.push(copy(verdict));
      }
    },
    attachments: {
      ...read.attachments,
      async insert(attachment) {
        await guard();
        fresh(draft.attachments, attachment);
        onBoard(attachment.board_id);
        ticketHere(attachment.ticket_id);
        draft.attachments.push(copy(attachment));
      },
      async remove(id) {
        await guard();
        mustFind(draft.attachments, id, "attachment_not_found");
        draft.attachments = draft.attachments.filter((attachment) => attachment.id !== id);
      }
    },
    events: {
      ...read.events,
      async append(event) {
        await guard();
        fresh(draft.events, event);
        ticketHere(event.ticket_id);
        draft.events.push(copy(event));
        log.events.push(copy(event));
      }
    },
    search: {
      ...read.search,
      async index(ticketId, document) {
        await guard();
        ticketHere(ticketId);
        draft.search.set(ticketId, { ...document });
      },
      async remove(ticketId) {
        await guard();
        draft.search.delete(ticketId);
      }
    }
  };
}
