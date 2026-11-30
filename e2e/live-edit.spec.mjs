// An agent writing on the board never erases what a person is typing. Live
// updates redraw the board at once; the open card waits while someone is
// mid-edit there, then catches up when they leave, and the quick menu's notes
// row keeps what is typed in it. Agents
// exist only on `orbit run`, so this runs on the full edition only.

import { activate, afterSave, boardCard, drawer, expect, fresh, test } from "./support/fixtures.mjs";

const DRAFT = "A thought I am still typing";
// Long enough for the live update (a 300 ms debounce, a read and a redraw) to have landed.
const LIVE = 1200;

test("a person's drafts and focus survive an agent's writes, and catch up after", async ({ page, orbit, pageErrors }) => {
  const board = await orbit.board("Live edits", { ai_enabled: true });
  const open = await orbit.card(board, { title: "Open card" });
  const other = await orbit.card(board, { title: "Other card", description: "Has a body, so its card has a toggle to focus." });
  const agentNote = (card, text) => orbit.cmd(`note #${card.number}`, { text, board: board.slug, agent: "wren" });

  await fresh(page, orbit.boardUrl(board.slug));
  await boardCard(page, "Open card").getByRole("heading").click();
  const panel = drawer(page);
  const comment = panel.getByRole("textbox", { name: "Add a comment, decision, or instruction..." });
  await expect(comment).toBeVisible();

  // Control: with nothing typed, an agent's note on the open card shows at once.
  await agentNote(open, "First note from wren.");
  await expect(panel, "with nothing typed, the open card updates live").toContainText("First note from wren.");

  // A half-written comment survives a note on another card, and on this one.
  await comment.focus();
  await page.keyboard.type(DRAFT);
  await agentNote(other, "Working on the other card.");
  await page.waitForTimeout(LIVE);
  await expect(comment, "a comment draft survives a note on another card").toHaveValue(DRAFT);
  await agentNote(open, "Second note from wren.");
  await page.waitForTimeout(LIVE);
  await expect(comment, "a comment draft survives a note on the open card").toHaveValue(DRAFT);
  await expect(comment, "focus stays in the comment").toBeFocused();

  // Typed, then looked away: the draft survives with focus elsewhere too.
  await comment.blur();
  await agentNote(other, "Still on the other card.");
  await page.waitForTimeout(LIVE);
  await expect(comment, "a draft you looked away from survives a note").toHaveValue(DRAFT);
  await comment.focus();
  await expect(boardCard(page, "Other card"), "the board itself still updates while you type").toHaveCount(1);

  // Sending the comment shows it, and the card catches up with wren's note.
  await afterSave(page, () => activate(panel.getByRole("button", { name: "Comment", exact: true })));
  await expect(comment).toHaveValue("");
  await expect(panel, "after sending, the card shows your comment").toContainText(DRAFT);
  await expect(panel, "and the agent's").toContainText("Second note from wren.");

  // An open description editor survives a note; Escape cancels and the card catches up.
  await activate(panel.getByRole("button", { name: "Edit ticket description" }));
  const editor = panel.getByRole("textbox", { name: "Edit ticket description" });
  await expect(editor).toBeVisible();
  await editor.fill("Half a description");
  await agentNote(open, "Third note from wren.");
  await page.waitForTimeout(LIVE);
  await expect(editor, "an open description editor survives a note").toHaveValue("Half a description");
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(panel, "Escape keeps the card open").toBeVisible();
  await expect(panel.getByRole("button", { name: "Link a Nebula file or folder" })).toBeVisible();
  await expect(panel, "leaving the editor catches the card up").toContainText("Third note from wren.");

  // The Nebula form survives too.
  await activate(panel.getByRole("button", { name: "Link a Nebula file or folder" }));
  const link = panel.getByRole("textbox", { name: "Link to a Nebula file or folder" });
  await link.fill("https://nebula.starscape.app/app/p/abc/Plan.md");
  await agentNote(other, "More on the other card.");
  await page.waitForTimeout(LIVE);
  await expect(link, "the Nebula form survives a note").toHaveValue("https://nebula.starscape.app/app/p/abc/Plan.md");
  await link.press("Escape");
  // Leaving the form lets the held redraw run; let it land before focusing what it draws.
  await expect(link).toHaveCount(0);
  await page.waitForTimeout(400);

  // A keyboard user's place survives a live update: on a card's button, and on the board.
  const add = panel.getByRole("button", { name: "Link a Nebula file or folder" });
  await add.focus();
  await agentNote(other, "Keyboard check on the other card.");
  await page.waitForTimeout(LIVE);
  await expect(add, "keyboard focus on a card's button survives a note").toBeFocused();
  const toggle = boardCard(page, "Other card").getByRole("button", { expanded: false });
  await toggle.focus();
  await agentNote(other, "Board keyboard check.");
  await page.waitForTimeout(LIVE);
  await expect(boardCard(page, "Other card").getByRole("button").first(), "keyboard focus on the board survives a note").toBeFocused();

  // The quick menu's notes row: an open editor survives a note, and a change to the notes themselves.
  await orbit.notes(board, "Board notes.");
  await fresh(page, orbit.boardUrl(board.slug));
  await activate(page.getByRole("button", { name: "Quick menu", exact: true }));
  const quickMenu = page.getByRole("dialog", { name: "Quick menu" });
  await expect(quickMenu).toBeVisible();
  await activate(quickMenu.getByRole("group", { name: /^Notes For You/ }));
  const notes = quickMenu.getByRole("textbox", { name: /Notes For You/ });
  await notes.fill("Board notes, being rewritten");
  await agentNote(other, "Yet more on the other card.");
  await page.waitForTimeout(LIVE);
  await expect(notes, "an open notes editor survives a note").toHaveValue("Board notes, being rewritten");
  await expect(notes, "and keeps focus").toBeFocused();
  await orbit.notes(board, "Board notes, changed from elsewhere.");
  await page.waitForTimeout(LIVE);
  await expect(notes, "and a change to the notes from elsewhere").toHaveValue("Board notes, being rewritten");

  expect(pageErrors).toEqual([]);
});
