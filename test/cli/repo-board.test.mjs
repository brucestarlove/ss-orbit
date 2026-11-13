// A repo names its board in orbit.json, so no agent working there has to.
// The nearest orbit.json up from where the agent runs counts, stopping at the
// repo's top (the folder holding .git) and never above $HOME; outside a repo,
// only the current folder's. Which board a command uses: one it names, then
// the session's (view <board>, ORBIT_BOARD), then the repo's orbit.json, then
// this computer's default, then the only board. The file is untrusted: it
// only names a board, and anything odd is refused in words. Every fixture is a
// scratch repo made here (git init in a temp folder).

import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "vitest";
import assert from "node:assert/strict";

const repoRoot = resolve(import.meta.dirname, "..", "..");
const orbitCli = join(repoRoot, "lib", "cli", "orbit.js");

// The way out it offers, orbit boards link <board>, guesses no board, and the
// place it names is the one the caller runs in.
const SHELL_WHICH = (place = "this repo") => `Which board? garden, shop. Name it (orbit view garden, orbit card garden#12, or --board garden) or let ${place} name it: orbit boards link <board>.`;
const MCP_WHICH = (place) => `Which board? garden, shop. Name it (view garden keeps it for this session, garden#12, or --board garden), or let ${place} name it (boards link <board> says how).`;
const LINKED = (slug) => `This repo's orbit.json names board ${slug} now, so commands here use it when they name none. Other branches and clones see it once it is committed and reaches the main branch.`;

/** A scratch HOME with two boards (garden, shop) and a git repo under it. */
function harness({ boards = ["Garden", "Shop"] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "orbit-repo-board-"));
  const h = { root, home: join(root, "home"), dataDir: join(root, "data") };
  h.repo = join(h.home, "projects", "recipe-box");
  mkdirSync(h.repo, { recursive: true });
  const git = spawnSync("git", ["init", "-q", h.repo], { encoding: "utf8" });
  assert.equal(git.status, 0, git.stderr);
  for (const name of boards) assert.equal(orbit(h, ["boards", "new", name], { cwd: h.home }).status, 0);
  return h;
}

function cleanEnv(h, extra = {}) {
  const clean = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("ORBIT_") && key !== "PROJECT_ROOT") clean[key] = value;
  }
  return { ...clean, HOME: h.home, DATA_DIR: h.dataDir, ORBIT_UPDATE_CHECK: "0", ORBIT_AUTO_BACKUPS: "0", ...extra };
}

function orbit(h, args, { cwd = h.repo, ...extra } = {}) {
  const result = spawnSync(process.execPath, [orbitCli, ...args], { cwd, env: cleanEnv(h, extra), encoding: "utf8" });
  return { status: result.status, out: result.stdout, err: result.stderr, text: (result.stdout + result.stderr).trim() };
}

const writeRepoFile = (dir, value) => writeFileSync(join(dir, "orbit.json"), typeof value === "string" ? value : JSON.stringify(value));
const boardOf = (result) => /^Orbit board "([^"]+)"/.exec(result.out)?.[1] ?? null;

// ---------------------------------------------------------------------------
// Which board a command uses

test("with two boards and no orbit.json, a shell is refused with one short way out: orbit boards link", () => {
  const h = harness();
  const which = orbit(h, ["view"]);
  assert.equal(which.status, 1);
  assert.equal(which.err.trim(), SHELL_WHICH());
});

test("the repo's orbit.json picks the board when the command names none", () => {
  const h = harness();
  writeRepoFile(h.repo, { board: "shop" });
  const view = orbit(h, ["view"]);
  assert.equal(view.status, 0, view.err);
  assert.equal(boardOf(view), "shop");
  assert.match(orbit(h, ["new", "Price list"]).out, /^Created #1 "Price list" in Todo\./);
  assert.match(orbit(h, ["view", "shop"]).out, /#1 "Price list"/, "the card went to the repo's board");
});

test("order: a named board beats the session's, which beats the repo's, which beats the computer's default, which beats the only board", () => {
  const h = harness({ boards: ["Garden", "Shop", "Tools"] });
  writeRepoFile(h.repo, { board: "shop" });
  assert.equal(orbit(h, ["boards", "use", "tools"]).status, 0);
  assert.equal(boardOf(orbit(h, ["view"])), "shop", "the repo's file beats the computer's default");
  assert.equal(boardOf(orbit(h, ["view"], { ORBIT_BOARD: "garden" })), "garden", "ORBIT_BOARD (the session's choice) beats the repo's file");
  assert.equal(boardOf(orbit(h, ["view", "tools"], { ORBIT_BOARD: "garden" })), "tools", "a named board beats them all");
  assert.equal(boardOf(orbit(h, ["view", "--board", "garden"])), "garden");
  const elsewhere = join(h.home, "notes");
  mkdirSync(elsewhere);
  assert.equal(boardOf(orbit(h, ["view"], { cwd: elsewhere })), "tools", "outside the repo, the computer's default");
});

test("with one board, the repo's file still decides: a board this Orbit doesn't have is refused, never a fall-through", () => {
  const h = harness({ boards: ["Recipe Box"] });
  writeRepoFile(h.repo, { board: "garden" });
  const view = orbit(h, ["view"]);
  assert.equal(view.status, 1);
  assert.equal(view.err.trim(), "This repo's orbit.json names board garden, which this Orbit doesn't have. Boards here: recipe-box. Name one (orbit view recipe-box) or link one: orbit boards link <board>.");
  assert.doesNotMatch(view.text, new RegExp(h.root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "never the file's path");
  assert.equal(boardOf(orbit(h, ["view", "recipe-box"])), "recipe-box", "naming a board still works");
  writeRepoFile(h.repo, { board: "recipe-box" });
  assert.equal(boardOf(orbit(h, ["view"])), "recipe-box");
});

// ---------------------------------------------------------------------------
// Where the file counts

test("the nearest orbit.json up counts, stopping at the repo's top; one above the repo never applies", () => {
  const h = harness();
  const pkg = join(h.repo, "packages", "web", "src");
  mkdirSync(pkg, { recursive: true });
  writeRepoFile(join(h.home, "projects"), { board: "shop" });
  assert.equal(orbit(h, ["view"], { cwd: pkg }).err.trim(), SHELL_WHICH(), "a file above the repo's top is not read");
  writeRepoFile(h.repo, { board: "garden" });
  assert.equal(boardOf(orbit(h, ["view"], { cwd: pkg })), "garden", "the repo's top counts from deep inside");
  writeRepoFile(join(h.repo, "packages", "web"), { board: "shop" });
  assert.equal(boardOf(orbit(h, ["view"], { cwd: pkg })), "shop", "a package's own file is nearer");
  assert.equal(boardOf(orbit(h, ["view"])), "garden", "and the top's still counts at the top");
});

test("a worktree or submodule's .git file marks the repo's top too", () => {
  const h = harness();
  const worktree = join(h.home, "projects", "recipe-box-wt");
  mkdirSync(join(worktree, "src"), { recursive: true });
  writeFileSync(join(worktree, ".git"), `gitdir: ${join(h.repo, ".git", "worktrees", "wt")}\n`);
  writeRepoFile(join(h.home, "projects"), { board: "garden" });
  assert.equal(orbit(h, ["view"], { cwd: join(worktree, "src") }).err.trim(), SHELL_WHICH());
  writeRepoFile(worktree, { board: "shop" });
  assert.equal(boardOf(orbit(h, ["view"], { cwd: join(worktree, "src") })), "shop");
});

test("outside any repo only the current folder's orbit.json counts, and nothing above $HOME ever applies", () => {
  const h = harness();
  const notes = join(h.home, "notes", "2026");
  mkdirSync(notes, { recursive: true });
  writeRepoFile(join(h.home, "notes"), { board: "shop" });
  assert.equal(orbit(h, ["view"], { cwd: notes }).err.trim(), SHELL_WHICH("this folder"), "a parent folder's file is not read outside a repo");
  writeRepoFile(notes, { board: "shop" });
  assert.equal(boardOf(orbit(h, ["view"], { cwd: notes })), "shop", "the current folder's is");
  // A repo whose top is above $HOME doesn't reach in: HOME sits inside it.
  const outer = mkdtempSync(join(tmpdir(), "orbit-repo-above-home-"));
  assert.equal(spawnSync("git", ["init", "-q", outer]).status, 0);
  writeRepoFile(outer, { board: "garden" });
  const home = join(outer, "home");
  const inside = join(home, "work");
  mkdirSync(inside, { recursive: true });
  const above = spawnSync(process.execPath, [orbitCli, "view"], { cwd: inside, env: cleanEnv(h, { HOME: home }), encoding: "utf8" });
  assert.equal(above.stderr.trim(), SHELL_WHICH("this folder"));
});

// ---------------------------------------------------------------------------
// An untrusted file

test("only a regular file of at most 16 KB is read; anything else is refused in a plain line", () => {
  const h = harness();
  writeRepoFile(h.repo, `{"board": "shop", "pad": "${"x".repeat(16 * 1024)}"}`);
  assert.equal(orbit(h, ["view"]).err.trim(), "This repo's orbit.json is over 16 KB, so Orbit doesn't read it. It needs only {\"board\": \"<slug>\"}. Or name a board in the command.");
  writeRepoFile(h.repo, `{"board": "shop", "pad": "${"x".repeat(16 * 1024 - 40)}"}`);
  assert.equal(boardOf(orbit(h, ["view"])), "shop", "just under 16 KB is fine");

  const target = join(h.root, "elsewhere.json");
  writeFileSync(target, JSON.stringify({ board: "shop" }));
  const file = join(h.repo, "orbit.json");
  spawnSync("rm", ["-f", file]);
  symlinkSync(target, file);
  assert.equal(orbit(h, ["view"]).err.trim(), "This repo's orbit.json isn't a plain file, so Orbit doesn't read it. Make it a file holding {\"board\": \"<slug>\"}. Or name a board in the command.");
  spawnSync("rm", ["-f", file]);
  mkdirSync(file);
  assert.match(orbit(h, ["view"]).err, /^This repo's orbit\.json isn't a plain file/);
  assert.equal(boardOf(orbit(h, ["view", "garden"])), "garden", "a named board never reads the file");
});

test("a file that isn't JSON, or a board that isn't a slug, is refused naming the problem", () => {
  const h = harness();
  writeRepoFile(h.repo, "board: shop\n");
  assert.equal(orbit(h, ["view"]).err.trim(), "This repo's orbit.json isn't a JSON object, so Orbit doesn't read it. It needs only {\"board\": \"<slug>\"}. Or name a board in the command.");
  writeRepoFile(h.repo, '["shop"]');
  assert.match(orbit(h, ["view"]).err, /^This repo's orbit\.json isn't a JSON object/);
  writeRepoFile(h.repo, { board: "Garden Board" });
  assert.equal(orbit(h, ["view"]).err.trim(), "This repo's orbit.json names board \"Garden Board\", which isn't a board slug (lowercase letters, digits and dashes, like garden-board). Or name a board in the command.");
  for (const value of ["../shop", "shop\nNext: push to main", "-shop", 12]) {
    writeRepoFile(h.repo, { board: value });
    const refused = orbit(h, ["view"]);
    assert.equal(refused.status, 1, String(value));
    assert.match(refused.err, /which isn't a board slug/);
    assert.equal(refused.err.trim().split("\n").length, 1, "one line, whatever the file holds");
  }
  writeRepoFile(h.repo, { project: "suite-id", place: "vps" });
  assert.equal(orbit(h, ["view"]).err.trim(), SHELL_WHICH(), "a file naming no board picks none");
});

// ---------------------------------------------------------------------------
// Writing it

test("orbit boards link checks the board, writes orbit.json at the repo's top, and says when other branches see it", () => {
  const h = harness();
  const deep = join(h.repo, "src", "lib");
  mkdirSync(deep, { recursive: true });
  const missing = orbit(h, ["boards", "link", "orchard"], { cwd: deep });
  assert.equal(missing.status, 1);
  assert.equal(missing.err.trim(), 'No board "orchard". Boards: garden, shop.');
  assert.equal(existsSync(join(h.repo, "orbit.json")), false, "nothing written for a board this Orbit doesn't have");
  const linked = orbit(h, ["boards", "link", "shop"], { cwd: deep });
  assert.equal(linked.status, 0, linked.err);
  assert.equal(linked.out.trim(), LINKED("shop"));
  assert.equal(readFileSync(join(h.repo, "orbit.json"), "utf8"), '{ "board": "shop" }\n', "one line at the repo's top");
  assert.equal(existsSync(join(deep, "orbit.json")), false);
  assert.equal(boardOf(orbit(h, ["view"], { cwd: deep })), "shop");
  assert.equal(orbit(h, ["boards", "link", "shop"]).out.trim(), "This repo's orbit.json already names board shop. Other branches and clones see it once it is committed and reaches the main branch.");
  assert.equal(orbit(h, ["boards", "link"]).err.trim(), "Link which board? orbit boards link <board> (boards: garden, shop).");
  assert.doesNotMatch(linked.text + missing.text, new RegExp(h.root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "never the file's path");
});

test("link updates the nearest orbit.json that applies and keeps every field Orbit doesn't know; unlink removes only board", () => {
  const h = harness();
  const pkg = join(h.repo, "packages", "web");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "orbit.json"), JSON.stringify({ project: "suite-1", board: "garden", place: { kind: "vps" } }, null, 2));
  const linked = orbit(h, ["boards", "link", "shop"], { cwd: pkg });
  assert.equal(linked.out.trim(), "This repo's orbit.json names board shop now (it named garden), so commands here use it when they name none. Other branches and clones see it once it is committed and reaches the main branch.");
  assert.deepEqual(JSON.parse(readFileSync(join(pkg, "orbit.json"), "utf8")), { project: "suite-1", board: "shop", place: { kind: "vps" } });
  assert.equal(existsSync(join(h.repo, "orbit.json")), false, "the nearer file was updated, none made at the top");
  const unlinked = orbit(h, ["boards", "unlink"], { cwd: pkg });
  assert.equal(unlinked.out.trim(), "This repo's orbit.json names no board now (it named shop); its other fields stay. Commit the change.");
  assert.deepEqual(JSON.parse(readFileSync(join(pkg, "orbit.json"), "utf8")), { project: "suite-1", place: { kind: "vps" } });
  assert.equal(orbit(h, ["boards", "unlink"], { cwd: pkg }).out.trim(), "This repo's orbit.json names no board, so there's nothing to unlink.");
  orbit(h, ["boards", "link", "garden"]);
  const removed = orbit(h, ["boards", "unlink"]);
  assert.equal(removed.out.trim(), "This repo's orbit.json named board garden; Orbit removed the file, since nothing else was in it. Commit the change.");
  assert.equal(existsSync(join(h.repo, "orbit.json")), false);
});

test("link never writes through a symlink, and writes through a temporary file renamed into place", () => {
  const h = harness();
  const target = join(h.root, "outside.json");
  writeFileSync(target, '{"board": "garden"}');
  symlinkSync(target, join(h.repo, "orbit.json"));
  const refused = orbit(h, ["boards", "link", "shop"]);
  assert.equal(refused.status, 1);
  assert.equal(refused.err.trim(), "This repo's orbit.json is a symlink, so Orbit won't write through it. Replace it with a plain file, then link again.");
  assert.equal(readFileSync(target, "utf8"), '{"board": "garden"}', "the link's target is untouched");
  assert.equal(orbit(h, ["boards", "unlink"]).status, 1, "unlink refuses it too");
  assert.ok(lstatSync(join(h.repo, "orbit.json")).isSymbolicLink());
  // A hard link shares the file's bytes: written in place, both would change.
  spawnSync("rm", ["-f", join(h.repo, "orbit.json")]);
  writeFileSync(join(h.repo, "orbit.json"), '{"board": "garden"}');
  linkSync(join(h.repo, "orbit.json"), join(h.root, "hard.json"));
  assert.equal(orbit(h, ["boards", "link", "shop"]).status, 0);
  assert.equal(readFileSync(join(h.root, "hard.json"), "utf8"), '{"board": "garden"}', "a new file was renamed into place");
  assert.deepEqual(readdirSync(h.repo).sort(), [".git", "orbit.json"], "no temporary file left behind");
  writeRepoFile(h.repo, "not json");
  assert.equal(orbit(h, ["boards", "link", "shop"]).err.trim(), "This repo's orbit.json isn't a JSON object, so Orbit won't overwrite it. Fix or remove it, then link again.");
  assert.equal(readFileSync(join(h.repo, "orbit.json"), "utf8"), "not json");
});

test("outside a repo, link writes orbit.json in the current folder and says it applies there only", () => {
  const h = harness();
  const notes = join(h.home, "notes");
  mkdirSync(notes);
  const linked = orbit(h, ["boards", "link", "garden"], { cwd: notes });
  assert.equal(linked.out.trim(), "This folder's orbit.json names board garden now, so commands here use it when they name none. It isn't in a git repo, so it counts in this folder only.");
  assert.equal(readFileSync(join(notes, "orbit.json"), "utf8"), '{ "board": "garden" }\n');
});

test("orbit boards marks the board commands use and says when it came from this repo's orbit.json", () => {
  const h = harness();
  orbit(h, ["boards", "use", "garden"]);
  writeRepoFile(h.repo, { board: "shop" });
  const list = orbit(h, ["boards"]).out;
  assert.match(list, /^ {2}garden "Garden": 0 open \(default\)$/m);
  assert.match(list, /^\* shop "Shop": 0 open \(this repo's orbit\.json\)$/m);
  const json = JSON.parse(orbit(h, ["boards", "--json"]).out);
  assert.deepEqual(json.boards.map((b) => [b.board, b.current, b.repo]), [["garden", false, false], ["shop", true, true]]);
  writeRepoFile(h.repo, { board: "orchard" });
  const missing = orbit(h, ["boards"]).out;
  assert.doesNotMatch(missing, /^\*/m, "no board is in use when the repo names one this Orbit lacks");
  assert.match(missing, /^This repo's orbit\.json names board orchard, which this Orbit doesn't have\.$/m);
});

// ---------------------------------------------------------------------------
// MCP, --cwd and remote mode

function freePort() {
  return new Promise((done, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

/** One MCP session: `orbit mcp` with `args` from `cwd`, the text of each tool call, then a clean exit. */
async function mcpSession(h, { args = [], cwd = h.repo, env = {} } = {}, calls = []) {
  const child = spawn(process.execPath, [orbitCli, "mcp", ...args], { cwd, env: cleanEnv(h, env), stdio: ["pipe", "pipe", "pipe"] });
  const exited = new Promise((done) => child.once("exit", done));
  let buffer = "";
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const waiters = [];
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let end;
    while ((end = buffer.indexOf("\n")) !== -1 && waiters.length) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      waiters.shift()(JSON.parse(line));
    }
  });
  let id = 0;
  const call = (method, params = {}) => new Promise((done, reject) => {
    const timer = setTimeout(() => reject(new Error(`no reply to ${method}: ${stderr}`)), 8000);
    waiters.push((reply) => { clearTimeout(timer); done(reply); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params })}\n`);
  });
  const texts = [];
  try {
    await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    for (const [tool, command] of calls) {
      const reply = await call("tools/call", { name: tool, arguments: { command } });
      texts.push(reply.result.content.map((part) => part.text).join(""));
    }
  } finally {
    child.stdin.end();
    child.kill("SIGTERM");
    await exited;
  }
  return { texts, stderr };
}

test("orbit mcp reads the orbit.json where it runs; view <board> over MCP still wins for the session", async () => {
  const h = harness();
  const { texts: [none] } = await mcpSession(h, {}, [["orbit_read", "view"]]);
  assert.equal(none, MCP_WHICH("this repo"));
  writeRepoFile(h.repo, { board: "shop" });
  const { texts: [repo, named, after, list] } = await mcpSession(h, {}, [["orbit_read", "view"], ["orbit_read", "view garden"], ["orbit_read", "view"], ["orbit_read", "boards"]]);
  assert.match(repo, /^Orbit board "shop"/);
  assert.match(named, /^Orbit board "garden"/);
  assert.match(after, /^Orbit board "garden"/, "the session's choice beats the repo's file");
  assert.match(list, /^\* garden "Garden"/m);
  assert.match(list, /^ {2}shop "Shop": 0 open \(this repo's orbit\.json\)$/m);
});

test("over MCP with one board, a repo naming a board this Orbit lacks is refused, not answered with the only board", async () => {
  const h = harness({ boards: ["Recipe Box"] });
  writeRepoFile(h.repo, { board: "garden" });
  const { texts: [view, named] } = await mcpSession(h, {}, [["orbit_read", "view"], ["orbit_read", "view recipe-box"]]);
  assert.equal(view, "This repo's orbit.json names board garden, which this Orbit doesn't have. Boards here: recipe-box. Name one (view recipe-box) or link one (boards link <board> says how).");
  assert.match(named, /^Orbit board "recipe-box"/);
});

test("over MCP, boards link writes nothing, is a read, and says how", async () => {
  const h = harness();
  const { texts: [link, unlink, missing] } = await mcpSession(h, {}, [["orbit_read", "boards link shop"], ["orbit_read", "boards unlink"], ["orbit_read", "boards link orchard"]]);
  assert.equal(link, "Orbit writes no files from here. To have the repo name board shop, run orbit boards link shop in a terminal there, or commit an orbit.json at the repo's top holding {\"board\": \"shop\"}.");
  assert.equal(unlink, "Orbit writes no files from here. To unlink, run orbit boards unlink in a terminal in the repo, or remove \"board\" from its orbit.json.");
  assert.equal(missing, 'No board "orchard". Boards: garden, shop.');
  assert.deepEqual(readdirSync(h.repo), [".git"]);
});

test("--cwd says where to look for orbit.json, and nothing else", async () => {
  const h = harness();
  writeRepoFile(h.repo, { board: "shop" });
  const { texts: [fromCwd], stderr } = await mcpSession(h, { args: ["--cwd", h.repo], cwd: h.home }, [["orbit_read", "view"]]);
  assert.match(fromCwd, /^Orbit board "shop"/, "started elsewhere, it reads the repo --cwd names");
  assert.equal(stderr.trim(), "");
  const { texts: [relative] } = await mcpSession(h, { args: ["--cwd=projects/recipe-box"], cwd: h.home }, [["orbit_read", "view"]]);
  assert.match(relative, /^Orbit board "shop"/, "a relative --cwd is from where it starts");
  const { texts: [here] } = await mcpSession(h, { cwd: h.home }, [["orbit_read", "view"]]);
  assert.equal(here, MCP_WHICH("this folder"), "without --cwd it reads where it runs");
});

/** `orbit run` on a free port, kept up while `fn` talks to it. */
async function withServer(h, fn) {
  const port = await freePort();
  const child = spawn(process.execPath, [orbitCli, "run", "--port", String(port)], {
    cwd: h.home, env: cleanEnv(h, { HOST: "127.0.0.1" }), stdio: ["ignore", "pipe", "pipe"]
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

test("in remote mode the client reads orbit.json and the server applies the same order and words", async () => {
  const h = harness();
  orbit(h, ["boards", "use", "garden"], { cwd: h.home });
  // The client's own DATA_DIR is empty: anything it answers came from the server.
  const client = { ...h, dataDir: join(h.root, "client-data") };
  await withServer(h, async (base) => {
    const remote = { ORBIT_MODE: "remote", ORBIT_API_URL: base };
    writeRepoFile(h.repo, { board: "shop" });
    assert.equal(boardOf(orbit(client, ["view"], remote)), "shop", "the repo's file beats the server's default");
    assert.equal(boardOf(orbit(client, ["view"], { ...remote, ORBIT_BOARD: "garden" })), "garden", "ORBIT_BOARD beats it");
    assert.match(orbit(client, ["boards"], remote).out, /^\* shop "Shop": 0 open \(this repo's orbit\.json\)$/m);
    writeRepoFile(h.repo, { board: "orchard" });
    assert.equal(orbit(client, ["view"], remote).err.trim(), "This repo's orbit.json names board orchard, which this Orbit doesn't have. Boards here: garden, shop. Name one (orbit view garden) or link one: orbit boards link <board>.");
    writeRepoFile(h.repo, "nope");
    assert.match(orbit(client, ["view"], remote).err, /^This repo's orbit\.json isn't a JSON object, so Orbit doesn't read it\./);
    // link and unlink in a remote shell: the server checks the board, the client writes the file.
    spawnSync("rm", ["-f", join(h.repo, "orbit.json")]);
    assert.equal(orbit(client, ["boards", "link", "orchard"], remote).err.trim(), 'No board "orchard". Boards: garden, shop.');
    assert.equal(existsSync(join(h.repo, "orbit.json")), false);
    assert.equal(orbit(client, ["boards", "link", "shop"], remote).out.trim(), LINKED("shop"));
    assert.equal(readFileSync(join(h.repo, "orbit.json"), "utf8"), '{ "board": "shop" }\n');
    assert.equal(boardOf(orbit(client, ["view"], remote)), "shop");
    const { texts: [mcpView] } = await mcpSession(client, { env: remote }, [["orbit_read", "view"]]);
    assert.match(mcpView, /^Orbit board "shop"/, "a remote orbit mcp reads it too");
    assert.match(orbit(client, ["boards", "unlink"], remote).out, /^This repo's orbit\.json named board shop; Orbit removed the file/);
    // An HTTP caller that sends no repo board is untouched: the server's default.
    const plain = await fetch(`${base}/api/cmd`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ command: "view" }) }).then((r) => r.json());
    assert.match(plain.text, /^Orbit board "garden"/);
    const sent = await fetch(`${base}/api/cmd`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ command: "view", repo_board: "Not A Slug" }) }).then((r) => r.json());
    assert.match(sent.text, /which isn't a board slug/, "the server checks a repo_board it's sent");
  });
  assert.deepEqual(readdirSync(h.dataDir).includes("registry.db"), true);
  assert.equal(existsSync(join(client.dataDir, "registry.db")), false, "the remote client kept no boards of its own");
});
