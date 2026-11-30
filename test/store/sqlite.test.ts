// The SQLite adapter against the storage port's conformance suite. Each case
// gets a fresh data folder; the suite's second open() is a second store over
// the same folder, which SQLite locks against exactly as it would a second
// process.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, it } from "vitest";
import { openSqliteStore } from "../../src/adapters/sqlite/index.ts";
import type { SqliteStore } from "../../src/adapters/sqlite/index.ts";
import { registerBlobConformance, registerStoreConformance } from "../../src/store/conformance.ts";

const root = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-sqlite-conformance");
mkdirSync(root, { recursive: true });
const scratch = mkdtempSync(join(root, "run-"));
const folder = (): string => mkdtempSync(join(scratch, "data-"));
const blobStores: SqliteStore[] = [];

afterAll(async () => {
  for (const store of blobStores) await store.close();
  rmSync(scratch, { recursive: true, force: true });
});

registerStoreConformance({ describe, it }, "sqlite", () => {
  const dataDir = folder();
  return {
    open: () => openSqliteStore({ dataDir }),
    dispose: () => rm(dataDir, { recursive: true, force: true })
  };
});

// Bytes live beside a board's database, so the boards the cases name are made first.
registerBlobConformance({ describe, it }, "sqlite", async () => {
  const store = await openSqliteStore({ dataDir: folder() });
  blobStores.push(store);
  for (const id of ["b1", "b2"]) {
    const at = new Date(0).toISOString();
    await store.boards.create(
      { id, slug: id, name: id, repo_url: "", default_branch: "main", project_notes: "", agent_instructions: "", ai_enabled: 1, created_at: at, updated_at: at, links: null },
      () => Promise.resolve()
    );
  }
  return store.blobs;
});
