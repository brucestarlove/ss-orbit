// Settings' "Connect your agents" hands each MCP app a setup to paste or run.
// A setup that doesn't parse breaks the person's app, so every app's output is
// read back as its format (a shell command split into words, JSON, TOML, YAML
// or an app's form) with the plain setup, a data folder that needs quoting,
// remote mode and the full path to Orbit, and must carry the same server:
// the command that starts `orbit mcp` and its environment. An install link
// must carry exactly what Copy carries.

import { describe, expect, it } from "vitest";
import { MCP_APPS, mcpInstallLink, mcpSetupText, orbitServer } from "../../web/src/settings/connect-agents.ts";
import type { McpApp, OrbitServer, SetupOptions } from "../../web/src/settings/connect-agents.ts";
import { parseForm, parseToml, parseYaml, shellWords } from "../support/config-formats.ts";

const CASES: Record<string, SetupOptions> = {
  plain: { agentName: "Claude Code!" },
  "a data folder that needs quoting": { agentName: "codex", dataDir: `/Users/jo doe/Orbit "boards" $HOME` },
  remote: { agentName: "copilot", remote: "https://orbit.example.ts.net:13701" },
  "the full path, and a Windows data folder": {
    agentName: "zed",
    dataDir: "C:\\Users\\Jo Doe\\orbit-data",
    command: ["node", "/Users/jo doe/.npm-global/lib/node_modules/@starlove/orbit/lib/cli/orbit.js"]
  }
};

/** Every object and array inside a parsed config. */
function* nodes(value: unknown): Generator {
  yield value;
  if (Array.isArray(value)) for (const item of value) yield* nodes(item);
  else if (value && typeof value === "object") for (const item of Object.values(value)) yield* nodes(item);
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The parsed config names the server: its command (as one array, or a program and its args) and exactly its environment. */
function expectServerIn(parsed: unknown, server: OrbitServer): void {
  const all = [...nodes(parsed)];
  const [program, ...args] = server.command;
  const commandFound = all.some((node) => {
    if (Array.isArray(node)) return JSON.stringify(node) === JSON.stringify(server.command);
    if (!isRecord(node)) return false;
    const named = node.command ?? node.cmd;
    return named === program && JSON.stringify(node.args) === JSON.stringify(args);
  });
  expect(commandFound, `the command ${JSON.stringify(server.command)} in ${JSON.stringify(parsed)}`).toBe(true);
  const envFound = all.some((node) => isRecord(node) && JSON.stringify(Object.entries(node).sort()) === JSON.stringify(Object.entries(server.env).sort()));
  expect(envFound, `the environment ${JSON.stringify(server.env)} in ${JSON.stringify(parsed)}`).toBe(true);
}

/** The words hold each variable as KEY=VALUE, and the command's words in order. */
function expectServerInWords(words: string[], server: OrbitServer): void {
  for (const pair of Object.entries(server.env).map(([key, value]) => `${key}=${value}`)) expect(words, `${pair} as one word`).toContain(pair);
  let at = 0;
  for (const word of server.command) {
    const found = words.indexOf(word, at);
    expect(found, `${word} as one word, in order, in ${JSON.stringify(words)}`).toBeGreaterThanOrEqual(at);
    at = found + 1;
  }
}

function parsedSetup(app: McpApp, text: string): unknown {
  switch (app.format) {
    case "json":
      return JSON.parse(text) as unknown;
    case "toml":
      return parseToml(text);
    case "yaml":
      return parseYaml(text);
    case "command":
    case "form":
      throw new Error(`${app.format} isn't a config`);
  }
}

/** The server object an install link carries, from the query its maker documents. */
function linkServer(href: string): Record<string, unknown> {
  const url = new URL(href);
  const fromBase64 = (value: string): unknown => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(value), (c) => c.charCodeAt(0)))) as unknown;
  let server: unknown;
  if (url.protocol === "cursor:" || url.protocol === "lmstudio:" || url.protocol === "trae:") {
    expect(url.searchParams.get("name")).toBe("orbit");
    server = fromBase64(url.searchParams.get("config") ?? "");
  } else if (url.hostname === "kiro.dev") {
    expect(url.searchParams.get("name")).toBe("orbit");
    server = JSON.parse(url.searchParams.get("config") ?? "") as unknown;
  } else if (url.hostname === "vs-open.link") {
    const { name, ...rest } = JSON.parse(decodeURIComponent(url.search.slice(1))) as Record<string, unknown>;
    expect(name).toBe("orbit");
    server = rest;
  } else {
    throw new Error(`a link this test doesn't know: ${href}`);
  }
  if (!isRecord(server)) throw new Error(`the link carries no server object: ${href}`);
  return server;
}

describe("Connect your agents: each app's setup parses as its format and carries the server", () => {
  for (const app of MCP_APPS) {
    describe(app.label, () => {
      for (const [name, options] of Object.entries(CASES)) {
        it(name, () => {
          const server = orbitServer(options);
          const text = mcpSetupText(app.id, options);
          if (app.format === "command") {
            expect(text, "one line").not.toContain("\n");
            expectServerInWords(shellWords(text), server);
          } else if (app.format === "form") {
            const { fields, env } = parseForm(text);
            expect(Object.values(fields), "the program as its own field").toContain(server.command[0]);
            expect(Object.values(fields), "the arguments as one field").toContain(server.command.slice(1).join(" "));
            expect(env).toEqual(server.env);
          } else {
            expectServerIn(parsedSetup(app, text), server);
          }
          const link = mcpInstallLink(app.id, options);
          if (link) {
            const parsed = parsedSetup(app, text);
            const carried = linkServer(link.href);
            const entries = [...nodes(parsed)].filter(isRecord).filter((node) => JSON.stringify(node) === JSON.stringify(carried));
            expect(entries.length, `the link carries what Copy carries: ${JSON.stringify(carried)}`).toBeGreaterThan(0);
          }
        });
      }
    });
  }

  it("names the agent with one plain word", () => {
    expect(orbitServer({ agentName: "Claude Code!" }).env.ORBIT_AGENT_NAME).toBe("claude-code");
    expect(orbitServer({ agentName: "" }).env.ORBIT_AGENT_NAME).toBe("agent");
  });
});
