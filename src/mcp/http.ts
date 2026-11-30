/**
 * MCP over Streamable HTTP, for the HTTP app's /mcp: the same server, tools,
 * instructions and answers as `orbit mcp` over stdio (./server.ts), one per
 * MCP session.
 *
 * A session is the agent's connection: it holds the command session (the
 * board `boards use` picked), as one `orbit mcp` process does. Each session
 * belongs to the actor that opened it, so a request that names a session
 * acts as that session's actor only when its own credential resolves to the
 * same actor; any other actor is told the session doesn't exist (404, which
 * tells a client to start a new one). Sessions idle past `idleMs` are closed,
 * checked every minute whether or not requests come in. Past
 * `maxSessionsPerActor` an actor's own least recently used session goes
 * first, so one actor can't push out another's; past `maxSessions` the least
 * recently used of all goes, as a backstop.
 *
 * A session keeps the actor it opened with: its client is built once, at
 * `initialize`. A host that narrows an actor's rights closes that actor's
 * sessions.
 */

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import type { Actor } from "../core/model.ts";
import type { Orbit } from "../orbit.ts";
import { createMcpServer } from "./server.ts";
import type { McpServerOptions } from "./options.ts";

export interface McpHttpOptions extends McpServerOptions {
  /** A session unused this long is closed. Default 30 minutes. */
  idleMs?: number;
  /** The most sessions kept open at once; past it the least recently used is closed. Default 200. */
  maxSessions?: number;
  /** The most sessions one actor keeps open; past it that actor's own least recently used is closed. Default 20. */
  maxSessionsPerActor?: number;
}

export interface McpHttp {
  /** Answers one request to /mcp as `actor`. */
  handle(request: Request, actor: Actor): Promise<Response>;
  /** How many sessions are open (for a host's own checks). */
  size(): number;
  close(): Promise<void>;
}

interface Session {
  key: string;
  server: ReturnType<typeof createMcpServer>;
  transport: WebStandardStreamableHTTPServerTransport;
  last: number;
}

/** Who a session belongs to: the actor's kind, id and name, as the credential resolved them. */
const actorKey = (actor: Actor): string => JSON.stringify([actor.type, actor.id, actor.name]);

function notFound(): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message: "Session not found" }, id: null }), {
    status: 404,
    headers: { "Content-Type": "application/json" }
  });
}

/** A board slug the MCP URL names (`/mcp?board=<slug>`), as ORBIT_BOARD names one for `orbit mcp`. */
function boardOf(request: Request): string | null {
  const board = new URL(request.url).searchParams.get("board")?.trim() ?? "";
  return /^[a-z0-9][a-z0-9-]{0,79}$/.test(board) ? board : null;
}

export function createMcpHttp(orbit: Orbit, options: McpHttpOptions): McpHttp {
  const idleMs = options.idleMs ?? 30 * 60_000;
  const maxSessions = options.maxSessions ?? 200;
  const maxSessionsPerActor = options.maxSessionsPerActor ?? 20;
  const sessions = new Map<string, Session>();

  const drop = (id: string): void => {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    void session.server.close().catch(() => undefined);
  };

  /** Closes the least recently used session among those `count` keeps while there are more than `max`. */
  const trim = (max: number, count: (session: Session) => boolean): void => {
    for (;;) {
      let oldest: [string, number] | null = null;
      let held = 0;
      for (const [id, session] of sessions) {
        if (!count(session)) continue;
        held += 1;
        if (!oldest || session.last < oldest[1]) oldest = [id, session.last];
      }
      if (held <= max || !oldest) return;
      drop(oldest[0]);
    }
  };

  const sweep = (now: number, key?: string): void => {
    for (const [id, session] of sessions) if (now - session.last > idleMs) drop(id);
    if (key !== undefined) trim(maxSessionsPerActor, (session) => session.key === key);
    trim(maxSessions, () => true);
  };

  // Idle sessions close on time even when no request comes in; the timer never keeps a process alive.
  const timer: ReturnType<typeof setInterval> = setInterval(() => {
    sweep(Date.now());
  }, 60_000);
  (timer as { unref?: () => void }).unref?.();

  async function handle(request: Request, actor: Actor): Promise<Response> {
    const now = Date.now();
    sweep(now);
    const id = request.headers.get("mcp-session-id");
    if (id) {
      const session = sessions.get(id);
      if (!session || session.key !== actorKey(actor)) return notFound();
      session.last = now;
      // Kept in order of use as well: of two sessions used in the same millisecond, the one used first closes first.
      sessions.delete(id);
      sessions.set(id, session);
      return session.transport.handleRequest(request);
    }
    // No session yet: only an initialize opens one; the transport refuses anything else.
    const client = orbit.client(actor, { transport: "mcp", shared: true, board: boardOf(request) });
    const server = createMcpServer(client, options);
    const transport: WebStandardStreamableHTTPServerTransport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (sessionId) => {
        const key = actorKey(actor);
        sessions.set(sessionId, { key, server, transport, last: Date.now() });
        sweep(Date.now(), key);
      },
      onsessionclosed: (sessionId) => {
        drop(sessionId);
      }
    });
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    if (!transport.sessionId || !sessions.has(transport.sessionId)) await server.close().catch(() => undefined);
    return response;
  }

  return {
    handle,
    size: () => sessions.size,
    close: async () => {
      clearInterval(timer);
      for (const id of [...sessions.keys()]) drop(id);
      await Promise.resolve();
    }
  };
}
