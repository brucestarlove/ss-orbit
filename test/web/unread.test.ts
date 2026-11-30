// @vitest-environment jsdom
// A card's unread count, kept in this browser (web/src/lib/unread.ts): what is
// stored under a board's key and read back after a reload (older Orbits wrote
// a bare time per card), the first visit that marks every card read, the card
// that appears afterwards, and storage that refuses.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Unread = typeof import("../../web/src/lib/unread.ts");

/** The module afresh, so what it cached from storage is read again, as after a page load. */
async function freshModule(): Promise<Unread> {
  vi.resetModules();
  return await import("../../web/src/lib/unread.ts");
}

const READ = (board: string): string => `mab_card_read:${board}`;
const SEEDED = (board: string): string => `mab_card_read_seeded:${board}`;
const stored = (board: string): Record<string, { readAt: string | null; count: number }> => JSON.parse(localStorage.getItem(READ(board)) ?? "{}") as Record<string, { readAt: string | null; count: number }>;

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("reading what is stored", () => {
  it("an older Orbit's bare time per card is a read card, and a count is kept as it was", async () => {
    localStorage.setItem(READ("b1"), JSON.stringify({ old: "2026-01-01T00:00:00.000Z", counted: { readAt: "2026-01-02T00:00:00.000Z", count: 3 }, junk: { readAt: 5, count: "many" }, nothing: null }));
    const { unreadCount } = await freshModule();
    expect(unreadCount("b1", "old")).toBe(0);
    expect(unreadCount("b1", "counted")).toBe(3);
    expect(unreadCount("b1", "junk"), "a count that isn't a number is none").toBe(0);
    expect(unreadCount("b1", "nothing")).toBe(0);
    const { markRead } = await freshModule();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    markRead("b1", "old", "2025-12-31T00:00:00.000Z");
    expect(setItem, "the bare time was kept as the time it was read").not.toHaveBeenCalled();
  });

  it("an unreadable stored copy starts empty and doesn't stop the app", async () => {
    localStorage.setItem(READ("b2"), "{not json");
    const { unreadCount, bumpUnread } = await freshModule();
    expect(unreadCount("b2", "t1")).toBe(0);
    bumpUnread("b2", "t1");
    expect(unreadCount("b2", "t1")).toBe(1);
    expect(stored("b2").t1?.count, "and what it keeps from here is written properly").toBe(1);
  });

  it("a count survives a reload of the page", async () => {
    const first = await freshModule();
    first.bumpUnread("b3", "t1");
    first.bumpUnread("b3", "t1");
    const after = await freshModule();
    expect(after.unreadCount("b3", "t1")).toBe(2);
  });
});

describe("the first visit and the cards that come after", () => {
  it("the first time a board is seen every card on it is read; a card that appears later counts one", async () => {
    const { seedReadIfNeeded, unreadCount, markRead } = await freshModule();
    expect(unreadCount("b4", "early"), "before the board is seen, nothing is new").toBe(0);

    seedReadIfNeeded("b4", [{ id: "early", updated_at: "2026-01-01T00:00:00.000Z" }, { id: "no-time" }]);
    expect(unreadCount("b4", "early")).toBe(0);
    expect(localStorage.getItem(SEEDED("b4"))).toBe("1");
    expect(unreadCount("b4", "later"), "a card that came after the first look").toBe(1);

    markRead("b4", "later", "2026-02-01T00:00:00.000Z");
    expect(unreadCount("b4", "later"), "read once opened").toBe(0);
  });

  it("is done once: a board seen again doesn't read what is new", async () => {
    const { seedReadIfNeeded, unreadCount } = await freshModule();
    seedReadIfNeeded("b5", [{ id: "a", updated_at: "2026-01-01T00:00:00.000Z" }]);
    seedReadIfNeeded("b5", [{ id: "a", updated_at: "2026-01-01T00:00:00.000Z" }, { id: "b", updated_at: "2026-01-02T00:00:00.000Z" }]);
    expect(unreadCount("b5", "b")).toBe(1);

    const reloaded = await freshModule();
    reloaded.seedReadIfNeeded("b5", [{ id: "c", updated_at: "2026-01-03T00:00:00.000Z" }]);
    expect(reloaded.unreadCount("b5", "c"), "nor after a reload").toBe(1);
  });

  it("each board is its own: one board's cards don't read another's", async () => {
    const { seedReadIfNeeded, bumpUnread, unreadCount } = await freshModule();
    seedReadIfNeeded("b6", [{ id: "t", updated_at: "2026-01-01T00:00:00.000Z" }]);
    seedReadIfNeeded("b7", [{ id: "t", updated_at: "2026-01-01T00:00:00.000Z" }]);
    bumpUnread("b6", "t");
    expect(unreadCount("b6", "t")).toBe(1);
    expect(unreadCount("b7", "t")).toBe(0);
  });
});

describe("counting, reading and forgetting", () => {
  it("each change counts one; reading sets it to none and keeps the time; forgetting removes the card", async () => {
    const { bumpUnread, markRead, clearUnread, unreadCount } = await freshModule();
    bumpUnread("b8", "t");
    bumpUnread("b8", "t");
    expect(unreadCount("b8", "t")).toBe(2);
    expect(stored("b8").t).toEqual({ readAt: null, count: 2 });

    markRead("b8", "t", "2026-03-01T00:00:00.000Z");
    expect(unreadCount("b8", "t")).toBe(0);
    expect(stored("b8").t).toEqual({ readAt: "2026-03-01T00:00:00.000Z", count: 0 });

    clearUnread("b8", "t");
    expect(Object.keys(stored("b8"))).not.toContain("t");
  });

  it("a card already read after a time isn't written again for an older one", async () => {
    const { markRead } = await freshModule();
    markRead("b9", "t", "2026-03-01T00:00:00.000Z");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    markRead("b9", "t", "2026-02-01T00:00:00.000Z");
    expect(setItem, "nothing to write").not.toHaveBeenCalled();
    expect(stored("b9").t?.readAt).toBe("2026-03-01T00:00:00.000Z");
    markRead("b9", "t", "2026-04-01T00:00:00.000Z");
    expect(setItem, "control: a later time is written").toHaveBeenCalled();
    expect(stored("b9").t?.readAt).toBe("2026-04-01T00:00:00.000Z");
  });

  it("a missing board or card id counts and writes nothing", async () => {
    const { bumpUnread, markRead, clearUnread, unreadCount } = await freshModule();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    bumpUnread("", "t");
    bumpUnread("b10", "");
    markRead("", "t");
    clearUnread("b10", "");
    expect(unreadCount("", "t")).toBe(0);
    expect(setItem).not.toHaveBeenCalled();
    bumpUnread("b10", "t");
    expect(setItem, "control").toHaveBeenCalled();
  });

  it("storage that refuses to be written still counts, for this visit", async () => {
    const { bumpUnread, unreadCount, seedReadIfNeeded } = await freshModule();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(() => {
      seedReadIfNeeded("b11", [{ id: "t", updated_at: "2026-01-01T00:00:00.000Z" }]);
      bumpUnread("b11", "t");
    }).not.toThrow();
    expect(unreadCount("b11", "t")).toBe(1);
  });
});
