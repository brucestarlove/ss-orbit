/**
 * `orbit mcp`: the board commands for an MCP app over stdio, on the MCP SDK's
 * low-level Server. Two tools take a command line (orbit_read refuses
 * anything that writes), and the guide is a resource. Local mode runs Orbit
 * in this process on the data folder; remote mode (ORBIT_MODE=remote) sends
 * each command to ORBIT_API_URL. Either way the repo's orbit.json is read
 * where the server runs, or in the folder `--cwd` names.
 */

import "./quiet-sqlite-warning.ts";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ProtocolError, ProtocolErrorCode, ResourceNotFoundError, Server } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { namedAgentActor } from "./core/actors.ts";
import { ORBIT_COMMAND_INSTRUCTIONS, commandTools } from "./commands/agent-tools.ts";
import type { OrbitClient } from "./client/types.ts";
import { readEnv } from "./node/env.ts";
import { PACKAGE_ROOT, openLocalOrbit, packageVersion } from "./node/local.ts";
import { readRepoBoard, repoSourceAt } from "./node/repo-board.ts";

const GUIDE = {
  uri: "orbit://guide",
  name: "orbit-guide",
  title: "Orbit agent guide",
  description: "How to work Orbit cards, fields, blockers, Journal, and the HTTP API.",
  mimeType: "text/markdown"
};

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
    const { createHttpClient } = await import("./client/http.ts");
    const client = createHttpClient({
      baseUrl: env.apiUrl,
      headers: { "x-orbit-actor-type": "agent", "x-orbit-agent-name": env.agentName },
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
  const tools = commandTools();
  let guide: string | null = null;
  const guideText = (): string => (guide ??= readFileSync(join(PACKAGE_ROOT, "docs", "AGENT_GUIDE.md"), "utf8"));

  // The low-level Server keeps the tool list, descriptions, schemas and instructions exactly as Orbit writes them (the fixtures pin them).
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const server = new Server({ name: "starscape-orbit", title: "Starscape Orbit", version: packageVersion() }, { capabilities: { tools: {}, resources: {} }, instructions: ORBIT_COMMAND_INSTRUCTIONS });

  server.setRequestHandler("tools/list", () => ({ tools: tools.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations })) }));

  server.setRequestHandler("tools/call", async (request) => {
    const { name, arguments: args = {} } = request.params;
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) throw new ProtocolError(ProtocolErrorCode.MethodNotFound, `Unknown tool: ${name}`);
    const command = args.command;
    if (typeof command !== "string" || !command.trim()) {
      return { content: [{ type: "text" as const, text: `${tool.name} needs a command, e.g. ${tool.name === "orbit_read" ? "view" : "take"}. help lists them all.` }], isError: true };
    }
    try {
      const reply = await client.command({ command, ...(typeof args.text === "string" ? { text: args.text } : {}), readOnly: tool.name === "orbit_read" });
      return { content: [{ type: "text" as const, text: reply.text }], ...(reply.ok ? {} : { isError: true }) };
    } catch (error) {
      return { content: [{ type: "text" as const, text: error instanceof Error && error.message ? error.message : "Tool call failed." }], isError: true };
    }
  });

  server.setRequestHandler("resources/list", () => ({ resources: [GUIDE] }));
  server.setRequestHandler("resources/templates/list", () => ({ resourceTemplates: [] }));
  server.setRequestHandler("resources/read", (request) => {
    const { uri } = request.params;
    if (uri !== GUIDE.uri) throw new ResourceNotFoundError(uri, `Resource not found: ${uri}`);
    return { contents: [{ uri, mimeType: GUIDE.mimeType, text: guideText() }] };
  });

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
