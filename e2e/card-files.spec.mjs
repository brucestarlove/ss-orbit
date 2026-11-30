// A card's linked files: the AI plan's and the work summary's "Open full" buttons. None shows on a
// card without that link; a web link opens a new tab with no opener; a file kept with the board opens
// the left drawer with its text; one that can't be read shows the drawer's error state and asks for
// nothing (no prompt), on the full edition (the browser edition has no AI record). A card's Status
// History also lists a change of title, on both editions.

import { activate, afterSave, boardCard, drawer, expect, fresh, test } from "./support/fixtures.mjs";

const PLAN_LINK = "https://nebula.starscape.app/app/p/k3v9x2m1qa/Design/Handoff.md";
const FIELDS = { plan: "plan_artifact_path", report: "implementation_artifact_path" };

test("Open full: none without a link, a web link opens a new tab, a kept file opens the drawer, a file that can't be read says so and asks for nothing", async ({ page, context, target, orbit, pageErrors }) => {
  test.skip(target !== "full", "the browser edition has no AI record");
  await context.route("https://nebula.starscape.app/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>Nebula stub</title>stub" }));
  const dialogs = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });

  const board = await orbit.board("Harvest notes", { ai_enabled: true });
  const bare = await orbit.card(board, { title: "A card with no links" });
  const web = await orbit.card(board, { title: "A card linking Nebula" });
  const kept = await orbit.card(board, { title: "A card with a kept report" });
  const lost = await orbit.card(board, { title: "A card with a report that is gone" });
  await orbit.patch(`/api/tickets/${web.id}`, { [FIELDS.plan]: PLAN_LINK });
  // A file kept with the board: stored through the API, then linked by the path it answers with.
  const stored = await orbit.post(`/api/tickets/${kept.id}/artifacts/markdown`, { filename: "report.md", content: "# Beds one to four\n\nMulched and watered." });
  await orbit.patch(`/api/tickets/${kept.id}`, { [FIELDS.report]: stored.path });
  await orbit.patch(`/api/tickets/${lost.id}`, { [FIELDS.report]: "notes/missing.md" });

  // The AI record opens with the card, as it was left.
  await context.addInitScript((ids) => {
    try {
      for (const id of ids) localStorage.setItem(`mab_ai_plan_open:${id}`, "1");
    } catch {
      /* about:blank has no storage */
    }
  }, [bare.id, web.id, kept.id, lost.id]);

  const open = async (card) => {
    await fresh(page, orbit.boardUrl(board.slug, `/t/${card.id}`));
    const panel = page.getByRole("complementary", { name: "Panel" });
    // The record is on screen (its editors show), so what the buttons' absence means is something.
    await expect(panel.locator('[data-edit-field="ai_plan"]'), "the AI record is open").toBeVisible();
    return panel;
  };
  const button = (panel, which) => panel.locator(`[data-artifact-field="${FIELDS[which]}"]`);

  // No link, no button.
  let panel = await open(bare);
  await expect(panel.locator("[data-artifact-field]")).toHaveCount(0);

  // A web link: the plan's button only, a new tab with no opener, and nothing opened in the drawer.
  panel = await open(web);
  await expect(button(panel, "plan")).toHaveCount(1);
  await expect(button(panel, "plan"), "it is a web link, not a kept file").not.toHaveAttribute("data-open-artifact", /.+/);
  await expect(button(panel, "report"), "the report has no link").toHaveCount(0);
  // From the keyboard: Playwright's WebKit stalls on clicks inside the drawer.
  const [popup] = await Promise.all([context.waitForEvent("page"), activate(button(panel, "plan"))]);
  await popup.waitForLoadState();
  expect(popup.url(), "it opens Nebula in a new tab").toBe(PLAN_LINK);
  expect(await popup.evaluate(() => window.opener === null), "the new tab can't reach Orbit's window").toBe(true);
  await popup.close();
  await expect(page.locator("#artifactDrawer"), "the drawer stays shut").toBeHidden();

  // A file kept with the board: the left drawer opens with its text.
  panel = await open(kept);
  await expect(button(panel, "report")).toHaveAttribute("data-open-artifact", stored.path);
  await expect(button(panel, "plan"), "the plan has no link").toHaveCount(0);
  await activate(button(panel, "report"));
  const drawer = page.locator("#artifactDrawer");
  await expect(drawer).toBeVisible();
  await expect(drawer.locator("#artifactDrawerBody article.markdown-body h1"), "its text, rendered").toHaveText("Beds one to four");
  await expect(drawer.locator(".artifact-drawer-error")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(drawer, "Escape closes the drawer alone").toBeHidden();
  await expect(panel, "and leaves the card open").toBeVisible();

  // A file that can't be read: the drawer's error state, the error's code, and no prompt.
  panel = await open(lost);
  await activate(button(panel, "report"));
  await expect(drawer).toBeVisible();
  await expect(drawer.locator(".artifact-drawer-error"), "the error state").toHaveText(/artifact_[a-z_]+/);
  await expect(drawer.locator("article.markdown-body")).toHaveCount(0);
  expect(dialogs, "nothing asked for another path").toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("a card's Status History lists a rename as one row more, and a rename to the same title adds none", { tag: "@site" }, async ({ page, target, launchOrbit, site, pageErrors }) => {
  let title;
  let again = async () => undefined;
  if (target === "full") {
    const orbit = await launchOrbit();
    const board = await orbit.board("History check");
    title = "Water the beds";
    const card = await orbit.card(board, { title });
    // The same title sent again by another client (the app itself sends nothing for an unchanged title).
    again = () => orbit.patch(`/api/tickets/${card.id}`, { title: "Water the beds twice" });
    await fresh(page, orbit.boardUrl(board.slug));
  } else {
    title = "Edit a card and watch it persist";
    await fresh(page, site.app);
  }
  await boardCard(page, title).getByRole("heading").click();
  const panel = drawer(page);
  const rows = panel.locator(".status-change");
  const heading = panel.getByRole("button", { name: "Edit ticket title" });
  await expect(heading).toHaveText(title);
  const before = await rows.count();

  const rename = async (name) => {
    await afterSave(page, async () => {
      await activate(heading);
      const field = panel.getByRole("textbox").first();
      await field.fill(name);
      await field.press("Enter");
    });
    await expect(heading).toHaveText(name);
  };
  await rename("Water the beds twice");
  await expect(rows, "the rename is one row more").toHaveCount(before + 1);
  // The row is the rename's: it names the new title (fixture data), whatever its wording.
  await expect(rows.last()).toContainText("Water the beds twice");

  // Saving the same title again changes nothing, so the history doesn't grow.
  await rename("Water the beds twice");
  await expect(rows).toHaveCount(before + 1);

  await again();
  // Kept: a reload reads the same history.
  await fresh(page, page.url());
  await expect(panel.getByRole("button", { name: "Edit ticket title" })).toHaveText("Water the beds twice");
  await expect(rows).toHaveCount(before + 1);
  expect(pageErrors).toEqual([]);
});
