// Proves each conformance case bites on the SQLite adapter: every mutant below
// is the adapter with one mistake an adapter on SQL could make, and the case
// named beside it must fail on it. MUTANT_REPORT=<file> writes every case
// each mutant fails to that file.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { SqliteStore, SqliteStoreOptions } from "../../src/adapters/sqlite/index.ts";
import { caseNames, cleanUp, failingCases, load, mutate, report, reportFile } from "./mutants.ts";
import type { Mutant } from "./mutants.ts";

const STORE = "adapters/sqlite/store.ts";
const BOARD = "adapters/sqlite/board.ts";
const RECORDS = "adapters/sqlite/records.ts";
const SCHEMA = "adapters/sqlite/schema.ts";
const DATABASE = "adapters/sqlite/database.ts";
const BLOBS = "adapters/sqlite/blobs.ts";

const MUTANTS: Mutant[] = [
  {
    name: "board() opens a board the registry doesn't list",
    file: STORE,
    edits: [['if (!entry) throw new OrbitError("board_not_found");\n      return storeOf(await filesOf(entry));', "return storeOf(await filesOf(entry as RegisteredBoard));"]],
    caughtBy: "a new store lists no boards and answers null for any board it doesn't have"
  },
  {
    name: "a new board's listing has no last_active_at",
    file: STORE,
    edits: [["made.default_branch, board.created_at, made.created_at", "made.default_branch, null, made.created_at"]],
    caughtBy: "makes a board with its first write and lists it"
  },
  {
    name: "create() leaves the slug to the registry's UNIQUE, after the first write ran",
    file: STORE,
    edits: [['          if (regWriter.get(REGISTRY.bySlug, [board.slug])) throw new OrbitError("board_slug_taken");\n', ""]],
    caughtBy: "refuses a slug or an id another board has, and leaves nothing of the attempt"
  },
  {
    name: "create() takes the registry's lock only when it writes",
    file: STORE,
    edits: [['          regWriter.exec("BEGIN IMMEDIATE");\n        }, deadline());\n        let folderPath', '          regWriter.exec("BEGIN");\n        }, deadline());\n        let folderPath']],
    caughtBy: "two boards made at once with one slug: exactly one is made"
  },
  {
    name: "a board is made even when its first write throws",
    file: STORE,
    edits: [["const made = await files.seed(board, seed);", "const made = await files.seed(board, (w) => seed(w).catch(() => undefined));"]],
    caughtBy: "a board whose first write throws is not made, and its slug stays free"
  },
  {
    name: "boards listed with case folded",
    file: STORE,
    edits: [["FROM boards ORDER BY name, seq`", "FROM boards ORDER BY name COLLATE NOCASE, seq`"]],
    caughtBy: "lists boards by name in code-point order, then in the order they were made"
  },
  {
    name: "latest() picks the first made of equals",
    file: STORE,
    edits: [["ORDER BY last_active_at DESC, seq DESC LIMIT 1", "ORDER BY last_active_at DESC, seq LIMIT 1"]],
    caughtBy: "latest() is the board used last, and among equals the one made last"
  },
  {
    name: "the registry never follows the board's record",
    file: BOARD,
    edits: [["      if (log.board && !first) follow = await this.host.follow(log.board);\n", ""]],
    caughtBy: "the list follows the board's own record once its write commits"
  },
  {
    name: "every write rewrites the board's listing from its record",
    file: BOARD,
    edits: [[
      "if (log.board && !first) follow = await this.host.follow(log.board);",
      "if (!first) follow = await this.host.follow(log.board ?? toRecord(BOARD, c.get(`${BOARD.select} LIMIT 1`) as Row, this.id));"
    ]],
    caughtBy: "a write that leaves the board's own record alone leaves its listing alone"
  },
  {
    name: "remove() deletes the files but keeps the listing",
    file: STORE,
    edits: [['remove: "DELETE FROM boards WHERE id = ? RETURNING folder",', 'remove: "SELECT folder FROM boards WHERE id = ?",']],
    caughtBy: "removes a board: off the list, its data gone, its slug free"
  },
  {
    name: "a setting is written once and never replaced",
    file: STORE,
    edits: [["ON CONFLICT (key) DO UPDATE SET value = excluded.value", "ON CONFLICT (key) DO NOTHING"]],
    caughtBy: "keeps settings, shared by every store over the same data"
  },
  {
    name: "locate() ignores the hint",
    file: STORE,
    edits: [["const order = listed().sort((a, b) => Number(b.id === hint) - Number(a.id === hint));", "const order = listed();"]],
    caughtBy: "locates the board holding a lane, card, journal entry or relation, looking at the hint first"
  },
  {
    name: "records come back without their board's id",
    file: RECORDS,
    edits: [['record[field] = field === "board_id" ? boardId : row[field];', "record[field] = row[field];"]],
    caughtBy: "gives back every kind of record exactly as written, with no field added or lost"
  },
  {
    name: "comments, events and the rest come back in the order written, not by time",
    file: RECORDS,
    edits: [['const BY_TIME = "ORDER BY created_at, seq";', 'const BY_TIME = "ORDER BY seq";']],
    caughtBy: "lists every kind of record in its stated order"
  },
  {
    name: "titles compared with their case",
    file: RECORDS,
    edits: [["WHERE lower(title) = lower(?)", "WHERE title = ?"]],
    caughtBy: "finds cards by id, number and title, ignoring the case of ASCII letters only"
  },
  {
    name: "the parent filter is ignored",
    file: RECORDS,
    edits: [['  if (filter.parent !== undefined) {\n    where.push("parent_ticket_id = ?");\n    params.push(filter.parent);\n  }\n', ""]],
    caughtBy: "lists cards by every filter given"
  },
  {
    name: "a new card is numbered by how many cards there are",
    file: RECORDS,
    edits: [["(SELECT coalesce(max(number), 0) + 1 FROM tickets)", "(SELECT count(*) + 1 FROM tickets)"]],
    caughtBy: "numbers a new card one past the highest number on the board, archived cards included"
  },
  {
    name: "a write takes SQLite's write lock only when it first writes",
    file: BOARD,
    edits: [['      c.exec("BEGIN IMMEDIATE");\n    }, Date.now() + this.host.busyMs);\n    const log', '      c.exec("BEGIN");\n    }, Date.now() + this.host.busyMs);\n    const log']],
    caughtBy: "twenty cards made at once, through two stores, get twenty different numbers"
  },
  {
    name: "a store's writes to a board aren't queued",
    file: BOARD,
    edits: [["return this.lock.run(() => this.transact(body, null));", "return this.transact(body, null);"]],
    caughtBy: "writes to one board run one at a time, across stores"
  },
  {
    name: "a patch's undefined fields are written",
    file: RECORDS,
    edits: [[".filter(([key, value]) => value !== undefined && allowed.has(key))", ".filter(([key]) => allowed.has(key))"]],
    caughtBy: "changes only the fields a patch names, and returns the record"
  },
  {
    name: "removing a card removes its events",
    file: SCHEMA,
    edits: [["ticket_id  TEXT REFERENCES tickets (id) ON DELETE SET NULL,\n  actor", "ticket_id  TEXT REFERENCES tickets (id) ON DELETE CASCADE,\n  actor"]],
    caughtBy: "removing a card removes what belongs to it and keeps its history"
  },
  {
    name: "a lane's UNIQUE name isn't mapped to its code",
    file: DATABASE,
    edits: [['  "states.name": "state_name_taken",\n', ""]],
    caughtBy: "refuses duplicates with their codes"
  },
  {
    name: "a card's board isn't checked",
    file: RECORDS,
    edits: [["      async insert(ticket) {\n        await before();\n        onBoard(ticket.board_id);\n", "      async insert(ticket) {\n        await before();\n"]],
    caughtBy: "refuses records naming what the board doesn't have, and takes what it doesn't check"
  },
  {
    name: "removing an unknown relation succeeds",
    file: RECORDS,
    edits: [['removed(SQL.removeRelation, id, "relation_not_found");', "c.run(SQL.removeRelation, [id]);"]],
    caughtBy: "updating or removing what isn't there answers its kind's not-found code"
  },
  {
    name: "removing an image keeps its record",
    file: RECORDS,
    edits: [['removeAttachment: "DELETE FROM attachments WHERE id = ?",', 'removeAttachment: "UPDATE attachments SET id = id WHERE id = ?",']],
    caughtBy: "removes a lane, an image and relations by id"
  },
  {
    name: "removing an unknown journal entry succeeds",
    file: RECORDS,
    edits: [['removed(SQL.removeEntry, id, "board_entry_not_found");', "c.run(SQL.removeEntry, [id]);"]],
    caughtBy: "updating or removing what isn't there answers its kind's not-found code"
  },
  {
    name: "removing a journal entry keeps it",
    file: RECORDS,
    edits: [['removeEntry: "DELETE FROM board_entries WHERE id = ?",', 'removeEntry: "UPDATE board_entries SET id = id WHERE id = ?",']],
    caughtBy: "removes a journal entry by id, and only that one"
  },
  {
    name: "comments hidden from agents are counted for agents",
    file: RECORDS,
    edits: [["(? = 0 OR omitted_for_ai = 0)", "(? = 0 OR 1)"]],
    caughtBy: "counts each card's comments, leaving out hidden ones and one text when asked"
  },
  {
    name: "after() includes the event it starts from",
    file: RECORDS,
    edits: [["WHERE seq > (SELECT seq FROM events WHERE id = ?)", "WHERE seq >= (SELECT seq FROM events WHERE id = ?)"]],
    caughtBy: "reads events by card, type and time, the newest per card, and those after one"
  },
  {
    name: "clear() keeps the board's events",
    file: RECORDS,
    edits: [['"board_entries", "events", "tickets"', '"board_entries", "tickets"']],
    caughtBy: "clear() empties the board, and a write can fill it again"
  },
  {
    name: "relationsInto() answers every cross-board relation",
    file: STORE,
    edits: [["WHERE target_board_id = ? ORDER BY created_at, seq`", "WHERE target_board_id = ? OR 1 ORDER BY created_at, seq`"]],
    caughtBy: "keeps a cross-board relation on its source's board and finds it from the target's"
  },
  {
    name: "search matches whole words only",
    file: RECORDS,
    edits: [['words.map((word) => `"${word}"*`)', 'words.map((word) => `"${word}"`)']],
    caughtBy: "finds open cards by the start of every word, in any field and case"
  },
  {
    name: "LIKE's wildcards aren't escaped",
    file: RECORDS,
    edits: [['const pattern = `%${literal.replace(/[\\\\%_]/g, "\\\\$&")}%`;', "const pattern = `%${literal}%`;"]],
    caughtBy: "matches a query with no words by its text alone, with % _ and \\ meaning only themselves"
  },
  {
    name: "the tokenizer splits words at _",
    file: SCHEMA,
    edits: [[`tokenize = "unicode61 remove_diacritics 2 tokenchars '_'"`, `tokenize = "unicode61 remove_diacritics 2"`]],
    caughtBy: "words joined by _ are one word, found by their start and never by a later part"
  },
  {
    name: "remove() leaves a card's document in the index",
    file: RECORDS,
    edits: [["        c.run(SQL.unindex, [ticketId]);\n", "        void ticketId;\n"]],
    caughtBy: "a card's document is replaced when indexed again, and gone when removed"
  },
  {
    name: "a write that throws commits what it did",
    file: BOARD,
    edits: [["      c.rollback();\n      follow?.rollback();\n      throw error;", '      c.exec("COMMIT");\n      follow?.rollback();\n      throw error;']],
    caughtBy: "a write that throws leaves nothing behind: no record, number, event or index entry"
  },
  {
    name: "a write's reads go to a connection outside its transaction",
    file: RECORDS,
    edits: [["  const read = reader(over);\n  const onBoard", "  const read = reader({ ...over, c: new (c.constructor as new (path: string, options: object) => Connection)(c.path, { queryOnly: true }) });\n  const onBoard"]],
    caughtBy: "a write's own reads see its changes before it commits"
  },
  {
    name: "reads share the writer's connection",
    file: BOARD,
    edits: [[
      '    const c = this.idle.pop() ?? new Connection(this.dbPath, { queryOnly: true });\n    c.exec("BEGIN");\n    const done = (): void => {\n      c.finishRead();\n      this.release(c);\n    };',
      "    const c = this.writerConn;\n    const done = (): void => undefined;"
    ]],
    caughtBy: "a read while another caller's write is open never sees that write's changes"
  },
  {
    name: "a read is no transaction: each statement sees the latest commit",
    file: BOARD,
    edits: [['    c.exec("BEGIN");\n    const done = (): void => {', "    const done = (): void => {"]],
    caughtBy: "everything one read sees is one committed state"
  },
  {
    name: "a writer keeps working after its write",
    file: BOARD,
    edits: [['      await Promise.resolve();\n      if (!open) throw new OrbitError("write_closed");\n', "      await Promise.resolve();\n"]],
    caughtBy: "a writer refuses every call once its write has settled"
  },
  {
    name: "other processes' events are read newest first",
    file: BOARD,
    edits: [["FROM events WHERE seq > ? ORDER BY seq`", "FROM events WHERE seq > ? ORDER BY seq DESC`"]],
    caughtBy: "watch() hears every committed event once, in order, from this store and others"
  },
  {
    name: "every board's bytes share one folder",
    file: BLOBS,
    edits: [['return folder === null ? null : join(folder, ...path.split("/"));', 'return folder === null ? null : join(dirname(folder), ...path.split("/"));']],
    caughtBy: "keeps bytes exactly, by board and path"
  },
  {
    name: "an exclusive put replaces",
    file: BLOBS,
    edits: [["        if (options.exclusive) {\n", "        if (options.exclusive && false) {\n"]],
    caughtBy: "replaces bytes, refuses an exclusive put over them, and removes them"
  },
  {
    name: "paths aren't checked",
    file: BLOBS,
    edits: [["    checkBlobPath(path);\n    const folder = folderOf(boardId);\n", "    const folder = folderOf(boardId);\n"]],
    caughtBy: "refuses paths that leave the board"
  },
  {
    name: "update({ links: null }) keeps the list it had",
    file: RECORDS,
    edits: [["next.links = patch.links !== undefined ? patch.links : linksIn(c);", "next.links = patch.links ?? linksIn(c);"]],
    caughtBy: "keeps a board's links: null until set, kept by an update without them and by clear() then set, cleared by update({ links: null })"
  },
  {
    name: "a board's links never written to the file, kept only in the write's answer",
    file: RECORDS,
    edits: [["  else c.run(\"INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)\", [LINKS_KEY, JSON.stringify(links)]);", "  else void JSON.stringify(links);"]],
    caughtBy: "keeps a board's links: null until set, kept by an update without them and by clear() then set, cleared by update({ links: null })"
  },
  {
    name: "a change's actor_id read from the event's actor name alone, never its body",
    file: BOARD,
    edits: [["listener(changeOf(this.files.id, event));", "listener({ ...changeOf(this.files.id, event), actor_id: event.actor });"]],
    caughtBy: "watch() gives each change its actor_id and actor_type, the event's own words first"
  }
];

/** Cases no mistake in this adapter can fail, with why. */
const NO_MUTANT: Record<string, string> = {
  "hands out copies: changing a record after writing or reading it changes nothing stored":
    "every record is built from a row the statement just returned, and nothing is kept between calls, so there is no shared object to get wrong"
};

interface SqliteModule {
  openSqliteStore: (options: SqliteStoreOptions) => Promise<SqliteStore>;
}

const root = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-sqlite-mutants");
mkdirSync(root, { recursive: true });
const scratch = mkdtempSync(join(root, "run-"));
const opened: SqliteStore[] = [];

async function failing(label: string, mutant: Mutant | null, only?: string): Promise<string[]> {
  const adapter = await load<SqliteModule>(mutate(label, mutant), "adapters/sqlite/index.ts");
  return failingCases(
    () => {
      const dataDir = mkdtempSync(join(scratch, "data-"));
      return { open: () => adapter.openSqliteStore({ dataDir }), dispose: () => rm(dataDir, { recursive: true, force: true }) };
    },
    async () => {
      const store = await adapter.openSqliteStore({ dataDir: mkdtempSync(join(scratch, "blobs-")) });
      opened.push(store);
      for (const id of ["b1", "b2"]) {
        const at = new Date(0).toISOString();
        await store.boards.create(
          { id, slug: id, name: id, repo_url: "", default_branch: "main", project_notes: "", agent_instructions: "", ai_enabled: 1, created_at: at, updated_at: at, links: null },
          () => Promise.resolve()
        );
      }
      return store.blobs;
    },
    only
  );
}

afterAll(async () => {
  for (const store of opened) await store.close();
  rmSync(scratch, { recursive: true, force: true });
  cleanUp();
});

describe("the conformance suite catches each mutant of the SQLite adapter", () => {
  it("passes every case on the adapter copied unchanged", async () => {
    expect(await failing("unchanged", null)).toEqual([]);
  });

  it("names a real case for every mutant, and has a mutant for every case but those it can't fail", () => {
    expect(MUTANTS.map((mutant) => mutant.caughtBy).filter((name) => !caseNames.has(name))).toEqual([]);
    expect([...caseNames].filter((name) => !NO_MUTANT[name] && !MUTANTS.some((mutant) => mutant.caughtBy === name))).toEqual([]);
  });

  for (const [index, mutant] of MUTANTS.entries()) {
    it(`${mutant.name}: caught by "${mutant.caughtBy}"`, async () => {
      const failed = await failing(`s${String(index)}`, mutant, reportFile ? undefined : mutant.caughtBy);
      report(index, mutant, failed);
      expect(failed).toContain(mutant.caughtBy);
    });
  }
});
