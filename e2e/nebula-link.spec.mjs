// A card's Nebula link: add one (a bad link is refused in words and nothing is
// saved), see it on the card and the board, open it in a new tab with no
// opener, change it, cancel with Escape, remove it and undo. By day and by
// night, on a desktop and a phone, on `orbit run` and in the browser edition.
// Driven by the keyboard: it proves keyboard access, and Playwright's WebKit
// stalls on clicks in the drawer.

import { activate, afterSave, boardCard, chooseTheme, drawer, expect, fresh, ready, test } from "./support/fixtures.mjs";

const LINK = "https://nebula.starscape.app/app/p/k3v9x2m1qa/Design/Onboarding%20flow.md";
const OTHER = "https://nebula.starscape.app/app/p/k3v9x2m1qa/Other.md";
const VIEWS = [
  { theme: "light", viewport: { width: 1280, height: 900 } },
  { theme: "dark", viewport: { width: 1280, height: 900 } },
  { theme: "light", viewport: { width: 390, height: 844 } },
  { theme: "dark", viewport: { width: 390, height: 844 } }
];

for (const { theme, viewport } of VIEWS) {
  test.describe(`${viewport.width} ${theme}`, () => {
    test.use({ viewport, colorScheme: theme });

    test("a card's Nebula link: add, refuse a bad one, open, change, remove, undo", { tag: "@site" }, async ({ page, context, target, launchOrbit, site, pageErrors }) => {
      await chooseTheme(context, theme);
      await context.route("https://nebula.starscape.app/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>Nebula stub</title>stub" }));

      // The card, and how to read what's saved: the API on `orbit run`, a reload in the browser edition.
      let title;
      let stored;
      if (target === "full") {
        const orbit = await launchOrbit();
        const board = await orbit.board("Nebula check", { ai_enabled: true });
        title = "Plant a seed";
        const card = await orbit.card(board, { title });
        const contextPath = `/api/tickets/${card.id}/context?board_id=${encodeURIComponent(board.id)}`;
        stored = async () => (await orbit.get(contextPath)).ticket.nebula_url;
        await fresh(page, orbit.boardUrl(board.slug));
      } else {
        title = "Edit a card and watch it persist";
        await fresh(page, site.app);
      }

      await boardCard(page, title).getByRole("heading").click();
      const panel = drawer(page);
      const add = panel.getByRole("button", { name: "Link a Nebula file or folder" });
      await expect(add).toBeVisible();
      const look = await add.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { border: cs.borderTopStyle, color: cs.color, bg: cs.backgroundColor };
      });
      expect(look.border, "the add button keeps its dashed edge").toBe("dashed");
      expect(look.color, "and readable text in this theme").not.toBe(look.bg);

      // A bad link is refused in words, and nothing is saved.
      await activate(add);
      const input = panel.getByRole("textbox", { name: "Link to a Nebula file or folder" });
      await expect(input).toBeFocused();
      await input.fill("javascript:alert(1)");
      await input.press("Enter");
      await expect(input).toHaveAccessibleDescription(/starts with https:\/\//);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      if (stored) expect(await stored()).toBe("");

      // A good one is saved and shown as the folder and file.
      await input.fill(LINK);
      await afterSave(page, () => input.press("Enter"));
      const open = panel.getByRole("link", { name: /Design \/ Onboarding flow\.md/ });
      await expect(open).toBeVisible();
      await expect(open).toHaveAttribute("href", LINK);
      await expect(open).toHaveAttribute("target", "_blank");
      await expect(open).toHaveAttribute("rel", /noopener/);
      if (stored) expect(await stored()).toBe(LINK);
      const row = panel.locator("[data-nebula-link]");
      expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "the row fits its width").toBe(true);

      const [popup] = await Promise.all([context.waitForEvent("page"), activate(open)]);
      await popup.waitForLoadState();
      expect(popup.url(), "it opens Nebula in a new tab").toBe(LINK);
      expect(await popup.evaluate(() => window.opener === null), "the new tab can't reach Orbit's window").toBe(true);
      await popup.close();

      await expect(boardCard(page, title).getByRole("img", { name: "Linked to Nebula" }), "the board card wears the Nebula mark").toHaveCount(1);

      // Change, then Escape: nothing changes and the drawer stays open.
      await activate(panel.getByRole("button", { name: "Change the Nebula link" }));
      await expect(input).toHaveValue(LINK);
      await input.fill(OTHER);
      await input.press("Escape");
      await expect(open).toBeVisible();
      await expect(panel).toBeVisible();
      if (stored) expect(await stored()).toBe(LINK);

      // Remove, then Undo.
      await afterSave(page, () => activate(panel.getByRole("button", { name: "Remove the Nebula link" })));
      await expect(add).toBeVisible();
      if (stored) expect(await stored()).toBe("");
      await afterSave(page, () => activate(page.getByRole("button", { name: "Undo" })));
      await expect(open).toBeVisible();
      if (stored) expect(await stored()).toBe(LINK);

      // It's kept: after a reload the card still has it.
      await page.reload();
      await ready(page);
      await expect(drawer(page).getByRole("link", { name: /Design \/ Onboarding flow\.md/ })).toBeVisible();

      expect(pageErrors).toEqual([]);
    });
  });
}
