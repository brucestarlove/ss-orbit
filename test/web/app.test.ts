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
import { OrbitApp } from "../../web/src/orbit/app.ts";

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
