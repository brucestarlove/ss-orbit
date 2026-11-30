// On a phone every topbar flyout and menu opens inside the screen: the board
// menu (its list, New and Export), New Card, search, the quick menu with its
// notes open, a card's menu, Help and Settings, at 320, 360, 390 and 430 wide. (The board menu once
// opened 215 px off the left edge at 390.)

import { chooseTheme, drawer, expect, fitsWidth, fresh, test, topbarButton } from "./support/fixtures.mjs";

const WIDTHS = [
  { width: 320, theme: "light" },
  { width: 360, theme: "dark" },
  { width: 390, theme: "light" },
  { width: 430, theme: "dark" }
];

for (const { width, theme } of WIDTHS) {
  test.describe(`${width} ${theme}`, () => {
    test.use({ viewport: { width, height: 800 }, colorScheme: theme });

    test("every flyout and menu opens inside the screen", async ({ page, context, orbit, browserName, pageErrors }) => {
      await chooseTheme(context, theme);
      const board = await orbit.board("Garden Planner");
      await orbit.board("Second Board");
      await orbit.notes(board, "Water the tomatoes.\nOrder seeds.");
      await orbit.cmd("new Selectable card for search and the card menu", { board: board.slug });
      const url = orbit.boardUrl(board.slug);
      const inside = async (what, locator) => {
        await expect(locator).toBeVisible();
        const fit = await fitsWidth(page, locator);
        expect(fit.ok, `${what} opens inside the screen: ${JSON.stringify(fit)}`).toBe(true);
      };

      await fresh(page, url);
      await page.getByRole("button", { name: /^Garden Planner/ }).click();
      const menu = page.getByRole("menu");
      await inside("the board menu (list)", menu);
      await menu.getByRole("button", { name: "New", exact: true }).click();
      await expect(menu.getByRole("textbox", { name: "Board name" })).toBeVisible();
      await inside("the board menu (new)", menu);
      await menu.getByRole("button", { name: "Export", exact: true }).click();
      await inside("the board menu (export)", menu);

      await fresh(page, url);
      await page.getByRole("button", { name: "New Card", exact: true }).click();
      await inside("New Card", page.getByRole("dialog", { name: "New card" }));

      await fresh(page, url);
      const search = page.getByRole("textbox", { name: "Search tickets, comments, decisions..." });
      if (await search.isVisible()) {
        await search.fill("Selectable");
        await inside("search", page.getByRole("banner").getByText("Selectable card for search and the card menu"));
      }

      await fresh(page, url);
      const quick = page.getByRole("dialog", { name: "Quick menu" });
      await page.getByRole("button", { name: "Quick menu", exact: true }).click();
      await inside("the quick menu", quick);
      await quick.getByRole("group", { name: /^Notes For You/ }).click();
      await expect(quick.getByRole("textbox", { name: /Notes For You/ })).toBeVisible();
      await inside("the notes field", quick.getByRole("textbox", { name: /Notes For You/ }));

      // The board scrolls sideways on a phone: bring the card in, then open its menu.
      // A redraw just after load can close a menu opened too early: settle, and try twice.
      await fresh(page, url);
      const card = page.getByRole("main").getByRole("article").first();
      const cardMenu = page.getByRole("menu").first();
      for (let attempt = 0; attempt < 2 && !(await cardMenu.isVisible()); attempt += 1) {
        await page.waitForTimeout(700);
        await card.click({ button: "right", position: { x: 40, y: 12 } });
        await page.waitForTimeout(300);
      }
      await inside("a card's menu", cardMenu);

      await fresh(page, url);
      await topbarButton(page, "Help").click();
      await inside("Help", page.getByRole("dialog", { name: "Starscape Orbit" }));

      // Playwright's WebKit leaves the drawer off-canvas after it opens (real
      // Safari opens it), so the drawer is measured in Chromium only.
      if (browserName === "chromium") {
        await fresh(page, url);
        await topbarButton(page, "Settings").click();
        const panel = drawer(page);
        await expect(panel).toBeVisible();
        // It slides in: measure once its transition has finished and it has stopped moving
        // (under load two frames 150 ms apart can match mid-slide).
        await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
        let last = null;
        for (let i = 0; i < 30; i += 1) {
          await page.waitForTimeout(150);
          const now = JSON.stringify(await panel.boundingBox());
          if (now === last) break;
          last = now;
        }
        await inside("Settings", panel);
      }

      expect(pageErrors).toEqual([]);
    });
  });
}
