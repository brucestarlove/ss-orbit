// The first load of each edition stays within its budget: the JavaScript a
// page asks for before its board paints (the entry script the page names and
// every chunk it imports statically), gzipped at level 9, counted from the
// build. The landing loads none of the app or the core. A budget is raised
// only on purpose, with its reason in the commit that raises it.
//
//   full edition (`orbit run`, dist/full)      125 KB
//   browser edition (/app/, dist/site/app)    165 KB
//   the landing (/, dist/site)                  0 KB

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { REPO_ROOT } from "../test/support/orbit-under-test.mjs";
import { expect, test } from "./support/fixtures.mjs";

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

test("the landing asks for nothing of the app or the core", { tag: "@site" }, async ({ page, target, site }) => {
  test.skip(target !== "site", "the site edition's landing");
  const asked = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname));
  await page.goto(site.base);
  await page.waitForLoadState("networkidle");
  expect(asked.filter((path) => path.startsWith("/app/") || /\.m?js$/.test(path)), "scripts and the app's files").toEqual([]);
});
