// Renders of every screen at 1280 and 390 wide, light and dark, as
// <screen>-<width>-<theme>.png in RENDERS_DIR (default .tmp/renders/, which git
// ignores). Run with Chromium only, through the renders project (the default
// run leaves it out):
//
//   E2E_RENDERS=1 npx playwright test --project=renders
//
// then quantize the PNGs before committing any (`npm run renders` does both),
// and to judge a change, put each beside an earlier run's with
// e2e/support/compare.py. The
// same data and the same pictures every run: a fixed seed, the newcomer's
// data folder (no scratch path in any setup line), the page's clock held an
// hour after the seed, full dates shown as one fixed moment, the OS asking
// for reduced motion and animations stopped for each shot.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../test/support/orbit-under-test.mjs";
import { boardCard, chooseTheme, drawer, expect, fresh, test, topbarButton } from "./support/fixtures.mjs";

const OUT = join(REPO_ROOT, process.env.RENDERS_DIR || join(".tmp", "renders"));
const SIZES = [
  { width: 1280, viewport: { width: 1280, height: 860 } },
  { width: 390, viewport: { width: 390, height: 844 } }
];
const SETTINGS = ["lanes", "appearance", "archive", "notes", "journal", "ai", "data"];

/** A garden board: several lanes, labels, priorities, an epic with children, a blocked card, agents' cards. */
async function seed(orbit) {
  const board = await orbit.board("Garden Planner", { ai_enabled: true });
  const at = board.slug;
  const cmd = (line, text, agent) => orbit.cmd(line, { text, agent, board: at });
  await cmd("new \"Garden season\" --lane Backlog --type epic --priority high --label plan", "Everything the garden needs this year.");
  await cmd("new \"Sketch the beds\" --lane Backlog --type feature --label design --parent #1", "Where each bed goes, with the sun's path.\n\nDone when the sketch is on the card.");
  await cmd("new \"Order seeds\" --lane Todo --priority low --parent #1", "Tomatoes, basil, beans.");
  await cmd("new \"Build the compost bin\" --lane \"AI Ready\" --priority high --label build,wood", "Goal: a two-bay bin from pallets.\n\nDone when both bays stand and the lid closes.");
  await cmd("new \"Fix the leaking tap\" --lane \"AI Ready\" --type bug --priority urgent", "The outside tap drips at the joint.");
  await cmd("new \"Plan the watering rota\" --lane \"In Progress\" --type task", "Who waters which beds on which days.");
  await cmd("new \"Measure the plot\" --lane Review", "Measured: 8 m by 5 m.");
  await cmd("new \"Clear the old shed\" --lane Done", "Cleared and swept.");
  await cmd("link #4 blocked-by #3");
  await cmd("take #5", undefined, "wren");
  await cmd("note #5", "The washer is worn; a new one is on the list.", "wren");
  await cmd("take #7", undefined, "juniper");
  await cmd("ask #7", "Should the path count as part of the plot?", "juniper");
  await orbit.notes(board, "Water the beds before nine.\nAsk next door about the hedge.\nSeeds arrive on Friday.");
  // The journal: a live decision and a struck lesson (the one Delete offers to remove).
  await orbit.post(`/api/boards/${at}/entries`, { type: "decision", title: "Raised beds, not rows", body: "Raised beds drain better on this clay." });
  const struck = await orbit.post(`/api/boards/${at}/entries`, { type: "lesson", title: "Mark the rows with twine", body: "Twine rots in a season; label stakes last." });
  await orbit.patch(`/api/board-entries/${struck.id}`, { struck: true });
  const view = await orbit.get(`/api/bootstrap?board=${at}`);
  const times = JSON.stringify(view).match(/"(created|updated)_at":"[^"]+"/g) || [];
  const latest = Math.max(...times.map((m) => Date.parse(m.split('"')[3])).filter(Number.isFinite));
  return { board, clock: new Date(latest + 3_600_000) };
}

/**
 * Text that changes from run to run, held still: full dates, and the scratch
 * folder's path. `mask` paints over what can't be held (a board's colour comes
 * from its random id).
 */
async function still(page, path, scratchRoot, mask = []) {
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(1, 1);
  await page.evaluate((root) => {
    const stamp = /[A-Z][a-z]{2} \d{1,2}, \d{4},? \d{1,2}:\d{2}(:\d{2})?\s?[AP]M/g;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      let text = node.data.replace(stamp, "Oct 25, 2026, 12:00:00 AM");
      if (root) text = text.split(root).join("/home/you");
      if (text !== node.data) node.data = text;
    }
  }, scratchRoot);
  // Late layout (a list that loads, a font that swaps) settles first: wait for two equal frames.
  const options = { animations: "disabled", mask, maskColor: "#8a8f9c" };
  let frame = await page.screenshot(options);
  for (let i = 0; i < 8; i += 1) {
    await page.waitForTimeout(250);
    const next = await page.screenshot(options);
    if (next.equals(frame)) break;
    frame = next;
  }
  writeFileSync(path, frame);
}

const settle = (page, ms = 500) => page.waitForTimeout(ms);

// Settings > AI in each of its states, tall enough that the drawer shows the
// whole tab: off, an agent with a shell, an app that uses MCP (with an app
// that has an "Add to" link), an agent on another computer, and Orbit in its
// container (the board's context answered as a container's would be).
const AI_STATES = ["off", "shell", "mcp", "remote", "container"];
const TALL = [
  { width: 1280, viewport: { width: 1280, height: 1500 } },
  { width: 390, viewport: { width: 390, height: 2000 } }
];
for (const theme of ["light", "dark"]) {
  for (const { width, viewport } of TALL) {
    test.describe(`Settings > AI, its states, ${width} ${theme}`, () => {
      test.use({ viewport, colorScheme: theme, reducedMotion: "reduce" });

      test(`the AI tab's states, ${width} ${theme}`, { tag: "@renders" }, async ({ page, context, launchOrbit, pageErrors }) => {
        test.setTimeout(120_000);
        mkdirSync(OUT, { recursive: true });
        await chooseTheme(context, theme);
        const orbit = await launchOrbit({ env: { DATA_DIR: "" } });
        const { board, clock } = await seed(orbit);
        await page.clock.setFixedTime(clock);
        const ai = orbit.boardUrl(board.slug, "/settings/ai");
        const tab = drawer(page);
        for (const state of AI_STATES) {
          await page.unroute("**/api/boards/*/context*");
          if (state === "container") {
            await page.route("**/api/boards/*/context*", async (route) => {
              const response = await route.fetch();
              const manual = await response.json();
              await route.fulfill({ response, json: { ...manual, deployment: { ...manual.deployment, data_dir: "/data", data_dir_default: false, mcp_server_path: "/app/lib/mcp-server.js" } } });
            });
          }
          await fresh(page, ai);
          await expect(tab.getByRole("heading", { name: "AI on this board" })).toBeVisible();
          if (state === "off") {
            await tab.getByRole("switch", { name: "AI on this board" }).press("Space");
            await expect(tab.getByRole("heading", { name: "Connect your agents" })).toBeHidden();
          } else {
            await expect(tab.getByRole("heading", { name: "Connect your agents" })).toBeVisible();
          }
          if (state === "mcp") {
            await tab.getByRole("radio", { name: "An app that uses MCP" }).click();
            await tab.locator("#mcpClientSelect").selectOption("cursor");
          }
          if (state === "remote") await tab.getByText("My agent runs on another computer").click();
          await settle(page, 700);
          await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
          await still(page, join(OUT, `settings-ai-${state}-${width}-${theme}.png`), orbit.box.root);
          if (state === "off") {
            await tab.getByRole("switch", { name: "AI on this board" }).press("Space");
            await expect(tab.getByRole("heading", { name: "Connect your agents" })).toBeVisible();
          }
        }
        expect(pageErrors).toEqual([]);
      });
    });
  }
}

// Settings > Journal: a struck entry's Delete beside Restore, then the one
// question Delete asks.
for (const theme of ["light", "dark"]) {
  for (const { width, viewport } of SIZES) {
    test.describe(`Settings > Journal, Delete, ${width} ${theme}`, () => {
      test.use({ viewport, colorScheme: theme, reducedMotion: "reduce" });

      test(`the Journal's Delete, ${width} ${theme}`, { tag: "@renders" }, async ({ page, context, launchOrbit, pageErrors }) => {
        test.setTimeout(120_000);
        mkdirSync(OUT, { recursive: true });
        await chooseTheme(context, theme);
        const orbit = await launchOrbit({ env: { DATA_DIR: "" } });
        const { board, clock } = await seed(orbit);
        await page.clock.setFixedTime(clock);
        await fresh(page, orbit.boardUrl(board.slug, "/settings/journal"));
        const tab = drawer(page);
        await tab.getByRole("button", { name: "Delete", exact: true }).press("Enter");
        await expect(tab.getByRole("group", { name: "Delete this entry for good?" })).toBeVisible();
        await expect(tab.getByRole("button", { name: "Cancel" })).toBeFocused();
        await settle(page, 300);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await still(page, join(OUT, `settings-journal-confirm-${width}-${theme}.png`), orbit.box.root);
        expect(pageErrors).toEqual([]);
      });
    });
  }
}

for (const theme of ["light", "dark"]) {
  for (const { width, viewport } of SIZES) {
    test.describe(`${width} ${theme}`, () => {
      test.use({ viewport, colorScheme: theme, reducedMotion: "reduce" });

      test(`every screen, ${width} ${theme}`, { tag: "@renders" }, async ({ page, context, browser, launchOrbit, site, pageErrors }) => {
        test.setTimeout(240_000);
        mkdirSync(OUT, { recursive: true });
        await chooseTheme(context, theme);
        const orbit = await launchOrbit({ env: { DATA_DIR: "" } });
        const shot = async (screen, mask) => {
          await expect(page.locator("html"), `${screen} shows in the chosen theme`).toHaveAttribute("data-theme", theme);
          await still(page, join(OUT, `${screen}-${width}-${theme}.png`), orbit.box.root, mask);
        };

        // Before any board.
        await fresh(page, `${orbit.base}/`);
        const welcome = page.getByRole("region", { name: "A place for what you’re building." });
        await expect(welcome).toBeVisible();
        await settle(page);
        await shot("welcome");
        await welcome.getByRole("button", { name: "Create a board" }).click();
        await page.getByRole("menu").getByRole("textbox", { name: "Board name" }).fill("Garden Planner");
        await settle(page, 300);
        await shot("new-board");

        const { board, clock } = await seed(orbit);
        await page.clock.setFixedTime(clock);
        const url = orbit.boardUrl(board.slug);

        await fresh(page, url);
        await expect(boardCard(page, "Fix the leaking tap")).toBeAttached();
        await settle(page, 700);
        await shot("board");

        await boardCard(page, "Build the compost bin").getByRole("heading").click();
        await expect(drawer(page).getByRole("button", { name: "Edit ticket title" })).toHaveText("Build the compost bin");
        await settle(page, 700);
        await shot("card");

        await fresh(page, url);
        await page.getByRole("banner").getByRole("button", { name: "New Card", exact: true }).click();
        await expect(page.getByRole("dialog", { name: "New card" })).toBeVisible();
        await settle(page);
        await shot("new-card");

        for (const tab of SETTINGS) {
          await fresh(page, `${url}/settings/${tab}`);
          await expect(drawer(page).getByRole("tab", { selected: true })).toBeVisible();
          await settle(page, 700);
          await shot(`settings-${tab}`);
        }

        await fresh(page, url);
        await page.getByRole("button", { name: "Quick menu", exact: true }).click();
        const quickMenu = page.getByRole("dialog", { name: "Quick menu" });
        await expect(quickMenu.getByRole("link", { name: /^juniper asked/ })).toBeVisible();
        await settle(page);
        // Each board's planet takes its colour from the board's id, which is new each run.
        await shot("quick-menu", [quickMenu.locator('[style*="--c:"]')]);

        // The quick menu with the board's notes open in place, under its title bar.
        await fresh(page, url);
        await page.getByRole("button", { name: "Quick menu", exact: true }).click();
        await expect(quickMenu).toBeVisible();
        await quickMenu.getByRole("group", { name: /^Notes For You/ }).click();
        await expect(quickMenu.getByRole("textbox", { name: /Notes For You/ })).toBeVisible();
        await settle(page);
        await shot("quick-menu-notes", [quickMenu.locator('[style*="--c:"]')]);

        await fresh(page, url);
        await topbarButton(page, "Help").click();
        const help = page.getByRole("dialog", { name: "Starscape Orbit" });
        await expect(help).toBeVisible();
        await settle(page);
        await shot("help");
        await help.getByRole("button", { name: "Connect your agents" }).click();
        await expect(page).toHaveURL(/\/settings\/ai$/);
        await settle(page, 700);
        await shot("connect-agents");

        await fresh(page, url);
        await page.getByRole("button", { name: /^Garden Planner/ }).click();
        await expect(page.getByRole("menu")).toBeVisible();
        await settle(page, 300);
        await shot("board-menu");
        expect(pageErrors).toEqual([]);

        // The site edition: the landing, and the browser edition at /app/, in a context of their own.
        const siteContext = await browser.newContext({ viewport, colorScheme: theme, reducedMotion: "reduce", deviceScaleFactor: 1 });
        await chooseTheme(siteContext, theme);
        const sitePage = await siteContext.newPage();
        // No fixed clock here: the browser edition seeds its board with the page's time, and
        // cards made in the same instant come out in a different order each run.
        await sitePage.goto(site.base + "/");
        await settle(sitePage, 700);
        await still(sitePage, join(OUT, `site-landing-${width}-${theme}.png`));
        await fresh(sitePage, site.app);
        await expect(sitePage.locator("html")).toHaveAttribute("data-theme", theme);
        await settle(sitePage, 700);
        await still(sitePage, join(OUT, `site-app-${width}-${theme}.png`));
        await siteContext.close();
      });
    });
  }
}
