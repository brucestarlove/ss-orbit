// The browser edition (/app/ of the site edition, Orbit and its HTTP app in
// the page over IndexedDB) as people use it away from a server: once the page
// is idle it works with the network cut and asks the network for nothing; two
// tabs stay in step both ways; and two tabs opened at once on an empty origin
// make one welcome board between them.

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../test/support/orbit-under-test.mjs";
import { afterSave, boardCard, drawer, expect, ready, test } from "./support/fixtures.mjs";

test.skip(({ target }) => target !== "site", "the site edition's browser edition");

/** The app's every script, so a test can wait until the idle warm-up has fetched them all. */
const SCRIPTS = readdirSync(join(REPO_ROOT, "dist", "site", "app", "js")).filter((name) => name.endsWith(".js"));

async function newCard(page, title) {
  await page.getByRole("banner").getByRole("button", { name: "New Card", exact: true }).click();
  const form = page.getByRole("dialog", { name: "New card" });
  await form.getByRole("textbox", { name: "Title: what is this card?" }).fill(title);
  await afterSave(page, () => form.getByRole("button", { name: "Create card" }).click());
  await expect(boardCard(page, title)).toHaveCount(1);
}

/** The boards in the origin's `orbit` database, read in the page. */
function boardsInBrowser(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("orbit");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const all = db.transaction("boards").objectStore("boards").getAll();
          all.onsuccess = () => {
            resolve(all.result.map((entry) => entry.board.slug).sort());
            db.close();
          };
          all.onerror = () => reject(all.error);
        };
      })
  );
}

test("once the page is idle it works offline, asking the network for nothing, and a reload online shows what was made", { tag: "@site" }, async ({ page, context, site, pageErrors }) => {
  const fetched = new Set();
  page.on("response", (response) => {
    const name = new URL(response.url()).pathname.match(/^\/app\/js\/([^/]+\.js)$/)?.[1];
    if (name && response.ok()) fetched.add(name);
  });
  await page.goto(site.app);
  await ready(page);
  await expect.poll(() => SCRIPTS.filter((name) => !fetched.has(name)), { timeout: 15_000, message: "every on-demand chunk fetched at idle" }).toEqual([]);

  await context.setOffline(true);
  const asked = [];
  page.on("request", (request) => {
    if (!request.url().startsWith("data:") && !request.url().startsWith("blob:")) asked.push(request.url());
  });
  await newCard(page, "Made offline");
  // The new card opens in its drawer, whose code loads on demand: offline it comes from the warm-up.
  await expect(drawer(page).getByRole("button", { name: "Edit ticket title" })).toHaveText("Made offline");
  await page.keyboard.press("Escape");
  await expect(page.locator("#drawer")).toBeHidden();
  expect(asked, "requests while offline").toEqual([]);

  await context.setOffline(false);
  await page.goto("about:blank");
  await page.goto(site.app);
  await ready(page);
  await expect(boardCard(page, "Made offline"), "kept after a reload online").toHaveCount(1);
  expect(pageErrors).toEqual([]);
});

test("two tabs stay in step: a card made in either shows in the other", { tag: "@site" }, async ({ page, context, site, pageErrors }) => {
  const other = await context.newPage();
  const otherErrors = [];
  other.on("pageerror", (error) => otherErrors.push(String(error)));
  await page.goto(site.app);
  await ready(page);
  await other.goto(site.app);
  await ready(other);

  await newCard(page, "From the first tab");
  await expect(boardCard(other, "From the first tab"), "in the second tab").toHaveCount(1, { timeout: 5000 });
  await newCard(other, "From the second tab");
  await expect(boardCard(page, "From the second tab"), "in the first tab").toHaveCount(1, { timeout: 5000 });
  expect([...pageErrors, ...otherErrors]).toEqual([]);
});

test("two tabs opened at once on an empty origin make one welcome board between them", { tag: "@site" }, async ({ browser, site }) => {
  for (let round = 0; round < 3; round += 1) {
    const context = await browser.newContext();
    const [one, two] = [await context.newPage(), await context.newPage()];
    const errors = [];
    for (const page of [one, two]) page.on("pageerror", (error) => errors.push(String(error)));
    await Promise.all([one.goto(site.app), two.goto(site.app)]);
    const opened = await Promise.allSettled([ready(one), ready(two)]);
    expect(await boardsInBrowser(one), `round ${round + 1}: the boards`).toEqual(["preview"]);
    expect(errors, `round ${round + 1}: page errors`).toEqual([]);
    expect(opened.map((result) => result.status), `round ${round + 1}: both tabs opened`).toEqual(["fulfilled", "fulfilled"]);
    await context.close();
  }
});
