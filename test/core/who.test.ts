// Who made a change, as every event records it and every reader takes it:
//
// - `record()` writes the acting actor's type and id on every event, over
//   anything a caller put in the body (the Suite, notifications and the glow
//   read them);
// - a tab id is kept only when it is 8 to 64 of [A-Za-z0-9_-], dropped as if
//   absent otherwise, and never on an agent's write, nor taken from a body;
// - an older event without who reads as `local`/human for `local`, as the
//   asker by name, as human for a person's comment, and as its name/agent
//   otherwise (`eventWho`, `changeOf`);
// - notifications list an agent named like the person as someone else, and
//   never the person's own events, decided by type and id.

import { describe, expect, it, vi } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { actorFromHeaders, localOwnerActor, namedAgentActor } from "../../src/core/actors.ts";
import type { Ctx } from "../../src/core/context.ts";
import { record } from "../../src/core/history.ts";
import { changeOf, eventWho } from "../../src/core/model.ts";
import type { Actor, OrbitEvent } from "../../src/core/model.ts";
import { createOrbit } from "../../src/orbit.ts";
import type { Orbit } from "../../src/orbit.ts";

type Row = Record<string, unknown>;

// The in-process client drops an agent's tab before record() does, and record() drops it again; a
// pass-through spy on record() sees what the client hands it, so the outer check is pinned too.
const handed = vi.hoisted(() => ({ calls: [] as { actor: string; tab: unknown }[] }));
vi.mock("../../src/core/history.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/core/history.ts")>();
  return {
    ...real,
    record: (...args: Parameters<typeof real.record>) => {
      handed.calls.push({ actor: args[1].actor.id, tab: args[1].tab });
      return real.record(...args);
    }
  };
});

const owner = localOwnerActor();
/** A host's person with an account, and another. */
const ada: Actor = { ...localOwnerActor(), id: "u-ada", name: "Ada" };
const bob: Actor = { ...localOwnerActor(), id: "u-bob", name: "Bob" };

async function fresh(): Promise<{ orbit: Orbit; boardId: string }> {
  const orbit = createOrbit({ store: createMemoryStore(new MemoryData()), blobs: createMemoryBlobStore() });
  const board = await orbit.client(owner).boards.create({ name: "Harbor", slug: "harbor" });
  return { orbit, boardId: board.id };
}

async function events(orbit: Orbit, boardId: string, ticketId?: string): Promise<OrbitEvent[]> {
  const data = await orbit.context(owner).store.board(boardId);
  return data.read((r) => r.events.list(ticketId ? { ticketId } : {}));
}

const bodyOf = (event: OrbitEvent | undefined): Row => JSON.parse(event?.body_json ?? "{}") as Row;

/** Writes one event through `record()` as `c`, with `body`, and answers what was stored. */
async function recordAs(orbit: Orbit, boardId: string, c: Ctx, body: Row): Promise<Row> {
  const data = await orbit.context(owner).store.board(boardId);
  const event = await data.write((w) => record(w, c, "probe_recorded", null, body));
  const stored = (await events(orbit, boardId)).find((row) => row.id === event.id);
  expect(stored, "the event was stored").toBeDefined();
  return { actor: stored?.actor, ...bodyOf(stored) };
}

describe("record()", () => {
  it("writes the acting actor's type and id on every event: a person, a named agent, a host's person", async () => {
    const { orbit, boardId } = await fresh();
    const cases: [Actor, Row][] = [
      [owner, { actor: "local", actor_type: "human", actor_id: "local" }],
      [namedAgentActor("crea"), { actor: "crea", actor_type: "agent", actor_id: "crea" }],
      [ada, { actor: "Ada", actor_type: "human", actor_id: "u-ada" }],
      [actorFromHeaders((name) => ({ "x-orbit-agent-name": "Ada", "x-orbit-actor-id": "u-ada" })[name]), { actor: "Ada", actor_type: "agent", actor_id: "u-ada" }]
    ];
    for (const [actor, want] of cases) {
      const client = orbit.client(actor);
      const card = await client.tickets.create({ board: "harbor", title: `By ${actor.name}` });
      await client.tickets.update(card.id, { title: `By ${actor.name}, edited` });
      await client.comments.create(card.id, { body: "a word" });
      const list = await events(orbit, boardId, card.id);
      expect(list.map((event) => event.type)).toEqual(expect.arrayContaining(["ticket_created", "ticket_updated", "comment_created"]));
      for (const event of list) expect({ actor: event.actor, ...bodyOf(event) }, `${actor.name} ${event.type}`).toMatchObject(want);
    }
  });

  it("puts the actor's values over a caller's actor_id, actor_type and tab in the body", async () => {
    const { orbit, boardId } = await fresh();
    const forged = { actor_id: "local", actor_type: "human", tab: "forged-tab-123", note: "kept" };
    expect(await recordAs(orbit, boardId, orbit.context(namedAgentActor("crea")), forged)).toEqual({ actor: "crea", actor_id: "crea", actor_type: "agent", note: "kept" });
    expect(await recordAs(orbit, boardId, orbit.context(ada), { ...forged, actor_id: "u-bob" })).toEqual({ actor: "Ada", actor_id: "u-ada", actor_type: "human", note: "kept" });
    // The control: a person's own tab, from the context, is kept.
    expect(await recordAs(orbit, boardId, { ...orbit.context(ada), tab: "own-tab-1234" }, forged)).toMatchObject({ actor_id: "u-ada", tab: "own-tab-1234" });
  });
});

describe("a tab id", () => {
  const GOOD = ["abcdefgh", "A-b_c1234567", "x".repeat(64), "0123456789_-ABCDEFabcdef"];
  const BAD: unknown[] = ["abcdefg", "x".repeat(65), "abc defgh", "abcdéfgh", "abcdefgh\n", "abcd.efgh", "", "        ", 12345678, null, { id: "abcdefgh" }];

  it("is kept on a person's events, in process, only when it is 8 to 64 of [A-Za-z0-9_-], and dropped without an error otherwise", async () => {
    const { orbit, boardId } = await fresh();
    for (const tab of GOOD) {
      const card = await orbit.client(ada, { tab }).tickets.create({ board: "harbor", title: `Good ${tab.length}` });
      const [created] = await events(orbit, boardId, card.id);
      expect(bodyOf(created).tab, tab).toBe(tab);
      expect(changeOf(boardId, created as OrbitEvent).tab, tab).toBe(tab);
    }
    for (const tab of BAD) {
      const card = await orbit.client(ada, { tab: tab as string }).tickets.create({ board: "harbor", title: `Bad ${JSON.stringify(tab)}` });
      const [created] = await events(orbit, boardId, card.id);
      expect(created, "the write went through").toBeDefined();
      expect("tab" in bodyOf(created), JSON.stringify(tab)).toBe(false);
      expect("tab" in changeOf(boardId, created as OrbitEvent), JSON.stringify(tab)).toBe(false);
    }
  });

  it("is checked by record() itself, so a context a host builds keeps the same rule", async () => {
    const { orbit, boardId } = await fresh();
    expect((await recordAs(orbit, boardId, { ...orbit.context(ada), tab: "abcdefgh" }, {})).tab).toBe("abcdefgh");
    for (const tab of ["abcdefg", "x".repeat(65), "abc defgh", "abcdéfgh"]) {
      expect("tab" in (await recordAs(orbit, boardId, { ...orbit.context(ada), tab }, {})), tab).toBe(false);
    }
  });

  it("is never on an agent's write, in process or through a context, however good", async () => {
    const { orbit, boardId } = await fresh();
    const crea = namedAgentActor("crea");
    handed.calls.length = 0;
    const card = await orbit.client(crea, { tab: "abcdefgh1234" }).tickets.create({ board: "harbor", title: "By an agent" });
    await orbit.client(crea, { tab: "abcdefgh1234" }).tickets.update(card.id, { title: "By an agent, edited" });
    const list = await events(orbit, boardId, card.id);
    expect(list.length).toBeGreaterThanOrEqual(2);
    for (const event of list) expect("tab" in bodyOf(event), event.type).toBe(false);
    expect(handed.calls.length, "the spy sees the client's writes").toBeGreaterThanOrEqual(2);
    expect(handed.calls.filter((call) => call.tab !== undefined), "the client hands record() no tab for an agent").toEqual([]);
    await orbit.client(ada, { tab: "abcdefgh1234" }).tickets.update(card.id, { title: "By a person, edited" });
    expect(handed.calls.at(-1), "the control: a person's tab is handed on").toEqual({ actor: "u-ada", tab: "abcdefgh1234" });
    expect("tab" in (await recordAs(orbit, boardId, { ...orbit.context(crea), tab: "abcdefgh1234" }, {}))).toBe(false);
    // The control: the same tab on the person's write is kept.
    expect((await recordAs(orbit, boardId, { ...orbit.context(owner), tab: "abcdefgh1234" }, {})).tab).toBe("abcdefgh1234");
  });
});

describe("who made an older event", () => {
  const old = (actor: string, type: string, body: Row | string): OrbitEvent => ({ id: `old-${actor}-${type}`, ticket_id: null, actor, type, body_json: typeof body === "string" ? body : JSON.stringify(body), created_at: "2025-03-01T10:00:00.000Z" });

  it("reads as local/human for local, human for a person's comment, and its name/agent otherwise; recorded values win", () => {
    const rows: [OrbitEvent, { actor_type: string; actor_id: string }][] = [
      [old("local", "ticket_created", { title: "x" }), { actor_type: "human", actor_id: "local" }],
      [old("Ada", "comment_created", { kind: "human_comment" }), { actor_type: "human", actor_id: "Ada" }],
      [old("Ada", "comment_created", { kind: "agent_note" }), { actor_type: "agent", actor_id: "Ada" }],
      [old("claude", "state_changed", { from: "a", to: "b" }), { actor_type: "agent", actor_id: "claude" }],
      [old("claude", "ticket_created", "{not json"), { actor_type: "agent", actor_id: "claude" }],
      [old("claude", "ticket_created", { actor_type: "robot", actor_id: "" }), { actor_type: "agent", actor_id: "claude" }],
      [old("Ada", "ticket_created", { actor_type: "human", actor_id: "u-ada" }), { actor_type: "human", actor_id: "u-ada" }],
      [old("local", "ticket_created", { actor_type: "agent", actor_id: "agent-local" }), { actor_type: "agent", actor_id: "agent-local" }]
    ];
    for (const [event, want] of rows) {
      const change = changeOf("b-1", event);
      expect({ actor_type: change.actor_type, actor_id: change.actor_id }, `${event.actor} ${event.body_json}`).toEqual(want);
      expect(change.actor).toBe(event.actor);
    }
  });

  it("reads as the asker when it is by the asker's name, and as someone else's when recorded", () => {
    const byName = old("Ada", "ticket_created", { title: "x" });
    expect(eventWho(byName, {}, { id: "u-ada", name: "Ada" })).toEqual({ type: "human", id: "u-ada" });
    // The control: without the asker the same event is an agent's, by its name.
    expect(eventWho(byName, {})).toEqual({ type: "agent", id: "Ada" });
    expect(eventWho(byName, { actor_type: "agent", actor_id: "ada" }, { id: "u-ada", name: "Ada" })).toEqual({ type: "agent", id: "ada" });
  });
});

describe("notifications", () => {
  it("list an agent named like the person as someone else, and never the person's own events, by type and id", async () => {
    const { orbit, boardId } = await fresh();
    const sameName = namedAgentActor("Ada");
    const sameId = actorFromHeaders((name) => ({ "x-orbit-agent-name": "Ada", "x-orbit-actor-id": "u-ada" })[name]);
    expect(sameId).toMatchObject({ type: "agent", id: "u-ada", name: "Ada" });
    await orbit.client(ada, { tab: "phone-tab-123" }).tickets.create({ board: "harbor", title: "Ada's own, phone" });
    await orbit.client(ada, { tab: "laptop-tab-12" }).tickets.create({ board: "harbor", title: "Ada's own, laptop" });
    await orbit.client(sameName).tickets.create({ board: "harbor", title: "Agent Ada's card" });
    await orbit.client(sameId).tickets.create({ board: "harbor", title: "Agent with Ada's id" });
    await orbit.client(bob).tickets.create({ board: "harbor", title: "Bob's card" });
    // An older event by Ada's name, without who: hers.
    const data = await orbit.context(owner).store.board(boardId);
    const mine = await orbit.client(ada).tickets.create({ board: "harbor", title: "Ada's old one" });
    const before = (await events(orbit, boardId, mine.id)).length;
    await data.write((w) => w.events.append({ id: "old-ada-1", ticket_id: mine.id, actor: "Ada", type: "comment_created", body_json: JSON.stringify({ kind: "human_comment" }), created_at: new Date().toISOString() }));
    expect((await events(orbit, boardId, mine.id)).length).toBe(before + 1);

    const list = await orbit.client(ada).notifications.list({});
    const seen = list.items.map((item) => ({ title: item.title, type: item.who.type, id: item.who.id }));
    expect(seen).toHaveLength(3);
    expect(seen).toEqual(
      expect.arrayContaining([
        { title: "Agent Ada's card", type: "agent", id: "ada" },
        { title: "Agent with Ada's id", type: "agent", id: "u-ada" },
        { title: "Bob's card", type: "human", id: "u-bob" }
      ])
    );
    // Bob's list has Ada's cards from both devices, the old comment by her name, and both agents.
    const bobs = await orbit.client(bob).notifications.list({});
    expect(bobs.items.filter((item) => item.who.id === "u-ada" && item.who.type === "human").length).toBe(3);
  });
});
