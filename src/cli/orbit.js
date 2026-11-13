#!/usr/bin/env node
// Orbit 1.x's bin lived here, and 1.x's `orbit init` registered MCP servers as
// `node <this file> mcp --cwd <repo>`. Orbit 2.0 installs over 1.x in place, so
// this file keeps those registrations starting: it runs 2.0's own bin with the
// same arguments. It says so on stderr only, because stdout is the MCP
// protocol. It stays until 3.0. Plain JavaScript, outside tsc and lint: npm
// ships it as it is.

if (process.argv[2] === "mcp") {
  process.stderr.write("Orbit 2.0 starts as `orbit mcp`: this server was added the 1.x way, so re-add it as `orbit mcp` when convenient.\n");
} else {
  process.stderr.write("Orbit 2.0's command is `orbit`: this path is 1.x's, so call `orbit` instead when convenient.\n");
}

await import("../../lib/cli/orbit.js");
