#!/usr/bin/env node
// Orbit 1.x's MCP server lived here, and 1.x's Settings, AI told people to register it as
// `node <this file>`, naming the project in PROJECT_ROOT (or by the working folder). Orbit 2.0
// installs over 1.x in place, so this file keeps those registrations starting: it runs 2.0's
// `orbit mcp`, with PROJECT_ROOT as its --cwd. 1.x's remote settings (ORBIT_MODE, ORBIT_API_URL,
// ORBIT_DEFAULT_BOARD) mean the same in 2.0 and pass through. It says so on stderr only, because
// stdout is the MCP protocol. It stays until 3.0. Plain JavaScript, outside tsc and lint: npm
// ships it as it is. Its twin for 1.x's bin is src/cli/orbit.js.

const args = ["mcp"];
if (process.env.PROJECT_ROOT) args.push("--cwd", process.env.PROJECT_ROOT);
process.argv.splice(2, process.argv.length - 2, ...args);

process.stderr.write("Orbit 2.0 starts as `orbit mcp`: this server was added the 1.x way, so re-add it as `orbit mcp` when convenient.\n");

await import("../lib/cli/orbit.js");
