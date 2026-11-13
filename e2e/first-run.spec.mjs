// Orbit's first run, as a newcomer meets it (no boards, the default data
// folder): the welcome, New Board, landing on the new board, Help, Connect
// your agents and the board menu, on a desktop and a phone.

import { drawer, expect, fitsWidth, fresh, test, topbarButton } from "./support/fixtures.mjs";

const VIEWS = [
  { theme: "light", viewport: { width: 1280, height: 860 } },
  { theme: "dark", viewport: { width: 390, height: 844 } }
];

for (const { theme, viewport } of VIEWS) {
  test.describe(`${viewport.width} ${theme}`, () => {
    test.use({ viewport, colorScheme: theme });

    test("from the welcome to a first board, Help and Connect your agents", async ({ page, launchOrbit, pageErrors }) => {
      const orbit = await launchOrbit({ env: { DATA_DIR: "" } });
      const banner = page.getByRole("banner");
      const search = banner.getByRole("textbox", { name: "Search tickets, comments, decisions..." });
      const newCard = banner.getByRole("button", { name: "New Card", exact: true });

      await fresh(page, `${orbit.base}/`);
      const welcome = page.getByRole("region", { name: "A place for what you’re building." });
      await expect(welcome).toBeVisible();
      // Before any board the header offers only the board menu.
      await expect(newCard, "the welcome: no New Card before a board").toBeHidden();
      await expect(search, "and no search").toBeHidden();
      await expect(welcome, "it says agents keep the board too").toContainText(/agents/i);

      await welcome.getByRole("button", { name: "Create a board" }).click();
      const menu = page.getByRole("menu");
      const name = menu.getByRole("textbox", { name: "Board name" });
      await name.fill("Garden Planner");
      const form = await fitsWidth(page, menu);
      expect(form.ok, `the New Board form fits the screen: ${JSON.stringify(form)}`).toBe(true);

      await name.press("Enter");
      const aiReady = page.getByRole("main").getByRole("heading", { name: "AI Ready", level: 2 });
      await expect(aiReady).toBeAttached();
      await expect(page, "Create board lands on the board").toHaveURL(/#\/b\/garden-planner\/?$/);
      await expect(drawer(page), "with no drawer open").toBeHidden();
      // The first board brings New Card back, and search where the screen has room.
      await expect(newCard).toBeVisible();
      if (viewport.width >= 700) await expect(search).toBeVisible();
      await expect(page.getByRole("main"), "AI Ready says what it holds").toContainText("Cards with a goal and a “done when”, for an agent to take");

      await topbarButton(page, "Help").click();
      const help = page.getByRole("dialog", { name: "Starscape Orbit" });
      await expect(help).toBeVisible();
      await help.getByRole("button", { name: "Connect your agents" }).click();
      await expect(page, "Help leads to Connect your agents").toHaveURL(/\/settings\/ai$/);
      await expect(help).toBeHidden();
      const panel = drawer(page);
      await expect(panel.getByText(/^Use Orbit for this project's tasks/), "the sentence names the board").toContainText("on the board garden-planner");
      // An agent with a shell comes first; an app that uses MCP shows its own steps instead.
      await expect(panel.getByText(/^claude mcp add/), "the shell's steps show no MCP setup").toBeHidden();
      await panel.getByRole("radio", { name: "An app that uses MCP" }).press("Enter");
      await expect(panel.getByRole("radio", { name: "An app that uses MCP" })).toBeChecked();
      const setup = panel.getByText(/^claude mcp add/);
      await expect(setup, "the MCP setup is one user-wide orbit").toHaveText(/^claude mcp add --scope user orbit --env ORBIT_AGENT_NAME=claude.* -- orbit mcp$/);

      await panel.getByRole("combobox", { name: "Agent app" }).selectOption("codex");
      await expect(panel.getByRole("textbox", { name: "Agent name" }), "each app gets its own agent name").toHaveValue("codex");
      await expect(panel.getByText("codex mcp add orbit --env ORBIT_AGENT_NAME=codex -- orbit mcp", { exact: false })).toBeVisible();

      await fresh(page, orbit.boardUrl("garden-planner"));
      await page.getByRole("button", { name: /^Garden Planner/ }).click();
      await expect(menu).toBeVisible();
      const fit = await fitsWidth(page, menu);
      expect(fit.ok, `the board menu fits the screen: ${JSON.stringify(fit)}`).toBe(true);
      expect(pageErrors).toEqual([]);
    });
  });
}
