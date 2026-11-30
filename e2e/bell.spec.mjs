// Orbit's bell (2.0.6): the button's badge, what opening the panel does (seen), what a click
// on a line does, offline and failed reads, the phone's sheet, motion, and gold. Lines are written
// over HTTP as made-up agents (as MCP clients write), so every line is someone else's to the person.
// Full edition only: the browser edition has no bell. Nothing here asserts the app's words: counts
// are read as numbers, controls by role or attribute, and the state is read back from the server.

import AxeBuilder from "@axe-core/playwright";
import { activate, chooseTheme, drawer, expect, fresh, test } from "./support/fixtures.mjs";

const as = (orbit) => (agent, command, text) => orbit.cmd(command, { text, agent });

/** Two boards; two lines wait (an ask, a card held for review) and others are new. */
async function seedMix(orbit) {
  const harbor = await orbit.board("Harbor Lights");
  const moss = await orbit.board("Moss Atlas");
  const write = as(orbit);
  await write("wren", `new Import the trail list --board ${moss.slug}`);
  await write("wren", `take ${moss.slug}#1`);
  await write("wren", `ask ${moss.slug}#1`, "Which trails first?");
  await write("moth", `new Draw the tide chart --board ${harbor.slug}`);
  await write("moth", `take ${harbor.slug}#1`);
  await write("moth", `finish ${harbor.slug}#1`, "Chart drawn.");
  await write("juniper", `new Tide table copy --board ${harbor.slug}`);
  await write("juniper", `note ${harbor.slug}#2`, "First draft is in.");
  await write("juniper", `new Playlist page --board ${moss.slug}`);
  return { harbor, moss, write };
}

/** The person's own counts, as the server holds them. */
async function counts(orbit) {
  const { unread, waiting } = await orbit.get("/api/notifications?limit=1");
  return { unread, waiting };
}

const numbers = (text) => (String(text).match(/\d+/g) ?? []).map(Number).sort((a, b) => a - b);
const bellOf = (page) => page.getByRole("banner").getByRole("button", { name: /^Notifications/ });
const panelOf = (page) => page.getByRole("dialog", { name: "Notifications" });
const COUNTS_READ = (r) => /\/api\/notifications\?limit=1(&|$)/.test(r.url()) && r.request().method() === "GET";
const LIST_READ = (r) => /\/api\/notifications\?limit=30(&|$)/.test(r.url()) && r.request().method() === "GET";

/** Loads the board and waits until the bell has read its counts. */
async function openBoard(page, orbit, slug, query = "") {
  const read = page.waitForResponse(COUNTS_READ, { timeout: 15_000 });
  await fresh(page, `${orbit.base}/${query}#/b/${slug}`);
  await read;
  await expect(bellOf(page)).toBeVisible();
}

/** Opens the panel and waits for its list. */
async function openPanel(page, { byKey = false } = {}) {
  const listed = page.waitForResponse(LIST_READ, { timeout: 15_000 });
  // An open card's drawer sits over the bell, so a keyboard opens it there.
  if (byKey) await activate(bellOf(page));
  else await bellOf(page).click();
  await listed;
  await expect(panelOf(page)).toHaveAttribute("aria-busy", "false");
  return panelOf(page);
}

test.describe("the bell", () => {
  test.skip(({ target }) => target !== "full", "the browser edition has no bell");

  // ---------------------------------------------------------------- the badge

  test("with nothing from anyone else the bell has no badge, and a line that arrives gives it one", async ({ page, orbit }) => {
    const board = await orbit.board("Harbor Lights");
    await orbit.card(board, { title: "My own card" });
    expect(await counts(orbit), "the person's own cards are never listed to them").toEqual({ unread: 0, waiting: 0 });
    await openBoard(page, orbit, board.slug);
    await expect(bellOf(page).locator(".bell-badge")).toHaveCount(0);
    expect(numbers(await bellOf(page).getAttribute("aria-label")), "the name carries no number").toEqual([]);

    // The control: the bell is alive, so the empty badge above was a real answer. A line written
    // while the board is open reaches the badge through the live stream.
    await as(orbit)("scout", `new Something from an agent --board ${board.slug}`);
    await expect(bellOf(page).locator(".bell-badge")).toHaveCount(1, { timeout: 10_000 });
  });

  test("something unread and nothing waiting shows the purple dot, and the name carries the count", async ({ page, orbit }) => {
    const board = await orbit.board("Harbor Lights");
    await as(orbit)("juniper", `new Tide table copy --board ${board.slug}`);
    await as(orbit)("juniper", `new Playlist page --board ${board.slug}`);
    const server = await counts(orbit);
    expect(server.waiting).toBe(0);
    expect(server.unread).toBeGreaterThan(0);
    await openBoard(page, orbit, board.slug);
    const badge = bellOf(page).locator(".bell-badge");
    await expect(badge).toHaveCount(1);
    await expect(badge).toHaveAttribute("data-tone", "new");
    await expect(badge).toHaveAttribute("data-dot", "");
    expect(await badge.textContent(), "a dot carries no digits").toBe("");
    expect(numbers(await bellOf(page).getAttribute("aria-label")), "the name says how many are new").toEqual([server.unread]);
  });

  test("lines that wait show their count in gold, and the name carries both numbers", async ({ page, orbit }) => {
    await seedMix(orbit);
    const server = await counts(orbit);
    expect(server.waiting).toBe(2);
    expect(server.unread, "something is unread as well").toBeGreaterThan(0);
    await openBoard(page, orbit, "harbor-lights");
    const badge = bellOf(page).locator(".bell-badge");
    await expect(badge).toHaveAttribute("data-tone", "waiting");
    await expect(badge).not.toHaveAttribute("data-dot", /.*/);
    await expect(badge).toHaveText("2");
    expect(numbers(await bellOf(page).getAttribute("aria-label")), "the name says waiting and new, both").toEqual(numbers(`${server.waiting} ${server.unread}`));
  });

  test("past nine waiting the badge reads 9+ and the name keeps the exact number", async ({ page, orbit }) => {
    const board = await orbit.board("Harbor Lights");
    const write = as(orbit);
    for (let n = 1; n <= 11; n++) {
      await write("wren", `new Question card ${n} --board ${board.slug}`);
      await write("wren", `take ${board.slug}#${n}`);
      await write("wren", `ask ${board.slug}#${n}`, `Which of ${n}?`);
    }
    const server = await counts(orbit);
    expect(server.waiting).toBe(11);
    await openBoard(page, orbit, board.slug);
    const badge = bellOf(page).locator(".bell-badge");
    await expect(badge).toHaveAttribute("data-tone", "waiting");
    await expect(badge).toHaveText("9+");
    expect(numbers(await bellOf(page).getAttribute("aria-label"))).toEqual(numbers(`${server.waiting} ${server.unread}`));
  });

  // ---------------------------------------------------------------- opening is seeing

  test("opening the panel marks everything seen once, as soon as the list arrives; waiting stays and the lines new at opening stay new while it is open", async ({ page, orbit }) => {
    const { harbor } = await seedMix(orbit);
    const before = await counts(orbit);
    const items = (await orbit.get("/api/notifications?limit=100")).items;
    const newAtOpening = items.filter((item) => !item.read).length;
    expect(before.unread).toBeGreaterThan(0);
    expect(newAtOpening).toBeGreaterThan(0);

    const seenCalls = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/api/notifications/seen")) seenCalls.push(request.postDataJSON());
    });
    await openBoard(page, orbit, harbor.slug);
    expect(seenCalls, "nothing is seen before the panel opens").toEqual([]);

    const listed = page.waitForResponse(LIST_READ);
    const seenAsked = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/api/notifications/seen"));
    await bellOf(page).click();
    const list = await (await listed).json();
    const asked = await seenAsked;
    expect(list.cursor, "the list names its cursor").toBeTruthy();
    expect(asked.postDataJSON(), "seen is called with the list's cursor").toEqual({ cursor: list.cursor });

    // The server's position moved: unread is 0, waiting stays. The badge follows the answer.
    await expect.poll(() => counts(orbit)).toEqual({ unread: 0, waiting: before.waiting });
    await expect(bellOf(page).locator(".bell-badge")).toHaveText(String(before.waiting));
    await expect.poll(async () => numbers(await bellOf(page).getAttribute("aria-label"))).toEqual([before.waiting]);
    const panel = panelOf(page);
    await expect(panel.locator(".bell-line[data-new]"), "the lines new at opening stay marked new").toHaveCount(newAtOpening);
    await expect(panel.locator('.bell-group[data-group="waiting"] .bell-line')).toHaveCount(before.waiting);
    expect(seenCalls, "one call for one list").toHaveLength(1);

    // A line that arrives while the panel is open shows as new and is seen too; the earlier ones stay new.
    await as(orbit)("scout", `new Arrived while open --board ${harbor.slug}`);
    const arrived = panel.locator(".bell-line", { hasText: "Arrived while open" });
    await expect(arrived).toHaveAttribute("data-new", "", { timeout: 10_000 });
    await expect(panel.locator(".bell-line[data-new]")).toHaveCount(newAtOpening + 1);
    await expect.poll(() => counts(orbit)).toEqual({ unread: 0, waiting: before.waiting });

    // The position is the server's: opened again after a reload, nothing is new.
    await bellOf(page).focus();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await openBoard(page, orbit, harbor.slug);
    const again = await openPanel(page);
    expect(await again.locator(".bell-line").count(), "the lines are still listed").toBeGreaterThan(newAtOpening);
    await expect(again.locator(".bell-line[data-new]")).toHaveCount(0);
  });

  // ---------------------------------------------------------------- clicks and Escape

  test("a click on a line closes the panel, returns focus to the bell and opens the card by its address on its own board; a click with a modifier keeps the browser's way", async ({ page, context, orbit }) => {
    const { harbor, moss } = await seedMix(orbit);
    await openBoard(page, orbit, harbor.slug);
    const panel = await openPanel(page);
    const line = panel.locator('.bell-line[data-kind="card.ask"]', { hasText: "Import the trail list" });
    const href = await line.getAttribute("href");
    expect(new URL(href, page.url()).hash, "the line is a link to its card, on the board it lives on").toMatch(new RegExp(`^#/b/${moss.slug}/t/`));

    // A modifier click is the browser's: the panel and the page stay as they were.
    const opened = [];
    context.on("page", (extra) => opened.push(extra));
    const hashBefore = new URL(page.url()).hash;
    await line.click({ modifiers: ["ControlOrMeta"] });
    await expect(panel).toBeVisible();
    expect(new URL(page.url()).hash).toBe(hashBefore);
    await expect(drawer(page)).toBeHidden();
    for (const extra of opened) await extra.close().catch(() => {});

    // A plain click: the panel closes, focus passes by the bell, the card opens on its own board.
    await line.click();
    await expect(panel).toHaveCount(0);
    await expect.poll(() => new URL(page.url()).hash).toBe(new URL(href, page.url()).hash);
    await expect(drawer(page)).toBeVisible();
    await expect(drawer(page).getByText("Import the trail list").first()).toBeVisible();
    // Opening a card from anywhere leaves focus where it was (a card on the board keeps it too), so here it stays on the bell.
    await expect(bellOf(page), "focus went back to the bell").toBeFocused();
  });

  test("Escape closes the panel with focus on the bell and leaves an open card open", async ({ page, orbit }) => {
    await seedMix(orbit);
    const item = (await orbit.get("/api/notifications?limit=100")).items.find((i) => i.title === "Tide table copy");
    const hash = item.href.slice(item.href.indexOf("#"));
    await fresh(page, `${orbit.base}/${hash}`);
    await expect(drawer(page)).toBeVisible();
    await expect(bellOf(page)).toBeVisible();
    const panel = await openPanel(page, { byKey: true });
    await expect(panel).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(bellOf(page)).toBeFocused();
    await expect(drawer(page), "the card behind stays open").toBeVisible();
    expect(new URL(page.url()).hash).toBe(hash);

    // The control: with no panel open, the same key closes the card.
    await page.keyboard.press("Escape");
    await expect(drawer(page)).toBeHidden();
  });

  // ---------------------------------------------------------------- offline and failed reads

  test("offline the panel keeps the lines it last had and offers no retry; online again it has none of that", async ({ page, context, orbit }) => {
    const { harbor } = await seedMix(orbit);
    await openBoard(page, orbit, harbor.slug);
    let panel = await openPanel(page);
    const had = await panel.locator(".bell-line").count();
    expect(had).toBeGreaterThan(0);
    await expect(panel.getByRole("status"), "online there is no note").toHaveCount(0);
    await bellOf(page).focus();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);

    await context.setOffline(true);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await bellOf(page).click();
    panel = panelOf(page);
    await expect(panel.getByRole("status"), "a note says Orbit can't be reached").toHaveCount(1);
    await expect(panel).toHaveAttribute("aria-busy", "false");
    await expect(panel.locator(".bell-line"), "the lines it last had stay").toHaveCount(had);
    await expect(panel.getByRole("button", { name: /again/i }), "offline is not a failed read: there is nothing to retry").toHaveCount(0);

    await context.setOffline(false);
    await bellOf(page).focus();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
    await bellOf(page).click();
    await expect(panelOf(page).locator(".bell-line")).toHaveCount(had);
    await expect(panelOf(page).getByRole("status")).toHaveCount(0);
  });

  test("a failed read offers Try again, which reads the list again", async ({ page, orbit }) => {
    const { harbor } = await seedMix(orbit);
    await openBoard(page, orbit, harbor.slug);
    await page.route(/\/api\/notifications\?limit=30(&|$)/, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: "made-up failure" }) }));
    let reads = 0;
    page.on("request", (request) => {
      if (LIST_READ({ url: () => request.url(), request: () => request })) reads++;
    });
    await bellOf(page).click();
    const panel = panelOf(page);
    const retry = panel.getByRole("button", { name: /again/i });
    await expect(retry).toBeVisible();
    await expect(panel.locator(".bell-line"), "nothing was read, so nothing shows").toHaveCount(0);
    expect(reads).toBe(1);

    await page.unroute(/\/api\/notifications\?limit=30(&|$)/);
    await retry.click();
    await expect(panel.locator(".bell-line").first()).toBeVisible();
    expect(reads, "one more read, made by the button").toBe(2);
    await expect(retry).toHaveCount(0);
  });
});

// ---------------------------------------------------------------- the phone

test.describe("the bell on a phone", () => {
  test.skip(({ target }) => target !== "full", "the browser edition has no bell");
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the panel is a sheet over the page, out of the top bar, with a close button that closes it", async ({ page, orbit }) => {
    const { harbor } = await seedMix(orbit);
    await openBoard(page, orbit, harbor.slug);
    const listed = page.waitForResponse(LIST_READ);
    // `force`: WebKit never calls a page with a moving sky stable.
    await bellOf(page).tap({ force: true });
    await listed;
    const panel = panelOf(page);
    await expect(panel).toHaveAttribute("aria-busy", "false");
    const shape = await panel.evaluate((el) => ({
      inBody: el.parentElement === document.body,
      inBar: Boolean(el.closest("header")),
      position: getComputedStyle(el).position,
      box: (({ x, y, width, height }) => ({ x, y, width, height }))(el.getBoundingClientRect()),
      view: { width: innerWidth, height: innerHeight }
    }));
    expect(shape.inBody, "placed in the page's body: the top bar's blur would hold it").toBe(true);
    expect(shape.inBar).toBe(false);
    expect(shape.position).toBe("fixed");
    expect(shape.box.x).toBeLessThanOrEqual(1);
    expect(shape.box.y).toBeLessThanOrEqual(1);
    expect(shape.box.width).toBeGreaterThanOrEqual(shape.view.width - 1);
    expect(shape.box.height).toBeGreaterThanOrEqual(shape.view.height - 1);
    expect(await panel.locator(".bell-line").count(), "its list is in it").toBeGreaterThan(0);

    const close = panel.getByRole("button", { name: /close/i });
    await expect(close).toBeVisible();
    await close.tap({ force: true });
    await expect(panel).toHaveCount(0);
    await expect(bellOf(page), "focus is back on the bell").toBeFocused();
  });

  test("axe finds nothing on the open sheet, whose close button shows only here", async ({ page, orbit }) => {
    const { harbor } = await seedMix(orbit);
    await openBoard(page, orbit, harbor.slug);
    const listed = page.waitForResponse(LIST_READ);
    await bellOf(page).tap({ force: true });
    await listed;
    const panel = panelOf(page);
    await expect(panel).toHaveAttribute("aria-busy", "false");
    await expect(panel.locator(".bell-close"), "the button the desktop panel hides").toBeVisible();
    await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const result = await new AxeBuilder({ page }).include("#bellPanel").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(result.passes.length, "the scan checked something").toBeGreaterThan(5);
    expect(result.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
});

// ---------------------------------------------------------------- motion

test.describe("the bell's motion", () => {
  test.skip(({ target }) => target !== "full", "the browser edition has no bell");

  /** How many animations the badge and the panel run, once both are on the page. */
  async function animations(page) {
    const badge = bellOf(page).locator(".bell-badge");
    await expect(badge).toHaveCount(1);
    const onBadge = await badge.evaluate((el) => el.getAnimations().length);
    const panel = await openPanel(page);
    return { badge: onBadge, panel: await panel.evaluate((el) => el.getAnimations().length) };
  }

  // Each mode is a way of asking for no motion; `plain` is the control that shows the check can see motion.
  const MODES = [
    { name: "the operating system's reduced motion", query: "", reduced: true },
    { name: "Orbit's own reduced motion", query: "?motion=reduce", reduced: false },
    { name: "capture mode", query: "?shot", reduced: false }
  ];

  test("with motion on, the badge arrives and the panel opens with an animation (the control)", async ({ page, orbit }) => {
    const { harbor } = await seedMix(orbit);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openBoard(page, orbit, harbor.slug);
    const running = await animations(page);
    expect(running.badge, "the badge's pop").toBeGreaterThan(0);
    expect(running.panel, "the panel's drop-in").toBeGreaterThan(0);
  });

  for (const mode of MODES) {
    test(`under ${mode.name} the badge and the panel start no animation`, async ({ page, orbit }) => {
      const { harbor } = await seedMix(orbit);
      await page.emulateMedia({ reducedMotion: mode.reduced ? "reduce" : "no-preference" });
      await openBoard(page, orbit, harbor.slug, mode.query);
      if (mode.query === "?shot") expect(await page.evaluate(() => document.documentElement.hasAttribute("data-shot")), "capture mode is on").toBe(true);
      expect(await animations(page)).toEqual({ badge: 0, panel: 0 });
    });
  }
});

// ---------------------------------------------------------------- gold

/** Colours as the page computes them: [r, g, b] from "rgb(…)" or "rgba(…)". */
const rgbOf = (css) => (/rgba?\(([^)]+)\)/.exec(css)?.[1] ?? "").split(",").slice(0, 3).map((n) => Number(n));
const luminance = ([r, g, b]) => {
  const [lr, lg, lb] = [r, g, b].map((c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** Hue in degrees. */
const hueOf = ([r, g, b]) => {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const d = max - Math.min(x, y, z);
  if (!d) return 0;
  const h = max === x ? ((y - z) / d) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return (h * 60 + 360) % 360;
};

test.describe("the bell's gold", () => {
  test.skip(({ target }) => target !== "full", "the browser edition has no bell");

  for (const theme of ["light", "dark"]) {
    test(`gold means waiting everywhere it shows, ${theme}: the bell's badge, heading, chip and ring, and the quick menu's satellite, title and activity`, async ({ page, context, orbit }) => {
      const { harbor } = await seedMix(orbit);
      await chooseTheme(context, theme);
      await openBoard(page, orbit, harbor.slug, "?motion=reduce");
      const style = (locator, prop) => locator.first().evaluate((el, name) => getComputedStyle(el)[name], prop);

      // The quick menu's waiting marks.
      await page.getByRole("button", { name: "Quick menu", exact: true }).click();
      const menu = page.getByRole("dialog", { name: "Quick menu" });
      await expect(menu.locator('.qm-sat[data-state="waiting"]').first()).toBeVisible();
      const qm = {
        satellite: rgbOf(await style(menu.locator('.qm-sat[data-state="waiting"]'), "backgroundColor")),
        title: rgbOf(await style(menu.locator('.qm-group-title[data-state="waiting"]'), "color")),
        activity: rgbOf(await style(menu.locator('.qm-activity[data-state="waiting"]'), "color"))
      };
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);

      // The bell's.
      const panel = await openPanel(page);
      const waitingLine = panel.locator(".bell-line[data-waiting]").first();
      const bell = {
        badgeFill: await style(bellOf(page).locator('.bell-badge[data-tone="waiting"]'), "backgroundImage"),
        badgeInk: rgbOf(await style(bellOf(page).locator('.bell-badge[data-tone="waiting"]'), "color")),
        heading: rgbOf(await style(panel.locator('.bell-group[data-group="waiting"] .bell-group-title'), "color")),
        chip: rgbOf(await style(panel.locator(".bell-needs"), "color")),
        ring: await style(waitingLine.locator(".bell-who"), "boxShadow"),
        ground: rgbOf(await style(panel, "backgroundColor"))
      };

      // One colour for the words: the heading, the chip, the menu's title and its activity.
      expect(bell.heading.length).toBe(3);
      expect(bell.chip, "the chip takes the heading's gold").toEqual(bell.heading);
      expect(qm.title, "the menu's title takes the same gold").toEqual(bell.heading);
      expect(qm.activity).toEqual(bell.heading);
      // One colour for the marks: the satellite and the ring round a waiting line's initial.
      expect(qm.satellite.length).toBe(3);
      const ring = /rgba?\([^)]+\)/.exec(bell.ring)?.[0];
      expect(rgbOf(ring), "the ring takes the satellite's gold").toEqual(qm.satellite);
      // The badge is a coin of that gold, never orange: every stop of its fill sits in gold's hues.
      const stops = [...bell.badgeFill.matchAll(/rgba?\([^)]+\)/g)].map((m) => rgbOf(m[0]));
      expect(stops.length, "a gradient with stops").toBeGreaterThanOrEqual(2);
      for (const stop of stops) {
        expect(hueOf(stop), `fill ${stop}`).toBeGreaterThanOrEqual(38);
        expect(hueOf(stop), `fill ${stop}`).toBeLessThanOrEqual(52);
      }
      expect(hueOf(qm.satellite)).toBeGreaterThanOrEqual(38);
      expect(hueOf(qm.satellite)).toBeLessThanOrEqual(52);
      expect(contrast(bell.badgeInk, stops[Math.floor(stops.length / 2)]), "the digits on the coin").toBeGreaterThanOrEqual(4.5);
      // Gold words read at 4.5:1 or more on the panel's own ground.
      expect(contrast(bell.heading, bell.ground), "gold text on the panel").toBeGreaterThanOrEqual(4.5);
      // The control: the theme really is the one asked for, so these were read per theme (gold is deep by day and bright by night).
      expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      if (theme === "light") expect(luminance(bell.heading)).toBeLessThan(0.25);
      else expect(luminance(bell.heading)).toBeGreaterThan(0.5);
    });
  }
});

// ---------------------------------------------------------------- axe

test.describe("the bell's accessibility", () => {
  test.skip(({ target }) => target !== "full", "the browser edition has no bell");

  for (const theme of ["light", "dark"]) {
    test(`axe finds nothing on the open panel, ${theme}`, async ({ page, context, orbit }) => {
      const { harbor } = await seedMix(orbit);
      await chooseTheme(context, theme);
      await openBoard(page, orbit, harbor.slug);
      const panel = await openPanel(page);
      // Contrast read while the drop-in's opacity is still moving would read a blend.
      await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      const result = await new AxeBuilder({ page }).include("#bellPanel").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(result.passes.length, "the scan checked something").toBeGreaterThan(5);
      expect(result.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    });
  }
});
