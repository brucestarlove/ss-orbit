// "Connect your agents": what each agent app needs to use Orbit, and the one
// sentence to say to an agent once. Pure functions, so tests can run them
// without a browser; the AI tab renders them.
//
// Agents with a shell need only the `orbit` command. MCP apps get one server
// for the whole user, named `orbit`, running `orbit mcp`, with
// ORBIT_AGENT_NAME so cards say which agent did what.
//
// Each app's setup follows its maker's documentation (the add command, or the
// config's shape and where it lives on macOS and Linux). Apps change these
// often, so check the list against the makers' pages before each release.

/** The one server every setup describes: the command that starts `orbit mcp`, and its environment. */
export interface OrbitServer {
  /** The program, then its arguments; `mcp` is last. */
  command: string[];
  env: Record<string, string>;
}

/** How a setup reads: a command to run, a config to paste, or fields to fill in an app's form. */
export type SetupFormat = "command" | "json" | "toml" | "yaml" | "form";

export interface McpApp {
  id: string;
  label: string;
  agentName: string;
  format: SetupFormat;
  /** Where the setup goes on the person's computer, in plain words. */
  where: string;
  /** The main list, "More apps", or the catch-all. */
  group: "main" | "more" | "other";
  setup: (server: OrbitServer) => string;
  /** A link the app's maker documents that adds the same server in one step. */
  install?: { label: string; href: (server: OrbitServer) => string };
}

const shellWord = (word: string): string => (/^[A-Za-z0-9._=@/:-]+$/.test(word) ? word : `"${word.replace(/(["\\$`])/g, "\\$1")}"`);
const tomlString = (value: string): string => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
// A JSON string is a valid YAML double-quoted scalar.
const yamlString = (value: string): string => JSON.stringify(value);

const programOf = (server: OrbitServer): string => server.command[0] ?? "orbit";
const argsOf = (server: OrbitServer): string[] => server.command.slice(1);
const envPairs = (server: OrbitServer): string[] => Object.entries(server.env).map(([key, value]) => `${key}=${value}`);

/** A shell command, each word quoted only when it needs to be. */
function command(words: string[]): string {
  return words.map(shellWord).join(" ");
}

/** `--env K=V` (or another flag) once per variable. */
function envFlags(server: OrbitServer, flag: string): string[] {
  return envPairs(server).flatMap((pair) => [flag, pair]);
}

/** The usual server entry: command, args and env, with whatever an app adds. */
function stdioEntry(server: OrbitServer, extra: Record<string, unknown> = {}, type?: string): Record<string, unknown> {
  return { ...(type ? { type } : {}), command: programOf(server), args: argsOf(server), env: server.env, ...extra };
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/** `{ "<root>": { "orbit": entry } }`, the shape most apps read. */
function serversJson(root: string, entry: Record<string, unknown>): string {
  return json({ [root]: { orbit: entry } });
}

/** Base64 of the text's UTF-8 bytes, as install links carry a config. */
function base64(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function yamlBlock(lines: string[], depth: number): string[] {
  return lines.map((line) => `${"  ".repeat(depth)}${line}`);
}

function yamlList(values: string[]): string[] {
  return values.map((value) => `- ${yamlString(value)}`);
}

function yamlMap(values: Record<string, string>): string[] {
  return Object.entries(values).map(([key, value]) => `${key}: ${yamlString(value)}`);
}

const SAME_NAME = "both show the same agent name";

/** The catch-all, for an app not named: the shape most apps take. */
const OTHER_APP: McpApp = {
  id: "generic",
  label: "Other MCP app",
  agentName: "agent",
  format: "json",
  group: "other",
  where:
    "Most apps take this shape: a server named orbit, command orbit, argument mcp, and ORBIT_AGENT_NAME. Look for MCP or Tools in your app's settings. The key is usually mcpServers; a few apps use servers, mcp or context_servers. If the app can't find orbit, use the full-path version below. If your app only accepts a web address (https://...), it can't reach Orbit yet.",
  setup: (s) => serversJson("mcpServers", stdioEntry(s))
};

const NAMED_APPS: readonly McpApp[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    agentName: "claude",
    format: "command",
    group: "main",
    where: "Run this once in a terminal. It works in every project, unless a project adds its own server named orbit. Start a new session to see it.",
    setup: (s) => command(["claude", "mcp", "add", "--scope", "user", "orbit", ...envFlags(s, "--env"), "--", ...s.command])
  },
  {
    id: "codex",
    label: "Codex (CLI and IDE extension)",
    agentName: "codex",
    format: "command",
    group: "main",
    where: `Run this once in a terminal. It writes ~/.codex/config.toml, which the Codex CLI, its IDE extension and the ChatGPT desktop app all read, so one setup covers them and they show the same agent name.`,
    setup: (s) => command(["codex", "mcp", "add", "orbit", ...envFlags(s, "--env"), "--", ...s.command])
  },
  {
    id: "chatgpt-desktop",
    label: "ChatGPT desktop app",
    agentName: "codex",
    format: "toml",
    group: "main",
    where: `Add this to ~/.codex/config.toml, then restart the app (or add it in Settings, MCP servers). The Codex CLI and IDE extension read the same file, so one setup covers them and ${SAME_NAME}.`,
    setup: (s) =>
      [
        "[mcp_servers.orbit]",
        `command = ${tomlString(programOf(s))}`,
        `args = [${argsOf(s).map(tomlString).join(", ")}]`,
        "",
        "[mcp_servers.orbit.env]",
        ...Object.entries(s.env).map(([key, value]) => `${key} = ${tomlString(value)}`)
      ].join("\n")
  },
  {
    id: "cursor",
    label: "Cursor (editor and CLI)",
    agentName: "cursor",
    format: "json",
    group: "main",
    where: `Add this to ~/.cursor/mcp.json, then restart Cursor. The Cursor CLI reads the same file (run agent mcp enable orbit once), so one setup covers both and ${SAME_NAME}.`,
    setup: (s) => serversJson("mcpServers", stdioEntry(s, {}, "stdio")),
    install: {
      label: "Add to Cursor",
      href: (s) => `cursor://anysphere.cursor-deeplink/mcp/install?name=orbit&config=${encodeURIComponent(base64(JSON.stringify(stdioEntry(s, {}, "stdio"))))}`
    }
  },
  {
    id: "vscode-copilot",
    label: "VS Code (GitHub Copilot) and Copilot CLI",
    agentName: "copilot",
    format: "json",
    group: "main",
    where: `Add this to ~/.copilot/mcp-config.json. VS Code's Copilot and Copilot CLI both read it, so one setup covers both and ${SAME_NAME}.`,
    setup: (s) => serversJson("mcpServers", stdioEntry(s, { tools: ["*"] }, "stdio"))
  },
  {
    id: "claude-desktop",
    label: "Claude Desktop",
    agentName: "claude-desktop",
    format: "json",
    group: "main",
    where: "Add this to claude_desktop_config.json, in ~/Library/Application Support/Claude on a Mac or ~/.config/Claude on Linux, then quit Claude completely and open it again.",
    setup: (s) => serversJson("mcpServers", stdioEntry(s))
  },
  {
    id: "openclaw",
    label: "OpenClaw",
    agentName: "openclaw",
    format: "command",
    group: "main",
    where: "Run this once in a terminal while the Gateway is stopped. OpenClaw starts Orbit to check it, then saves it in ~/.openclaw/openclaw.json.",
    setup: (s) => command(["openclaw", "mcp", "add", "orbit", "--command", programOf(s), ...argsOf(s).flatMap((arg) => ["--arg", arg]), ...envFlags(s, "--env")])
  },
  {
    id: "hermes-agent",
    label: "Hermes Agent",
    agentName: "hermes",
    format: "command",
    group: "main",
    where: "Run this once in a terminal. Hermes connects to Orbit first and asks which tools to keep, then writes the server to the active Hermes profile; add it to each profile you use.",
    setup: (s) => command(["hermes", "mcp", "add", "orbit", "--command", programOf(s), "--env", ...envPairs(s), "--args", ...argsOf(s)])
  },
  {
    id: "opencode",
    label: "OpenCode",
    agentName: "opencode",
    format: "json",
    group: "main",
    where: "Add this to ~/.config/opencode/opencode.json, or to opencode.jsonc there if you have that file. Every current version of OpenCode reads this shape.",
    setup: (s) => json({ $schema: "https://opencode.ai/config.json", mcp: { orbit: { type: "local", command: s.command, environment: s.env } } })
  },
  {
    id: "pi",
    label: "Pi",
    agentName: "pi",
    format: "command",
    group: "main",
    where: "Run this once in a terminal, then pi mcp list to check it, or /reload in an open session. It gives Orbit's two tools to the model directly.",
    setup: (s) => command(["pi", "mcp", "add", "orbit", "--exposure", "direct", ...envFlags(s, "--env"), "--", ...s.command])
  },
  {
    id: "google-antigravity",
    label: "Google Antigravity",
    agentName: "antigravity",
    format: "json",
    group: "main",
    where: `Add this to ~/.gemini/config/mcp_config.json, then refresh Antigravity's MCP servers. Its app, IDE and CLI read the same file, so one setup covers them and they show the same agent name.`,
    setup: (s) => serversJson("mcpServers", stdioEntry(s))
  },
  {
    id: "gemini-cli",
    label: "Gemini CLI",
    agentName: "gemini",
    format: "command",
    group: "main",
    where: "Run this once in a terminal, then restart Gemini CLI. It connects servers only in folders you trust.",
    setup: (s) => command(["gemini", "mcp", "add", "-s", "user", ...envFlags(s, "-e"), "orbit", ...s.command])
  },
  {
    id: "devin-desktop",
    label: "Devin Desktop (formerly Windsurf)",
    agentName: "devin",
    format: "json",
    group: "main",
    where: `Add this to ~/.config/devin/mcp_config.json (Customize, MCPs opens it). Devin CLI reads the same file, so one setup covers both and ${SAME_NAME}.`,
    setup: (s) => serversJson("mcpServers", stdioEntry(s))
  },
  {
    id: "jetbrains",
    label: "JetBrains (Junie, AI Assistant)",
    agentName: "junie",
    format: "json",
    group: "main",
    where: `Add this to ~/.junie/mcp/mcp.json (Settings, Tools, Junie, MCP Settings opens it). For AI Assistant, paste it in Settings, Tools, AI Assistant, Model Context Protocol, at the Global level. One setup covers both, and ${SAME_NAME}.`,
    setup: (s) => serversJson("mcpServers", stdioEntry(s))
  },
  {
    id: "zed",
    label: "Zed",
    agentName: "zed",
    format: "json",
    group: "main",
    where: "Add this to Zed's settings.json, in ~/.config/zed (the zed: open settings file command opens it). Zed's key is context_servers.",
    setup: (s) => serversJson("context_servers", stdioEntry(s))
  },
  {
    id: "cline",
    label: "Cline",
    agentName: "cline",
    format: "json",
    group: "main",
    where: "Add this to ~/.cline/data/settings/cline_mcp_settings.json (in Cline, MCP Servers, Configure opens it).",
    setup: (s) => serversJson("mcpServers", stdioEntry(s, { disabled: false }))
  },
  {
    id: "goose",
    label: "goose",
    agentName: "goose",
    format: "yaml",
    group: "main",
    where: "Add this under extensions in ~/.config/goose/config.yaml, then restart goose.",
    setup: (s) =>
      [
        "extensions:",
        ...yamlBlock(
          [
            "orbit:",
            ...yamlBlock(["type: stdio", "name: orbit", "enabled: true", `cmd: ${yamlString(programOf(s))}`, "args:", ...yamlBlock(yamlList(argsOf(s)), 1), "envs:", ...yamlBlock(yamlMap(s.env), 1), "timeout: 300"], 1)
          ],
          1
        )
      ].join("\n")
  },
  // More apps, alphabetical.
  {
    id: "amp",
    label: "Amp",
    agentName: "amp",
    format: "command",
    group: "more",
    where: "Run this once in a terminal. It writes ~/.config/amp/settings.json.",
    setup: (s) => command(["amp", "mcp", "add", "orbit", ...envFlags(s, "--env"), "--", ...s.command])
  },
  {
    id: "anythingllm",
    label: "AnythingLLM",
    agentName: "anythingllm",
    format: "json",
    group: "more",
    where:
      "Add this to anythingllm_mcp_servers.json, in ~/Library/Application Support/anythingllm-desktop/storage/plugins on a Mac or ~/.config/anythingllm-desktop/storage/plugins on Linux, then press Refresh in Settings, Agent Skills.",
    setup: (s) => serversJson("mcpServers", stdioEntry(s))
  },
  {
    id: "auggie",
    label: "Auggie CLI",
    agentName: "auggie",
    format: "json",
    group: "more",
    where: "Add this to ~/.augment/settings.json, then start a new Auggie session.",
    setup: (s) => serversJson("mcpServers", stdioEntry(s, {}, "stdio"))
  },
  {
    id: "augment",
    label: "Augment Code (VS Code and JetBrains)",
    agentName: "augment",
    format: "json",
    group: "more",
    where: "In the Augment panel, open Settings, then the MCP section's Import from JSON, paste this and save.",
    setup: (s) => serversJson("mcpServers", stdioEntry(s))
  },
  {
    id: "cherry-studio",
    label: "Cherry Studio",
    agentName: "cherry",
    format: "json",
    group: "more",
    where: "In Settings, MCP, MCP Servers, choose Add, then Import from JSON and paste this. Turn it on, then give it to an agent.",
    setup: (s) => serversJson("mcpServers", stdioEntry(s))
  },
  {
    id: "droid",
    label: "Droid (Factory)",
    agentName: "droid",
    format: "json",
    group: "more",
    where: "Add this to ~/.factory/mcp.json. Droid picks it up when the file changes.",
    setup: (s) => serversJson("mcpServers", stdioEntry(s, {}, "stdio"))
  },
  {
    id: "jan",
    label: "Jan",
    agentName: "jan",
    format: "json",
    group: "more",
    where: "In Settings, MCP Servers, use Edit All Servers JSON to add this. Or add it to mcp_config.json in Jan's data folder (~/Library/Application Support/Jan/data on a Mac, ~/.local/share/Jan/data on Linux) and restart Jan.",
    setup: (s) => serversJson("mcpServers", stdioEntry(s, { active: true }))
  },
  {
    id: "kilo-code",
    label: "Kilo Code",
    agentName: "kilo",
    format: "command",
    group: "more",
    where: "Run this once in a terminal. It writes Kilo's global config, which its CLI and editor extensions share.",
    setup: (s) => command(["kilo", "mcp", "add", "orbit", ...envFlags(s, "--env"), "--", ...s.command])
  },
  {
    id: "kiro",
    label: "Kiro",
    agentName: "kiro",
    format: "json",
    group: "more",
    where: `Add this to ~/.kiro/settings/mcp.json. Kiro's IDE and CLI read the same file, so one setup covers both and ${SAME_NAME}.`,
    setup: (s) => serversJson("mcpServers", stdioEntry(s)),
    install: {
      label: "Add to Kiro",
      href: (s) => `https://kiro.dev/launch/mcp/add?name=orbit&config=${encodeURIComponent(JSON.stringify(stdioEntry(s)))}`
    }
  },
  {
    id: "librechat",
    label: "LibreChat",
    agentName: "librechat",
    format: "yaml",
    group: "more",
    where: "Add this to librechat.yaml in LibreChat's folder, then restart LibreChat. Orbit must be installed where LibreChat runs.",
    setup: (s) =>
      [
        "mcpServers:",
        ...yamlBlock(["orbit:", ...yamlBlock(["type: stdio", `command: ${yamlString(programOf(s))}`, "args:", ...yamlBlock(yamlList(argsOf(s)), 1), "serverInstructions: true", "env:", ...yamlBlock(yamlMap(s.env), 1)], 1)], 1)
      ].join("\n")
  },
  {
    id: "lm-studio",
    label: "LM Studio",
    agentName: "lmstudio",
    format: "json",
    group: "more",
    where: "Add this to ~/.lmstudio/mcp.json (in the Program tab, Install, Edit mcp.json opens it). LM Studio loads it when you save.",
    setup: (s) => serversJson("mcpServers", stdioEntry(s)),
    install: {
      label: "Add to LM Studio",
      href: (s) => `lmstudio://add_mcp?name=orbit&config=${encodeURIComponent(base64(JSON.stringify(stdioEntry(s))))}`
    }
  },
  {
    id: "lobehub",
    label: "LobeHub",
    agentName: "lobehub",
    format: "json",
    group: "more",
    where: "In the desktop app's Settings, Connectors, import this, then turn it on for an agent in its Connectors.",
    setup: (s) => serversJson("mcpServers", stdioEntry(s, {}, "stdio"))
  },
  {
    id: "msty-studio",
    label: "Msty Studio",
    agentName: "msty",
    format: "json",
    group: "more",
    where: "In Toolbox, Tools, add a tool named orbit, choose STDIO / JSON and paste this, then add it to a toolset.",
    setup: (s) => json(stdioEntry(s))
  },
  {
    id: "openhands",
    label: "OpenHands",
    agentName: "openhands",
    format: "form",
    group: "more",
    where: "In Agent Canvas, open Customize, MCP Servers, Add custom server, and fill in these fields. New conversations get it.",
    setup: (s) => ["Server Type: STDIO", "Name: orbit", `Command: ${programOf(s)}`, `Command Arguments: ${argsOf(s).join(" ")}`, "Environment Variables:", ...envPairs(s)].join("\n")
  },
  {
    id: "qwen-code",
    label: "Qwen Code",
    agentName: "qwen",
    format: "command",
    group: "more",
    where: "Run this once in a terminal, then restart Qwen Code.",
    setup: (s) => command(["qwen", "mcp", "add", "-s", "user", ...envFlags(s, "-e"), "orbit", ...s.command])
  },
  {
    id: "raycast",
    label: "Raycast",
    agentName: "raycast",
    format: "form",
    group: "more",
    where: "Run Raycast's Install MCP Server command and fill in these fields.",
    setup: (s) => ["Name: orbit", "Transport: Standard Input/Output", `Command: ${programOf(s)}`, `Arguments: ${argsOf(s).join(" ")}`, "Environment:", ...envPairs(s)].join("\n")
  },
  {
    id: "trae",
    label: "TRAE",
    agentName: "trae",
    format: "json",
    group: "more",
    where: "In Settings, MCP, choose Add, then Create Manually, paste this and confirm.",
    setup: (s) => serversJson("mcpServers", stdioEntry(s)),
    install: {
      label: "Add to TRAE",
      href: (s) => `trae://trae.ai-ide/mcp-import?type=stdio&name=orbit&config=${encodeURIComponent(base64(JSON.stringify(stdioEntry(s))))}`
    }
  },
  {
    id: "visual-studio",
    label: "Visual Studio (GitHub Copilot)",
    agentName: "visualstudio",
    format: "json",
    group: "more",
    where: "Visual Studio runs on Windows: add this to .mcp.json in your user folder (%USERPROFILE%), or in Copilot Chat's agent mode use Tools, +, Add custom MCP server.",
    setup: (s) => serversJson("servers", stdioEntry(s, {}, "stdio")),
    install: {
      label: "Add to Visual Studio",
      href: (s) => `https://vs-open.link/mcp-install?${encodeURIComponent(JSON.stringify({ name: "orbit", ...stdioEntry(s, {}, "stdio") }))}`
    }
  },
  {
    id: "warp",
    label: "Warp",
    agentName: "warp",
    format: "json",
    group: "more",
    where: "Add this to ~/.warp/.mcp.json. Warp picks it up when you save.",
    setup: (s) => serversJson("mcpServers", stdioEntry(s))
  }
];

/** Every app the picker offers: the main list in order, "More apps" alphabetical, then the catch-all. */
export const MCP_APPS: readonly McpApp[] = [...NAMED_APPS, OTHER_APP];
export const MCP_MAIN_APPS = NAMED_APPS.filter((app) => app.group === "main");
export const MCP_MORE_APPS = NAMED_APPS.filter((app) => app.group === "more");
export const MCP_OTHER_APP = OTHER_APP;

/** Apps that reach servers only over the internet, said in one line under the picker. */
export const REMOTE_ONLY_APPS_LINE = "ChatGPT and Claude on the web, Le Chat and other web chat apps only connect to servers on the internet, so they can't reach Orbit yet. Use their desktop app, or an agent on this computer.";

/** The app with this id, or the catch-all. */
export function mcpApp(id: string): McpApp {
  return MCP_APPS.find((app) => app.id === id) ?? OTHER_APP;
}

/** One plain word (letters, digits, dot, dash, underscore), so it can't break the command it's pasted into. */
export function safeAgentName(name: unknown): string {
  const raw = typeof name === "string" ? name : "";
  const word = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return word || "agent";
}

/** The sentence to say to an agent once; with `remote`, for an agent on another computer reaching this Orbit at that address. */
export function connectSentence(slug: string, remote = ""): string {
  const learn = `run orbit help to learn it, and name the board in commands (orbit view ${slug}, ${slug}#12) unless the repo's orbit.json names it.`;
  if (!remote) return `Use Orbit for this project's tasks, on the board ${slug}: ${learn}`;
  return `Use Orbit for this project's tasks, on the board ${slug}. Orbit runs at ${remote}: install it with npm i -g @starlove/orbit if orbit is missing, run every orbit command with ORBIT_MODE=remote ORBIT_API_URL=${remote} and ORBIT_AGENT_NAME set to your name, then ${learn}`;
}

/** The address agents on other computers use: the page's own, with any path Orbit is served under. */
export function pageApiUrl(location: { origin: string; pathname: string }): string {
  return `${location.origin}${location.pathname.replace(/\/[^/]*$/, "")}`;
}

/** True when the page was opened on the computer Orbit runs on (a loopback address). */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/** The command that starts Orbit when an app can't find `orbit` on its PATH. */
export function orbitCommandFor(mcpServerPath: string): string[] {
  return ["node", mcpServerPath.replace(/mcp-server\.js$/, "cli/orbit.js")];
}

export interface SetupOptions {
  agentName: string;
  /** A data folder, only when it isn't the default. */
  dataDir?: string;
  /** This Orbit's address, for an agent on another computer: `orbit mcp` in remote mode. */
  remote?: string;
  /** How to start Orbit: `orbit`, or node and its full path. */
  command?: string[];
}

/** The server a setup describes, from the person's choices. */
export function orbitServer(options: SetupOptions): OrbitServer {
  const name = safeAgentName(options.agentName);
  const remote = options.remote ?? "";
  const dataDir = options.dataDir ?? "";
  const env: Record<string, string> = remote ? { ORBIT_MODE: "remote", ORBIT_API_URL: remote, ORBIT_AGENT_NAME: name } : { ORBIT_AGENT_NAME: name, ...(dataDir ? { DATA_DIR: dataDir } : {}) };
  return { command: [...(options.command ?? ["orbit"]), "mcp"], env };
}

/** The setup text for one app: a command to run, a config to paste, or fields to fill. */
export function mcpSetupText(appId: string, options: SetupOptions): string {
  return mcpApp(appId).setup(orbitServer(options));
}

/** The app's one-step install link, carrying the same server as the setup text; null when its maker documents none. */
export function mcpInstallLink(appId: string, options: SetupOptions): { label: string; href: string } | null {
  const install = mcpApp(appId).install;
  return install ? { label: install.label, href: install.href(orbitServer(options)) } : null;
}

/** Where this Orbit runs, as the board's context answers the person's own app. */
export interface Deployment {
  data_dir: string;
  data_dir_default: boolean;
  mcp_server_path: string;
}

/**
 * The options mcpSetupText needs: a data folder only when it isn't the default,
 * and orbit or its full path. With `remote`, only the address: this Orbit's
 * folders and files don't exist on the agent's computer.
 */
export function connectSetupOptions(deployment: Partial<Deployment> | undefined, { agentName, fullPath, remote = "" }: { agentName: string; fullPath: boolean; remote?: string }): SetupOptions {
  if (remote) return { agentName, remote, command: ["orbit"] };
  const dataDir = deployment?.data_dir ?? "";
  const serverPath = deployment?.mcp_server_path ?? "";
  return {
    agentName,
    dataDir: dataDir && !deployment?.data_dir_default ? dataDir : "",
    command: fullPath && serverPath ? orbitCommandFor(serverPath) : ["orbit"]
  };
}

/** Orbit in its container: its own paths don't exist where the agent runs. */
export function runsInContainer(deployment: Partial<Deployment> | undefined): boolean {
  return Boolean(deployment?.mcp_server_path?.startsWith("/app/") && deployment.data_dir === "/data");
}
