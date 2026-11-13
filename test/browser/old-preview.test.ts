// The browser edition and the old browser preview's database
// (`starscape-orbit-preview`, the schema 1.x and the JavaScript 2.0 made it
// with): a board a person changed comes into the browser edition once per
// origin, before any welcome board; the preview's own untouched board, or no
// old database at all, brings nothing; the old database reads the same after.
// Each case is a fresh origin: a fake-indexeddb factory of its own.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openBrowserOrbit } from "../../src/browser/in-page.ts";
import { FIXTURES } from "../support/old-data.ts";

type Row = Record<string, unknown>;

const OLD_DB = "starscape-orbit-preview";
const OLD_STORES = ["boards", "states", "labels", "tickets", "ticket_labels", "comments", "relations", "board_entries", "events", "meta"];
const exported = JSON.parse(readFileSync(join(FIXTURES, "old-preview.export.json"), "utf8")) as Row & { board: Row };

const request = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => {
      resolve(req.result);
    };
    req.onerror = () => {
      reject(req.error ?? new Error("request failed"));
    };
  });

/** The old preview's database, made as its build made it (version 1, its stores and key paths), holding `records`. */
async function makeOldPreview(records: Record<string, Row[]>): Promise<void> {
  const open = indexedDB.open(OLD_DB, 1);
  open.onupgradeneeded = () => {
    const db = open.result;
    for (const name of OLD_STORES) db.createObjectStore(name, { keyPath: name === "ticket_labels" || name === "meta" ? "key" : "id" });
  };
  const db = await request(open);
  const tx = db.transaction(OLD_STORES, "readwrite");
  for (const [name, rows] of Object.entries(records)) for (const row of rows) tx.objectStore(name).put(row);
  await new Promise<void>((resolve) => {
    tx.oncomplete = () => {
      resolve();
    };
  });
  db.close();
}

/** Every store of the old database and its version, read without changing it. */
async function dumpOldPreview(): Promise<{ version: number; stores: Record<string, unknown[]> }> {
  const db = await request(indexedDB.open(OLD_DB));
  const stores: Record<string, unknown[]> = {};
  for (const name of [...db.objectStoreNames]) stores[name] = await request(db.transaction(name).objectStore(name).getAll());
  const version = db.version;
  db.close();
  return { version, stores };
}

const oldRecords = (): Record<string, Row[]> => ({
  boards: [exported.board],
  ...Object.fromEntries(["states", "labels", "tickets", "ticket_labels", "comments"].map((name) => [name, (exported[name] as Row[] | undefined) ?? []])),
  meta: [{ key: "schema_seeded", value: true }]
});

/** The same board as the preview made it: nothing newer than the board itself. */
function untouched(records: Record<string, Row[]>): Record<string, Row[]> {
  const made = String(exported.board.created_at);
  return Object.fromEntries(
    Object.entries(records).map(([name, rows]) => [
      name,
      rows
        .filter((row) => name !== "tickets" || row.created_at === made)
        .map((row) => ("updated_at" in row ? { ...row, updated_at: made } : row))
    ])
  );
}

async function boardsAndTitles(): Promise<{ id: string; slug: string; titles: string[] }[]> {
  const browser = await openBrowserOrbit({ version: "test" });
  try {
    const { boards } = await browser.client.boards.list();
    const out: { id: string; slug: string; titles: string[] }[] = [];
    for (const board of boards) {
      const data = await browser.client.bootstrap({ board: board.slug });
      out.push({ id: board.id, slug: board.slug, titles: data.tickets.map((ticket) => ticket.title).sort() });
    }
    return out;
  } finally {
    await browser.close();
  }
}

const originalLocation = globalThis.location;
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  Object.defineProperty(globalThis, "location", { configurable: true, value: { origin: "http://orbit.test" } });
});
afterEach(() => {
  Object.defineProperty(globalThis, "location", { configurable: true, value: originalLocation });
});

describe("the old browser preview's board", () => {
  it("comes into the browser edition once, instead of a welcome board, and the old database stays as it was", async () => {
    await makeOldPreview(oldRecords());
    const before = await dumpOldPreview();
    const titles = ((exported.tickets as Row[] | undefined) ?? []).map((ticket) => String(ticket.title)).sort();
    expect(titles).toContain("Fix the gate latch");

    const brought = [{ id: String(exported.board.id), slug: "preview", titles }];
    expect(await boardsAndTitles(), "after the first open").toEqual(brought);
    expect(await boardsAndTitles(), "after a reload").toEqual(brought);
    expect(await dumpOldPreview(), "the old database").toEqual(before);
  });

  it("isn't brought when nobody changed it: the welcome board is made instead", async () => {
    await makeOldPreview(untouched(oldRecords()));
    const before = await dumpOldPreview();
    const boards = await boardsAndTitles();
    expect(boards.map((board) => board.slug)).toEqual(["preview"]);
    expect(boards[0]?.id, "a welcome board of its own, not the old board").not.toBe(exported.board.id);
    expect(await dumpOldPreview()).toEqual(before);
  });

  it("makes no old database where there was none", async () => {
    expect((await boardsAndTitles()).map((board) => board.slug)).toEqual(["preview"]);
    expect((await indexedDB.databases()).map((db) => db.name)).not.toContain(OLD_DB);
  });
});
