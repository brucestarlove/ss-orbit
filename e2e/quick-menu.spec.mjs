// The quick menu (the logo's menu): agents' sessions across every board,
// pinned and recent boards, the links of the board in view. Seeded with seven boards and sessions
// written by named agents over HTTP (as MCP clients write) and through the
// `orbit` bin (another process): two waiting for a person (an ask, a finish
// into Review), three working, one finished (a person moved the card on).
// Full edition only: sessions need `orbit run`.

import { expect, fresh, test } from "./support/fixtures.mjs";

const BOARDS = ["Lantern Garden", "Tidepool Radio", "Quiet Kiln", "Paper Comet", "Moss Atlas", "Harbor Lights", "Glass Orchard"];
const CONFIG = "starscape.quickMenu.config";
const DISMISSED = "starscape.quickMenu.dismissed";
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

async function seed(orbit) {
  for (const name of BOARDS) await orbit.board(name);
  const as = (agent, command, text) => orbit.cmd(command, { text, agent });
  // Oldest first, so Recent Boards (every unpinned board, last active first) reads Lantern Garden,
  // Paper Comet, Tidepool Radio, Quiet Kiln, Moss Atlas, then the two never opened by name.
  await as("juniper", "new Tide table copy --board harbor-lights");
  await as("juniper", "note harbor-lights#1", "First draft of the tide table is in.");
  await as("wren", "new Import the trail list --board moss-atlas");
  await as("wren", "take moss-atlas#1");
  await as("wren", "ask moss-atlas#1", "Which trails first?");
  await orbit.cmd("move moss-atlas#1 Done");
  await as("moth", "new Temperature chart for the first firing --board quiet-kiln");
  await as("moth", "take quiet-kiln#1");
  await as("moth", "finish quiet-kiln#1", "Chart drawn from the kiln log.");
  await as("juniper", "new Playlist page --board tidepool-radio");
  await as("juniper", "take tidepool-radio#1");
  await as("juniper", "ask tidepool-radio#1", "Should the playlist page show drafts too?");
  await orbit.cli(["new", "Cover sizes for the zine", "--board", "paper-comet"], { agent: "pilot" });
  await as("wren", "new Fix the empty lane hint --board lantern-garden");
  await as("wren", "take lantern-garden#1");
}

/** Console errors and warnings, and page errors. */
function watchConsole(page) {
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

async function useTheme(context, theme) {
  await context.addInitScript((t) => { try { localStorage.setItem("starscape-theme", t); } catch { /* about:blank */ } }, theme);
}

const settle = (page) => page.waitForTimeout(380);
const logo = (page) => page.getByRole("button", { name: "Quick menu", exact: true });
const menu = (page) => page.getByRole("dialog", { name: "Quick menu" });
const section = (page, name) => menu(page).getByRole("region", { name, exact: true });
const config = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "null"), CONFIG);
const focusInMenu = (page) => menu(page).evaluate((card) => card.contains(document.activeElement));
const focusedName = (page) => page.evaluate(() => {
  const a = document.activeElement;
  return a ? a.getAttribute("aria-label") || a.textContent.trim() : null;
});
const sessionLink = (page, agent, board) => section(page, "Sessions").getByRole("link", { name: new RegExp(`^${agent} .*${board}`) });
const sessionRow = (page, agent, board) => section(page, "Sessions").getByRole("listitem").filter({ has: page.getByRole("link", { name: new RegExp(`^${agent} .*${board}`) }) });

async function openMenu(page) {
  await logo(page).click();
  await expect(menu(page)).toBeVisible();
  await settle(page);
}

/** Every text in the menu meets WCAG AA against what's painted behind it. */
function contrast(page) {
  return menu(page).evaluate((card) => {
    const parse = (c) => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return [0, 0, 0, 0];
      const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    };
    const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
    const lum = (c) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const base = parse(getComputedStyle(card).backgroundColor);
    const low = [];
    let measured = 0;
    for (const el of card.querySelectorAll("*")) {
      if (el.closest("[hidden], [aria-hidden='true']")) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const rect = el.getBoundingClientRect();
      // Text for screen readers only (a 1 px clipped box) isn't painted.
      if (!own || !el.getClientRects().length || rect.width <= 1 || rect.height <= 1) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden") continue;
      const chain = [];
      for (let e = el; e && e !== card; e = e.parentElement) chain.push(parse(getComputedStyle(e).backgroundColor));
      let bg = base;
      for (let i = chain.length - 1; i >= 0; i--) if (chain[i][3] > 0) bg = over(chain[i], bg);
      const fg = over(parse(cs.color), bg);
      const [l1, l2] = [lum(fg), lum(bg)];
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const size = parseFloat(cs.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
      measured++;
      if (ratio < (large ? 3 : 4.5)) low.push(`"${el.textContent.trim().slice(0, 24)}" ${ratio.toFixed(2)}`);
    }
    return { low, measured };
  });
}

/**
 * Animations a step starts in the menu (the dialog and its siblings, the
 * backdrop), and the longest one's duration. The rest of Orbit's motion, a
 * live redraw of the board included, is outside the count.
 */
async function animationsFrom(page, step) {
  await page.evaluate(() => { window.__before = new Set(document.getAnimations()); });
  await step();
  return page.evaluate(() => {
    const card = [...document.querySelectorAll("[role=dialog]")].find((el) => el.getAttribute("aria-label") === "Quick menu" || el.querySelector("h2")?.textContent === "Quick menu");
    const mine = (el) => Boolean(el && card && (card.contains(el) || el.parentElement === card.parentElement));
    const fresh = document.getAnimations().filter((a) => !window.__before.has(a) && mine(a.effect?.target));
    const longest = Math.max(0, ...fresh.map((a) => {
      const t = a.effect.getTiming();
      return typeof t.duration === "number" && Number.isFinite(t.iterations) ? t.duration : 0;
    }));
    return { n: fresh.length, longest };
  });
}

for (const [vp, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
  for (const theme of ["light", "dark"]) {
    test.describe(`${vp} ${theme}`, () => {
      test.use({ viewport, colorScheme: theme, hasTouch: vp === "phone" });

      test("opens as a modal dialog in the viewport, focus on the first waiting session, AA text, Escape back to the logo", async ({ page, context, orbit }) => {
        await useTheme(context, theme);
        await seed(orbit);
        const errors = watchConsole(page);
        await fresh(page, orbit.boardUrl("lantern-garden"));
        await expect(logo(page)).toHaveAttribute("aria-haspopup", "dialog");
        await expect(logo(page)).toHaveAttribute("aria-expanded", "false");
        const controls = await logo(page).getAttribute("aria-controls");
        await openMenu(page);
        expect(await menu(page).evaluate((card, id) => card.id === id, controls), "the logo names the dialog it controls").toBe(true);
        await expect(menu(page)).toHaveAttribute("aria-modal", "true");
        await expect(logo(page)).toHaveAttribute("aria-expanded", "true");
        const box = await menu(page).boundingBox();
        expect(box.y >= 0 && box.x >= 0 && box.x + box.width <= viewport.width + 0.5 && box.y + box.height <= viewport.height + 0.5, `opens inside the viewport: ${JSON.stringify(box)}`).toBe(true);
        const waiting = section(page, "Sessions").getByRole("list").first().getByRole("link").first();
        await expect(waiting, "focus lands on the first session waiting for you").toBeFocused();
        await expect(waiting).toHaveAccessibleName(/finished|asked/);

        const tabs = menu(page).getByRole("tab");
        if (vp === "desktop") {
          await expect(tabs, "three columns, no tabs").toHaveCount(0);
          // Pinned Boards and Recent Boards share the middle column.
          const xs = await Promise.all(["Sessions", "Pinned Boards", "Related Links"].map(async (name) => Math.round((await section(page, name).boundingBox()).x)));
          expect(new Set(xs).size, `Sessions, the boards and Related Links side by side: ${xs}`).toBe(3);
          const [pinnedAt, recentAt] = await Promise.all(["Pinned Boards", "Recent Boards"].map(async (name) => Math.round((await section(page, name).boundingBox()).x)));
          expect(recentAt, "Recent Boards stands in Pinned Boards' column").toBe(pinnedAt);
          await expect(section(page, "Sessions").getByRole("heading", { level: 4 }), "sessions in all three groups, in order").toHaveText([/^Waiting for you/, /^Working now/, /^Finished/]);
          const recent = section(page, "Recent Boards");
          for (const words of ["wren working", "juniper waiting", "pilot working"]) await expect(recent, "rows say liveness in words").toContainText(words);
        } else {
          await expect(tabs, "one column with a tab per column").toHaveCount(3);
        }
        let low = await contrast(page);
        expect(low.low, `every text meets AA (${low.measured} measured)`).toEqual([]);
        expect(low.measured).toBeGreaterThan(vp === "desktop" ? 20 : 8);
        await menu(page).getByRole("button", { name: "Edit" }).click();
        await settle(page);
        low = await contrast(page);
        expect(low.low, "Edit's text meets AA too").toEqual([]);
        await menu(page).getByRole("button", { name: "Done" }).click();
        await settle(page);
        await page.keyboard.press("Escape");
        await expect(menu(page), "Escape closes it").toBeHidden();
        await expect(logo(page), "focus back on the logo").toBeFocused();
        await expect(logo(page)).toHaveAttribute("aria-expanded", "false");
        expect(errors, "no console errors or warnings").toEqual([]);
      });
    });
  }
}

test.describe("desktop", () => {
  test.use({ viewport: DESKTOP, colorScheme: "dark" });

  test("pin and unpin, dismiss and undo, outside clicks, Edit, the keyboard, motion, and going somewhere", async ({ page, context, orbit }) => {
    await useTheme(context, "dark");
    await seed(orbit);
    const errors = watchConsole(page);
    await fresh(page, orbit.boardUrl("lantern-garden"));
    await openMenu(page);
    await logo(page).click();
    await expect(menu(page), "the logo toggles it closed").toBeHidden();

    await logo(page).click();
    await expect(menu(page), "the logo opens it again").toBeVisible();
    await settle(page);

    // Pin from Recent Boards, then unpin; focus travels with the row.
    const pinned = section(page, "Pinned Boards").getByRole("listitem");
    await expect(pinned).toHaveCount(0);
    await section(page, "Recent Boards").getByRole("button", { name: "Pin Moss Atlas" }).click();
    await settle(page);
    await expect(pinned, "pin moves Moss Atlas from Recent Boards into Pinned Boards").toHaveCount(1);
    await expect(section(page, "Pinned Boards")).toContainText("Moss Atlas");
    await expect(section(page, "Recent Boards").getByRole("link", { name: /^Moss Atlas/ })).toHaveCount(0);
    const pin = section(page, "Pinned Boards").getByRole("button", { name: /Moss Atlas/ });
    await expect(pin, "focus travels with the row's pin").toBeFocused();
    await expect(pin, "the pin button says it is pressed").toHaveAttribute("aria-pressed", "true");
    const cfg = await config(page);
    expect(cfg?.version, "the pin is saved as version 1").toBe(1);
    expect(cfg.pins, "with its app, place and board").toContainEqual(expect.objectContaining({ app: "orbit", place: "this-computer", board: "moss-atlas" }));
    await page.keyboard.press("Enter");
    await settle(page);
    await expect(pinned, "unpin from the keyboard").toHaveCount(0);
    const recentPin = section(page, "Recent Boards").getByRole("button", { name: "Pin Moss Atlas" });
    await expect(recentPin, "moves it back to Recent Boards, focus on its pin").toBeFocused();

    // Dismiss with the x, then Undo; then Show them again.
    const rows = section(page, "Sessions").getByRole("listitem");
    const before = await rows.count();
    const moth = sessionRow(page, "moth", "Quiet Kiln");
    const x = moth.getByRole("button", { name: "Dismiss moth on Quiet Kiln" });
    await moth.hover();
    await expect.poll(async () => Number(await x.evaluate((el) => getComputedStyle(el).opacity)), { message: "the x shows on hover" }).toBeGreaterThan(0.5);
    await x.click();
    await settle(page);
    await expect(rows, "x dismisses the session and the list closes the gap").toHaveCount(before - 1);
    await expect(moth).toHaveCount(0);
    const mothId = (await orbit.get("/api/sessions")).sessions.find((s) => s.agent === "moth").id;
    expect(await page.evaluate((key) => localStorage.getItem(key), DISMISSED), "the dismissal is stored in this browser").toContain(mothId);
    expect(await focusedName(page), "focus lands on the next row's x").toMatch(/^Dismiss /);
    const undo = menu(page).getByRole("button", { name: "Undo" });
    await expect(undo, "Undo is offered").toBeVisible();
    await undo.click();
    await settle(page);
    await expect(rows, "Undo brings it back").toHaveCount(before);
    await expect(x, "focus on its x").toBeFocused();
    await x.click();
    await page.waitForTimeout(5400);
    await expect(undo, "Undo goes after five seconds").toHaveCount(0);
    await expect(section(page, "Sessions"), "the foot counts what's dismissed").toContainText("1 dismissed in this browser");
    await menu(page).getByRole("button", { name: "Show them again" }).click();
    await settle(page);
    await expect(rows, "Show them again brings every dismissed session back").toHaveCount(before);
    await expect(section(page, "Sessions")).not.toContainText("dismissed in this browser");

    // A drag that starts inside and ends outside keeps the menu open. Focus moving through the
    // rows has scrolled the Sessions column by now: start from its top.
    await page.evaluate(() => document.querySelectorAll(".qm-col").forEach((col) => { col.scrollTop = 0; }));
    const meta = await section(page, "Sessions").getByText(/^\d+ waiting/).boundingBox();
    await page.mouse.move(meta.x + 2, meta.y + meta.height / 2);
    await page.mouse.down();
    await page.mouse.move(meta.x + 300, meta.y + 200, { steps: 6 });
    await page.mouse.move(1200, 760, { steps: 6 });
    await page.mouse.up();
    await settle(page);
    await expect(menu(page), "a drag from inside to outside keeps the menu open").toBeVisible();
    expect(await page.evaluate(() => String(getSelection()).length), "and the selection survives for copying").toBeGreaterThan(0);
    await page.mouse.click(1200, 760);
    await expect(menu(page), "a press that starts and ends outside closes it").toBeHidden();

    // Edit: arrows at the ends, a drag across columns, a drag let go outside.
    await openMenu(page);
    await menu(page).getByRole("button", { name: "Edit" }).click();
    await settle(page);
    const control = (name) => menu(page).getByRole("button", { name, exact: true });
    // The default: Sessions | Pinned Boards over Recent Boards | Related Links alone.
    await expect(control("Move Pinned Boards up"), "edit arrows are disabled exactly at the ends").toBeDisabled();
    await expect(control("Move Pinned Boards down")).toBeEnabled();
    await expect(control("Move Recent Boards up")).toBeEnabled();
    await expect(control("Move Recent Boards down")).toBeDisabled();
    await expect(control("Move Related Links up"), "alone in its column: neither way").toBeDisabled();
    await expect(control("Move Related Links down")).toBeDisabled();
    await expect(control("Move Sessions to the column on the left")).toBeDisabled();
    await expect(control("Move Related Links to the column on the right")).toBeDisabled();
    await expect(control("Move Related Links to the column on the left")).toBeEnabled();
    await expect(control("Move Recent Boards to the column on the right")).toBeEnabled();
    await expect(control("Move Recent Boards to the column on the left")).toBeEnabled();
    const switches = menu(page).getByRole("switch");
    await expect(switches, "each section has a switch").toHaveCount(4);
    for (const s of await switches.all()) await expect(s, "on").toBeChecked();

    // The grip has no role (it's aria-hidden; the arrows are its keyboard twin), so it's found by what it moves.
    const grip = await menu(page).locator('[data-grip="sessions"]').boundingBox();
    const column3 = await menu(page).getByRole("list").nth(2).boundingBox();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(column3.x + column3.width / 2, column3.y + column3.height + 10, { steps: 10 });
    await page.mouse.move(1240, column3.y + column3.height + 12, { steps: 4 });
    await page.mouse.move(column3.x + column3.width / 2, column3.y + column3.height + 10, { steps: 4 });
    await page.mouse.up();
    await settle(page);
    expect((await config(page))?.sections?.find((s) => s.id === "sessions")?.column, "dragging Sessions to column 3 saves it").toBe(3);
    await expect(menu(page), "the drag didn't close the menu").toBeVisible();
    const grip2 = await menu(page).locator('[data-grip="recent"]').boundingBox();
    const column1 = await menu(page).getByRole("list").nth(0).boundingBox();
    await page.mouse.move(grip2.x + 10, grip2.y + 10);
    await page.mouse.down();
    await page.mouse.move(column1.x + column1.width / 2, column1.y + 20, { steps: 8 });
    await page.mouse.move(column1.x + column1.width / 2, 790, { steps: 8 }); // past the card's edge, below column 1
    await page.mouse.up();
    await settle(page);
    expect((await config(page))?.sections?.find((s) => s.id === "recent")?.column, "a section dragged past the card's edge drops at the last place shown").toBe(1);
    await expect(menu(page), "and the menu stays open").toBeVisible();

    // Keyboard: move down, hide with the switch. Sessions landed under Related Links in column 3.
    const orderBefore = ((await config(page))?.sections || []).map((s) => s.id).join();
    await control("Move Related Links down").focus();
    await page.keyboard.press("Enter");
    await settle(page);
    expect(((await config(page))?.sections || []).map((s) => s.id).join(), "Move down from the keyboard reorders").not.toBe(orderBefore);
    expect(await focusedName(page), "focus stays on a move control").toMatch(/^Move Related Links/);
    const showLinks = menu(page).getByRole("switch", { name: "Show Related Links" });
    await showLinks.focus();
    await page.keyboard.press("Space");
    await settle(page);
    await expect(showLinks, "the switch hides Related Links").not.toBeChecked();
    await menu(page).getByRole("button", { name: "Done" }).click();
    await settle(page);
    await expect(section(page, "Related Links"), "hidden sections stay out of the menu").toHaveCount(0);

    // Focus trap, Escape, Enter on the logo.
    for (let i = 0; i < 40; i++) await page.keyboard.press("Tab");
    expect(await focusInMenu(page), "Tab stays inside the menu").toBe(true);
    for (let i = 0; i < 7; i++) await page.keyboard.press("Shift+Tab");
    expect(await focusInMenu(page), "Shift+Tab stays inside too").toBe(true);
    await page.keyboard.press("Escape");
    await settle(page);
    await expect(logo(page), "Escape returns focus to the logo").toBeFocused();
    await page.keyboard.press("Enter");
    await settle(page);
    await expect(menu(page), "Enter on the logo opens it").toBeVisible();
    expect(await focusInMenu(page), "with focus inside").toBe(true);
    await menu(page).getByRole("button", { name: "Close quick menu" }).click();
    await settle(page);
    await expect(menu(page), "the close button closes it").toBeHidden();
    await expect(logo(page), "to the logo").toBeFocused();

    // Motion: animations under full motion, none under reduce.
    await openMenu(page);
    const firstPin = section(page, "Recent Boards").getByRole("button", { name: /^Pin / }).first();
    const pinName = await firstPin.getAttribute("aria-label");
    await page.evaluate(() => document.documentElement.setAttribute("data-motion", "full"));
    const full = await animationsFrom(page, () => firstPin.evaluate((b) => b.click()));
    await page.waitForTimeout(700);
    expect(full.n, "pinning animates under full motion").toBeGreaterThan(0);
    expect(full.longest, "each animation is under 250 ms").toBeLessThan(250);
    expect(full.longest).toBeGreaterThan(0);
    await page.evaluate(() => document.documentElement.setAttribute("data-motion", "reduce"));
    const unpin = menu(page).getByRole("button", { name: new RegExp(pinName.replace(/^Pin /, "")) }).first();
    const reduced = await animationsFrom(page, () => unpin.evaluate((b) => b.click()));
    expect(reduced.n, "nothing animates under reduced motion (Orbit's data-motion)").toBe(0);
    expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length), "and nothing runs at all, the satellites' breathing included").toBe(0);
    await page.evaluate(() => document.documentElement.removeAttribute("data-motion"));

    // Choosing a session goes to its card and closes the menu; choosing a board opens it.
    await sessionLink(page, "wren", "Lantern Garden").click();
    await settle(page);
    await expect(menu(page), "choosing a session closes the menu").toBeHidden();
    await expect(page, "and opens its card").toHaveURL(/#\/b\/lantern-garden\/t\//);
    await page.keyboard.press("Escape"); // the card's drawer
    await expect(page.locator("#drawer"), "Escape closes the card").toBeHidden();
    // From the keyboard now: after the drawer's slide-out, Playwright's WebKit can go seconds
    // without an animation frame (the drawer backdrop's full-screen blur; none with it off), and a
    // click waits on frames to see the target hold still. A key press needs none.
    await logo(page).focus();
    await page.keyboard.press("Enter");
    await expect(menu(page)).toBeVisible();
    await settle(page);
    await menu(page).getByRole("link", { name: /^Moss Atlas/ }).focus();
    await page.keyboard.press("Enter");
    await expect(page, "choosing a board opens it").toHaveURL(/#\/b\/moss-atlas$/);
    await expect(menu(page)).toBeHidden();
    expect(errors, "no console errors").toEqual([]);
  });

  test("the OS's reduced motion animates nothing, and data-motion=full wins over it", async ({ page, context, orbit }) => {
    await useTheme(context, "dark");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await seed(orbit);
    await fresh(page, orbit.boardUrl("lantern-garden"));
    const opening = await animationsFrom(page, async () => {
      await logo(page).click();
      await expect(menu(page)).toBeVisible();
    });
    expect(opening.n, "OS reduced motion: opening animates nothing").toBe(0);
    await page.keyboard.press("Escape");
    await expect(menu(page)).toBeHidden();
    await page.evaluate(() => document.documentElement.setAttribute("data-motion", "full"));
    const reopening = await animationsFrom(page, async () => {
      await logo(page).click();
      await expect(menu(page)).toBeVisible();
    });
    expect(reopening.n, "data-motion=full overrides the OS setting").toBeGreaterThan(0);
  });

  test("by the system's dark mode with no theme saved, the card and its buttons are the night ones", async ({ page, orbit }) => {
    await seed(orbit);
    const errors = watchConsole(page);
    await fresh(page, orbit.boardUrl("lantern-garden"));
    await openMenu(page);
    const look = async (locator) => locator.evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, shadow: getComputedStyle(el).boxShadow }));
    expect((await look(menu(page))).bg, "the night card").toBe("rgb(22, 33, 62)");
    expect((await look(menu(page).getByRole("button", { name: "Edit" }))).bg, "buttons keep the menu's own bare look").toBe("rgba(0, 0, 0, 0)");
    const pinLook = await look(section(page, "Recent Boards").getByRole("button", { name: /^Pin / }).first());
    expect(pinLook).toEqual({ bg: "rgba(0, 0, 0, 0)", shadow: "none" });
    expect((await contrast(page)).low, "every text meets AA").toEqual([]);
    expect(errors).toEqual([]);
  });

  test("sessions are fetched on open and every 30 seconds while open, picking up another process's write", async ({ page, orbit }) => {
    await seed(orbit);
    // The starfield draws every frame; under a fake clock that is 30 s of frames to run through.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.install();
    await fresh(page, orbit.boardUrl("lantern-garden"));
    let calls = 0;
    page.on("request", (r) => { if (r.url().includes("/api/sessions")) calls++; });
    await openMenu(page);
    expect(calls, "fetched when the menu opens").toBe(1);
    await orbit.cli(["new", "Glaze test tiles", "--board", "glass-orchard"], { agent: "kestrel" });
    await page.clock.runFor(31_000);
    await expect(sessionLink(page, "kestrel", "Glass Orchard"), "again after 30 seconds open, picking up a CLI write").toBeVisible();
    expect(calls).toBe(2);
    await page.keyboard.press("Escape");
    await page.clock.runFor(65_000);
    await page.waitForTimeout(200);
    expect(calls, "closed, it stops asking").toBe(2);
  });

  test("a newer config shows the defaults and is never written; version 1 keeps what it doesn't know", async ({ page, orbit }) => {
    await seed(orbit);
    await fresh(page, orbit.boardUrl("lantern-garden"));
    const newer = JSON.stringify({ version: 2, sections: [{ id: "sky", column: 1 }], pins: [{ project: "p1" }], extra: true });
    await page.evaluate(([key, v]) => localStorage.setItem(key, v), [CONFIG, newer]);
    await fresh(page, orbit.boardUrl("lantern-garden"));
    await openMenu(page);
    const regions = await menu(page).getByRole("region").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") || el.querySelector("h3")?.textContent));
    expect(regions, "a newer config: the menu shows its defaults, in column order").toEqual(["Sessions", "Pinned Boards", "Recent Boards", "Related Links"]);
    await section(page, "Recent Boards").getByRole("button", { name: /^Pin / }).first().click();
    await settle(page);
    expect(await page.evaluate((key) => localStorage.getItem(key), CONFIG), "and never writes over it").toBe(newer);

    const kept = JSON.stringify({ version: 1, sections: null, pins: [{ app: "nebula", place: "browser", project: "p_7f3a" }], theme: "nebula-only" });
    await page.evaluate(([key, v]) => localStorage.setItem(key, v), [CONFIG, kept]);
    await fresh(page, orbit.boardUrl("lantern-garden"));
    await openMenu(page);
    await section(page, "Recent Boards").getByRole("button", { name: /^Pin / }).first().click();
    await settle(page);
    const merged = await config(page);
    expect(merged.theme, "version 1 written back keeps fields it doesn't know").toBe("nebula-only");
    expect(merged.pins[0].project, "and pins").toBe("p_7f3a");
    expect(merged.pins).toHaveLength(2);
  });
});

test.describe("phone", () => {
  test.use({ viewport: PHONE, colorScheme: "light", hasTouch: true });

  test("a sheet under the logo: swipe to dismiss, tabs, Edit with big controls, a tap outside closes", async ({ page, context, orbit }) => {
    await useTheme(context, "light");
    await seed(orbit);
    const errors = watchConsole(page);
    await fresh(page, orbit.boardUrl("lantern-garden"));
    await openMenu(page);
    const card = await menu(page).boundingBox();
    const logoBox = await logo(page).boundingBox();
    expect(card.y >= logoBox.y + logoBox.height && card.y - (logoBox.y + logoBox.height) < 20, "the sheet drops from the top, under the logo").toBe(true);
    const under = await page.evaluate(() => {
      const el = document.elementFromPoint(200, 830);
      return { board: Boolean(el?.closest("main")), menu: Boolean(el?.closest("[role=dialog]")) };
    });
    expect(under, "over a backdrop: the board below can't be pressed").toEqual({ board: false, menu: false });
    const firstX = section(page, "Sessions").getByRole("button", { name: /^Dismiss / }).first();
    expect(Number(await firstX.evaluate((el) => getComputedStyle(el).opacity)), "the x is always shown").toBeGreaterThanOrEqual(0.75);
    await expect(menu(page).getByRole("tab").first(), "Sessions' tab counts who waits").toContainText("2");

    const rows = section(page, "Sessions").getByRole("listitem");
    const before = await rows.count();
    const swipe = (row, to, id) => row.evaluate((el, [distance, pointerId]) => {
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      const y = r.top + r.height / 2;
      const at = (type, x) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType: "touch", isPrimary: true, clientX: x, clientY: y }));
      at("pointerdown", r.left + 40);
      for (let x = 50; x <= distance; x += 30) at("pointermove", r.left + x);
      at("pointermove", r.left + distance);
      at("pointerup", r.left + distance);
    }, [to, id]);
    await swipe(sessionRow(page, "wren", "Moss Atlas"), 290, 7);
    await settle(page);
    await expect(rows, "a swipe dismisses a session").toHaveCount(before - 1);
    await expect(sessionRow(page, "wren", "Moss Atlas")).toHaveCount(0);
    await expect(menu(page), "the menu stays open after the swipe").toBeVisible();
    await expect(menu(page).getByRole("button", { name: "Undo" }), "Undo offered").toBeVisible();
    const pilot = sessionRow(page, "pilot", "Paper Comet");
    const pilotBefore = await pilot.boundingBox();
    await swipe(pilot, 70, 8);
    await settle(page);
    await expect(pilot, "a short swipe keeps the row").toHaveCount(1);
    expect((await pilot.boundingBox()).x, "and it snaps back").toBeCloseTo(pilotBefore.x, 0);

    const tab = (i) => menu(page).getByRole("tab").nth(i);
    await tab(1).tap();
    await settle(page);
    const panel = menu(page).getByRole("tabpanel");
    // The second tab holds both board sections.
    await expect(panel.getByRole("region", { name: "Pinned Boards" }), "a tab swaps the panel in place").toHaveCount(1);
    await expect(panel.getByRole("region", { name: "Recent Boards" })).toHaveCount(1);
    await expect(panel.getByRole("region", { name: "Sessions" })).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await settle(page);
    await expect(tab(2), "arrow keys move between tabs").toHaveAttribute("aria-selected", "true");
    await expect(tab(2)).toBeFocused();
    await page.keyboard.press("Home");
    await settle(page);
    await expect(tab(0), "Home goes to the first tab").toHaveAttribute("aria-selected", "true");

    await menu(page).getByRole("button", { name: "Edit" }).tap();
    await settle(page);
    await expect(menu(page).locator("[data-grip]").first(), "no drag handles in Edit").toBeHidden();
    const heights = await menu(page).getByRole("button").evaluateAll((els) => els.filter((b) => b.getClientRects().length).map((b) => b.getBoundingClientRect().height));
    expect(heights.length).toBeGreaterThan(10);
    expect(Math.round(Math.min(...heights)), "every control is at least 44 px tall").toBeGreaterThanOrEqual(44);
    const linksColumn = async () => (await config(page))?.sections?.find((s) => s.id === "nebula")?.column;
    await menu(page).getByRole("button", { name: "Move Related Links to the tab on the left" }).tap();
    await settle(page);
    expect(await linksColumn(), "Related Links moves to the tab on the left").toBe(2);
    await menu(page).getByRole("button", { name: "Move Related Links to the tab on the right" }).tap();
    await settle(page);
    expect(await linksColumn(), "and back").toBe(3);
    await menu(page).getByRole("switch", { name: "Show Related Links" }).tap();
    await settle(page);
    await menu(page).getByRole("button", { name: "Done" }).tap();
    await settle(page);
    await expect(menu(page).getByRole("tab"), "a hidden section leaves the tabs").toHaveCount(2);
    await page.touchscreen.tap(200, 830);
    await expect(menu(page), "a tap outside, on the backdrop, closes it").toBeHidden();
    expect(errors, "no console errors").toEqual([]);
  });
});

for (const [vp, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
  test.describe(vp, () => {
    test.use({ viewport, colorScheme: "light" });

    test("with no boards, each section says what will appear and when", async ({ page, context, orbit }) => {
      await useTheme(context, "light");
      const errors = watchConsole(page);
      await fresh(page, `${orbit.base}/`);
      await openMenu(page);
      await expect(menu(page), "Sessions says what will appear and when").toContainText("No boards yet, so no agents either. When an agent writes on one of your boards, its session shows here for two hours.");
      if (vp === "desktop") {
        await expect(section(page, "Pinned Boards").getByRole("listitem"), "Pinned Boards has no board to list").toHaveCount(0);
        await expect(section(page, "Pinned Boards").locator("[data-k=empty-pinned]"), "and says how boards arrive").toBeVisible();
        await expect(section(page, "Recent Boards").getByRole("listitem")).toHaveCount(0);
        await expect(section(page, "Recent Boards").locator("[data-k=empty-recent]"), "and Recent Boards says when they will").toBeVisible();
        await expect(section(page, "Related Links").locator("[data-act=open-link]"), "with no board in view, Related Links lists no link").toHaveCount(0);
        await expect(section(page, "Related Links").locator("[data-k=empty-links-board]"), "and says to open a board").toBeVisible();
      }
      await expect(menu(page).locator(".qm-notes"), "with no board in view, there is no notes row").toHaveCount(0);
      expect(await focusInMenu(page), "focus is inside").toBe(true);
      expect((await contrast(page)).low, "AA").toEqual([]);
      expect(errors).toEqual([]);
    });
  });
}

test("with one board and no sessions: all quiet, how to pin, the board marked Here, then every board pinned", async ({ page, orbit }) => {
  await orbit.board("Lantern Garden");
  await fresh(page, orbit.boardUrl("lantern-garden"));
  await openMenu(page);
  await expect(menu(page), "Sessions is quiet, and says when it fills").toContainText("All quiet. No agent has written on your boards in the last two hours.");
  await expect(section(page, "Pinned Boards").locator("[data-k=empty-pinned]"), "Pinned Boards says how to pin").toBeVisible();
  const recent = section(page, "Recent Boards");
  await expect(recent.getByRole("listitem"), "Recent shows the board").toHaveCount(1);
  await expect(recent.getByRole("link", { name: /^Lantern GardenHere/ }), "marked Here").toBeVisible();
  await recent.getByRole("button", { name: "Pin Lantern Garden" }).click();
  await settle(page);
  await expect(recent.getByRole("listitem"), "everything pinned: Recent Boards lists nothing").toHaveCount(0);
  await expect(recent.locator("[data-k=empty-recent]"), "and says so").toBeVisible();
  await expect(section(page, "Pinned Boards").getByRole("listitem")).toHaveCount(1);
});
