// The quick menu's Suite link, first in the title bar before the theme button, in both editions: where
// it points and how it opens (a new tab, or this tab where a host names its home), that a press closes
// the menu without Orbit's own page asking Suite for anything, how it looks on a phone (the star alone,
// 44 px square, its word kept for screen readers), and that the title bar spills nothing. The frame half
// is in e2e/frame.spec.mjs.
//
// Nothing here reaches the real Suite: every request for its address, from any tab, is answered by the
// test (`routeSuite`), and counted, so a test can tell which page asked.

import { expect, fresh, test } from "./support/fixtures.mjs";

const SUITE = "https://suite.starscape.app";
const SUITE_HOST = new URL(SUITE).hostname;
const STAND_IN = "https://suite.example.test";

const logo = (page) => page.getByRole("button", { name: "Quick menu", exact: true });
const menu = (page) => page.getByRole("dialog", { name: "Quick menu" });
const suiteLink = (page) => menu(page).locator('[data-act="open-suite"]');
const themeButton = (page) => menu(page).locator("[data-theme-toggle]");

/**
 * Answers every request for `hosts` itself, so nothing leaves the machine. `all` is every address asked
 * for, by any tab; `fromPage` the ones `page` itself asked for (a new tab's first request has no page
 * to name yet, so the two are told apart by the page's own request events).
 */
async function routeSuite(context, page, hosts = [SUITE_HOST]) {
  const all = [];
  const fromPage = [];
  page.on("request", (request) => {
    if (hosts.includes(new URL(request.url()).hostname)) fromPage.push(request.url());
  });
  await context.route((url) => hosts.includes(url.hostname), (route) => {
    all.push(route.request().url());
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>stand-in</title><p>stand-in</p>" });
  });
  return { all, fromPage };
}

/** The bootstrap's answer with the host's words added (a host that signs people in, naming its home). */
async function hostSays(page, host) {
  await page.route("**/api/bootstrap**", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, host } });
  });
}

/** A board to open the menu on: the full edition's own, or the browser edition's. */
async function openBoard({ page, target, launchOrbit, site }) {
  if (target === "full") {
    const orbit = await launchOrbit();
    const board = await orbit.board("Garden planning rota");
    await fresh(page, orbit.boardUrl(board.slug));
    return { base: orbit.base };
  }
  await fresh(page, site.app);
  return { base: new URL(site.app).origin };
}

async function openMenu(page) {
  await logo(page).click();
  await expect(menu(page)).toBeVisible();
  await expect(suiteLink(page)).toBeVisible();
  // The menu grows into place as it opens: measure it once that is over (a condition, not a wait).
  await page.evaluate(() => Promise.all(document.getAnimations().filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime)).map((animation) => animation.finished.catch(() => null))));
}

test("the Suite link comes first in the title bar, before the theme button, and opens Suite in a new tab", { tag: "@site" }, async ({ page, context, target, launchOrbit, site, pageErrors }) => {
  const asked = await routeSuite(context, page);
  await openBoard({ page, target, launchOrbit, site });
  await openMenu(page);

  const link = suiteLink(page);
  await expect(menu(page).locator('[data-act="open-suite"]'), "one Suite link").toHaveCount(1);
  expect(await link.evaluate((a) => a.tagName), "a link").toBe("A");
  const order = await link.evaluate((a, theme) => ({ first: a.parentElement.firstElementChild === a, before: Boolean(a.compareDocumentPosition(document.querySelector(theme)) & Node.DOCUMENT_POSITION_FOLLOWING) }), "[data-theme-toggle]");
  expect(order.first, "the first control of the title bar's actions").toBe(true);
  expect(order.before, "before the theme button").toBe(true);
  await expect(themeButton(page), "the theme button is there to be before").toBeVisible();
  expect(await link.getAttribute("href")).toBe(SUITE);
  expect(await link.getAttribute("target")).toBe("_blank");
  expect(await link.getAttribute("rel")).toBe("noopener noreferrer");

  const opened = context.waitForEvent("page");
  await link.click();
  const tab = await opened;
  await expect.poll(() => asked.all.length, { message: "the new tab asked for Suite" }).toBeGreaterThan(0);
  await expect.poll(() => new URL(tab.url()).hostname, { message: "the new tab is on Suite" }).toBe(SUITE_HOST);
  await expect(menu(page), "the press closed the menu").toBeHidden();
  expect(asked.fromPage, "Orbit's own page asked Suite for nothing").toEqual([]);
  expect(page.url(), "and stayed where it was").not.toContain(SUITE_HOST);
  expect(pageErrors).toEqual([]);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the Suite link is the star alone, 44 px square, and its word stays in the accessibility tree", { tag: "@site" }, async ({ page, context, target, launchOrbit, site }) => {
    await routeSuite(context, page);
    await openBoard({ page, target, launchOrbit, site });
    await openMenu(page);
    await expect(menu(page)).toHaveAttribute("data-mode", "phone");
    const box = await suiteLink(page).boundingBox();
    expect(Math.round(box.width), "44 px wide").toBe(44);
    expect(Math.round(box.height), "44 px tall").toBe(44);
    // The word is clipped away, not removed: a screen reader still reads it, and the visible part is the star.
    await expect(menu(page).getByRole("link", { name: /^Suite/ }), "the link is named by its word").toHaveCount(1);
    const word = await suiteLink(page).locator(".qm-suite-word").evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return { width: rect.width, height: rect.height, text: el.textContent.length > 0 };
    });
    expect(word.text, "the word is in the page").toBe(true);
    expect(word.width <= 1 && word.height <= 1, "and takes no room").toBe(true);
    const star = await suiteLink(page).locator(".qm-suite-star").boundingBox();
    expect(star.width, "the star shows").toBeGreaterThan(10);
  });
});

/** What a title bar's boxes do: each one visible inside the bar's own edges, none over its neighbour, nothing scrolling. */
function measureTitleBar() {
  const card = document.querySelector(".qm-card");
  const head = card.querySelector(".qm-head");
  const bar = head.getBoundingClientRect();
  const wide = innerWidth;
  const out = [];
  for (const el of head.querySelectorAll("*")) {
    const rect = el.getBoundingClientRect();
    // Text for screen readers only (a clipped 1 px box) isn't drawn.
    if (rect.width <= 1 || rect.height <= 1 || !el.getClientRects().length) continue;
    if (rect.left < bar.left - 0.5 || rect.right > bar.right + 0.5) out.push(`${el.className || el.tagName} ${Math.round(rect.left)}..${Math.round(rect.right)} outside ${Math.round(bar.left)}..${Math.round(bar.right)}`);
  }
  const actions = [...head.querySelector(".qm-head-actions").children].map((el) => el.getBoundingClientRect()).filter((rect) => rect.width > 1);
  const over = actions.slice(1).filter((rect, n) => rect.left < actions[n].right - 0.5).length;
  const cardBox = card.getBoundingClientRect();
  return {
    out,
    over,
    controls: actions.length,
    headScrolls: head.scrollWidth - head.clientWidth,
    cardScrolls: card.scrollWidth - card.clientWidth,
    pageScrolls: document.documentElement.scrollWidth - wide,
    cardInside: cardBox.left >= -0.5 && cardBox.right <= wide + 0.5
  };
}

for (const width of [360, 390, 1280]) {
  test(`the title bar spills nothing at ${width} px`, { tag: "@site" }, async ({ page, context, target, launchOrbit, site }) => {
    await routeSuite(context, page);
    await page.setViewportSize({ width, height: 800 });
    if (target === "full") {
      const orbit = await launchOrbit();
      // A long name is what the bar's text has to give way to.
      const board = await orbit.board("Garden planning rota for the whole eastern terrace");
      await fresh(page, orbit.boardUrl(board.slug));
    } else {
      await fresh(page, site.app);
    }
    await openMenu(page);
    const bar = await page.evaluate(measureTitleBar);
    expect(bar.controls, "Suite, theme, Edit and close are all there").toBe(4);
    expect(bar.out, "no box outside the bar").toEqual([]);
    expect(bar.over, "no control over its neighbour").toBe(0);
    expect(bar.headScrolls, "the bar doesn't scroll sideways").toBeLessThanOrEqual(0);
    expect(bar.cardScrolls, "nor the menu").toBeLessThanOrEqual(0);
    expect(bar.pageScrolls, "nor the page").toBeLessThanOrEqual(0);
    expect(bar.cardInside, "the menu is inside the window").toBe(true);
    await expect(menu(page).locator('[data-act="close"]'), "the close button is in reach").toBeInViewport({ ratio: 1 });
  });
}

test.describe("where a host names its home", () => {
  test.beforeEach(({ target }) => {
    test.skip(target !== "full", "a host's account comes with a server's Orbit");
  });

  test("the link is that address, with no target or rel, and a press stays in this tab", async ({ page, context, launchOrbit, pageErrors }) => {
    const asked = await routeSuite(context, page, [new URL(STAND_IN).hostname]);
    const orbit = await launchOrbit();
    const board = await orbit.board("Garden planning rota");
    // The page's own origin: a path on Orbit's server, answered here so the press has somewhere to arrive.
    await page.route(`${orbit.base}/suite-home`, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>home</title>" }));
    await hostSays(page, { account: { name: "Ada" }, home_url: "/suite-home" });
    await fresh(page, orbit.boardUrl(board.slug));
    await openMenu(page);
    const link = suiteLink(page);
    await expect(link, "the host's own home").toHaveAttribute("href", `${orbit.base}/suite-home`);
    expect(await link.getAttribute("target"), "no target").toBeNull();
    expect(await link.getAttribute("rel"), "no rel").toBeNull();
    const tabs = [];
    context.on("page", (opened) => tabs.push(opened));
    await link.click();
    await expect(page, "this tab went there").toHaveURL(`${orbit.base}/suite-home`);
    expect(tabs, "no new tab").toEqual([]);
    expect(asked.all, "and nothing asked the stand-in for Suite").toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("an https home elsewhere is used the same way", async ({ page, context, launchOrbit }) => {
    const asked = await routeSuite(context, page, [new URL(STAND_IN).hostname]);
    const orbit = await launchOrbit();
    const board = await orbit.board("Garden planning rota");
    await hostSays(page, { account: { name: "Ada" }, home_url: `${STAND_IN}/home` });
    await fresh(page, orbit.boardUrl(board.slug));
    await openMenu(page);
    const link = suiteLink(page);
    await expect(link).toHaveAttribute("href", `${STAND_IN}/home`);
    expect(await link.getAttribute("target")).toBeNull();
    expect(await link.getAttribute("rel")).toBeNull();
    const tabs = [];
    context.on("page", (opened) => tabs.push(opened));
    await link.click();
    await expect.poll(() => asked.fromPage.length, { message: "this tab asked the host's home" }).toBeGreaterThan(0);
    expect(tabs, "no new tab").toEqual([]);
  });

  for (const [what, home] of [["a javascript: address", "javascript:alert(1)"], ["a plain http: address elsewhere", "http://suite.example.test/home"], ["a data: address", "data:text/html,hi"]]) {
    test(`${what} is not used: the link is Starscape's Suite, in a new tab`, async ({ page, context, launchOrbit, pageErrors }) => {
      const asked = await routeSuite(context, page, [SUITE_HOST, new URL(STAND_IN).hostname]);
      const orbit = await launchOrbit();
      const board = await orbit.board("Garden planning rota");
      const dialogs = [];
      page.on("dialog", (dialog) => { dialogs.push(dialog.message()); void dialog.dismiss(); });
      await hostSays(page, { account: { name: "Ada" }, home_url: home });
      await fresh(page, orbit.boardUrl(board.slug));
      await openMenu(page);
      const link = suiteLink(page);
      expect(await link.getAttribute("href")).toBe(SUITE);
      expect(await link.getAttribute("target")).toBe("_blank");
      expect(await link.getAttribute("rel")).toBe("noopener noreferrer");
      const opened = context.waitForEvent("page");
      await link.click();
      await opened;
      await expect.poll(() => asked.all.length, { message: "the new tab went to Suite" }).toBeGreaterThan(0);
      expect(asked.all.every((url) => new URL(url).hostname === SUITE_HOST), "and nowhere else").toBe(true);
      expect(asked.fromPage, "Orbit's own page asked for nothing").toEqual([]);
      expect(dialogs, "nothing ran in the page").toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  }
});
