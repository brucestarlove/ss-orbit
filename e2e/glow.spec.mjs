// Changes that glow, the tab id behind them, and the unread dot. A change this tab didn't make
// (another tab, another device of the person's, another person, an agent) glows once on its
// card, and in the open card on the part it changed; this tab's own writes never glow; the card
// wears the unread dot wherever a change glows. The glow is an attribute (`data-glow`) the app
// sets and removes, so a recorder from an init script (a MutationObserver) is what these tests
// read: it keeps every lighting, so "glowed once" and "glowed nothing" are counts, not timing.
//
// Two traps the tests keep clear of: a headless browser draws frames only for the page in front,
// so a page is brought to front before it is driven; and the browser edition opens a welcome
// dialog a moment after the top bar shows (`ready` dismisses it).

import { boardCard, drawer, expect, fresh, ready, test } from "./support/fixtures.mjs";

/** Init script: every time an element newly takes `data-glow`, a record of what it is and shows. */
function watchGlows() {
  window.__glows = [];
  window.__most = 0;
  const kindOf = (el) => {
    for (const [selector, kind] of [[".card", "card"], [".comment", "comment"], [".drawer-title", "title"], [".detail-description-body", "description"], [".detail-state-badge", "state"], [".detail-type-badge", "type"], [".detail-priority-badge", "priority"]]) {
      if (el.matches(selector)) return kind;
    }
    return "other";
  };
  new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target;
      // Only a lighting: the attribute was absent before and is there now (a restart removes it first).
      if (r.oldValue !== null || !el.hasAttribute("data-glow")) continue;
      window.__glows.push({
        kind: kindOf(el),
        id: el.closest("[data-ticket-id]")?.getAttribute("data-ticket-id") ?? null,
        lane: el.closest("[data-state-id]")?.getAttribute("data-state-id") ?? null,
        comment: el.getAttribute("data-comment-id"),
        text: (el.textContent || "").trim().slice(0, 80),
        value: el instanceof HTMLSelectElement ? el.value : null
      });
    }
    const now = document.querySelectorAll("[data-glow]").length;
    if (now > window.__most) window.__most = now;
  }).observe(document, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ["data-glow"] });
}

/**
 * Init script: a tab that can be hidden and shown by the test. `document.hidden` answers it, the
 * visibility event fires, and animation-frame callbacks wait while hidden and run when shown, as a
 * hidden tab's do.
 */
function hideable() {
  let hidden = false;
  // A visible page whose frames are held back too (`__stall`): what a tab hidden an instant
  // after a change was heard looks like to code that waits for a frame.
  let stalled = false;
  const held = [];
  const flush = () => {
    if (!hidden && !stalled) for (const fn of held.splice(0)) window.__frame(fn);
  };
  Object.defineProperty(document, "hidden", { get: () => hidden, configurable: true });
  Object.defineProperty(document, "visibilityState", { get: () => (hidden ? "hidden" : "visible"), configurable: true });
  const frame = window.requestAnimationFrame.bind(window);
  window.__frame = frame;
  window.requestAnimationFrame = (fn) => {
    if (!hidden && !stalled) return frame(fn);
    held.push(fn);
    return held.length;
  };
  window.__setHidden = (value) => {
    hidden = value;
    document.dispatchEvent(new Event("visibilitychange"));
    flush();
  };
  window.__stall = (value) => {
    stalled = value;
    flush();
  };
}

const glows = (page) => page.evaluate(() => window.__glows);
const forget = (page) => page.evaluate(() => { window.__glows.length = 0; window.__most = 0; });
const cardOf = (page, ticket) => page.locator(`#kanban .card[data-ticket-id="${ticket.id}"]`);
/** Two frames drawn: whatever a held animation frame would have lit has been lit. */
const frames = (page) => page.evaluate(() => new Promise((done) => (window.__frame ?? requestAnimationFrame)(() => (window.__frame ?? requestAnimationFrame)(done))));

/** An agent edits a card's title: a change from no tab, by someone else. */
const agentTitles = (orbit, board, ticket, title) => orbit.cmd(`edit #${ticket.number} --title ${JSON.stringify(title)}`, { board: board.slug, agent: "wren" });

/** A write as the same person's other tab or device: the person's actor, a tab id of its own. */
function device(orbit, tab) {
  return async (method, path, body) => {
    const response = await fetch(`${orbit.base}${path}`, { method, headers: { "content-type": "application/json", "x-orbit-tab": tab }, body: JSON.stringify(body) });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
    return JSON.parse(text);
  };
}

/** The top bar's New Card, through the form: a write this tab makes itself. */
async function newCard(page, title, { front = true } = {}) {
  if (front) await page.bringToFront();
  await page.getByRole("banner").getByRole("button", { name: "New Card", exact: true }).click();
  // The form by its ids, never by its words.
  const form = page.locator("#createFlyout");
  await form.locator("#createTicketTitle").fill(title);
  await form.locator("#createTicketForm button[type=submit]").click();
  await expect(form).toBeHidden();
  await expect(boardCard(page, title)).toHaveCount(1);
  // A card made here opens in the panel (and so counts as read); closed again, the page is as it was.
  await expect(drawer(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toBeHidden();
}

/**
 * Waits out the app's catch-up (it glows nothing for two seconds after its stream opens) by asking
 * the page itself: an agent edits the probe card until the page lights it, then the log is cleared.
 */
async function awake(page, orbit, board, probe) {
  for (let round = 1; ; round += 1) {
    await agentTitles(orbit, board, probe, `Probe ${round}`);
    const lit = await page.waitForFunction((id) => window.__glows.some((g) => g.id === id && g.kind === "card"), probe.id, { timeout: 1800 }).then(() => true, () => false);
    if (lit) break;
    expect(round, "the page never lit its probe card").toBeLessThan(12);
  }
  await expect(cardOf(page, probe)).not.toHaveAttribute("data-glow", "", { timeout: 6000 });
  await forget(page);
}

/** A board with a few cards and a probe card, opened in a page that records its glows. */
async function opened(page, orbit, { name = "Glow board", cards = ["Alpha", "Bravo", "Charlie"], context = page.context(), at = (board) => orbit.boardUrl(board.slug) } = {}) {
  const board = await orbit.board(name, { ai_enabled: true });
  const made = {};
  for (const title of ["Probe", ...cards]) made[title] = await orbit.card(board, { title });
  await context.addInitScript(watchGlows);
  await fresh(page, at(board));
  await expect(cardOf(page, made.Probe)).toHaveCount(1);
  return { board, cards: made };
}

test("a hidden tab glows nothing, and a change heard while hidden doesn't glow when the tab is shown", async ({ page, orbit, pageErrors }) => {
  await page.context().addInitScript(hideable);
  const { board, cards } = await opened(page, orbit);
  await awake(page, orbit, board, cards.Probe);

  // Hidden: the change is read and shown on the board, and lights nothing.
  await page.evaluate(() => window.__setHidden(true));
  await agentTitles(orbit, board, cards.Alpha, "Alpha, edited while hidden");
  await expect(cardOf(page, cards.Alpha), "the board reads the change while hidden (the control: the read landed)").toContainText("edited while hidden");
  await frames(page);
  expect(await glows(page), "a hidden tab lights nothing").toEqual([]);

  // Shown again: the old change doesn't light, even after the frames a shown tab draws.
  await page.evaluate(() => window.__setHidden(false));
  await frames(page);
  expect(await glows(page), "a change heard while hidden stays dark when the tab is shown").toEqual([]);

  // Control: the same tab, shown, lights the next change, so the silence above wasn't a dead glow.
  await agentTitles(orbit, board, cards.Bravo, "Bravo, edited while shown");
  await expect.poll(async () => (await glows(page)).map((g) => g.id)).toEqual([cards.Bravo.id]);
  await expect(page.locator("[data-glow]")).toHaveCount(0, { timeout: 6000 });

  // The glow is lit in a task after the read, never in a frame: with the page's frames held back
  // (a tab hidden just after it heard a change), a change still glows, and once.
  await forget(page);
  await page.evaluate(() => window.__stall(true));
  await agentTitles(orbit, board, cards.Charlie, "Charlie, edited with no frames");
  await expect.poll(async () => (await glows(page)).map((g) => g.id), { message: "a change glows without a frame to light it in" }).toEqual([cards.Charlie.id]);
  await page.evaluate(() => window.__stall(false));
  await frames(page);
  expect((await glows(page)).map((g) => g.id), "and the frames, when they come, light nothing more").toEqual([cards.Charlie.id]);
  expect(pageErrors).toEqual([]);
});

/** Opens the board in a page of its own context (another device: its own storage, its own tab id). */
async function device_page(browser, url, record = true) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  if (record) await context.addInitScript(watchGlows);
  const page = await context.newPage();
  await fresh(page, url);
  return { page, context };
}

/** Runs `act`, waits for the glow it causes to come and go, and returns every lighting it made. */
async function glowsDuring(page, act, { lit = true } = {}) {
  await forget(page);
  await act();
  if (lit) await expect.poll(async () => (await glows(page)).length, { message: "a glow came", timeout: 9000 }).toBeGreaterThan(0);
  await expect(page.locator("[data-glow]")).toHaveCount(0, { timeout: 6000 });
  return glows(page);
}

test("a change from another device, another person or an agent glows once on its card and no other; this tab's own write glows nothing", async ({ page, browser, orbit, pageErrors }) => {
  const { board, cards } = await opened(page, orbit);
  const url = orbit.boardUrl(board.slug);
  await awake(page, orbit, board, cards.Probe);
  const other = await device_page(browser, url);
  try {
    const todo = board.todo;
    const doing = board.lanes.find((lane) => lane.id !== todo).id;

    // Another device makes a card through its own page: it glows where it appears, in its lane.
    await other.page.bringToFront();
    await page.bringToFront();
    let log = await glowsDuring(page, () => newCard(other.page, "Made on the other device"));
    const made = await page.locator("#kanban .card", { has: page.getByRole("heading", { name: "Made on the other device", exact: true }) }).getAttribute("data-ticket-id");
    expect(log, "a new card glows once, as itself").toEqual([expect.objectContaining({ kind: "card", id: made, lane: todo })]);

    // The same person's other tab (a tab id of its own) moves a card: it glows in its new lane.
    const asOtherTab = device(orbit, "another-tab-00001");
    log = await glowsDuring(page, () => asOtherTab("PATCH", `/api/tickets/${cards.Alpha.id}`, { state_id: doing }));
    expect(log, "a moved card glows once, in its new lane").toEqual([expect.objectContaining({ kind: "card", id: cards.Alpha.id, lane: doing })]);

    // Another person (no tab id at all) edits a card: it glows in place.
    log = await glowsDuring(page, () => orbit.patch(`/api/tickets/${cards.Bravo.id}`, { title: "Bravo, edited by someone" }));
    expect(log, "an edited card glows once, in place").toEqual([expect.objectContaining({ kind: "card", id: cards.Bravo.id, lane: todo })]);

    // An agent comments: its card glows.
    log = await glowsDuring(page, () => orbit.post(`/api/tickets/${cards.Charlie.id}/comments`, { body: "A note from an agent" }, "wren"));
    expect(log, "an agent's comment glows its card once").toEqual([expect.objectContaining({ kind: "card", id: cards.Charlie.id })]);

    // This tab's own write glows nothing here, while the other device (the control) sees it glow.
    await forget(other.page);
    await forget(page);
    await newCard(page, "Made in this tab");
    const mine = await page.locator("#kanban .card", { has: page.getByRole("heading", { name: "Made in this tab", exact: true }) }).getAttribute("data-ticket-id");
    await other.page.bringToFront();
    await expect.poll(async () => (await glows(other.page)).map((g) => g.id), { message: "the other device sees this tab's card glow" }).toEqual([mine]);
    expect(await glows(page), "this tab's own card never glowed in this tab").toEqual([]);
    expect(pageErrors).toEqual([]);
  } finally {
    await other.context.close();
  }
});

/** Every change the live stream tells, read from a plain request of our own: [{ type, tab, data… }]. */
async function followStream(orbit, board) {
  const changes = [];
  const stop = new AbortController();
  const response = await fetch(`${orbit.base}/api/events/stream?board_id=${board.id}`, { headers: { accept: "text/event-stream" }, signal: stop.signal });
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  void (async () => {
    let buffer = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        buffer += value;
        let end;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const data = frame.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
          if (data) changes.push(JSON.parse(data));
        }
      }
    } catch {
      // Aborted at the end of the test.
    }
  })();
  return { changes, stop: () => stop.abort() };
}

test("every request carries one tab id per page load, and the stream echoes it as `tab` on that tab's writes only", async ({ page, context, orbit }) => {
  const board = await orbit.board("Tab ids");
  const first = await orbit.card(board, { title: "First card" });
  const headersOf = (target) => {
    const seen = [];
    target.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith("/api/")) seen.push({ method: request.method(), pathname, tab: request.headers()["x-orbit-tab"] });
    });
    return seen;
  };
  const stream = await followStream(orbit, board);
  try {
    const seen = headersOf(page);
    await fresh(page, orbit.boardUrl(board.slug));
    await newCard(page, "Written by the page");
    // The stream's own GET writes nothing, so it sends no id (it isn't pinned either way).
    const sent = (all) => all.filter((entry) => entry.pathname !== "/api/events/stream");
    const ids = new Set(sent(seen).map((entry) => entry.tab));
    expect(sent(seen).some((entry) => entry.method === "GET"), "reads carry it").toBe(true);
    expect(sent(seen).some((entry) => entry.method === "POST"), "and writes").toBe(true);
    expect([...ids], "one tab id on every request of the page load").toHaveLength(1);
    const [tab] = ids;
    expect(tab, "8 to 64 of letters, digits, - and _").toMatch(/^[A-Za-z0-9_-]{8,64}$/);

    // A second page of the same context is another tab, and a reload is another page load.
    const second = await context.newPage();
    const secondSeen = headersOf(second);
    await fresh(second, orbit.boardUrl(board.slug));
    expect(new Set(sent(secondSeen).map((entry) => entry.tab)).size).toBe(1);
    expect(sent(secondSeen)[0].tab, "another page, another id").not.toBe(tab);
    const before = seen.length;
    await fresh(page, orbit.boardUrl(board.slug));
    const afterReload = new Set(sent(seen.slice(before)).map((entry) => entry.tab));
    expect([...afterReload], "a reload makes a new id").toHaveLength(1);
    expect(afterReload.has(tab)).toBe(false);

    // The stream: the page's own write carries its id; a write with another id carries that one;
    // the person's write with none, and an agent's write even with one, carry none.
    const asTab = device(orbit, "some-other-tab-01");
    await asTab("PATCH", `/api/tickets/${first.id}`, { priority: 3 });
    const agentTab = await fetch(`${orbit.base}/api/tickets/${first.id}`, { method: "PATCH", headers: { "content-type": "application/json", "x-orbit-actor-type": "agent", "x-orbit-agent-name": "wren", "x-orbit-tab": "agents-send-one-01" }, body: JSON.stringify({ title: "An agent's title" }) });
    expect(agentTab.ok).toBe(true);
    await orbit.patch(`/api/tickets/${first.id}`, { description: "By a person with no tab" });
    await expect.poll(() => stream.changes.filter((change) => change.type === "ticket_updated").length).toBe(3);
    const tabs = stream.changes.filter((change) => change.type === "ticket_updated").map((change) => change.tab ?? null);
    expect(tabs, "the other tab's id, then none for the agent, then none for a person without one").toEqual(["some-other-tab-01", null, null]);
    const created = stream.changes.filter((change) => change.type === "ticket_created" && change.data?.title === "Written by the page");
    expect(created.map((change) => change.tab), "the page's own card carries the page's id").toEqual([tab]);
  } finally {
    stream.stop();
  }
});

const dotsOn = (page, ticket) => cardOf(page, ticket).locator(".card-unread-dot");

/** Edits the probe card until every page shows a dot on it: each page's stream is up and heard it. */
async function dotsReady(orbit, board, probe, pages) {
  for (let round = 1; ; round += 1) {
    await agentTitles(orbit, board, probe, `Dot probe ${round}`);
    const heard = await Promise.all(pages.map((one) => expect(dotsOn(one, probe)).toHaveCount(1, { timeout: 1500 }).then(() => true, () => false)));
    if (heard.every(Boolean)) return;
    expect(round, "a page never heard the probe").toBeLessThan(10);
  }
}

test("the unread dot follows the glow: a change from another tab leaves a dot, this tab's own leaves none, opening clears it, an agent's leaves one", async ({ page, context, orbit, pageErrors }) => {
  // The id this page sends, read off its own requests (no write is made from here with it but the
  // test's own, below: a change whose `tab` is this page's).
  const mine = { id: null };
  page.on("request", (request) => {
    mine.id = request.headers()["x-orbit-tab"] ?? mine.id;
  });
  const { board, cards } = await opened(page, orbit);
  const second = await context.newPage();
  await fresh(second, orbit.boardUrl(board.slug));
  await expect(cardOf(second, cards.Probe)).toHaveCount(1);
  await dotsReady(orbit, board, cards.Probe, [page, second]);

  // The second tab makes a card: a dot in the first tab, none in the tab that made it.
  await newCard(second, "Made in the second tab");
  const inFirst = boardCard(page, "Made in the second tab");
  await expect(inFirst, "the first tab shows the card").toHaveCount(1);
  await expect(inFirst.locator(".card-unread-dot"), "another tab's change leaves a dot").toHaveCount(1);
  await expect(inFirst.locator(".card-unread-dot.has-count"), "one change, a plain dot").toHaveCount(0);

  // Opening the card is reading it.
  await page.bringToFront();
  await inFirst.getByRole("heading").click();
  await expect(drawer(page)).toBeVisible();
  await expect(inFirst.locator(".card-unread-dot"), "opening the card clears its dot").toHaveCount(0);

  // This tab's own change leaves no dot here, and the second tab (the control) gets one. The change
  // is a write carrying this page's tab id, made beside the page: a card made through the page's own
  // form opens in the panel, and opening is reading, which would hide a dot it should not have left.
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toBeHidden();
  expect(mine.id, "the page has sent its tab id").not.toBeNull();
  await device(orbit, mine.id)("PATCH", `/api/tickets/${cards.Bravo.id}`, { title: "Bravo, edited by the first tab" });
  await expect(cardOf(second, cards.Bravo), "the second tab read it").toContainText("edited by the first tab");
  await expect(dotsOn(second, cards.Bravo), "the other tab gets a dot").toHaveCount(1);
  await expect(cardOf(page, cards.Bravo), "the first tab read it").toContainText("edited by the first tab");
  await expect(dotsOn(page, cards.Bravo), "the tab that made it gets none").toHaveCount(0);

  // An agent's change leaves one, an agent being no one's own tab.
  await agentTitles(orbit, board, cards.Alpha, "Alpha, by an agent");
  await expect(dotsOn(page, cards.Alpha)).toHaveCount(1);
  expect(pageErrors).toEqual([]);
});

/** The select values a card's header offers, and one other than the shown one (as the API takes it). */
async function otherValue(page, selector) {
  const value = await page.locator(`#drawer ${selector}`).evaluate((el) => [...el.options].map((option) => option.value).find((v) => v !== el.value));
  return /^\d+$/.test(value) ? Number(value) : value;
}

test("in the open card, the part a change names glows once its new value shows, and a new comment glows its own row only", async ({ page, orbit, pageErrors }) => {
  const { board, cards } = await opened(page, orbit, { cards: ["Echo"] });
  const echo = cards.Echo;
  const old = await orbit.post(`/api/tickets/${echo.id}/comments`, { body: "An older comment" }, "wren");
  await awake(page, orbit, board, cards.Probe);
  await page.bringToFront();
  await boardCard(page, "Echo").getByRole("heading").click();
  await expect(drawer(page)).toBeVisible();
  await expect(page.locator("#drawer .comment[data-comment-id]")).toHaveCount(1);
  // The card's own read comes after the board's, as it does on a slow link: a part must not glow
  // before its new value shows, which a read that happens to be quick would hide.
  await page.route(new RegExp(`/api/tickets/${echo.id}/(context|comments)`), async (route) => {
    if (route.request().method() === "GET") await new Promise((done) => setTimeout(done, 700));
    await route.continue();
  });
  const elsewhere = device(orbit, "another-tab-00002");
  const change = (fields) => glowsDuring(page, () => elsewhere("PATCH", `/api/tickets/${echo.id}`, fields));
  const kinds = (log) => log.map((g) => g.kind).sort();

  let log = await change({ title: "Echo, renamed elsewhere" });
  expect(kinds(log), "the card and its title, once each").toEqual(["card", "title"]);
  expect(log.find((g) => g.kind === "title").text, "the title glows once its new text shows").toBe("Echo, renamed elsewhere");

  log = await change({ description: "A description written elsewhere" });
  expect(kinds(log)).toEqual(["card", "description"]);
  expect(log.find((g) => g.kind === "description").text).toBe("A description written elsewhere");

  for (const [kind, selector, field] of [["priority", ".detail-priority-badge", "priority"], ["type", ".detail-type-badge", "type"], ["state", ".detail-state-badge", "state_id"]]) {
    const next = await otherValue(page, selector);
    log = await change({ [field]: next });
    expect(kinds(log), `${kind}: the card and its select, once each`).toEqual(["card", kind]);
    expect(log.find((g) => g.kind === kind).value, `${kind} glows once its new value shows`).toBe(String(next));
  }

  // A new comment glows its own row, never an older one (the form's place keeps the new row in view).
  await page.locator("#detailCommentForm").evaluate((form) => form.scrollIntoView({ block: "end" }));
  log = await glowsDuring(page, () => orbit.post(`/api/tickets/${echo.id}/comments`, { body: "A newer comment" }, "wren"));
  expect(kinds(log)).toEqual(["card", "comment"]);
  const row = log.find((g) => g.kind === "comment");
  expect(row.comment, "not the older comment's row").not.toBe(old.comment?.id ?? old.id);
  expect(row.text).toContain("A newer comment");
  expect(pageErrors).toEqual([]);
});

test("a half-typed comment keeps every character and its focus when an agent comments, and the new comment glows", async ({ page, orbit, pageErrors }) => {
  const { board, cards } = await opened(page, orbit, { cards: ["Echo"] });
  await awake(page, orbit, board, cards.Probe);
  await page.bringToFront();
  await boardCard(page, "Echo").getByRole("heading").click();
  const box = page.locator("#detailCommentForm textarea");
  await expect(box).toBeVisible();
  await box.focus();
  await page.keyboard.type("half typed, keep every character");
  const log = await glowsDuring(page, () => orbit.cmd(`note #${cards.Echo.number}`, { text: "An agent's note while you type", board: board.slug, agent: "wren" }));
  expect(log.filter((g) => g.kind === "comment").map((g) => g.text).join("\n"), "the agent's comment glows").toContain("An agent's note while you type");
  await expect(box, "every typed character is kept").toHaveValue("half typed, keep every character");
  await expect(box, "and focus stays in the field").toBeFocused();
  expect(pageErrors).toEqual([]);
});

/** Init script: the app's long waits made short, behind a switch the test turns on. */
function shorten() {
  window.__short = false;
  const plain = window.setTimeout;
  window.setTimeout = function (fn, ms, ...rest) {
    // The stream's 75 s silence watchdog (only while asked), and the five minutes a hidden tab keeps its stream.
    if (ms === 75000 && window.__short) ms = 1200;
    if (ms === 300000) ms = 1500;
    return plain.call(window, fn, ms, ...rest);
  };
}

test("nothing glows on a first load, a reconnect's replay, a tab coming back or a board switch, and the next change glows again", async ({ page, orbit, pageErrors }) => {
  await page.context().addInitScript(hideable);
  await page.context().addInitScript(shorten);
  const board = await orbit.board("Calm board", { ai_enabled: true });
  const make = {};
  for (const title of ["Probe", "Alpha", "Bravo", "Charlie", "Delta"]) make[title] = await orbit.card(board, { title });
  const other = await orbit.board("Other board", { ai_enabled: true });
  const otherCards = { Probe: await orbit.card(other, { title: "Other probe" }), Alpha: await orbit.card(other, { title: "Other alpha" }) };
  await page.context().addInitScript(watchGlows);

  // A first load: an agent writes while the page loads and just after, and the page hears it, and lights nothing.
  const writing = (async () => {
    for (let round = 0; round < 8; round += 1) {
      await agentTitles(orbit, board, make.Alpha, `Alpha, load write ${round}`);
      await new Promise((done) => setTimeout(done, 250));
    }
  })();
  await fresh(page, orbit.boardUrl(board.slug));
  await writing;
  await expect(cardOf(page, make.Alpha), "the page read the last write (so any glow it would make has been made)").toContainText("load write 7");
  await expect(dotsOn(page, make.Alpha), "the page heard a change during its first moments").toHaveCount(1);
  await frames(page);
  expect(await glows(page), "a first load lights nothing").toEqual([]);
  await awake(page, orbit, board, make.Probe);

  // A reconnect's replay: the stream drops, writes are made meanwhile, and what it replays lights nothing.
  const dropped = new Promise((done) => page.on("requestfailed", (request) => request.url().includes("/api/events/stream") && done()));
  await page.evaluate(() => { window.__short = true; });
  await agentTitles(orbit, board, make.Delta, "Delta, before the drop");
  await dropped;
  await page.evaluate(() => { window.__short = false; });
  await forget(page);
  await agentTitles(orbit, board, make.Charlie, "Charlie, while down");
  await agentTitles(orbit, board, make.Charlie, "Charlie, while down again");
  await expect(cardOf(page, make.Charlie), "the replay is shown").toContainText("while down again", { timeout: 15000 });
  await expect(dotsOn(page, make.Charlie), "and heard").toHaveCount(1);
  await frames(page);
  expect(await glows(page), "a reconnect's replay lights nothing").toEqual([]);
  await awake(page, orbit, board, make.Probe);

  // A tab coming back: hidden long enough to let its stream go, a write meanwhile, then shown.
  const letGo = new Promise((done) => page.on("requestfailed", (request) => request.url().includes("/api/events/stream") && done()));
  await page.evaluate(() => window.__setHidden(true));
  await letGo;
  await agentTitles(orbit, board, make.Bravo, "Bravo, while hidden");
  await page.evaluate(() => window.__setHidden(false));
  await expect(cardOf(page, make.Bravo), "the tab catches up").toContainText("while hidden", { timeout: 15000 });
  await expect(dotsOn(page, make.Bravo), "and hears it").toHaveCount(1);
  await frames(page);
  expect(await glows(page), "a tab coming back lights nothing").toEqual([]);
  // Past the catch-up of the stream the tab took up again, so the switch below is judged alone.
  await awake(page, orbit, board, make.Probe);

  // A board switch: a write on the new board right after it opens.
  await page.goto(orbit.boardUrl(other.slug));
  await expect(cardOf(page, otherCards.Alpha)).toHaveCount(1);
  let lastTitle = "";
  for (let round = 0; round < 3; round += 1) {
    lastTitle = `Other alpha ${round}`;
    await agentTitles(orbit, other, otherCards.Alpha, lastTitle);
    if (await dotsOn(page, otherCards.Alpha).count()) break;
    await expect(dotsOn(page, otherCards.Alpha)).toHaveCount(1, { timeout: 700 }).catch(() => undefined);
  }
  await expect(dotsOn(page, otherCards.Alpha), "the new board's stream was heard").toHaveCount(1);
  await expect(cardOf(page, otherCards.Alpha), "and its read shown").toContainText(lastTitle);
  await frames(page);
  expect(await glows(page), "a board switch lights nothing").toEqual([]);

  // The control: once the stream has settled, the next change glows.
  await awake(page, orbit, other, otherCards.Probe);
  expect(pageErrors).toEqual([]);
});

const shown = (page, ticket) =>
  page.evaluate((id) => {
    const el = document.querySelector(`#kanban .card[data-ticket-id="${id}"]`);
    if (!el) return false;
    const box = el.getBoundingClientRect();
    let top = 0;
    let bottom = innerHeight;
    for (let up = el.parentElement; up; up = up.parentElement) {
      if (getComputedStyle(up).overflowY === "visible") continue;
      const clip = up.getBoundingClientRect();
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
    }
    return box.height > 0 && box.bottom > top && box.top < bottom;
  }, ticket.id);

test("a burst of twenty changes lights at most twelve things at once, and a card out of its lane's view keeps only its dot", async ({ page, orbit, pageErrors }) => {
  const titles = Array.from({ length: 20 }, (_, i) => `Burst ${i + 1}`);
  await page.setViewportSize({ width: 1280, height: 2600 });
  const { board, cards } = await opened(page, orbit, { cards: titles });
  await awake(page, orbit, board, cards.Probe);
  const onScreen = (await Promise.all(titles.map((title) => shown(page, cards[title])))).filter(Boolean).length;
  expect(onScreen, "the window shows more than twelve of them").toBeGreaterThan(12);
  await Promise.all(titles.map((title, i) => agentTitles(orbit, board, cards[title], `${title} moved on ${i}`)));
  await expect.poll(() => page.evaluate(() => window.__most), { message: "a burst lights the board", timeout: 9000 }).toBeGreaterThan(0);
  await expect(page.locator("[data-glow]")).toHaveCount(0, { timeout: 8000 });
  expect(await page.evaluate(() => window.__most), "twelve at once, never more").toBe(12);

  // A card whose place is scrolled out of its lane's view keeps its dot and nothing else; the same
  // change to a card in view glows (the control). An edit lifts a card to the top of its lane, so the
  // lane is scrolled to its end: the top is out of view.
  await page.setViewportSize({ width: 1280, height: 700 });
  const scrollLane = (ticket, where) =>
    cardOf(page, ticket).evaluate((el, where) => {
      for (let up = el.parentElement; up; up = up.parentElement) {
        if (up.scrollHeight > up.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(up).overflowY)) {
          up.scrollTop = where === "end" ? up.scrollHeight : 0;
          return true;
        }
      }
      return false;
    }, where);
  // The card at the lane's top now (the burst reordered them).
  const topId = await page.evaluate((ids) => ids.map((id) => ({ id, top: document.querySelector(`#kanban .card[data-ticket-id="${id}"]`).getBoundingClientRect().top })).sort((a, b) => a.top - b.top)[0].id, titles.map((title) => cards[title].id));
  const away = titles.map((title) => cards[title]).find((card) => card.id === topId);
  expect(await scrollLane(away, "end"), "the lane scrolls").toBe(true);
  await expect.poll(() => shown(page, away), { message: "the lane's top is out of view" }).toBe(false);
  await forget(page);
  await expect(page.locator("[data-glow]")).toHaveCount(0);
  // A title edit, since its new title shows once the board's read has landed: the silence below is
  // then a read that came and left the card dark, not a read that hadn't come yet. (The card is
  // already at the top of its lane, where an edit lifts it, so it stays out of view.)
  await agentTitles(orbit, board, away, "Away, edited out of view");
  await expect(cardOf(page, away), "the read landed").toContainText("edited out of view");
  await expect(dotsOn(page, away), "the dot shows").toHaveCount(1);
  await frames(page);
  expect(await shown(page, away), "the card is still out of view").toBe(false);
  expect(await glows(page), "a card out of view doesn't glow").toEqual([]);
  expect(await scrollLane(away, "top"), "the lane is scrolled back").toBe(true);
  await expect.poll(() => shown(page, away), { message: "the control is in view" }).toBe(true);
  const log = await glowsDuring(page, () => agentTitles(orbit, board, away, "Away, edited in view"));
  expect(log.map((g) => g.id), "the same change glows once the card is in view").toEqual([away.id]);
  expect(pageErrors).toEqual([]);
});

/** Samples the first glowing card's ::after at 100 ms and 900 ms, then times how long the glow stays. */
const sampleGlow = (page) =>
  page.evaluate(async () => {
    const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
    const begin = performance.now();
    let el = null;
    while (!el && performance.now() - begin < 8000) {
      el = document.querySelector(".card[data-glow]");
      if (!el) await sleep(10);
    }
    if (!el) return null;
    const t0 = performance.now();
    const samples = [];
    for (const at of [100, 900]) {
      await sleep(Math.max(0, at - (performance.now() - t0)));
      const after = getComputedStyle(el, "::after");
      samples.push({ animation: after.animationName, opacity: after.opacity, glowing: el.hasAttribute("data-glow") });
    }
    while (el.hasAttribute("data-glow") && performance.now() - t0 < 8000) await sleep(20);
    return { samples, lived: Math.round(performance.now() - t0) };
  });

test("under reduced motion the glow shows still and is gone after about two seconds; in full motion it moves; under data-shot nothing glows", async ({ page, browser, orbit, pageErrors }) => {
  const { board, cards } = await opened(page, orbit, { cards: ["Alpha", "Bravo"] });
  await awake(page, orbit, board, cards.Probe);
  await page.bringToFront();
  let round = 0;
  const sample = async (target, ticket) => {
    const [seen] = await Promise.all([sampleGlow(target), agentTitles(orbit, board, ticket, `${ticket === cards.Alpha ? "Alpha" : "Bravo"} ${(round += 1)}`)]);
    return seen;
  };
  const still = (seen) => {
    expect(seen, "a glow came").not.toBeNull();
    expect(seen.samples.map((one) => one.animation), "nothing animates").toEqual(["none", "none"]);
    expect(seen.samples.map((one) => one.opacity), "the halo shows at full strength").toEqual(["1", "1"]);
    expect(seen.samples.every((one) => one.glowing), "it stays while shown").toBe(true);
    expect(seen.lived, "and goes after about two seconds").toBeGreaterThan(1500);
    expect(seen.lived).toBeLessThan(3500);
  };

  // Full motion first: the control that the still look below is the settings' doing.
  const moving = await sample(page, cards.Alpha);
  expect(moving.samples[0].animation, "full motion animates the glow").toContain("glow-rise");
  await expect(page.locator("[data-glow]")).toHaveCount(0);

  // Orbit's own setting, on this page.
  await page.evaluate(() => document.documentElement.setAttribute("data-motion", "reduce"));
  still(await sample(page, cards.Bravo));
  await page.evaluate(() => document.documentElement.removeAttribute("data-motion"));

  // The operating system's setting, in a context of its own.
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  try {
    await context.addInitScript(watchGlows);
    const reduced = await context.newPage();
    await fresh(reduced, orbit.boardUrl(board.slug));
    await awake(reduced, orbit, board, cards.Probe);
    still(await sample(reduced, cards.Alpha));
  } finally {
    await context.close();
  }

  // A capture shows no glow: the page hears the change (its dot), and lights nothing.
  await expect(page.locator("[data-glow]")).toHaveCount(0);
  await forget(page);
  await page.evaluate(() => document.documentElement.setAttribute("data-shot", ""));
  await agentTitles(orbit, board, cards.Bravo, "Bravo, captured");
  await expect(cardOf(page, cards.Bravo), "the change is read and shown").toContainText("captured");
  await frames(page);
  expect(await glows(page), "nothing glows under data-shot").toEqual([]);
  await page.evaluate(() => document.documentElement.removeAttribute("data-shot"));
  const log = await glowsDuring(page, () => agentTitles(orbit, board, cards.Alpha, "Alpha, uncaptured"));
  expect(log.map((g) => g.id), "the control: without data-shot it glows").toEqual([cards.Alpha.id]);
  expect(pageErrors).toEqual([]);
});

test("the browser edition glows a change made in another tab of the same browser, and not one made in its own tab", { tag: "@site" }, async ({ page, context, site, target }) => {
  test.skip(target !== "site", "the browser edition is the site target's");
  await context.addInitScript(watchGlows);
  const other = await context.newPage();
  const errors = [];
  for (const one of [page, other]) one.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(site.app);
  await ready(page);
  await other.goto(site.app);
  await ready(other);
  await page.bringToFront();
  const titled = (target_, title) => target_.locator("#kanban .card", { has: target_.getByRole("heading", { name: title, exact: true }) });

  // Warm up: the other tab makes cards until this one lights one (the catch-up after load is over).
  for (let round = 1; ; round += 1) {
    await newCard(other, `Warm-up ${round}`, { front: false });
    const lit = await page.waitForFunction(() => window.__glows.some((g) => g.kind === "card"), null, { timeout: 2500 }).then(() => true, () => false);
    if (lit) break;
    expect(round, "this tab never lit a card from the other").toBeLessThan(10);
  }
  await expect(page.locator("[data-glow]")).toHaveCount(0, { timeout: 6000 });

  // The other tab's card glows here, once, on itself.
  await forget(page);
  await newCard(other, "Made in the other tab", { front: false });
  await expect.poll(() => glows(page), { message: "the other tab's card glows" }).toEqual([expect.objectContaining({ kind: "card", id: await titled(page, "Made in the other tab").getAttribute("data-ticket-id") })]);
  await expect(page.locator("[data-glow]")).toHaveCount(0, { timeout: 6000 });

  // This tab's own card glows nothing; the other tab's next card (the control) does, in the same read.
  await forget(page);
  await newCard(page, "Made in this tab");
  await newCard(other, "Made in the other tab, again", { front: false });
  const again = await titled(page, "Made in the other tab, again").getAttribute("data-ticket-id");
  await expect.poll(async () => (await glows(page)).map((g) => g.id), { message: "only the other tab's card glows" }).toEqual([again]);
  expect(errors).toEqual([]);
});
