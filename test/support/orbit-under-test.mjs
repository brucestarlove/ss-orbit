// The one seam between Orbit's black-box suites and the Orbit they judge.
//
// The contract fixtures (test/contract), the e2e suite (e2e/) and the bench
// (scripts/bench) drive Orbit only as a program: `orbit run` over HTTP, `orbit
// mcp` over stdio and the `orbit` bin. None of them imports Orbit's source, so
// they run unchanged against any build of it. TEST_ORBIT_CMD names the command
// that starts the bin, split on whitespace:
//
//   TEST_ORBIT_CMD="node /path/to/orbit/lib/cli/orbit.js" node test/contract/run.mjs
//
// Without it, the checkout's own built bin (lib/cli/orbit.js, from npm run
// build:node) runs on the Node running the suite.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const REPO_ROOT = resolve(import.meta.dirname, "..", "..");

/** The command that starts the `orbit` bin, as argv. */
export function orbitCommand() {
  const raw = String(process.env.TEST_ORBIT_CMD || "").trim();
  if (raw) return raw.split(/\s+/);
  return [process.execPath, join(REPO_ROOT, "lib", "cli", "orbit.js")];
}

/** The package folder of the Orbit under test: the nearest package.json above its bin. */
export function orbitPackageRoot() {
  const script = orbitCommand().find((word) => /\.(c|m)?(j|t)s$/.test(word) || /[\\/]orbit$/.test(word));
  let dir = script ? dirname(resolve(script)) : REPO_ROOT;
  while (dir !== dirname(dir)) {
    if (existsSync(join(dir, "package.json"))) return dir;
    dir = dirname(dir);
  }
  return REPO_ROOT;
}

/**
 * A scratch folder with home/, data/ and work/ inside, under TEST_SCRATCH or
 * the system temp folder. `remove()` deletes it.
 */
export function scratch(name) {
  const base = process.env.TEST_SCRATCH || tmpdir();
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, `orbit-${name}-`));
  const paths = { root, home: join(root, "home"), data: join(root, "data"), work: join(root, "work") };
  for (const dir of [paths.home, paths.data, paths.work]) mkdirSync(dir, { recursive: true });
  return { ...paths, remove: () => rmSync(root, { recursive: true, force: true }) };
}

/**
 * The environment Orbit runs in: this process's, minus anything that would
 * point it at someone's real boards or change its defaults (ORBIT_*,
 * PROJECT_ROOT, DATA_DIR, PORT, HOST), plus the scratch folder and `extra`.
 */
export function orbitEnv(box, extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("ORBIT_") || ["PROJECT_ROOT", "DATA_DIR", "PORT", "HOST", "TEST_ORBIT_CMD"].includes(key)) continue;
    env[key] = value;
  }
  return {
    ...env,
    HOME: box.home,
    DATA_DIR: box.data,
    HOST: "127.0.0.1",
    ORBIT_UPDATE_CHECK: "0",
    ORBIT_AUTO_BACKUPS: "0",
    NO_COLOR: "1",
    ...extra
  };
}

function portFree(port) {
  return new Promise((done) => {
    const server = createServer();
    server.once("error", () => done(false));
    server.listen(port, "127.0.0.1", () => server.close(() => done(true)));
  });
}

/** The first free port in [from, to]; throws when none is. */
export async function freePortIn(from, to) {
  for (let port = from; port <= to; port += 1) {
    if (await portFree(port)) return port;
  }
  throw new Error(`No free port in ${from}-${to}.`);
}

/**
 * Run the bin once and collect what it printed.
 * @returns {Promise<{ code: number|null, stdout: string, stderr: string }>}
 */
export function runOrbit(args, { box, env = {}, cwd, input, timeoutMs = 20_000 } = {}) {
  const [bin, ...pre] = orbitCommand();
  return new Promise((done, reject) => {
    const child = spawn(bin, [...pre, ...args], {
      cwd: cwd || box.work,
      env: orbitEnv(box, env),
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`orbit ${args.join(" ")} ran past ${timeoutMs} ms\n${stdout}\n${stderr}`));
    }, timeoutMs);
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("close", (code) => { clearTimeout(timer); done({ code, stdout, stderr }); });
    child.stdin.end(input ?? "");
  });
}

/** Wait for a child process to exit (after kill), so its databases are closed. */
export function exited(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => child.once("exit", () => done()));
}

/**
 * Start `orbit run` on `port` and wait until /api/health answers.
 * @returns {Promise<{ base: string, port: number, child: import("node:child_process").ChildProcess, output: () => string, stop: () => Promise<void> }>}
 */
export async function startOrbit({ box, port, env = {}, args = [], timeoutMs = 15_000 }) {
  const [bin, ...pre] = orbitCommand();
  const child = spawn(bin, [...pre, "run", "--port", String(port), ...args], {
    cwd: box.work,
    env: orbitEnv(box, env),
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  const base = `http://127.0.0.1:${port}`;
  const started = Date.now();
  while (true) {
    if (child.exitCode !== null) throw new Error(`orbit run exited (${child.exitCode}):\n${output}`);
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) break;
    } catch {
      // not listening yet
    }
    if (Date.now() - started > timeoutMs) {
      child.kill("SIGKILL");
      throw new Error(`orbit run did not answer on ${base} within ${timeoutMs} ms:\n${output}`);
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  // The start banner prints after listen; wait for its last line so callers see all of it.
  while (!/Stop it with Ctrl\+C\./.test(output) && Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, 10));
  }
  return {
    base,
    port,
    child,
    output: () => output,
    stop: async () => {
      child.kill("SIGTERM");
      await exited(child);
    }
  };
}
