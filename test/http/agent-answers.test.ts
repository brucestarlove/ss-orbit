// What agents get from the JSON API on a real install (the SQLite adapter on
// a data folder): no answer carries the folders of the machine Orbit runs on,
// a card's markdown links included, while the person's own app keeps the
// paths it shows; no answer carries a database's own words; only take makes a
// holder; and /llms.txt names the address an agent reached Orbit by.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOrbitApp } from "../../src/http/app.ts";
import type { OrbitApp } from "../../src/http/app.ts";
import { readEnv } from "../../src/node/env.ts";
import { openLocalOrbit } from "../../src/node/local.ts";
import type { LocalOrbit } from "../../src/node/local.ts";

const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-agent-answers");
mkdirSync(base, { recursive: true });
const root = mkdtempSync(join(base, "run-"));
const dataDir = join(root, "data");
const home = join(root, "home");
let local: LocalOrbit;
let app: OrbitApp;

const AGENT = { "x-orbit-actor-type": "agent", "x-orbit-agent-name": "crea" };

async function call(method: string, path: string, options: { body?: unknown; headers?: Record<string, string> } = {}): Promise<{ status: number; text: string; json: unknown }> {
  const response = await app.fetch(
    new Request(`http://127.0.0.1:13701${path}`, {
      method,
      headers: { ...(options.body === undefined ? {} : { "content-type": "application/json" }), ...options.headers },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) })
    })
  );
  const text = await response.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON: /llms.txt.
  }
  return { status: response.status, text, json };
}
const asAgent = (method: string, path: string, body?: unknown): ReturnType<typeof call> => call(method, path, { headers: AGENT, ...(body === undefined ? {} : { body }) });

let cardId = "";

beforeAll(async () => {
  local = await openLocalOrbit(readEnv({ HOME: home, DATA_DIR: dataDir, ORBIT_AUTO_BACKUPS: "0" }));
  app = createOrbitApp(local.orbit, { version: "test" });
  expect((await call("POST", "/api/boards", { body: { name: "Harbor", slug: "harbor" } })).status).toBe(201);
  const card = (await call("POST", "/api/tickets", { body: { board: "harbor", title: "Relight the lamp", description: "See the plan." } })).json as { id: string };
  cardId = card.id;
  const plan = join(dataDir, "boards", "harbor", "artifacts", "tickets", cardId, "plan.md");
  const written = await call("POST", `/api/tickets/${cardId}/artifacts/markdown?board=harbor`, { body: { filename: "plan.md", content: "# Plan\n1. glass" } });
  expect(written.status, written.text).toBe(201);
  expect((await call("PATCH", `/api/tickets/${cardId}?board=harbor`, { body: { plan_artifact_path: plan, implementation_artifact_path: plan } })).status).toBe(200);
  await call("POST", `/api/tickets/${cardId}/comments?board=harbor`, { body: { body: "Glass ordered." } });
});

afterAll(async () => {
  await local.close();
  rmSync(root, { recursive: true, force: true });
});

describe("answers to an agent", () => {
  it("carry no folder of this machine, while the person's own app keeps the ones it shows", async () => {
    const person = await call("GET", "/api/bootstrap?board=harbor");
    expect(person.text, "the person's app names the data folder (the probe sees paths)").toContain(dataDir);
    const answers = await Promise.all([
      asAgent("GET", "/api/bootstrap?board=harbor"),
      asAgent("GET", "/api/boards"),
      asAgent("GET", `/api/tickets/${cardId}?board=harbor`),
      asAgent("GET", `/api/tickets/${cardId}/context?board=harbor`),
      asAgent("GET", `/api/tickets/${cardId}/context/full?board=harbor`),
      asAgent("GET", `/api/tickets/${cardId}/dispatch-packet?board=harbor`),
      asAgent("GET", `/api/tickets/${cardId}/history?board=harbor`),
      asAgent("GET", `/api/tickets/${cardId}/comments?board=harbor`),
      asAgent("GET", `/api/tickets/${cardId}/artifacts/markdown?board=harbor&path=${encodeURIComponent(`tickets/${cardId}/plan.md`)}`),
      asAgent("GET", "/api/boards/harbor/context"),
      asAgent("GET", "/api/search?board=harbor&q=lamp"),
      asAgent("POST", "/api/cmd", { command: "card #1 --board harbor" }),
      asAgent("POST", "/api/cmd", { command: "view harbor" }),
      asAgent("POST", "/api/cmd", { command: "help" })
    ]);
    for (const [i, answer] of answers.entries()) {
      expect(answer.status, `answer ${String(i)}: ${answer.text.slice(0, 200)}`).toBeLessThan(400);
      expect(answer.text, `answer ${String(i)}`).not.toContain(root);
    }
    const stored = ((await call("GET", "/api/boards/harbor/export")).json as { tickets: { plan_artifact_path: string }[] }).tickets[0];
    expect(stored?.plan_artifact_path, "the card's link, stored relative to its board's artifacts").toBe(`tickets/${cardId}/plan.md`);
  });

  it("refuse a link to elsewhere in the data folder, and an import keeps only what is inside a board's artifacts", async () => {
    const elsewhere = await call("PATCH", `/api/tickets/${cardId}?board=harbor`, { body: { plan_artifact_path: join(dataDir, "registry.db") } });
    expect(elsewhere.status).toBe(400);
    expect((elsewhere.json as { error?: string }).error).toBe("artifact_path_outside_allowed_roots");
    const exported = (await call("GET", "/api/boards/harbor/export")).json as { tickets: Record<string, unknown>[] };
    const [first] = exported.tickets;
    if (first) {
      first.plan_artifact_path = "/srv/another-machine/orbit/boards/harbor/artifacts/plans/pier.md";
      first.implementation_artifact_path = "/srv/another-machine/secrets.txt";
    }
    const imported = (await call("POST", "/api/admin/import", { body: { snapshot: exported, create_new: true, slug: "harbor-copy" } })).json as { imported_board_slug: string };
    const copy = (await asAgent("GET", `/api/bootstrap?board=${imported.imported_board_slug}`)).json as { tickets: { plan_artifact_path: string; implementation_artifact_path: string }[] };
    expect(copy.tickets.map((ticket) => [ticket.plan_artifact_path, ticket.implementation_artifact_path])).toEqual([["plans/pier.md", ""]]);
  });

  it("never carry a database's own words: a lane named like another is 409 state_name_taken", async () => {
    const lanes = ((await call("GET", "/api/bootstrap?board=harbor")).json as { states: { name: string }[] }).states;
    const taken = await asAgent("POST", "/api/boards/harbor/states", { name: lanes[0]?.name });
    expect(taken.status).toBe(409);
    expect((taken.json as { error?: string }).error).toBe("state_name_taken");
    expect(taken.text).not.toMatch(/UNIQUE|constraint|SQLITE|sqlite/);
  });

  it("can't make a second holder: claiming with become_holder leaves the card with the agent that took it", async () => {
    expect((await call("POST", "/api/cmd", { body: { command: 'new "Shared work" --board harbor --lane "AI Ready"' } })).status).toBe(200);
    const take = await call("POST", "/api/cmd", { body: { command: "take #2 --board harbor" }, headers: { ...AGENT } });
    expect(take.status, take.text).toBe(200);
    const shared = ((await call("GET", "/api/bootstrap?board=harbor")).json as { tickets: { id: string; number: number }[] }).tickets.find((ticket) => ticket.number === 2);
    const claim = await call("POST", "/api/agent/claim", { body: { board: "harbor", ticket_id: shared?.id, become_holder: true }, headers: { "x-orbit-actor-type": "agent", "x-orbit-agent-name": "mini" } });
    expect(claim.status, claim.text).toBeLessThan(500);
    const view = (await asAgent("POST", "/api/cmd", { command: "view harbor" })).json as { text?: string };
    expect(view.text).toContain("@crea");
    expect(view.text).not.toContain("@mini");
  });
});

describe("/llms.txt", () => {
  it("names the address an agent reached Orbit by, a forwarded host's port kept, and only http or https", async () => {
    const forwarded = await call("GET", "/llms.txt", { headers: { "x-forwarded-host": "orbit.example.ts.net:8443", "x-forwarded-proto": "https" } });
    expect(forwarded.text).toContain("ORBIT_API_URL=https://orbit.example.ts.net:8443");
    const odd = await call("GET", "/llms.txt", { headers: { "x-forwarded-host": "orbit.example.ts.net", "x-forwarded-proto": "javascript" } });
    expect(odd.text).toContain("ORBIT_API_URL=http://orbit.example.ts.net");
    expect(odd.text).not.toContain("javascript");
  });
});
