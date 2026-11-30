// Where a remote client sends ORBIT_API_TOKEN. With a token set, the CLI and
// `orbit mcp` in remote mode refuse a plain http: ORBIT_API_URL unless it
// stays on this computer (127.0.0.1, ::1, localhost) or on a tailnet (a
// *.ts.net name, or 100.64.0.0/10), since anything else would carry the token
// in clear. They never follow a redirect: the answer names the address it
// pointed to. The token appears in no output or error. Tokens here are made up.

import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { remoteUrlProblem } from "../../src/node/env.ts";

const TOKEN = "made-up-token-7f3a91c2";
const BIN = resolve(import.meta.dirname, "..", "..", "lib", "cli", "orbit.js");
const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-remote-url");
mkdirSync(base, { recursive: true });
const root = mkdtempSync(join(base, "run-"));
for (const dir of ["home", "data", "tmp"]) mkdirSync(join(root, dir), { recursive: true });

interface Seen {
  port: number;
  url: string;
  auth: string | null;
}
const seen: Seen[] = [];
const servers: Server[] = [];

function listen(handler: (request: IncomingMessage, port: number) => { status: number; headers: Record<string, string>; body: string }): Promise<number> {
  return new Promise((done) => {
    const server = createServer((request, response) => {
      const port = (server.address() as AddressInfo).port;
      seen.push({ port, url: request.url ?? "", auth: request.headers.authorization ?? null });
      request.resume();
      request.on("end", () => {
        const answer = handler(request, port);
        response.writeHead(answer.status, answer.headers);
        response.end(answer.body);
      });
    });
    servers.push(server);
    server.listen(0, "127.0.0.1", () => {
      done((server.address() as AddressInfo).port);
    });
  });
}

let catcher = 0;
let redirector = 0;
const hits = (port: number): Seen[] => seen.filter((request) => request.port === port);

beforeAll(async () => {
  // Answers every command as a remote Orbit would, so a request that reaches it succeeds.
  catcher = await listen(() => ({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ ok: true, text: "caught", board: null, kind: "read" }) }));
  redirector = await listen((request) => ({ status: 307, headers: { location: `http://127.0.0.1:${catcher}${request.url ?? "/"}` }, body: "" }));
});

afterAll(async () => {
  await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
  rmSync(root, { recursive: true, force: true });
});

/** Runs the built `orbit` bin in remote mode with the given URL and token, feeding `input` to stdin. */
function orbit(args: string[], url: string, token: string | null, input = ""): Promise<{ code: number | null; out: string }> {
  return new Promise((done) => {
    const env: Record<string, string> = {
      PATH: process.env.PATH ?? "",
      HOME: join(root, "home"),
      DATA_DIR: join(root, "data"),
      TMPDIR: join(root, "tmp"),
      ORBIT_MODE: "remote",
      ORBIT_API_URL: url,
      ORBIT_AGENT_NAME: "probe",
      ORBIT_UPDATE_CHECK: "0",
      ...(token ? { ORBIT_API_TOKEN: token } : {})
    };
    const child = spawn(process.execPath, [BIN, ...args], { cwd: root, env });
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (out += chunk.toString()));
    const timer = setTimeout(() => child.kill(), 15_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, out });
    });
    if (input) {
      child.stdin.write(input);
      // `orbit mcp` answers each line, then ends when stdin does.
      setTimeout(() => child.stdin.end(), 2_000);
    } else child.stdin.end();
  });
}

const MCP_VIEW = [
  { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "probe", version: "1" } } },
  { jsonrpc: "2.0", method: "notifications/initialized" },
  { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "orbit_read", arguments: { command: "view" } } }
]
  .map((message) => JSON.stringify(message))
  .join("\n")
  .concat("\n");

describe("remoteUrlProblem", () => {
  it.each([
    "https://orbit.example.com",
    "https://100.200.1.1:13701",
    "http://127.0.0.1:13701",
    "http://localhost:13701",
    "http://LOCALHOST",
    "http://[::1]:13701",
    "http://box.tail1234.ts.net:13701",
    "http://100.64.0.7:13701",
    "http://100.127.255.254"
  ])("lets a token go to %s", (apiUrl) => {
    expect(remoteUrlProblem({ apiUrl, apiToken: TOKEN })).toBeNull();
  });

  it.each(["http://orbit.example.com", "http://10.0.0.5:13701", "http://100.63.255.255", "http://100.128.0.1", "http://ts.net", "http://box.ts.net.example.com", "http://127.0.0.1.example.com", "http://0.0.0.0:13701", "ftp://orbit.example.com"])(
    "refuses to send a token to %s",
    (apiUrl) => {
      const problem = remoteUrlProblem({ apiUrl, apiToken: TOKEN });
      expect(problem).toBeTruthy();
      expect(problem).not.toContain(TOKEN);
    }
  );

  it("changes nothing without a token", () => {
    expect(remoteUrlProblem({ apiUrl: "http://orbit.example.com", apiToken: "" })).toBeNull();
  });
});

describe("a remote client with a token", () => {
  it("refuses a plain http: address off this computer, in the CLI and in orbit mcp, and sends nothing", async () => {
    // 0.0.0.0 isn't an address the token may go to, yet on Linux it reaches this computer's
    // catcher, so a client that sent the request anyway shows up in `seen`.
    const refused = `http://0.0.0.0:${catcher}`;
    const before = hits(catcher).length;
    const cli = await orbit(["view"], refused, TOKEN);
    expect(cli.code, cli.out).toBe(1);
    expect(cli.out.trim()).not.toBe("");
    expect(cli.out).not.toContain(TOKEN);
    const mcp = await orbit(["mcp"], refused, TOKEN, MCP_VIEW);
    expect(mcp.code, mcp.out).toBe(1);
    expect(mcp.out).not.toContain(TOKEN);
    expect(mcp.out).not.toContain('"result"');
    expect(hits(catcher).length - before).toBe(0);

    // Controls: without a token the same address is used, and with one a loopback address is.
    const open = await orbit(["view"], refused, null);
    expect(open.code, open.out).toBe(0);
    const local = await orbit(["view"], `http://127.0.0.1:${catcher}`, TOKEN);
    expect(local.code, local.out).toBe(0);
    expect(local.out).not.toContain(TOKEN);
    expect(hits(catcher).length - before).toBe(2);
  });

  it("never follows a redirect, and names where it pointed, in the CLI and in orbit mcp", async () => {
    const before = hits(catcher).length;
    const cli = await orbit(["view"], `http://127.0.0.1:${redirector}`, TOKEN);
    expect(cli.code, cli.out).toBe(1);
    expect(cli.out).toContain(`http://127.0.0.1:${catcher}`);
    expect(cli.out).not.toContain(TOKEN);
    const mcp = await orbit(["mcp"], `http://127.0.0.1:${redirector}`, TOKEN, MCP_VIEW);
    const reply = mcp.out
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as { id?: number; result?: { isError?: boolean; content?: { text?: string }[] } })
      .find((message) => message.id === 2);
    expect(reply?.result?.isError, mcp.out).toBe(true);
    expect(reply?.result?.content?.[0]?.text).toContain(`http://127.0.0.1:${catcher}`);
    expect(mcp.out).not.toContain(TOKEN);
    expect(hits(catcher).length - before).toBe(0);
    expect(hits(redirector).length).toBeGreaterThanOrEqual(2);
  });
});
