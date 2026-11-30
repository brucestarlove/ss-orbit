// The first load of each edition stays within its budget: the JavaScript a
// page asks for before its board paints (the entry script the page names and
// every chunk it imports statically), gzipped at level 9, counted from the
// build. The landing loads none of the app or the core. A budget is raised
// only on purpose, with its reason in the commit that raises it.
//
//   full edition (`orbit run`, dist/full)      125 KB
//   browser edition (/app/, dist/site/app)    165 KB
//   the landing (/, dist/site)                  0 KB

import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { REPO_ROOT } from "../test/support/orbit-under-test.mjs";
import { expect, fresh, test } from "./support/fixtures.mjs";

const BUDGETS_KB = { full: 125, app: 165 };

/** Static imports and re-exports of a minified module: `import"./x.js"`, `import{a}from"./x.js"`, `export{a}from"./x.js"`. */
const STATIC = /(?:^|[;\s}])(?:import|export)\s*(?:[\w$*{}\s,]+?\s*from\s*)?["'](\.\.?\/[^"']+\.js)["']/g;

/** The entry script `index.html` names and every module it imports statically, transitively. */
function firstLoad(pageDir) {
  const html = readFileSync(join(pageDir, "index.html"), "utf8");
  // ./js/... in the full edition; /app/js/... where the site serves the browser edition.
  const entry = html.match(/<script type="module" crossorigin src="(?:\.|\/app)\/(js\/[^"]+\.js)"><\/script>/);
  if (!entry) throw new Error(`${pageDir}/index.html names no app script`);
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = readFileSync(file, "utf8");
    for (const [, path] of code.matchAll(STATIC)) visit(resolve(dirname(file), path));
  };
  visit(join(pageDir, entry[1]));
  return [...seen];
}

const gzippedKb = (files) => files.reduce((sum, file) => sum + gzipSync(readFileSync(file), { level: 9 }).length, 0) / 1024;

test.describe("the first load", () => {
  test.skip(({ target, browserName }) => target !== "full" || browserName !== "chromium", "counted from the build, once");

  for (const [name, dir] of [["full", join(REPO_ROOT, "dist", "full")], ["app", join(REPO_ROOT, "dist", "site", "app")]]) {
    test(`of the ${name === "full" ? "full edition" : "browser edition"} is within ${BUDGETS_KB[name]} KB of JavaScript gzipped`, () => {
      const files = firstLoad(dir);
      const kb = gzippedKb(files);
      test.info().annotations.push({ type: "first load", description: `${kb.toFixed(1)} KB gzipped in ${files.length} files` });
      expect(files.length, "the entry and the chunks it imports").toBeGreaterThan(1);
      expect(kb, `${files.length} files`).toBeLessThanOrEqual(BUDGETS_KB[name]);
    });
  }

  test("of the landing is no JavaScript of the app or the core", () => {
    const html = readFileSync(join(REPO_ROOT, "dist", "site", "index.html"), "utf8");
    expect(html).not.toMatch(/<script[^>]+type="module"/);
    expect(html).not.toMatch(/src="[^"]*(?:app\/)?js\//);
  });
});

/** Every script the page can load: the app's own files in js/, the warm-up's list and all. */
const scriptsOf = (pageDir) => readdirSync(join(pageDir, "js")).filter((name) => name.endsWith(".js") && !name.startsWith("warm."));

/** The chunks the build's warm-up fetches once the board is up (the list inside the script index.html names). */
function warmList(pageDir) {
  const html = readFileSync(join(pageDir, "index.html"), "utf8");
  const warm = html.match(/<script type="module" src="(?:\.|\/app)\/js\/(warm\.[^"]+\.js)"><\/script>/);
  if (!warm) throw new Error(`${pageDir}/index.html names no warm-up script`);
  const list = readFileSync(join(pageDir, "js", warm[1]), "utf8").match(/const chunks = (\[[^\]]*\]);/);
  if (!list) throw new Error("the warm-up script has no chunk list");
  return new Set(JSON.parse(list[1]));
}

/**
 * Where a piece of code lives in a build, found by a string only it holds: the files with it, which of those
 * the first load pulls in, and which the warm-up doesn't fetch. A mark that matches no file is the test's own
 * fault (the code moved or was renamed), and fails loudly.
 */
function whereIs(pageDir, mark) {
  const first = new Set(firstLoad(pageDir).map((file) => basename(file)));
  const homes = scriptsOf(pageDir).filter((name) => readFileSync(join(pageDir, "js", name), "utf8").includes(mark));
  const warmed = warmList(pageDir);
  return { homes, inFirstLoad: homes.filter((name) => first.has(name)), unwarmed: homes.filter((name) => !warmed.has(name)) };
}

const BUILDS = { full: join(REPO_ROOT, "dist", "full"), app: join(REPO_ROOT, "dist", "site", "app") };
// Strings only one piece of code holds, so a minified build still shows where it went.
const MARKS = {
  glow: "#drawer .comment[data-comment-id]",
  sessions: "since takes a time like 30m or 2h, up to 24h",
  bellPanel: "bell-line-body",
  bellButton: "bell-badge"
};

test.describe("on-demand code", () => {
  test.skip(({ target, browserName }) => target !== "full" || browserName !== "chromium", "counted from the build, once");

  for (const [name, dir] of Object.entries(BUILDS)) {
    const edition = name === "full" ? "full edition" : "browser edition";

    test(`the glow's code stays out of the ${edition}'s first load and is in its warm-up list`, () => {
      const found = whereIs(dir, MARKS.glow);
      expect(found.homes.length, "the glow's code is in the build").toBeGreaterThan(0);
      expect(found.inFirstLoad, "the first load").toEqual([]);
      expect(found.unwarmed, "chunks the warm-up leaves out").toEqual([]);
    });

    test(`the brand marks' set stays out of the ${edition}'s first load and is in its warm-up list`, async () => {
      // The first mark's path in the set Starscape's apps share, read from the package as the build did.
      const { github } = await import("@starlove/ui/brands-data");
      const found = whereIs(dir, github.path.slice(0, 40));
      expect(found.homes.length, "the set is in the build").toBeGreaterThan(0);
      expect(found.inFirstLoad, "the first load").toEqual([]);
      expect(found.unwarmed, "chunks the warm-up leaves out").toEqual([]);
    });
  }

  test("agents' sessions load on first use: the in-page client's code is out of the first load and in the warm-up list", () => {
    const found = whereIs(BUILDS.app, MARKS.sessions);
    expect(found.homes.length, "the sessions code is in the browser edition").toBeGreaterThan(0);
    expect(found.inFirstLoad, "the first load").toEqual([]);
    expect(found.unwarmed, "chunks the warm-up leaves out, so offline would miss them").toEqual([]);
    // The full edition asks its server, so nothing of it is there to load.
    expect(whereIs(BUILDS.full, MARKS.sessions).homes, "the full edition's build").toEqual([]);
  });

  test("the bell is on demand in the full edition and absent from the browser edition's build", () => {
    for (const mark of [MARKS.bellButton, MARKS.bellPanel]) {
      const full = whereIs(BUILDS.full, mark);
      expect(full.homes.length, `${mark} is in the full edition`).toBeGreaterThan(0);
      expect(full.inFirstLoad, `${mark} stays out of its first load`).toEqual([]);
      expect(whereIs(BUILDS.app, mark).homes, `${mark} in the browser edition's build`).toEqual([]);
    }
    // The button's own place-holder and every bell class: nothing of the bell, in any script or the page.
    const site = BUILDS.app;
    const all = [...scriptsOf(site).map((name) => join(site, "js", name)), join(site, "index.html")];
    expect(all.filter((file) => /bell-(?:slot|btn|panel|badge|line)/.test(readFileSync(file, "utf8"))).map((file) => basename(file))).toEqual([]);
  });
});

test("the landing asks for nothing of the app or the core", { tag: "@site" }, async ({ page, target, site }) => {
  test.skip(target !== "site", "the site edition's landing");
  const asked = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname));
  await page.goto(site.base);
  await page.waitForLoadState("networkidle");
  expect(asked.filter((path) => path.startsWith("/app/") || /\.m?js$/.test(path)), "scripts and the app's files").toEqual([]);
});

test("the brand marks' set loads only when a board has a link that isn't Nebula's, and nothing leaves Orbit for it", async ({ page, target, orbit }) => {
  test.skip(target !== "full", "counted on the full edition, where the warm-up is held back below");
  const { github } = await import("@starlove/ui/brands-data");
  const chunk = whereIs(BUILDS.full, github.path.slice(0, 40)).homes[0];
  expect(chunk, "the set's chunk in the build").toBeTruthy();
  // The build's idle warm-up fetches every chunk; held back, what is left is the app asking for the set itself.
  await page.route("**/js/warm.*.js", (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
  const asked = [];
  page.on("request", (request) => asked.push(request.url()));

  const plain = await orbit.board("Garden rota");
  const marked = await orbit.board("Garden links");
  await orbit.patch(`/api/boards/${marked.id}`, {
    links: [
      { id: "src", name: "Source", url: "https://github.com/example-org/garden" },
      { id: "odd", name: "Elsewhere", url: "https://garden.example/notes" }
    ]
  });
  const links = page.getByRole("dialog", { name: "Quick menu" }).locator('[data-k="list-links"]');
  const logo = page.getByRole("button", { name: "Quick menu", exact: true });
  const askedFor = () => asked.filter((url) => new URL(url).pathname.endsWith(`/${chunk}`)).length;

  // A board with only Nebula's link: the menu shows it, and the set is never asked for.
  await fresh(page, orbit.boardUrl(plain.slug));
  await logo.click();
  await expect(links.locator('[data-act="open-link"]'), "the board's one link").toHaveCount(1);
  await expect(links.locator('[data-act="open-link"]')).not.toHaveAttribute("data-brand", /.+/);
  expect(askedFor(), "the set asked for on a board with only Nebula's link").toBe(0);

  // A board with a link to a known site: the set arrives from Orbit's own address and the site's mark shows.
  await fresh(page, orbit.boardUrl(marked.slug));
  await logo.click();
  await expect(links.locator('[data-fk="link-src"]'), "the known site wears its mark").toHaveAttribute("data-brand", "github");
  await expect(links.locator('[data-fk="link-odd"]'), "an unknown site keeps its planet").not.toHaveAttribute("data-brand", /.+/);
  expect(askedFor(), "the set asked for once a link needs it").toBeGreaterThan(0);
  const away = asked.filter((url) => !url.startsWith("data:") && !url.startsWith("blob:") && new URL(url).origin !== new URL(orbit.base).origin);
  expect(away, "requests to any other address").toEqual([]);
});
