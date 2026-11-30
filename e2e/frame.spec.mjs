// Orbit in another page's frame (the Suite's shell, here a small host page of our own on Orbit's origin):
// the bell is the host's to show, so it is absent; the host's `visibility: false` lets the live stream
// go after the hidden-tab delay though the frame's own document stays visible, and `visibility: true`
// takes it up again and reads the board; a web link on a card's AI record is opened by asking the host
// (`open`), not by a new tab. Full edition only: the browser edition has no stream, bell or host.

import { activate, expect, fresh, test } from "./support/fixtures.mjs";

const PLAN_LINK = "https://nebula.starscape.app/app/p/k3v9x2m1qa/Design/Handoff.md";
const STREAM = "/api/events/stream";
const HIDDEN_LET_GO_MS = 5 * 60_000;

/** The hidden-tab delay, shortened for the test: only a timer of exactly that length is changed. */
function shortenLetGo({ from, to }) {
  const real = window.setTimeout.bind(window);
  window.setTimeout = (callback, delay, ...rest) => real(callback, delay === from ? to : delay, ...rest);
}

/**
 * A host page on Orbit's origin with Orbit in its frame, and what it hears kept in `window.__heard`.
 * Orbit's page refuses framing (X-Frame-Options, frame-ancestors), so the frame's page is let through
 * as the Suite's own server lets it: framed by its own origin only.
 */
async function openInFrame(page, context, orbit, inner) {
  const origin = new URL(orbit.base).origin;
  await page.route(`${orbit.base}/__host`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>host</title>
<iframe id="orbit" title="orbit" src="${inner}" style="width:1280px;height:800px;border:0"></iframe>
<script>
  window.__heard = [];
  addEventListener("message", (event) => {
    if (event.origin === location.origin && event.data && event.data.starscape === 1) window.__heard.push(event.data);
  });
  window.__tell = (message) => document.getElementById("orbit").contentWindow.postMessage({ starscape: 1, ...message }, location.origin);
</script>`
    })
  );
  await context.route((url) => url.origin === origin, async (route) => {
    const request = route.request();
    if (request.resourceType() !== "document" || request.frame() === page.mainFrame()) return route.fallback();
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers["x-frame-options"];
    if (headers["content-security-policy"]) headers["content-security-policy"] = headers["content-security-policy"].replace("frame-ancestors 'none'", "frame-ancestors 'self'");
    return route.fulfill({ response, headers });
  });
  await page.goto(`${orbit.base}/__host`);
  const heard = () => page.evaluate(() => window.__heard);
  await expect.poll(async () => (await heard()).map((message) => message.type), { message: "Orbit tells the host it is ready" }).toContain("ready");
  return { heard, tell: (message) => page.evaluate((m) => window.__tell(m), message), frame: page.frameLocator("#orbit") };
}

test.beforeEach(({ target }) => {
  test.skip(target !== "full", "a frame is for a server's Orbit");
});

test("in a frame the bell is absent, and alone it is there", async ({ page, context, orbit, pageErrors }) => {
  const board = await orbit.board("Frame bell");
  // Alone, the same page has its bell.
  await fresh(page, orbit.boardUrl(board.slug));
  await expect(page.locator("#bellBtn"), "alone").toBeVisible();

  const host = await openInFrame(page, context, orbit, orbit.boardUrl(board.slug));
  await expect(host.frame.locator("#newTicketBtn"), "the frame's board is up").toBeVisible();
  await expect(host.frame.locator("#helpBtn")).toBeVisible();
  await expect(host.frame.locator("#bellBtn, .bell"), "in a frame, no bell and no place held for it").toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test("the host's visibility lets the live stream go after the hidden-tab delay, and showing it takes it up again and reads the board", async ({ page, context, orbit, pageErrors }) => {
  // The delay is shortened inside the frame: the frame's own timers, never Playwright's clock.
  await context.addInitScript(shortenLetGo, { from: HIDDEN_LET_GO_MS, to: 300 });
  const board = await orbit.board("Frame stream");
  const streams = new Set();
  const reads = [];
  page.on("request", (request) => {
    if (request.url().includes(STREAM)) streams.add(request);
    if (request.url().includes("/api/bootstrap")) reads.push(request.url());
  });
  const gone = (request) => streams.delete(request);
  page.on("requestfinished", gone);
  page.on("requestfailed", gone);

  const host = await openInFrame(page, context, orbit, orbit.boardUrl(board.slug));
  await expect(host.frame.locator("#newTicketBtn")).toBeVisible();
  await expect.poll(() => streams.size, { message: "the live stream is open" }).toBe(1);

  // Hidden by the host: the frame's document still says it is visible, and the stream goes.
  await host.tell({ type: "visibility", visible: false });
  await expect.poll(() => streams.size, { message: "the stream let go after the delay" }).toBe(0);
  expect(await page.frames()[1].evaluate(() => document.hidden), "the frame's own document stays visible").toBe(false);

  // A change made while it was hidden isn't heard; shown again, the board is read and the stream is back.
  await orbit.card(board, { title: "Added while hidden" });
  const before = reads.length;
  await host.tell({ type: "visibility", visible: true });
  await expect.poll(() => streams.size, { message: "the stream is taken up again" }).toBe(1);
  await expect.poll(() => reads.length, { message: "the board is read again" }).toBeGreaterThan(before);
  await expect(host.frame.getByRole("main").getByRole("heading", { name: "Added while hidden", exact: true }), "and shows what changed meanwhile").toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("a web link on a card's AI record asks the host to open it, and no tab is opened", async ({ page, context, orbit, pageErrors }) => {
  const board = await orbit.board("Frame links", { ai_enabled: true });
  const card = await orbit.card(board, { title: "A card linking Nebula" });
  await orbit.patch(`/api/tickets/${card.id}`, { plan_artifact_path: PLAN_LINK });
  await context.addInitScript((id) => {
    try {
      localStorage.setItem(`mab_ai_plan_open:${id}`, "1");
    } catch {
      /* about:blank has no storage */
    }
  }, card.id);
  const tabs = [];
  context.on("page", (opened) => tabs.push(opened));

  const host = await openInFrame(page, context, orbit, orbit.boardUrl(board.slug, `/t/${card.id}`));
  const open = host.frame.locator('[data-artifact-field="plan_artifact_path"]');
  await expect(open).toBeVisible();
  await activate(open);
  await expect.poll(async () => (await host.heard()).filter((message) => message.type === "open"), { message: "the host is asked to open it" }).toEqual([expect.objectContaining({ url: PLAN_LINK })]);
  // The host heard the ask (above), so the click did its work; alone the same click opens a tab (e2e/card-files.spec.mjs).
  expect(tabs, "no new tab").toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("the quick menu's Suite link asks the host to open Suite, and no tab is opened", async ({ page, context, orbit, pageErrors }) => {
  const board = await orbit.board("Frame suite");
  // Nothing leaves for the real Suite: if a tab did open, its request is answered here, and counted.
  const asked = [];
  await context.route((url) => url.hostname === "suite.starscape.app", (route) => {
    asked.push(route.request().url());
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>stand-in</title>" });
  });
  const tabs = [];
  context.on("page", (opened) => tabs.push(opened));

  const host = await openInFrame(page, context, orbit, orbit.boardUrl(board.slug));
  await expect(host.frame.locator("#newTicketBtn")).toBeVisible();
  await host.frame.getByRole("button", { name: "Quick menu", exact: true }).click();
  const menu = host.frame.getByRole("dialog", { name: "Quick menu" });
  const suite = menu.locator('[data-act="open-suite"]');
  await expect(suite).toBeVisible();
  await suite.click();
  await expect.poll(async () => (await host.heard()).filter((message) => message.type === "open"), { message: "the host is asked to open Suite" }).toEqual([{ starscape: 1, type: "open", url: "https://suite.starscape.app" }]);
  await expect(menu, "the press closed the menu").toBeHidden();
  // The host heard the ask (above), so the click did its work; a link that wasn't held back would have opened a tab
  // in that same click, and its announcement comes before this round trip's answer.
  await page.evaluate(() => document.title);
  expect(tabs, "no tab").toEqual([]);
  expect(asked, "and nothing asked Suite for a page").toEqual([]);
  expect(pageErrors).toEqual([]);
});
