// The top bar: New Card's opening focus leaves a field someone is typing in; every control stays inside
// the window from 801 px up, with the search alone giving way; and N opens New Card except where it
// would steal a key. Both editions (the full edition adds the bell and an account button the bar must
// also fit).

import { activate, boardCard, expect, fresh, test } from "./support/fixtures.mjs";

/** A board to work on, and its address: one made through the API, or the browser edition's own. */
async function openBoard({ page, target, launchOrbit, site }) {
  if (target === "full") {
    const orbit = await launchOrbit();
    const board = await orbit.board("Garden planning rota");
    await orbit.card(board, { title: "Water the beds" });
    const url = orbit.boardUrl(board.slug);
    await fresh(page, url);
    return { url, card: "Water the beds", slug: board.slug };
  }
  await fresh(page, site.app);
  return { url: `${site.app}#/b/preview`, card: "Edit a card and watch it persist", slug: "preview" };
}

const newCardButton = (page) => page.getByRole("banner").getByRole("button", { name: "New Card", exact: true });
/** New Card's panel is on screen: it is kept in the page while it slides out, so its `hidden` is the answer. */
const createOpen = (page) => page.locator("#createFlyout:not([hidden])");

/** Holds back every animation frame the page asks for until `__rafRelease()`: a frame that comes late, without a clock. */
function holdFrames() {
  const real = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  const held = new Map();
  let next = 1;
  window.__rafHold = false;
  window.requestAnimationFrame = (callback) => {
    if (!window.__rafHold) return real(callback);
    const id = -next++;
    held.set(id, callback);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    if (held.delete(id)) return;
    cancel(id);
  };
  window.__rafHeld = () => held.size;
  window.__rafRelease = () => {
    const callbacks = [...held.values()];
    held.clear();
    for (const callback of callbacks) callback(performance.now());
  };
}

test("New Card's opening focus goes to the title, and leaves a field someone is already typing in", { tag: "@site" }, async ({ page, context, target, launchOrbit, site, pageErrors }) => {
  await context.addInitScript(holdFrames);
  await openBoard({ page, target, launchOrbit, site });
  const title = page.locator("#createTicketTitle");
  const description = page.locator("#createTicketDescription");

  // Control: the frame comes late and nobody has typed, so the title gets focus when it does.
  await page.evaluate(() => { window.__rafHold = true; });
  await newCardButton(page).click();
  await expect(createOpen(page)).toHaveCount(1);
  expect(await page.evaluate(() => window.__rafHeld()), "the opening frame is held back").toBeGreaterThan(0);
  expect(await page.evaluate(() => document.activeElement?.id), "nothing has focus yet").not.toBe("createTicketTitle");
  await page.evaluate(() => window.__rafRelease());
  await expect(title, "the late frame focuses the title").toBeFocused();
  await page.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(page.locator("#createFlyout")).toBeHidden();

  // Someone goes straight to the description and types before the frame comes.
  await newCardButton(page).click();
  await expect(createOpen(page)).toHaveCount(1);
  expect(await page.evaluate(() => window.__rafHeld()), "the opening frame is held back").toBeGreaterThan(0);
  await description.focus();
  await page.keyboard.type("two bays");
  await page.evaluate(() => window.__rafRelease());
  await page.keyboard.type(" from pallets");
  await expect(description).toHaveValue("two bays from pallets");
  await expect(title, "the title stays empty").toHaveValue("");
  await expect(description, "and the typing keeps its place").toBeFocused();
  expect(pageErrors).toEqual([]);
});

// ---------------------------------------------------------------- the bar at every width

const SCALES = [0.85, 1, 1.3];
const NARROW = Array.from({ length: 200 }, (_, i) => 801 + i);
const WIDTHS = [...NARROW, 1100, 1280, 1440, 1920, 2560];
const CONTROLS = { logo: "#brandFocusBtn", search: "#topbarSearch", newCard: "#newTicketBtn", board: "#boardMenuBtn", bell: "#bellBtn", settings: "#settingsBtn", help: "#helpBtn", account: "#accountMenuBtn" };

/** Where each control is, and whether the page scrolls sideways. */
function measure(controls) {
  const boxes = {};
  for (const [name, selector] of Object.entries(controls)) {
    const element = document.querySelector(selector);
    if (!element) continue;
    const box = element.getBoundingClientRect();
    boxes[name] = { left: box.left, right: box.right, width: box.width, height: box.height };
  }
  const header = document.querySelector("header.topbar");
  return { boxes, page: document.documentElement.scrollWidth, bar: header.scrollWidth, barBox: header.clientWidth, inner: innerWidth, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) };
}

for (const scale of SCALES) {
  test(`at text size ${Math.round(scale * 100)}% every top bar control stays inside the window from 801 px up and only the search gives way`, { tag: "@site" }, async ({ page, context, target, launchOrbit, site, pageErrors }) => {
    test.setTimeout(120_000);
    await context.addInitScript((s) => {
      try {
        localStorage.setItem("orbit_font_preferences", JSON.stringify({ userScale: s }));
      } catch {
        /* about:blank has no storage */
      }
    }, scale);
    if (target === "full") {
      // A host that signs people in gives the bootstrap an account: the bar must fit its button too.
      await page.route("**/api/bootstrap**", async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        await route.fulfill({ response, json: { ...body, host: { account: { name: "Maple Grove", detail: "Plan" } } } });
      });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await openBoard({ page, target, launchOrbit, site });
    // Everything that loads on demand is in place, so the boxes are the real ones, not stand-ins.
    if (target === "full") {
      await expect(page.locator("#bellBtn")).toBeVisible();
      await expect(page.locator("#accountMenuBtn")).toBeVisible();
    }
    await expect(page.locator("#boardMenuBtn")).toBeVisible();

    const seen = {};
    const trouble = [];
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const now = await page.evaluate(measure, CONTROLS);
      seen[width] = now;
      for (const [name, box] of Object.entries(now.boxes)) {
        if (box.left < -0.5 || box.right > width + 0.5) trouble.push(`${width}px: ${name} runs ${box.left.toFixed(1)} to ${box.right.toFixed(1)}`);
      }
      if (now.page > width) trouble.push(`${width}px: the page scrolls sideways (${now.page})`);
      if (now.bar > now.barBox + 0.5) trouble.push(`${width}px: the bar scrolls sideways (${now.bar} in ${now.barBox})`);
    }
    expect(trouble.slice(0, 12), `${trouble.length} controls outside the window`).toEqual([]);

    // Every control is there (so the loop measured something), and each keeps its size at every width: the search alone gives way.
    const widest = seen[2560].boxes;
    const expected = ["logo", "search", "newCard", "board", "settings", "help", ...(target === "full" ? ["bell", "account"] : [])];
    expect(Object.keys(widest).sort(), "the controls measured").toEqual(expected.sort());
    const moved = [];
    let narrowest = Infinity;
    for (const width of WIDTHS) {
      for (const [name, box] of Object.entries(seen[width].boxes)) {
        if (name === "search") {
          if (box.width > widest.search.width + 0.5) moved.push(`${width}px: the search is wider than at 2560`);
          narrowest = Math.min(narrowest, box.width);
        } else if (Math.abs(box.width - widest[name].width) > 0.5 || Math.abs(box.height - widest[name].height) > 0.5) {
          moved.push(`${width}px: ${name} is ${box.width.toFixed(1)} by ${box.height.toFixed(1)}, ${widest[name].width.toFixed(1)} by ${widest[name].height.toFixed(1)} at 2560`);
        }
      }
    }
    expect(moved.slice(0, 12), `${moved.length} controls changed size`).toEqual([]);
    // The search is capped at 33rem, so it doesn't swallow a wide window either.
    expect(widest.search.width, "the search's widest").toBeLessThanOrEqual(33 * seen[2560].rem + 1);
    expect(narrowest, "the search gives way at the narrow end (the control)").toBeLessThan(widest.search.width - 20);
    test.info().annotations.push({ type: "search", description: `${narrowest.toFixed(0)} px at its narrowest, ${widest.search.width.toFixed(0)} px at its widest` });
    expect(pageErrors).toEqual([]);
  });
}

// ---------------------------------------------------------------- the N key

test("N opens New Card from the board and leaves the key alone under each guard", { tag: "@site" }, async ({ page, target, launchOrbit, site, pageErrors }) => {
  const board = await openBoard({ page, target, launchOrbit, site });
  const blur = () => page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  /** The key does nothing: no New Card, and the control that a later press opens it (so the key itself works). */
  // Two frames on: what a key press or a close set going has been drawn, and its events heard.
  const settle = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const aloneThen = async (why) => {
    await settle();
    await expect(createOpen(page), why).toHaveCount(0);
  };
  const opensThenCloses = async (why) => {
    await settle();
    await blur();
    await page.keyboard.press("n");
    await expect(createOpen(page), why).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.locator("#createFlyout"), `${why}: it closes again`).toBeHidden();
  };

  await opensThenCloses("on the board with nothing focused");

  // Typing in the top bar's search keeps the letter.
  const search = page.locator("#searchInput");
  await search.focus();
  await page.keyboard.press("n");
  await expect(search).toHaveValue("n");
  await aloneThen("typing in the search");
  await search.fill("");
  await opensThenCloses("after the search is left (control)");

  // A modifier makes it another key.
  for (const modifier of ["Control", "Alt", "Shift", "Meta"]) {
    await blur();
    await page.keyboard.down(modifier);
    await page.keyboard.press("n");
    await page.keyboard.up(modifier);
    await aloneThen(`with ${modifier}`);
  }
  await opensThenCloses("after the modifiers (control)");

  // A card's menu in front.
  const card = boardCard(page, board.card);
  await card.click({ button: "right", position: { x: 40, y: 12 } });
  await expect(page.getByRole("menu").first()).toBeVisible();
  await page.keyboard.press("n");
  await aloneThen("a card's menu in front");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await opensThenCloses("after the card's menu closes (control)");

  // Help in front.
  await page.locator("#helpBtn").click();
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await page.keyboard.press("n");
  await aloneThen("Help in front");
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await opensThenCloses("after Help closes (control)");

  // A dialog that isn't Help in front: the one for a card that isn't there.
  await page.goto(`${board.url}/t/no-such-card`);
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await page.keyboard.press("n");
  await aloneThen("a dialog in front");
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await opensThenCloses("after the dialog closes (control)");

  // The card's own editor: the drawer's title field keeps the letter.
  await boardCard(page, board.card).getByRole("heading").click();
  const panel = page.getByRole("complementary", { name: "Panel" });
  await activate(panel.getByRole("button", { name: "Edit ticket title" }));
  const editor = panel.getByRole("textbox").first();
  await expect(editor).toBeFocused();
  await page.keyboard.press("n");
  await expect(editor).toHaveValue(/n$/);
  await aloneThen("typing in a card's editor");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator("#drawer")).toBeHidden();
  await opensThenCloses("after the card closes (control)");

  // New Card already open: the key goes to its title and what was typed in the form stays.
  await newCardButton(page).click();
  await expect(createOpen(page)).toHaveCount(1);
  await page.locator("#createTicketDescription").fill("keep these words");
  await blur();
  await page.keyboard.press("n");
  await expect(page.locator("#createTicketTitle"), "the title takes the focus").toBeFocused();
  await expect(page.locator("#createTicketTitle"), "and not the letter").toHaveValue("");
  await expect(page.locator("#createTicketDescription")).toHaveValue("keep these words");
  await page.keyboard.press("Escape");
  await expect(page.locator("#createFlyout")).toBeHidden();

  // With the quick menu open, N closes the menu and opens New Card.
  await page.getByRole("button", { name: "Quick menu", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Quick menu" });
  await expect(menu).toBeVisible();
  await blur();
  await page.keyboard.press("n");
  await expect(createOpen(page), "New Card opens").toHaveCount(1);
  await expect(menu, "and the menu is closed").toBeHidden();
  expect(pageErrors).toEqual([]);
});
