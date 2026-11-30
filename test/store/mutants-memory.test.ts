// Proves each conformance case bites on the memory adapter: every mutant
// below is the adapter with one mistake an adapter could make, and the case
// named beside it must fail on it. MUTANT_REPORT=<file> writes every case
// each mutant fails to that file.

import { afterAll, describe, expect, it } from "vitest";
import type { BlobStore, OrbitStore } from "../../src/store/types.ts";
import { caseNames, cleanUp, failingCases, load, mutate, report, reportFile } from "./mutants.ts";
import type { Mutant } from "./mutants.ts";

const MUTANTS: Mutant[] = [
  {
    name: "board() opens a board the list doesn't have",
    file: "adapters/memory/store.ts",
    edits: [['if (!data.entry(id)) throw new OrbitError("board_not_found");', ""]],
    caughtBy: "a new store lists no boards and answers null for any board it doesn't have"
  },
  {
    name: "a new board's listing has no last_active_at",
    file: "adapters/memory/store.ts",
    edits: [["last_active_at: board.created_at,", "last_active_at: null,"]],
    caughtBy: "makes a board with its first write and lists it"
  },
  {
    name: "create() checks the slug only after the first write",
    file: "adapters/memory/store.ts",
    edits: [['if (data.slugTaken(board.slug, board.id)) throw new OrbitError("board_slug_taken");', ""]],
    caughtBy: "refuses a slug or an id another board has, and leaves nothing of the attempt"
  },
  {
    name: "create() checks the slug without holding the list",
    file: "adapters/memory/store.ts",
    edits: [
      ['return data.exclusive("directory", async () => {\n        if (data.entry(board.id)', "return (async () => {\n        if (data.entry(board.id)"],
      ["        return { ...listed(board.id) };\n      });", "        return { ...listed(board.id) };\n      })();"],
      ['if (board && this.slugTaken(board.slug, boardId)) throw new OrbitError("board_slug_taken");', ""]
    ],
    caughtBy: "two boards made at once with one slug: exactly one is made"
  },
  {
    name: "a board is made even when its first write throws",
    file: "adapters/memory/store.ts",
    edits: [["await runWrite(data, board.id, base, seed);", "await runWrite(data, board.id, base, (w) => seed(w).catch(() => undefined));"]],
    caughtBy: "a board whose first write throws is not made, and its slug stays free"
  },
  {
    name: "boards listed in the locale's order",
    file: "adapters/memory/store.ts",
    edits: [["return [...data.directory].sort((a, b) => byCodePoint(a.name, b.name)).map", "return [...data.directory].sort((a, b) => a.name.localeCompare(b.name)).map"]],
    caughtBy: "lists boards by name in code-point order, then in the order they were made"
  },
  {
    name: "latest() picks the first of equals",
    file: "adapters/memory/store.ts",
    edits: [['(entry.last_active_at ?? "") >= (best.last_active_at ?? "")', '(entry.last_active_at ?? "") > (best.last_active_at ?? "")']],
    caughtBy: "latest() is the board used last, and among equals the one made last"
  },
  {
    name: "the list never follows the board's record",
    file: "adapters/memory/store.ts",
    edits: [["    if (!board || JSON.stringify(before) === JSON.stringify(board)) return;\n", "    return;\n"]],
    caughtBy: "the list follows the board's own record once its write commits"
  },
  {
    name: "a write's commit always rewrites the board's listing",
    file: "adapters/memory/store.ts",
    edits: [["    if (!board || JSON.stringify(before) === JSON.stringify(board)) return;\n", "    if (!board) return;\n"]],
    caughtBy: "a write that leaves the board's own record alone leaves its listing alone"
  },
  {
    name: "a document's words split at _",
    file: "adapters/memory/search.ts",
    edits: [[".split(/[^\\p{L}\\p{N}_]+/u)", ".split(/[^\\p{L}\\p{N}]+/u)"]],
    caughtBy: "words joined by _ are one word, found by their start and never by a later part"
  },
  {
    name: "remove() unlists a board but keeps its data",
    file: "adapters/memory/store.ts",
    edits: [["          data.tables.delete(id);\n", ""]],
    caughtBy: "removes a board: off the list, its data gone, its slug free"
  },
  {
    name: "a setting is written once and never replaced",
    file: "adapters/memory/store.ts",
    edits: [["        data.settings.set(key, value);", "        if (!data.settings.has(key)) data.settings.set(key, value);"]],
    caughtBy: "keeps settings, shared by every store over the same data"
  },
  {
    name: "locate() ignores the hint",
    file: "adapters/memory/store.ts",
    edits: [[".sort((a, b) => Number(b.id === hint) - Number(a.id === hint))", ""]],
    caughtBy: "locates the board holding a lane, card, journal entry or relation, looking at the hint first"
  },
  {
    name: "a card read by id carries a column the port doesn't have",
    file: "adapters/memory/board.ts",
    edits: [["const ticket = find((await t()).tickets, id);\n        return ticket ? copy(ticket) : null;", 'const ticket = find((await t()).tickets, id);\n        return ticket ? { ...copy(ticket), system_path: "" } : null;']],
    caughtBy: "gives back every kind of record exactly as written, with no field added or lost"
  },
  {
    name: "records are shared with callers, not copied",
    file: "adapters/memory/board.ts",
    edits: [["const copy = <T extends object>(record: T): T => ({ ...record });", "const copy = <T extends object>(record: T): T => record;"]],
    caughtBy: "hands out copies: changing a record after writing or reading it changes nothing stored"
  },
  {
    name: "comments, events and the rest come back in the order written, not by time",
    file: "adapters/memory/board.ts",
    edits: [["[...records].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));", "[...records];"]],
    caughtBy: "lists every kind of record in its stated order"
  },
  {
    name: "titles compared with every letter's case folded",
    file: "adapters/memory/board.ts",
    edits: [["const asciiLower = (text: string): string => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());", "const asciiLower = (text: string): string => text.toLowerCase();"]],
    caughtBy: "finds cards by id, number and title, ignoring the case of ASCII letters only"
  },
  {
    name: "the ids filter is ignored",
    file: "adapters/memory/board.ts",
    edits: [["(ids === null || ids.has(ticket.id))", "true"]],
    caughtBy: "lists cards by every filter given"
  },
  {
    name: "a new card is numbered by how many cards there are",
    file: "adapters/memory/board.ts",
    edits: [["const number = draft.tickets.reduce((top, other) => Math.max(top, other.number), 0) + 1;", "const number = draft.tickets.length + 1;"]],
    caughtBy: "numbers a new card one past the highest number on the board, archived cards included"
  },
  {
    name: "writes to a board aren't serialised",
    file: "adapters/memory/store.ts",
    edits: [["return data.exclusive(`board:${id}`, async () => {", "return data.exclusive(`board:${id}:${String(Math.random())}`, async () => {"]],
    caughtBy: "twenty cards made at once, through two stores, get twenty different numbers"
  },
  {
    name: "the write lock is let go as soon as a body starts",
    file: "adapters/memory/store.ts",
    edits: [["      return await body();\n", "      return body();\n"]],
    caughtBy: "writes to one board run one at a time, across stores"
  },
  {
    name: "a patch's undefined fields are written as undefined",
    file: "adapters/memory/board.ts",
    edits: [["    if (value !== undefined) Object.assign(record, { [key]: value });", "    Object.assign(record, { [key]: value });"]],
    caughtBy: "changes only the fields a patch names, and returns the record"
  },
  {
    name: "removing a card leaves its events pointing at it",
    file: "adapters/memory/board.ts",
    edits: [["    draft.events = draft.events.map((event) => (event.ticket_id === id ? { ...event, ticket_id: null } : event));\n", ""]],
    caughtBy: "removing a card removes what belongs to it and keeps its history"
  },
  {
    name: "a repeated id is taken",
    file: "adapters/memory/board.ts",
    edits: [['    if (find(records, record.id)) throw new OrbitError("duplicate_id");\n', ""]],
    caughtBy: "refuses duplicates with their codes"
  },
  {
    name: "a card's lane isn't checked",
    file: "adapters/memory/board.ts",
    edits: [['    if (!find(draft.states, id)) throw new OrbitError("invalid_reference");\n', ""]],
    caughtBy: "refuses records naming what the board doesn't have, and takes what it doesn't check"
  },
  {
    name: "removing an unknown relation succeeds",
    file: "adapters/memory/board.ts",
    edits: [['        mustFind(draft.relations, id, "relation_not_found");\n', ""]],
    caughtBy: "updating or removing what isn't there answers its kind's not-found code"
  },
  {
    name: "removing an image keeps its record",
    file: "adapters/memory/board.ts",
    edits: [["        draft.attachments = draft.attachments.filter((attachment) => attachment.id !== id);\n", ""]],
    caughtBy: "removes a lane, an image and relations by id"
  },
  {
    name: "removing an unknown journal entry succeeds",
    file: "adapters/memory/board.ts",
    edits: [['        mustFind(draft.entries, id, "board_entry_not_found");\n', ""]],
    caughtBy: "updating or removing what isn't there answers its kind's not-found code"
  },
  {
    name: "removing a journal entry keeps it",
    file: "adapters/memory/board.ts",
    edits: [["        draft.entries = draft.entries.filter((entry) => entry.id !== id);\n", ""]],
    caughtBy: "removes a journal entry by id, and only that one"
  },
  {
    name: "comments hidden from agents are counted for agents",
    file: "adapters/memory/board.ts",
    edits: [["          if (options.forAgents && comment.omitted_for_ai === 1) continue;\n", ""]],
    caughtBy: "counts each card's comments, leaving out hidden ones and one text when asked"
  },
  {
    name: "after() ignores its limit",
    file: "adapters/memory/board.ts",
    edits: [["events.slice(at + 1, at + 1 + limit)", "events.slice(at + 1)"]],
    caughtBy: "reads events by card, type and time, the newest per card, and those after one"
  },
  {
    name: "clear() keeps the board's events",
    file: "adapters/memory/board.ts",
    edits: [["      Object.assign(draft, emptyTables());", "      Object.assign(draft, { ...emptyTables(), events: draft.events });"]],
    caughtBy: "clear() empties the board, and a write can fill it again"
  },
  {
    name: "relationsInto() answers every cross-board relation",
    file: "adapters/memory/store.ts",
    edits: [[".filter((relation) => relation.target_board_id === boardId)", '.filter((relation) => relation.target_board_id !== "")']],
    caughtBy: "keeps a cross-board relation on its source's board and finds it from the target's"
  },
  {
    name: "search matches the middle of words",
    file: "adapters/memory/search.ts",
    edits: [["have.some((token) => token.startsWith(word))", "have.some((token) => token.includes(word))"]],
    caughtBy: "finds open cards by the start of every word, in any field and case"
  },
  {
    name: "a lone % matches everything, as an unescaped LIKE would",
    file: "adapters/memory/search.ts",
    edits: [[".some((field) => asciiLower(field).includes(literal));", '.some((field) => literal === "%" || asciiLower(field).includes(literal));']],
    caughtBy: "matches a query with no words by its text alone, with % _ and \\ meaning only themselves"
  },
  {
    name: "indexing a card again keeps its first document",
    file: "adapters/memory/board.ts",
    edits: [["        draft.search.set(ticketId, { ...document });", "        if (!draft.search.has(ticketId)) draft.search.set(ticketId, { ...document });"]],
    caughtBy: "a card's document is replaced when indexed again, and gone when removed"
  },
  {
    name: "a write that throws keeps what it did",
    file: "adapters/memory/store.ts",
    edits: [["    return { result, draft, log };\n  } finally {", "    return { result, draft, log };\n  } catch (error) {\n    data.commit(boardId, draft);\n    data.announce(boardId, log);\n    throw error;\n  } finally {"]],
    caughtBy: "a write that throws leaves nothing behind: no record, number, event or index entry"
  },
  {
    name: "reads inside a write see the board as it was when the write began",
    file: "adapters/memory/board.ts",
    edits: [["  const read = reader(() => draft, guard);", "  const start = structuredClone(draft);\n  const read = reader(() => start, guard);"]],
    caughtBy: "a write's own reads see its changes before it commits"
  },
  {
    name: "writes change the committed tables in place",
    file: "adapters/memory/store.ts",
    edits: [["  const draft = structuredClone(base);", "  const draft = base;"]],
    caughtBy: "a read while another caller's write is open never sees that write's changes"
  },
  {
    name: "each call in a read sees the latest commit",
    file: "adapters/memory/store.ts",
    edits: [["      const snapshot = committed();\n      return body(reader(() => snapshot));", "      return body(reader(committed));"]],
    caughtBy: "everything one read sees is one committed state"
  },
  {
    name: "a writer keeps working after its write",
    file: "adapters/memory/store.ts",
    edits: [['    if (!open) throw new OrbitError("write_closed");\n', ""]],
    caughtBy: "a writer refuses every call once its write has settled"
  },
  {
    name: "a write's events are announced last first",
    file: "adapters/memory/store.ts",
    edits: [["    for (const event of log.events) {", "    for (const event of [...log.events].reverse()) {"]],
    caughtBy: "watch() hears every committed event once, in order, from this store and others"
  },
  {
    name: "get() hands out the stored bytes themselves",
    file: "adapters/memory/blobs.ts",
    edits: [["return boards.get(boardId)?.get(path)?.slice() ?? null;", "return boards.get(boardId)?.get(path) ?? null;"]],
    caughtBy: "keeps bytes exactly, by board and path"
  },
  {
    name: "an exclusive put replaces",
    file: "adapters/memory/blobs.ts",
    edits: [['      if (options.exclusive && blobs.has(path)) throw new OrbitError("blob_exists");\n', ""]],
    caughtBy: "replaces bytes, refuses an exclusive put over them, and removes them"
  },
  {
    name: "a path may climb out with ..",
    file: "adapters/memory/blobs.ts",
    edits: [
      ["import { checkBlobPath } from", "import { checkBlobPath as strictPath } from"],
      ["const yieldTurn", 'void strictPath;\nconst checkBlobPath = (path: string): void => {\n  if (path === "" || path.startsWith("/")) throw new OrbitError("invalid_blob_path");\n};\nconst yieldTurn']
    ],
    caughtBy: "refuses paths that leave the board"
  },
  {
    name: "a board record stored before links reads its links as undefined",
    file: "adapters/memory/board.ts",
    edits: [["links: board.links?.map((link) => ({ ...link })) ?? null });", "links: board.links?.map((link) => ({ ...link })) }) as Board;"]],
    caughtBy: "keeps a board's links: null until set, kept by an update without them and by clear() then set, cleared by update({ links: null })"
  },
  {
    name: "a board's links handed out as the stored list itself",
    file: "adapters/memory/board.ts",
    edits: [["links: board.links?.map((link) => ({ ...link })) ?? null });", "links: board.links ?? null });"]],
    caughtBy: "keeps a board's links: null until set, kept by an update without them and by clear() then set, cleared by update({ links: null })"
  },
  {
    name: "a change's actor_id read from the event's actor name alone, never its body",
    file: "adapters/memory/store.ts",
    edits: [["const change = changeOf(boardId, event);", "const change = { ...changeOf(boardId, event), actor_id: event.actor };"]],
    caughtBy: "watch() gives each change its actor_id and actor_type, the event's own words first"
  }
];

interface MemoryModule {
  MemoryData: new () => object;
  createMemoryStore: (data: object) => OrbitStore;
  createMemoryBlobStore: () => BlobStore;
}

async function failing(label: string, mutant: Mutant | null, only?: string): Promise<string[]> {
  const adapter = await load<MemoryModule>(mutate(label, mutant), "adapters/memory/index.ts");
  return failingCases(
    () => {
      const data = new adapter.MemoryData();
      return { open: () => Promise.resolve(adapter.createMemoryStore(data)) };
    },
    () => adapter.createMemoryBlobStore(),
    only
  );
}

afterAll(cleanUp);

describe("the conformance suite catches each mutant of the memory adapter", () => {
  it("passes every case on the adapter copied unchanged", async () => {
    expect(await failing("unchanged", null)).toEqual([]);
  });

  it("names a real case for every mutant, and has a mutant for every case", () => {
    expect(MUTANTS.map((mutant) => mutant.caughtBy).filter((name) => !caseNames.has(name))).toEqual([]);
    expect([...caseNames].filter((name) => !MUTANTS.some((mutant) => mutant.caughtBy === name))).toEqual([]);
  });

  for (const [index, mutant] of MUTANTS.entries()) {
    it(`${mutant.name}: caught by "${mutant.caughtBy}"`, async () => {
      const failed = await failing(`m${String(index)}`, mutant, reportFile ? undefined : mutant.caughtBy);
      report(index, mutant, failed);
      expect(failed).toContain(mutant.caughtBy);
    });
  }
});
