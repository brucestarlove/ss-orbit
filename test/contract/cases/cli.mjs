// The `orbit` bin as a person or an agent's shell meets it: help, version,
// removed commands, unknown options, board commands in local and remote mode,
// text from stdin, the computer's default board, a repo's orbit.json, and the
// start banners of `orbit run` (foreground and -d). Each record keeps stdout,
// stderr and the exit code.

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { freePortIn, runOrbit, scratch, startOrbit } from "../../support/orbit-under-test.mjs";
import { Group, PORTS } from "../group.mjs";

export const fixtures = ["cli"];

export async function run() {
  const g = await new Group("cli").start();
  try {
    await cases(g);
  } finally {
    await g.stop();
  }
  await banners(g);
  return { cli: g.result() };
}

async function cases(g) {
  const num = (key) => g.names.cards[key].number;
  const repo = join(g.box.work, "repo");
  mkdirSync(repo, { recursive: true });
  const o = async (name, args, { env = {}, input, cwd } = {}) => {
    const out = await runOrbit(args, { box: g.box, env, input, cwd });
    const record = { name, args, code: out.code, stdout: out.stdout, stderr: out.stderr };
    if (Object.keys(env).length) record.env = env;
    if (input !== undefined) record.stdin = input;
    if (cwd) record.cwd = cwd;
    g.keep(record);
    return out;
  };
  const agent = { ORBIT_AGENT_NAME: "shell-agent" };

  // Help, version and words the bin runs itself.
  await o("no arguments", []);
  await o("help", ["help"]);
  await o("--help", ["--help"]);
  await o("-h", ["-h"]);
  await o("-v", ["-v"]);
  await o("--version", ["--version"]);
  await o("help run", ["help", "run"]);
  await o("help serve", ["help", "serve"]);
  await o("help mcp", ["help", "mcp"]);
  await o("help version", ["help", "version"]);
  await o("help v", ["help", "v"]);
  await o("help --run", ["help", "--run"]);
  await o("help view", ["help", "view"]);
  await o("help take", ["help", "take"]);
  await o("help, unknown word", ["help", "frobnicate"]);
  await o("help run, extra word", ["help", "run", "now"]);
  for (const removed of ["init", "reset", "dispatch", "docker"]) {
    await o(`${removed} (removed)`, [removed, "anything"]);
    await o(`help ${removed} (removed)`, ["help", removed]);
  }
  await o("unknown option", ["--frobnicate"]);
  await o("run with an unknown argument", ["run", "--frobnicate"]);
  await o("mcp with an unknown argument", ["mcp", "--frobnicate"]);

  // Board commands, local mode, against the seeded data.
  await o("boards", ["boards"], { env: agent });
  await o("view, no board", ["view"], { env: agent });
  await o("view harbor", ["view", "harbor"], { env: agent });
  await o("view, ORBIT_BOARD", ["view"], { env: { ...agent, ORBIT_BOARD: "side" } });
  await o("card", ["card", `harbor#${num("housing")}`], { env: agent });
  await o("card --json", ["card", `harbor#${num("housing")}`, "--json"], { env: agent });
  await o("card, no such card", ["card", "harbor#999"], { env: agent });
  await o("unknown command", ["frobnicate"], { env: agent });
  await o("new with text from stdin", ["new", "Fix the gate latch", "--board", "harbor", "-m", "-"], { env: agent, input: "The latch sticks.\nOil it.\n" });
  await o("note with --text=-", ["note", `harbor#${num("paint")}`, "--text=-"], { env: agent, input: "Primer is dry.\n" });
  await o("note, no text", ["note", `harbor#${num("paint")}`], { env: agent });
  await o("take", ["take", `harbor#${num("paint")}`], { env: agent });
  await o("finish", ["finish", `harbor#${num("paint")}`, "-m", "Painted the gate; checked for drips."], { env: agent });
  await o("as a person, no agent name", ["view", "side"]);

  // The computer's default board: only a shell on this computer sets it.
  await o("boards use, in a shell", ["boards", "use", "side"], { env: agent });
  await o("view uses the default", ["view"], { env: agent });
  await o("boards shows the default", ["boards"], { env: agent });
  await o("boards use, unknown", ["boards", "use", "nope"], { env: agent });

  // A repo's orbit.json.
  await o("boards link", ["boards", "link", "harbor"], { env: agent, cwd: repo });
  g.keep({ name: "orbit.json after link", file: readMaybe(join(repo, "orbit.json")) });
  await o("view in the linked repo", ["view"], { env: agent, cwd: repo });
  await o("boards in the linked repo", ["boards"], { env: agent, cwd: repo });
  await o("boards link, unknown board", ["boards", "link", "nope"], { env: agent, cwd: repo });
  await o("boards unlink", ["boards", "unlink"], { env: agent, cwd: repo });
  g.keep({ name: "orbit.json after unlink", file: readMaybe(join(repo, "orbit.json")) });
  await o("boards unlink, nothing linked", ["boards", "unlink"], { env: agent, cwd: repo });

  // Remote mode: the same commands through `orbit run`.
  const remote = { ...agent, ORBIT_MODE: "remote", ORBIT_API_URL: g.base };
  await o("remote: boards", ["boards"], { env: remote });
  await o("remote: view, no board", ["view"], { env: remote });
  await o("remote: view harbor", ["view", "harbor"], { env: remote });
  await o("remote: note from stdin", ["note", `harbor#${num("epic")}`, "-m", "-"], { env: remote, input: "Remote shell note.\n" });
  await o("remote: boards use", ["boards", "use", "harbor"], { env: remote });
  await o("remote: boards link", ["boards", "link", "side"], { env: remote, cwd: repo });
  g.keep({ name: "orbit.json after remote link", file: readMaybe(join(repo, "orbit.json")) });
  await o("remote: view in the linked repo", ["view"], { env: remote, cwd: repo });
  await o("remote: boards link --json", ["boards", "link", "harbor", "--json"], { env: remote, cwd: repo });
  await o("remote: boards unlink", ["boards", "unlink"], { env: remote, cwd: repo });
  await o("remote: Orbit not reachable", ["view", "harbor"], { env: { ...agent, ORBIT_MODE: "remote", ORBIT_API_URL: "http://127.0.0.1:9" } });
  await o("remote: no URL", ["view", "harbor"], { env: { ...agent, ORBIT_MODE: "remote" } });
  await o("unknown mode", ["view", "harbor"], { env: { ...agent, ORBIT_MODE: "satellite" } });
}

function readMaybe(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/** `orbit run`'s banner on an empty data folder and on one with boards, then `orbit run -d`. */
async function banners(g) {
  const box = scratch("contract-cli-run");
  g.norm.paths.push(["data", box.data], ["home", box.home], ["work", box.work], ["scratch", box.root]);
  g.norm.paths.sort((a, b) => b[1].length - a[1].length);
  try {
    const port = await freePortIn(...PORTS);
    g.norm.addPort(port);
    let orbit = await startOrbit({ box, port });
    g.keep({ name: "orbit run, no boards yet", output: orbit.output() });
    await fetch(`${orbit.base}/api/boards`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Banner Board" }) });
    await orbit.stop();
    orbit = await startOrbit({ box, port });
    g.keep({ name: "orbit run, one board", output: orbit.output() });
    await orbit.stop();
    orbit = await startOrbit({ box, port, args: [], env: {} });
    const busy = await runOrbit(["run", "--port", String(port)], { box, timeoutMs: 10_000 });
    g.keep({ name: "orbit run, port taken", code: busy.code, stdout: busy.stdout, stderr: firstLines(busy.stderr, 1) });
    await orbit.stop();

    const detached = await runOrbit(["run", "--port", String(port), "-d"], { box });
    const pid = Number((detached.stdout.match(/PID: (\d+)/) || [])[1]);
    g.keep({ name: "orbit run -d", code: detached.code, stdout: detached.stdout, stderr: detached.stderr });
    if (pid) {
      for (let i = 0; i < 200; i += 1) {
        try {
          if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break;
        } catch {
          // starting
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      process.kill(pid, "SIGTERM");
      for (let i = 0; i < 200; i += 1) {
        try {
          process.kill(pid, 0);
        } catch {
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      g.keep({ name: "orbit run -d writes its log in the data folder", log_exists: existsSync(join(box.data, "orbit-run.log")) });
    }
  } finally {
    box.remove();
  }
}

function firstLines(text, count) {
  return text.split("\n").slice(0, count).join("\n");
}
