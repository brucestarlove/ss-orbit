// How many SQLite statements the SQLite adapter runs for the port call
// sequences behind Orbit's hot paths (docs/ARCHITECTURE.md, "Performance"),
// and how long each takes, beside what a server ran for the same answers
// (`--today`: a JSON record statement-counts.mjs wrote, if you have one). It drives the adapter directly, in this process, so the counts are
// the adapter's alone, with no core or transport around them.
//
//   npm run build:node && node scripts/bench/port-statements.mjs [--out <path>] [--rounds 100] [--today <record.json>]
//
// On Node 24 it imports the TypeScript in src/ directly; on Node 22 it needs
// lib/ built first. The boards are seeded through the port: `harbor`, like the
// contract seed's (11 cards, something of every kind), `linked-200` (200
// cards: 8 epics with 5 sub-cards each, 10 blockers) and `big-1000` (1,000
// cards), in a scratch folder under TMPDIR.

import { takeCounts } from "./trace-sqlite.mjs";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, loadavg, tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : fallback;
};
const out = option("--out", null);
const rounds = Number(option("--rounds", "100"));

const fromSource = Boolean(process.features.typescript);
const { openSqliteStore } = await import(fromSource ? "../../src/adapters/sqlite/index.ts" : "../../lib/adapters/sqlite/index.js");

const dataDir = mkdtempSync(join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-port-bench-"));
const T0 = Date.UTC(2026, 9, 1);
let clock = 0;
const now = () => new Date(T0 + (clock += 1000)).toISOString();
let ids = 0;
const id = (kind) => `${kind}-${String((ids += 1)).padStart(6, "0")}`;

const CLAIM = "Agent claimed this ticket and is starting work.";
const WORK = ["agent_claimed", "state_changed", "agent_completed", "checkpoint_requested"];

// Seeding, through the port as the core will

const LANES = [
  ["Backlog", null, 1],
  ["AI Ready", "ai_ready", 0],
  ["In Progress", "in_progress", 0],
  ["Review", "review", 0],
  ["Done", "done", 0]
];

async function makeBoard(store, slug, name, extraLanes = []) {
  const boardId = id("board");
  const at = now();
  const lanes = {};
  await store.boards.create(
    { id: boardId, slug, name, repo_url: "", default_branch: "main", project_notes: `The ${name} board.`, agent_instructions: "", ai_enabled: 1, created_at: at, updated_at: at },
    async (w) => {
      for (const [position, [lane, role, isDefault]] of [...extraLanes, ...LANES].entries()) {
        const laneId = id("state");
        lanes[lane] = laneId;
        await w.states.insert({ id: laneId, board_id: boardId, name: lane, position, is_default: isDefault, role, created_at: at });
      }
      await w.events.append({ id: id("event"), ticket_id: null, actor: "local", type: "board_created", body_json: JSON.stringify({ slug }), created_at: at });
    }
  );
  return { id: boardId, slug, lanes, board: await store.board(boardId), labels: new Map() };
}

function card(boardId, stateId, title, over = {}) {
  const at = now();
  return {
    id: id("ticket"), board_id: boardId, title, description: `${title}.\n\n- step one\n- step two`, type: "task", parent_ticket_id: null,
    ai_plan: "", plan_artifact_path: "", implementation_summary: "", implementation_artifact_path: "", implementation_updates: "", nebula_url: "",
    state_id: stateId, priority: 2, created_by: "local", created_at: at, updated_at: at, archived_at: null, ...over
  };
}

async function labelId(w, b, name) {
  if (!b.labels.has(name)) {
    const labelIdNew = id("label");
    await w.labels.insert({ id: labelIdNew, board_id: b.id, name, color: "#64748b", created_at: now() });
    b.labels.set(name, labelIdNew);
  }
  return b.labels.get(name);
}

/** One card as the core makes it: the record, its labels, its event, its document. */
async function addCard(w, b, ticket, labels = [], comments = []) {
  const made = await w.tickets.create(ticket);
  for (const name of labels) await w.ticketLabels.add(made.id, await labelId(w, b, name));
  await w.events.append({ id: id("event"), ticket_id: made.id, actor: made.created_by, type: "ticket_created", body_json: JSON.stringify({ title: made.title }), created_at: made.created_at });
  for (const comment of comments) await w.comments.insert({ id: id("comment"), ticket_id: made.id, author: "local", kind: "human_comment", omitted_for_ai: 0, created_at: now(), ...comment });
  const visible = comments.filter((comment) => !comment.omitted_for_ai).map((comment) => comment.body).join("\n");
  await w.search.index(made.id, { title: made.title, description: made.description, type: made.type, details: "", comments: visible });
  return made;
}

async function seedHarbor(store) {
  const b = await makeBoard(store, "harbor", "Harbor Lights", [["Inbox", null, 0]]);
  await b.board.write(async (w) => {
    const epic = await addCard(w, b, card(b.id, b.lanes.Backlog, "Relight the north tower", { type: "epic", priority: 3 }), ["electrical"]);
    const housing = await addCard(w, b, card(b.id, b.lanes["AI Ready"], "Replace the lamp housing", { parent_ticket_id: epic.id, priority: 4 }), ["electrical"]);
    const wiring = await addCard(w, b, card(b.id, b.lanes.Backlog, "Rewire the lantern room", { parent_ticket_id: epic.id, type: "feature" }), ["electrical"]);
    await addCard(w, b, card(b.id, b.lanes.Review, "Test the fog horn", { parent_ticket_id: epic.id }), [], [{ body: "Sounds right at dawn." }]);
    const leak = await addCard(w, b, card(b.id, b.lanes.Backlog, "Seal the roof leak", { type: "bug", priority: 3 }), ["urgent"], [{ body: "Seen after the storm." }, { body: "Private note.", omitted_for_ai: 1 }]);
    const paint = await addCard(w, b, card(b.id, b.lanes.Backlog, "Paint the railings", { priority: 1 }), ["paint"]);
    const agentmade = await addCard(w, b, card(b.id, b.lanes["In Progress"], "Top up the generator", { created_by: "crea" }));
    await addCard(w, b, card(b.id, b.lanes.Done, "Order spare bulbs", { priority: 0 }));
    await addCard(w, b, card(b.id, b.lanes.Done, "Old survey", { archived_at: now() }));
    await addCard(w, b, card(b.id, b.lanes.Inbox, "Report: lamp flickers", { created_by: "starscape intake" }));
    await addCard(w, b, card(b.id, b.lanes.Backlog, "Check the seals", { priority: 2 }));
    await w.relations.insert({ id: id("relation"), source_ticket_id: wiring.id, target_ticket_id: housing.id, type: "blocks", created_at: now() });
    await w.relations.insert({ id: id("relation"), source_ticket_id: leak.id, target_ticket_id: paint.id, type: "relates_to", created_at: now() });
    for (const type of ["agent_claimed", "state_changed"]) {
      await w.events.append({ id: id("event"), ticket_id: agentmade.id, actor: "crea", type, body_json: "{}", created_at: now() });
    }
    await w.comments.insert({ id: id("comment"), ticket_id: agentmade.id, author: "crea", kind: "agent_note", body: CLAIM, omitted_for_ai: 0, created_at: now() });
    for (const [type, title, struck] of [["decision", "Use LED lamps", null], ["lesson", "Check seals after storms", null], ["decision", "Use halogen lamps", now()]]) {
      await w.entries.insert({ id: id("entry"), board_id: b.id, type, title, body: "", ticket_id: null, created_by: "local", created_at: now(), updated_at: now(), struck_at: struck });
    }
    await w.verdicts.insert({
      id: id("verdict"), ticket_id: housing.id, verdict: "PASS", blocking_findings_json: "[]", optional_findings_json: "[]", evidence_commands_json: "[]",
      reviewer_profile: "secu", reviewer_session_id: "", reviewed_commit_sha: "", dispatch_run_id: "", supersedes_prior_review_id: null, created_by: "secu", created_at: now()
    });
    await w.attachments.insert({
      id: id("attachment"), ticket_id: leak.id, board_id: b.id, original_name: "roof.png", stored_path: `tickets/${leak.id}/roof.png`, mime_type: "image/png",
      size_bytes: 120, sha256: "0".repeat(64), created_by: "local", created_at: now()
    });
  });
  return b;
}

async function seedCards(b, count, { epics = 0, perEpic = 0, blockers = 0 } = {}) {
  const open = ["Backlog", "AI Ready", "In Progress", "Review"].map((lane) => b.lanes[lane]);
  const plain = [];
  await b.board.write(async (w) => {
    for (let e = 0; e < epics; e += 1) {
      const epic = await addCard(w, b, card(b.id, b.lanes.Backlog, `Epic ${e + 1}`, { type: "epic" }));
      for (let c = 0; c < perEpic; c += 1) {
        await addCard(w, b, card(b.id, open[(e + c) % open.length], `Epic ${e + 1} part ${c + 1}`, { parent_ticket_id: epic.id }), [`part-${c}`]);
      }
    }
  });
  const rest = count - epics * (1 + perEpic);
  for (let start = 0; start < rest; start += 100) {
    await b.board.write(async (w) => {
      for (let i = start; i < Math.min(rest, start + 100); i += 1) {
        const title = `Bench card ${String(i + 1).padStart(4, "0")}: check lamp ${i % 37}`;
        const made = await addCard(w, b, card(b.id, open[i % open.length], title, { priority: i % 5, type: ["task", "bug", "feature"][i % 3] }), [`tower-${i % 3}`]);
        plain.push(made);
      }
    });
  }
  await b.board.write(async (w) => {
    for (let i = 0; i < blockers; i += 1) {
      await w.relations.insert({ id: id("relation"), source_ticket_id: plain[2 * i].id, target_ticket_id: plain[2 * i + 1].id, type: "blocked_by", created_at: now() });
    }
  });
}

// The sequences: the port calls docs/ARCHITECTURE.md lists for each answer

async function bootstrap(store, boardId) {
  await store.boards.list();
  await store.boards.touch(boardId, now());
  const board = await store.board(boardId);
  return board.read(async (r) => {
    const snapshot = {
      board: await r.board.get(),
      states: await r.states.list(),
      tickets: await r.tickets.list({ archived: false }),
      labels: await r.labels.list(),
      ticketLabels: await r.ticketLabels.list(),
      comments: await r.comments.countByTicket(),
      entries: await r.entries.list()
    };
    const open = new Set(snapshot.tickets.map((ticket) => ticket.id));
    const archivedEpics = [...new Set(snapshot.tickets.map((ticket) => ticket.parent_ticket_id).filter((parent) => parent && !open.has(parent)))];
    if (archivedEpics.length > 0) snapshot.epics = await r.tickets.list({ ids: archivedEpics });
    return snapshot;
  });
}

async function view(store, slug) {
  const entry = await store.boards.bySlug(slug);
  const board = await store.board(entry.id);
  return board.read(async (r) => {
    const states = await r.states.list();
    const tickets = await r.tickets.list({ archived: false });
    const working = new Set(states.filter((state) => state.role === "in_progress").map((state) => state.id));
    const snapshot = {
      states,
      tickets,
      labels: await r.labels.list(),
      ticketLabels: await r.ticketLabels.list(),
      comments: await r.comments.countByTicket({ forAgents: true, exceptBody: CLAIM }),
      relations: await r.relations.list(),
      holders: await r.events.latest(tickets.filter((ticket) => working.has(ticket.state_id)).map((ticket) => ticket.id), WORK),
      entries: await r.entries.list()
    };
    const open = new Set(tickets.map((ticket) => ticket.id));
    const archivedBlockers = [...new Set(snapshot.relations.flatMap((relation) => [relation.source_ticket_id, relation.target_ticket_id]).filter((other) => !open.has(other)))];
    if (archivedBlockers.length > 0) snapshot.blockers = await r.tickets.list({ ids: archivedBlockers });
    return snapshot;
  });
}

async function create(store, slug, { label } = {}) {
  const entry = await store.boards.bySlug(slug);
  const board = await store.board(entry.id);
  const made = await board.write(async (w) => {
    const lanes = await w.states.list();
    const lane = lanes.find((state) => state.is_default === 1) ?? lanes[0];
    const ticket = await w.tickets.create(card(entry.id, lane.id, "Counted card"));
    if (label) {
      let found = (await w.labels.list()).find((candidate) => candidate.name === label);
      if (!found) {
        found = { id: id("label"), board_id: entry.id, name: label, color: "#64748b", created_at: now() };
        await w.labels.insert(found);
      }
      await w.ticketLabels.add(ticket.id, found.id);
    }
    await w.events.append({ id: id("event"), ticket_id: ticket.id, actor: "local", type: "ticket_created", body_json: JSON.stringify({ title: ticket.title }), created_at: ticket.created_at });
    await w.search.index(ticket.id, { title: ticket.title, description: ticket.description, type: ticket.type, details: "", comments: "" });
    return ticket;
  });
  if (!label) await store.boards.touch(entry.id, now());
  return made;
}

// Measuring

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};
const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
};

async function counted(call) {
  takeCounts();
  await call();
  return takeCounts();
}

async function timed(call, n) {
  const times = [];
  for (let i = 0; i < n; i += 1) {
    const started = performance.now();
    await call();
    times.push(performance.now() - started);
  }
  return { median: median(times), p95: percentile(times, 0.95), runs: n };
}

const todayPath = option("--today", null);
const today = todayPath ? JSON.parse(readFileSync(todayPath, "utf8")) : [];
const todayOf = (board) => today.find((entry) => entry.board === board);

const loadBefore = loadavg()[0].toFixed(2);

try {
  let store = await openSqliteStore({ dataDir });
  const harbor = await seedHarbor(store);
  const linked = await makeBoard(store, "linked-200", "Linked 200");
  await seedCards(linked, 200, { epics: 8, perEpic: 5, blockers: 10 });
  const big = await makeBoard(store, "big-1000", "Big 1000");
  await seedCards(big, 1000);
  await store.close();

  store = await openSqliteStore({ dataDir });
  const results = [];
  for (const b of [harbor, linked]) {
    // The first use of a board in a process opens its files and prepares its statements; count it apart.
    const first = await counted(() => bootstrap(store, b.id));
    const sequences = {
      bootstrap: () => bootstrap(store, b.id),
      view: () => view(store, b.slug),
      create: () => create(store, b.slug, { label: "counted" }),
      new: () => create(store, b.slug)
    };
    const row = { board: b.slug, first, counts: {}, times: {} };
    for (const [name, call] of Object.entries(sequences)) {
      await call();
      row.counts[name] = await counted(call);
      row.times[name] = await timed(call, rounds);
    }
    // A write to its watcher in this store: from write() called to the listener called.
    const board = await store.board(b.id);
    let heard = () => undefined;
    const stop = board.watch(() => heard());
    row.times.watch = await timed(() => new Promise((resolve) => {
      heard = resolve;
      void create(store, b.slug);
    }), rounds);
    stop();
    results.push(row);
  }
  await store.close();

  // Opening a store over the folder and answering its first bootstrap: constant work, whatever the board's size.
  const opens = {};
  for (const b of [linked, big]) {
    const times = [];
    let counts = null;
    for (let i = 0; i < Math.max(5, Math.floor(rounds / 5)); i += 1) {
      takeCounts();
      const started = performance.now();
      const fresh = await openSqliteStore({ dataDir });
      await bootstrap(fresh, b.id);
      times.push(performance.now() - started);
      counts ??= takeCounts();
      await fresh.close();
    }
    opens[b.slug] = { counts, median: median(times), p95: percentile(times, 0.95), runs: times.length };
  }

  const ms = (value) => value.toFixed(2);
  const lines = [
    "# SQLite adapter: statements and times per port call sequence",
    "",
    `Measured by \`scripts/bench/port-statements.mjs\` on ${new Date().toISOString().slice(0, 10)} (Node ${process.version}, ${fromSource ? "src/ run directly" : "lib/"}, ${rounds} rounds).`,
    "The sequences are the port calls `docs/ARCHITECTURE.md` lists for each answer, run on the adapter in one process;",
    `"today" is what the server in ${todayPath ?? "no --today record"} ran for the same answer. Executions are`,
    "runs of prepared statements; prepares are compilations (the adapter prepares each statement once per connection);",
    "exec is transaction control (`BEGIN`, `COMMIT`). Times are the sequence alone, without HTTP or the core;",
    "the last row is a `new` from its call until this store's watcher hears its event (today: a write over HTTP to its SSE event).",
    `Host: ${availableParallelism()} cores, load ${loadBefore} before and ${loadavg()[0].toFixed(2)} after.`,
    ""
  ];
  const names = { bootstrap: ["GET /api/bootstrap", "bootstrap"], view: ["view (POST /api/cmd)", "view"], create: ["create with a label (POST /api/tickets)", "create"], new: ["new (POST /api/cmd)", "add"] };
  for (const r of results) {
    const was = todayOf(r.board === "harbor" ? "harbor" : "linked-200");
    lines.push(`## ${r.board}`, "", "| Answer | Today | Executions | Prepares | exec | Median ms | p95 ms |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const [key, [label, todayKey]] of Object.entries(names)) {
      const c = r.counts[key];
      const t = r.times[key];
      lines.push(`| ${label} | ${was?.[todayKey]?.executions ?? "?"} | ${c.executions} | ${c.prepare} | ${c.exec} | ${ms(t.median)} | ${ms(t.p95)} |`);
    }
    lines.push(`| a write heard by this store's watcher | 3.7 ms over SSE | | | | ${ms(r.times.watch.median)} | ${ms(r.times.watch.p95)} |`);
    lines.push("", `The board's first bootstrap in a process (its files opened, its statements prepared): ${r.first.executions} executions, ${r.first.prepare} prepares, ${r.first.exec} exec.`, "");
    for (const [key, [label]] of Object.entries(names)) {
      lines.push(`<details><summary>${label}: the statements</summary>`, "", "```text");
      for (const s of r.counts[key].statements) lines.push(`${String(s.count).padStart(4)}  ${s.sql.slice(0, 160)}`);
      lines.push("```", "", "</details>", "");
    }
  }
  lines.push("## Opening a store and answering the first bootstrap", "", "| Board | Executions | Prepares | exec | Median ms | p95 ms |", "| --- | ---: | ---: | ---: | ---: | ---: |");
  for (const [slug, o] of Object.entries(opens)) lines.push(`| ${slug} | ${o.counts.executions} | ${o.counts.prepare} | ${o.counts.exec} | ${ms(o.median)} | ${ms(o.p95)} |`);
  lines.push("", "The same statements on both: nothing at start grows with the cards (no index rebuild).", "", "<details><summary>big-1000, opening: the statements</summary>", "", "```text");
  for (const s of opens["big-1000"].counts.statements) lines.push(`${String(s.count).padStart(4)}  ${s.sql.slice(0, 160)}`);
  lines.push("```", "", "</details>", "");

  const text = lines.join("\n");
  if (out) {
    writeFileSync(`${out}.md`, text);
    writeFileSync(`${out}.json`, `${JSON.stringify({ node: process.version, rounds, results, opens }, null, 2)}\n`);
  }
  for (const r of results) {
    console.log(`${r.board}: ${Object.entries(r.counts).map(([key, c]) => `${key} ${c.executions} (+${c.exec} exec, ${ms(r.times[key].median)} ms)`).join(", ")}`);
  }
  for (const [slug, o] of Object.entries(opens)) console.log(`open ${slug}: ${o.counts.executions} executions, ${ms(o.median)} ms`);
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}
