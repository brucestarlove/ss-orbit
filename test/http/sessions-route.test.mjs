// GET /api/sessions against a real `orbit run`: agents' sessions across every
// board, read from each board's events, so writes made by another process (the
// CLI here, an MCP server in life) show as well as writes over HTTP. The route
// is the app's alone: the command language gains no command for it.

import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "vitest";
import assert from "node:assert/strict";

const repoRoot = resolve(import.meta.dirname, "..", "..");
const orbitCli = join(repoRoot, "lib", "cli", "orbit.js");

function cleanEnv(root, extra = {}) {
  const clean = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("ORBIT_") && key !== "PROJECT_ROOT") clean[key] = value;
  }
  return { ...clean, HOME: join(root, "home"), DATA_DIR: join(root, "data"), ORBIT_UPDATE_CHECK: "0", ORBIT_AUTO_BACKUPS: "0", ...extra };
}

function orbit(root, args, env = {}) {
  const result = spawnSync(process.execPath, [orbitCli, ...args], { cwd: root, env: cleanEnv(root, env), encoding: "utf8" });
  assert.equal(result.status, 0, `orbit ${args.join(" ")}: ${result.stdout}${result.stderr}`);
  return result.stdout;
}

function freePort() {
  return new Promise((done) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

async function withServer(root, fn) {
  const port = await freePort();
  const child = spawn(process.execPath, [orbitCli, "run", "--port", String(port)], {
    cwd: root,
    env: cleanEnv(root, { HOST: "127.0.0.1" }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  const exited = new Promise((done) => child.once("exit", done));
  let out = "";
  try {
    await new Promise((done, reject) => {
      const timer = setTimeout(() => reject(new Error(`no start: ${out}`)), 8000);
      child.stdout.on("data", (chunk) => {
        out += chunk;
        if (/Stop it with Ctrl\+C\./.test(out)) { clearTimeout(timer); done(); }
      });
      child.once("exit", () => { clearTimeout(timer); reject(new Error(`exited: ${out}`)); });
    });
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    child.kill("SIGTERM");
    await exited;
  }
}

async function cmd(base, agent, command, text) {
  const response = await fetch(`${base}/api/cmd`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-orbit-actor-type": "agent", "x-orbit-agent-name": agent },
    body: JSON.stringify({ command, text, transport: "mcp" })
  });
  const reply = await response.json();
  assert.equal(reply.ok, true, `${agent}: ${command}: ${reply.text}`);
  return reply;
}

test("GET /api/sessions lists agents' sessions on every board, MCP-style HTTP and CLI writes alike", async () => {
  const root = mkdtempSync(join(tmpdir(), "orbit-sessions-route-"));
  mkdirSync(join(root, "home"), { recursive: true });
  await withServer(root, async (base) => {
    // The person makes the boards in the app: writes by `local`, never a session.
    for (const name of ["Garden", "Shop"]) {
      const made = await fetch(`${base}/api/boards`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
      assert.equal(made.status, 201, await made.text());
    }
    const empty = await (await fetch(`${base}/api/sessions`)).json();
    assert.deepEqual(empty.sessions, [], "boards with only the owner's writes have no sessions");

    await cmd(base, "wren", "new Fix the empty lane hint --board garden");
    await cmd(base, "wren", "take garden#1");
    await cmd(base, "juniper", "new Playlist page --board shop");
    await cmd(base, "juniper", "ask shop#1", "Should the playlist page show drafts too?");
    // Another process writes the board file directly, as `orbit mcp` does.
    orbit(root, ["new", "Cover sizes", "--board", "shop"], { ORBIT_AGENT_NAME: "pilot" });

    const response = await fetch(`${base}/api/sessions?since=2h`);
    assert.equal(response.status, 200);
    const { sessions, since } = await response.json();
    assert.ok(Number.isFinite(Date.parse(since)));
    assert.deepEqual(sessions.map((s) => [s.board.slug, s.agent, s.state]), [
      ["shop", "juniper", "waiting"],
      ["shop", "pilot", "working"],
      ["garden", "wren", "working"]
    ]);
    const asked = sessions[0];
    assert.equal(asked.reason, "ask");
    assert.equal(asked.what, "asked about #1 (Todo -> Review)");
    assert.equal(asked.detail, "Should the playlist page show drafts too?");
    assert.deepEqual(Object.keys(asked.card).sort(), ["id", "number", "title"]);
    assert.match(asked.id, /^[^:]+:juniper:[^:]+$/);
    assert.equal(sessions[2].what, "took #1 (Todo -> In Progress)");

    const bad = await fetch(`${base}/api/sessions?since=3d`);
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, "invalid_since");

    // The window is the caller's: move juniper's run 40 minutes back on this
    // throwaway board, and 30m leaves it out while the default 2h keeps it.
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(join(root, "data", "boards", "shop", "board.db"));
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare("UPDATE events SET created_at = ? WHERE actor = 'juniper'").run(new Date(Date.now() - 40 * 60_000).toISOString());
    db.close();
    const narrow = await (await fetch(`${base}/api/sessions?since=30m`)).json();
    const wide = await (await fetch(`${base}/api/sessions`)).json();
    assert.equal(narrow.sessions.some((s) => s.agent === "juniper"), false);
    assert.equal(wide.sessions.some((s) => s.agent === "juniper"), true);

    const help = await (await fetch(`${base}/api/cmd`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ command: "sessions" })
    })).json();
    assert.equal(help.ok, false, "no sessions command: the route is the app's only");
  });
});
