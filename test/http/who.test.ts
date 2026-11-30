// Who made a change, over HTTP:
//
// - the web app's tab id (`x-orbit-tab`) is kept on a person's write only when
//   it is 8 to 64 of [A-Za-z0-9_-], dropped as if absent otherwise (never an
//   error), and never on an agent's, on the JSON routes and on /api/cmd;
// - the live stream's replay after `Last-Event-ID` gives every change its
//   `actor_id` and `actor_type`, an older event's read as `changeOf` reads it;
// - the tab id stays out of notifications, search with `format=starscape` and
//   every text answer of the command language.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { actorFromHeaders, localOwnerActor } from "../../src/core/actors.ts";
import type { Actor, OrbitEvent } from "../../src/core/model.ts";
import { createOrbitApp } from "../../src/http/app.ts";
import type { OrbitApp } from "../../src/http/app.ts";
import { createOrbit } from "../../src/orbit.ts";
import type { Orbit } from "../../src/orbit.ts";

type Row = Record<string, unknown>;

const ORIGIN = "http://127.0.0.1:14400";
const owner = localOwnerActor();
const bob: Actor = { ...localOwnerActor(), id: "u-bob", name: "Bob" };
const AGENT = { "x-orbit-actor-type": "agent", "x-orbit-agent-name": "crea" };

let orbit: Orbit;
/** As `orbit run` builds it: the default resolver. */
let app: OrbitApp;
/** As a host with accounts builds it: `x-test-person: bob` is Bob, agent headers an agent, else the owner. */
let hosted: OrbitApp;
let boardId = "";

beforeAll(async () => {
  orbit = createOrbit({ store: createMemoryStore(new MemoryData()), blobs: createMemoryBlobStore() });
  app = createOrbitApp(orbit, { version: "test" });
  hosted = createOrbitApp(orbit, {
    version: "test",
    resolveActor: (request) => {
      if (request.headers.get("x-test-person") === "bob") return bob;
      if (request.headers.get("x-orbit-agent-name")) return actorFromHeaders((name) => request.headers.get(name) ?? undefined);
      return owner;
    }
  });
  boardId = (await orbit.client(owner).boards.create({ name: "Harbor", slug: "harbor" })).id;
});

afterAll(async () => {
  await orbit.close();
});

async function call(on: OrbitApp, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; text: string; json: Row }> {
  const response = await on.fetch(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    })
  );
  const text = await response.text();
  let json: Row = {};
  try {
    json = JSON.parse(text) as Row;
  } catch {
    // Not JSON.
  }
  return { status: response.status, text, json };
}

async function eventsOf(ticketId?: string): Promise<OrbitEvent[]> {
  const data = await orbit.context(owner).store.board(boardId);
  return data.read((r) => r.events.list(ticketId ? { ticketId } : {}));
}
const bodyOf = (event: OrbitEvent | undefined): Row => JSON.parse(event?.body_json ?? "{}") as Row;

let made = 0;
/** Makes a card over `route` with these headers and answers its events' bodies. */
async function writeWith(route: "json" | "cmd", headers: Record<string, string>): Promise<Row[]> {
  const title = `Tabbed ${++made}`;
  if (route === "json") {
    const answer = await call(app, "POST", "/api/tickets", { board: "harbor", title }, headers);
    expect(answer.status, answer.text).toBe(201);
    return (await eventsOf(String(answer.json.id))).map(bodyOf);
  }
  const answer = await call(app, "POST", "/api/cmd", { command: `new "${title}" --board harbor`, json: true }, headers);
  expect(answer.json.ok, answer.text).toBe(true);
  const card = (await orbit.client(owner).tickets.lookup({ board: "harbor" }, { title })) as unknown as { ticket?: { id: string }; id?: string };
  return (await eventsOf(card.ticket?.id ?? card.id)).map(bodyOf);
}

describe("x-orbit-tab", () => {
  const GOOD = ["abcdefgh", "Tab_0123-xyz", "t".repeat(64)];
  const BAD = ["abcdefg", "t".repeat(65), "abc defgh", "abc%20defgh", "tab.12345", "ab/cdefgh"];

  for (const route of ["json", "cmd"] as const) {
    it(`over ${route === "json" ? "POST /api/tickets" : "POST /api/cmd"}: kept on a person's write when well formed, dropped without an error otherwise, never on an agent's`, async () => {
      for (const tab of GOOD) {
        const bodies = await writeWith(route, { "x-orbit-tab": tab });
        expect(bodies.length, tab).toBeGreaterThan(0);
        for (const body of bodies) expect(body.tab, tab).toBe(tab);
      }
      for (const tab of BAD) {
        const bodies = await writeWith(route, { "x-orbit-tab": tab });
        expect(bodies.length, tab).toBeGreaterThan(0);
        for (const body of bodies) expect("tab" in body, tab).toBe(false);
      }
      const agent = await writeWith(route, { ...AGENT, "x-orbit-tab": "abcdefgh1234" });
      expect(agent.length).toBeGreaterThan(0);
      for (const body of agent) expect(body, "an agent's write").toMatchObject({ actor_type: "agent", actor_id: "crea" });
      for (const body of agent) expect("tab" in body, "an agent's write").toBe(false);
    });
  }
});

/** Reads the stream's board frames until `count` have come, then stops it. */
async function streamFrames(path: string, headers: Record<string, string>, count: number): Promise<Row[]> {
  const abort = new AbortController();
  const response = await app.fetch(new Request(`${ORIGIN}${path}`, { headers, signal: abort.signal }));
  expect(response.status).toBe(200);
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  const frames: Row[] = [];
  let buffer = "";
  const deadline = Date.now() + 5000;
  try {
    while (frames.length < count) {
      if (Date.now() > deadline) throw new Error(`only ${frames.length} of ${count} frames came: ${buffer}`);
      const { value, done } = await Promise.race([reader.read(), new Promise<never>((_, reject) => {
        setTimeout(() => {
          reject(new Error(`stream stalled after ${frames.length} frames`));
        }, 5000);
      })]);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end = buffer.indexOf("\n\n");
      while (end >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = block.split("\n").find((line) => line.startsWith("data: "));
        if (block.includes("event: board") && data) frames.push(JSON.parse(data.slice(6)) as Row);
        end = buffer.indexOf("\n\n");
      }
    }
  } finally {
    abort.abort();
    await reader.cancel().catch(() => undefined);
  }
  return frames;
}

describe("the live stream's replay after Last-Event-ID", () => {
  it("gives every change actor_id and actor_type at its top level, an older event's read from its name", async () => {
    const data = await orbit.context(owner).store.board(boardId);
    const at = "2025-04-01T09:00:00.000Z";
    const old = (id: string, actor: string, type: string, body: Row): OrbitEvent => ({ id, ticket_id: null, actor, type, body_json: JSON.stringify(body), created_at: at });
    await data.write(async (w) => {
      await w.events.append(old("replay-mark", "local", "probe_mark", {}));
      await w.events.append(old("replay-local", "local", "ticket_created", { title: "old by local" }));
      await w.events.append(old("replay-comment", "Ada", "comment_created", { kind: "human_comment" }));
      await w.events.append(old("replay-agent", "claude", "state_changed", { from: "a", to: "b" }));
    });
    await orbit.client(bob, { tab: "bob-tab-1234" }).tickets.create({ board: "harbor", title: "New by Bob" });
    const frames = await streamFrames(`/api/events/stream?board_id=${boardId}`, { "last-event-id": "replay-mark" }, 4);
    const who = frames.map((frame) => ({ id: frame.id, actor_id: frame.actor_id, actor_type: frame.actor_type }));
    expect(who.slice(0, 3)).toEqual([
      { id: "replay-local", actor_id: "local", actor_type: "human" },
      { id: "replay-comment", actor_id: "Ada", actor_type: "human" },
      { id: "replay-agent", actor_id: "claude", actor_type: "agent" }
    ]);
    expect(frames[3]).toMatchObject({ actor: "Bob", actor_id: "u-bob", actor_type: "human", tab: "bob-tab-1234" });
    expect(frames.slice(0, 3).every((frame) => !("tab" in frame)), "an event without a tab carries none").toBe(true);
  });
});

describe("the tab id", () => {
  it("stays out of notifications, search with format=starscape and every text answer", async () => {
    const TAB = "bobs-laptop-7f3a9c";
    const bobClient = orbit.client(bob, { tab: TAB });
    const card = await bobClient.tickets.create({ board: "harbor", title: "Lamp lens check", description: "Polish the lamp lens." });
    await bobClient.tickets.update(card.id, { title: "Lamp lens check, north", description: "Polish the north lamp lens." });
    await bobClient.comments.create(card.id, { body: "Lens is cracked." });
    const lanes = await (await orbit.context(owner).store.board(boardId)).read((r) => r.states.list());
    const done = lanes.find((lane) => lane.role === "done");
    if (!done) throw new Error("no done lane");
    await bobClient.tickets.update(card.id, { state_id: done.id });
    // The control: the tab is on every one of Bob's events, so an answer could carry it.
    const stored = await eventsOf(card.id);
    expect(stored.length).toBeGreaterThanOrEqual(4);
    for (const event of stored) expect(bodyOf(event).tab, event.type).toBe(TAB);

    const notifications = await call(hosted, "GET", "/api/notifications");
    expect(notifications.status, notifications.text).toBe(200);
    const items = notifications.json.items as { who: { id: string } }[];
    expect(items.filter((item) => item.who.id === "u-bob").length, "Bob's changes are listed").toBeGreaterThanOrEqual(3);
    expect(notifications.text).not.toContain(TAB);

    const search = await call(hosted, "GET", "/api/search/all?q=lamp&format=starscape");
    expect(search.status, search.text).toBe(200);
    expect((search.json.results as unknown[]).length).toBeGreaterThan(0);
    expect(search.text).not.toContain(TAB);

    const lines = ["changes harbor", "changes harbor --since 1d", "view harbor", "view harbor --all", `card harbor#${card.number}`, `card harbor#${card.number} --comments`, "find lamp", "journal harbor", "boards"];
    for (const headers of [{}, AGENT]) {
      for (const command of lines) {
        for (const json of [false, true]) {
          const answer = await call(hosted, "POST", "/api/cmd", { command, json }, headers);
          expect(answer.json.ok, `${command}: ${answer.text}`).toBe(true);
          expect(answer.text, `${command}${json ? " --json" : ""}${"x-orbit-agent-name" in headers ? " as an agent" : ""}`).not.toContain(TAB);
        }
      }
    }
  });
});
