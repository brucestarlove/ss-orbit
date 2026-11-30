// MCP sessions over HTTP are capped per actor: past `maxSessionsPerActor`, the
// actor's own least recently used session closes, and another actor's keep
// answering; `maxSessions` stays as a backstop over everyone. Idle sessions
// close on a timer, without any request coming in, and `close()` stops it.

import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { namedAgentActor } from "../../src/core/actors.ts";
import type { Actor } from "../../src/core/model.ts";
import { createMcpHttp } from "../../src/mcp/http.ts";
import type { McpHttp, McpHttpOptions } from "../../src/mcp/http.ts";
import { createOrbit } from "../../src/orbit.ts";

const URL_MCP = "http://127.0.0.1:13701/mcp";
const HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };
const opened: McpHttp[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const mcp of opened.splice(0)) await mcp.close();
});

function mcpWith(options: Partial<McpHttpOptions>): McpHttp {
  const orbit = createOrbit({ store: createMemoryStore(new MemoryData()), blobs: createMemoryBlobStore() });
  const mcp = createMcpHttp(orbit, { guide: () => "guide", version: "test", ...options });
  opened.push(mcp);
  return mcp;
}

async function post(mcp: McpHttp, actor: Actor, message: Record<string, unknown>, session?: string): Promise<Response> {
  return mcp.handle(new Request(URL_MCP, { method: "POST", headers: { ...HEADERS, ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify(message) }), actor);
}

/** Opens a session as `actor` and answers its id. */
async function open(mcp: McpHttp, actor: Actor): Promise<string> {
  const response = await post(mcp, actor, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: actor.name, version: "1" } } });
  expect(response.status, await response.clone().text()).toBe(200);
  const id = response.headers.get("mcp-session-id");
  expect(id).toBeTruthy();
  await post(mcp, actor, { jsonrpc: "2.0", method: "notifications/initialized" }, id ?? "");
  return id ?? "";
}

/** The status a tool call on this session gets: 200 while it is open, 404 once closed. */
async function answers(mcp: McpHttp, actor: Actor, session: string): Promise<number> {
  const response = await post(mcp, actor, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "orbit_read", arguments: { command: "help" } } }, session);
  await response.text();
  return response.status;
}

const A = namedAgentActor("bot-a");
const B = namedAgentActor("bot-b");

describe("MCP sessions over HTTP", () => {
  it("closes only an actor's own oldest session past its cap, and another actor's keeps answering", async () => {
    const mcp = mcpWith({ maxSessionsPerActor: 2, maxSessions: 100 });
    const a = await open(mcp, A);
    const b1 = await open(mcp, B);
    const b2 = await open(mcp, B);
    expect(await answers(mcp, B, b1)).toBe(200);
    // b2 is now B's least recently used, so B's third session closes it.
    const b3 = await open(mcp, B);
    expect(await answers(mcp, B, b2)).toBe(404);
    expect(await answers(mcp, B, b1)).toBe(200);
    expect(await answers(mcp, B, b3)).toBe(200);
    expect(await answers(mcp, A, a)).toBe(200);
    expect(mcp.size()).toBe(3);
  });

  it("keeps the cap over everyone as a backstop", async () => {
    const mcp = mcpWith({ maxSessionsPerActor: 20, maxSessions: 2 });
    const a = await open(mcp, A);
    const b1 = await open(mcp, B);
    const b2 = await open(mcp, B);
    expect(await answers(mcp, A, a)).toBe(404);
    expect(await answers(mcp, B, b1)).toBe(200);
    expect(await answers(mcp, B, b2)).toBe(200);
  });

  it("closes idle sessions without a request, and close() stops the timer", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const mcp = mcpWith({ idleMs: 30 * 60_000 });
    await open(mcp, A);
    await open(mcp, B);
    expect(mcp.size()).toBe(2);
    vi.advanceTimersByTime(29 * 60_000);
    expect(mcp.size()).toBe(2);
    vi.advanceTimersByTime(3 * 60_000);
    expect(mcp.size()).toBe(0);
    expect(vi.getTimerCount()).toBe(1);
    await mcp.close();
    expect(vi.getTimerCount()).toBe(0);
  });
});

// Two sessions used in the same millisecond have the same `last`; the order of use must still decide
// which closes, or the cap closes the one just used (the cap test above failed about once in six
// runs on that tie). Date.now is frozen for the test, so every use ties.
describe("MCP sessions used in the same millisecond", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("close in order of use: the one used last stays open past the cap", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 10, 30, 12, 0, 0));
    const mcp = mcpWith({ maxSessionsPerActor: 2, maxSessions: 100 });
    const first = await open(mcp, B);
    const second = await open(mcp, B);
    // Used after the second, in the same millisecond: the second is now B's least recently used.
    expect(await answers(mcp, B, first)).toBe(200);
    const third = await open(mcp, B);
    expect(await answers(mcp, B, second), "the least recently used closed").toBe(404);
    expect(await answers(mcp, B, first), "the one used last stayed").toBe(200);
    expect(await answers(mcp, B, third)).toBe(200);
    expect(mcp.size()).toBe(2);
    expect(vi.mocked(Date.now).mock.calls.length, "the clock was the frozen one").toBeGreaterThan(0);
  });
});
