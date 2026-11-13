// The folder fields of 1.x (a board's repo_path and system_path, and
// manage_helper_files, which wrote AGENTS.md and the like into a repo) are
// ignored everywhere in v2: sent to the JSON API they are neither stored nor
// echoed, and nothing is written into the folder they name.

import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createOrbitApp } from "../../src/http/app.ts";
import { readEnv } from "../../src/node/env.ts";
import { openLocalOrbit } from "../../src/node/local.ts";

const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-old-fields");
mkdirSync(base, { recursive: true });
const root = mkdtempSync(join(base, "run-"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("1.x's folder fields", () => {
  it("are neither stored nor echoed, and nothing is written into the folder they name", async () => {
    const repo = join(root, "a-repo");
    mkdirSync(repo);
    const local = await openLocalOrbit(readEnv({ HOME: join(root, "home"), DATA_DIR: join(root, "data"), ORBIT_AUTO_BACKUPS: "0" }));
    const app = createOrbitApp(local.orbit, { version: "test" });
    const send = async (method: string, path: string, body: unknown): Promise<{ status: number; text: string }> => {
      const response = await app.fetch(new Request(`http://127.0.0.1:13701${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
      return { status: response.status, text: await response.text() };
    };
    try {
      const made = await send("POST", "/api/boards", { name: "Harbor", slug: "harbor", repo_path: repo, system_path: repo, manage_helper_files: true });
      expect(made.status, made.text).toBe(201);
      const changed = await send("PATCH", "/api/boards/harbor", { repo_path: repo, system_path: repo, manage_helper_files: true, name: "Harbor Lights" });
      expect(changed.status, changed.text).toBe(200);
      const read = await app.fetch(new Request("http://127.0.0.1:13701/api/bootstrap?board=harbor"));
      for (const text of [made.text, changed.text, await read.text()]) {
        expect(text).not.toContain(repo);
        expect(text).not.toMatch(/repo_path|system_path|manage_helper_files/);
      }
      expect(readdirSync(repo), "the folder named").toEqual([]);
    } finally {
      await local.close();
    }
  });
});
