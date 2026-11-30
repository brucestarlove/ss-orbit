// @vitest-environment jsdom
// What the board shows the moment a write answers, before the live re-read
// (and with the live stream down): the card in place, every card's epic line
// and every epic's count of cards inside worked out again, and a card nothing
// touched kept as the same object, so a big board redraws only what changed.
// OrbitApp over the in-process client on the memory store.

// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- the build's globals, a script file with nothing to import
/// <reference path="../../web/src/env.d.ts" />
import { describe, expect, it, vi } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { localOwnerActor } from "../../src/core/actors.ts";
import { createOrbit } from "../../src/orbit.ts";
import type { BoardChange } from "../../src/core/model.ts";
import { OrbitApp } from "../../web/src/orbit/app.ts";
import { tabId } from "../../web/src/lib/tab.ts";
import { unreadCount } from "../../web/src/lib/unread.ts";
import { toast } from "../../web/src/ui/toast.ts";

// What Vite defines when it builds the app.
vi.hoisted(() => {
  Object.assign(globalThis, { __ORBIT_EDITION__: "full", __ORBIT_VERSION__: "test" });
});

async function appWithBoard(): Promise<{ app: OrbitApp; client: ReturnType<ReturnType<typeof createOrbit>["client"]>; ids: { epic: string; card: string; other: string } }> {
  const orbit = createOrbit({ store: createMemoryStore(new MemoryData()), blobs: createMemoryBlobStore() });
  const client = orbit.client(localOwnerActor());
  await client.boards.create({ name: "Harbor", slug: "harbor" });
  const epic = await client.tickets.create({ board: "harbor", title: "Relight the harbor", type: "epic" });
  const card = await client.tickets.create({ board: "harbor", title: "Order the glass" });
  const other = await client.tickets.create({ board: "harbor", title: "Paint the door" });
  const app = new OrbitApp(client);
  await app.load();
  return { app, client, ids: { epic: epic.id, card: card.id, other: other.id } };
}

const shown = (app: OrbitApp, id: string) => app.board.getState().data?.tickets.find((ticket) => ticket.id === id);

describe("a write's answer on the board", () => {
  it("sets a card's epic: the card's line and the epic's count show at once, and an untouched card stays the same object", async () => {
    const { app, client, ids } = await appWithBoard();
    const untouched = shown(app, ids.other);
    expect(shown(app, ids.epic)?.child_count).toBe(0);

    const answer = await client.tickets.update(ids.card, { parent_ticket_id: ids.epic }, { board: "harbor" });
    app.upsertTicket({ ...answer, parent_ticket: null });

    expect(shown(app, ids.card)?.parent_ticket?.title, "the card's epic line").toBe("Relight the harbor");
    expect(shown(app, ids.epic)?.child_count, "the epic's count").toBe(1);
    expect(shown(app, ids.other), "a card nothing touched").toBe(untouched);
  });

  it("renames an epic: every card inside it shows the new name at once", async () => {
    const { app, client, ids } = await appWithBoard();
    app.upsertTicket(await client.tickets.update(ids.card, { parent_ticket_id: ids.epic }, { board: "harbor" }));
    app.upsertTicket(await client.tickets.update(ids.epic, { title: "Relight the north harbor" }, { board: "harbor" }));
    expect(shown(app, ids.card)?.parent_ticket?.title).toBe("Relight the north harbor");
  });

  it("takes a card out of its epic: the line goes and the count drops at once", async () => {
    const { app, client, ids } = await appWithBoard();
    app.upsertTicket(await client.tickets.update(ids.card, { parent_ticket_id: ids.epic }, { board: "harbor" }));
    const answer = await client.tickets.update(ids.card, { parent_ticket_id: null }, { board: "harbor" });
    app.upsertTicket({ ...answer, parent_ticket: shown(app, ids.card)?.parent_ticket ?? null });
    expect(shown(app, ids.card)?.parent_ticket ?? null).toBeNull();
    expect(shown(app, ids.epic)?.child_count).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// What a change heard from the live stream does to a card's unread dot and to
// the toast. The stream is a stub that keeps the listener the app gave it, so a
// test can hand the app any change; the board itself is the real one.

type Client = ReturnType<ReturnType<typeof createOrbit>["client"]>;

async function appHearing(): Promise<{ app: OrbitApp; client: Client; boardId: string; cardId: string; hear: (change: Partial<BoardChange> & { type: BoardChange["type"] }) => void }> {
  const { client, ids } = await appWithBoard();
  let listener: ((change: BoardChange) => void) | null = null;
  const stream = new Proxy(client, {
    get: (target, key, receiver) => (key === "changes" ? (_board: string, on: (change: BoardChange) => void) => { listener = on; return () => undefined; } : Reflect.get(target, key, receiver) as unknown)
  });
  const app = new OrbitApp(stream);
  await app.load();
  const boardId = app.board.getState().boardId;
  let n = 0;
  const hear = (change: Partial<BoardChange> & { type: BoardChange["type"] }): void => {
    n += 1;
    if (!listener) throw new Error("the app opened no stream");
    listener({ id: `c${n}`, ticket_id: ids.card, board_id: boardId, actor: "Somebody", actor_id: "a1", actor_type: "human", data: {}, timestamp: new Date(Date.now() + n * 1000).toISOString(), ...change });
  };
  return { app, client, boardId, cardId: ids.card, hear };
}

describe("the unread dot follows the glow", () => {
  it("a change from another tab or device, or from an agent, leaves a count; this tab's own change reads the card", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      localStorage.clear();
      const { boardId, cardId, hear } = await appHearing();
      expect(unreadCount(boardId, cardId), "a card seen when the board was first read").toBe(0);

      hear({ type: "ticket_updated", tab: "another-tab-of-the-same-person", data: { title: "x" } });
      expect(unreadCount(boardId, cardId), "the person's other tab").toBe(1);
      hear({ type: "comment_created", actor_type: "agent" });
      expect(unreadCount(boardId, cardId), "an agent's change carries no tab").toBe(2);

      hear({ type: "ticket_updated", tab: tabId, data: { title: "y" } });
      expect(unreadCount(boardId, cardId), "this very tab's change reads the card").toBe(0);

      hear({ type: "state_changed", tab: "another-tab-of-the-same-person" });
      expect(unreadCount(boardId, cardId), "and the next change from elsewhere counts again").toBe(1);
      vi.clearAllTimers();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a change that doesn't touch a card as its person sees it leaves no count; a deleted card's entry goes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      localStorage.clear();
      const { boardId, cardId, hear } = await appHearing();
      hear({ type: "ticket_updated", tab: "elsewhere", data: { title: "x" } });
      expect(unreadCount(boardId, cardId), "control: a card-touching change counts").toBe(1);

      hear({ type: "attachment_created", tab: "elsewhere" });
      expect(unreadCount(boardId, cardId), "a change that isn't one of the card's").toBe(1);

      hear({ type: "ticket_deleted", tab: "elsewhere" });
      const stored = JSON.parse(localStorage.getItem(`mab_card_read:${boardId}`) ?? "{}") as Record<string, unknown>;
      expect(Object.keys(stored), "the deleted card's entry is forgotten").not.toContain(cardId);
      vi.clearAllTimers();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("an edit's toast", () => {
  it("names the fields the event's keys carry, never the who fields", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const info = vi.spyOn(toast, "info").mockImplementation(() => undefined);
    try {
      const { hear } = await appHearing();
      hear({ type: "ticket_updated", tab: "elsewhere", data: { title: "New", due_date: "2027-01-01", actor_type: "agent", actor_id: "a1" } });
      expect(info).toHaveBeenCalledTimes(1);
      const said = String(info.mock.calls[0]?.[0]);
      expect(said, "a field it changed").toContain("title");
      expect(said, "a field with an underscore, as words").toContain("due date");
      expect(said).not.toMatch(/actor|\btab\b/);
      vi.clearAllTimers();
    } finally {
      info.mockRestore();
      vi.useRealTimers();
    }
  });

  it("an edit that names no field is still said, with none of the who fields in it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const info = vi.spyOn(toast, "info").mockImplementation(() => undefined);
    try {
      const { hear } = await appHearing();
      hear({ type: "ticket_updated", tab: "elsewhere", data: { actor_type: "agent", actor_id: "a1", tab: "elsewhere" } });
      expect(info).toHaveBeenCalledTimes(1);
      expect(String(info.mock.calls[0]?.[0])).not.toMatch(/actor|\btab\b/);
      vi.clearAllTimers();
    } finally {
      info.mockRestore();
      vi.useRealTimers();
    }
  });
});
