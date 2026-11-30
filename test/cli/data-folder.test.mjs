// What starting Orbit and reading does to a data folder: on v2's own folder,
// starting `orbit run` or `orbit mcp`, or a read command, changes no file
// (bytes, tree or times) and prints nothing on stderr, since backups and
// restores compare folders; on a folder of 1.x or 2.0 data, `orbit run`,
// `orbit mcp` and the CLI stop with the way out (`orbit migrate`), exit 1, and
// change nothing.

import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { folderState, placeOldOrbit } from "../support/old-data.ts";
import { exited, orbitCommand, orbitEnv, runOrbit, scratch, startOrbit } from "../support/orbit-under-test.mjs";

const boxes = [];
afterEach(() => {
  for (const box of boxes.splice(0)) box.remove();
});

/**
 * A port the system picks free on 127.0.0.1 and lets go of at once: a fixed
 * range clashes with another checkout's run on the same machine.
 */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function box(name) {
  const made = scratch(name);
  boxes.push(made);
  return made;
}

/** `orbit mcp`: initialize, the tool list, one read; then its stderr and exit code. */
async function mcpRead(where, command = "view") {
  const [bin, ...pre] = orbitCommand();
  const child = spawn(bin, [...pre, "mcp"], { cwd: where.work, env: orbitEnv(where), stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const send = (id, method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  const replies = async (n) => {
    const started = Date.now();
    while (stdout.split("\n").filter(Boolean).length < n && child.exitCode === null && Date.now() - started < 8000) await new Promise((r) => setTimeout(r, 20));
  };
  send(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  await replies(1);
  send(2, "tools/list", {});
  send(3, "tools/call", { name: "orbit_read", arguments: { command } });
  await replies(3);
  child.stdin.end();
  if (child.exitCode === null) child.kill("SIGTERM");
  await exited(child);
  return { stdout, stderr, code: child.exitCode };
}

describe("on v2's own data folder", () => {
  test("starting orbit run or orbit mcp, and reading, changes no file and prints nothing on stderr", async () => {
    const here = box("start-reads");
    for (const args of [["boards", "new", "Harbor"], ["new", "Relight the lamp", "--board", "harbor"]]) {
      const made = await runOrbit(args, { box: here });
      expect(made.code, made.stderr).toBe(0);
    }
    const before = folderState(here.data);

    for (const args of [["view", "harbor"], ["card", "1", "--board", "harbor"], ["boards"], ["find", "lamp", "--board", "harbor"]]) {
      const read = await runOrbit(args, { box: here });
      expect(read.code, `orbit ${args.join(" ")}: ${read.stderr}`).toBe(0);
      expect(read.stderr, `orbit ${args.join(" ")} on stderr`).toBe("");
    }
    const mcp = await mcpRead(here, "view harbor");
    expect(mcp.stdout).toContain("Relight the lamp");
    expect(mcp.stderr, "orbit mcp on stderr").toBe("");

    const port = await freePort();
    const server = await startOrbit({ box: here, port });
    expect((await fetch(`${server.base}/api/health`)).status).toBe(200);
    await server.stop();
    expect(server.output()).not.toMatch(/warn|error/i);

    expect(folderState(here.data), "every file's bytes and times").toEqual(before);
  });
});

describe("on a folder of older data", () => {
  test.each(["1.4.1", "2.0"])("of %s, the CLI, orbit mcp and orbit run stop with the way out, exit 1, and change nothing", async (build) => {
    const here = box(`old-${build}`);
    const old = placeOldOrbit(build, join(here.root, "old"), { crashed: true });
    const before = folderState(old.root);
    const env = { DATA_DIR: old.data };

    const view = await runOrbit(["view"], { box: here, env });
    expect(view.code).toBe(1);
    expect(view.stderr).toContain("orbit migrate");
    const mcp = await runOrbit(["mcp"], { box: here, env, input: "" });
    expect(mcp.code).toBe(1);
    expect(mcp.stderr).toContain("orbit migrate");
    const run = await runOrbit(["run", "--port", String(await freePort())], { box: here, env });
    expect(run.code).toBe(1);
    expect(`${run.stdout}${run.stderr}`).toContain("orbit migrate");

    expect(folderState(old.root), "every old file's bytes and times").toEqual(before);
  });
});
