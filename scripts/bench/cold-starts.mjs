#!/usr/bin/env node
// Cold starts of several Orbit builds, interleaved: each round runs every
// build once, in turn, on the same seeded data, so drift in the host's load
// lands on all of them alike. For judging one build against another (a packed
// install against the checkout, this build against the v2.0-js tag), where
// bench.mjs's separate runs differ by more than the builds do.
//
//   node scripts/bench/cold-starts.mjs --out <path>/<name> \
//     "v2.0-js=/usr/bin/node /path/to/v2.0-js/src/cli/orbit.js" \
//     "packed=/usr/bin/node /path/to/prefix/lib/node_modules/@starlove/orbit/lib/cli/orbit.js"
//
// Each argument is label=command (the command split on whitespace, as
// TEST_ORBIT_CMD is). Each build seeds its own data folder (boards of 200
// and 1,000 cards) through its own server, since each build may refuse
// another's data folder, and the same synthetic boards are what's compared.
// Run it on a quiet host, behind waitgate.sh.

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { loadavg } from "node:os";
import { freePortIn, orbitEnv, scratch, startOrbit } from "../../test/support/orbit-under-test.mjs";
import { seedCards } from "../../test/contract/seed.mjs";

const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const out = outAt >= 0 ? args[outAt + 1] : null;
const roundsAt = args.indexOf("--rounds");
const ROUNDS = roundsAt >= 0 ? Number(args[roundsAt + 1]) : 20;
const builds = args
  .filter((arg, i) => !arg.startsWith("--") && args[i - 1] !== "--out" && args[i - 1] !== "--rounds")
  .map((arg) => {
    const at = arg.indexOf("=");
    return { label: arg.slice(0, at), argv: arg.slice(at + 1).trim().split(/\s+/) };
  });
if (builds.length < 1) {
  console.error('Usage: cold-starts.mjs [--out <path>/<name>] [--rounds 20] "label=command" ...');
  process.exit(2);
}

const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
};
const r1 = (n) => Math.round(n * 10) / 10;

function timedRun(build, box, argv, { untilFirstLine = false, input } = {}) {
  const [bin, ...pre] = build.argv;
  return new Promise((done, reject) => {
    const start = performance.now();
    const child = spawn(bin, [...pre, ...argv], { cwd: box.work, env: orbitEnv(box, { ORBIT_AGENT_NAME: "bench" }), stdio: ["pipe", "pipe", "pipe"] });
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      done(performance.now() - start);
    };
    child.once("error", reject);
    if (untilFirstLine) {
      child.stdout.once("data", () => {
        const elapsed = performance.now() - start;
        child.stdin.end();
        child.once("close", () => done(elapsed));
        finished = true;
      });
    } else {
      child.stdout.resume();
      child.stderr.resume();
      child.once("close", (code) => (code === 0 ? finish() : reject(new Error(`${build.label} ${argv.join(" ")} exited ${code}`))));
    }
    if (input) child.stdin.write(input);
    if (!untilFirstLine) child.stdin.end();
  });
}

const INITIALIZE = `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "bench", version: "1" } } })}\n`;
const MEASURES = {
  "orbit view (200 cards)": { argv: ["view", "bench-200"] },
  "orbit help": { argv: ["help"] },
  "orbit -v": { argv: ["-v"] },
  "orbit mcp to its first answer": { argv: ["mcp"], untilFirstLine: true, input: INITIALIZE }
};

const boxes = new Map(builds.map((b) => [b.label, scratch(`cold-starts-${b.label.replace(/[^\w-]/g, "_")}`)]));
const report = { taken_at: new Date().toISOString(), node_harness: process.version, rounds: ROUNDS, load_before: loadavg().map(r1), builds: builds.map((b) => ({ label: b.label, cmd: b.argv.join(" ") })), results: {} };
try {
  for (const build of builds) {
    process.env.TEST_ORBIT_CMD = build.argv.join(" ");
    const orbit = await startOrbit({ box: boxes.get(build.label), port: await freePortIn(13790, 13799) });
    for (const [slug, count] of [["bench-200", 200], ["bench-1000", 1000]]) {
      await fetch(`${orbit.base}/api/boards`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: slug, slug }) });
      await seedCards(orbit.base, slug, count);
    }
    await orbit.stop();
  }
  delete process.env.TEST_ORBIT_CMD;

  for (const [name, measure] of Object.entries(MEASURES)) {
    const times = Object.fromEntries(builds.map((b) => [b.label, []]));
    for (const build of builds) for (let i = 0; i < 2; i += 1) await timedRun(build, boxes.get(build.label), measure.argv, measure);
    for (let round = 0; round < ROUNDS; round += 1) {
      const order = round % 2 ? [...builds].reverse() : builds;
      for (const build of order) times[build.label].push(await timedRun(build, boxes.get(build.label), measure.argv, measure));
    }
    report.results[name] = Object.fromEntries(Object.entries(times).map(([label, list]) => [label, { median: r1(quantile(list, 0.5)), p25: r1(quantile(list, 0.25)), p75: r1(quantile(list, 0.75)), min: r1(Math.min(...list)), max: r1(Math.max(...list)) }]));
  }
} finally {
  for (const box of boxes.values()) box.remove();
}
report.load_after = loadavg().map(r1);

const lines = [
  `# Cold starts, interleaved`,
  "",
  `Taken ${report.taken_at}, ${ROUNDS} rounds, each build once per round in alternating order, each build on its own data folder seeded the same way (boards of 200 and 1,000 cards). Load ${report.load_before.join(" ")} before, ${report.load_after.join(" ")} after. Milliseconds: median (p25 to p75; min to max).`,
  "",
  ...builds.map((b) => `- ${b.label}: \`${b.argv.join(" ")}\``),
  "",
  `| Measure | ${builds.map((b) => b.label).join(" | ")} |`,
  `|---|${builds.map(() => "---").join("|")}|`,
  ...Object.entries(report.results).map(([name, byBuild]) => `| ${name} | ${builds.map((b) => { const s = byBuild[b.label]; return `${s.median} (${s.p25} to ${s.p75}; ${s.min} to ${s.max})`; }).join(" | ")} |`),
  ""
];
if (out) {
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(`${out}.json`, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(`${out}.md`, lines.join("\n"));
}
console.log(lines.join("\n"));
