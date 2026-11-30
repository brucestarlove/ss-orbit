// What the SQLite adapter promises beyond the conformance suite: a lock held
// elsewhere never stops the thread, a board another process deletes is
// noticed, the search index is rebuilt once when its shape changes, backups
// are whole copies, bytes are written all at once, a board keeps its folder,
// and a data folder this build can't read is refused without a byte changed.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { openSqliteStore } from "../../src/adapters/sqlite/index.ts";
import type { SqliteStore } from "../../src/adapters/sqlite/index.ts";
import { checkFile } from "../../src/adapters/sqlite/database.ts";
import { APPLICATION_ID, SCHEMA_VERSION } from "../../src/adapters/sqlite/schema.ts";
import { localOwnerActor } from "../../src/core/actors.ts";
import { createOrbitApp } from "../../src/http/app.ts";
import { createOrbit } from "../../src/orbit.ts";
import type { Orbit } from "../../src/orbit.ts";
import { folderState, placeOldOrbit } from "../support/old-data.ts";

const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-sqlite-adapter");
mkdirSync(base, { recursive: true });
const scratch = mkdtempSync(join(base, "run-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});
let made = 0;
const folder = (): string => join(scratch, `data-${String(++made)}`);

/** A store over `dataDir` with Orbit on it, acting as the owner. */
async function orbitOn(dataDir: string, options: Partial<Parameters<typeof openSqliteStore>[0]> = {}): Promise<{ store: SqliteStore; orbit: Orbit; client: ReturnType<Orbit["client"]> }> {
  const store = await openSqliteStore({ dataDir, ...options });
  const orbit = createOrbit({ store, blobs: store.blobs });
  return { store, orbit, client: orbit.client(localOwnerActor()) };
}

/** A folder with boards `slugs`, each with one card, closed again. */
async function folderWith(...slugs: string[]): Promise<{ dataDir: string; ids: Record<string, string> }> {
  const dataDir = folder();
  const { store, client } = await orbitOn(dataDir);
  const ids: Record<string, string> = {};
  for (const slug of slugs) {
    const board = await client.boards.create({ name: slug, slug });
    ids[slug] = board.id;
    await client.tickets.create({ board: slug, title: `First card on ${slug}` });
  }
  await store.close();
  return { dataDir, ids };
}

const dbPathOf = async (store: SqliteStore, id: string): Promise<string> => (await store.boards.get(id))?.db_path ?? "";

describe("a lock another connection holds", () => {
  it("refuses a write with storage_busy after the deadline while the thread keeps running, and lets reads and other requests through", async () => {
    const { dataDir, ids } = await folderWith("harbor");
    const { store, orbit } = await orbitOn(dataDir, { busyTimeoutMs: 400 });
    const board = await store.board(ids.harbor ?? "");
    const holder = new DatabaseSync(await dbPathOf(store, ids.harbor ?? ""));
    holder.exec("BEGIN IMMEDIATE");
    try {
      let ticks = 0;
      const timer = setInterval(() => {
        ticks += 1;
      }, 10);
      const started = Date.now();
      const writing = board.write((w) => w.board.update({ name: "Renamed" })).then(
        () => null,
        (error: unknown) => error
      );
      const read = await board.read((r) => r.tickets.list());
      expect(read.length, "a read while the write waits").toBe(1);
      const app = createOrbitApp(orbit);
      expect((await app.fetch(new Request("http://orbit.test/api/health"))).status, "another request meanwhile").toBe(200);
      const viaHttp = await app.fetch(new Request("http://orbit.test/api/tickets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ board: "harbor", title: "Blocked" }) }));
      expect(viaHttp.status, "a write through the JSON API").toBe(503);
      expect(((await viaHttp.json()) as { error?: unknown }).error).toBe("storage_busy");
      expect(await writing, "the write itself").toMatchObject({ code: "storage_busy" });
      clearInterval(timer);
      const waited = Date.now() - started;
      expect(waited, "it waited for the deadline").toBeGreaterThanOrEqual(300);
      expect(ticks, `timer ticks while it waited ${String(waited)} ms`).toBeGreaterThan(waited / 10 / 3);
    } finally {
      holder.exec("ROLLBACK");
      holder.close();
    }
    await board.write((w) => w.board.update({ name: "Renamed" }));
    expect((await store.boards.get(ids.harbor ?? ""))?.name, "the write once the lock is let go").toBe("Renamed");
    await store.close();
  });
});

describe("a board another store removes", () => {
  it("answers board_not_found on this store's next read, and a board made again in its place is read afresh", async () => {
    const { dataDir, ids } = await folderWith("harbor");
    const here = await openSqliteStore({ dataDir });
    const there = await orbitOn(dataDir);
    const id = ids.harbor ?? "";
    const board = await here.board(id);
    expect((await board.read((r) => r.tickets.list())).length).toBe(1);
    await there.client.boards.remove("harbor", { confirm_slug: "harbor" });
    await expect(board.read((r) => r.tickets.list()), "a read through the board opened before").rejects.toMatchObject({ code: "board_not_found" });
    await expect(here.board(id)).rejects.toMatchObject({ code: "board_not_found" });
    const record = { id, slug: "harbor", name: "Harbor again", repo_url: "", default_branch: "main", project_notes: "", agent_instructions: "", ai_enabled: 1 as const, created_at: new Date(0).toISOString(), updated_at: new Date(0).toISOString(), links: null };
    await there.store.boards.create(record, () => Promise.resolve());
    await expect(board.read((r) => r.tickets.list()), "the old handle stays gone").rejects.toMatchObject({ code: "board_not_found" });
    expect(await (await here.board(id)).read((r) => r.tickets.list()), "the board made again, empty").toEqual([]);
    await here.close();
    await there.store.close();
  });
});

describe("the search index", () => {
  it("is rebuilt from its own documents, once, when its shape's version changes", async () => {
    const dataDir = folder();
    const { store, client } = await orbitOn(dataDir);
    const board = await client.boards.create({ name: "Harbor", slug: "harbor" });
    await client.tickets.create({ board: "harbor", title: "Rename snake_case keys" });
    const dbPath = await dbPathOf(store, board.id);
    await store.close();
    // An index of an older shape: the default tokenizer, which splits words at _.
    const raw = new DatabaseSync(dbPath);
    const documents = raw.prepare("SELECT rowid, title, description, type, details, comments FROM search").all();
    raw.exec("DROP TABLE search; CREATE VIRTUAL TABLE search USING fts5 (title, description, type, details, comments);");
    for (const d of documents) raw.prepare("INSERT INTO search (rowid, title, description, type, details, comments) VALUES (?, ?, ?, ?, ?, ?)").run(d.rowid ?? null, d.title ?? "", d.description ?? "", d.type ?? "", d.details ?? "", d.comments ?? "");
    raw.exec("UPDATE meta SET value = '0' WHERE key = 'search_index_version'");
    expect(raw.prepare("SELECT count(*) AS n FROM search WHERE search MATCH 'case'").get()?.n, "the old shape finds the word after the _").toBe(1);
    raw.close();

    const again = await orbitOn(dataDir);
    const hits = async (query: string): Promise<number> => (await again.client.search({ board: "harbor" }, { q: query })).results.length;
    expect(await hits("snake_c"), "found by the start of the joined word").toBe(1);
    expect(await hits("case"), "the rebuilt index keeps snake_case one word").toBe(0);
    await again.store.close();
    const check = new DatabaseSync(dbPath, { readOnly: true });
    expect(check.prepare("SELECT value FROM meta WHERE key = 'search_index_version'").get()?.value, "its version now").not.toBe("0");
    check.close();
  });
});

describe("backups", () => {
  it("are whole copies that open, made once a day when asked, the newest kept, none left half written", async () => {
    const { dataDir, ids } = await folderWith("harbor");
    let now = new Date("2026-03-01T10:00:00Z");
    const store = await openSqliteStore({ dataDir, backupRetention: 2, now: () => now });
    const id = ids.harbor ?? "";
    const first = await store.backups.board(id, "before-delete");
    expect(first).toBeTruthy();
    expect(checkFile(first ?? ""), "the copy is v2's").toBe(true);
    const copy = new DatabaseSync(first ?? "", { readOnly: true });
    expect([copy.prepare("PRAGMA application_id").get()?.application_id, copy.prepare("PRAGMA user_version").get()?.user_version]).toEqual([APPLICATION_ID, SCHEMA_VERSION]);
    expect(copy.prepare("SELECT title FROM tickets").all().map((row) => row.title)).toEqual(["First card on harbor"]);
    copy.close();
    expect(await store.backups.board(id, "daily", { oncePerDay: true }), "today has one").toBeNull();
    for (const day of ["2026-03-02", "2026-03-03", "2026-03-04"]) {
      now = new Date(`${day}T10:00:00Z`);
      expect(await store.backups.board(id, "daily", { oncePerDay: true })).toBeTruthy();
    }
    expect(await store.backups.directory("daily")).toBeTruthy();
    const dir = dirname(first ?? "");
    const copies = readdirSync(dir).filter((name) => name.endsWith(".board.db"));
    expect(copies.map((name) => name.slice(0, 10)), "the newest two").toEqual(["2026-03-03", "2026-03-04"]);
    expect(readdirSync(dir).filter((name) => name.includes(".partial")), "nothing half written").toEqual([]);
    await store.close();
  });
});

describe("bytes beside a board", () => {
  it("are replaced whole: a put that fails leaves the old bytes, and of two exclusive puts at once exactly one wins", async () => {
    const { dataDir, ids } = await folderWith("harbor");
    const store = await openSqliteStore({ dataDir });
    const id = ids.harbor ?? "";
    await store.blobs.put(id, "attachments/a.png", new Uint8Array([1, 2, 3]));
    await expect(store.blobs.put(id, "attachments/a.png", {} as Uint8Array), "a put whose bytes can't be written").rejects.toMatchObject({ code: "storage_failed" });
    expect([...((await store.blobs.get(id, "attachments/a.png")) ?? [])], "the old bytes").toEqual([1, 2, 3]);
    const attachments = join(dirname(await dbPathOf(store, id)), "attachments");
    expect(readdirSync(attachments), "no temporary file left").toEqual(["a.png"]);
    const results = await Promise.allSettled([1, 2, 3].map((n) => store.blobs.put(id, "attachments/b.png", new Uint8Array([n]), { exclusive: true })));
    expect(results.filter((result) => result.status === "fulfilled").length, "puts that won").toBe(1);
    expect(results.filter((result) => result.status === "rejected").map((result) => (result).reason as { code?: string }).map((error) => error.code)).toEqual(["blob_exists", "blob_exists"]);
    await store.close();
  });
});

describe("a board's folder", () => {
  it("is named once, kept when the slug changes, never shared, never left by a board that wasn't made, and moves with the data folder", async () => {
    const dataDir = folder();
    const { store, client } = await orbitOn(dataDir);
    const harbor = await client.boards.create({ name: "Harbor", slug: "harbor" });
    await (await store.board(harbor.id)).write((w) => w.board.update({ slug: "lights" }));
    expect(await dbPathOf(store, harbor.id), "kept when the slug changes").toBe(join(dataDir, "boards", "harbor", "board.db"));
    const second = await client.boards.create({ name: "Harbor", slug: "harbor" });
    expect(await dbPathOf(store, second.id), "a slug whose folder is in use").toBe(join(dataDir, "boards", "harbor-2", "board.db"));
    mkdirSync(join(dataDir, "boards", "side"));
    writeFileSync(join(dataDir, "boards", "side", "notes.txt"), "someone's file");
    const side = await client.boards.create({ name: "Side", slug: "side" });
    expect(await dbPathOf(store, side.id), "a folder that isn't empty").toBe(join(dataDir, "boards", "side-2", "board.db"));
    const record = { id: "never", slug: "never", name: "Never", repo_url: "", default_branch: "main", project_notes: "", agent_instructions: "", ai_enabled: 1 as const, created_at: new Date(0).toISOString(), updated_at: new Date(0).toISOString(), links: null };
    await expect(store.boards.create(record, () => Promise.reject(new Error("first write failed")))).rejects.toThrow("first write failed");
    expect(existsSync(join(dataDir, "boards", "never")), "no folder for a board that wasn't made").toBe(false);
    await store.close();

    const moved = `${dataDir}-moved`;
    renameSync(dataDir, moved);
    const after = await orbitOn(moved);
    expect((await after.client.boards.list()).boards.map((board) => board.slug).sort()).toEqual(["harbor", "lights", "side"]);
    expect(await dbPathOf(after.store, harbor.id)).toBe(join(moved, "boards", "harbor", "board.db"));
    await after.store.close();
  });
});

describe("a data folder this build can't read", () => {
  it.each(["1.4.1", "2.0"] as const)("of %s is refused with data_needs_migration, and not a byte, file or time of it changes", async (build) => {
    const old = placeOldOrbit(build, join(scratch, `old-${build}-${String(++made)}`), { crashed: true });
    const before = folderState(old.root);
    await expect(openSqliteStore({ dataDir: old.data })).rejects.toMatchObject({ code: "data_needs_migration" });
    expect(folderState(old.root)).toEqual(before);
  });

  it("refuses one old board's file in a v2 folder, and a folder of a newer schema", async () => {
    const { dataDir, ids } = await folderWith("harbor", "side");
    const store = await openSqliteStore({ dataDir });
    const oldBoard = placeOldOrbit("2.0", join(scratch, `old-board-${String(++made)}`));
    const harborFile = await dbPathOf(store, ids.harbor ?? "");
    await store.close();
    copyFileSync(join(oldBoard.data, "boards", "harbor", "board.db"), harborFile);
    for (const suffix of ["-wal", "-shm"]) rmSync(harborFile + suffix, { force: true });
    const before = folderState(dataDir);
    const again = await openSqliteStore({ dataDir });
    await expect(again.board(ids.harbor ?? "")).rejects.toMatchObject({ code: "data_needs_migration" });
    expect((await (await again.board(ids.side ?? "")).read((r) => r.tickets.list())).length, "the other board").toBe(1);
    await again.close();
    const after = folderState(dataDir);
    expect(after[harborFile.slice(dataDir.length + 1)], "the old board's file").toEqual(before[harborFile.slice(dataDir.length + 1)]);

    const newer = (await folderWith("harbor")).dataDir;
    const registry = new DatabaseSync(join(newer, "registry.db"));
    registry.exec(`PRAGMA user_version = ${String(SCHEMA_VERSION + 1)}`);
    registry.close();
    const newerBefore = folderState(newer);
    await expect(openSqliteStore({ dataDir: newer })).rejects.toMatchObject({ code: "data_from_newer_orbit" });
    expect(folderState(newer)).toEqual(newerBefore);
  });
});

describe("a board whose file is gone", () => {
  it("answers board_file_missing, naming the board and the way out but no path, while the other boards work, and can be deleted", async () => {
    const { dataDir, ids } = await folderWith("harbor", "side");
    for (const suffix of ["", "-wal", "-shm"]) rmSync(join(dataDir, "boards", "harbor", `board.db${suffix}`), { force: true });
    const { store, orbit, client } = await orbitOn(dataDir);
    const refusal = await store.board(ids.harbor ?? "").then(
      () => null,
      (error: unknown) => error as { code?: string; message?: string }
    );
    expect(refusal?.code).toBe("board_file_missing");
    expect(refusal?.message).toContain('Board "harbor"');
    expect(refusal?.message).toContain("backup");
    expect(refusal?.message).not.toContain(dataDir);
    const app = createOrbitApp(orbit);
    const answer = await app.fetch(new Request("http://orbit.test/api/bootstrap?board=harbor", { headers: { "x-orbit-actor-type": "agent", "x-orbit-agent-name": "crea" } }));
    expect(answer.status).toBe(409);
    const body = await answer.text();
    expect(body).toContain("board_file_missing");
    expect(body, "no path for an agent").not.toContain(dataDir);
    expect((await client.bootstrap({ board: "side" })).tickets.length, "the other board").toBe(1);
    expect((await client.boards.list()).boards.map((board) => board.slug).sort(), "still listed").toEqual(["harbor", "side"]);
    expect(existsSync(join(dataDir, "boards", "harbor", "board.db")), "nothing made in its place").toBe(false);
    await client.boards.remove("harbor", { confirm_slug: "harbor" });
    expect((await client.boards.list()).boards.map((board) => board.slug)).toEqual(["side"]);
    await store.close();
  });
});
