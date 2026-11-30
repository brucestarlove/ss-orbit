// The quick menu's notes row (the board's `project_notes`), wide and on a phone: it opens in place as
// tall as its text (one line when empty, growing and shrinking as it is typed in, scrolling past 40% of
// the window), and it saves on a press outside the menu, on Cmd/Ctrl+Enter, and when the menu closes
// some other way, while Escape leaves the edit and not the menu. A save is proved by what the server
// holds and by the requests made, with a save beside every "nothing was saved". Full edition only: the
// notes are read back from the server.

import { expect, fresh, test } from "./support/fixtures.mjs";

const VIEWPORTS = [
  ["desktop", { width: 1280, height: 800 }],
  ["phone", { width: 390, height: 844 }]
];

const logo = (page) => page.getByRole("button", { name: "Quick menu", exact: true });
const menu = (page) => page.getByRole("dialog", { name: "Quick menu" });
const line = (page) => menu(page).getByRole("group", { name: /^Notes For You/ });
const field = (page) => menu(page).locator('[data-editing-field="project_notes"]');

test.beforeEach(({ target }) => {
  test.skip(target !== "full", "the notes are read back from a server");
});

/** The menu is open and still: it grows into place as it opens, so measure after that (a condition, not a wait). */
async function openMenu(page) {
  await logo(page).click();
  await expect(menu(page)).toBeVisible();
  await expect(line(page)).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime)).map((animation) => animation.finished.catch(() => null))));
}

/** What the server holds as the board's notes. */
async function held(orbit, board) {
  const { boards } = await orbit.get(`/api/bootstrap?board=${encodeURIComponent(board.slug)}`);
  return boards.find((one) => one.id === board.id).project_notes;
}

/** Every change of a board's notes the page sends, in order (what was sent, whatever the answer). */
function watchSaves(page) {
  const sent = [];
  page.on("request", (request) => {
    if (request.method() !== "PATCH" || !/\/api\/boards\//.test(request.url())) return;
    const body = request.postDataJSON();
    if (body && "project_notes" in body) sent.push(body.project_notes);
  });
  return sent;
}

/** A board with its notes, the page open on it with the menu open, and the saves watched. */
async function setUp({ page, orbit, notes }) {
  const board = await orbit.board("Garden planning rota");
  if (notes !== undefined) await orbit.notes(board, notes);
  const saves = watchSaves(page);
  await fresh(page, orbit.boardUrl(board.slug));
  await openMenu(page);
  return { board, saves };
}

async function edit(page, text) {
  await line(page).click();
  await expect(field(page)).toBeFocused();
  if (text !== undefined) await field(page).fill(text);
}

/** A press on the page outside the menu: a tap on the backdrop on a phone, a click beside the menu wide. */
async function pressOutside(page, vp) {
  const { width, height } = page.viewportSize();
  const at = { x: width - 12, y: height - 12 };
  const outside = await page.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    return Boolean(hit) && !document.querySelector(".qm-card").contains(hit);
  }, at);
  expect(outside, "the point pressed is outside the menu").toBe(true);
  if (vp === "phone") await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
}

/** The field's box, and what its height should be of. */
const measure = (page) =>
  field(page).evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      height: el.getBoundingClientRect().height,
      lineHeight: parseFloat(style.lineHeight),
      padding: parseFloat(style.paddingTop) + parseFloat(style.paddingBottom),
      scrolls: el.scrollHeight > el.clientHeight + 1,
      windowHeight: innerHeight
    };
  });

for (const [vp, viewport] of VIEWPORTS) {
  test.describe(vp, () => {
    test.use({ viewport, hasTouch: vp === "phone" });

    test("the row opens as tall as its text: one line when empty, growing and shrinking as it is typed in, scrolling past 40% of the window", async ({ page, orbit, pageErrors }) => {
      await setUp({ page, orbit });
      // Opening moves nothing: the closed line and the open field are one box.
      const closed = (await line(page).boundingBox()).height;
      await edit(page);
      const empty = await measure(page);
      expect(Math.abs(empty.height - closed), "the field is the closed line's height").toBeLessThanOrEqual(1);
      expect(empty.height, "one line when empty").toBeLessThan(empty.padding + empty.lineHeight * 1.5);

      // Typed in: one line keeps its height; each new line adds one line's height.
      await field(page).pressSequentially("First line");
      await expect.poll(async () => Math.abs((await measure(page)).height - empty.height), { message: "one line of text is as tall as none" }).toBeLessThanOrEqual(1);
      await field(page).press("Enter");
      await field(page).pressSequentially("Second line");
      await field(page).press("Enter");
      await field(page).pressSequentially("Third line");
      await expect.poll(async () => Math.abs((await measure(page)).height - (empty.height + 2 * empty.lineHeight)), { message: "three lines are two lines taller" }).toBeLessThanOrEqual(2);
      expect((await measure(page)).scrolls, "and need no scrolling").toBe(false);

      // Far past the window: capped at 40% of it, and the text scrolls inside.
      await field(page).fill(Array.from({ length: 150 }, (_, n) => `Note ${String(n + 1)}`).join("\n"));
      await expect.poll(async () => Math.abs((await measure(page)).height - 0.4 * viewport.height), { message: "capped at 40% of the window" }).toBeLessThanOrEqual(2);
      expect((await measure(page)).scrolls, "the text scrolls inside").toBe(true);

      // Shortened again: it gives the room back.
      await field(page).fill("One line again");
      await expect.poll(async () => Math.abs((await measure(page)).height - empty.height), { message: "back to one line" }).toBeLessThanOrEqual(1);
      expect((await measure(page)).scrolls).toBe(false);
      expect(pageErrors).toEqual([]);
    });

    test("a press outside the menu saves what was typed and closes the menu", async ({ page, orbit }) => {
      const { board, saves } = await setUp({ page, orbit, notes: "Old note" });
      // Control: a press outside with nothing changed saves nothing.
      await edit(page);
      await expect(field(page)).toHaveValue("Old note");
      await pressOutside(page, vp);
      await expect(menu(page)).toBeHidden();
      expect(saves, "nothing typed, nothing sent").toEqual([]);

      await openMenu(page);
      await edit(page, "New note from a press outside");
      await pressOutside(page, vp);
      await expect(menu(page), "the menu closed").toBeHidden();
      await expect.poll(() => held(orbit, board), { message: "the server holds what was typed" }).toBe("New note from a press outside");
      expect(saves).toEqual(["New note from a press outside"]);
    });

    test("leaving the field with a press on the menu itself saves too, and the menu stays open", async ({ page, orbit }) => {
      const { board, saves } = await setUp({ page, orbit, notes: "Old note" });
      await edit(page, "Typed, then pressed on the title");
      // Some browsers leave focus where it is on a press on something that cannot take it: this page does the same,
      // so only the row's own handling of the press can end the edit.
      await page.evaluate(() => addEventListener("mousedown", (event) => event.preventDefault(), true));
      await menu(page).getByRole("heading", { level: 2 }).click();
      await expect(field(page), "the edit is over").toHaveCount(0);
      await expect(menu(page), "the menu stays open").toBeVisible();
      await expect.poll(() => held(orbit, board)).toBe("Typed, then pressed on the title");
      expect(saves).toEqual(["Typed, then pressed on the title"]);
    });

    test("Cmd or Ctrl+Enter saves, leaves the menu open and the line back on the saved words, and an unchanged note sends nothing", async ({ page, orbit }) => {
      const { board, saves } = await setUp({ page, orbit, notes: "Old note" });
      // Control: nothing changed, so nothing is sent, and the edit is over all the same.
      await edit(page);
      await page.keyboard.press("Control+Enter");
      await expect(field(page)).toHaveCount(0);
      await expect(line(page)).toBeFocused();
      expect(saves, "an unchanged note sends nothing").toEqual([]);

      await edit(page, "Saved with Control");
      await page.keyboard.press("Control+Enter");
      await expect(field(page), "the edit is over").toHaveCount(0);
      await expect(menu(page), "the menu stays open").toBeVisible();
      await expect(line(page), "the line shows what was saved").toContainText("Saved with Control");
      await expect(line(page), "focus is back on the line").toBeFocused();
      await expect.poll(() => held(orbit, board)).toBe("Saved with Control");

      await edit(page, "Saved with Meta");
      await page.keyboard.press("Meta+Enter");
      await expect(field(page)).toHaveCount(0);
      await expect.poll(() => held(orbit, board)).toBe("Saved with Meta");
      expect(saves, "one save for each, none for the unchanged one").toEqual(["Saved with Control", "Saved with Meta"]);
      await expect(menu(page)).toBeVisible();
    });

    test("a menu that closes some other way saves what was typed", async ({ page, orbit }) => {
      const { board, saves } = await setUp({ page, orbit, notes: "Old note" });
      await edit(page, "Typed, then the page moved on");
      // Browsers differ in whether a field that is hidden under focus says it lost it, so this one is not left to say it:
      // the app hears no blur, and only the menu's own closing can save what was typed.
      await page.evaluate(() => {
        addEventListener("focusout", (event) => { if (event.target instanceof Element && event.target.matches("[data-editing-field]")) event.stopImmediatePropagation(); }, true);
      });
      // A route change (the browser's Back, a link) closes the menu with no press on it, and to the board already in view,
      // so no drawer takes focus either.
      await page.evaluate(() => { location.hash = `${location.hash}/`; });
      await expect(menu(page), "the menu closed").toBeHidden();
      await expect.poll(() => held(orbit, board), { message: "what was typed is saved, not lost" }).toBe("Typed, then the page moved on");
      expect(saves).toEqual(["Typed, then the page moved on"]);
    });

    test("Escape leaves the edit and not the menu, and saves nothing", async ({ page, orbit }) => {
      const { board, saves } = await setUp({ page, orbit, notes: "Old note" });
      await edit(page, "Typed, then thought better of it");
      await page.keyboard.press("Escape");
      await expect(field(page), "the edit is over").toHaveCount(0);
      await expect(menu(page), "the menu stays open").toBeVisible();
      await expect(line(page), "the line shows the notes as they were").toContainText("Old note");
      await expect(line(page), "focus is back on the line").toBeFocused();

      // Control: a save from the same row does go through, so "nothing saved" above was not a row that cannot save.
      await edit(page, "Kept this time");
      await page.keyboard.press("Control+Enter");
      await expect.poll(() => held(orbit, board)).toBe("Kept this time");
      expect(saves, "the cancelled text was never sent; the kept text was").toEqual(["Kept this time"]);

      // With no edit open, Escape is the menu's own again.
      await page.keyboard.press("Escape");
      await expect(menu(page), "a second Escape closes the menu").toBeHidden();
    });
  });
}
