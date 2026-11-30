// Lanes that swipe on phones (2.0.6). Under 640 px the board snaps a lane at a
// time; from 641 px it pans as before. What these specs read is state and
// geometry: computed styles, which lane the board rests on (the lane's box
// against the board's, after `scrollend`), what a drag left in the database.
// Swipes are real touch events sent through CDP, so they run in Chromium
// only; WebKit scrolls the board by a lane's width minus a little and waits
// for it to settle. No test here depends on a fast fling (Chromium's
// simulated fling doesn't move the board from a lane's body at this lane
// width: a real phone decides whether that is a fault).

import { drawer, expect, fresh, test } from "./support/fixtures.mjs";

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const EXTRA = ["Planting", "Growing", "Harvest", "Drying", "Storing", "Selling"];

// ---- the board under test ---------------------------------------------------

/** A board of seven lanes (AI off, so every lane shows): lane 1 long enough to scroll, three cards in each other lane. */
async function seed(orbit, { cards = 22 } = {}) {
  const board = await orbit.board("Swipe Garden");
  await orbit.patch(`/api/boards/${board.id}`, { ai_enabled: false });
  const read = async () => {
    const boot = await orbit.get(`/api/bootstrap?board=${board.slug}`);
    return boot.states.filter((s) => s.board_id === board.id && !/^ai ready$/i.test(s.name)).sort((a, b) => a.position - b.position);
  };
  let lanes = await read();
  for (let i = 0; lanes.length < 7; i += 1) {
    await orbit.post(`/api/boards/${board.id}/states`, { name: EXTRA[i] });
    lanes = await read();
  }
  const first = [];
  for (let i = 0; i < cards; i += 1) {
    const made = await orbit.card(board, { state_id: lanes[0].id, title: `Garden job ${i + 1}` });
    first.push(made.ticket?.id ?? made.id);
  }
  const perLane = [];
  for (let l = 1; l < lanes.length; l += 1) {
    for (let k = 0; k < 3; k += 1) {
      const made = await orbit.card(board, { state_id: lanes[l].id, title: `${lanes[l].name} job ${k + 1}` });
      perLane.push({ lane: l, id: made.ticket?.id ?? made.id, title: `${lanes[l].name} job ${k + 1}` });
    }
  }
  return { board, lanes, first, perLane, read, url: orbit.boardUrl(board.slug) };
}

async function openSeeded(page, orbit, extra) {
  const s = await seed(orbit, extra);
  await fresh(page, s.url);
  await expect(page.locator(".kanban > .lane[data-state-id]")).toHaveCount(s.lanes.length);
  return s;
}

// ---- reading the board ------------------------------------------------------

/** The board's and every lane's box, in viewport pixels. */
const GEO = () => {
  const k = document.querySelector(".kanban");
  const kb = k.getBoundingClientRect();
  const kl = kb.left + k.clientLeft;
  const lanes = [...k.querySelectorAll(":scope > .lane[data-state-id]")].map((l) => {
    const r = l.getBoundingClientRect();
    return { id: l.dataset.stateId, name: l.dataset.stateName, mid: (r.left + r.right) / 2, left: r.left, right: r.right };
  });
  return { left: k.scrollLeft, max: k.scrollWidth - k.clientWidth, kl, kr: kl + k.clientWidth, bc: kl + k.clientWidth / 2, lanes, snap: getComputedStyle(k).scrollSnapType };
};

/** The lane the board rests on (its index), or -1 between lanes. The ends rest at the edge: the first lane at the left, the last at the right. */
function resting(g) {
  if (g.left <= 1) return 0;
  const centred = g.lanes.findIndex((l) => Math.abs(l.mid - g.bc) <= 1.5);
  if (centred >= 0) return centred;
  if (g.left >= g.max - 1) return g.lanes.length - 1;
  return -1;
}

const geo = (page) => page.evaluate(GEO);
const restingLane = async (page) => resting(await geo(page));

/** Count the board's `scrollend`s from now on. */
const watchEnds = (page) =>
  page.evaluate(() => {
    window.__ends = 0;
    document.querySelector(".kanban").addEventListener("scrollend", () => { window.__ends += 1; });
  });

/** The board ended a scroll, and rests on this lane (still, a frame later). */
async function restsOn(page, lane) {
  await page.waitForFunction(() => window.__ends > 0);
  await expect.poll(() => restingLane(page)).toBe(lane);
  await frame(page);
  expect(await restingLane(page), "and stays there").toBe(lane);
}

const frame = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done())));

/** Scroll the board so a lane is centred, at once. */
const centre = (page, index) =>
  page.evaluate((n) => {
    const k = document.querySelector(".kanban");
    const l = k.querySelectorAll(":scope > .lane[data-state-id]")[n];
    k.scrollTo({ left: l.offsetLeft - (k.clientWidth - l.offsetWidth) / 2, behavior: "instant" });
  }, index);

/** How far a lane's centre is from the next lane's, so a scroll can be "a lane's width minus a little". */
const laneStep = (page) =>
  page.evaluate(() => {
    const l = document.querySelectorAll(".kanban > .lane[data-state-id]");
    return l[1].getBoundingClientRect().left - l[0].getBoundingClientRect().left;
  });

const styleOf = (page, selector, props) =>
  page.evaluate(([sel, names]) => {
    const cs = getComputedStyle(document.querySelector(sel));
    return Object.fromEntries(names.map((n) => [n, cs[n]]));
  }, [selector, props]);

// ---- touch through CDP (Chromium) ------------------------------------------

const touch = (cdp, type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });

/** One finger moves from (x, y) by (dx, dy) in equal steps, one per frame, and lifts. */
async function swipe(page, cdp, { x, y, dx = 0, dy = 0, steps = 10 }) {
  await touch(cdp, "touchStart", [[x, y]]);
  for (let i = 1; i <= steps; i += 1) {
    await touch(cdp, "touchMove", [[x + (dx * i) / steps, y + (dy * i) / steps]]);
    await frame(page);
  }
  await touch(cdp, "touchEnd", []);
}

const cdpOf = (page) => page.context().newCDPSession(page);

/** Where a finger can land on the nth lane's header, and on its first card (a point inside both, near their right). */
async function fingerSpots(page, n) {
  const lane = page.locator(".kanban > .lane[data-state-id]").nth(n);
  const head = await lane.locator("[data-lane-handle]").boundingBox();
  const card = await lane.locator(".card").first().boundingBox();
  return { header: { x: head.x + head.width - 40, y: head.y + head.height / 2 }, card: { x: card.x + card.width - 40, y: card.y + card.height / 2 } };
}

// ---- 1. the stylesheet's two modes ------------------------------------------

test.describe("which widths snap", () => {
  const SNAPS = { "scroll-snap-type": "x mandatory" };
  // 390 and 640 are phones (the rule is max-width: 640px); 641 and up pan as they always did.
  for (const [width, phone] of [[390, true], [640, true], [641, false], [1280, false]]) {
    test(`${width} px ${phone ? "snaps to lanes" : "pans freely, lanes as before"}`, async ({ page, orbit }) => {
      await page.setViewportSize({ width, height: 800 });
      await openSeeded(page, orbit, { cards: 3 });
      const board = await styleOf(page, ".kanban", ["scrollSnapType", "touchAction", "scrollBehavior"]);
      const lane = await styleOf(page, ".kanban > .lane[data-state-id]", ["scrollSnapAlign", "scrollSnapStop"]);
      const body = await styleOf(page, ".lane[data-flat] > .lane-body", ["overscrollBehaviorX", "overscrollBehaviorY"]);
      if (phone) {
        expect(board.scrollSnapType).toBe(SNAPS["scroll-snap-type"]);
        expect(board.touchAction).toBe("pan-x pan-y");
        expect(board.scrollBehavior).toBe("smooth");
        expect(lane).toEqual({ scrollSnapAlign: "center", scrollSnapStop: "always" });
        expect(body).toEqual({ overscrollBehaviorX: "auto", overscrollBehaviorY: "contain" });
      } else {
        expect(board).toEqual({ scrollSnapType: "none", touchAction: "pan-y", scrollBehavior: "auto" });
        expect(lane).toEqual({ scrollSnapAlign: "none", scrollSnapStop: "normal" });
        expect(body).toEqual({ overscrollBehaviorX: "contain", overscrollBehaviorY: "contain" });
        // The lane widths of 2.0.4: a column's own minimum (18rem up to 720 px, 22rem above), not the phone's nearly-the-board.
        const widths = await page.evaluate(() => ({ lane: document.querySelector(".kanban > .lane[data-state-id]").getBoundingClientRect().width, inside: document.querySelector(".kanban").clientWidth }));
        expect(widths.lane).toBeGreaterThanOrEqual(width <= 720 ? 288 - 0.5 : 352 - 0.5);
        expect(widths.lane).toBeLessThan(widths.inside - 40);
      }
    });
  }
});

// ---- 10. the neighbours' edges ----------------------------------------------

test.describe("the lanes on both sides show their edges", () => {
  for (const width of [360, 390, 430]) {
    test(`${width} px: lane 2 centred leaves 8 to 40 px of each neighbour`, async ({ page, orbit }) => {
      await page.setViewportSize({ width, height: 800 });
      await openSeeded(page, orbit, { cards: 3 });
      await watchEnds(page);
      await centre(page, 1);
      await expect.poll(() => restingLane(page)).toBe(1);
      const g = await geo(page);
      const left = g.lanes[0].right - g.kl;
      const right = g.kr - g.lanes[2].left;
      expect(left, "the lane before shows").toBeGreaterThanOrEqual(8);
      expect(left).toBeLessThanOrEqual(40);
      expect(right, "the lane after shows").toBeGreaterThanOrEqual(8);
      expect(right).toBeLessThanOrEqual(40);
      // The lane in view is narrower than the board's inside: that is what leaves the edges.
      expect(g.lanes[1].right - g.lanes[1].left).toBeLessThan(g.kr - g.kl - 16);
    });
  }
});

// ---- 2, 3, 4. swiping (Chromium: real touch) ---------------------------------

test.describe("one finger on a phone", () => {
  test.use(PHONE);

  test("a sideways swipe moves the board one lane, from the header or a card, and the first lane rests at the left edge", async ({ page, orbit, browserName }) => {
    await openSeeded(page, orbit);
    await watchEnds(page);
    const first = await geo(page);
    expect(resting(first), "the board opens on lane 1").toBe(0);
    expect(first.left, "at its left edge").toBe(0);
    expect(first.lanes[0].left - first.kl, "lane 1 sits at the board's padding").toBeLessThan(24);
    expect(first.snap).toBe("x mandatory");

    if (browserName !== "chromium") {
      // WebKit can't swipe here: scroll a lane's width minus a little and let the snap finish it.
      const step = await laneStep(page);
      await page.evaluate((d) => document.querySelector(".kanban").scrollBy({ left: d - 40, behavior: "instant" }), step);
      await restsOn(page, 1);
      await page.evaluate(() => { window.__ends = 0; });
      await page.evaluate((d) => document.querySelector(".kanban").scrollBy({ left: -(d - 40), behavior: "instant" }), step);
      await restsOn(page, 0);
      expect((await geo(page)).left).toBe(0);
      return;
    }
    const cdp = await cdpOf(page);
    // From a lane's header.
    let spots = await fingerSpots(page, 0);
    await swipe(page, cdp, { ...spots.header, dx: -200 });
    await restsOn(page, 1);
    // From a card, in the next lane.
    await page.evaluate(() => { window.__ends = 0; });
    spots = await fingerSpots(page, 1);
    await swipe(page, cdp, { ...spots.card, dx: -200 });
    await restsOn(page, 2);
    // And back, twice, to the first lane, which rests at the left edge.
    for (const lane of [1, 0]) {
      await page.evaluate(() => { window.__ends = 0; });
      spots = await fingerSpots(page, lane + 1);
      await swipe(page, cdp, { x: 80, y: spots.card.y, dx: 200 });
      await restsOn(page, lane);
    }
    expect((await geo(page)).left, "the first lane is at the left edge again").toBe(0);
  });

  test("a vertical swipe scrolls the lane's cards and leaves the board where it was, also with a little drift", async ({ page, orbit, browserName }) => {
    test.skip(browserName !== "chromium", "WebKit can't send touch swipes through Playwright");
    await openSeeded(page, orbit);
    await watchEnds(page);
    const cdp = await cdpOf(page);
    const read = () => page.evaluate(() => ({ board: document.querySelector(".kanban").scrollLeft, body: document.querySelector(".lane-body").scrollTop }));
    const before = await read();
    await swipe(page, cdp, { x: 200, y: 600, dy: -300, steps: 8 });
    await expect.poll(async () => (await read()).body, "the cards scroll").toBeGreaterThan(before.body + 50);
    const straight = await read();
    expect(straight.board, "and the board stays").toBe(before.board);
    // A little sideways drift on the way up and down.
    await swipe(page, cdp, { x: 200, y: 600, dx: -20, dy: -250, steps: 8 });
    await expect.poll(async () => (await read()).body, "the cards scroll again").toBeGreaterThan(straight.body + 50);
    await swipe(page, cdp, { x: 200, y: 350, dx: 20, dy: 300, steps: 8 });
    await expect.poll(async () => (await read()).body, "and back").toBeLessThan(straight.body);
    expect((await read()).board, "the board never turned").toBe(0);
    expect(await restingLane(page)).toBe(0);
    // Control: a sideways swipe at the same place does turn the board.
    await swipe(page, cdp, { x: 300, y: 400, dx: -200 });
    await restsOn(page, 1);
  });

  test("a held finger moves nothing and starts no drag, and the contextmenu a long press ends in opens the card's menu", async ({ page, orbit, browserName }) => {
    test.skip(browserName !== "chromium", "WebKit can't send touch swipes through Playwright");
    await openSeeded(page, orbit);
    await watchEnds(page);
    await page.evaluate(() => {
      window.__ev = [];
      for (const name of ["dragstart", "pointercancel"]) document.addEventListener(name, () => window.__ev.push(name), true);
    });
    const cdp = await cdpOf(page);
    // Control first (the hold leaves Chromium's touch handling busy for a while): the same finger, moving, turns the board there and back.
    let spots = await fingerSpots(page, 0);
    await swipe(page, cdp, { ...spots.card, dx: -200 });
    await restsOn(page, 1);
    await page.evaluate(() => { window.__ends = 0; });
    spots = await fingerSpots(page, 1);
    await swipe(page, cdp, { x: 80, y: spots.card.y, dx: 200 });
    await restsOn(page, 0);
    const { card } = await fingerSpots(page, 0);
    // (a swipe ends in a pointercancel, as the browser takes the touch to scroll: count from here)
    await page.evaluate(() => { window.__ev = []; });
    await touch(cdp, "touchStart", [[card.x, card.y]]);
    await touch(cdp, "touchMove", [[card.x + 2, card.y + 1]]);
    // The hold itself is the stimulus: a finger resting for longer than a long press takes.
    await page.evaluate(() => new Promise((done) => setTimeout(done, 900)));
    await touch(cdp, "touchEnd", []);
    const held = await page.evaluate(() => ({ left: document.querySelector(".kanban").scrollLeft, top: document.querySelector(".lane-body").scrollTop, events: window.__ev }));
    expect(held.left, "the board didn't move").toBe(0);
    expect(held.top, "the lane didn't scroll").toBe(0);
    expect(held.events, "no drag began, no touch was cancelled").toEqual([]);

    // CDP makes no long-press gesture here, so send the event a long press ends in.
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.evaluate(() => {
      const c = document.querySelector(".lane .card");
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 20, button: 2 }));
    });
    await expect(page.getByRole("menu").first()).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Move to" })).toBeVisible();
  });
});

// ---- 7. a card's lane comes into view ---------------------------------------

test.describe("a card's lane comes into view", () => {
  test.describe("on a phone", () => {
    test.use(PHONE);

    test("a card opened by its link brings its lane into view, snapped", async ({ page, orbit }) => {
      const s = await seed(orbit, { cards: 3 });
      const target = s.perLane.find((p) => p.lane === 4);
      await fresh(page, orbit.boardUrl(s.board.slug, `/t/${target.id}`));
      await expect(drawer(page)).toBeVisible();
      await expect.poll(() => restingLane(page)).toBe(4);
      expect((await geo(page)).snap).toBe("x mandatory");
    });

    test("a card moved to another lane from its menu brings that lane into view", async ({ page, orbit }) => {
      const s = await openSeeded(page, orbit, { cards: 4 });
      const last = s.lanes.length - 1;
      await watchEnds(page);
      const card = page.locator(".kanban > .lane[data-state-id]").first().locator(".card").nth(1);
      const title = (await card.locator("h3").textContent()).trim();
      await card.click({ button: "right", position: { x: 40, y: 12 } });
      await page.getByRole("menuitem", { name: "Move to" }).click();
      await page.getByRole("menuitemradio", { name: s.lanes[last].name, exact: true }).click();
      await expect.poll(() => restingLane(page)).toBe(last);
      await expect.poll(async () => (await s.read()) && (await orbit.get(`/api/bootstrap?board=${s.board.slug}`)).tickets.find((t) => t.title === title)?.state_id).toBe(s.lanes[last].id);
    });

    test("a card moved to another lane from its drawer brings that lane into view", async ({ page, orbit }) => {
      const s = await seed(orbit, { cards: 4 });
      await fresh(page, orbit.boardUrl(s.board.slug, `/t/${s.first[0]}`));
      await expect(drawer(page)).toBeVisible();
      expect(await restingLane(page), "opened on the lane it is in").toBe(0);
      await drawer(page).locator("[data-meta-field=\"state_id\"]").selectOption(s.lanes[5].id);
      await expect.poll(() => restingLane(page)).toBe(5);
      expect((await orbit.get(`/api/bootstrap?board=${s.board.slug}`)).tickets.find((t) => t.id === s.first[0]).state_id).toBe(s.lanes[5].id);
    });
  });

  test.describe("where the board doesn't snap", () => {
    test("a card opened by its link, or moved from its drawer, moves the board nowhere", async ({ page, orbit }) => {
      const s = await seed(orbit, { cards: 4 });
      const target = s.perLane.find((p) => p.lane === 4);
      await fresh(page, orbit.boardUrl(s.board.slug, `/t/${target.id}`));
      await expect(drawer(page)).toBeVisible();
      // The drawer has the card (its lane is known by then, so the board has been told about it) and the board scrolls.
      await expect(drawer(page).locator("[data-meta-field=\"state_id\"]")).toHaveValue(s.lanes[4].id);
      await frame(page);
      await frame(page);
      expect((await geo(page)).max, "a board that does scroll").toBeGreaterThan(300);
      expect((await geo(page)).snap).toBe("none");
      expect((await geo(page)).left, "opened by its link").toBe(0);
      // Moved from the drawer to the last lane, which is far off the screen: the control that a move happened is the database and the lane's own heading.
      const last = s.lanes.length - 1;
      await drawer(page).locator("[data-meta-field=\"state_id\"]").selectOption(s.lanes[last].id);
      await expect.poll(async () => (await orbit.get(`/api/bootstrap?board=${s.board.slug}`)).tickets.find((t) => t.id === target.id).state_id).toBe(s.lanes[last].id);
      await expect(page.locator(`.kanban > .lane[data-state-id="${s.lanes[last].id}"]`).getByRole("heading", { name: target.title })).toHaveCount(1);
      await frame(page);
      await frame(page);
      expect((await geo(page)).left, "moved from its drawer").toBe(0);
    });
  });
});

// ---- 9. the lane in view stays in view --------------------------------------

/** DELETE through the API (the suite's handle has no delete). */
async function remove(orbit, path) {
  const response = await fetch(`${orbit.base}${path}`, { method: "DELETE", headers: { "content-type": "application/json" } });
  if (!response.ok) throw new Error(`DELETE ${path}: ${response.status}`);
}

test.describe("the lane in view stays in view", () => {
  test.use(PHONE);

  test("lanes added or removed before or after it, or the lane moved one place, leave it in view", async ({ page, orbit }) => {
    const s = await openSeeded(page, orbit, { cards: 3 });
    const lanes = page.locator(".kanban > .lane[data-state-id]");
    await centre(page, 3);
    await expect.poll(() => restingLane(page)).toBe(3);
    const view = s.lanes[3].id;
    const inView = async () => (await geo(page)).lanes[await restingLane(page)]?.id;
    // The count is the proof the change arrived; after it, two frames let layout and the re-snap finish.
    const countIs = async (n) => {
      await expect(lanes).toHaveCount(n);
      await frame(page);
      await frame(page);
    };
    const total = s.lanes.length;

    const early = await orbit.post(`/api/boards/${s.board.id}/states`, { name: "Added early", before: s.lanes[1].id });
    await countIs(total + 1);
    expect(await lanes.nth(1).getAttribute("data-state-name"), "added where it was asked").toBe("Added early");
    await expect.poll(inView, "after a lane added before it").toBe(view);
    await remove(orbit, `/api/states/${(early.state || early).id}`);
    await countIs(total);
    await expect.poll(inView, "after a lane removed before it").toBe(view);

    const late = await orbit.post(`/api/boards/${s.board.id}/states`, { name: "Added late", after: s.lanes[4].id });
    await countIs(total + 1);
    expect(await lanes.nth(5).getAttribute("data-state-name"), "added where it was asked").toBe("Added late");
    await expect.poll(inView, "after a lane added after it").toBe(view);
    await remove(orbit, `/api/states/${(late.state || late).id}`);
    await countIs(total);
    await expect.poll(inView, "after a lane removed after it").toBe(view);

    // The lane in view moved one place over.
    // (the board's own order, with the hidden AI Ready lane too)
    const boot = await orbit.get(`/api/bootstrap?board=${s.board.slug}`);
    const ids = boot.states.filter((x) => x.board_id === s.board.id).sort((a, b) => a.position - b.position).map((x) => x.id);
    const at = ids.indexOf(view);
    [ids[at], ids[at + 1]] = [ids[at + 1], ids[at]];
    await orbit.patch(`/api/boards/${s.board.id}/states`, { state_ids: ids });
    await expect(lanes.nth(4)).toHaveAttribute("data-state-id", view);
    await frame(page);
    await frame(page);
    await expect.poll(inView, "after the lane moved one place").toBe(view);
  });

  test("the phone turning keeps the lane in view", async ({ page, orbit }) => {
    await openSeeded(page, orbit, { cards: 3 });
    await centre(page, 3);
    await expect.poll(() => restingLane(page)).toBe(3);
    for (const width of [360, 430, 390]) {
      await page.setViewportSize({ width, height: width === 360 ? 800 : 844 });
      await expect.poll(() => restingLane(page), `at ${width} px`).toBe(3);
    }
    // Sideways (844 px) the board doesn't snap, and the lane is still on screen.
    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(async () => (await geo(page)).snap).toBe("none");
    const lane = await page.evaluate(() => {
      const k = document.querySelector(".kanban");
      const kb = k.getBoundingClientRect();
      const r = k.querySelectorAll(":scope > .lane[data-state-id]")[3].getBoundingClientRect();
      return { shows: Math.min(r.right, kb.right) - Math.max(r.left, kb.left) };
    });
    expect(lane.shows, "lane 4 is on screen").toBeGreaterThan(100);
    // Back upright, the board rests on a lane again, the same one.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => restingLane(page)).toBe(3);
  });
});

// ---- 5. while a mouse or the app moves the board, the snap is off ----------

/** Wait for a board that has settled on a lane with its snap on again. */
const snapsAgain = async (page) => {
  await expect.poll(async () => { const g = await geo(page); return g.snap === "x mandatory" ? resting(g) >= 0 : "snap is off"; }).toBe(true);
  await expect(page.locator(".kanban.is-grabbing")).toHaveCount(0);
};

test.describe("two fingers pan the board", () => {
  test.use(PHONE);

  test("while they pan the snap is off, and it is back when they lift", async ({ page, orbit, browserName }) => {
    test.skip(browserName !== "chromium", "WebKit can't send two-finger touch through Playwright");
    await openSeeded(page, orbit, { cards: 3 });
    const cdp = await cdpOf(page);
    expect((await geo(page)).snap).toBe("x mandatory");
    await touch(cdp, "touchStart", [[200, 300], [240, 300]]);
    for (let i = 1; i <= 10; i += 1) {
      await touch(cdp, "touchMove", [[200 - i * 12, 300], [240 - i * 12, 300]]);
      await frame(page);
    }
    // The board moves by what the fingers moved, a little at a time: not onto a lane.
    await expect(page.locator(".kanban.is-grabbing")).toHaveCount(1);
    const mid = await geo(page);
    expect(mid.snap, "snap off while they pan").toBe("none");
    expect(mid.left).toBeGreaterThan(60);
    expect(resting(mid), "between lanes").toBe(-1);
    await touch(cdp, "touchEnd", []);
    await snapsAgain(page);
  });
});

test.describe("a mouse at 600 px", () => {
  test.use({ viewport: { width: 600, height: 800 } });

  test("a pan on the board's gap moves it freely, and the snap is back when the mouse lets go", async ({ page, orbit }) => {
    await openSeeded(page, orbit, { cards: 3 });
    expect((await geo(page)).snap).toBe("x mandatory");
    const at = await page.evaluate(() => {
      const k = document.querySelector(".kanban").getBoundingClientRect();
      const l = document.querySelectorAll(".kanban > .lane[data-state-id]");
      return { x: (l[0].getBoundingClientRect().right + l[1].getBoundingClientRect().left) / 2, y: k.top + 300 };
    });
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x - 90, at.y, { steps: 6 });
    await expect(page.locator(".kanban.is-grabbing")).toHaveCount(1);
    const during = await geo(page);
    expect(during.snap, "snap off while the mouse pans").toBe("none");
    expect(during.left).toBeGreaterThan(60);
    expect(during.left).toBeLessThan(120);
    await page.mouse.up();
    await snapsAgain(page);
  });

  test("a lane dragged to the board's edge keeps scrolling past one lane, and the snap is back after", async ({ page, orbit }) => {
    await openSeeded(page, orbit, { cards: 3 });
    const step = await laneStep(page);
    const head = await page.locator(".kanban > .lane[data-state-id]").first().locator("[data-lane-handle]").boundingBox();
    const board = await page.locator(".kanban").boundingBox();
    await page.mouse.move(head.x + 30, head.y + 14);
    await page.mouse.down();
    await page.mouse.move(head.x + 120, head.y + 16, { steps: 4 });
    await page.mouse.move(board.x + board.width - 20, head.y + 16, { steps: 8 });
    await expect(page.locator("body.is-lane-dragging")).toHaveCount(1);
    expect((await geo(page)).snap).toBe("none");
    await expect.poll(async () => (await geo(page)).left, { timeout: 20_000 }).toBeGreaterThan(step * 1.3);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(page.locator("body.is-lane-dragging")).toHaveCount(0);
    await snapsAgain(page);
  });

  test("a card dragged to the board's edge stays where the board was scrolled, and lands in that lane", async ({ page, orbit, browserName }) => {
    test.skip(browserName !== "chromium", "Playwright's WebKit starts a native drag but never drops it");
    const s = await openSeeded(page, orbit, { cards: 4 });
    const lanes = page.locator(".kanban > .lane[data-state-id]");
    const card = lanes.first().locator(".card").first();
    const title = (await card.locator("h3").textContent()).trim();
    const stateOf = async () => (await orbit.get(`/api/bootstrap?board=${s.board.slug}`)).tickets.find((t) => t.title === title).state_id;

    /** Hold a card over its lane, scroll the board to lane 3 the way the browser's edge scroll does, in small steps, and say where it ended. */
    const dragAndScroll = async () => {
      const box = await card.boundingBox();
      await page.mouse.move(box.x + 40, box.y + 20);
      await page.mouse.down();
      await page.mouse.move(box.x + 60, box.y + 30, { steps: 4 });
      await page.mouse.move(box.x + 90, box.y + 40, { steps: 4 });
      await expect(page.locator(".column.drag-over")).toHaveCount(1);
      const during = (await geo(page)).snap;
      const target = await page.evaluate(() => {
        const k = document.querySelector(".kanban");
        const l = k.querySelectorAll(":scope > .lane[data-state-id]")[2];
        return l.offsetLeft - (k.clientWidth - l.offsetWidth) / 2;
      });
      const seen = await page.evaluate(async (to) => {
        const k = document.querySelector(".kanban");
        k.style.scrollBehavior = "auto";
        let ended = 0;
        k.addEventListener("scrollend", () => { ended += 1; });
        for (let n = 0; n < 200 && k.scrollLeft < to - 1; n += 1) {
          k.scrollLeft = Math.min(to, k.scrollLeft + 14);
          await new Promise((done) => requestAnimationFrame(() => done()));
        }
        // Wait for the board to say it stopped (a snap pulls it back before that), at most a second.
        await new Promise((done) => { const t0 = performance.now(); const poll = () => (ended || performance.now() - t0 > 1000 ? done() : requestAnimationFrame(poll)); poll(); });
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
        return k.scrollLeft;
      }, target);
      return { during, seen, target };
    };

    // Control: with the snap forced on, the same scroll is pulled back and never reaches lane 3.
    const forced = await page.addStyleTag({ content: ".kanban, .kanban:has(.column.drag-over){scroll-snap-type:x mandatory!important}" });
    const control = await dragAndScroll();
    expect(Math.abs(control.seen - control.target), "with the snap on the board is pulled back").toBeGreaterThan(20);
    await page.mouse.up();
    await expect(page.locator(".column.drag-over")).toHaveCount(0);
    await forced.evaluate((el) => el.remove());
    await snapsAgain(page);
    expect(await stateOf(), "the control drop moved nothing").toBe(s.lanes[0].id);
    await centre(page, 0);

    const real = await dragAndScroll();
    expect(real.during, "the snap is off while a card is dragged").toBe("none");
    expect(Math.abs(real.seen - real.target), "the board stays where it was scrolled").toBeLessThanOrEqual(1);
    const lane3 = (await geo(page)).lanes[2];
    await page.mouse.move(lane3.mid, 400, { steps: 6 });
    await page.mouse.up();
    await expect.poll(stateOf).toBe(s.lanes[2].id);
    await snapsAgain(page);
  });
});

// ---- 6. a sideways wheel ------------------------------------------------------

/** Whether each wheel turn over the board had its default taken away by the time it reached the window. */
const watchWheel = (page) =>
  page.evaluate(() => {
    window.__wheels = [];
    window.addEventListener("wheel", (event) => window.__wheels.push(event.defaultPrevented));
  });

test.describe("a sideways wheel", () => {
  test.describe("where the board snaps (600 px)", () => {
    test.use({ viewport: { width: 600, height: 800 } });
    test("is left to the browser: the board moves on a lane at a time and rests on one", async ({ page, orbit }) => {
      await openSeeded(page, orbit, { cards: 3 });
      await watchEnds(page);
      await page.mouse.move(300, 400);
      await watchWheel(page);
      await page.mouse.wheel(300, 0);
      await restsOn(page, 1);
      await page.evaluate(() => { window.__ends = 0; });
      await page.mouse.wheel(300, 0);
      await restsOn(page, 2);
      // Left to the browser: the app never took the wheel's default away (the 1280 px test below is the control that it does where the board doesn't snap).
      expect(await page.evaluate(() => window.__wheels)).toEqual([false, false]);
    });
  });

  test.describe("where it doesn't (1280 px)", () => {
    test("still pans by what was turned", async ({ page, orbit }) => {
      await openSeeded(page, orbit, { cards: 3 });
      expect((await geo(page)).snap).toBe("none");
      await watchWheel(page);
      await page.mouse.move(600, 400);
      await page.mouse.wheel(200, 0);
      await expect.poll(async () => (await geo(page)).left).toBe(200);
      await page.mouse.wheel(150, 0);
      await expect.poll(async () => (await geo(page)).left).toBe(350);
      expect(await page.evaluate(() => window.__wheels), "the app took the wheel and panned by what was turned").toEqual([true, true]);
    });
  });
});

// ---- 8. glide or jump ---------------------------------------------------------

/** Before the page's own scripts: what each scroll the app starts did, and the board's position, frame by frame. */
const RECORD = () => {
  window.__seen = [];
  window.__calls = [];
  const original = Element.prototype.scrollTo;
  Element.prototype.scrollTo = function scrollTo(...args) {
    const result = original.apply(this, args);
    if (this.classList?.contains("kanban")) window.__calls.push({ asked: args[0], after: this.scrollLeft });
    return result;
  };
  const tick = () => {
    const k = document.querySelector(".kanban");
    if (k) {
      const v = Math.round(k.scrollLeft);
      if (window.__seen.at(-1) !== v) window.__seen.push(v);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

test.describe("the board's own scrolls", () => {
  test.use(PHONE);
  const MODES = [
    { name: "full motion", reduce: false },
    { name: "the OS asks for reduced motion", reduce: true, os: true },
    { name: "Orbit's own motion setting is reduce", reduce: true, own: true }
  ];
  for (const mode of MODES) {
    test(`${mode.reduce ? "jump" : "glide"} to a card's lane, and the snap stays: ${mode.name}`, async ({ page, orbit, browserName }) => {
      const s = await seed(orbit, { cards: 3 });
      const target = s.perLane.find((p) => p.lane === 4);
      if (mode.os) await page.emulateMedia({ reducedMotion: "reduce" });
      if (mode.own) await page.addInitScript(() => { try { localStorage.setItem("starscape-motion", "reduce"); } catch { /* none */ } });
      await page.addInitScript(RECORD);
      await fresh(page, orbit.boardUrl(s.board.slug, `/t/${target.id}`));
      await expect(drawer(page)).toBeVisible();
      await expect.poll(() => restingLane(page)).toBe(4);
      await watchEnds(page);
      // The motion setting reached the page as the stylesheet reads it.
      const style = await styleOf(page, ".kanban", ["scrollBehavior", "scrollSnapType"]);
      expect(style.scrollBehavior).toBe(mode.reduce ? "auto" : "smooth");
      expect(style.scrollSnapType, "the snap stays under both").toBe("x mandatory");
      const seen = await page.evaluate(() => ({ calls: window.__calls, left: document.querySelector(".kanban").scrollLeft, seen: window.__seen }));
      const call = seen.calls.at(-1);
      expect(call, "the app scrolled the board itself").toBeTruthy();
      if (mode.reduce) {
        expect(Math.abs(call.after - seen.left), "it had arrived when the call returned").toBeLessThanOrEqual(2);
        expect(seen.seen.filter((v) => v > 0 && v < seen.left - 1), "no position between").toEqual([]);
      } else {
        expect(call.after, "it hadn't moved when the call returned").toBeLessThan(seen.left - 50);
        // (Playwright's WebKit reports no positions during a glide: the call's own answer is what it shows.)
        if (browserName === "chromium") expect(seen.seen.filter((v) => v > 0 && v < seen.left - 1).length, "positions on the way").toBeGreaterThanOrEqual(3);
      }
      // The snap still settles a scroll the person starts, under reduced motion too.
      const step = await laneStep(page);
      // (WebKit leaves a smooth programmatic scroll where it stopped, between lanes, under full motion: there the scroll is made at once, and the snap finishes it.)
      await page.evaluate(() => { window.__ends = 0; });
      await page.evaluate(([d, behavior]) => document.querySelector(".kanban").scrollBy({ left: d - 40, behavior }), [step, browserName === "webkit" ? "instant" : "auto"]);
      await restsOn(page, 5);
    });
  }
});
