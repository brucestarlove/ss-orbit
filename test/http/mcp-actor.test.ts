// Who a request to /mcp acts as on an Orbit with no accounts (`orbit run`'s
// default resolver). An MCP client sends only what the Streamable HTTP spec
// asks for, no `x-orbit-*` headers, so it would otherwise act as the person:
// its hold, its notes and its questions would read as theirs, and its `ask`
// would never reach their notifications. So /mcp is always an agent there,
// named by `x-orbit-agent-name`, else `?agent=<name>`, else "agent", cleaned
// as every agent name is. The person's own routes are unchanged, and a host's
// resolver still decides for itself.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localOwnerActor, namedAgentActor } from "../../src/core/actors.ts";
import { createOrbitApp } from "../../src/http/app.ts";
import type { OrbitApp, OrbitAppOptions } from "../../src/http/app.ts";
import { readEnv } from "../../src/node/env.ts";
import { openLocalOrbit } from "../../src/node/local.ts";
import type { LocalOrbit } from "../../src/node/local.ts";

type Row = Record<string, unknown>;

const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-mcp-actor");
mkdirSync(base, { recursive: true });
const root = mkdtempSync(join(base, "run-"));
const ORIGIN = "http://127.0.0.1:13701";
const MCP = { guide: () => "guide" };
let local: LocalOrbit;
let app: OrbitApp;

beforeAll(async () => {
  local = await openLocalOrbit(readEnv({ HOME: join(root, "home"), DATA_DIR: join(root, "data"), ORBIT_AUTO_BACKUPS: "0", ORBIT_UPDATE_CHECK: "0" }));
  // As `orbit run` builds it: no resolveActor, MCP on.
  app = createOrbitApp(local.orbit, { version: "test", mcp: MCP });
  const made = await call(app, "POST", "/api/boards", { name: "Harbor", slug: "harbor" });
  expect(made.status, made.text).toBe(201);
  for (const title of ["One", "Two", "Three", "Four", "Five", "Six"]) {
    const card = await command(app, `new "${title}" --board harbor --lane "AI Ready"`);
    expect(card.ok, card.text).toBe(true);
  }
});

afterAll(async () => {
  await app.close?.();
  await local.close();
  rmSync(root, { recursive: true, force: true });
});

async function call(on: OrbitApp, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; text: string; json: Row; headers: Headers }> {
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
  return { status: response.status, text, json, headers: response.headers };
}

/** A command as the person (no agent headers), through POST /api/cmd. */
async function command(on: OrbitApp, line: string, json = false): Promise<{ ok: boolean; text: string; data: Row }> {
  const answer = await call(on, "POST", "/api/cmd", { command: line, json });
  return { ok: answer.json.ok === true, text: typeof answer.json.text === "string" ? answer.json.text : answer.text, data: (answer.json.data ?? {}) as Row };
}

/** A stock MCP client: only what the Streamable HTTP spec has it send. */
async function mcpClient(on: OrbitApp, path: string, headers: Record<string, string> = {}): Promise<{ tool: (name: string, args: Row) => Promise<{ text: string; isError: boolean }> }> {
  let session: string | null = null;
  let id = 0;
  const post = async (message: Row): Promise<Row> => {
    const answer = await call(on, "POST", path, message, { accept: "application/json, text/event-stream", ...(session ? { "mcp-session-id": session } : {}), ...headers });
    session = answer.headers.get("mcp-session-id") ?? session;
    if (answer.status >= 300) throw new Error(`/mcp answered ${answer.status}: ${answer.text}`);
    return answer.json;
  };
  await post({ jsonrpc: "2.0", id: ++id, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "stock-client", version: "1" } } });
  expect(session, "the initialize opened a session").not.toBeNull();
  await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  return {
    tool: async (name, args) => {
      const reply = await post({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } });
      const result = (reply.result ?? {}) as { content?: { text?: string }[]; isError?: boolean };
      return { text: (result.content ?? []).map((part) => part.text ?? "").join("\n"), isError: result.isError === true };
    }
  };
}

/** Who holds card n, as the person reads it. */
async function holderOf(n: number): Promise<{ name: string; id: string | null } | null> {
  const card = await command(app, `card harbor#${n}`, true);
  expect(card.ok, card.text).toBe(true);
  return (card.data.holder ?? null) as { name: string; id: string | null } | null;
}

/** The kinds and authors of card n's comments, as the person reads them. */
async function commentsOf(n: number): Promise<{ author: string; kind: string; body: string }[]> {
  const found = await call(app, "GET", `/api/tickets/lookup?board=harbor&number=${n}`);
  expect(found.status, found.text).toBe(200);
  const id = String((found.json.ticket as { id?: string } | undefined)?.id ?? found.json.id);
  const list = await call(app, "GET", `/api/tickets/${id}/comments?board=harbor`);
  expect(list.status, list.text).toBe(200);
  return ((list.json.comments ?? list.json) as { author: string; kind: string; body: string }[]).map(({ author, kind, body }) => ({ author, kind, body }));
}

describe("/mcp on an Orbit with no accounts", () => {
  it("serves a stock client as an agent: its hold, its note and its question are an agent's, and the question reaches the person", async () => {
    const agent = namedAgentActor("agent");
    const client = await mcpClient(app, "/mcp?board=harbor");
    const took = await client.tool("orbit_write", { command: "take #1" });
    expect(took.isError, took.text).toBe(false);
    const holder = await holderOf(1);
    expect(holder?.name).toBe(agent.name);
    expect(holder?.id).toBe(agent.id);
    expect(holder?.id).not.toBe(localOwnerActor().id);

    const noted = await client.tool("orbit_write", { command: "note #1", text: "a note over /mcp" });
    expect(noted.isError, noted.text).toBe(false);
    const note = (await commentsOf(1)).find((comment) => comment.body === "a note over /mcp");
    expect(note?.author).toBe(agent.name);
    expect(note?.kind).toBe("agent_note");

    const before = await call(app, "GET", "/api/notifications");
    expect(before.status, before.text).toBe(200);
    const asked = await client.tool("orbit_write", { command: "ask #1", text: "which size?" });
    expect(asked.isError, asked.text).toBe(false);
    const after = await call(app, "GET", "/api/notifications");
    const asks = ((after.json.items ?? []) as { kind: string; who: { type: string; name: string }; extra: { number: number } }[]).filter((item) => item.kind === "card.ask" && item.extra.number === 1);
    expect(asks.length, after.text).toBe(1);
    expect(asks[0]?.who.type).toBe("agent");
    expect(asks[0]?.who.name).toBe(agent.name);
  });

  it("names the agent from ?agent=, cleaned as every agent name is", async () => {
    const claude = await mcpClient(app, "/mcp?board=harbor&agent=claude");
    expect((await claude.tool("orbit_write", { command: "take #2" })).isError).toBe(false);
    expect(await holderOf(2)).toMatchObject({ name: "claude", id: namedAgentActor("claude").id });

    const spaced = await mcpClient(app, `/mcp?board=harbor&agent=${encodeURIComponent("  Night\nwatch  ")}`);
    expect((await spaced.tool("orbit_write", { command: "take #3" })).isError).toBe(false);
    const cleaned = namedAgentActor("  Night\nwatch  ");
    expect(await holderOf(3)).toMatchObject({ name: cleaned.name, id: cleaned.id });
  });

  it("takes the name from x-orbit-agent-name before ?agent=", async () => {
    const named = await mcpClient(app, "/mcp?board=harbor&agent=claude", { "x-orbit-agent-name": "crea" });
    expect((await named.tool("orbit_write", { command: "take #4" })).isError).toBe(false);
    expect(await holderOf(4)).toMatchObject({ name: "crea", id: namedAgentActor("crea").id });
  });

  it("leaves the person's own routes as the person", async () => {
    const took = await command(app, "take harbor#5");
    expect(took.ok, took.text).toBe(true);
    expect(await holderOf(5)).toMatchObject({ name: localOwnerActor().name, id: localOwnerActor().id });
    // The same name in the query of a JSON route names no one.
    const made = await call(app, "POST", "/api/tickets?agent=claude", { board: "harbor", title: "Seven" });
    expect(made.status, made.text).toBe(201);
    expect(made.json.created_by).toBe(localOwnerActor().name);
  });

  it("lets a host's resolver decide who /mcp is", async () => {
    const options: OrbitAppOptions = { version: "test", mcp: MCP, resolveActor: () => localOwnerActor() };
    const hosted = createOrbitApp(local.orbit, options);
    try {
      const client = await mcpClient(hosted, "/mcp?board=harbor&agent=claude");
      expect((await client.tool("orbit_write", { command: "take #6" })).isError).toBe(false);
      expect(await holderOf(6)).toMatchObject({ name: localOwnerActor().name, id: localOwnerActor().id });
    } finally {
      await hosted.close?.();
    }
  });
});

// A host's refusal is logged, and anyone chooses the path: its encoded control characters must not
// reach the host's log decoded (an escape sequence there can write a terminal's clipboard or forge a line).
describe("a host's refusals in the log", () => {
  it("logs the path as sent, never decoded into control characters", async () => {
    const lines: string[] = [];
    const hosted = createOrbitApp(local.orbit, { version: "test", resolveActor: () => null, log: (line: string) => lines.push(line) });
    try {
      for (const path of ["/api/x%1B]52;c;aGk=%07", "/%61pi/x%0AOrbit:%20200%20forged"]) {
        const res = await hosted.fetch(new Request(`${ORIGIN}${path}`));
        expect(res.status, path).toBe(401);
      }
      const logged = lines.join("\n");
      expect(logged).toMatch(/401 unauthorized/);
      // Control characters, tab and line feed aside (a log keeps those).
      let control = 0;
      for (let i = 0; i < logged.length; i += 1) {
        const code = logged.charCodeAt(i);
        if ((code < 32 && code !== 9 && code !== 10) || code === 127) control += 1;
      }
      expect(control, JSON.stringify(logged)).toBe(0);
    } finally {
      await hosted.close?.();
    }
  });
});
