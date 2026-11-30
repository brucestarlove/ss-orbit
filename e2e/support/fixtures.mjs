// What every spec shares: the Orbit (or site) under test, and the few ways of
// driving the app that the engines need. Nothing here imports Orbit's source:
// Orbit runs as a program (test/support/orbit-under-test.mjs) and the app is
// reached through the browser.

import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { test as base, expect } from "@playwright/test";
import { REPO_ROOT, freePortIn, runOrbit, scratch, startOrbit } from "../../test/support/orbit-under-test.mjs";
import { builtFiles, cloudflareHeaders, headersFor as workerHeaders } from "../../scripts/cloudflare-assets.mjs";

export { expect };

// The port range Orbits under test listen on. Parallel lanes in their own worktrees each set their
// own (ORBIT_E2E_PORTS=4360-4369) so two suites never meet on one port.
const PORTS = (() => {
  const m = /^(\d+)-(\d+)$/.exec(process.env.ORBIT_E2E_PORTS ?? "");
  return m && Number(m[1]) <= Number(m[2]) ? [Number(m[1]), Number(m[2])] : [4350, 4359];
})();

/** This worker's share of the port range, so parallel workers never race for a port. */
function portSlice(info) {
  const workers = Math.max(1, info.config.workers);
  const size = Math.max(1, Math.floor((PORTS[1] - PORTS[0] + 1) / workers));
  const from = PORTS[0] + ((info.parallelIndex * size) % (PORTS[1] - PORTS[0] + 1));
  return [from, Math.min(PORTS[1], from + size - 1)];
}

/** A person, the default actor; an agent writes with its name in the headers. */
function headersFor(agent) {
  const headers = { "content-type": "application/json" };
  if (agent) Object.assign(headers, { "x-orbit-actor-type": "agent", "x-orbit-agent-name": agent });
  return headers;
}

function orbitHandle(started, box, env) {
  const request = async (method, path, body, agent) => {
    const response = await fetch(`${started.base}${path}`, {
      method,
      headers: headersFor(agent),
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    const json = text ? JSON.parse(text) : null;
    if (!response.ok || json?.ok === false) throw new Error(`${method} ${path}: ${response.status} ${text}`);
    return json;
  };
  return {
    base: started.base,
    box,
    get: (path) => request("GET", path),
    post: (path, body, agent) => request("POST", path, body, agent),
    patch: (path, body) => request("PATCH", path, body),
    /** One line of the command language through POST /api/cmd. */
    cmd: (command, { text, board, agent } = {}) =>
      request("POST", "/api/cmd", { command, ...(text === undefined ? {} : { text }), ...(board ? { board } : {}), ...(agent ? { transport: "mcp" } : {}) }, agent),
    /** A board made through the API: { id, slug, name, todo } (todo is the Todo lane's id). */
    async board(name, extra = {}) {
      const made = await request("POST", "/api/boards", { name, ...extra });
      const board = made.board || made;
      const boot = await request("GET", `/api/bootstrap?board=${encodeURIComponent(board.slug)}`);
      const lane = (laneName) => boot.states.find((s) => s.name === laneName)?.id;
      return { id: board.id, slug: board.slug, name: board.name, lanes: boot.states, todo: lane("Todo"), lane };
    },
    card: (board, fields) => request("POST", "/api/tickets", { board_id: board.id, state_id: board.todo, ...fields }),
    notes: (board, text) => request("PATCH", `/api/boards/${encodeURIComponent(board.id)}`, { project_notes: text }),
    /** The `orbit` bin on the same data folder: another process writing the boards. */
    async cli(args, { agent } = {}) {
      const run = await runOrbit(args, { box, env: { ...env, ...(agent ? { ORBIT_AGENT_NAME: agent } : {}) } });
      if (run.code !== 0) throw new Error(`orbit ${args.join(" ")}: ${run.stdout}${run.stderr}`);
      return run.stdout;
    },
    boardUrl: (slug, rest = "") => `${started.base}/#/b/${encodeURIComponent(slug)}${rest}`,
    output: started.output
  };
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".map": "application/json",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8"
};

/** dist/site served as serve-site.mjs and the deploy serve it: the landing at /, the app at /app/, with the Worker's headers (vercel.json through scripts/cloudflare-assets.mjs). */
function serveSite(root, port) {
  const rules = cloudflareHeaders(JSON.parse(readFileSync(join(REPO_ROOT, "vercel.json"), "utf8")), builtFiles(root), (path) => readFileSync(join(root, path), "utf8"));
  const server = createServer((req, res) => {
    const asked = new URL(req.url, "http://x").pathname;
    for (const [name, value] of Object.entries(workerHeaders(rules, asked))) res.setHeader(name, value);
    let pathname = decodeURIComponent(asked);
    if (["/install", "/install/", "/support", "/support/"].includes(pathname)) pathname = "/index.html";
    if (pathname === "/app" || pathname === "/app/") pathname = "/app/index.html";
    if (pathname.endsWith("/")) pathname += "index.html";
    const file = join(root, pathname);
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
      return;
    }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", () => done(server));
  });
}

export const test = base.extend({
  /** "full" or "site", set per project. */
  target: ["full", { option: true, scope: "worker" }],

  /**
   * Starts an Orbit on a fresh scratch folder; each is stopped and removed
   * after the test. `env: { DATA_DIR: "" }` gives the newcomer's default data
   * folder (~/.starscape/orbit in the scratch HOME).
   */
  launchOrbit: async ({}, use, testInfo) => {
    const running = [];
    const [from, to] = portSlice(testInfo);
    await use(async ({ env = {} } = {}) => {
      const box = scratch("e2e");
      const port = await freePortIn(from, to);
      try {
        // v2 always serves dist/full; the tag's build (the baseline) needs ORBIT_USE_DIST to.
        const started = await startOrbit({ box, port, env: { ORBIT_USE_DIST: "1", ...env } });
        running.push({ started, box });
        return orbitHandle(started, box, env);
      } catch (error) {
        box.remove();
        throw error;
      }
    });
    for (const { started, box } of running) {
      await started.stop();
      box.remove();
    }
  },

  /** One Orbit for the test, started only when a test asks for it. */
  orbit: async ({ launchOrbit }, use) => {
    await use(await launchOrbit());
  },

  /** The site edition, served for the whole worker on the site target and for the renders (else null). */
  site: [async ({ target }, use, workerInfo) => {
    if (target !== "site" && workerInfo.project.name !== "renders") {
      await use(null);
      return;
    }
    const root = resolve(process.env.TEST_SITE_DIR || join(REPO_ROOT, "dist", "site"));
    if (!existsSync(join(root, "app", "index.html"))) throw new Error(`No site build in ${root}: run node build.mjs --edition=preview && node build.mjs --edition=site`);
    const [from, to] = portSlice(workerInfo);
    // The last port of the slice, so a test's Orbits take the first ones.
    const port = await freePortIn(to, to).catch(() => freePortIn(from, to));
    const server = await serveSite(root, port);
    await use({ base: `http://127.0.0.1:${port}`, app: `http://127.0.0.1:${port}/app/` });
    await new Promise((done) => server.close(done));
  }, { scope: "worker" }],

  /**
   * With E2E_CONSOLE set to a folder, every console warning and error and every
   * page error of every test is written there (one JSON line each, a file per
   * project), so a run shows whether the console stayed clean on every screen.
   */
  consoleLog: [async ({ context }, use, testInfo) => {
    const dir = process.env.E2E_CONSOLE;
    if (!dir) return use();
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${testInfo.project.name}.jsonl`);
    const write = (kind, text, url) => appendFileSync(file, `${JSON.stringify({ test: testInfo.titlePath.join(" > "), kind, text, url })}\n`);
    const watch = (page) => {
      page.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") write(message.type(), message.text(), message.location().url);
      });
      page.on("pageerror", (error) => write("pageerror", String(error), page.url()));
    };
    context.pages().forEach(watch);
    context.on("page", watch);
    await use();
  }, { auto: true }],

  /** Page errors collected for the test; each spec asserts there are none. */
  pageErrors: async ({ page }, use) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await use(errors);
  }
});

/** The theme a person chose, saved where Orbit (ss-ui 3.4) keeps it, before any script runs. */
export async function chooseTheme(context, theme) {
  await context.addInitScript((t) => {
    try { localStorage.setItem("starscape-theme", t); } catch { /* about:blank has no storage */ }
  }, theme);
}

/** A fresh load: going to the same URL again would only be a hash change. */
export async function fresh(page, url) {
  await page.goto("about:blank");
  await page.goto(url);
  await ready(page);
}

/** The page is the site edition's browser edition (/app/), not `orbit run`. */
export function inBrowserEdition(page) {
  return new URL(page.url()).pathname.startsWith("/app");
}

/** The boot splash is gone, and the site edition's welcome is dismissed. */
export async function ready(page) {
  await expect(page.getByRole("status").filter({ hasText: "Loading Orbit" })).toHaveCount(0, { timeout: 15_000 });
  // The browser edition greets every load with a dialog.
  if (inBrowserEdition(page)) {
    const welcome = page.getByRole("dialog", { name: "Try Orbit in your browser" });
    // It opens with focus on Get started; Enter, since WebKit can wait forever for it to hold still.
    await activate(welcome.getByRole("button", { name: "Get started" }));
    await expect(welcome).toBeHidden();
  }
}

/**
 * Press a control from the keyboard: focus, then Enter. It proves keyboard
 * access, and Playwright's WebKit stalls on clicks inside the card drawer.
 */
export async function activate(locator) {
  await locator.focus();
  await locator.page().keyboard.press("Enter");
}

/**
 * Run a step that saves, then wait for the live update it causes (a bootstrap
 * read 300 ms later and a redraw that replaces the controls) before going on.
 */
export async function afterSave(page, step) {
  if (inBrowserEdition(page)) {
    // The API answers in the page, so there is no response to wait for: the save's live update
    // reads the board 300 ms after its event and redraws.
    await step();
    await page.waitForTimeout(800);
    return;
  }
  const live = page.waitForResponse((r) => r.url().includes("/api/bootstrap"), { timeout: 4000 }).catch(() => {});
  await step();
  await live;
  await page.waitForTimeout(200);
}

/** A card on the board, by its title. */
export function boardCard(page, title) {
  return page.getByRole("main").getByRole("article").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
}

/**
 * Help or Settings in the topbar, by name. Help is its question mark alone at
 * every width and Settings loses its word on a phone; both keep their names.
 */
export function topbarButton(page, name) {
  return page.getByRole("banner").getByRole("button", { name, exact: true });
}

/** The card drawer (Orbit calls it the panel; Settings opens in it too). */
export function drawer(page) {
  return page.getByRole("complementary", { name: "Panel" });
}

/** A rectangle fits between the viewport's left and right edges. */
export async function fitsWidth(page, locator) {
  const box = await locator.boundingBox();
  const width = page.viewportSize().width;
  return { ok: Boolean(box) && box.x >= -0.5 && box.x + box.width <= width + 0.5, box, width };
}

/** Press, move and let go with the mouse, then give outside-click handlers a moment. */
export async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(300);
}
