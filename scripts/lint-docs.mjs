#!/usr/bin/env node
// The docs agents read name only commands that exist, and the agent guide
// names every one: each command in COMMANDS (the command language's grammar
// table) appears in docs/AGENT_GUIDE.md as `name ...`, and every `orbit <word>`,
// `orbit_read <word>` or `orbit_write <word>` in the guide, llms.txt, README.md
// and docs/UPDATING.md names a command, one of its aliases, or one of the
// CLI's own (run, serve, mcp, migrate, version, help), in their code spans and
// blocks. docs/UPDATING.md may name the commands 2.0 removed, to say so.
//
//   npm run lint:docs    (builds lib/ first; verify runs it after npm test)

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
const { COMMANDS } = await import(pathToFileURL(join(root, "lib", "commands", "index.js")).href);
const CLI_OWN = ["run", "serve", "mcp", "migrate", "version", "help", "-v", "--version", "-d"];
const DOCS = ["docs/AGENT_GUIDE.md", "llms.txt", "README.md", "docs/UPDATING.md"];

const known = new Set(CLI_OWN);
for (const command of COMMANDS) {
  known.add(command.name);
  for (const alias of command.aliases ?? []) known.add(alias);
}

const problems = [];
const guide = readFileSync(join(root, "docs", "AGENT_GUIDE.md"), "utf8");
for (const command of COMMANDS) {
  if (!new RegExp(`\`${command.name}(?=[\\s\`])`).test(guide)) problems.push(`docs/AGENT_GUIDE.md never names the command ${command.name}`);
}
// Removed in 2.0; docs/UPDATING.md names them to say so.
const REMOVED = new Set(["init", "reset", "dispatch", "docker"]);

/** The code in a markdown file: inline code spans and fenced blocks, with their line numbers. */
function code(text) {
  const out = [];
  let fenced = false;
  for (const [i, line] of text.split("\n").entries()) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) out.push([i + 1, line]);
    else for (const [, span] of line.matchAll(/`([^`]+)`/g)) out.push([i + 1, span]);
  }
  return out;
}

for (const doc of DOCS) {
  for (const [line, snippet] of code(readFileSync(join(root, doc), "utf8"))) {
    for (const [, tool, word] of snippet.matchAll(/(?:^|[\s"'(=])(orbit|orbit_read|orbit_write)\s+([a-z?][\w-]*)/g)) {
      if (known.has(word)) continue;
      if (doc === "docs/UPDATING.md" && REMOVED.has(word)) continue;
      problems.push(`${doc}:${line}: \`${tool} ${word}\` names no command`);
    }
  }
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`lint:docs: ${COMMANDS.length} commands, all in the agent guide; every command named in ${DOCS.length} docs exists.`);
