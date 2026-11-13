// MCP over stdio: the handshake, the tool list byte for byte (in the server's
// key order), the guide resource, a session through orbit_read and
// orbit_write, and remote mode against `orbit run`.
//
// Two fixture files: `mcp` is the contract (tools, instructions, answers);
// `mcp-protocol` is what the MCP SDK may answer its own way (the protocol
// version and capabilities in the handshake, JSON-RPC errors, framing),
// recorded so a change shows, but the SDK's to decide.

import { spawn } from "node:child_process";
import { orbitCommand, orbitEnv } from "../../support/orbit-under-test.mjs";
import { Group } from "../group.mjs";
import { tick } from "../seed.mjs";

export const fixtures = ["mcp", "mcp-protocol"];

const CLIENT = { name: "orbit-contract", version: "1.0.0" };

export async function run() {
  const g = await new Group("mcp").start();
  const protocol = [];
  const keepProtocol = (record) => protocol.push(g.norm.value(record, { keepOrder: true }));
  try {
    await commandTools(g, keepProtocol);
    await remote(g);
    await framing(g, keepProtocol);
  } finally {
    await g.stop();
  }
  return { mcp: g.result(), "mcp-protocol": protocol };
}

/** A stdio MCP client over newline-delimited JSON. */
export class McpSession {
  constructor(g, { env = {}, args = [] } = {}) {
    const [bin, ...pre] = orbitCommand();
    this.child = spawn(bin, [...pre, "mcp", ...args], { cwd: g.box.work, env: orbitEnv(g.box, env), stdio: ["pipe", "pipe", "pipe"] });
    this.buffer = "";
    this.stderr = "";
    this.waiting = new Map();
    this.nextId = 1;
    this.child.stdout.on("data", (chunk) => {
      this.buffer += chunk;
      let at;
      while ((at = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, at);
        this.buffer = this.buffer.slice(at + 1);
        if (!line.trim()) continue;
        const message = JSON.parse(line);
        const resolve = this.waiting.get(message.id);
        if (resolve) {
          this.waiting.delete(message.id);
          resolve(message);
        }
      }
    });
    this.child.stderr.on("data", (chunk) => { this.stderr += chunk; });
  }

  request(method, params, timeoutMs = 15_000) {
    const id = this.nextId++;
    const message = { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`MCP ${method} got no answer in ${timeoutMs} ms. stderr: ${this.stderr}`)), timeoutMs);
      this.waiting.set(id, (answer) => { clearTimeout(timer); resolve(answer); });
      this.child.stdin.write(`${JSON.stringify(message)}\n`);
    });
  }

  notify(method, params) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) })}\n`);
  }

  async initialize(protocolVersion = "2025-06-18") {
    const answer = await this.request("initialize", { protocolVersion, capabilities: {}, clientInfo: CLIENT });
    this.notify("notifications/initialized");
    return answer;
  }

  async close() {
    this.child.stdin.end();
    if (this.child.exitCode === null && this.child.signalCode === null) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => { this.child.kill("SIGKILL"); }, 5000);
        this.child.once("exit", () => { clearTimeout(timer); resolve(); });
      });
    }
  }
}

/** The handshake splits: instructions are the contract, the rest may follow the SDK. */
function keepHandshake(g, keepProtocol, label, answer) {
  const result = answer.result || {};
  g.keep({ name: `${label}: instructions`, instructions: result.instructions ?? null, server_name: result.serverInfo?.name ?? null }, { keepOrder: true });
  keepProtocol({ name: `${label}: initialize`, answer });
}

async function call(g, s, name, tool, args) {
  await tick();
  const answer = await s.request("tools/call", { name: tool, arguments: args });
  g.keep({ name, tool, arguments: args, result: answer.result ?? null, error: answer.error ?? null }, { keepOrder: true });
  return answer;
}

async function commandTools(g, keepProtocol) {
  const num = (key) => g.names.cards[key].number;
  const s = new McpSession(g, { env: { ORBIT_AGENT_NAME: "claude" } });
  try {
    keepHandshake(g, keepProtocol, "commands", await s.initialize());
    const tools = await s.request("tools/list", {});
    g.keep({ name: "commands: tools/list", result: tools.result }, { keepOrder: true });
    keepProtocol({ name: "commands: ping", answer: await s.request("ping") });
    const resources = await s.request("resources/list", {});
    g.keep({ name: "commands: resources/list", result: resources.result }, { keepOrder: true });
    keepProtocol({ name: "commands: resources/templates/list", answer: await s.request("resources/templates/list", {}) });
    const guide = await s.request("resources/read", { uri: "orbit://guide" });
    g.keep({ name: "commands: the guide", result: guide.result }, { keepOrder: true });
    keepProtocol({ name: "commands: resources/read, unknown", answer: await s.request("resources/read", { uri: "orbit://nope" }) });
    keepProtocol({ name: "commands: prompts/list", answer: await s.request("prompts/list", {}) });
    keepProtocol({ name: "commands: unknown method", answer: await s.request("orbit/nothing", {}) });
    keepProtocol({ name: "commands: unknown tool", answer: await s.request("tools/call", { name: "board_list", arguments: {} }) });

    await call(g, s, "orbit_read: no command", "orbit_read", {});
    await call(g, s, "orbit_write: no command", "orbit_write", { command: "  " });
    await call(g, s, "orbit_read: view, no board", "orbit_read", { command: "view" });
    await call(g, s, "orbit_read: view harbor", "orbit_read", { command: "view harbor" });
    await call(g, s, "orbit_read: the board stays for the session", "orbit_read", { command: "view" });
    await call(g, s, "orbit_read: card", "orbit_read", { command: `card #${num("housing")}` });
    await call(g, s, "orbit_read: card --comments (hidden one left out)", "orbit_read", { command: `card #${num("housing")} --comments` });
    await call(g, s, "orbit_read: find a hidden comment", "orbit_read", { command: "find supplier" });
    await call(g, s, "orbit_read: journal", "orbit_read", { command: "journal" });
    await call(g, s, "orbit_read: help", "orbit_read", { command: "help" });
    await call(g, s, "orbit_read: help take", "orbit_read", { command: "help take" });
    await call(g, s, "orbit_read: boards", "orbit_read", { command: "boards" });
    await call(g, s, "orbit_read: boards use side", "orbit_read", { command: "boards use side" });
    await call(g, s, "orbit_read: view after use", "orbit_read", { command: "view" });
    await call(g, s, "orbit_read: back to harbor", "orbit_read", { command: "boards use harbor" });
    await call(g, s, "orbit_read refuses a write", "orbit_read", { command: "take" });
    await call(g, s, "orbit_read refuses a write behind a flag", "orbit_read", { command: "boards --json new Sneaky" });
    await call(g, s, "orbit_write: new with text", "orbit_write", { command: "new \"Polish the lens\" --lane \"AI Ready\" --priority high", text: "Use the soft cloth." });
    await call(g, s, "orbit_write: take", "orbit_write", { command: "take" });
    await call(g, s, "orbit_write: note", "orbit_write", { command: `note #${num("leak")}`, text: "Sealed the north seam." });
    await call(g, s, "orbit_write: finish", "orbit_write", { command: `finish #${num("leak")}`, text: "Sealed; no drip after a hose test." });
    await call(g, s, "orbit_write: a read through the write tool", "orbit_write", { command: "view" });
    await call(g, s, "orbit_write: unknown command", "orbit_write", { command: "frobnicate" });
    await call(g, s, "orbit_read: changes", "orbit_read", { command: "changes" });
  } finally {
    await s.close();
  }
}

async function remote(g) {
  const num = (key) => g.names.cards[key].number;
  const s = new McpSession(g, { env: { ORBIT_MODE: "remote", ORBIT_API_URL: g.base, ORBIT_AGENT_NAME: "remote-agent" } });
  try {
    await s.initialize();
    const tools = await s.request("tools/list", {});
    g.keep({ name: "remote: tools/list", result: tools.result }, { keepOrder: true });
    await call(g, s, "remote: view, no board", "orbit_read", { command: "view" });
    await call(g, s, "remote: view harbor", "orbit_read", { command: "view harbor" });
    await call(g, s, "remote: the board stays for the session", "orbit_read", { command: `card #${num("epic")}` });
    await call(g, s, "remote: note", "orbit_write", { command: `note #${num("epic")}`, text: "From a remote agent." });
    await call(g, s, "remote: read refuses a write", "orbit_read", { command: "new \"Remote sneak\"" });
  } finally {
    await s.close();
  }
  const broken = new McpSession(g, { env: { ORBIT_MODE: "remote", ORBIT_API_URL: "http://127.0.0.1:9", ORBIT_AGENT_NAME: "remote-agent" } });
  try {
    await broken.initialize();
    await call(g, broken, "remote: Orbit not reachable", "orbit_read", { command: "view harbor" });
  } finally {
    await broken.close();
  }
}

/** Content-Length framing, which stdio here doesn't speak (one message per line), then a line that isn't JSON. */
async function framing(g, keepProtocol) {
  const [bin, ...pre] = orbitCommand();
  const child = spawn(bin, [...pre, "mcp"], { cwd: g.box.work, env: orbitEnv(g.box), stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
  child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  const end = Date.now() + 5000;
  while (!out.includes("}") && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  child.stdin.write("{not json\n");
  while ((out.match(/\}/g) || []).length < 3 && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  child.stdin.end();
  await new Promise((resolve) => (child.exitCode !== null ? resolve() : child.once("exit", resolve)));
  keepProtocol({ name: "Content-Length framing, then a line that isn't JSON", raw: out });
}
