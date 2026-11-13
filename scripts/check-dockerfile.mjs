#!/usr/bin/env node
// Check the Dockerfile without Docker: every COPY source exists, and Orbit
// starts from a tree laid out the way the image lays it out (WORKDIR /app,
// the COPY targets, the ENV lines, and node_modules holding only the runtime
// libraries the image's one RUN line installs), serving the bundled UI.
//
//   node scripts/check-dockerfile.mjs [--port 13950] [--keep]
//
// Builds dist/full and lib/ first if they're missing (the image copies them),
// installs the runtime libraries from pnpm's store (offline), runs the
// server with a scratch DATA_DIR and HOME on a free port in 13950-13979
// unless --port is given, probes it, and stops only the PID it started.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const keep = args.includes("--keep");
const portArg = args.includes("--port") ? Number(args[args.indexOf("--port") + 1]) : null;
const failures = [];
const ok = (message) => console.log(`ok   ${message}`);
const fail = (message) => { failures.push(message); console.log(`FAIL ${message}`); };

// 1. Parse the Dockerfile: WORKDIR, ENV, COPY, ENTRYPOINT and CMD.
const dockerfile = readFileSync(join(ROOT, "Dockerfile"), "utf8").replace(/\\\n/g, " ");
const lines = dockerfile.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
let workdir = "/";
const env = {};
const copies = [];
const runs = [];
let entrypoint = [];
let cmd = [];
for (const line of lines) {
  const [instruction, ...rest] = line.split(/\s+/);
  const value = rest.join(" ");
  switch (instruction.toUpperCase()) {
    case "WORKDIR": workdir = value; break;
    case "ENV": for (const [, key, val] of value.matchAll(/(\w+)=(\S+)/g)) env[key] = val; break;
    case "COPY": {
      if (rest.some((word) => word.startsWith("--"))) fail(`COPY with flags isn't handled by this check: ${line}`);
      const parts = rest.filter((word) => !word.startsWith("--"));
      copies.push({ sources: parts.slice(0, -1), target: parts.at(-1) });
      break;
    }
    case "RUN": runs.push({ line: value, after: copies.length }); break;
    case "ENTRYPOINT": entrypoint = JSON.parse(value); break;
    case "CMD": cmd = JSON.parse(value); break;
    default: break;
  }
}
if (!copies.length) fail("no COPY lines found");

// dist/full is a build output the image copies; build it if this checkout has none.
if (copies.some((c) => c.sources.includes("dist/full")) && !existsSync(join(ROOT, "dist", "full", "index.html"))) {
  console.log("...  building dist/full (node build.mjs --edition=full)");
  const built = spawnSync(process.execPath, ["build.mjs", "--edition=full"], { cwd: ROOT, encoding: "utf8" });
  if (built.status !== 0) fail(`build.mjs --edition=full failed: ${built.stderr || built.stdout}`);
}
for (const { sources } of copies) {
  for (const source of sources) {
    if (existsSync(join(ROOT, source))) ok(`COPY source exists: ${source}`);
    else fail(`COPY source missing: ${source}`);
  }
}
if (failures.length) finish();

// 2. Lay the tree out the way the image does, in scratch.
const scratch = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "orbit-dockerfile-check-"));
const image = join(scratch, "image");
const at = (path) => join(image, path.startsWith("/") ? path : join(workdir, path));
function copy({ sources, target }) {
  for (const source of sources) {
    const into = target.endsWith("/") ? join(at(target), source.split("/").at(-1)) : at(target);
    mkdirSync(dirname(into), { recursive: true });
    cpSync(join(ROOT, source), into, { recursive: true });
  }
}
copies.forEach((c, index) => {
  copy(c);
  // Stand in for the install where the Dockerfile runs it: offline, from pnpm's store.
  for (const run of runs.filter((r) => r.after === index + 1)) {
    const installed = spawnSync("pnpm", ["install", "--prod", "--frozen-lockfile", "--ignore-scripts", "--offline"], { cwd: at("."), encoding: "utf8" });
    if (installed.status === 0) ok(`RUN ${run.line} (offline, from the store)`);
    else fail(`pnpm install --prod failed: ${installed.stderr || installed.stdout}`);
  }
});
for (let dir = dirname(image); dir !== dirname(dir); dir = dirname(dir)) {
  if (existsSync(join(dir, "node_modules"))) fail(`${dir} has node_modules, so this check can't prove what the image needs`);
}
const runtime = Object.keys(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).dependencies || {}).sort();
const top = existsSync(at("node_modules")) ? readdirSync(at("node_modules")).filter((name) => !name.startsWith(".")).flatMap((name) => (name.startsWith("@") ? readdirSync(join(at("node_modules"), name)).map((sub) => `${name}/${sub}`) : [name])).sort() : [];
if (JSON.stringify(top) === JSON.stringify(runtime)) ok(`the image tree's node_modules holds only the runtime libraries: ${top.join(", ") || "none"}`);
else fail(`the image tree's node_modules holds ${top.join(", ") || "nothing"}, not the runtime libraries ${runtime.join(", ")}`);

// 3. Start it as the image would: ENTRYPOINT + CMD, the ENV lines, scratch DATA_DIR and HOME.
function freePort(port) {
  return new Promise((resolvePromise) => {
    const server = createServer();
    server.once("error", () => resolvePromise(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolvePromise(true)));
  });
}
let port = portArg;
if (!port) for (let p = 13950; p <= 13979 && !port; p += 1) if (await freePort(p)) port = p;
if (!port) { fail("no free port in 13950-13979"); finish(); }

const [program, ...programArgs] = [...entrypoint, ...cmd];
const entry = programArgs[0].startsWith("/") ? join(image, programArgs[0]) : at(programArgs[0]);
const dataDir = join(scratch, "data");
const runEnv = {
  PATH: process.env.PATH,
  ...env,
  PORT: String(port),
  HOST: "127.0.0.1",
  DATA_DIR: dataDir,
  HOME: join(scratch, "home"),
  ORBIT_UPDATE_CHECK: "0"
};
mkdirSync(runEnv.HOME, { recursive: true });
const nodeBin = program === "node" ? process.execPath : program;
console.log(`...  ${nodeBin} ${entry} ${programArgs.slice(1).join(" ")} (cwd ${at(".")}, port ${port}, Node ${process.version})`);
const child = spawn(nodeBin, [entry, ...programArgs.slice(1)], { cwd: at("."), env: runEnv, stdio: ["ignore", "pipe", "pipe"] });
let output = "";
child.stdout.on("data", (chunk) => { output += chunk; });
child.stderr.on("data", (chunk) => { output += chunk; });
console.log(`...  started PID ${child.pid}`);

try {
  const deadline = Date.now() + 15000;
  let health = null;
  while (Date.now() < deadline && child.exitCode === null) {
    try { health = await fetch(`http://127.0.0.1:${port}/api/health`); if (health.ok) break; } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  if (health?.ok) ok(`GET /api/health ${health.status} ${JSON.stringify(await health.json())}`);
  else fail(`server didn't answer /api/health: ${output}`);

  if (health?.ok) {
    const base = `http://127.0.0.1:${port}`;
    const page = await fetch(`${base}/`);
    const html = await page.text();
    if (page.ok && /<html/i.test(html)) ok(`GET / ${page.status}, ${html.length} bytes of HTML`);
    else fail(`GET / ${page.status}`);
    const assets = [...html.matchAll(/(?:src|href)="(?!https?:|\/\/)\/?([^"]+\.(?:js|css))"/g)].map((m) => `/${m[1]}`);
    if (!assets.length) fail("the page names no JS or CSS assets");
    for (const asset of assets.slice(0, 6)) {
      const response = await fetch(base + asset);
      if (response.ok) ok(`GET ${asset} ${response.status}`);
      else fail(`GET ${asset} ${response.status}`);
    }
    const created = await fetch(`${base}/api/cmd`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ command: "boards new Docker Check" }) });
    const createdText = (await created.json()).text;
    if (created.ok) ok(`POST /api/cmd boards new: ${createdText}`);
    else fail(`POST /api/cmd boards new ${created.status}: ${createdText}`);
    const boot = await (await fetch(`${base}/api/bootstrap?board=docker-check`)).json();
    if (boot.boards?.some((b) => b.slug === "docker-check")) ok("GET /api/bootstrap shows the new board");
    else fail("bootstrap doesn't show the new board");
    if (existsSync(join(dataDir, "boards", "docker-check", "board.db"))) ok("the board was written under DATA_DIR");
    else fail("no board database under DATA_DIR");
  }
} finally {
  child.kill("SIGTERM");
  await new Promise((r) => { if (child.exitCode !== null) r(); else child.once("exit", r); setTimeout(r, 3000); });
  console.log(`...  stopped PID ${child.pid} (exit ${child.exitCode ?? child.signalCode})`);
  if (!keep) rmSync(scratch, { recursive: true, force: true });
  else console.log(`...  kept ${scratch}`);
}
finish();

function finish() {
  console.log(failures.length ? `FAILED: ${failures.length} check(s)` : "PASSED");
  process.exit(failures.length ? 1 : 0);
}
