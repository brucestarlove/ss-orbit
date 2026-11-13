#!/usr/bin/env node
// Orbit's bench (scripts/bench/README.md). A black box: it
// runs the `orbit` bin that TEST_ORBIT_CMD names (test/support/orbit-under-test.mjs)
// on synthetic boards of 200 and 1,000 cards and measures what people and
// agents wait for. Every number is the median of repeated runs, with its
// spread (min and max across the runs), so a later build can be judged
// against it.
//
//   node scripts/bench/bench.mjs --out <path>/<name>           writes <name>.json and <name>.md
//   node scripts/bench/bench.mjs --quick                       a smoke run, few repeats
//   node scripts/bench/bench.mjs --only server,cli,mcp,browser,size
//
// Run it on a quiet host, behind waitgate.sh, never beside a Playwright run.
// The browser parts need the web build: Orbit serves dist/full (the tag's build with ORBIT_USE_DIST=1),
// and the site edition is read from TEST_SITE_DIR (default: <orbit package>/dist/site).

import { execFileSync, spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { cpus, hostname, loadavg, totalmem } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { freePortIn, orbitCommand, orbitEnv, orbitPackageRoot, runOrbit, scratch, startOrbit } from "../../test/support/orbit-under-test.mjs";
import { seedCards } from "../../test/contract/seed.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};
const QUICK = flag("quick");
const ONLY = new Set((option("only") || "server,cli,mcp,browser,size").split(","));
const OUT = option("out");
const PORTS = [13790, 13799];
const JSON_HEADERS = { "content-type": "application/json" };
const AGENT = { ...JSON_HEADERS, "x-orbit-actor-type": "agent", "x-orbit-agent-name": "bench" };

// Repeats: rounds of samples. A round's p50 and p95 are its result; the
// report gives the median of the rounds and their spread.
const ROUNDS = QUICK ? 2 : 5;
const SAMPLES = QUICK ? 10 : 40;
const COLD = QUICK ? 4 : 20;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function quantile(values, q) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return NaN;
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  const high = Math.ceil(at);
  return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
}

const round1 = (value) => Math.round(value * 10) / 10;

/** { median, min, max, n } of a list of numbers. */
function spread(values) {
  return { median: round1(quantile(values, 0.5)), min: round1(Math.min(...values)), max: round1(Math.max(...values)), n: values.length };
}

/** Rounds of `samples` timed calls: the median of the rounds' p50 and p95, with their spread. */
async function timed(fn, { rounds = ROUNDS, samples = SAMPLES, warmup = 5 } = {}) {
  for (let i = 0; i < warmup; i += 1) await fn();
  const p50s = [];
  const p95s = [];
  for (let r = 0; r < rounds; r += 1) {
    const times = [];
    for (let i = 0; i < samples; i += 1) {
      const start = performance.now();
      await fn(i);
      times.push(performance.now() - start);
    }
    p50s.push(quantile(times, 0.5));
    p95s.push(quantile(times, 0.95));
  }
  return { unit: "ms", p50: spread(p50s), p95: spread(p95s), rounds, samples };
}

function memoryOf(pid) {
  try {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const kb = (key) => Number((status.match(new RegExp(`^${key}:\\s+(\\d+) kB`, "m")) || [])[1]);
    return { rss_mb: round1(kb("VmRSS") / 1024), peak_rss_mb: round1(kb("VmHWM") / 1024) };
  } catch {
    return null;
  }
}

async function post(base, path, body, headers = JSON_HEADERS) {
  const response = await fetch(`${base}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  const json = await response.json();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(json)}`);
  return json;
}

async function makeBoards(base) {
  const boards = {};
  for (const [slug, count] of [["bench-200", 200], ["bench-1000", 1000]]) {
    const board = await post(base, "/api/boards", { name: `Bench ${count}`, slug });
    await seedCards(base, slug, count);
    boards[slug] = board.id;
  }
  boards["bench-writes"] = (await post(base, "/api/boards", { name: "Bench writes", slug: "bench-writes" })).id;
  return boards;
}

function meta() {
  const root = orbitPackageRoot();
  let commit;
  try {
    commit = execFileSync("git", ["-C", root, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    commit = null;
  }
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const cpu = cpus();
  return {
    taken_at: new Date().toISOString(),
    host: hostname(),
    cpu: `${cpu.length} x ${cpu[0]?.model?.trim()}`,
    memory_gb: round1(totalmem() / 2 ** 30),
    node: process.version,
    orbit_cmd: orbitCommand().join(" "),
    orbit_version: pkg.version,
    orbit_commit: commit,
    quick: QUICK,
    load_before: loadavg().map(round1)
  };
}

// ---------------------------------------------------------------- server

async function server(box, results) {
  const port = await freePortIn(...PORTS);
  const orbit = await startOrbit({ box, port, env: { ORBIT_USE_DIST: "1" } });
  const base = orbit.base;
  try {
    const started = performance.now();
    const boards = await makeBoards(base);
    results.seed_seconds = round1((performance.now() - started) / 1000);
    results.memory_idle = memoryOf(orbit.child.pid);

    for (const slug of ["bench-200", "bench-1000"]) {
      const size = slug.split("-")[1];
      let bytes = 0;
      results[`bootstrap_${size}`] = await timed(async () => {
        const response = await fetch(`${base}/api/bootstrap?board=${slug}`);
        bytes = (await response.arrayBuffer()).byteLength;
      });
      results[`bootstrap_${size}`].bytes = bytes;
      results[`cmd_view_${size}`] = await timed(() => post(base, "/api/cmd", { command: `view ${slug}` }, AGENT));
      results[`cmd_find_${size}`] = await timed(() => post(base, "/api/cmd", { command: `find ${slug === "bench-200" ? "lamp 7" : "lamp 30"}`, board: slug }, AGENT));
    }

    let made = 0;
    results.create_one_after_another = await timed(() => post(base, "/api/tickets", { board: "bench-writes", title: `Sequential ${made++}` }), { samples: QUICK ? 10 : 30, warmup: 3 });
    const burst = [];
    for (let r = 0; r < (QUICK ? 3 : 10); r += 1) {
      const start = performance.now();
      const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => post(base, "/api/tickets", { board: "bench-writes", title: `Burst ${r}-${i}` })));
      burst.push(performance.now() - start);
      if (new Set(answers.map((a) => a.number)).size !== 20) throw new Error("20 creates at once got repeated numbers");
    }
    results.create_20_at_once = { unit: "ms", total: spread(burst) };

    results.write_to_event = await writeToEvent(base, boards["bench-200"]);
    results.memory_after_load = memoryOf(orbit.child.pid);
  } finally {
    await orbit.stop();
  }
}

async function writeToEvent(base, boardId) {
  const controller = new AbortController();
  const response = await fetch(`${base}/api/events/stream?board_id=${boardId}`, { signal: controller.signal });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const waitFor = async (needle) => {
    while (!text.includes(needle)) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("stream ended");
      text += decoder.decode(chunk.value);
    }
    text = text.slice(text.indexOf(needle) + needle.length);
  };
  await waitFor(":ok");
  const times = [];
  for (let i = 0; i < (QUICK ? 5 : 30); i += 1) {
    const title = `Streamed ${i} ${Date.now()}`;
    const start = performance.now();
    await post(base, "/api/tickets", { board: "bench-200", title });
    await waitFor(title);
    times.push(performance.now() - start);
    await sleep(20);
  }
  controller.abort();
  await reader.cancel().catch(() => {});
  return { unit: "ms", latency: spread(times), note: "POST /api/tickets sent until its event arrives on /api/events/stream" };
}

// ---------------------------------------------------------------- cli

async function cli(box, results) {
  const time = async (argv, env) => {
    const times = [];
    for (let i = 0; i < 2; i += 1) await runOrbit(argv, { box, env });
    for (let i = 0; i < COLD; i += 1) {
      const start = performance.now();
      const out = await runOrbit(argv, { box, env });
      times.push(performance.now() - start);
      if (out.code !== 0) throw new Error(`orbit ${argv.join(" ")} exited ${out.code}: ${out.stderr}`);
    }
    return { unit: "ms", wall: spread(times) };
  };
  const agent = { ORBIT_AGENT_NAME: "bench" };
  results.cold_orbit_view_200 = await time(["view", "bench-200"], agent);
  results.cold_orbit_help = await time(["help"], agent);
  results.cold_orbit_version = await time(["-v"], agent);
}

// ---------------------------------------------------------------- mcp

function mcpSession(box) {
  const [bin, ...pre] = orbitCommand();
  const child = spawn(bin, [...pre, "mcp"], { cwd: box.work, env: orbitEnv(box, { ORBIT_AGENT_NAME: "bench" }), stdio: ["pipe", "pipe", "pipe"] });
  let buffer = "";
  const waiting = new Map();
  let id = 0;
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      if (!line.trim()) continue;
      const message = JSON.parse(line);
      waiting.get(message.id)?.(message);
    }
  });
  const request = (method, params) => new Promise((done) => {
    id += 1;
    waiting.set(id, done);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  const close = async () => {
    child.stdin.end();
    if (child.exitCode === null) await new Promise((r) => child.once("exit", r));
  };
  return { child, request, close };
}

async function mcp(box, results) {
  const firstAnswer = [];
  for (let i = 0; i < COLD + 2; i += 1) {
    const start = performance.now();
    const s = mcpSession(box);
    await s.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "bench", version: "1" } });
    const elapsed = performance.now() - start;
    if (i >= 2) firstAnswer.push(elapsed);
    await s.close();
  }
  results.cold_mcp_first_answer = { unit: "ms", wall: spread(firstAnswer), note: "spawn of orbit mcp until its initialize answer" };

  const memory = [];
  const calls = [];
  for (let r = 0; r < (QUICK ? 1 : 3); r += 1) {
    const s = mcpSession(box);
    await s.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "bench", version: "1" } });
    await s.request("tools/list", {});
    for (let i = 0; i < 10; i += 1) {
      const start = performance.now();
      await s.request("tools/call", { name: "orbit_read", arguments: { command: "view bench-200" } });
      calls.push(performance.now() - start);
    }
    for (let i = 1; i <= 5; i += 1) await s.request("tools/call", { name: "orbit_read", arguments: { command: `card bench-200#${i * 20}` } });
    for (let i = 0; i < 3; i += 1) await s.request("tools/call", { name: "orbit_write", arguments: { command: "new \"MCP bench card\"", text: "x" } });
    // Read the board the session wrote to, so the session ends on a read.
    await s.request("tools/call", { name: "orbit_read", arguments: { command: "find MCP bench" } });
    memory.push(memoryOf(s.child.pid));
    await s.close();
  }
  results.mcp_view_200_call = { unit: "ms", latency: spread(calls), note: "orbit_read view on the 200-card board, within a session" };
  results.mcp_memory_after_session = {
    rss_mb: spread(memory.filter(Boolean).map((m) => m.rss_mb)),
    peak_rss_mb: spread(memory.filter(Boolean).map((m) => m.peak_rss_mb)),
    note: "after initialize, tools/list and 19 tool calls"
  };
}

// ---------------------------------------------------------------- browser and size

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain", ".md": "text/markdown", ".ico": "image/x-icon" };

/** The site edition's static files, served as the Worker serves them: / the landing, /app/ the app. */
function serveSite(root, port) {
  const server = createServer((req, res) => {
    let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path === "/app") path = "/app/";
    if (path.endsWith("/")) path += "index.html";
    const file = join(root, path);
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  return new Promise((done) => server.listen(port, "127.0.0.1", () => done(server)));
}

/**
 * JS and CSS a first visit loads before the board is painted, raw and gzipped
 * (zlib level 9), and what it fetches after that (chunks a build loads at
 * idle). A page whose live stream is a fetch is never idle, so "painted" is
 * the `ready` check, or the load event where there is none.
 */
async function firstLoad(browser, url, ready) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const files = [];
  // What the page asked for before the board was painted.
  const asked = new Set();
  let painted = false;
  page.on("request", (request) => {
    if (!painted) asked.add(request.url());
  });
  page.on("response", async (response) => {
    const type = response.request().resourceType();
    if (type !== "script" && type !== "stylesheet") return;
    try {
      const body = await response.body();
      files.push({ type, href: response.url(), url: new URL(response.url()).pathname, raw: body.length, gzip: gzipSync(body, { level: 9 }).length });
    } catch {
      // a redirect or an aborted request has no body
    }
  });
  await page.goto(url, { waitUntil: "load" });
  if (ready) await ready(page);
  painted = true;
  await page.waitForTimeout(4000);
  await context.close();
  const sum = (list, type, key) => list.filter((f) => f.type === type).reduce((total, f) => total + f[key], 0);
  const first = files.filter((f) => asked.has(f.href));
  const later = files.filter((f) => !asked.has(f.href));
  return {
    js_kb: { raw: round1(sum(first, "script", "raw") / 1024), gzip: round1(sum(first, "script", "gzip") / 1024) },
    css_kb: { raw: round1(sum(first, "stylesheet", "raw") / 1024), gzip: round1(sum(first, "stylesheet", "gzip") / 1024) },
    js_after_paint_kb: { raw: round1(sum(later, "script", "raw") / 1024), gzip: round1(sum(later, "script", "gzip") / 1024) },
    files: first.sort((a, b) => a.url.localeCompare(b.url)),
    files_after_paint: later.sort((a, b) => a.url.localeCompare(b.url))
  };
}

// Records, in the page, when a text first appears (after two frames, so it is painted).
const WATCH_TEXT = `
  window.__orbitBench = { seen: {} };
  window.__orbitBenchWatch = (needle) => new Promise((done) => {
    const check = () => document.body && document.body.innerText.includes(needle);
    const finish = () => requestAnimationFrame(() => requestAnimationFrame(() => { window.__orbitBench.seen[needle] = { perf: performance.now(), wall: Date.now() }; done(); }));
    if (check()) return finish();
    const observer = new MutationObserver(() => { if (check()) { observer.disconnect(); finish(); } });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  });
`;

async function browserBench(box, results, chromium) {
  const port = await freePortIn(...PORTS);
  const orbit = await startOrbit({ box, port, env: { ORBIT_USE_DIST: "1" } });
  const browser = await chromium.launch();
  try {
    const last = "Bench card 0200";
    const painted = [];
    const live = [];
    for (let r = 0; r < (QUICK ? 2 : 7); r += 1) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await context.newPage();
      await page.addInitScript(`${WATCH_TEXT}; document.addEventListener("DOMContentLoaded", () => window.__orbitBenchWatch(${JSON.stringify(last)}));`);
      await page.goto(`${orbit.base}/#/b/bench-200`);
      await page.waitForFunction((needle) => window.__orbitBench?.seen[needle], last, { timeout: 30_000 });
      painted.push(await page.evaluate((needle) => window.__orbitBench.seen[needle].perf, last));
      await page.waitForTimeout(500);
      for (let i = 0; i < (QUICK ? 2 : 5); i += 1) {
        const title = `Live ${r}-${i}-${Date.now()}`;
        const watching = page.evaluate((needle) => window.__orbitBenchWatch(needle), title);
        const start = Date.now();
        await post(orbit.base, "/api/tickets", { board: "bench-200", title }, AGENT);
        await watching;
        const seen = await page.evaluate((needle) => window.__orbitBench.seen[needle].wall, title);
        live.push(seen - start);
        await page.waitForTimeout(400);
      }
      await context.close();
    }
    results.web_board_200_painted = { unit: "ms", since_navigation: spread(painted), note: "navigation start until the 200th card's text is in the page, two frames later (Chromium, 1280 wide)" };
    results.web_live_change_shown = { unit: "ms", latency: spread(live), note: "an agent's POST /api/tickets until its title is painted in an open board" };
    results.memory_server_after_browser = memoryOf(orbit.child.pid);
  } finally {
    await browser.close();
    await orbit.stop();
  }
}

async function sizes(box, results, chromium) {
  const browser = await chromium.launch();
  const port = await freePortIn(...PORTS);
  const orbit = await startOrbit({ box, port, env: { ORBIT_USE_DIST: "1" } });
  try {
    results.first_load_full_edition = await firstLoad(browser, `${orbit.base}/#/b/bench-200`, (page) => page.getByText("Bench card 0001").first().waitFor());
  } finally {
    await orbit.stop();
  }
  const siteDir = resolve(process.env.TEST_SITE_DIR || join(orbitPackageRoot(), "dist", "site"));
  if (existsSync(join(siteDir, "app", "index.html"))) {
    const sitePort = await freePortIn(...PORTS);
    const site = await serveSite(siteDir, sitePort);
    try {
      results.first_load_site_landing = await firstLoad(browser, `http://127.0.0.1:${sitePort}/`);
      results.first_load_site_app = await firstLoad(browser, `http://127.0.0.1:${sitePort}/app/`, (page) => page.getByText("Try the preview kanban").first().waitFor());
    } finally {
      site.close();
    }
  } else {
    results.first_load_site = { skipped: `no site build at ${siteDir}` };
  }
  await browser.close();
}

// ---------------------------------------------------------------- report

function markdown(report) {
  const r = report.results;
  const row = (name, value) => `| ${name} | ${value} |`;
  const s = (x) => (x ? `${x.median} (${x.min} to ${x.max})` : "n/a");
  const lines = [
    `# Orbit bench: ${report.meta.label || report.meta.orbit_commit || report.meta.orbit_version}`,
    "",
    `Taken ${report.meta.taken_at} on ${report.meta.host} (${report.meta.cpu}, ${report.meta.memory_gb} GB), Node ${report.meta.node},`,
    `Orbit ${report.meta.orbit_version} at ${report.meta.orbit_commit ?? "(no git)"}, load ${report.meta.load_before.join(" ")} before and ${report.meta.load_after?.join(" ")} after.`,
    `Medians of repeated runs, with the spread (min to max) across runs. Times in ms, memory in MB.`,
    "",
    "| Measure | Median (spread) |",
    "|---|---|"
  ];
  for (const size of ["200", "1000"]) {
    if (r[`bootstrap_${size}`]) {
      lines.push(row(`GET /api/bootstrap, ${size} cards, p50`, s(r[`bootstrap_${size}`].p50)));
      lines.push(row(`GET /api/bootstrap, ${size} cards, p95`, s(r[`bootstrap_${size}`].p95)));
      lines.push(row(`GET /api/bootstrap, ${size} cards, bytes`, r[`bootstrap_${size}`].bytes));
      lines.push(row(`POST /api/cmd view, ${size} cards, p50 / p95`, `${s(r[`cmd_view_${size}`].p50)} / ${s(r[`cmd_view_${size}`].p95)}`));
      lines.push(row(`POST /api/cmd find, ${size} cards, p50 / p95`, `${s(r[`cmd_find_${size}`].p50)} / ${s(r[`cmd_find_${size}`].p95)}`));
    }
  }
  if (r.create_one_after_another) lines.push(row("Create a card, one after another, p50 / p95", `${s(r.create_one_after_another.p50)} / ${s(r.create_one_after_another.p95)}`));
  if (r.create_20_at_once) lines.push(row("Create 20 cards at once, total", s(r.create_20_at_once.total)));
  if (r.write_to_event) lines.push(row("A write until its event on the stream", s(r.write_to_event.latency)));
  if (r.memory_idle) lines.push(row("orbit run memory: seeded, idle / after the load", `${r.memory_idle.rss_mb} / ${r.memory_after_load?.rss_mb} (peak ${r.memory_after_load?.peak_rss_mb})`));
  if (r.cold_orbit_view_200) lines.push(row("Cold start: orbit view (200 cards)", s(r.cold_orbit_view_200.wall)));
  if (r.cold_orbit_help) lines.push(row("Cold start: orbit help", s(r.cold_orbit_help.wall)));
  if (r.cold_orbit_version) lines.push(row("Cold start: orbit -v", s(r.cold_orbit_version.wall)));
  if (r.cold_mcp_first_answer) lines.push(row("Cold start: orbit mcp to its first answer", s(r.cold_mcp_first_answer.wall)));
  if (r.mcp_view_200_call) lines.push(row("MCP orbit_read view (200 cards), in a session", s(r.mcp_view_200_call.latency)));
  if (r.mcp_memory_after_session) lines.push(row("orbit mcp memory after a short session (RSS / peak)", `${s(r.mcp_memory_after_session.rss_mb)} / ${s(r.mcp_memory_after_session.peak_rss_mb)}`));
  if (r.web_board_200_painted) lines.push(row("Chromium: 200-card board painted", s(r.web_board_200_painted.since_navigation)));
  if (r.web_live_change_shown) lines.push(row("Chromium: a live change shown", s(r.web_live_change_shown.latency)));
  for (const [key, label] of [["first_load_full_edition", "full edition (orbit run)"], ["first_load_site_landing", "site edition, landing /"], ["first_load_site_app", "site edition, /app/"]]) {
    if (r[key]?.js_kb) lines.push(row(`First-load JS, ${label}, KB raw / gzip`, `${r[key].js_kb.raw} / ${r[key].js_kb.gzip} (CSS ${r[key].css_kb.raw} / ${r[key].css_kb.gzip})${r[key].js_after_paint_kb?.raw ? `; after the paint ${r[key].js_after_paint_kb.raw} / ${r[key].js_after_paint_kb.gzip}` : ""}`));
  }
  lines.push("", "Raw numbers, rounds and notes: the JSON file beside this one.", "");
  return lines.join("\n");
}

const report = { meta: { ...meta(), label: option("label") }, results: {} };
const box = scratch("bench");
try {
  let chromium;
  if (ONLY.has("browser") || ONLY.has("size")) ({ chromium } = await import("@playwright/test"));
  if (ONLY.has("server")) await server(box, report.results);
  else {
    // The other parts read the boards the server part would have made.
    const port = await freePortIn(...PORTS);
    const orbit = await startOrbit({ box, port });
    await makeBoards(orbit.base);
    await orbit.stop();
  }
  if (ONLY.has("cli")) await cli(box, report.results);
  if (ONLY.has("mcp")) await mcp(box, report.results);
  if (ONLY.has("browser")) await browserBench(box, report.results, chromium);
  if (ONLY.has("size")) await sizes(box, report.results, chromium);
} finally {
  box.remove();
}
report.meta.load_after = loadavg().map(round1);

if (OUT) {
  mkdirSync(dirname(resolve(OUT)), { recursive: true });
  writeFileSync(`${OUT}.json`, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(`${OUT}.md`, markdown(report));
  console.log(`Wrote ${OUT}.json and ${OUT}.md`);
}
console.log(markdown(report));
