// Node 22 prints "ExperimentalWarning: SQLite is an experimental
// feature..." when node:sqlite loads, on every orbit command, and agents
// reading the output stumble on it. Each entry point drops exactly that
// warning before node:sqlite loads;
// every other warning still prints. Proven on a real Node 22 when this host
// has one (/usr/bin/node here is 22.22.1), and skipped with the reason when not.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "vitest";
import assert from "node:assert/strict";

const repoRoot = resolve(import.meta.dirname, "..", "..");
const orbitCli = join(repoRoot, "lib", "cli", "orbit.js");
const quietModule = pathToFileURL(join(repoRoot, "lib", "quiet-sqlite-warning.js")).href;
const SQLITE_WARNING = /SQLite is an experimental feature/;

/** A Node 22 that prints the warning: ORBIT_TEST_NODE22, else /usr/bin/node when it is 22. */
function findNode22() {
  for (const candidate of [process.env.ORBIT_TEST_NODE22, "/usr/bin/node"].filter(Boolean)) {
    if (!existsSync(candidate)) continue;
    const version = spawnSync(candidate, ["-v"], { encoding: "utf8" }).stdout.trim();
    if (/^v22\./.test(version)) return { path: candidate, version };
  }
  return null;
}

const node22 = findNode22();
const skip = node22 ? false : "no Node 22 on this host (looked at ORBIT_TEST_NODE22 and /usr/bin/node)";

function harness() {
  const root = mkdtempSync(join(tmpdir(), "orbit-node22-"));
  mkdirSync(join(root, "home"), { recursive: true });
  return root;
}

function cleanEnv(root, extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("ORBIT_") && key !== "PROJECT_ROOT" && key !== "NODE_OPTIONS") env[key] = value;
  }
  return { ...env, HOME: join(root, "home"), DATA_DIR: join(root, "data"), ORBIT_UPDATE_CHECK: "0", ORBIT_AUTO_BACKUPS: "0", ...extra };
}

test("this Node 22 prints the SQLite warning without Orbit's filter (so the checks below mean something)", { skip }, () => {
  const bare = spawnSync(node22.path, ["--input-type=module", "-e", 'await import("node:sqlite");'], { encoding: "utf8" });
  assert.match(bare.stderr, SQLITE_WARNING, `${node22.version} prints it`);
});

test("orbit commands on Node 22 print no SQLite warning", { skip }, () => {
  const root = harness();
  for (const args of [["boards", "new", "Garden"], ["boards"], ["view"], ["new", "Plant list"], ["-v"], []]) {
    const result = spawnSync(node22.path, [orbitCli, ...args], { cwd: root, env: cleanEnv(root), encoding: "utf8" });
    assert.equal(result.status, 0, `orbit ${args.join(" ")}: ${result.stderr}`);
    assert.equal(result.stderr, "", `orbit ${args.join(" ")} on ${node22.version} writes nothing to stderr`);
  }
});

/** Start an entry point on Node 22, wait for `ready` on its output, stop it and wait for its exit. */
async function startAndStop(args, { root, env = {}, ready, input }) {
  const child = spawn(node22.path, args, { cwd: root, env: cleanEnv(root, env), stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  child.stderr.on("data", (chunk) => { err += chunk; });
  const exited = new Promise((done) => child.once("exit", done));
  try {
    if (input) child.stdin.write(input);
    await new Promise((done, reject) => {
      const timer = setTimeout(() => reject(new Error(`not ready: ${out} ${err}`)), 8000);
      const check = () => { if (ready.test(out)) { clearTimeout(timer); done(); } };
      child.stdout.on("data", check);
      child.once("exit", () => { clearTimeout(timer); reject(new Error(`exited: ${out} ${err}`)); });
      check();
    });
  } finally {
    child.stdin.end();
    child.kill("SIGTERM");
    await exited;
  }
  return { out, err };
}

test("orbit run, orbit mcp, print no SQLite warning on Node 22", { skip }, async () => {
  const root = harness();
  spawnSync(node22.path, [orbitCli, "boards", "new", "Garden"], { cwd: root, env: cleanEnv(root), encoding: "utf8" });
  const initialize = `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } } })}\n`;
  const runs = [
    { name: "orbit run", args: [orbitCli, "run", "--port", "13931"], env: { HOST: "127.0.0.1" }, ready: /Stop it with Ctrl\+C\./ },
    { name: "orbit mcp", args: [orbitCli, "mcp"], ready: /"id":1/, input: initialize }
  ];
  for (const run of runs) {
    const { err } = await startAndStop(run.args, { root, env: run.env, ready: run.ready, input: run.input });
    assert.doesNotMatch(err, SQLITE_WARNING, `${run.name} on ${node22.version}`);
    assert.doesNotMatch(err, /ExperimentalWarning|--trace-warnings/, `${run.name} on ${node22.version}`);
  }
});

test("the filter drops only the SQLite warning: every other warning still prints", { skip }, () => {
  const script = [
    `await import(${JSON.stringify(quietModule)});`,
    'await import("node:sqlite");',
    'process.emitWarning("Something else is an experimental feature", "ExperimentalWarning");',
    'process.emitWarning("SQLite is an experimental feature, said by someone else", "DeprecationWarning");',
    'process.emitWarning("a plain warning");'
  ].join("\n");
  const result = spawnSync(node22.path, ["--input-type=module", "-e", script], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /ExperimentalWarning: SQLite is an experimental feature and might change/);
  assert.match(result.stderr, /ExperimentalWarning: Something else is an experimental feature/);
  assert.match(result.stderr, /DeprecationWarning: SQLite is an experimental feature, said by someone else/);
  assert.match(result.stderr, /Warning: a plain warning/);
  assert.match(result.stderr, /--trace-warnings/, "Node's hint still prints with the first warning shown");
});
