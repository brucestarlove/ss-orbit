// How many SQLite statements Orbit runs to answer the hot paths: GET
// /api/bootstrap, the `view` command and creating a card (over the JSON API
// and as the command `new`). Each answer is bracketed by SIGUSR2 to the
// server, which loads trace-sqlite.mjs before Orbit (so this measures builds
// that run node:sqlite in the server process).
//
//   node scripts/bench/statement-counts.mjs [--out <path>/<name>]
//
// TEST_ORBIT_CMD picks the build, as for the other suites. The boards: the
// contract seed's `harbor` (11 cards, something of every kind), `plain-200`
// (200 cards, no epics or blockers) and `linked-200` (200 cards: 8 epics with
// 5 sub-cards each, 10 blockers).

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { freePortIn, scratch, startOrbit } from "../../test/support/orbit-under-test.mjs";
import { api, cmd, seed, seedCards } from "../../test/contract/seed.mjs";

const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const out = outAt >= 0 ? args[outAt + 1] : null;

const box = scratch("statements");
const traceFile = join(box.root, "trace.json");
const port = await freePortIn(13790, 13799);
const tracer = pathToFileURL(join(import.meta.dirname, "trace-sqlite.mjs")).href;
const orbit = await startOrbit({ box, port, env: { NODE_OPTIONS: `--import=${tracer}`, TRACE_SQL_OUT: traceFile } });
const base = orbit.base;

async function ok(method, path, body, headers) {
  const answer = await api(base, method, path, body, headers);
  if (answer.status >= 400) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.json)}`);
  return answer.json;
}

/** The statements one call runs: the window between two signals. */
async function counted(call) {
  await flush();
  await call();
  return flush();
}

async function flush() {
  writeFileSync(traceFile, "");
  orbit.child.kill("SIGUSR2");
  for (let i = 0; i < 200; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    const text = readFileSync(traceFile, "utf8");
    if (text) return JSON.parse(text);
  }
  throw new Error("the tracer wrote nothing");
}

try {
  await seed(base);

  await ok("POST", "/api/boards", { name: "Plain 200", slug: "plain-200" });
  await seedCards(base, "plain-200", 200);

  await ok("POST", "/api/boards", { name: "Linked 200", slug: "linked-200" });
  const lanes = (await ok("GET", "/api/bootstrap?board=linked-200")).states;
  const open = lanes.filter((lane) => !["Done", "Cancelled"].includes(lane.name));
  const made = [];
  for (let e = 0; e < 8; e += 1) {
    const epic = await ok("POST", "/api/tickets", { board: "linked-200", title: `Epic ${e + 1}`, type: "epic" });
    made.push(epic);
    for (let c = 0; c < 5; c += 1) {
      made.push(await ok("POST", "/api/tickets", {
        board: "linked-200",
        title: `Epic ${e + 1} part ${c + 1}`,
        parent_ticket_id: epic.id,
        state_id: open[(e + c) % open.length].id,
        labels: [`part-${c}`]
      }));
    }
  }
  await seedCards(base, "linked-200", 200 - made.length, { lanes: open.map((lane) => lane.id) });
  const cards = (await ok("GET", "/api/bootstrap?board=linked-200")).tickets.filter((t) => t.type !== "epic" && !t.parent_ticket_id);
  for (let i = 0; i < 10; i += 1) {
    await ok("POST", "/api/relations", { board: "linked-200", source_ticket_id: cards[2 * i].id, target_ticket_id: cards[2 * i + 1].id, type: "blocked_by" });
  }

  const results = [];
  for (const board of ["harbor", "plain-200", "linked-200"]) {
    const boot = await counted(() => ok("GET", `/api/bootstrap?board=${board}`));
    const view = await counted(() => cmd(base, `view ${board}`, { as: "counter", transport: "mcp" }));
    const create = await counted(() => ok("POST", "/api/tickets", { board, title: "Counted card", labels: ["counted"] }));
    const add = await counted(() => cmd(base, 'new "Counted by command"', { as: "counter", transport: "mcp", board }));
    results.push({ board, bootstrap: boot, view, create, add });
  }

  const row = (name, trace) => `| ${name} | ${trace.executions} | ${trace.prepare} | ${trace.exec} |`;
  const lines = [
    "# SQLite statements per answer",
    "",
    `Measured by \`scripts/bench/statement-counts.mjs\` on ${new Date().toISOString().slice(0, 10)} (Node ${process.version}).`,
    "Executions are runs of prepared statements (`run`, `get`, `all`, `iterate`); prepares are compilations;",
    "exec is `DatabaseSync.exec` (transaction control and pragmas).",
    ""
  ];
  for (const r of results) {
    lines.push(`## ${r.board}`, "", "| Answer | Executions | Prepares | exec |", "| --- | ---: | ---: | ---: |");
    lines.push(row("GET /api/bootstrap", r.bootstrap), row("view (POST /api/cmd)", r.view), row("create (POST /api/tickets)", r.create), row("new (POST /api/cmd)", r.add), "");
    for (const [name, trace] of [["GET /api/bootstrap", r.bootstrap], ["view", r.view], ["create", r.create], ["new", r.add]]) {
      lines.push(`<details><summary>${name}: the statements</summary>`, "", "```text");
      for (const s of trace.statements) lines.push(`${String(s.count).padStart(4)}  ${s.sql.slice(0, 160)}`);
      lines.push("```", "", "</details>", "");
    }
  }
  const text = lines.join("\n");
  if (out) {
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(`${out}.md`, text);
    writeFileSync(`${out}.json`, `${JSON.stringify(results, null, 2)}\n`);
  }
  for (const r of results) {
    console.log(`${r.board}: bootstrap ${r.bootstrap.executions} (+${r.bootstrap.exec} exec), view ${r.view.executions} (+${r.view.exec}), create ${r.create.executions} (+${r.create.exec}), new ${r.add.executions} (+${r.add.exec})`);
  }
} finally {
  await orbit.stop();
  box.remove();
}
