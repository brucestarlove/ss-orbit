/**
 * Orbit's MCP server, one for every transport: two tools that take a command
 * line (orbit_read refuses anything that writes) and the guide as a resource,
 * over any OrbitClient. `orbit mcp` connects it to stdio; the HTTP app
 * connects one per session to Streamable HTTP at /mcp (./http.ts). Nothing
 * here imports Node, so the HTTP app stays a Web-standard handler.
 */

import { ProtocolError, ProtocolErrorCode, ResourceNotFoundError, Server } from "@modelcontextprotocol/server";
import { ORBIT_COMMAND_INSTRUCTIONS, commandTools } from "../commands/agent-tools.ts";
import type { OrbitClient } from "../client/types.ts";
import type { McpServerOptions } from "./options.ts";

export const MCP_GUIDE = {
  uri: "orbit://guide",
  name: "orbit-guide",
  title: "Orbit agent guide",
  description: "How to work Orbit cards, fields, blockers, Journal, and the HTTP API.",
  mimeType: "text/markdown"
};

export type { McpServerOptions } from "./options.ts";

// The low-level Server keeps the tool list, descriptions, schemas and instructions exactly as Orbit writes them (the fixtures pin them).
// eslint-disable-next-line @typescript-eslint/no-deprecated
export function createMcpServer(client: OrbitClient, options: McpServerOptions): Server {
  const tools = commandTools();
  let guide: string | null = null;
  const guideText = async (): Promise<string> => (guide ??= await options.guide());

  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const server = new Server({ name: "starscape-orbit", title: "Starscape Orbit", version: options.version }, { capabilities: { tools: {}, resources: {} }, instructions: ORBIT_COMMAND_INSTRUCTIONS });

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

  server.setRequestHandler("resources/list", () => ({ resources: [MCP_GUIDE] }));
  server.setRequestHandler("resources/templates/list", () => ({ resourceTemplates: [] }));
  server.setRequestHandler("resources/read", async (request) => {
    const { uri } = request.params;
    if (uri !== MCP_GUIDE.uri) throw new ResourceNotFoundError(uri, `Resource not found: ${uri}`);
    return { contents: [{ uri, mimeType: MCP_GUIDE.mimeType, text: await guideText() }] };
  });

  return server;
}
