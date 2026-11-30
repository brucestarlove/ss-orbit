// Proves each conformance case bites on the IndexedDB adapter, over
// fake-indexeddb: every mutant below is the adapter with one mistake an
// adapter on IndexedDB could make, and the case named beside it must fail on
// it. The adapter keeps a board's records with the memory adapter's reader
// and writer, so the cases those alone decide have their mutants in
// mutants-memory.test.ts. MUTANT_REPORT=<file> writes every case each mutant
// fails to that file.

import "fake-indexeddb/auto";
import { afterAll, describe, expect, it } from "vitest";
import type { IndexedDbStore, IndexedDbStoreOptions, Locks } from "../../src/adapters/indexeddb/index.ts";
import { caseNames, cleanUp, failingCases, load, mutate, report, reportFile } from "./mutants.ts";
import type { Mutant } from "./mutants.ts";

const STORE = "adapters/indexeddb/store.ts";
const TABLES = "adapters/indexeddb/tables.ts";
const BLOBS = "adapters/indexeddb/blobs.ts";

const MUTANTS: Mutant[] = [
  {
    name: "board() opens a board the list doesn't have",
    file: STORE,
    edits: [['      if (!(await boards.get(id))) throw new OrbitError("board_not_found");\n      return boardStore(id);', "      return boardStore(id);"]],
    caughtBy: "a new store lists no boards and answers null for any board it doesn't have"
  },
  {
    name: "a new board's listing has no last_active_at",
    file: STORE,
    edits: [["        last_active_at: board.created_at,\n", "        last_active_at: null,\n"]],
    caughtBy: "makes a board with its first write and lists it"
  },
  {
    name: "create() checks the slug only when it commits, after the first write ran",
    file: STORE,
    edits: [['      if (slugTaken(board.slug)) throw new OrbitError("board_slug_taken");\n', ""]],
    caughtBy: "refuses a slug or an id another board has, and leaves nothing of the attempt"
  },
  {
    name: "create()'s commit doesn't check the slug again",
    file: STORE,
    edits: [["          if (entries.some((other) => other.board.slug === entry.slug)) {", "          if (entries.some((other) => other.board.slug === entry.slug && false)) {"]],
    caughtBy: "two boards made at once with one slug: exactly one is made"
  },
  {
    name: "a board is made even when its first write throws",
    file: STORE,
    edits: [["const { draft } = await runWrite(board.id, base, slugTaken, seed);", "const { draft } = await runWrite(board.id, base, slugTaken, (w) => seed(w).catch(() => undefined));"]],
    caughtBy: "a board whose first write throws is not made, and its slug stays free"
  },
  {
    name: "boards listed in the locale's order",
    file: STORE,
    edits: [["made(listed).sort((a, b) => byCodePoint(a.name, b.name))", "made(listed).sort((a, b) => a.name.localeCompare(b.name))"]],
    caughtBy: "lists boards by name in code-point order, then in the order they were made"
  },
  {
    name: "latest() picks the first made of equals",
    file: STORE,
    edits: [['(entry.last_active_at ?? "") >= (best.last_active_at ?? "")', '(entry.last_active_at ?? "") > (best.last_active_at ?? "")']],
    caughtBy: "latest() is the board used last, and among equals the one made last"
  },
  {
    name: "the list never follows the board's record",
    file: STORE,
    edits: [["        if (!changes.boardChanged || !board) return;\n", "        return;\n"]],
    caughtBy: "the list follows the board's own record once its write commits"
  },
  {
    name: "every commit rewrites the board's listing",
    file: STORE,
    edits: [["        if (!changes.boardChanged || !board) return;\n", "        if (!board) return;\n"]],
    caughtBy: "a write that leaves the board's own record alone leaves its listing alone"
  },
  {
    name: "remove() keeps the board listed",
    file: STORE,
    edits: [["            store.delete(id);\n            if (options.keepData) return;", "            if (options.keepData) return;"]],
    caughtBy: "removes a board: off the list, its data gone, its slug free"
  },
  {
    name: "a setting can't be replaced",
    file: STORE,
    edits: [["tx.objectStore(SETTINGS).put(value, key);", "tx.objectStore(SETTINGS).add(value, key);"]],
    caughtBy: "keeps settings, shared by every store over the same data"
  },
  {
    name: "locate() ignores the hint",
    file: STORE,
    edits: [["directoryOrder((event.target as IDBRequest<Listed[]>).result).sort((a, b) => Number(b.id === hint) - Number(a.id === hint));", "directoryOrder((event.target as IDBRequest<Listed[]>).result);"]],
    caughtBy: "locates the board holding a lane, card, journal entry or relation, looking at the hint first"
  },
  {
    name: "a row's sequence number leaks into its record",
    file: TABLES,
    edits: [["      list.push({ s: row.s, v: row.v as Item });", "      list.push({ s: row.s, v: { ...(row.v as object), s: row.s } as Item });"]],
    caughtBy: "gives back every kind of record exactly as written, with no field added or lost"
  },
  {
    name: "a record moved behind a later one keeps its sequence number",
    file: TABLES,
    edits: [["if (kept !== undefined && kept > last && previous !== undefined) {", "if (kept !== undefined && previous !== undefined) {"]],
    caughtBy: "lists every kind of record in its stated order"
  },
  {
    name: "writes take no lock",
    file: STORE,
    edits: [
      ["        return locks.request(lockName(id), async () => {\n          const { snapshot, directory }", "        return (async () => {\n          const { snapshot, directory }"],
      ["          return result;\n        });\n      },\n      watch(listener) {", "          return result;\n        })();\n      },\n      watch(listener) {"]
    ],
    caughtBy: "twenty cards made at once, through two stores, get twenty different numbers"
  },
  {
    name: "each store locks a board under a name of its own",
    file: STORE,
    edits: [["const lockName = (boardId: Id): string => `orbit-indexeddb:${name}:board:${boardId}`;", "const lockName = (boardId: Id): string => `orbit-indexeddb:${name}:board:${boardId}:${String(Math.random())}`;"]],
    caughtBy: "writes to one board run one at a time, across stores"
  },
  {
    name: "clear() leaves the rows it emptied",
    file: TABLES,
    edits: [["    for (const key of old.keys()) deletes.push([boardId, table, key]);\n", ""]],
    caughtBy: "clear() empties the board, and a write can fill it again"
  },
  {
    name: "relationsInto() answers every cross-board relation",
    file: STORE,
    edits: [["              .filter(({ relation }) => relation.target_board_id === boardId)\n", ""]],
    caughtBy: "keeps a cross-board relation on its source's board and finds it from the target's"
  },
  {
    name: "a write that throws commits what it did",
    file: STORE,
    edits: [["      return { result, draft, log };\n    } finally {\n      open = false;", "      return { result, draft, log };\n    } catch {\n      return { result: undefined as T, draft, log };\n    } finally {\n      open = false;"]],
    caughtBy: "a write that throws leaves nothing behind: no record, number, event or index entry"
  },
  {
    name: "a write changes the tab's copy of the board in place",
    file: STORE,
    edits: [["    const draft = cloneTables(base);\n", "    const draft = base;\n"]],
    caughtBy: "a read while another caller's write is open never sees that write's changes"
  },
  {
    name: "a writer keeps working after its write",
    file: STORE,
    edits: [['      await yieldTurn();\n      if (!open) throw new OrbitError("write_closed");\n', "      await yieldTurn();\n"]],
    caughtBy: "a writer refuses every call once its write has settled"
  },
  {
    name: "events already heard are delivered again",
    file: STORE,
    edits: [["      if (s <= feed.cursor) continue;\n", ""]],
    caughtBy: "watch() hears every committed event once, in order, from this store and others"
  },
  {
    name: "a put files bytes under one board",
    file: BLOBS,
    edits: [["          store.put(copy, [boardId, path]);\n          return () => undefined;", '          store.put(copy, ["b1", path]);\n          return () => undefined;']],
    caughtBy: "keeps bytes exactly, by board and path"
  },
  {
    name: "an exclusive put replaces",
    file: BLOBS,
    edits: [['          if ((event.target as IDBRequest<number>).result > 0) refuse(new OrbitError("blob_exists"));\n          else store.put(copy, [boardId, path]);', "          store.put(copy, [boardId, path]);"]],
    caughtBy: "replaces bytes, refuses an exclusive put over them, and removes them"
  },
  {
    name: "a put's path isn't checked",
    file: BLOBS,
    edits: [["      checkBlobPath(path);\n      const copy = bytes.slice();", "      const copy = bytes.slice();"]],
    caughtBy: "refuses paths that leave the board"
  },
  {
    name: "a write that changes only the board's links isn't saved",
    file: TABLES,
    edits: [["Object.hasOwn(b, key) && Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));", "Object.hasOwn(b, key) && (key === \"links\" || Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])));"]],
    caughtBy: "keeps a board's links: null until set, kept by an update without them and by clear() then set, cleared by update({ links: null })"
  },
  {
    name: "a change's actor_id read from the event's actor name alone, never its body",
    file: STORE,
    edits: [["const change = changeOf(boardId, event);", "const change = { ...changeOf(boardId, event), actor_id: event.actor };"]],
    caughtBy: "watch() gives each change its actor_id and actor_type, the event's own words first"
  }
];

/** Cases the memory adapter's reader and writer decide alone: their mutants are in mutants-memory.test.ts. */
const BY_THE_MEMORY_WRITER = [
  "hands out copies: changing a record after writing or reading it changes nothing stored",
  "finds cards by id, number and title, ignoring the case of ASCII letters only",
  "lists cards by every filter given",
  "numbers a new card one past the highest number on the board, archived cards included",
  "changes only the fields a patch names, and returns the record",
  "removing a card removes what belongs to it and keeps its history",
  "refuses duplicates with their codes",
  "refuses records naming what the board doesn't have, and takes what it doesn't check",
  "updating or removing what isn't there answers its kind's not-found code",
  "removes a lane, an image and relations by id",
  "removes a journal entry by id, and only that one",
  "counts each card's comments, leaving out hidden ones and one text when asked",
  "reads events by card, type and time, the newest per card, and those after one",
  "finds open cards by the start of every word, in any field and case",
  "matches a query with no words by its text alone, with % _ and \\ meaning only themselves",
  "words joined by _ are one word, found by their start and never by a later part",
  "a card's document is replaced when indexed again, and gone when removed",
  "a write's own reads see its changes before it commits",
  // A read runs on the one state one transaction loaded; nothing it calls can reach a later one.
  "everything one read sees is one committed state"
];

interface IndexedDbModule {
  openIndexedDbStore: (options: IndexedDbStoreOptions) => Promise<IndexedDbStore>;
  createLocalLocks: () => Locks;
}

let databases = 0;

async function failing(label: string, mutant: Mutant | null, only?: string): Promise<string[]> {
  const adapter = await load<IndexedDbModule>(mutate(label, mutant), "adapters/indexeddb/index.ts");
  return failingCases(
    () => {
      const name = `orbit-mutant-${label}-${String(++databases)}`;
      const locks = adapter.createLocalLocks();
      return { open: () => adapter.openIndexedDbStore({ name, locks }) };
    },
    async () => (await adapter.openIndexedDbStore({ name: `orbit-mutant-blobs-${label}-${String(++databases)}`, channel: null })).blobs,
    only
  );
}

afterAll(cleanUp);

describe("the conformance suite catches each mutant of the IndexedDB adapter", () => {
  it("passes every case on the adapter copied unchanged", async () => {
    expect(await failing("unchanged", null)).toEqual([]);
  });

  it("names a real case for every mutant, and has a mutant for every case its own code decides", () => {
    expect(MUTANTS.map((mutant) => mutant.caughtBy).filter((name) => !caseNames.has(name))).toEqual([]);
    expect(BY_THE_MEMORY_WRITER.filter((name) => !caseNames.has(name))).toEqual([]);
    expect([...caseNames].filter((name) => !BY_THE_MEMORY_WRITER.includes(name) && !MUTANTS.some((mutant) => mutant.caughtBy === name))).toEqual([]);
  });

  for (const [index, mutant] of MUTANTS.entries()) {
    it(`${mutant.name}: caught by "${mutant.caughtBy}"`, async () => {
      const failed = await failing(`i${String(index)}`, mutant, reportFile ? undefined : mutant.caughtBy);
      report(index, mutant, failed);
      expect(failed).toContain(mutant.caughtBy);
    });
  }
});
