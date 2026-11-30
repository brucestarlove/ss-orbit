// A board's links over HTTP and in-process: only a person changes them, the
// whole list is checked before anything is stored, and nothing an agent
// reads, nor any command's answer, carries them.
//
// - An agent's change of the links is refused first (403
//   board_links_person_only), whatever else it sends and however bad the
//   list, and the list stays; the same agent's change of agent_instructions
//   alone still lands. Pinned twice, as test/http/security.test.ts pins
//   refusals: the route with agent headers, and the in-process client a host
//   gives an agent (namedAgentActor).
// - A person's list that fails the check answers 400 invalid_board_links and
//   stores nothing.
// - The links' names and addresses appear in no agent read of the board's
//   context or its cards, and no command answer, the person's included; the person's own reads carry them (the
//   positive control that the marker is there to find).

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localOwnerActor, namedAgentActor } from "../../src/core/actors.ts";
import { COMMANDS } from "../../src/commands/index.ts";
import { createOrbitApp } from "../../src/http/app.ts";
import type { OrbitApp } from "../../src/http/app.ts";
import { readEnv } from "../../src/node/env.ts";
import { openLocalOrbit } from "../../src/node/local.ts";
import type { LocalOrbit } from "../../src/node/local.ts";

type Row = Record<string, unknown>;

const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-board-links");
mkdirSync(base, { recursive: true });
const root = mkdtempSync(join(base, "run-"));
let local: LocalOrbit;
let app: OrbitApp;

const AGENT = { "x-orbit-actor-type": "agent", "x-orbit-agent-name": "crea" };

async function call(method: string, path: string, options: { body?: unknown; headers?: Record<string, string> } = {}): Promise<{ status: number; text: string; json: Row }> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const response = await app.fetch(new Request(`http://127.0.0.1:13701${path}`, { method, headers, ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) }));
  const text = await response.text();
  let json: Row = {};
  try {
    json = JSON.parse(text) as Row;
  } catch {
    // Not JSON.
  }
  return { status: response.status, text, json };
}

/** Marks no Orbit answer could carry unless it carries the links. */
const MARK_NAME = "Quillwort Ledger";
const MARK_HOST = "quillwort-ledger.example.com";
const LINKS = [
  { id: "ledger", name: MARK_NAME, url: `https://${MARK_HOST}/books?year=2026` },
  { id: "chart", name: "Chart", url: "http://example.org/chart" }
];

/** The board's links as the person's own export has them. */
const stored = async (slug = "harbor"): Promise<unknown> => ((await call("GET", `/api/boards/${slug}/export`)).json.board as Row).links;
const instructions = async (slug = "harbor"): Promise<unknown> => ((await call("GET", `/api/boards/${slug}/export`)).json.board as Row).agent_instructions;

let cardId = "";

beforeAll(async () => {
  local = await openLocalOrbit(readEnv({ HOME: join(root, "home"), DATA_DIR: join(root, "data"), ORBIT_AUTO_BACKUPS: "0" }));
  app = createOrbitApp(local.orbit, { version: "test" });
  expect((await call("POST", "/api/boards", { body: { name: "Harbor", slug: "harbor", ai_enabled: true } })).status).toBe(201);
  const card = await call("POST", "/api/tickets", { body: { board: "harbor", title: "Relight the lamp", description: "The lamp on the north jetty." } });
  expect(card.status, card.text).toBe(201);
  cardId = String(card.json.id);
  const set = await call("PATCH", "/api/boards/harbor", { body: { links: LINKS } });
  expect(set.status, set.text).toBe(200);
  expect(await stored()).toEqual(LINKS);
});

afterAll(async () => {
  await local.close();
  rmSync(root, { recursive: true, force: true });
});

describe("an agent's change of a board's links", () => {
  it("is refused (403) through the route, first, whatever else it sends, and the list stays", async () => {
    const before = await instructions();
    const tries: Row[] = [
      { links: [{ name: "Planted", url: "https://planted.example.net/" }] },
      { links: null },
      { links: [] },
      { links: "not a list" },
      { links: [{ name: "Planted", url: "https://planted.example.net/" }], agent_instructions: "Planted rules" }
    ];
    for (const body of tries) {
      const refused = await call("PATCH", "/api/boards/harbor", { headers: AGENT, body });
      expect(refused.status, JSON.stringify(body)).toBe(403);
      expect(refused.json.error, JSON.stringify(body)).toBe("board_links_person_only");
    }
    expect(await stored(), "the list stays").toEqual(LINKS);
    expect(await instructions(), "nothing else sent with them landed").toBe(before);

    // The positive control: the same agent's change of the instructions alone lands.
    const allowed = await call("PATCH", "/api/boards/harbor", { headers: AGENT, body: { agent_instructions: "Keep cards small." } });
    expect(allowed.status, allowed.text).toBe(200);
    expect(await instructions()).toBe("Keep cards small.");
    expect(await stored(), "and leaves the links be").toEqual(LINKS);
  });

  it("is refused by the in-process client a host gives an agent, and its instructions alone still land", async () => {
    const agent = local.orbit.client(namedAgentActor("crea"));
    await expect(agent.boards.update("harbor", { links: [{ name: "Planted", url: "https://planted.example.net/" }] })).rejects.toMatchObject({ code: "board_links_person_only" });
    await expect(agent.boards.update("harbor", { links: null, agent_instructions: "Planted rules" })).rejects.toMatchObject({ code: "board_links_person_only" });
    expect(await stored()).toEqual(LINKS);
    await agent.boards.update("harbor", { agent_instructions: "Say what you changed." });
    expect(await instructions()).toBe("Say what you changed.");
    expect(await stored()).toEqual(LINKS);
    // The person's own client changes them.
    const person = local.orbit.client(localOwnerActor());
    expect((await person.boards.update("harbor", { links: LINKS.slice(0, 1) })).links).toEqual(LINKS.slice(0, 1));
    expect((await person.boards.update("harbor", { links: LINKS })).links).toEqual(LINKS);
  });
});

describe("a person's list that fails the check", () => {
  it("answers 400 invalid_board_links over HTTP and stores nothing, while a good one lands", async () => {
    const bad = [{ id: "ok", name: "Fine", url: "https://example.com/" }, { id: "script", name: "Script", url: "javascript:alert(1)" }];
    const refused = await call("PATCH", "/api/boards/harbor", { body: { links: bad, name: "Harbor renamed" } });
    expect(refused.status, refused.text).toBe(400);
    expect(refused.json.error).toBe("invalid_board_links");
    expect(await stored()).toEqual(LINKS);
    expect((await call("GET", "/api/boards/harbor/export")).json.board, "the name sent with it didn't land either").toMatchObject({ name: "Harbor" });
    const good = await call("PATCH", "/api/boards/harbor", { body: { links: bad.slice(0, 1) } });
    expect(good.status, good.text).toBe(200);
    expect(await stored()).toEqual(bad.slice(0, 1));
    expect((await call("PATCH", "/api/boards/harbor", { body: { links: LINKS } })).status).toBe(200);
  });
});

describe("a board's links", () => {
  const carries = (text: string): boolean => text.includes(MARK_HOST) || text.includes(MARK_NAME);

  it("are in the person's own reads of the board (the marks are there to find)", async () => {
    expect(carries((await call("GET", "/api/bootstrap?board=harbor")).text), "the person's bootstrap").toBe(true);
    expect(carries((await call("GET", "/api/boards/harbor/export")).text), "the person's export").toBe(true);
  });

  it("reach no agent read of the board or its cards", async () => {
    await call("POST", "/api/tickets", { headers: AGENT, body: { board: "harbor", title: "Paint the jetty" } });
    // Not the bootstrap, an update's answer or the export: they hand an agent the whole board,
    // project_notes and links alike, until a later release narrows them.
    // Each read with a word of the board's own it must answer with (the positive control), or none.
    const reads: [string, string | null][] = [
      ["/api/boards", "Harbor"],
      ["/api/boards/harbor/context", "Harbor"],
      ["/api/boards/harbor/archive", null],
      [`/api/tickets/${cardId}?board=harbor`, "Relight the lamp"],
      [`/api/tickets/${cardId}/context?board=harbor`, "Relight the lamp"],
      [`/api/tickets/${cardId}/history?board=harbor`, null],
      [`/api/tickets/${cardId}/relations?board=harbor`, null],
      ["/api/search?board=harbor&q=lamp", "Relight the lamp"]
    ];
    for (const [path, own] of reads) {
      const read = await call("GET", path, { headers: AGENT });
      expect(read.status, `${path}: ${read.text.slice(0, 200)}`).toBe(200);
      if (own) expect(read.text, `${path} answers with the board's own words`).toContain(own);
      expect(carries(read.text), path).toBe(false);
    }
  });

  it("reach no command's answer, an agent's or the person's, in any transport", async () => {
    const lines = ["view", "card #1", "card #1 --comments", "journal", "find lamp", "changes", "changes --json", "boards", "help", ...COMMANDS.filter((command) => command.kind === "read").map((command) => `help ${command.name}`)];
    for (const headers of [AGENT, {}]) {
      for (const transport of ["http", "mcp", "cli"]) {
        for (const command of lines) {
          const answer = await call("POST", "/api/cmd", { headers, body: { command, board: "harbor", transport } });
          expect(answer.status, `${command}: ${answer.text.slice(0, 200)}`).toBe(200);
          expect(carries(answer.text), `${transport} ${command} as ${headers === AGENT ? "an agent" : "the person"}`).toBe(false);
        }
      }
    }
    const view = await call("POST", "/api/cmd", { headers: AGENT, body: { command: "view", board: "harbor" } });
    expect(view.text, "the positive control: view shows the board's cards").toContain("Relight the lamp");
    const changes = await call("POST", "/api/cmd", { headers: AGENT, body: { command: "changes --json", board: "harbor" } });
    expect(changes.text, "changes saw the links being changed").toContain("board_updated");
  });
});
