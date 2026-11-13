#!/usr/bin/env node
// Orbit's contract fixtures: the rebuild's oracle. Each group starts a fresh
// Orbit (the one TEST_ORBIT_CMD names, test/support/orbit-under-test.mjs),
// seeds the synthetic board, records every answer normalised, and compares it
// with test/contract/fixtures/. Each group runs twice and must answer the same
// both times, so a difference is the build's, never the clock's.
//
//   node test/contract/run.mjs                 check every group
//   node test/contract/run.mjs http mcp        check some groups
//   node test/contract/run.mjs --update        write the fixtures (after both runs agree)
//   node test/contract/run.mjs --once          one run per group, no determinism check

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serialise } from "./normalise.mjs";

const GROUPS = ["http", "commands", "mcp", "cli"];
const FIXTURES = join(import.meta.dirname, "fixtures");

const args = process.argv.slice(2);
const update = args.includes("--update");
const once = args.includes("--once");
const chosen = args.filter((arg) => !arg.startsWith("--"));
for (const name of chosen) {
  if (!GROUPS.includes(name)) {
    console.error(`Unknown group ${name}. Groups: ${GROUPS.join(", ")}.`);
    process.exit(2);
  }
}
const groups = chosen.length ? chosen : GROUPS;

function diff(expected, actual, label) {
  const dir = join(process.env.TEST_SCRATCH || process.env.TMPDIR || "/tmp", "orbit-contract-diff");
  mkdirSync(dir, { recursive: true });
  const a = join(dir, `${label}.expected.json`);
  const b = join(dir, `${label}.actual.json`);
  writeFileSync(a, expected);
  writeFileSync(b, actual);
  const out = spawnSync("diff", ["-u", a, b], { encoding: "utf8" }).stdout;
  const lines = out.split("\n");
  return lines.length > 200 ? `${lines.slice(0, 200).join("\n")}\n... ${lines.length - 200} more lines (${b})` : out;
}

let failed = 0;
for (const name of groups) {
  const started = Date.now();
  const group = await import(`./cases/${name}.mjs`);
  const failedBefore = failed;
  const first = await group.run();
  const counts = Object.entries(first).map(([file, records]) => `${file} ${records.length}`).join(", ");
  if (!once) {
    const second = await group.run();
    for (const file of Object.keys(first)) {
      const a = serialise(first[file]);
      const b = serialise(second[file] || []);
      if (a !== b) {
        failed += 1;
        console.log(`FAIL ${name}: ${file} answered differently on a second run (not deterministic)\n${diff(a, b, `${file}.rerun`)}`);
      }
    }
  }
  for (const [file, records] of Object.entries(first)) {
    const path = join(FIXTURES, `${file}.json`);
    const actual = serialise(records);
    if (update) {
      if (failed > failedBefore) {
        console.log(`not writing ${file}.json: the runs disagree`);
        continue;
      }
      mkdirSync(FIXTURES, { recursive: true });
      writeFileSync(path, actual);
      continue;
    }
    if (!existsSync(path)) {
      failed += 1;
      console.log(`FAIL ${name}: no fixture ${path}; run with --update to write it`);
      continue;
    }
    const expected = readFileSync(path, "utf8");
    if (expected !== actual) {
      failed += 1;
      console.log(`FAIL ${name}: ${file} differs from its fixture\n${diff(expected, actual, file)}`);
    }
  }
  console.log(`${failed > failedBefore ? "FAIL" : "ok"} ${name}: ${counts} records${once ? "" : ", twice"} (${((Date.now() - started) / 1000).toFixed(1)} s)${update ? ", written" : ""}`);
}

if (failed) {
  console.log(`${failed} contract difference(s).`);
  process.exit(1);
}
console.log(update ? "Fixtures written." : "Every contract fixture matches.");
