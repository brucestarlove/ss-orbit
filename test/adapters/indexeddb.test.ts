// What the IndexedDB adapter promises beyond the conformance suite, over
// fake-indexeddb: a write whose board moved under it (a page whose locks
// don't reach the other tab) is refused, never merged; the browser's own
// failures arrive as the port's codes, with the browser's error as the cause;
// a database a newer Orbit made is refused.

import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { createLocalLocks, openIndexedDbStore } from "../../src/adapters/indexeddb/index.ts";
import type { IndexedDbStore } from "../../src/adapters/indexeddb/index.ts";
import type { Board } from "../../src/core/model.ts";
import type { NewTicket } from "../../src/store/types.ts";

let databases = 0;
const at = (n: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();

function boardRecord(id: string, slug: string): Board {
  return { id, slug, name: slug, repo_url: "", default_branch: "main", project_notes: "", agent_instructions: "", ai_enabled: 1, created_at: at(0), updated_at: at(0), links: null };
}

function newTicket(id: string, boardId: string, stateId: string): NewTicket {
  return {
    id, board_id: boardId, title: id, description: "", type: "task", parent_ticket_id: null, ai_plan: "", plan_artifact_path: "", implementation_summary: "",
    implementation_artifact_path: "", implementation_updates: "", nebula_url: "", state_id: stateId, priority: 2, created_by: "local", created_at: at(1), updated_at: at(1), archived_at: null
  };
}

async function boardOn(store: IndexedDbStore): Promise<void> {
  await store.boards.create(boardRecord("b1", "harbor"), (w) => w.states.insert({ id: "todo", board_id: "b1", name: "Todo", position: 0, is_default: 1, role: null, created_at: at(0) }));
}

describe("a write whose board another tab changed meanwhile", () => {
  it("is refused with storage_busy when the tabs' locks don't reach each other, and the other tab's write stands", async () => {
    const name = `orbit-own-${String(++databases)}`;
    // Each store with locks of its own, as a page without Web Locks would have.
    const here = await openIndexedDbStore({ name, locks: createLocalLocks() });
    const there = await openIndexedDbStore({ name, locks: createLocalLocks() });
    await boardOn(here);
    let release = (): void => undefined;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let opened = (): void => undefined;
    const isOpen = new Promise<void>((resolve) => {
      opened = resolve;
    });
    const mine = (await here.board("b1")).write(async (w) => {
      const card = await w.tickets.create(newTicket("t-here", "b1", "todo"));
      opened();
      await hold;
      return card;
    }).then(
      (card) => ({ card, error: null }),
      (error: unknown) => ({ card: null, error: error as { code?: string } })
    );
    await isOpen;
    const theirs = await (await there.board("b1")).write((w) => w.tickets.create(newTicket("t-there", "b1", "todo")));
    release();
    const outcome = await mine;
    expect(outcome.error?.code, "the write that started first").toBe("storage_busy");
    expect(theirs.number).toBe(1);
    for (const store of [here, there]) {
      const cards = await (await store.board("b1")).read((r) => r.tickets.list());
      expect(cards.map((card) => [card.id, card.number]), "what both tabs read").toEqual([["t-there", 1]]);
    }
    await here.close();
    await there.close();
  });
});

describe("the browser's own failures", () => {
  it("are storage_full for a full disk and storage_failed for the rest, the browser's error kept as the cause", async () => {
    const store = await openIndexedDbStore({ name: `orbit-own-${String(++databases)}`, channel: null });
    await boardOn(store);
    const board = await store.board("b1");
    // The browser aborts the commit's transaction with its error, as a full disk does.
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with apply() below, on its own store
    const realPut = IDBObjectStore.prototype.put;
    let failWith: DOMException | null = null;
    const aborted = new Set<IDBTransaction>();
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
      const tx = this.transaction;
      if (aborted.has(tx)) return {} as IDBRequest<IDBValidKey>;
      if (failWith && tx.mode === "readwrite") {
        const error = failWith;
        failWith = null;
        aborted.add(tx);
        Object.defineProperty(tx, "error", { configurable: true, get: () => error });
        tx.abort();
        return {} as IDBRequest<IDBValidKey>;
      }
      return realPut.apply(this, args);
    });
    try {
      const quota = new DOMException("The quota has been exceeded.", "QuotaExceededError");
      failWith = quota;
      const full = await board.write((w) => w.tickets.create(newTicket("t1", "b1", "todo"))).catch((error: unknown) => error as { code?: string; cause?: unknown });
      expect(full).toMatchObject({ code: "storage_full" });
      expect((full as { cause?: unknown }).cause).toBe(quota);
      const other = new DOMException("Something else.", "UnknownError");
      failWith = other;
      const failed = await board.write((w) => w.tickets.create(newTicket("t2", "b1", "todo"))).catch((error: unknown) => error as { code?: string; cause?: unknown });
      expect(failed).toMatchObject({ code: "storage_failed" });
      expect((failed as { cause?: unknown }).cause).toBe(other);
    } finally {
      put.mockRestore();
    }
    expect(await board.read((r) => r.tickets.list()), "neither write left anything").toEqual([]);
    await board.write((w) => w.tickets.create(newTicket("t3", "b1", "todo")));
    expect((await board.read((r) => r.tickets.list())).map((card) => card.id), "a write once the disk has room").toEqual(["t3"]);
    await store.close();
  });

  it("refuses a database a newer Orbit made with data_from_newer_orbit", async () => {
    const name = `orbit-own-${String(++databases)}`;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name, 99);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => {
        reject(request.error ?? new Error("open failed"));
      };
    });
    await expect(openIndexedDbStore({ name })).rejects.toMatchObject({ code: "data_from_newer_orbit" });
  });
});
