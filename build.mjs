#!/usr/bin/env node
// The web app's build, in three outputs from one source (web/):
//
//   --edition=full     dist/full: what `orbit run` serves and npm ships (the
//                      app over HTTP);
//   --edition=preview  dist/preview: the browser edition (Orbit's core in the
//                      page, over IndexedDB);
//   --edition=site     dist/site: the landing at / and dist/preview at /app/,
//                      the layout the site deploys (run preview first).
//
// Vite builds the React app (vite.config.ts); public/styles.css is bundled
// here with esbuild, as before, and the page links it by its hash.

import { bundleCss } from "./scripts/css-bundle.mjs";
import { policyForPage } from "./scripts/page-policy.mjs";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "..");
const PUBLIC_DIR = join(ROOT, "public");
const DIST_DIR = join(ROOT, "dist");

function parseArgs(argv) {
  const args = { edition: "full" };
  for (const a of argv.slice(2)) {
    if (a.startsWith("--edition=")) args.edition = a.slice("--edition=".length);
  }
  if (!["full", "preview", "site"].includes(args.edition)) {
    throw new Error(`--edition must be "full", "preview", or "site" (got "${args.edition}")`);
  }
  return args;
}

// "site" output combines the marketing landing at / with the preview app
// at /app/: the layout orbit.starscape.app serves (its Cloudflare Worker,
// wrangler.jsonc).
function assembleSite() {
  const previewDir = join(DIST_DIR, "preview");
  const siteDir = join(DIST_DIR, "site");
  if (!existsSync(previewDir)) {
    throw new Error("dist/preview missing — run `npm run build:preview` first");
  }
  rmSync(siteDir, { recursive: true, force: true });
  mkdirSync(siteDir, { recursive: true });

  // Marketing assets live at the repo root (the landing page references
  // public/orbits-logo.png etc., which we mirror under public/ at the site
  // root so existing href values keep resolving).
  const marketingHtml = readFileSync(join(ROOT, "index.html"), "utf8")
    .replace(/href="public\/index\.html"/g, 'href="/app/"');
  writeFileSync(join(siteDir, "index.html"), marketingHtml);
  writeFileSync(join(siteDir, "install.html"), marketingHtml);
  writeFileSync(join(siteDir, "support.html"), marketingHtml);
  for (const file of ["README.md", "llms.txt"]) {
    cpSync(join(ROOT, file), join(siteDir, file));
  }
  // Agents without MCP read the same guide the orbit_guide tool serves.
  cpSync(join(ROOT, "docs", "AGENT_GUIDE.md"), join(siteDir, "guide.md"));

  for (const file of ["apple-touch-icon.png", "favicon-32x32.png", "orbits-favicon.png"]) {
    const src = join(ROOT, file);
    if (existsSync(src)) cpSync(src, join(siteDir, file));
  }
  const faviconSrc = join(ROOT, "favicon-32x32.png");
  if (existsSync(faviconSrc)) cpSync(faviconSrc, join(siteDir, "favicon.ico"));

  // Marketing references public/orbits-logo.png etc. — mirror the public/
  // image set at the site root so we don't have to rewrite every img src.
  mkdirSync(join(siteDir, "public"), { recursive: true });
  for (const entry of readdirSync(join(ROOT, "public"))) {
    if (!entry.endsWith(".png")) continue;
    cpSync(join(ROOT, "public", entry), join(siteDir, "public", entry));
  }
  const cursorsSrc = join(ROOT, "public", "cursors");
  if (existsSync(cursorsSrc)) {
    cpSync(cursorsSrc, join(siteDir, "public", "cursors"), { recursive: true });
  }
  // The landing's faces, Starscape's pairing: Mona Sans (the app's default) for text, Newsreader
  // for headings, and JetBrains Mono's small subset for commands, each beside its licence.
  cpSync(join(ROOT, "public", "fonts", "Mona_Sans"), join(siteDir, "public", "fonts", "Mona_Sans"), { recursive: true });
  cpSync(join(ROOT, "public", "fonts", "Newsreader"), join(siteDir, "public", "fonts", "Newsreader"), { recursive: true });
  mkdirSync(join(siteDir, "public", "fonts", "JetBrains_Mono"), { recursive: true });
  for (const file of ["JetBrainsMono-subset.woff2", "OFL.txt"]) {
    cpSync(join(ROOT, "public", "fonts", "JetBrains_Mono", file), join(siteDir, "public", "fonts", "JetBrains_Mono", file));
  }

  // Preview app at /app/.
  cpSync(previewDir, join(siteDir, "app"), { recursive: true });
  const appIndexPath = join(siteDir, "app", "index.html");
  let appHtml = readFileSync(appIndexPath, "utf8");
  appHtml = appHtml
    .replace(/href="(?:\.\/|\/)(apple-touch-icon\.png|favicon-32x32\.png)"/g, 'href="/app/$1"')
    .replace(/href="(styles\.[^"]+\.css)"/g, 'href="/app/$1"')
    .replace(/src="(?:\.\/|\/)([^"]+\.png)"/g, 'src="/app/$1"')
    .replace(/src="(js\/[^"]+\.js)"/g, 'src="/app/$1"')
    .replace(/(src|href)="\.\/([^"]+)"/g, '$1="/app/$2"');
  writeFileSync(appIndexPath, appHtml);

  console.log(`✓ site → ${siteDir}`);
  console.log(`  /         marketing landing`);
  console.log(`  /app/     preview kanban (IndexedDB)`);
  return;
}

function hashContent(buffer) {
  return createHash("sha256").update(buffer).digest("hex").slice(0, 8);
}

// The app (web/), built by Vite (vite.config.ts) for one edition. The
// page links styles.css bundled as before, and the app's on-demand chunks are
// fetched once the board is up (the warm-up below), so the browser edition
// works offline after it loads.
async function buildEdition(edition) {
  const outDir = join(DIST_DIR, edition);
  process.env.ORBIT_EDITION = edition;
  const { build: viteBuild } = await import("vite");
  await viteBuild({ configFile: join(ROOT, "vite.config.ts"), logLevel: "warn" });

  const cssBundle = await bundleCss({ entryPoint: join(PUBLIC_DIR, "styles.css"), outfile: join(outDir, "styles.css"), minify: true });
  const cssBuf = cssBundle.cssFile.contents;
  const cssName = `styles.${hashContent(cssBuf)}.css`;
  writeFileSync(join(outDir, cssName), cssBuf);

  for (const entry of readdirSync(PUBLIC_DIR)) {
    if (entry === "styles.css" || entry === "vendor") continue;
    cpSync(join(PUBLIC_DIR, entry), join(outDir, entry), { recursive: true });
  }

  let html = readFileSync(join(outDir, "index.html"), "utf8");
  html = html.replace('href="./styles.css"', `href="./${cssName}"`);
  if (!html.includes(cssName)) throw new Error("index.html: could not link the stylesheet");
  html = html.replace(/<(script|link|img)\s+/g, "<$1 ");
  for (const [, path] of html.matchAll(/<script src="\.\/(vendor\/[^"]+\.js)"><\/script>/g)) {
    mkdirSync(dirname(join(outDir, path)), { recursive: true });
    cpSync(realpathSync(join(PUBLIC_DIR, path)), join(outDir, path));
  }
  if (!existsSync(join(outDir, "vendor"))) throw new Error("index.html: theme-init.js was not copied");
  const entry = html.match(/<script type="module" crossorigin src="\.\/js\/([^"]+\.js)"><\/script>/);
  if (!entry) throw new Error("index.html: no app script");
  // The first load: the entry and every chunk it imports, transitively (Vite's manifest).
  const manifestPath = join(outDir, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  rmSync(manifestPath);
  const firstLoad = new Set();
  const take = (key) => {
    const item = manifest[key];
    if (!item || firstLoad.has(item.file.replace(/^js\//, ""))) return;
    firstLoad.add(item.file.replace(/^js\//, ""));
    for (const next of item.imports ?? []) take(next);
  };
  take(Object.keys(manifest).find((key) => manifest[key].isEntry));
  if (!firstLoad.has(entry[1])) throw new Error("index.html's script isn't the manifest's entry");
  const jsDir = join(outDir, "js");
  const chunks = readdirSync(jsDir).filter((name) => name.endsWith(".js"));
  const later = chunks.filter((name) => !firstLoad.has(name));
  if (later.length) {
    const warm = `// Loads the app's on-demand chunks once the page is idle, so it keeps working
// offline and a first open doesn't wait. import() keeps each module in the page's
// module map, where the app's own import() of it finds it (WebKit warns about a
// modulepreload hint the page doesn't use within seconds).
const chunks = ${JSON.stringify(later)};
let fetched = false;
const fetchAll = () => {
  if (fetched) return;
  fetched = true;
  for (const chunk of chunks) import(new URL(chunk, import.meta.url).href).catch(() => {});
};
const whenIdle = () => ("requestIdleCallback" in window ? requestIdleCallback(fetchAll, { timeout: 3000 }) : setTimeout(fetchAll, 500));
document.addEventListener("orbit:ready", whenIdle, { once: true });
// A board that never comes up (an error, a slow disk) still gets its chunks.
addEventListener("load", () => setTimeout(whenIdle, 10000));
`;
    const warmName = `warm.${hashContent(Buffer.from(warm))}.js`;
    writeFileSync(join(jsDir, warmName), warm);
    html = html.replace(entry[0], `${entry[0]}\n        <script type="module" src="./js/${warmName}"></script>`);
  }
  writeFileSync(join(outDir, "index.html"), html);
  // The page's script policy, its inline scripts allowed by hash; the server sends it with every page.
  writeFileSync(join(outDir, "csp.txt"), `${policyForPage(html)}\n`);

  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  writeFileSync(join(outDir, "version.json"), JSON.stringify({ name: pkg.name, version: pkg.version, edition, builtAt: new Date().toISOString() }, null, 2) + "\n");
  const kb = (names) => (names.reduce((sum, name) => sum + statSync(join(jsDir, name)).size, 0) / 1024).toFixed(1);
  console.log(`✓ ${edition} build → ${outDir}`);
  console.log(`  js:  ${entry[1]} and ${firstLoad.size - 1} chunks it imports (${kb([...firstLoad])} KB min); ${later.length} loaded when used (${kb(later)} KB)`);
  console.log(`  css: ${cssName} (${(cssBuf.length / 1024).toFixed(1)} KB)`);
}

async function run() {
  const { edition } = parseArgs(process.argv);
  if (edition === "site") return assembleSite();
  return buildEdition(edition);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
