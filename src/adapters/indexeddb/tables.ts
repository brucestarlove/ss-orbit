/**
 * A board in memory and in rows: the memory adapter's tables (whose reader
 * and writer the IndexedDB adapter reuses, so both keep the port's rules
 * the same way), loaded from a board's rows, and the rows a write changed.
 */

import type { Board } from "../../core/model.ts";
import type { SearchDocument } from "../../store/types.ts";
import { emptyTables } from "../memory/board.ts";
import type { Tables } from "../memory/board.ts";
import type { Row, RowKey } from "./database.ts";

/** The tables that are lists of records, each in the order its records were written. */
const LISTS = ["states", "labels", "tickets", "ticketLabels", "comments", "relations", "crossBoardRelations", "entries", "verdicts", "attachments", "events"] as const;
type List = (typeof LISTS)[number];
type Item = Tables[List][number];

/** The board's own record and the search index are tables too, with no order. */
const BOARD = "board";
const SEARCH = "search";

/** A record's key within its table: its id, or for a label link its card and label. */
function keyOf(table: List, record: Item): string {
  if (table === "ticketLabels") {
    const link = record as Tables["ticketLabels"][number];
    return `${link.ticket_id}\u0000${link.label_id}`;
  }
  return (record as { id: string }).id;
}

/** One board as a tab holds it: its tables, the commit they are from, and each record's sequence number. */
export interface Snapshot {
  revision: number;
  /** The last sequence number given out on the board. */
  seq: number;
  tables: Tables;
  /** `${table}\u0000${key}` to the record's sequence number. */
  seqs: Map<string, number>;
}

const seqKey = (table: string, key: string): string => `${table}\u0000${key}`;

/** A snapshot from a board's rows, as one getAll() returns them. */
export function snapshotOf(revision: number, seq: number, rows: readonly Row[]): Snapshot {
  const tables = emptyTables();
  const seqs = new Map<string, number>();
  const lists = new Map<List, { s: number; v: Item }[]>();
  for (const row of rows) {
    if (row.t === BOARD) tables.board = row.v as Board;
    else if (row.t === SEARCH) {
      const { ticket_id, document } = row.v as { ticket_id: string; document: SearchDocument };
      tables.search.set(ticket_id, document);
    } else {
      const table = row.t as List;
      let list = lists.get(table);
      if (!list) {
        list = [];
        lists.set(table, list);
      }
      list.push({ s: row.s, v: row.v as Item });
    }
  }
  for (const [table, list] of lists) {
    list.sort((a, b) => a.s - b.s);
    (tables[table] as Item[]) = list.map((entry) => entry.v);
    for (const entry of list) seqs.set(seqKey(table, keyOf(table, entry.v)), entry.s);
  }
  return { revision, seq, tables, seqs };
}

/** A copy a write can change freely: records are flat, so copying each record copies the board. */
export function cloneTables(tables: Tables): Tables {
  const copy = emptyTables();
  copy.board = tables.board ? { ...tables.board } : null;
  for (const table of LISTS) (copy[table] as Item[]) = (tables[table] as Item[]).map((record) => ({ ...record }));
  for (const [id, document] of tables.search) copy.search.set(id, { ...document });
  return copy;
}

function sameRecord(a: object, b: object): boolean {
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  return keysA.every((key) => Object.hasOwn(b, key) && Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/** What a write changed: rows to put and to delete, and the snapshot it leaves. */
export interface Changes {
  puts: { key: RowKey; row: Row }[];
  deletes: RowKey[];
  after: Snapshot;
  /** The board's own record changed (the directory follows it). */
  boardChanged: boolean;
}

/**
 * Compares a write's tables with the snapshot it started from. A record
 * keeps its sequence number while it stays in place; one that is new, or
 * that moved behind a record written after it, gets the next number, so
 * the rows read back in the order the tables have them.
 */
export function changesOf(boardId: string, before: Snapshot, draft: Tables): Changes {
  const puts: Changes["puts"] = [];
  const deletes: RowKey[] = [];
  const seqs = new Map<string, number>();
  let seq = before.seq;

  for (const table of LISTS) {
    const old = new Map<string, Item>();
    for (const record of before.tables[table] as Item[]) old.set(keyOf(table, record), record);
    let last = 0;
    for (const record of draft[table] as Item[]) {
      const key = keyOf(table, record);
      const kept = before.seqs.get(seqKey(table, key));
      const previous = old.get(key);
      old.delete(key);
      let s: number;
      let changed: boolean;
      if (kept !== undefined && kept > last && previous !== undefined) {
        s = kept;
        changed = !sameRecord(previous, record);
      } else {
        s = ++seq;
        changed = true;
      }
      last = s;
      seqs.set(seqKey(table, key), s);
      if (changed) puts.push({ key: [boardId, table, key], row: { t: table, s, v: record } });
    }
    for (const key of old.keys()) deletes.push([boardId, table, key]);
  }

  const boardChanged = before.tables.board === null || draft.board === null ? before.tables.board !== draft.board : !sameRecord(before.tables.board, draft.board);
  if (boardChanged) {
    if (draft.board) puts.push({ key: [boardId, BOARD, ""], row: { t: BOARD, s: 0, v: draft.board } });
    else deletes.push([boardId, BOARD, ""]);
  }

  const oldDocuments = new Map(before.tables.search);
  for (const [ticketId, document] of draft.search) {
    const previous = oldDocuments.get(ticketId);
    oldDocuments.delete(ticketId);
    if (!previous || !sameRecord(previous, document)) puts.push({ key: [boardId, SEARCH, ticketId], row: { t: SEARCH, s: 0, v: { ticket_id: ticketId, document } } });
  }
  for (const ticketId of oldDocuments.keys()) deletes.push([boardId, SEARCH, ticketId]);

  return { puts, deletes, boardChanged, after: { revision: before.revision + 1, seq, tables: draft, seqs } };
}

/** The sequence number of each of the snapshot's events, in order. */
export function eventSeqs(snapshot: Snapshot): { s: number; event: Tables["events"][number] }[] {
  return snapshot.tables.events.map((event) => ({ s: snapshot.seqs.get(seqKey("events", event.id)) ?? 0, event }));
}
