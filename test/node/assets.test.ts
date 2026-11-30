// The app's files are served from one folder, and a path can't step out of it: not by "..", and not
// into a sibling folder whose name starts with the folder's own (full and full-old).
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { folderAssets } from "../../src/node/assets.ts";

const base = mkdtempSync(join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-assets-"));
const root = join(base, "full");
mkdirSync(root, { recursive: true });
mkdirSync(join(base, "full-old"), { recursive: true });
writeFileSync(join(root, "index.html"), "<!doctype html><title>Orbit</title>");
writeFileSync(join(root, "app.js"), "export {};");
writeFileSync(join(base, "full-old", "secret.txt"), "not Orbit's");
writeFileSync(join(base, "secret.txt"), "not Orbit's either");

const serve = folderAssets(root);
const get = async (pathname: string): Promise<number> => (await serve(new Request(`http://127.0.0.1${pathname}`), pathname))?.status ?? 0;

describe("the app's files", () => {
  it("serves the folder's own files", async () => {
    expect(await get("/")).toBe(200);
    expect(await get("/app.js")).toBe(200);
  });

  it("refuses a path out of the folder, the parent or a sibling whose name starts with the folder's", async () => {
    for (const pathname of ["/..%2Fsecret.txt", "/..%2Ffull-old%2Fsecret.txt", "/%2E%2E%2Ffull-old%2Fsecret.txt"]) {
      expect(await get(pathname), pathname).not.toBe(200);
    }
  });
});
