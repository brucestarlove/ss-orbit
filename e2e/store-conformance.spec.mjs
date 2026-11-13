// The IndexedDB adapter in real browsers: the storage port's conformance
// suite on Chromium's and WebKit's own IndexedDB, Web Locks and
// BroadcastChannel (fake-indexeddb can't show a transaction committing early,
// and an in-page lock isn't a Web Lock), then two tabs on one database:
// writes from both at once get every card number once, and each tab hears
// the other's. Unlike the other specs this one judges the adapter, not the
// app, so it bundles the adapter's source into a page of its own (served on
// a routed localhost origin; no server, no Orbit).

import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { test, expect } from "./support/fixtures.mjs";

// Web Locks exist only in a secure context, which localhost is (as the
// browser edition's https origin is); the route answers before any network.
const ORIGIN = "http://localhost:4359";
let bundle = "";

test.beforeAll(async () => {
  const out = await build({
    entryPoints: [fileURLToPath(new URL("./support/store-page.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2022",
    tsconfigRaw: {}
  });
  bundle = out.outputFiles[0].text;
});

async function storePage(context) {
  const page = await context.newPage();
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/store.js") return route.fulfill({ contentType: "text/javascript", body: bundle });
    return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><title>store</title><script src="/store.js"></script>' });
  });
  await page.goto(`${ORIGIN}/`);
  await page.waitForFunction(() => Boolean(window.orbitStore));
  return page;
}

test.describe("the IndexedDB adapter in a real browser", () => {
  test.skip(({ target }) => target !== "full", "one run per engine");

  test("passes the conformance suite on the browser's own IndexedDB, Web Locks and BroadcastChannel", async ({ context, pageErrors }) => {
    test.setTimeout(180_000);
    const page = await storePage(context);
    const { results, locks, channel } = await page.evaluate(() => window.orbitStore.conformance());
    expect(locks, "the page has Web Locks").toBe(true);
    expect(channel, "the page has BroadcastChannel").toBe(true);
    const failed = results.filter((result) => !result.ok);
    expect(failed, failed.map((result) => `${result.name}: ${result.error}`).join("\n")).toEqual([]);
    expect(results.length).toBeGreaterThan(40);
    expect(pageErrors).toEqual([]);
  });

  test("two tabs writing at once get every card number once, and each hears the other's cards", async ({ context, pageErrors }) => {
    const name = `orbit-tabs-${Date.now()}`;
    const one = await storePage(context);
    const two = await storePage(context);
    await one.evaluate((n) => window.orbitStore.openTab(n), name);
    await two.evaluate((n) => window.orbitStore.openTab(n), name);
    const [mine, theirs] = await Promise.all([one.evaluate(() => window.orbitStore.makeCards("one", 12)), two.evaluate(() => window.orbitStore.makeCards("two", 12))]);
    expect([...mine, ...theirs].sort((a, b) => a - b), "every number once").toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
    for (const [page, other] of [[one, "two"], [two, "one"]]) {
      await expect.poll(() => page.evaluate((o) => window.orbitStore.heardIds().filter((id) => id.startsWith(`${o}-`)), other), { timeout: 3000 }).toEqual(Array.from({ length: 12 }, (_, i) => `${other}-${i}`));
      expect(await page.evaluate(() => window.orbitStore.cards())).toHaveLength(24);
    }
    expect(pageErrors).toEqual([]);
  });
});
