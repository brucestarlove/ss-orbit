#!/usr/bin/env node
// No em or en dashes in what people and agents read: the web app's copy in
// web/ and public/, every string in src/ (CLI output, answers, tool descriptions,
// /llms.txt), and the docs Orbit serves or ships for agents (llms.txt,
// docs/AGENT_GUIDE.md). Orbit's voice uses commas, colons and plain words.
// Comments are left out, since nobody reads them in the product.
//
//   npm run lint:copy     prints each line found and exits 1, or exits 0

import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "..");
const DASHES = /[\u2013\u2014]/;
const CHECKED = new Set([".js", ".mjs", ".ts", ".tsx", ".html", ".css"]);
// Fonts and cursors hold no copy.
const SKIPPED_DIRS = new Set(["fonts", "cursors"]);
// Read whole: every line of them reaches an agent.
const SERVED_DOCS = ["llms.txt", join("docs", "AGENT_GUIDE.md")];

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return SKIPPED_DIRS.has(name) ? [] : files(path);
    return CHECKED.has(extname(path)) ? [path] : [];
  });
}

/** The file with its comments blanked out, line numbers kept. */
function withoutComments(text, ext) {
  const blank = (match) => match.replace(/[^\n]/g, " ");
  // A comment opens after a space or punctuation, so "image/*" in a string isn't one.
  let out = text.replace(/(^|[\s;{}(,])\/\*[\s\S]*?\*\//g, (match, before) => before + blank(match.slice(before.length)));
  if (ext === ".html") out = out.replace(/<!--[\s\S]*?-->/g, blank);
  if (ext !== ".css") out = out.replace(/(^|[\s;{}(,])\/\/[^\n]*/g, (match, before) => before + blank(match.slice(before.length)));
  return out;
}

/** format.ts repairs mojibake: it maps garbled bytes back to the dash they were. */
const MOJIBAKE_REPAIRS = new Set([join("web", "src", "lib", "format.ts")]);
function isMojibakeRepair(name, line) {
  return MOJIBAKE_REPAIRS.has(name) && /\["\u0393\u00c7/.test(line);
}

const found = [];
for (const name of SERVED_DOCS) {
  readFileSync(join(repoRoot, name), "utf8").split("\n").forEach((line, i) => {
    if (DASHES.test(line)) found.push(`${name}:${i + 1}: ${line.trim().slice(0, 120)}`);
  });
}
for (const path of [...files(join(repoRoot, "web")), ...files(join(repoRoot, "public")), ...files(join(repoRoot, "src"))]) {
  const name = relative(repoRoot, path);
  const lines = withoutComments(readFileSync(path, "utf8"), extname(path)).split("\n");
  lines.forEach((line, i) => {
    if (isMojibakeRepair(name, line)) return;
    if (DASHES.test(line)) found.push(`${name}:${i + 1}: ${line.trim().slice(0, 120)}`);
  });
}

if (found.length) {
  console.error(`An em or en dash in copy people or agents read (use a comma, a colon or other words):\n${found.join("\n")}`);
  process.exit(1);
}
