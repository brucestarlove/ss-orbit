// A board's links in SQLite: one JSON value under the key `links` in the
// board file's own `meta` table, so the board table and the file's schema
// version stay as Orbit 2.0.5 knows them and 2.0.5 still opens the folder.
// What a file holds is read with node:sqlite directly, with the store closed;
// what the store answers is read through Orbit. The board's backups are whole
// copies of that file, so they carry the links, and a copy put back brings
// them back.

import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { openSqliteStore } from "../../src/adapters/sqlite/index.ts";
import type { SqliteStore } from "../../src/adapters/sqlite/index.ts";
import { SCHEMA_VERSION } from "../../src/adapters/sqlite/schema.ts";
import { localOwnerActor } from "../../src/core/actors.ts";
import type { BoardLink } from "../../src/core/model.ts";
import { createOrbit } from "../../src/orbit.ts";
import type { Orbit } from "../../src/orbit.ts";

const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-sqlite-links");
mkdirSync(base, { recursive: true });
const scratch = mkdtempSync(join(base, "run-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});
let made = 0;
const folder = (): string => join(scratch, `data-${String(++made)}`);

/** The board table's columns as Orbit 2.0.5 made them: the links are no column. */
const BOARD_COLUMNS_205 = ["id", "slug", "name", "repo_url", "default_branch", "project_notes", "agent_instructions", "ai_enabled", "created_at", "updated_at"];
/** Orbit 2.0.5's schema version for a board file; a newer one would stop it opening the folder. */
const SCHEMA_VERSION_205 = 1;

const LINKS: BoardLink[] = [
  { id: "docs", name: "Docs", url: "https://example.com/docs" },
  { id: "chart", name: "Chart", url: "http://example.org/chart?week=12" }
];

async function orbitOn(dataDir: string): Promise<{ store: SqliteStore; orbit: Orbit; client: ReturnType<Orbit["client"]> }> {
  const store = await openSqliteStore({ dataDir });
  const orbit = createOrbit({ store, blobs: store.blobs });
  return { store, orbit, client: orbit.client(localOwnerActor()) };
}

/** A folder with board `harbor`, its links set to `links` unless null, closed again; with its id and file. */
async function harbor(links: BoardLink[] | null = LINKS): Promise<{ dataDir: string; id: string; file: string }> {
  const dataDir = folder();
  const { store, client } = await orbitOn(dataDir);
  const board = await client.boards.create({ name: "Harbor", slug: "harbor" });
  await client.tickets.create({ board: "harbor", title: "Relight the lamp" });
  if (links) await client.boards.update("harbor", { links });
  const file = (await store.boards.get(board.id))?.db_path ?? "";
  await store.close();
  expect(file, "the board's file").toMatch(/\.db$/);
  return { dataDir, id: board.id, file };
}

/** Runs `body` on the file with node:sqlite, as another program would. */
function inFile<T>(file: string, body: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    return body(db);
  } finally {
    db.close();
  }
}

const metaRow = (db: DatabaseSync): unknown => db.prepare("SELECT value FROM meta WHERE key = 'links'").get()?.value ?? null;

async function linksThroughOrbit(dataDir: string, id: string): Promise<BoardLink[] | null> {
  const store = await openSqliteStore({ dataDir });
  try {
    return await (await store.board(id)).read(async (r) => (await r.board.get()).links);
  } finally {
    await store.close();
  }
}

describe("a board's links in the board's file", () => {
  it("are one JSON value in meta, with the board table and user_version as 2.0.5 had them, and null removes the row", async () => {
    expect(SCHEMA_VERSION, "this build's schema version").toBe(SCHEMA_VERSION_205);
    const { dataDir, id, file } = await harbor();
    inFile(file, (db) => {
      expect(db.prepare("PRAGMA table_info(board)").all().map((column) => column.name)).toEqual(BOARD_COLUMNS_205);
      expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(SCHEMA_VERSION_205);
      expect(JSON.parse(String(metaRow(db))), "the row holds the list").toEqual(LINKS);
    });
    expect(await linksThroughOrbit(dataDir, id)).toEqual(LINKS);

    const { store, client } = await orbitOn(dataDir);
    expect((await client.boards.update("harbor", { links: null })).links).toBeNull();
    await store.close();
    inFile(file, (db) => {
      expect(metaRow(db), "null leaves no row").toBeNull();
      expect(db.prepare("SELECT key FROM meta").all().map((row) => row.key), "the file's own meta stays").toEqual(["search_index_version"]);
    });
    expect(await linksThroughOrbit(dataDir, id)).toBeNull();
  });

  it("read as null when the value isn't a JSON list, and that value survives a rename untouched", async () => {
    const { dataDir, id, file } = await harbor(null);
    for (const odd of ["not json {", '{"id":"docs"}']) {
      inFile(file, (db) => db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('links', ?)").run(odd));
      expect(await linksThroughOrbit(dataDir, id), odd).toBeNull();
      const { store, client } = await orbitOn(dataDir);
      await client.boards.update("harbor", { name: `Harbor ${odd.length}` });
      await store.close();
      inFile(file, (db) => {
        expect(db.prepare("SELECT name FROM board").get()?.name, "the rename landed").toBe(`Harbor ${odd.length}`);
        expect(metaRow(db), "the odd value is left as it was").toBe(odd);
      });
    }
  });

  it("read back from a list edited by hand with only its good links, at most 24, the same on every read", async () => {
    const { dataDir, id, file } = await harbor(null);
    const good = (n: number): BoardLink => ({ id: `good-${String(n)}`, name: `Good ${String(n)}`, url: `https://example.com/${String(n)}` });
    const edited = [
      good(1),
      { id: "script", name: "Script", url: "javascript:alert(1)" },
      { id: "data", name: "Data", url: "data:text/html,hi" },
      { id: "relative", name: "Relative", url: "/elsewhere" },
      { name: "No id", url: "https://example.com/no-id" },
      { id: "bad id!", name: "Bad id", url: "https://example.com/bad-id" },
      { ...good(1), name: "Same id again" },
      { id: "long-name", name: "n".repeat(61), url: "https://example.com/long" },
      { id: "long-url", name: "Long", url: `https://example.com/${"u".repeat(2000)}` },
      { id: "no-name", name: "  ", url: "https://example.com/blank" },
      "a string",
      null,
      ...Array.from({ length: 30 }, (_, n) => good(n + 2))
    ];
    inFile(file, (db) => db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('links', ?)").run(JSON.stringify(edited)));
    const expected = Array.from({ length: 24 }, (_, n) => good(n + 1));
    expect(await linksThroughOrbit(dataDir, id)).toEqual(expected);
    expect(await linksThroughOrbit(dataDir, id), "a second read").toEqual(expected);
  });
});

describe("a board's backups", () => {
  const copyOf = (dataDir: string, id: string, reason: string): string => {
    const dir = join(dataDir, "backups", "boards", id);
    const copies = readdirSync(dir).filter((name) => name.includes(reason) && name.endsWith(".board.db"));
    expect(copies, `one ${reason} copy`).toHaveLength(1);
    return join(dir, copies[0] ?? "");
  };

  it("the copy before a replace holds the links the replace changed, and put back brings them back", async () => {
    const { dataDir, id, file } = await harbor();
    const { store, client } = await orbitOn(dataDir);
    const exported = (await client.boards.export("harbor")) as { board: Record<string, unknown> };
    const other = [{ id: "other", name: "Other", url: "https://example.net/other" }];
    await client.boards.import({ board: "harbor", replace_existing: true, snapshot: { ...exported, board: { ...exported.board, links: other } } });
    expect((await store.board(id).then((board) => board.read((r) => r.board.get()))).links, "the replace took the file's list").toEqual(other);
    await store.close();
    const copy = copyOf(dataDir, id, "pre-import-replace");
    inFile(copy, (db) => {
      expect(JSON.parse(String(metaRow(db)))).toEqual(LINKS);
    });

    // Put back as a person would: the copy over the board's file, with the old file's journal gone.
    rmSync(`${file}-wal`, { force: true });
    rmSync(`${file}-shm`, { force: true });
    copyFileSync(copy, file);
    expect(await linksThroughOrbit(dataDir, id)).toEqual(LINKS);
  });

  it("the copy before a delete holds the links", async () => {
    const { dataDir, id } = await harbor();
    const { store, client } = await orbitOn(dataDir);
    await client.boards.remove("harbor", { confirm_slug: "harbor" });
    expect((await client.boards.list()).boards, "the board is gone").toEqual([]);
    await store.close();
    inFile(copyOf(dataDir, id, "pre-board-delete"), (db) => {
      expect(JSON.parse(String(metaRow(db)))).toEqual(LINKS);
      expect(db.prepare("SELECT title FROM tickets").all().map((row) => row.title), "and the rest of the board").toEqual(["Relight the lamp"]);
    });
  });
});
