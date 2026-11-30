// The quick menu's Related Links and their editor (Edit, then the pencil on the section): what the
// list shows, how every change reaches the server (one request that replaces the board's whole
// list, one after another), what a refusal leaves, two pages on one board, the arrows, the
// 24-link limit, the keyboard trap, a link's row, and the browser edition.
//
// Boards, links and names are made up. A link's site is never reached: the one test that opens a
// link answers its tab's request itself. A refusal is the real core's: the request is sent on
// with a list the core refuses, so its `invalid_board_links` is the server's own.

import { expect, fresh, test } from "./support/fixtures.mjs";

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const NEBULA = "https://nebula.starscape.app/app";
const GARDEN = { name: "Garden notes", url: "https://garden.example/notes" };
const TIDES = { name: "Tide table", url: "https://tides.example/table" };
const KILN = { name: "Kiln log", url: "https://kiln.example/log" };
/** A list the core refuses (a scheme that can't be opened from here). */
const REFUSED = JSON.stringify({ links: [{ id: "refused", name: "Refused", url: "ftp://refused.example/x" }] });

const logo = (page) => page.getByRole("button", { name: "Quick menu", exact: true });
const menu = (page) => page.getByRole("dialog", { name: "Quick menu" });
const editor = (page) => menu(page).getByRole("group", { name: "Related Links" });
const cards = (page) => editor(page).locator(".qm-edit-card");
/** One control of one link's card: kind is name, url, save, up, down or remove. */
const control = (page, kind, id) => editor(page).locator(`[data-fk^="link-${kind}-"][data-fk$="-${id}"]`);
const cardOf = (page, id) => cards(page).filter({ has: page.locator(`[data-fk^="link-name-"][data-fk$="-${id}"]`) });
const newCard = (page) => cards(page).filter({ hasNot: page.locator('[data-act="link-up"]') }).last();
/** The note under a card: what its Save is described by. */
const noteOf = async (page, described) => {
  await expect(described).toHaveAttribute("aria-describedby", /.+/);
  return page.locator(`[id="${await described.getAttribute("aria-describedby")}"]`);
};

/** The names of the cards, in order. */
const namesShown = (page) => cards(page).locator('input[data-fk^="link-name-"]').evaluateAll((els) => els.map((el) => el.value));
const idsShown = (page) => cards(page).locator('input[data-fk^="link-name-"]').evaluateAll((els) => els.map((el) => el.getAttribute("data-fk").replace(/^link-name-.*?-links-editor-/, "")));
/** Two animation frames: a request the page was going to make has been made. */
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/** A board with these links (never changed when none), as { id, slug, links: [{ id, name, url }] }. */
async function boardWith(orbit, name, links) {
  const board = await orbit.board(name);
  let saved = null;
  if (links) saved = (await orbit.patch(`/api/boards/${board.id}`, { links })).board?.links ?? null;
  return { ...board, links: saved };
}

/** The board's links as the server keeps them (null: never changed). */
async function storedLinks(orbit, board) {
  const boot = await orbit.get(`/api/bootstrap?board=${encodeURIComponent(board.slug)}`);
  return boot.boards.find((b) => b.id === board.id).links;
}

/** Every request that changes a board, as its body. */
function watchPatches(page) {
  const sent = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && /\/api\/boards\/[^/]+$/.test(request.url())) sent.push(request.postDataJSON());
  });
  return sent;
}

/** Holds every change of a board where it is, until the test lets it go: the routes, in order. */
async function hold(page) {
  const held = [];
  await page.route(/\/api\/boards\/[^/]+$/, (route) => (route.request().method() === "PATCH" ? held.push(route) : route.fallback()));
  return held;
}

/** Sends every change on with a list the core refuses, while `state.on`; each refusal's body is kept. */
async function refuseWhile(page) {
  const state = { on: true, bodies: [] };
  await page.route(/\/api\/boards\/[^/]+$/, async (route) => {
    if (route.request().method() !== "PATCH" || !state.on) return route.fallback();
    const response = await route.fetch({ postData: REFUSED });
    state.bodies.push(await response.text());
    return route.fulfill({ response });
  });
  return state;
}

/** The menu opened in Edit with the links editor open, on the board's page. */
async function openEditor(page, url) {
  await fresh(page, url);
  await logo(page).click();
  await expect(menu(page)).toBeVisible();
  await menu(page).getByRole("button", { name: "Edit", exact: true }).click();
  await menu(page).locator('[data-act="edit-links"]').click();
  await expect(editor(page)).toBeVisible();
}

/** Fills a card's fields and presses its Save. */
async function fillAndSave(card, { name, url }) {
  if (name !== undefined) await card.locator('input[data-fk^="link-name-"]').fill(name);
  if (url !== undefined) await card.locator('input[data-fk^="link-url-"]').fill(url);
  await card.locator('[data-act="save-link"]').click();
}

test.describe("desktop", () => {
  test.use({ viewport: DESKTOP });

  test("changes go one after another: a removal then its Undo pressed before the removal lands put the link back in its place", async ({ page, orbit }) => {
    const board = await boardWith(orbit, "Lantern Garden", [{ id: "garden", ...GARDEN }, { id: "tides", ...TIDES }, { id: "kiln", ...KILN }]);
    const sent = watchPatches(page);
    await openEditor(page, orbit.boardUrl(board.slug));
    const held = await hold(page);

    await control(page, "remove", "tides").click();
    await expect.poll(() => held.length, "the removal is on its way").toBe(1);
    await menu(page).locator('[data-act="undo-link"]').click();
    await frames(page);
    expect(held.length, "Undo waits for the removal: nothing else is sent while it is held").toBe(1);

    await held[0].continue();
    await expect.poll(() => held.length, "once the removal landed, Undo is sent").toBe(2);
    await held[1].continue();
    await expect.poll(() => storedLinks(orbit, board).then((links) => links.map((l) => l.id)), "the link is back in its place").toEqual(["garden", "tides", "kiln"]);
    expect(sent.map((body) => body.links.map((l) => l.id)), "two requests, in that order, each the whole list").toEqual([["garden", "kiln"], ["garden", "tides", "kiln"]]);
    await expect(cards(page)).toHaveCount(3);
  });

  test("two quick saves on two cards both land, the second applied to the list the first left", async ({ page, orbit }) => {
    const board = await boardWith(orbit, "Lantern Garden", [{ id: "garden", ...GARDEN }, { id: "tides", ...TIDES }, { id: "kiln", ...KILN }]);
    const sent = watchPatches(page);
    await openEditor(page, orbit.boardUrl(board.slug));
    const held = await hold(page);

    await fillAndSave(cardOf(page, "garden"), { name: "Garden notes, second draft" });
    await expect.poll(() => held.length, "the first save is on its way").toBe(1);
    await fillAndSave(cardOf(page, "kiln"), { url: "https://kiln.example/other" });
    await frames(page);
    expect(held.length, "the second waits for the first").toBe(1);

    await held[0].continue();
    await expect.poll(() => held.length).toBe(2);
    await held[1].continue();
    const kept = [{ id: "garden", name: "Garden notes, second draft", url: GARDEN.url }, { id: "tides", ...TIDES }, { id: "kiln", name: KILN.name, url: "https://kiln.example/other" }];
    await expect.poll(() => storedLinks(orbit, board)).toEqual(kept);
    expect(sent[1].links, "the second request carries the first's change too").toEqual(kept);
  });

  test("a save on its way says so, is aria-disabled, and a second press or Enter sends nothing", async ({ page, orbit }) => {
    const board = await boardWith(orbit, "Lantern Garden", [{ id: "garden", ...GARDEN }]);
    const sent = watchPatches(page);
    await openEditor(page, orbit.boardUrl(board.slug));
    const held = await hold(page);
    const save = control(page, "save", "garden");
    await expect(save, "nothing to save yet").toBeDisabled();

    await control(page, "name", "garden").fill("Garden notes, renamed");
    await expect(save).toBeEnabled();
    await expect(save).not.toHaveAttribute("aria-disabled", /.*/);
    await save.click();
    await expect.poll(() => held.length).toBe(1);
    await expect(save, "Save says it is busy").toHaveAttribute("aria-disabled", "true");
    await expect(cardOf(page, "garden"), "and so does its card").toHaveAttribute("aria-busy", "true");
    await save.click({ force: true });
    await control(page, "url", "garden").press("Enter");
    await control(page, "name", "garden").press("Enter");
    await frames(page);
    expect(held.length, "a second press and Enter send nothing while it is on its way").toBe(1);

    await held[0].continue();
    await expect(save, "once saved, nothing differs: Save is quiet").toBeDisabled();
    await expect(cardOf(page, "garden")).not.toHaveAttribute("aria-busy", /.*/);
    await frames(page);
    expect(sent, "the presses sent no request after it landed either").toHaveLength(1);
    await expect.poll(() => storedLinks(orbit, board).then((links) => links[0].name)).toBe("Garden notes, renamed");
  });

  test("a save from the editor replaces the whole list; on a never-changed board it sends the default's id nebula", async ({ page, orbit }) => {
    const board = await boardWith(orbit, "Lantern Garden");
    expect(await storedLinks(orbit, board), "never changed: the core stores nothing for the default").toBeNull();
    const sent = watchPatches(page);
    await openEditor(page, orbit.boardUrl(board.slug));
    await expect(cards(page), "the default is one card").toHaveCount(1);
    expect(await idsShown(page)).toEqual(["nebula"]);

    await menu(page).locator('[data-act="add-link"]').click();
    await fillAndSave(newCard(page), TIDES);
    await expect.poll(() => sent.length).toBe(1);
    const [body] = sent;
    expect(Object.keys(body), "the whole list and nothing else").toEqual(["links"]);
    expect(body.links.map((l) => Object.keys(l).sort()), "each link is its id, name and address").toEqual([["id", "name", "url"], ["id", "name", "url"]]);
    expect(body.links[0], "the default goes along, under its id").toEqual({ id: "nebula", name: "Notes in Nebula", url: NEBULA });
    expect(body.links[1]).toMatchObject(TIDES);
    await expect.poll(() => storedLinks(orbit, board).then((links) => links.map((l) => l.name))).toEqual(["Notes in Nebula", TIDES.name]);

    // A rename of the default alone, on another never-changed board, sends the default renamed.
    const other = await boardWith(orbit, "Tidepool Radio");
    await openEditor(page, orbit.boardUrl(other.slug));
    await fillAndSave(cardOf(page, "nebula"), { name: "Nebula notes" });
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1]).toEqual({ links: [{ id: "nebula", name: "Nebula notes", url: NEBULA }] });
    await expect.poll(() => storedLinks(orbit, other)).toEqual([{ id: "nebula", name: "Nebula notes", url: NEBULA }]);
  });

  test("a refused save keeps what was typed and explains itself under the card, and Save works again", async ({ page, orbit }) => {
    const board = await boardWith(orbit, "Lantern Garden", [{ id: "garden", ...GARDEN }, { id: "tides", ...TIDES }]);
    await openEditor(page, orbit.boardUrl(board.slug));
    const refusal = await refuseWhile(page);
    const save = control(page, "save", "garden");
    await expect(save, "no note before anything is refused").not.toHaveAttribute("aria-describedby", /.*/);

    await fillAndSave(cardOf(page, "garden"), { name: "Garden, renamed", url: "https://garden.example/renamed" });
    await expect.poll(() => refusal.bodies.length, "the core refused it").toBe(1);
    expect(refusal.bodies[0]).toContain("invalid_board_links");
    const note = await noteOf(page, save);
    await expect(note, "an error under the card, tied to Save").toBeVisible();
    await expect(note).toHaveClass(/qm-edit-error/);
    await expect(note).not.toBeEmpty();
    await expect(control(page, "name", "garden"), "what was typed is kept").toHaveValue("Garden, renamed");
    await expect(control(page, "url", "garden")).toHaveValue("https://garden.example/renamed");
    await expect(save, "Save works again").toBeEnabled();
    await expect(save).not.toHaveAttribute("aria-disabled", /.*/);
    expect(await storedLinks(orbit, board), "and nothing was stored").toEqual([{ id: "garden", ...GARDEN }, { id: "tides", ...TIDES }]);

    refusal.on = false;
    await save.click();
    await expect.poll(() => storedLinks(orbit, board).then((links) => links[0])).toEqual({ id: "garden", name: "Garden, renamed", url: "https://garden.example/renamed" });
    await expect(save, "saved: Save is quiet").toBeDisabled();
    await expect(save, "and the error is gone").not.toHaveAttribute("aria-describedby", /.*/);
  });

  test("a refused removal brings the card back where it was, with an error under it", async ({ page, orbit }) => {
    const board = await boardWith(orbit, "Lantern Garden", [{ id: "garden", ...GARDEN }, { id: "tides", ...TIDES }, { id: "kiln", ...KILN }]);
    await openEditor(page, orbit.boardUrl(board.slug));
    const refusal = await refuseWhile(page);

    await control(page, "remove", "tides").click();
    await expect.poll(() => refusal.bodies.length).toBe(1);
    await expect(cards(page), "the card is back").toHaveCount(3);
    expect(await idsShown(page), "in its place").toEqual(["garden", "tides", "kiln"]);
    await expect(menu(page).locator('[data-act="undo-link"]'), "with no Undo for what never went").toHaveCount(0);
    const note = await noteOf(page, control(page, "save", "tides"));
    await expect(note, "an error under the card").toBeVisible();
    await expect(note).toHaveClass(/qm-edit-error/);
    await expect(control(page, "name", "tides"), "focus is back on the card").toBeFocused();
    expect((await storedLinks(orbit, board)).map((l) => l.id), "and the list never changed").toEqual(["garden", "tides", "kiln"]);

    // The control: with nothing refusing, the same press removes it.
    refusal.on = false;
    await control(page, "remove", "tides").click();
    await expect.poll(() => storedLinks(orbit, board).then((links) => links.map((l) => l.id))).toEqual(["garden", "kiln"]);
    await expect(cards(page)).toHaveCount(2);
  });

  test("two pages on one board: an added link, a renamed one and a removed one reach the other page, which keeps its drafts", async ({ context, page, orbit }) => {
    const board = await boardWith(orbit, "Lantern Garden", [{ id: "garden", ...GARDEN }, { id: "tides", ...TIDES }, { id: "kiln", ...KILN }]);
    const other = await context.newPage();
    await openEditor(page, orbit.boardUrl(board.slug));
    await openEditor(other, orbit.boardUrl(board.slug));

    // A link added in one shows in the other without a reload.
    await menu(page).locator('[data-act="add-link"]').click();
    await fillAndSave(newCard(page), { name: "Orchard walk", url: "https://orchard.example/walk" });
    await expect.poll(() => namesShown(other), "added here, shown there").toEqual([GARDEN.name, TIDES.name, KILN.name, "Orchard walk"]);

    // A half-typed card keeps its draft while another card follows.
    await control(other, "name", "garden").fill("Garden, half typed");
    await fillAndSave(cardOf(page, "kiln"), { name: "Kiln log, renamed" });
    await expect(control(other, "name", "kiln"), "the other card follows").toHaveValue("Kiln log, renamed");
    await expect(control(other, "name", "garden"), "the draft stays").toHaveValue("Garden, half typed");

    // A card whose link was removed on the other page stays, says so, offers no arrows, and Save puts it back in its place.
    await control(other, "name", "tides").fill("Tide table, being edited");
    await control(page, "remove", "tides").click();
    await expect.poll(() => storedLinks(orbit, board).then((links) => links.map((l) => l.id))).toEqual(["garden", "kiln", expect.stringMatching(/^link-/)]);
    const gone = cardOf(other, "tides");
    await expect(gone, "the card stays").toHaveCount(1);
    await expect(gone).toHaveClass(/is-gone/);
    await expect(gone.locator(".qm-edit-tools button"), "with the X alone").toHaveCount(1);
    await expect(gone.locator('[data-act="remove-link"]')).toHaveCount(1);
    await expect(await noteOf(other, control(other, "save", "tides")), "and says why").toBeVisible();
    await expect(control(other, "name", "tides"), "its draft is kept").toHaveValue("Tide table, being edited");
    await expect(control(other, "save", "tides"), "Save is ready").toBeEnabled();

    await control(other, "save", "tides").click();
    await expect.poll(() => storedLinks(orbit, board).then((links) => links.map((l) => l.id)), "back in its place").toEqual(["garden", "tides", "kiln", expect.stringMatching(/^link-/)]);
    expect((await storedLinks(orbit, board))[1].name).toBe("Tide table, being edited");
    await expect(cardOf(other, "tides")).not.toHaveClass(/is-gone/);
    await expect.poll(() => namesShown(page), "and the first page sees it").toContain("Tide table, being edited");
  });

  test("the arrows: Up and Down before the X, off at the ends, none on a new card; a move saves the new order and shows on a second page; focus stays on the arrow or goes to its pair", async ({ context, page, orbit }) => {
    const board = await boardWith(orbit, "Lantern Garden", [{ id: "garden", ...GARDEN }, { id: "tides", ...TIDES }, { id: "kiln", ...KILN }]);
    const second = await context.newPage();
    const sent = watchPatches(page);
    await openEditor(page, orbit.boardUrl(board.slug));
    await openEditor(second, orbit.boardUrl(board.slug));

    for (const id of ["garden", "tides", "kiln"]) {
      expect(await cardOf(page, id).locator(".qm-edit-tools button").evaluateAll((els) => els.map((el) => el.dataset.act)), "Up and Down come before the X").toEqual(["link-up", "link-down", "remove-link"]);
    }
    await expect(control(page, "up", "garden"), "the first can't go up").toBeDisabled();
    await expect(control(page, "down", "garden")).toBeEnabled();
    await expect(control(page, "up", "tides")).toBeEnabled();
    await expect(control(page, "down", "tides")).toBeEnabled();
    await expect(control(page, "up", "kiln")).toBeEnabled();
    await expect(control(page, "down", "kiln"), "the last can't go down").toBeDisabled();
    await menu(page).locator('[data-act="add-link"]').click();
    expect(await newCard(page).locator(".qm-edit-tools button").evaluateAll((els) => els.map((el) => el.dataset.act)), "a new card has the X alone").toEqual(["remove-link"]);
    await newCard(page).locator('[data-act="remove-link"]').click();
    await expect(cards(page)).toHaveCount(3);

    // Down on the first: it saves the whole list in its new order, the other page shows it, focus stays on the arrow.
    await control(page, "down", "garden").focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => storedLinks(orbit, board).then((links) => links.map((l) => l.id))).toEqual(["tides", "garden", "kiln"]);
    expect(sent.at(-1).links.map((l) => l.id), "the request is the whole list in its new order").toEqual(["tides", "garden", "kiln"]);
    await expect.poll(() => idsShown(second), "the second page shows the new order").toEqual(["tides", "garden", "kiln"]);
    await expect.poll(() => idsShown(page)).toEqual(["tides", "garden", "kiln"]);
    await expect(control(page, "down", "garden"), "focus stays on the arrow pressed").toBeFocused();

    // Down again: the card reaches the end, its Down goes off, and focus goes to its Up.
    await page.keyboard.press("Enter");
    await expect.poll(() => storedLinks(orbit, board).then((links) => links.map((l) => l.id))).toEqual(["tides", "kiln", "garden"]);
    await expect(control(page, "down", "garden")).toBeDisabled();
    await expect(control(page, "up", "garden"), "focus goes to its pair at the end").toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => storedLinks(orbit, board).then((links) => links.map((l) => l.id))).toEqual(["tides", "garden", "kiln"]);
    await expect(control(page, "up", "garden"), "and stays on the Up while it can go up again").toBeFocused();
  });

  test("a refused move shows an error under its card and leaves the order", async ({ page, orbit }) => {
    const board = await boardWith(orbit, "Lantern Garden", [{ id: "garden", ...GARDEN }, { id: "tides", ...TIDES }]);
    await openEditor(page, orbit.boardUrl(board.slug));
    const refusal = await refuseWhile(page);

    await control(page, "down", "garden").click();
    await expect.poll(() => refusal.bodies.length).toBe(1);
    const note = await noteOf(page, control(page, "save", "garden"));
    await expect(note, "an error under the card that was moved").toBeVisible();
    await expect(note).toHaveClass(/qm-edit-error/);
    expect(await idsShown(page), "the order is as it was").toEqual(["garden", "tides"]);
    expect((await storedLinks(orbit, board)).map((l) => l.id)).toEqual(["garden", "tides"]);

    refusal.on = false;
    await control(page, "down", "garden").click();
    await expect.poll(() => storedLinks(orbit, board).then((links) => links.map((l) => l.id)), "the control: the same press moves it").toEqual(["tides", "garden"]);
    await expect(note, "and the error clears").toBeHidden();
  });

  test("at 24 links Add a link is a disabled button, and saving the 24th turns it off", async ({ page, orbit }) => {
    const many = (count) => Array.from({ length: count }, (_, i) => ({ id: `l${String(i).padStart(2, "0")}`, name: `Link ${i + 1}`, url: `https://site${i + 1}.example/` }));
    const board = await boardWith(orbit, "Lantern Garden", many(23));
    await openEditor(page, orbit.boardUrl(board.slug));
    const add = menu(page).locator('[data-act="add-link"]');
    await expect(cards(page)).toHaveCount(23);
    await expect(add, "with 23 it adds").toBeEnabled();

    await add.click();
    await fillAndSave(newCard(page), { name: "The 24th", url: "https://last.example/" });
    await expect(cards(page)).toHaveCount(24);
    await expect(add, "with 24 it is a plainly disabled button").toBeDisabled();
    expect(await add.evaluate((el) => el.tagName)).toBe("BUTTON");
    await expect(add).not.toHaveAttribute("aria-disabled", /.*/);
    await add.click({ force: true });
    await expect(cards(page), "and a press adds no card").toHaveCount(24);
    expect(await storedLinks(orbit, board)).toHaveLength(24);

    // Taking one away turns it on again.
    await control(page, "remove", "l00").click();
    await expect(add).toBeEnabled();
  });

  test("Related Links show the board's own list, the one default while never changed, a plain note for an empty list; Board rows carry no place", async ({ page, orbit }) => {
    const never = await boardWith(orbit, "Lantern Garden");
    const own = await boardWith(orbit, "Tidepool Radio", [{ id: "garden", ...GARDEN }, { id: "kiln", ...KILN }]);
    const empty = await boardWith(orbit, "Quiet Kiln", []);
    const rows = () => menu(page).locator('[data-k="list-links"] a[data-act="open-link"]');
    const hrefs = () => rows().evaluateAll((els) => els.map((el) => el.getAttribute("href")));

    await fresh(page, orbit.boardUrl(never.slug));
    await logo(page).click();
    await expect(menu(page)).toBeVisible();
    await expect(rows(), "never changed: the one default").toHaveCount(1);
    expect(await hrefs()).toEqual([NEBULA]);
    await expect(menu(page).locator('[data-k="link-nebula"]')).toHaveCount(1);

    await fresh(page, orbit.boardUrl(own.slug));
    await logo(page).click();
    await expect(rows(), "the board's own list").toHaveCount(2);
    expect(await hrefs(), "in the list's order, and not the default").toEqual([GARDEN.url, KILN.url]);

    await fresh(page, orbit.boardUrl(empty.slug));
    await logo(page).click();
    await expect(menu(page).locator('[data-k="empty-links"]'), "an emptied list says it is empty").toBeVisible();
    await expect(rows()).toHaveCount(0);
    await expect(menu(page).locator('[data-k="empty-links-board"]')).toHaveCount(0);

    // Board rows: the second line is activity alone, whatever the board.
    const lines = menu(page).locator(".qm-board-meta");
    await expect(lines).toHaveCount(3);
    expect(await lines.evaluateAll((els) => els.map((el) => [...el.children].map((c) => c.className.split(" ")[0])))).toEqual([["qm-activity"], ["qm-activity"], ["qm-activity"]]);
    expect(await lines.evaluateAll((els) => els.map((el) => el.textContent === el.querySelector(".qm-activity").textContent))).toEqual([true, true, true]);
  });

  test("a link's row opens in a new tab that can't reach Orbit, closes the menu, and Orbit itself asks nothing of the link's site", async ({ context, page, orbit }) => {
    const board = await boardWith(orbit, "Lantern Garden", [{ id: "garden", ...GARDEN }, { id: "tides", ...TIDES }]);
    const landed = [];
    const fromOrbit = [];
    page.on("request", (request) => { if (new URL(request.url()).hostname === "garden.example") fromOrbit.push(request.url()); });
    await context.route("https://garden.example/**", (route) => {
      landed.push({ referer: route.request().headers()["referer"] ?? null });
      return route.fulfill({ status: 200, contentType: "text/html", body: "<title>garden</title>" });
    });
    await fresh(page, orbit.boardUrl(board.slug));
    await logo(page).click();
    await expect(menu(page)).toBeVisible();
    const row = menu(page).locator('a[data-act="open-link"][data-fk="link-garden"]');
    await expect(row).toHaveAttribute("target", "_blank");
    const rel = (await row.getAttribute("rel")).split(/\s+/);
    expect(rel, "no opener, no referrer").toEqual(expect.arrayContaining(["noopener", "noreferrer"]));
    expect(landed, "the menu showing the link asked its site for nothing").toEqual([]);
    expect(fromOrbit).toEqual([]);

    const opened = context.waitForEvent("page");
    await row.click();
    const tab = await opened;
    await tab.waitForLoadState();
    expect(tab.url()).toBe(GARDEN.url);
    expect(await tab.evaluate(() => window.opener), "the new tab can't reach Orbit's window").toBeNull();
    await expect(menu(page), "the menu closes").toBeHidden();
    expect(landed, "only the new tab asked, and without a referrer").toEqual([{ referer: null }]);
    expect(fromOrbit, "Orbit's own page never asked").toEqual([]);
  });
});

for (const [name, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
  test.describe(`${name} keyboard`, () => {
    test.use({ viewport, hasTouch: name === "phone" });

    test("the menu's focus trap walks the Suite link, the editor's fields and the notes field, and never lets focus out", async ({ page, orbit, browserName }) => {
      // WebKit's Tab, as Safari's by default, stops on text fields and the notes line only and passes over
      // buttons and links, so the walk can't reach the Suite link or the arrows, and from the last text
      // field it goes out to the page (found in a run: it leaves after the new card's address field).
      // Chromium is the engine that shows the trap; a real Safari decides the rest.
      test.skip(browserName === "webkit", "WebKit's Tab skips buttons and links");
      const board = await boardWith(orbit, "Lantern Garden", [{ id: "garden", ...GARDEN }, { id: "tides", ...TIDES }]);
      await orbit.notes(board, "A line of plain notes.");
      await openEditor(page, orbit.boardUrl(board.slug));
      await menu(page).locator('[data-act="add-link"]').click();
      await expect(newCard(page)).toBeVisible();

      const where = () =>
        page.evaluate(() => {
          const el = document.activeElement;
          return { inMenu: Boolean(el?.closest('[role="dialog"]')), name: el?.getAttribute("data-fk") ?? el?.getAttribute("data-editing-field") ?? el?.getAttribute("aria-label") ?? el?.tagName };
        });
      const typed = [];
      const walk = async (key) => {
        const seen = [];
        for (let i = 0; i < 120; i++) {
          await page.keyboard.press(key);
          let at = await where();
          expect(at.inMenu, `${key} stays in the menu (stop ${i}: ${at.name}; after ${seen.join(", ")})`).toBe(true);
          seen.push(at.name);
          if (at.name.startsWith("Notes For You")) {
            // The notes line opens as a text field on Enter; the field holds focus inside the menu, and Escape closes it again.
            await page.keyboard.press("Enter");
            at = await where();
            typed.push(at.name);
            expect(at.inMenu).toBe(true);
            await page.keyboard.press("Escape");
            await expect(menu(page), "Escape leaves the edit, not the menu").toBeVisible();
            await expect(menu(page).locator(".qm-notes-line")).toBeFocused();
          }
          if (at.name === "suite" && i > 0) return seen;
        }
        throw new Error(`${key} never came back to the Suite link: ${seen.join(", ")}`);
      };
      await control(page, "name", "garden").focus();
      const suite = menu(page).locator('[data-act="open-suite"]');
      await suite.focus();
      const forward = await walk("Tab");
      const fields = forward.filter((name) => /^link-(name|url)-/.test(name));
      expect(fields, "every field of the three cards").toHaveLength(6);
      expect(forward.some((name) => name.startsWith("Notes For You")), "and the notes row").toBe(true);
      expect(typed, "which opens as a text field that holds focus inside the menu").toEqual(["project_notes"]);
      await expect(suite, "after the last stop the Suite link is the first again").toBeFocused();

      // Backward: from the Suite link the first stop is the last of the walk forward, and the same stops come in reverse.
      const backward = await walk("Shift+Tab");
      expect(backward.slice(0, -1), "the same stops, in reverse").toEqual(forward.slice(0, -1).reverse());
      await expect(suite).toBeFocused();
    });

    test("Tab from the menu's last text field, and Shift+Tab from its first, stay in the menu", async ({ page, orbit }) => {
      // WebKit's Tab, as Safari's by default, passes over buttons and links, so the far ends the trap
      // wraps from are never reached there; the trap pulls focus back instead. Chromium reaches them.
      const board = await boardWith(orbit, "Lantern Garden", [{ id: "garden", ...GARDEN }]);
      await openEditor(page, orbit.boardUrl(board.slug));
      await menu(page).locator('[data-act="add-link"]').click();
      await expect(newCard(page)).toBeVisible();
      const inMenu = () => menu(page).evaluate((card) => card.contains(document.activeElement));
      await newCard(page).locator('input[data-fk^="link-url-"]').focus();
      await page.keyboard.press("Tab");
      await expect.poll(inMenu, { message: "focus is still in the menu after Tab" }).toBe(true);
      await menu(page).locator("input, textarea").first().focus();
      await page.keyboard.press("Shift+Tab");
      await expect.poll(inMenu, { message: "focus is still in the menu after Shift+Tab" }).toBe(true);
    });
  });
}

for (const [name, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
  test.describe(`${name} with no board in view`, () => {
    test.use({ viewport, hasTouch: name === "phone" });

    test("the pencil on Related Links is disabled and described for a screen reader", async ({ page, orbit }) => {
      await fresh(page, `${orbit.base}/`);
      await logo(page).click();
      await expect(menu(page)).toBeVisible();
      await menu(page).getByRole("button", { name: "Edit", exact: true }).click();
      const pencil = menu(page).locator('[data-act="edit-links"]');
      await expect(pencil).toBeVisible();
      await expect(pencil, "with no board there is nothing to edit").toBeDisabled();
      await expect(pencil).not.toHaveAttribute("aria-expanded", /.*/);
      const why = await noteOf(page, pencil);
      await expect(why, "it is described by a note").toHaveCount(1);
      expect((await why.textContent()).trim().length, "that says something").toBeGreaterThan(0);
      await pencil.click({ force: true });
      await expect(menu(page).locator('[role="group"][aria-label="Related Links"]'), "pressing it opens no editor").toHaveCount(0);
    });
  });
}

test("the browser edition adds, edits, removes and reloads a link", { tag: "@site" }, async ({ context, page, site, target, pageErrors }) => {
  test.skip(target !== "site", "the site edition's browser edition");
  // What the menu lists: [name, address] per link.
  const shown = (p) => menu(p).locator('[data-k="list-links"] a[data-act="open-link"]').evaluateAll((els) => els.map((el) => [el.querySelector(".qm-app-title").textContent, el.getAttribute("href")]));

  await fresh(page, site.app);
  // A second tab on the same data, its menu open: a change is kept once this tab's list shows it.
  const other = await context.newPage();
  await fresh(other, site.app);
  await logo(other).click();
  await expect(menu(other)).toBeVisible();
  await expect.poll(() => shown(other), "the welcome board shows the default").toEqual([["Notes in Nebula", NEBULA]]);

  await logo(page).click();
  await expect(menu(page)).toBeVisible();
  await menu(page).getByRole("button", { name: "Edit", exact: true }).click();
  await menu(page).locator('[data-act="edit-links"]').click();
  await expect(editor(page)).toBeVisible();

  // Add two.
  for (const link of [TIDES, KILN]) {
    await menu(page).locator('[data-act="add-link"]').click();
    await fillAndSave(newCard(page), link);
    await expect(menu(page).getByRole("button", { name: `Remove ${link.name}`, exact: true })).toBeVisible();
  }
  await expect.poll(() => shown(other), "added, and kept").toEqual([["Notes in Nebula", NEBULA], [TIDES.name, TIDES.url], [KILN.name, KILN.url]]);
  // Edit one.
  const tides = cardOf(page, (await idsShown(page))[1]);
  await tides.locator('input[data-fk^="link-name-"]').fill("Tide table, renamed");
  await tides.locator('[data-act="save-link"]').click();
  await expect.poll(() => shown(other), "renamed, and kept").toEqual([["Notes in Nebula", NEBULA], ["Tide table, renamed", TIDES.url], [KILN.name, KILN.url]]);
  // Remove one.
  await menu(page).getByRole("button", { name: `Remove ${KILN.name}`, exact: true }).click();
  await expect.poll(() => shown(other), "removed, and kept").toEqual([["Notes in Nebula", NEBULA], ["Tide table, renamed", TIDES.url]]);

  // A reload shows what was kept.
  await fresh(page, site.app);
  await logo(page).click();
  await expect(menu(page)).toBeVisible();
  await expect.poll(() => shown(page)).toEqual([["Notes in Nebula", NEBULA], ["Tide table, renamed", TIDES.url]]);
  expect(pageErrors).toEqual([]);
});
