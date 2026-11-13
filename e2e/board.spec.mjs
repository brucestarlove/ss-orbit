// The board itself, on both targets: New Card makes a card where it says,
// the card's drawer changes it, and Settings opens each tab. Everything is
// kept after a reload (on SQLite, and in the browser edition's IndexedDB).

import { activate, afterSave, boardCard, drawer, expect, fresh, ready, test } from "./support/fixtures.mjs";

/** A board to work on, and its address: one made through the API, or the browser edition's own. */
async function openBoard({ page, target, launchOrbit, site }) {
  if (target === "full") {
    const orbit = await launchOrbit();
    const board = await orbit.board("Board check");
    await orbit.card(board, { title: "Water the beds", priority: "low" });
    const url = orbit.boardUrl(board.slug);
    await fresh(page, url);
    return { url, card: "Water the beds" };
  }
  await fresh(page, site.app);
  return { url: `${site.app}#/b/preview`, card: "Edit a card and watch it persist" };
}

/**
 * The lane a card sits in, by where it is: the lane heading straight above
 * it. Lanes have no accessible role of their own, so position is what's left.
 */
async function laneOf(page, title) {
  const card = await boardCard(page, title).boundingBox();
  // Between a redraw's removal and its new board, the card has no box: not known yet.
  if (!card) return null;
  let lane = null;
  for (const heading of await page.getByRole("main").getByRole("heading", { level: 2 }).all()) {
    const box = await heading.boundingBox();
    // A lane's heading starts at its left edge, so the card's lane is the last heading that starts before it.
    if (box && box.x <= card.x + 24 && (!lane || box.x > lane.x)) lane = { x: box.x, name: (await heading.textContent()).trim() };
  }
  return lane?.name ?? null;
}

test("New Card makes a card in its lane with its type and priority, and it's kept", { tag: "@site" }, async ({ page, target, launchOrbit, site, pageErrors }) => {
  const board = await openBoard({ page, target, launchOrbit, site });
  await page.getByRole("banner").getByRole("button", { name: "New Card", exact: true }).click();
  const form = page.getByRole("dialog", { name: "New card" });
  await form.getByRole("textbox", { name: "Title: what is this card?" }).fill("Build the compost bin");
  await form.getByRole("textbox", { name: "Description (optional)" }).fill("Two bays from pallets.");
  await form.getByRole("combobox", { name: "Lane" }).selectOption("In Progress");
  await form.getByRole("combobox", { name: "Ticket type" }).selectOption("Feature");
  await form.getByRole("combobox", { name: "Priority" }).selectOption("HIGH");
  await form.getByRole("textbox", { name: "Labels (comma-separated)" }).fill("build");
  await afterSave(page, () => form.getByRole("button", { name: "Create card" }).click());

  const card = boardCard(page, "Build the compost bin");
  await expect(card).toHaveCount(1);
  await expect(card, "with its type and priority").toContainText(/FEATURE\s+HIGH/);
  expect(await laneOf(page, "Build the compost bin"), "in its lane").toBe("In Progress");

  await fresh(page, board.url);
  await expect(boardCard(page, "Build the compost bin"), "kept after a reload").toHaveCount(1);
  expect(await laneOf(page, "Build the compost bin")).toBe("In Progress");
  expect(pageErrors).toEqual([]);
});

test("a card's drawer moves it to another lane and changes its priority, and it's kept", { tag: "@site" }, async ({ page, target, launchOrbit, site, pageErrors }) => {
  const board = await openBoard({ page, target, launchOrbit, site });
  await boardCard(page, board.card).getByRole("heading").click();
  const panel = drawer(page);
  await expect(panel.getByRole("button", { name: "Edit ticket title" })).toHaveText(board.card);
  await afterSave(page, () => panel.getByRole("combobox", { name: "Ticket state" }).selectOption("Review"));
  await afterSave(page, () => panel.getByRole("combobox", { name: "Ticket priority" }).selectOption("URGENT"));
  await expect.poll(() => laneOf(page, board.card), { message: "the board moves it" }).toBe("Review");

  await fresh(page, board.url);
  const card = boardCard(page, board.card);
  await expect(card).toHaveCount(1);
  expect(await laneOf(page, board.card), "kept after a reload").toBe("Review");
  await expect(card).toContainText("URGENT");
  // From the keyboard (Tab reaches a card, Enter opens it): after the drawer's full-screen
  // backdrop blur, Playwright's WebKit can go seconds without an animation frame, a reload
  // included, and a click waits on frames to see its target hold still.
  await activate(card);
  await expect(drawer(page).getByRole("combobox", { name: "Ticket state" }).getByRole("option", { selected: true })).toHaveText("Review");
  expect(pageErrors).toEqual([]);
});

test("Settings opens each tab from its address and from the tab list", { tag: "@site" }, async ({ page, context, target, launchOrbit, site, pageErrors }) => {
  const board = await openBoard({ page, target, launchOrbit, site });
  await page.getByRole("banner").getByRole("button", { name: "Settings", exact: true }).click();
  const panel = drawer(page);
  const tabs = panel.getByRole("tab");
  await expect(tabs.first()).toBeVisible();
  const names = await tabs.allTextContents();
  expect(names.length, `the tabs: ${names.join(", ")}`).toBeGreaterThanOrEqual(5);
  const ids = { Lanes: "lanes", Appearance: "appearance", "Card Archive": "archive", Notes: "notes", Journal: "journal", AI: "ai", Data: "data" };
  for (const name of names.map((n) => n.trim())) {
    await activate(panel.getByRole("tab", { name, exact: true }));
    await expect(panel.getByRole("tab", { name, exact: true }), `${name} is selected`).toHaveAttribute("aria-selected", "true");
    await expect(page, `${name} has its address`).toHaveURL(new RegExp(`/settings/${ids[name]}$`));
  }
  expect(pageErrors).toEqual([]);
  // A page of its own for each address: one WebKit page grows with each fresh load of Orbit,
  // and seven in a row crossed the suite's memory cap (the page was OOM-killed).
  await page.close();
  for (const [name, id] of Object.entries(ids).filter(([n]) => names.map((x) => x.trim()).includes(n))) {
    const tab = await context.newPage();
    await tab.goto(`${board.url}/settings/${id}`);
    await ready(tab);
    await expect(drawer(tab).getByRole("tab", { name, exact: true }), `#/…/settings/${id} opens ${name}`).toHaveAttribute("aria-selected", "true");
    await tab.close();
  }
});
