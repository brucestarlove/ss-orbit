// A board duplicated in the same Orbit has cross-board links of its own
// (a link stored with an id of its own). The copy is made as a person
// makes one, Settings > Data > Import as New Board with the board's export;
// then, on the other board's card, the person removes the copy's link from
// the Related panel. The original keeps its link, and no two links in the
// Orbit share an id.

import { activate, drawer, expect, fresh, ready, test, topbarButton } from "./support/fixtures.mjs";

/** The ids of a card's cross-board links, as its relations list them. */
const crossIds = async (orbit, slug, id) => (await orbit.get(`/api/tickets/${id}/relations?board=${slug}`)).cross_board.map((link) => link.id);

test("a duplicated board's cross-board link is its own: removing it from the other card leaves the original's", async ({ page, launchOrbit, pageErrors }) => {
  const orbit = await launchOrbit();
  const game = await orbit.board("Game", { slug: "game" });
  const ident = await orbit.board("Ident", { slug: "ident" });
  const launch = await orbit.card(game, { title: "Launch" });
  const payments = await orbit.card(ident, { title: "Payments" });
  await orbit.cmd("link game#1 blocked-by ident#1");
  const exported = await orbit.get("/api/boards/game/export");

  await page.goto(orbit.boardUrl("game"));
  await ready(page);
  await activate(topbarButton(page, "Settings"));
  await activate(drawer(page).getByRole("tab", { name: "Data", exact: true }));
  await page.locator("#importSnapshotAsNewFile").setInputFiles({ name: "game.orbit.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(exported)) });
  await expect.poll(async () => (await orbit.get("/api/boards")).boards.map((board) => board.slug).sort()).toEqual(["game", "game-2", "ident"]);
  const copy = (await orbit.get("/api/tickets/lookup?board=game-2&number=1")).ticket;

  // Each board's link has an id of its own, unique across the Orbit.
  const before = [...(await crossIds(orbit, "game", launch.id)), ...(await crossIds(orbit, "game-2", copy.id))];
  expect(before).toHaveLength(2);
  expect(new Set(before).size).toBe(2);

  await fresh(page, orbit.boardUrl("ident", `/t/${payments.id}`));
  const related = drawer(page);
  await expect(related.getByText("blocks · game", { exact: true })).toBeVisible();
  await expect(related.getByText("blocks · game-2", { exact: true })).toBeVisible();
  const copyRow = related.getByRole("article").filter({ has: page.getByText("blocks · game-2", { exact: true }) });
  await activate(copyRow.getByRole("button", { name: "Remove relation" }));
  await expect(page.getByText("Relation removed").first()).toBeVisible();
  await expect(related.getByText("blocks · game-2", { exact: true })).toHaveCount(0);
  await expect(related.getByText("blocks · game", { exact: true })).toBeVisible();

  // The original keeps its blocker; the copy's is gone.
  expect(await crossIds(orbit, "game", launch.id)).toEqual([before[0]]);
  expect(await crossIds(orbit, "game-2", copy.id)).toEqual([]);
  expect((await orbit.cmd("card game#1")).text).toContain("ident#1");
  expect((await orbit.cmd("card game-2#1")).text).not.toContain("ident#1");
  expect(pageErrors).toEqual([]);
});
