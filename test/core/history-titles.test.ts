// A card's history (its Status History) lists each change of title as
// `title_changed`, with the title before it and after it: `from` is null when
// the card's record holds no earlier title (an imported card has no creation
// event), the entries come in order with the card's moves between lanes, and
// neither the card's creation nor an edit that left the title as it was makes
// one. A card moved from another board brings its titles from there too.
// The same list is the HTTP contract's `GET /api/tickets/:id/history`.

import { describe, expect, it } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { localOwnerActor, namedAgentActor } from "../../src/core/actors.ts";
import type { HistoryEntry } from "../../src/core/tickets.ts";
import { createOrbitApp } from "../../src/http/app.ts";
import { createOrbit } from "../../src/orbit.ts";
import type { Orbit } from "../../src/orbit.ts";

type Step = { type: string; from?: unknown; to?: unknown };

function fresh(): Orbit {
  return createOrbit({ store: createMemoryStore(new MemoryData()), blobs: createMemoryBlobStore() });
}

/** The history as types, with `from` and `to` for titles and lanes. */
const steps = (entries: readonly HistoryEntry[]): Step[] =>
  entries.map((entry) => {
    const body = (entry.body ?? {}) as { from?: unknown; to?: unknown };
    return { type: entry.type, from: body.from, to: body.to };
  });

async function laneIds(orbit: Orbit, slug: string): Promise<Record<string, string>> {
  const row = await orbit.context(localOwnerActor()).store.boards.bySlug(slug);
  if (!row) throw new Error(`no board ${slug}`);
  const lanes = await (await orbit.context(localOwnerActor()).store.board(row.id)).read((r) => r.states.list());
  return Object.fromEntries(lanes.map((lane) => [lane.role ?? lane.name, lane.id]));
}

describe("a card's history of titles", () => {
  it("lists each change of title with the one before, in order with its lane moves; never its creation or an edit that kept the title", async () => {
    const orbit = fresh();
    const person = orbit.client(localOwnerActor());
    const agent = orbit.client(namedAgentActor("crea"));
    await person.boards.create({ name: "Harbor", slug: "harbor" });
    const lanes = await laneIds(orbit, "harbor");
    const lane = (role: string): string => {
      const id = lanes[role];
      if (!id) throw new Error(`no ${role} lane in ${Object.keys(lanes).join(", ")}`);
      return id;
    };
    const card = await person.tickets.create({ board: "harbor", title: "Fog horn" });
    await person.tickets.update(card.id, { description: "Only the words." });
    await person.tickets.update(card.id, { title: "Fog horn" });
    await person.tickets.update(card.id, { title: "Fog horn, east" });
    await person.tickets.update(card.id, { state_id: lane("done") });
    await agent.tickets.update(card.id, { title: "Fog horn, east pier", description: "And the words." });

    const history = await person.tickets.history(card.id);
    expect(steps(history)).toEqual([
      { type: "title_changed", from: "Fog horn", to: "Fog horn, east" },
      { type: "state_changed", from: expect.any(String) as unknown, to: expect.any(String) as unknown },
      { type: "title_changed", from: "Fog horn, east", to: "Fog horn, east pier" }
    ]);
    const titles = history.filter((entry) => entry.type === "title_changed");
    expect(titles.map((entry) => entry.actor)).toEqual(["local", "crea"]);
    expect(titles.map((entry) => (entry.body as { actor_type?: unknown }).actor_type)).toEqual(["human", "agent"]);
    await orbit.close();
  });

  it("gives null as the title before when the card's record holds none: an imported card's first rename", async () => {
    const orbit = fresh();
    const person = orbit.client(localOwnerActor());
    await person.boards.create({ name: "Source", slug: "source" });
    await person.tickets.create({ board: "source", title: "Buoy chain" });
    const exported = await person.boards.export("source");
    expect(Array.isArray(exported.events), "an export carries the board's events").toBe(true);
    // An export from a tool that keeps no events: the card's record holds no title before.
    const snapshot = { ...exported, events: [] };
    const imported = await person.boards.import({ snapshot, create_new: true, slug: "copied" });
    expect(imported.imported_board_slug).toBe("copied");
    const card = await person.tickets.lookup({ board: "copied" }, { number: 1 });
    const id = (card as unknown as { ticket?: { id: string }; id?: string }).ticket?.id ?? (card as unknown as { id: string }).id;
    // The control: the imported card has no creation event, so its history starts empty.
    expect(steps(await person.tickets.history(id, { board: "copied" })).filter((step) => step.type === "title_changed")).toEqual([]);
    await person.tickets.update(id, { title: "Buoy chain, renamed" }, { board: "copied" });
    await person.tickets.update(id, { title: "Buoy chain, renamed twice" }, { board: "copied" });
    expect(steps(await person.tickets.history(id, { board: "copied" })).filter((step) => step.type === "title_changed")).toEqual([
      { type: "title_changed", from: null, to: "Buoy chain, renamed" },
      { type: "title_changed", from: "Buoy chain, renamed", to: "Buoy chain, renamed twice" }
    ]);
    await orbit.close();
  });

  it("brings a moved card's titles from its earlier board, before those it gets after the move", async () => {
    const orbit = fresh();
    const person = orbit.client(localOwnerActor());
    await person.boards.create({ name: "North", slug: "north" });
    await person.boards.create({ name: "South", slug: "south" });
    const card = await person.tickets.create({ board: "north", title: "Lantern" });
    await person.tickets.update(card.id, { title: "Lantern, red" });
    const moved = await person.tickets.move(card.id, { to: "south" });
    const newId = moved.to.ticket_id;
    expect(moved.to.board_slug).toBe("south");
    await person.tickets.update(newId, { title: "Lantern, green" }, { board: "south" });
    const titles = steps(await person.tickets.history(newId, { board: "south" })).filter((step) => step.type === "title_changed");
    expect(titles).toEqual([
      { type: "title_changed", from: "Lantern", to: "Lantern, red" },
      { type: "title_changed", from: "Lantern, red", to: "Lantern, green" }
    ]);
    await orbit.close();
  });

  it("is what GET /api/tickets/:id/history answers", async () => {
    const orbit = fresh();
    const app = createOrbitApp(orbit, { version: "test" });
    const person = orbit.client(localOwnerActor());
    await person.boards.create({ name: "Harbor", slug: "harbor" });
    const card = await person.tickets.create({ board: "harbor", title: "Bell" });
    await person.tickets.update(card.id, { title: "Bell, brass" });
    await person.tickets.update(card.id, { title: "Bell, brass" });
    const response = await app.fetch(new Request(`http://127.0.0.1:14402/api/tickets/${card.id}/history?board=harbor`));
    expect(response.status).toBe(200);
    const entries = (await response.json()) as HistoryEntry[];
    expect(steps(entries)).toEqual([{ type: "title_changed", from: "Bell", to: "Bell, brass" }]);
    expect(entries[0]).toMatchObject({ ticket_id: card.id, actor: "local", body: { actor_type: "human", actor_id: "local" } });
    await orbit.close();
  });
});
