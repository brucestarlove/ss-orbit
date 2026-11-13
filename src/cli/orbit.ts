#!/usr/bin/env node
/**
 * The `orbit` bin. Node's warning filter first; `orbit -v` answers here,
 * loading nothing else; otherwise Node's compile cache goes on, so every later
 * start skips compiling Orbit and its libraries again, and the CLI itself
 * (./main.ts) runs.
 */

import "../quiet-sqlite-warning.ts";
import { enableCompileCache } from "node:module";

// Orbit's search is SQLite's FTS5, which Node's own SQLite has from 22.16 and
// 24.0 (not 23); on an older Node every new board would fail, so say so first.
const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 16) || major === 23) {
  console.error(`Orbit needs Node.js 22.16 or newer (24 is recommended); this is ${process.version}, whose SQLite has no full-text search.`);
  process.exit(1);
}

const first = process.argv[2];
if (first === "-v" || first === "--version" || first === "version") {
  const { packageVersion } = await import("../node/package.ts");
  console.log(packageVersion());
} else {
  enableCompileCache();
  await import("./main.ts");
}
