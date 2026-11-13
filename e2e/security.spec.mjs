// A stranger's SVG never runs in Orbit's origin: a board export someone sends carries a
// script SVG, the owner imports it and clicks an ordinary link on its card,
// or opens the file's address, or the browser edition hands the file out as
// one of its own blob: URLs. In none of them may the script run, and no
// board named pwned-by-svg may appear. And the page's script policy
// holds: a blob: document the app opens inherits it, and the app itself
// trips none of it. A blob: address opened in a tab the app didn't open
// inherits nothing, so there the defence is that no blob the app makes is a
// page.

import { activate, drawer, expect, fresh, ready, test, topbarButton } from "./support/fixtures.mjs";

const TID = "11111111-2222-4333-8444-555555555555";
const AID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const SID = "99999999-2222-4333-8444-555555555555";
const CONTENT = `/api/tickets/${TID}/attachments/${AID}/content`;

// Run as a page, it says so in its title and makes a board through the API.
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><script><![CDATA[
document.title = "PWNED " + location.origin;
fetch("/api/boards", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "pwned-by-svg" }) });
]]></script><rect width="200" height="100" fill="#4af"/></svg>`;

const strangerExport = (slug) => ({
  format: "orbit-board-export",
  version: 9,
  board: { id: "x", slug, name: `Shared template ${slug}` },
  states: [{ id: SID, name: "Backlog", position: 0, is_default: 1 }],
  tickets: [{ id: TID, number: 1, title: "Look at the mockup", state_id: SID, description: `The full mockup: [open it](${CONTENT})` }],
  attachments: [{ id: AID, ticket_id: TID, original_name: "mockup.svg", mime_type: "image/svg+xml", data_base64: Buffer.from(SVG).toString("base64") }]
});

/** Policy violations the page reports in its console. */
function policyViolations(page) {
  const seen = [];
  page.on("console", (message) => {
    if (/Content[- ]Security[- ]Policy/i.test(message.text())) seen.push(message.text());
  });
  return seen;
}

/** No page of the context ran the payload. */
async function expectNoPayloadRan(context) {
  for (const open of context.pages()) {
    const title = await open.title().catch(() => "");
    expect(title, `the page at ${open.url()}`).not.toMatch(/^PWNED/);
  }
}

/** Opens `url` from inside the app, as its own link or a person's "open in new tab" would; the tab that opens, if one stays. */
async function openFromApp(page, url) {
  const popup = page.context().waitForEvent("page", { timeout: 5000 }).catch(() => null);
  await page.evaluate((address) => window.open(address, "_blank"), url);
  const opened = await popup;
  await page.waitForTimeout(1500);
  return opened;
}

/** A blob: document the app makes, with an inline script of its own: the page's policy, inherited, refuses it. */
async function expectBlobDocumentInheritsPolicy(page) {
  const url = await page.evaluate(() => URL.createObjectURL(new Blob(["<!doctype html><title>blank</title><script>document.title = 'RAN'</script>"], { type: "text/html" })));
  const opened = await openFromApp(page, url);
  expect(opened, "the blob: document opened").not.toBeNull();
  await opened.waitForLoadState("load").catch(() => undefined);
  expect(await opened.title()).toBe("blank");
  await opened.close();
}

test("full: a stranger's SVG never runs, from a card's link, from its address or in the drawer", async ({ page, context, launchOrbit, pageErrors }) => {
  const orbit = await launchOrbit();
  const imported = await orbit.post("/api/admin/import", { create_new: true, slug: "tmpl", snapshot: strangerExport("tmpl") });
  expect(imported.images_kept_as_downloads).toBe(1);
  const violations = policyViolations(page);

  await page.goto(`${orbit.base}/#/b/tmpl`);
  await ready(page);
  await activate(page.locator("[data-card-toggle]").first());
  const link = page.locator(`.card-description a[href*="/attachments/"]`).first();
  await expect(link).toBeVisible();
  // The ordinary click on the card's link (it opens a new tab).
  const popup = context.waitForEvent("page", { timeout: 5000 }).catch(() => null);
  await activate(link);
  await popup;
  await page.waitForTimeout(1500);
  await expectNoPayloadRan(context);

  // The address opened directly (from mail or chat): a download, never a page.
  const direct = await context.newPage();
  await direct.goto(`${orbit.base}${CONTENT}`).catch(() => undefined);
  await direct.waitForTimeout(1500);
  await expectNoPayloadRan(context);
  await direct.close();

  // The drawer offers it as a file to download, and draws no image of it.
  await page.goto(`${orbit.base}/#/b/tmpl/t/${TID}`);
  await ready(page);
  const file = drawer(page).locator("[data-download-attachment]");
  await expect(file).toBeVisible();
  await expect(file).toHaveAttribute("download", "mockup.svg");
  await expect(drawer(page).locator(".attachment-card img")).toHaveCount(0);

  await expectBlobDocumentInheritsPolicy(page);
  const boards = (await orbit.get("/api/boards")).boards.map((board) => board.name);
  expect(boards.filter((name) => /pwned/i.test(name))).toEqual([]);
  expect(violations, "the app trips none of its own policy").toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("site: the browser edition refuses an SVG upload and never hands an imported one out as its own page", { tag: "@site" }, async ({ page, context, target, site, pageErrors }) => {
  test.skip(target !== "site", "the site edition's browser edition");
  const violations = policyViolations(page);
  await page.goto(site.app);
  await ready(page);

  // An upload: refused, with the types Orbit takes.
  await page.getByRole("banner").getByRole("button", { name: "New Card", exact: true }).click();
  const form = page.getByRole("dialog", { name: "New card" });
  await form.getByRole("textbox", { name: "Title: what is this card?" }).fill("svg card");
  await form.getByRole("button", { name: "Create card" }).click();
  await page.waitForTimeout(1200);
  await page.locator("[data-attachment-input]").first().setInputFiles({ name: "mock.svg", mimeType: "image/svg+xml", buffer: Buffer.from(SVG) });
  await expect(page.getByText("Orbit takes PNG, JPEG, GIF, WebP and AVIF images, not SVG.").first()).toBeVisible();
  await expect(page.locator(".attachment-card")).toHaveCount(0);

  // A stranger's export, imported from Settings > Data.
  await fresh(page, site.app);
  // By keyboard: WebKit can go seconds without a frame after the card's drawer closed, which stalls a click.
  await activate(topbarButton(page, "Settings"));
  await activate(drawer(page).getByRole("tab", { name: "Data", exact: true }));
  await page.locator("#importSnapshotAsNewFile").setInputFiles({ name: "template.orbit.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(strangerExport("tmpl"))) });
  await expect(page.getByText(/1 image is kept as a file to download/).first()).toBeVisible();

  await fresh(page, `${site.app}#/b/tmpl/t/${TID}`);
  const file = drawer(page).locator("[data-download-attachment]");
  await expect(file).toBeVisible();
  await expect(file).toHaveAttribute("download", "mockup.svg");
  await expect(drawer(page).locator(".attachment-card img")).toHaveCount(0);
  const href = await file.getAttribute("href");
  expect(href).toMatch(/^blob:/);
  // Its link downloads the file (the page's policy lets nothing read a blob: by fetch, so the download says what it is).
  const download = page.waitForEvent("download");
  await activate(file);
  expect((await download).suggestedFilename()).toBe("mockup.svg");

  // Opened in a tab of its own ("Open link in new tab"): a download, never a page of the site's origin.
  const opened = await openFromApp(page, href);
  await expectNoPayloadRan(context);
  if (opened && !opened.isClosed()) await opened.close();

  // The same address pasted into a tab the page didn't open. Such a tab doesn't inherit the page's
  // policy, so what keeps it safe is that no blob the app makes is a page: objectUrl keeps a type only
  // for an image Orbit shows (src/client/object-url.ts), and this one is bytes to download.
  const pasted = await context.newPage();
  await pasted.goto(href).catch(() => undefined);
  await pasted.waitForTimeout(1500);
  await expectNoPayloadRan(context);
  await pasted.close();
  // Read from a page of the same origin that the app's policy doesn't cover (the landing): the blob's type.
  const landing = await context.newPage();
  await landing.goto(site.base);
  expect(await landing.evaluate(async (address) => (await (await fetch(address)).blob()).type, href)).toBe("application/octet-stream");
  await landing.close();

  await expectBlobDocumentInheritsPolicy(page);
  expect(violations, "the app trips none of its own policy").toEqual([]);
  expect(pageErrors).toEqual([]);
});
