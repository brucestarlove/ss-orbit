/**
 * `orbit mcp`: the board commands for an MCP app over stdio (the server is
 * ./mcp/server.ts, shared with the HTTP app's /mcp). Local mode runs Orbit in
 * this process on the data folder; remote mode (ORBIT_MODE=remote) sends each
 * command to ORBIT_API_URL, with ORBIT_API_TOKEN as its Bearer token when the
 * Orbit there has accounts. Either way the repo's orbit.json is read where
 * the server runs, or in the folder `--cwd` names.
 */

import "./quiet-sqlite-warning.ts";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { namedAgentActor } from "./core/actors.ts";
import type { OrbitClient } from "./client/types.ts";
import { createMcpServer } from "./mcp/server.ts";
import { readEnv, remoteFetch, remoteHeaders, remoteUrlProblem } from "./node/env.ts";
import { PACKAGE_ROOT, openLocalOrbit, packageVersion } from "./node/local.ts";
import { readRepoBoard, repoSourceAt } from "./node/repo-board.ts";

/** The agent guide, as the MCP resource serves it. */
export const readAgentGuide = (): string => readFileSync(join(PACKAGE_ROOT, "docs", "AGENT_GUIDE.md"), "utf8");

/** Where to read the repo's orbit.json: where `orbit mcp` runs, or the folder `--cwd <dir>` names. */
function repoDir(args: string[]): string {
  let dir: string | null = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg === "--cwd" && args[i + 1]) dir = args[++i] ?? null;
    else if (arg.startsWith("--cwd=")) dir = arg.slice("--cwd=".length);
  }
  return resolve(process.cwd(), dir ?? ".");
}

async function openClient(): Promise<{ client: OrbitClient; close: () => Promise<void> }> {
  const env = readEnv();
  const dir = repoDir(process.argv.slice(2));
  if (env.mode === "remote") {
    if (!env.apiUrl) throw new Error("ORBIT_MODE=remote requires ORBIT_API_URL.");
    const problem = remoteUrlProblem(env);
    if (problem) throw new Error(problem);
    const { createHttpClient } = await import("./client/http.ts");
    const client = createHttpClient({
      baseUrl: env.apiUrl,
      fetch: remoteFetch(env.apiUrl),
      headers: remoteHeaders(env),
      board: env.board,
      repo: () => readRepoBoard(dir)
    });
    return { client, close: () => Promise.resolve() };
  }
  const local = await openLocalOrbit(env);
  return { client: local.orbit.client(namedAgentActor(env.agentName), { transport: "mcp", board: env.board, repo: repoSourceAt(dir) }), close: () => local.close() };
}

export async function runMcpServer(): Promise<void> {
  const args = process.argv.slice(process.argv[2] === "mcp" ? 3 : 2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg === "--cwd" && args[i + 1]) i += 1;
    else if (!arg.startsWith("--cwd=")) {
      console.error(`Unknown argument: ${arg}`);
      console.error("Run orbit help to see what Orbit takes.");
      process.exitCode = 1;
      return;
    }
  }
  const { client, close } = await openClient();
  const server = createMcpServer(client, { version: packageVersion(), guide: readAgentGuide });

  let stopping = false;
  const shutdown = (): void => {
    if (stopping) return;
    stopping = true;
    void server
      .close()
      .catch(() => undefined)
      .then(close)
      .finally(() => process.exit(0));
  };
  process.stdin.on("end", shutdown);
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  await server.connect(new StdioServerTransport());
}

// Run when started directly (an MCP app's `node .../mcp-server.js`); `orbit mcp` imports runMcpServer.
if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) await runMcpServer();
