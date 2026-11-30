// The way back from this build to Orbit 2.0.5: a person who rolls back opens
// the same data folder with 2.0.5, works on it (edits a card, adds one,
// renames the board), and on coming forward again finds the board's links as
// they left them. 2.0.5 is the packed release, unpacked into scratch and run
// in this process on this checkout's node_modules (nothing is installed);
// without the package the test is skipped and says where it looked.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { openSqliteStore } from "../../src/adapters/sqlite/index.ts";
import { localOwnerActor } from "../../src/core/actors.ts";
import type { BoardLink, Ticket } from "../../src/core/model.ts";
import { createOrbit } from "../../src/orbit.ts";

const PACKED_205 = process.env.ORBIT_205_TGZ ?? join(homedir(), "inbox", "starlove-orbit-2.0.5.tgz");
const REPO = resolve(import.meta.dirname, "..", "..");

const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-links-way-back");
mkdirSync(base, { recursive: true });
const scratch = mkdtempSync(join(base, "run-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** The parts of 2.0.5's API the test drives, as its package exports them. */
interface Old {
  openSqliteStore(options: { dataDir: string }): Promise<{ blobs: unknown; close(): Promise<void> }>;
  createOrbit(options: { store: unknown; blobs: unknown }): { client(actor: unknown): OldClient };
  localOwnerActor(): unknown;
}
interface OldClient {
  bootstrap(hint: { board: string }): Promise<{ tickets: { title: string }[] }>;
  boards: { list(): Promise<{ boards: { slug: string; name: string }[] }>; update(board: string, patch: { name: string }): Promise<{ name: string }> };
  tickets: {
    create(input: { board: string; title: string }): Promise<Ticket>;
    update(id: string, patch: { title: string }, hint?: { board: string }): Promise<Ticket>;
  };
}

/** 2.0.5 unpacked under scratch, its dependencies this checkout's own. */
async function unpack205(): Promise<Old> {
  const dir = join(scratch, "orbit-2.0.5");
  mkdirSync(dir, { recursive: true });
  execFileSync("tar", ["-xzf", PACKED_205, "-C", dir]);
  const pkg = join(dir, "package");
  symlinkSync(join(REPO, "node_modules"), join(pkg, "node_modules"), "dir");
  const from = async (path: string): Promise<Record<string, unknown>> => (await import(pathToFileURL(join(pkg, path)).href)) as Record<string, unknown>;
  const [sqlite, orbit, actors] = await Promise.all([from("lib/adapters/sqlite/index.js"), from("lib/orbit.js"), from("lib/core/actors.js")]);
  return { openSqliteStore: sqlite.openSqliteStore, createOrbit: orbit.createOrbit, localOwnerActor: actors.localOwnerActor } as Old;
}

const LINKS: BoardLink[] = [
  { id: "docs", name: "Docs", url: "https://example.com/docs" },
  { id: "chart", name: "Chart", url: "http://example.org/chart?week=12" }
];

describe.skipIf(!existsSync(PACKED_205))(`the way back to Orbit 2.0.5 (${PACKED_205})`, () => {
  it("2.0.5 opens, edits and renames on a folder this build wrote, and this build then reads the links unchanged", async () => {
    const dataDir = join(scratch, "data");
    const here = await openSqliteStore({ dataDir });
    const person = createOrbit({ store: here, blobs: here.blobs }).client(localOwnerActor());
    const board = await person.boards.create({ name: "Harbor", slug: "harbor" });
    const lamp = await person.tickets.create({ board: "harbor", title: "Relight the lamp" });
    expect((await person.boards.update("harbor", { links: LINKS })).links).toEqual(LINKS);
    await here.close();

    const old = await unpack205();
    const oldStore = await old.openSqliteStore({ dataDir });
    const oldClient = old.createOrbit({ store: oldStore, blobs: oldStore.blobs }).client(old.localOwnerActor());
    expect((await oldClient.boards.list()).boards.map((listed) => listed.slug), "2.0.5 lists the board").toEqual(["harbor"]);
    expect((await oldClient.bootstrap({ board: "harbor" })).tickets.map((card) => card.title), "and reads its card").toEqual(["Relight the lamp"]);
    await oldClient.tickets.update(lamp.id, { title: "Relight the harbor lamp" }, { board: "harbor" });
    await oldClient.tickets.create({ board: "harbor", title: "Paint the jetty" });
    expect((await oldClient.boards.update("harbor", { name: "Harbor Lights" })).name, "2.0.5 renames it").toBe("Harbor Lights");
    await oldStore.close();

    const back = await openSqliteStore({ dataDir });
    try {
      const after = await (await back.board(board.id)).read(async (r) => ({ board: await r.board.get(), titles: (await r.tickets.list()).map((card) => card.title).sort() }));
      expect(after.board.name, "2.0.5's rename").toBe("Harbor Lights");
      expect(after.titles, "2.0.5's edit and new card").toEqual(["Paint the jetty", "Relight the harbor lamp"]);
      expect(after.board.links, "the links as this build left them").toEqual(LINKS);
    } finally {
      await back.close();
    }
  });
});
