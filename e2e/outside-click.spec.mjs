// Outside clicks on the topbar's flyouts and the quick menu: selecting text by
// dragging inside the search box, the board menu or the menu's notes and
// letting go outside keeps them open (and the selection); a press that starts
// outside still closes them; a plain click on the notes still edits them.

import { drag, expect, fresh, test } from "./support/fixtures.mjs";

const TITLE = "Selectable search result title for dragging across";
const NOTES = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of the notes, long enough to select across.`).join("\n");

/** A point outside every flyout that no other handler claims: the middle of the first lane's header, past its name (a click on the name edits it). */
async function neutralPoint(page) {
  const box = await page.getByRole("main").locator(".lane-head").first().boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const selectionIn = (locator) => locator.evaluate((el) => el.selectionEnd - el.selectionStart);
const pageSelection = (page) => page.evaluate(() => String(window.getSelection?.() || "").trim().length);

test.describe("search and the board menu", () => {
  /** A board with one card to find; the site's own board on the browser edition. */
  async function openBoard({ page, target, launchOrbit, site }) {
    if (target === "full") {
      const orbit = await launchOrbit();
      const board = await orbit.board("Flyout check");
      await orbit.cmd(`new ${TITLE}`, { board: board.slug });
      await fresh(page, orbit.boardUrl(board.slug));
      return { query: "Selectable", hit: TITLE, boardName: "Flyout check" };
    }
    await fresh(page, site.app);
    return { query: "persist", hit: "Edit a card and watch it persist", boardName: "Preview Board" };
  }

  async function openSearch(page, board) {
    await page.getByRole("textbox", { name: "Search tickets, comments, decisions..." }).fill(board.query);
    const hit = page.getByRole("banner").getByText(board.hit);
    await expect(hit).toBeVisible();
    return hit;
  }

  async function openNewBoardForm(page, board) {
    await page.getByRole("button", { name: new RegExp(`^${board.boardName}`) }).click();
    const menu = page.getByRole("menu");
    await menu.getByRole("button", { name: "New", exact: true }).click();
    const name = menu.getByRole("textbox", { name: "Board name" });
    await name.fill("A board name long enough to select");
    return { menu, name };
  }

  test("search: a drag let go outside keeps the results and the selected query; a click outside closes them", { tag: "@site" }, async ({ page, target, launchOrbit, site, pageErrors }) => {
    const board = await openBoard({ page, target, launchOrbit, site });
    const search = page.getByRole("textbox", { name: "Search tickets, comments, decisions..." });
    let hit = await openSearch(page, board);
    // Dragging below a one-line field selects to its end.
    const box = await search.boundingBox();
    const hitBox = await hit.boundingBox();
    await drag(page, { x: box.x + 10, y: box.y + box.height / 2 }, { x: box.x + box.width / 2, y: hitBox.y + hitBox.height + 160 });
    await expect(hit).toBeVisible();
    expect(await selectionIn(search)).toBeGreaterThan(0);

    await fresh(page, page.url());
    hit = await openSearch(page, board);
    const away = await neutralPoint(page);
    await page.mouse.click(away.x, away.y);
    await expect(hit).toBeHidden();
    expect(pageErrors).toEqual([]);
  });

  test("board menu: a drag let go outside keeps the flyout, the name and its selection; a click outside closes it", async ({ page, target, launchOrbit, site, pageErrors }) => {
    // The browser edition keeps one board, so its board menu has no New.
    const board = await openBoard({ page, target, launchOrbit, site });
    let { menu, name } = await openNewBoardForm(page, board);
    const input = await name.boundingBox();
    const flyout = await menu.boundingBox();
    await drag(page, { x: input.x + 10, y: input.y + input.height / 2 }, { x: flyout.x - 60, y: flyout.y + flyout.height + 160 });
    await expect(menu).toBeVisible();
    await expect(name).not.toHaveValue("");
    expect(await selectionIn(name)).toBeGreaterThan(0);

    await fresh(page, page.url());
    ({ menu } = await openNewBoardForm(page, board));
    const away = await neutralPoint(page);
    await page.mouse.click(away.x, away.y);
    await expect(menu).toBeHidden();
    expect(pageErrors).toEqual([]);
  });
});

test.describe("the quick menu's notes", () => {
  async function openNotes(page, boardUrl) {
    await fresh(page, boardUrl);
    await page.getByRole("button", { name: "Quick menu", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Quick menu" });
    await expect(dialog).toBeVisible();
    // The notes are one line in a named group, which a click or Enter opens as a field.
    const read = dialog.getByRole("group", { name: /^Notes For You/ });
    await expect(read).toBeVisible();
    // Let the menu's own opening motion finish before a drag measures it.
    await page.waitForTimeout(400);
    return { dialog, read, editor: dialog.getByRole("textbox", { name: /Notes For You/ }) };
  }

  test("dragging to select keeps the menu, the field and the selection; outside closes; a click edits", async ({ page, orbit, pageErrors }) => {
    const board = await orbit.board("Notes check");
    await orbit.notes(board, NOTES);
    const url = orbit.boardUrl(board.slug);

    // Editing: select from the top of the field and let go below the menu.
    let { dialog, read, editor } = await openNotes(page, url);
    await read.click();
    await expect(editor).toBeVisible();
    let box = await editor.boundingBox();
    let menuBox = await dialog.boundingBox();
    await drag(page, { x: box.x + 6, y: box.y + 8 }, { x: box.x + box.width / 2, y: menuBox.y + menuBox.height + 80 });
    await expect(dialog, "editing: a drag let go outside keeps the menu").toBeVisible();
    await expect(editor, "and the field").toBeVisible();
    expect(await selectionIn(editor), "and its selection").toBeGreaterThan(0);

    // Reading: select inside the notes and let go inside them.
    ({ dialog, read, editor } = await openNotes(page, url));
    box = await read.boundingBox();
    await drag(page, { x: box.x + 30, y: box.y + box.height / 2 }, { x: box.x + box.width * 0.6, y: box.y + box.height / 2 });
    await expect(dialog, "reading: a drag let go inside keeps the menu").toBeVisible();
    await expect(editor, "and the line stays closed").toHaveCount(0);
    expect(await pageSelection(page), "and the selection").toBeGreaterThan(0);

    // Reading: select inside the notes and let go below the menu.
    ({ dialog, read, editor } = await openNotes(page, url));
    box = await read.boundingBox();
    menuBox = await dialog.boundingBox();
    await drag(page, { x: box.x + 30, y: box.y + box.height / 2 }, { x: box.x + box.width / 2, y: menuBox.y + menuBox.height + 80 });
    await expect(dialog, "reading: a drag let go outside keeps the menu").toBeVisible();
    await expect(editor).toHaveCount(0);
    expect(await pageSelection(page)).toBeGreaterThan(0);

    // A press that starts outside still closes it.
    ({ dialog } = await openNotes(page, url));
    menuBox = await dialog.boundingBox();
    await page.mouse.click(menuBox.x + menuBox.width / 2, menuBox.y + menuBox.height + 120);
    await expect(dialog, "a click outside closes the menu").toBeHidden();

    // A plain click on the notes still starts editing.
    ({ dialog, read, editor } = await openNotes(page, url));
    await read.click();
    await expect(dialog).toBeVisible();
    await expect(editor, "a plain click on the notes starts editing").toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
