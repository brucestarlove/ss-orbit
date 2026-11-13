/**
 * Orbit's agent surface: two MCP tools that take a command line (orbit_read,
 * orbit_write), the server's `instructions`, and the per-instance llms.txt.
 * All of it is written from the command table (./index.ts), so what agents
 * are told is what runs.
 */

import { COMMANDS } from "./index.ts";
import type { Command } from "./index.ts";

/** The `initialize` instructions. Codex reads the first 512 characters first, so all of it fits there. */
export const ORBIT_COMMAND_INSTRUCTIONS = [
  "Orbit is the user's kanban board: cards (#12) in lanes. Start with orbit_read `view`.",
  "Loop: orbit_write `take` (next AI Ready card, or `take #12`), do the work, then `finish #12` with a summary in text (it goes to Review).",
  "Unclear? `ask #12` with what's missing, then stop.",
  "The board's rules come with each card you take and win over these defaults: work on a branch, commit locally, never push or deploy.",
  "`help` lists every command."
].join(" ");

const isRead = (command: Command): boolean => command.kind === "read";

/** Short usages for tool descriptions; a command that both reads and writes (boards) appears in each. */
function usages(kind: "read" | "write", skip: string[] = []): string {
  return COMMANDS.filter((command) => !skip.includes(command.name))
    .map((command) => (command.briefs ? command.briefs[kind] : isRead(command) === (kind === "read") ? command.brief : null))
    .filter((brief): brief is string => Boolean(brief))
    .join("; ");
}

export interface ToolDefinition {
  name: "orbit_read" | "orbit_write";
  description: string;
  inputSchema: { type: "object"; properties: Record<string, { type: "string"; description: string }>; required: string[]; additionalProperties: false };
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean };
}

export function commandTools(): ToolDefinition[] {
  return [
    {
      name: "orbit_read",
      description: `Read the user's Orbit board (kanban). One command line. Cards are #n, lanes by name. Commands: ${usages("read")}. Add --json for structured output.`,
      inputSchema: {
        type: "object",
        properties: { command: { type: "string", description: "e.g. view, card #12" } },
        required: ["command"],
        additionalProperties: false
      },
      annotations: { readOnlyHint: true }
    },
    {
      name: "orbit_write",
      description:
        "Change the user's Orbit board. One command line; long text (summary, note, description, question) goes in text. " +
        "Loop: take [#n] -> do the work -> finish #n (text: what changed, how you checked; it goes to Review, never Done unless asked). " +
        "Goal unclear: ask #n (text: what's missing), then stop. " +
        `Also: ${usages("write", ["take", "finish", "ask"])}.`,
      inputSchema: {
        type: "object",
        properties: {
          command: { type: "string", description: "e.g. take, move #12 review, finish #12" },
          text: { type: "string", description: "summary, note, description or question" }
        },
        required: ["command"],
        additionalProperties: false
      },
      annotations: { readOnlyHint: false, destructiveHint: false }
    }
  ];
}

/** The onboarding text an instance serves at /llms.txt: how to connect, then the grammar. */
export function instanceLlmsTxt({ origin, version }: { origin: string; version: string }): string {
  const read = COMMANDS.filter(isRead).map((command) => `  ${command.usage}: ${command.summary}`);
  const write = COMMANDS.filter((command) => !isRead(command)).map((command) => `  ${command.usage}: ${command.summary}`);
  return [
    "# Starscape Orbit",
    "",
    `> A kanban board for people and their agents. This instance: ${origin} (Orbit ${version}).`,
    "",
    "## Connect an agent",
    "",
    "MCP (Claude Code, Codex, Cursor, Goose, Hermes); needs Orbit installed where the agent runs (`npm i -g @starlove/orbit`):",
    "",
    "```",
    `claude mcp add orbit --scope user -e ORBIT_MODE=remote -e ORBIT_API_URL=${origin} -e ORBIT_AGENT_NAME=<your-name> -- orbit mcp`,
    "```",
    "",
    "It gives two tools: orbit_read and orbit_write, each taking one command line (long text in `text`).",
    "",
    "A shell works too, with no MCP at all:",
    "",
    "```",
    `export ORBIT_MODE=remote ORBIT_API_URL=${origin} ORBIT_AGENT_NAME=<your-name>`,
    "orbit view",
    'orbit take && orbit finish 12 -m "what changed; how you checked"',
    "```",
    "",
    `Or HTTP: POST ${origin}/api/cmd with {"command": "view", "board": "<slug>", "text": "..."}; headers x-orbit-actor-type: agent and x-orbit-agent-name: <your-name>.`,
    "",
    "## Commands",
    "",
    "Cards are #n (or board#n, or the link orbit:card/<board>/<n>); lanes by name; priorities are words. Add --json for structured output.",
    "",
    "Read:",
    ...read,
    "",
    "Write:",
    ...write,
    "",
    "## The loop",
    "",
    'take (the next AI Ready card, or take #n) -> do the work -> finish #n with what changed and how you checked it; the card goes to Review. If the goal or "done" is unclear: ask #n with what\'s missing, then stop. The board\'s rules arrive with each card you take and win over your defaults. Never edit Orbit\'s SQLite files.',
    ""
  ].join("\n");
}
