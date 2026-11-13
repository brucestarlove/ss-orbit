// Deleting a board whose files another program holds open, as Windows refuses
// to remove them: the delete answers board_files_busy (what to close, then
// delete again; no path), the board stays listed and readable, and the delete
// works once the files are let go. A file system that throws EBUSY stands in
// for Windows here.

import { mkdirSync, mkdtempSync, rmSync as realRmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const busy = vi.hoisted(() => ({ on: false }));

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    rmSync: (path: string, options?: Parameters<typeof fs.rmSync>[1]) => {
      if (busy.on && path.endsWith("board.db")) {
        throw Object.assign(new Error(`EBUSY: resource busy or locked, unlink '${path}'`), { code: "EBUSY" });
      }
      fs.rmSync(path, options);
    }
  };
});

const { openSqliteStore } = await import("../../src/adapters/sqlite/index.ts");
const { localOwnerActor } = await import("../../src/core/actors.ts");
const { createOrbitApp } = await import("../../src/http/app.ts");
const { createOrbit } = await import("../../src/orbit.ts");

const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-sqlite-busy");
mkdirSync(base, { recursive: true });
const scratch = mkdtempSync(join(base, "run-"));
afterAll(() => {
  realRmSync(scratch, { recursive: true, force: true });
});

describe("deleting a board whose files another program holds", () => {
  it("answers board_files_busy, keeps the board listed and readable, and deletes it once the files are free", async () => {
    const dataDir = join(scratch, "data");
    const store = await openSqliteStore({ dataDir });
    const orbit = createOrbit({ store, blobs: store.blobs });
    const client = orbit.client(localOwnerActor());
    await client.boards.create({ name: "Harbor", slug: "harbor" });
    await client.boards.create({ name: "Side", slug: "side" });
    await client.tickets.create({ board: "harbor", title: "Keep me readable" });
    const file = join(dataDir, "boards", "harbor", "board.db");

    busy.on = true;
    const refusal = await client.boards.remove("harbor", { confirm_slug: "harbor" }).then(
      () => null,
      (error: unknown) => error as { code?: string; message?: string }
    );
    expect(refusal?.code).toBe("board_files_busy");
    expect(refusal?.message).toContain("another program has them open");
    expect(refusal?.message).toContain("delete the board again from Settings");
    expect(refusal?.message).not.toContain(dataDir);
    const app = createOrbitApp(orbit);
    const answer = await app.fetch(new Request("http://orbit.test/api/boards/harbor", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm_slug: "harbor" }) }));
    expect(answer.status, "through the JSON API").toBe(409);
    expect(await answer.text()).toContain("board_files_busy");
    expect((await client.boards.list()).boards.map((board) => board.slug).sort(), "still listed").toEqual(["harbor", "side"]);
    expect((await client.bootstrap({ board: "harbor" })).tickets.map((ticket) => ticket.title), "still readable").toEqual(["Keep me readable"]);
    expect(existsSync(file)).toBe(true);

    busy.on = false;
    await client.boards.remove("harbor", { confirm_slug: "harbor" });
    expect((await client.boards.list()).boards.map((board) => board.slug)).toEqual(["side"]);
    expect(existsSync(file), "its file, once free").toBe(false);
    await store.close();
  });
});
