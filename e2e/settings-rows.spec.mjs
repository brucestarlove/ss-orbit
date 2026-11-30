// Settings: in every row that pairs a field with a button, the button takes the field's top edge and
// height beside it (1280 px) and sits under the field, at its left, when the row is narrow (390 px).
// Measured in boxes, both themes, every tab, on both editions.

import { activate, chooseTheme, drawer, expect, fresh, test } from "./support/fixtures.mjs";

const TABS = ["lanes", "appearance", "archive", "notes", "journal", "ai", "data"];
const VIEWS = [
  { theme: "light", viewport: { width: 1280, height: 900 } },
  { theme: "dark", viewport: { width: 1280, height: 900 } },
  { theme: "light", viewport: { width: 390, height: 844 } },
  { theme: "dark", viewport: { width: 390, height: 844 } },
  // Where a field and a button would still fit side by side in the row's width, and the container rule (30rem) alone puts the button under it.
  { theme: "light", viewport: { width: 480, height: 844 } }
];

/** Every row of the open Settings tab that has a field and a button as direct children, as boxes. */
function rowsOf() {
  const sheet = document.querySelector(".settings-sheet");
  if (!sheet) return [];
  const box = (element) => {
    const r = element.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width };
  };
  return [...sheet.querySelectorAll("*")]
    .filter((row) => [...row.children].some((child) => child.matches(".control-field")) && [...row.children].some((child) => child.tagName === "BUTTON"))
    .map((row) => {
      const field = [...row.children].find((child) => child.matches(".control-field"));
      const input = field.querySelector("input, select, textarea");
      return {
        id: row.id || row.className,
        field: input ? box(input) : null,
        buttons: [...row.children].filter((child) => child.tagName === "BUTTON").map((button) => ({ label: button.id, ...box(button) }))
      };
    });
}

for (const { theme, viewport } of VIEWS) {
  test.describe(`${viewport.width} ${theme}`, () => {
    test.use({ viewport, colorScheme: theme });

    test("a Settings button beside a field takes its top edge and height, and sits under it at the left when narrow", { tag: "@site" }, async ({ page, context, target, launchOrbit, site, pageErrors }) => {
      test.setTimeout(120_000);
      await chooseTheme(context, theme);
      let url;
      if (target === "full") {
        const orbit = await launchOrbit();
        const board = await orbit.board("Settings rows", { ai_enabled: true });
        url = orbit.boardUrl(board.slug);
      } else {
        url = `${site.app}#/b/preview`;
      }
      await fresh(page, url);

      const wide = viewport.width >= 800;
      const found = [];
      const trouble = [];
      for (const tab of TABS) {
        // A fresh load, past the browser edition's welcome.
        await fresh(page, `${url}/settings/${tab}`);
        await expect(drawer(page).getByRole("tab", { selected: true }), `${tab} is open`).toBeVisible();
        if (tab === "data") {
          // The delete form's slug field and its buttons only show one step in.
          await activate(page.locator("#deleteBoardStart"));
          await activate(page.locator("#deleteBoardSkipExport"));
          await expect(page.locator("#deleteBoardConfirmInput")).toBeVisible();
        }
        // Rows are drawn when the tab's code has loaded and its sections are in.
        await expect(page.locator(".settings-sheet")).toBeVisible();
        for (const row of await page.evaluate(rowsOf)) {
          if (!row.field || !row.buttons.length || !row.field.width) continue;
          found.push(`${tab}: ${row.id}`);
          row.buttons.forEach((button, index) => {
            const where = `${viewport.width}px ${theme}, ${tab}, ${row.id || "row"}, button ${button.label || index}`;
            if (wide) {
              if (Math.abs(button.top - row.field.top) > 1) trouble.push(`${where}: top ${button.top.toFixed(1)} against the field's ${row.field.top.toFixed(1)}`);
              if (Math.abs(button.height - row.field.height) > 1) trouble.push(`${where}: height ${button.height.toFixed(1)} against the field's ${row.field.height.toFixed(1)}`);
            } else {
              if (button.top < row.field.bottom - 0.5) trouble.push(`${where}: top ${button.top.toFixed(1)}, not under the field's bottom ${row.field.bottom.toFixed(1)}`);
              if (index === 0 && Math.abs(button.left - row.field.left) > 1) trouble.push(`${where}: left ${button.left.toFixed(1)} against the field's ${row.field.left.toFixed(1)}`);
            }
          });
        }
      }
      test.info().annotations.push({ type: "rows", description: found.join("; ") });
      // Rename, replace and delete are rows on every edition; the control that the loop measured something.
      expect(found.length, `rows measured: ${found.join("; ")}`).toBeGreaterThanOrEqual(3);
      expect(trouble, "buttons out of place").toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  });
}
