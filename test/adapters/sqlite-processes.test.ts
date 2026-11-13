// Two processes on one data folder, as the server, `orbit mcp` and the CLI
// are on one computer: writes to a board run one at a time across them, and
// each hears the other's writes, in order, within a second, the server's live
// stream included.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { openSqliteStore } from "../../src/adapters/sqlite/index.ts";
import { localOwnerActor } from "../../src/core/actors.ts";
import type { BoardChange } from "../../src/core/model.ts";
import { createOrbit } from "../../src/orbit.ts";
import { exited, freePortIn, runOrbit as runOrbitJs, scratch, startOrbit } from "../support/orbit-under-test.mjs";

const runOrbit = runOrbitJs as unknown as (args: string[], options: { box: unknown }) => Promise<{ code: number | null; stdout: string; stderr: string }>;

const LIB = resolve(import.meta.dirname, "..", "..", "lib");
const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-sqlite-processes");
mkdirSync(base, { recursive: true });
const root = mkdtempSync(join(base, "run-"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A child process that makes `count` cards on `board`, printing each card's number as it goes. */
function childWriter(dataDir: string, board: string, count: number): { started: Promise<void>; done: Promise<number[]> } {
  const script = join(root, "writer.mjs");
  writeFileSync(
    script,
    `import { openSqliteStore } from ${JSON.stringify(pathToFileURL(join(LIB, "adapters", "sqlite", "index.js")).href)};
import { createOrbit } from ${JSON.stringify(pathToFileURL(join(LIB, "orbit.js")).href)};
import { localOwnerActor } from ${JSON.stringify(pathToFileURL(join(LIB, "core", "actors.js")).href)};
const [dataDir, board, count] = process.argv.slice(2);
const store = await openSqliteStore({ dataDir });
const client = createOrbit({ store, blobs: store.blobs }).client(localOwnerActor());
for (let i = 0; i < Number(count); i += 1) {
  const card = await client.tickets.create({ board, title: "child " + i });
  process.stdout.write(card.number + "\\n");
}
await store.close();
`
  );
  const child = spawn(process.execPath, ["--no-warnings", script, dataDir, board, String(count)], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  let started = (): void => undefined;
  const first = new Promise<void>((resolve) => {
    started = resolve;
  });
  child.stdout.on("data", (chunk: Buffer) => {
    out += chunk.toString();
    started();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    err += chunk.toString();
  });
  return {
    started: first,
    done: new Promise((done, fail) => {
      child.once("exit", (code) => {
        if (code === 0) done(out.trim().split("\n").map(Number));
        else fail(new Error(`the child exited ${String(code)}: ${err}`));
      });
    })
  };
}

const until = async (check: () => boolean, ms: number): Promise<boolean> => {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) return false;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return true;
};

describe("two processes on one folder", () => {
  it("make cards on one board at once with every number different, and each hears the other's, in order, within a second", async () => {
    const dataDir = join(root, "data");
    const store = await openSqliteStore({ dataDir });
    const orbit = createOrbit({ store, blobs: store.blobs });
    const client = orbit.client(localOwnerActor());
    const board = await client.boards.create({ name: "Harbor", slug: "harbor" });
    const heard: BoardChange[] = [];
    const stop = orbit.watch(board.id, (change) => heard.push(change));

    const child = childWriter(dataDir, "harbor", 40);
    // Once the child writes, so the two write at the same time.
    await child.started;
    const mine: number[] = [];
    for (let i = 0; i < 40; i += 1) mine.push((await client.tickets.create({ board: "harbor", title: `parent ${String(i)}` })).number);
    const theirs = await child.done;
    const finished = Date.now();

    expect([...mine, ...theirs].sort((a, b) => a - b), "every number once").toEqual(Array.from({ length: 80 }, (_, i) => i + 1));
    const created = (): string[] => heard.filter((change) => change.type === "ticket_created").map((change) => String(change.data.title));
    expect(await until(() => created().length >= 80, 1000), `heard ${String(created().length)} of 80 within a second of the child's end`).toBe(true);
    expect(Date.now() - finished).toBeLessThan(1000);
    expect(created().filter((title) => title.startsWith("child ")), "the child's, in its order, once each").toEqual(Array.from({ length: 40 }, (_, i) => `child ${String(i)}`));
    expect(new Set(heard.map((change) => change.id)).size, "nothing twice").toBe(heard.length);
    stop();
    await store.close();
  });

  it("a card the CLI makes reaches the server's live stream", async () => {
    const box = scratch("processes");
    const port = (await freePortIn(13790, 13799)) as number;
    const server = await startOrbit({ box, port });
    try {
      await fetch(`${server.base}/api/boards`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Harbor", slug: "harbor" }) });
      const boards = (await (await fetch(`${server.base}/api/boards`)).json()) as { boards: { id: string; slug: string }[] };
      const id = boards.boards.find((entry) => entry.slug === "harbor")?.id ?? "";
      const abort = new AbortController();
      const stream = await fetch(`${server.base}/api/events/stream?board_id=${id}`, { signal: abort.signal });
      const reader = (stream.body as ReadableStream<Uint8Array>).getReader();
      let text = "";
      const reading = (async () => {
        const decoder = new TextDecoder();
        for (;;) {
          const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
          if (done) return;
          text += decoder.decode(value);
        }
      })();
      const made = await runOrbit(["new", "Made from a shell", "--board", "harbor"], { box });
      expect(made.code, made.stderr).toBe(0);
      const arrived = await until(() => text.includes("Made from a shell"), 2000);
      abort.abort();
      await reading;
      expect(arrived, `the stream's frames: ${text.slice(0, 400)}`).toBe(true);
    } finally {
      await server.stop();
      await exited(server.child);
      box.remove();
    }
  });
});
