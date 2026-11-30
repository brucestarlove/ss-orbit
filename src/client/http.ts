/**
 * The OrbitClient over HTTP: `createHttpClient({ baseUrl })` calls an Orbit's
 * JSON API with any `fetch` (remote agents, the CLI in remote mode, the web
 * app, the Suite). Each method is one route; a refusal comes back as the
 * OrbitError the server answered with.
 *
 * A command session's board lives here, on the caller's side: the server
 * forgets between requests, so each command sends the board this client
 * chose last, and the caller's orbit.json as it reads it.
 */

import { ERROR_CODES, OrbitError } from "../core/errors.ts";
import type { ErrorCode } from "../core/errors.ts";
import type { BoardChange } from "../core/model.ts";
import type { RepoChoice } from "../commands/index.ts";
import type { ContextOptions } from "../core/agent.ts";
import { DOWNLOAD_TYPE, isShownImage } from "../core/image-types.ts";
import { objectUrl } from "./object-url.ts";
import type { CommandReply, Hint, OrbitClient, StreamState } from "./types.ts";

export interface HttpClientOptions {
  baseUrl: string;
  /** Default: globalThis.fetch. The browser edition passes its in-page app's. */
  fetch?: typeof fetch;
  /** x-orbit-agent-name, or a host's own auth. */
  headers?: Record<string, string>;
  /**
   * This browser tab's id, sent as `x-orbit-tab` with each request: a
   * person's events record it and the changes carry it back as `tab`, so the
   * tab can tell its own writes from everyone else's. 8 to 64 letters,
   * digits, `-` and `_`; Orbit drops anything else.
   */
  tab?: string;
  /** The board a command session starts on (ORBIT_BOARD). */
  board?: string | null;
  /** The caller's orbit.json, read where it runs, sent with each command. */
  repo?: () => RepoChoice | null;
  /**
   * How `attachments.url()` gives an image: `route` (the default), the
   * server's address for its bytes; `object`, the bytes fetched and given as
   * an object URL, for a `fetch` no browser can reach by address (the
   * browser edition's in-page app) or a server that needs headers.
   */
  images?: "route" | "object";
  /**
   * The live stream's reconnect delays, in ms: the first, and the most it doubles to (default 1,000
   * and 30,000). Each wait is drawn at random around its delay, from `1 - spread` to `1 + spread`
   * times it (default 0.5; 0 for exact waits), so the tabs a restart drops don't all come back in
   * the same instant.
   */
  reconnect?: { firstMs?: number; maxMs?: number; spread?: number };
  /** With no byte from the stream for this long (heartbeats included), it reconnects. Default 75,000 (the server's heartbeat is 30,000). */
  staleMs?: number;
}

type Query = Record<string, unknown>;

interface Call {
  query?: Query;
  body?: unknown;
  raw?: { bytes: Uint8Array; type: string; name?: string };
  ok?: number[];
}

function repoFields(repo: RepoChoice | null): Record<string, string> {
  if (!repo) return {};
  const fields: Record<string, string> = {};
  if (repo.board) fields.repo_board = repo.board;
  if (repo.problem) fields.repo_board_problem = repo.problem;
  if (repo.problem === "not_slug" && typeof repo.value === "string") fields.repo_board = repo.value;
  return fields;
}

const hintQuery = (hint: Hint = {}): Query => ({ board_id: hint.board_id, board: hint.board });

export function createHttpClient(options: HttpClientOptions): OrbitClient {
  const base = options.baseUrl.replace(/\/+$/, "");
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  let sessionBoard = options.board ?? null;

  async function send(method: string, path: string, call: Call = {}): Promise<Response> {
    const url = new URL(`${base}${path}`);
    for (const [key, value] of Object.entries(call.query ?? {})) {
      if (value !== undefined && value !== null && value !== "" && value !== false) url.searchParams.set(key, typeof value === "string" ? value : JSON.stringify(value));
    }
    const headers: Record<string, string> = { ...options.headers };
    if (options.tab) headers["x-orbit-tab"] = options.tab;
    let body: RequestInit["body"];
    if (call.raw) {
      headers["Content-Type"] = call.raw.type;
      if (call.raw.name) headers["X-File-Name"] = call.raw.name;
      body = call.raw.bytes as Uint8Array<ArrayBuffer>;
    } else if (call.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(call.body);
    }
    const response = await doFetch(url, { method, headers, body });
    if (!(call.ok ?? [200, 201, 202]).includes(response.status)) {
      const text = await response.text();
      let payload: { error?: unknown; message?: unknown } = {};
      try {
        payload = JSON.parse(text) as typeof payload;
      } catch {
        payload = { message: text };
      }
      const code = typeof payload.error === "string" ? payload.error : "";
      const message = typeof payload.message === "string" && payload.message ? payload.message : code || `Orbit API ${method} ${url.pathname} failed with HTTP ${response.status}`;
      if (code in ERROR_CODES) throw new OrbitError(code as ErrorCode, { message });
      throw new Error(message);
    }
    return response;
  }

  async function request<T>(method: string, path: string, call: Call = {}): Promise<T> {
    const response = await send(method, path, call);
    const text = await response.text();
    return (text ? JSON.parse(text) : {}) as T;
  }

  const id = encodeURIComponent;
  const get = <T>(path: string, query?: Query): Promise<T> => request<T>("GET", path, query ? { query } : {});
  const ticket = (ticketId: string, rest = ""): string => `/api/tickets/${id(ticketId)}${rest}`;
  const contextQuery = (opts: ContextOptions = {}, hint?: Hint): Query => ({
    ...hintQuery(hint),
    max_chars_per_field: opts.max_chars_per_field,
    comment_limit: opts.comment_limit,
    include_parent_full: opts.include_parent_full ? "true" : undefined,
    include_related_full: opts.include_related_full ? "true" : undefined
  });
  const contentPath = (ticketId: string, attachmentId: string): string => ticket(ticketId, `/attachments/${id(attachmentId)}/content`);

  return {
    health: () => get("/api/health"),
    version: (opts = {}) => get("/api/version", { refresh: opts.refresh ? "1" : undefined }),
    update: () => request("POST", "/api/update"),
    bootstrap: (hint) => get("/api/bootstrap", hintQuery(hint)),
    sessions: (opts = {}) => get("/api/sessions", { since: opts.since }),
    async command(input) {
      const body = {
        command: input.command,
        argv: input.argv,
        text: input.text,
        json: Boolean(input.json),
        read_only: Boolean(input.readOnly),
        board: sessionBoard,
        transport: input.transport ?? "mcp",
        ...repoFields(options.repo?.() ?? null)
      };
      const reply = await request<CommandReply>("POST", "/api/cmd", { body, ok: [200, 422] });
      if (reply.board) sessionBoard = reply.board;
      return reply;
    },
    search: (hint, q) =>
      get("/api/search", {
        ...hintQuery(hint),
        q: q.q,
        limit: q.limit,
        mode: q.mode,
        include_full: q.include_full ? "true" : undefined,
        fields: Array.isArray(q.fields) ? q.fields.join(",") : q.fields,
        max_chars_per_field: q.max_chars_per_field
      }),
    searchAll: (q) => get("/api/search/all", { q: q.q, current: q.current, per_board: q.per_board, limit: q.limit }),
    boards: {
      list: () => get("/api/boards"),
      create: (input) => request("POST", "/api/boards", { body: input }),
      update: (board, patch) => request("PATCH", `/api/boards/${id(board)}`, { body: patch }),
      remove: (board, input) => request("DELETE", `/api/boards/${id(board)}`, { body: input }),
      context: (board, opts = {}) => get(`/api/boards/${id(board)}/context`, { include_struck: opts.include_struck ? "true" : undefined }),
      archive: (board) => get(`/api/boards/${id(board)}/archive`),
      export: (board, opts = {}) => get(`/api/boards/${id(board)}/export`, { include_attachments: opts.include_attachments ? "true" : undefined }),
      import: (input) => request("POST", "/api/admin/import", { body: input })
    },
    states: {
      create: (board, input) => request("POST", `/api/boards/${id(board)}/states`, { body: input }),
      update: (stateId, patch, hint) => request("PATCH", `/api/states/${id(stateId)}`, { body: patch, query: hintQuery(hint) }),
      reorder: (board, input) => request("PATCH", `/api/boards/${id(board)}/states`, { body: input }),
      remove: (stateId, hint) => request("DELETE", `/api/states/${id(stateId)}`, { query: hintQuery(hint) })
    },
    tickets: {
      create: (input) => request("POST", "/api/tickets", { body: input }),
      lookup: (hint, by) => get("/api/tickets/lookup", { ...hintQuery(hint), number: by.number, title: by.title }),
      read: (ticketId, hint) => get(ticket(ticketId), hintQuery(hint)),
      update: (ticketId, patch, hint) => request("PATCH", ticket(ticketId), { body: patch, query: hintQuery(hint) }),
      archive: (ticketId, hint) => request("POST", ticket(ticketId, "/archive"), { query: hintQuery(hint) }),
      restore: (ticketId, hint) => request("POST", ticket(ticketId, "/restore"), { query: hintQuery(hint) }),
      remove: (ticketId, hint) => request("DELETE", ticket(ticketId), { query: hintQuery(hint) }),
      context: (ticketId, opts, hint) => get(ticket(ticketId, "/context"), contextQuery(opts, hint)),
      contextFull: (ticketId, opts, hint) => get(ticket(ticketId, "/context/full"), contextQuery(opts, hint)),
      dispatchPacket: (ticketId, opts, hint) => get(ticket(ticketId, "/dispatch-packet"), contextQuery(opts, hint)),
      history: (ticketId, hint) => get(ticket(ticketId, "/history"), hintQuery(hint)),
      relations: (ticketId, hint) => get(ticket(ticketId, "/relations"), hintQuery(hint)),
      blockers: (ticketId, hint) => get(ticket(ticketId, "/blockers"), hintQuery(hint)),
      movePlan: (ticketId, board, hint) => get(ticket(ticketId, "/move"), { ...hintQuery(hint), to: board }),
      move: (ticketId, input, hint) => request("POST", ticket(ticketId, "/move"), { body: input, query: hintQuery(hint) })
    },
    comments: {
      list: (ticketId, hint) => get(ticket(ticketId, "/comments"), hintQuery(hint)),
      create: (ticketId, input, hint) => request("POST", ticket(ticketId, "/comments"), { body: input, query: hintQuery(hint) }),
      update: (ticketId, commentId, patch, hint) => request("PATCH", ticket(ticketId, `/comments/${id(commentId)}`), { body: patch, query: hintQuery(hint) })
    },
    attachments: {
      list: (ticketId, hint) => get(ticket(ticketId, "/attachments"), hintQuery(hint)),
      create: (ticketId, bytes, meta, hint) => {
        const raw: NonNullable<Call["raw"]> = { bytes, type: meta.mime_type };
        if (meta.original_name) raw.name = meta.original_name;
        return request("POST", ticket(ticketId, "/attachments"), { raw, query: hintQuery(hint) });
      },
      async content(ticketId, attachmentId, hint) {
        const response = await send("GET", contentPath(ticketId, attachmentId), { query: hintQuery(hint) });
        const mime = response.headers.get("content-type") ?? DOWNLOAD_TYPE;
        return { bytes: new Uint8Array(await response.arrayBuffer()), mime_type: mime, download_only: !isShownImage(mime), original_name: dispositionName(response.headers.get("content-disposition")) };
      },
      async url(ticketId, attachmentId, hint) {
        if (options.images === "object") {
          const response = await send("GET", contentPath(ticketId, attachmentId), { query: hintQuery(hint) });
          return objectUrl(new Uint8Array(await response.arrayBuffer()), response.headers.get("content-type") ?? "application/octet-stream");
        }
        const url = new URL(`${base}${contentPath(ticketId, attachmentId)}`);
        for (const [key, value] of Object.entries(hintQuery(hint))) if (typeof value === "string" && value) url.searchParams.set(key, value);
        return { url: url.href, release: () => undefined };
      },
      remove: (ticketId, attachmentId, hint) => request("DELETE", ticket(ticketId, `/attachments/${id(attachmentId)}`), { query: hintQuery(hint) })
    },
    artifacts: {
      read: (ticketId, path, hint) => get(ticket(ticketId, "/artifacts/markdown"), { ...hintQuery(hint), path }),
      write: (ticketId, input, hint) => request("POST", ticket(ticketId, "/artifacts/markdown"), { body: input, query: hintQuery(hint) })
    },
    verdicts: {
      list: (ticketId, opts = {}, hint) => get(ticket(ticketId, "/review-verdicts"), { ...hintQuery(hint), limit: opts.limit }),
      create: (ticketId, input, hint) => request("POST", ticket(ticketId, "/review-verdicts"), { body: input, query: hintQuery(hint) }),
      get: (reviewId, hint) => get(`/api/review-verdicts/${id(reviewId)}`, hintQuery(hint))
    },
    entries: {
      create: (board, input) => request("POST", `/api/boards/${id(board)}/entries`, { body: input }),
      update: (entryId, patch, hint) => request("PATCH", `/api/board-entries/${id(entryId)}`, { body: patch, query: hintQuery(hint) }),
      remove: (entryId, hint) => request("DELETE", `/api/board-entries/${id(entryId)}`, { query: hintQuery(hint) })
    },
    relations: {
      create: (input) => request("POST", "/api/relations", { body: input }),
      remove: (relationId, hint) => request("DELETE", `/api/relations/${id(relationId)}`, { query: hintQuery(hint) })
    },
    capture: {
      get: () => get("/api/capture/board"),
      set: (board) => request("PUT", "/api/capture/board", { body: { board } }),
      add: (input) => request("POST", "/api/capture", { body: input })
    },
    notifications: {
      list: (input = {}) => get("/api/notifications", { limit: input.limit, next: input.next }),
      seen: (input) => request("POST", "/api/notifications/seen", { body: { cursor: input.cursor } })
    },
    agent: {
      claimNext: (hint, filters = {}) => request("POST", "/api/agent/claim-next", { body: { ...filters, ...hintQuery(hint) } }),
      claim: (input) => request("POST", "/api/agent/claim", { body: input }),
      checkpoint: (input) => request("POST", "/api/agent/checkpoint", { body: input }),
      complete: (input) => request("POST", "/api/agent/complete", { body: input })
    },
    changes(boardId, listener, opts = {}) {
      const controller = new AbortController();
      void followChanges({
        doFetch,
        url: `${base}/api/events/stream?board_id=${id(boardId)}`,
        headers: options.headers ?? {},
        signal: controller.signal,
        listener,
        onState: opts.onState ?? (() => undefined),
        firstMs: options.reconnect?.firstMs ?? 1000,
        maxMs: options.reconnect?.maxMs ?? 30_000,
        spread: Math.min(Math.max(options.reconnect?.spread ?? 0.5, 0), 1),
        after: opts.after ?? null,
        staleMs: options.staleMs ?? 75_000
      });
      return () => {
        controller.abort();
      };
    }
  };
}

interface Follow {
  doFetch: typeof fetch;
  url: string;
  headers: Record<string, string>;
  signal: AbortSignal;
  listener: (change: BoardChange) => void;
  onState: (state: StreamState) => void;
  firstMs: number;
  maxMs: number;
  spread: number;
  after: string | null;
  staleMs: number;
}

/** Resolves after `ms`, or at once when `signal` aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
  });
}

/**
 * Follows a board's server-sent event stream until aborted: each change to
 * `listener`, in order. When the stream drops it waits (about 1 s, doubling
 * to 30 s, each wait spread at random) and reconnects with `Last-Event-ID`,
 * so the server replays what was missed; `after` starts it that way. Its state goes to `onState`: connecting, then live, then down
 * while it is lost (and retrying), live again once back. A board that is
 * gone (404) ends it, down.
 */
async function followChanges(f: Follow): Promise<void> {
  let lastId: string | null = f.after;
  let delay = f.firstMs;
  let state: StreamState | null = null;
  const report = (next: StreamState): void => {
    if (next === state || f.signal.aborted) return;
    state = next;
    f.onState(next);
  };
  const aborted = (): boolean => f.signal.aborted;
  report("connecting");
  while (!aborted()) {
    const attempt = new AbortController();
    const stop = (): void => {
      attempt.abort();
    };
    f.signal.addEventListener("abort", stop);
    const quiet: { timer: ReturnType<typeof setTimeout> | null } = { timer: null };
    const watchdog = (): void => {
      if (quiet.timer) clearTimeout(quiet.timer);
      quiet.timer = setTimeout(stop, f.staleMs);
    };
    try {
      const headers: Record<string, string> = { ...f.headers, Accept: "text/event-stream" };
      if (lastId) headers["Last-Event-ID"] = lastId;
      watchdog();
      const response = await f.doFetch(f.url, { headers, signal: attempt.signal });
      if (response.status === 404) {
        report("down");
        return;
      }
      if (!response.ok || !response.body) throw new Error(`event stream answered ${response.status}`);
      report("live");
      delay = f.firstMs;
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        watchdog();
        buffer += value;
        let end: number;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          let data = "";
          let frameId: string | null = null;
          for (const line of frame.split("\n")) {
            if (line.startsWith("data: ")) data += (data ? "\n" : "") + line.slice(6);
            else if (line.startsWith("id: ")) frameId = line.slice(4);
          }
          if (!data) continue;
          if (frameId) lastId = frameId;
          f.listener(JSON.parse(data) as BoardChange);
        }
      }
    } catch {
      // Dropped, refused or gone quiet: wait, then reconnect.
    } finally {
      if (quiet.timer) clearTimeout(quiet.timer);
      f.signal.removeEventListener("abort", stop);
    }
    if (aborted()) return;
    report("down");
    await pause(delay * (1 - f.spread + 2 * f.spread * Math.random()), f.signal);
    delay = Math.min(delay * 2, f.maxMs);
  }
}

/** The file name a `Content-Disposition` gives (its UTF-8 form first), or "". */
function dispositionName(value: string | null): string {
  if (!value) return "";
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(value);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      // Fall back to the plain name.
    }
  }
  return /filename="([^"]*)"/i.exec(value)?.[1] ?? "";
}
