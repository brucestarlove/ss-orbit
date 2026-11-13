// A board's backup carries its files: beside each database copy, a folder
// with the board's attachments and artifacts, hard-linked (copied where a link
// is refused), kept exactly as the board had them at that moment, removed with
// the copy, and never holding a record without its bytes.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it, vi } from "vitest";
import { openSqliteStore } from "../../src/adapters/sqlite/index.ts";
import { localOwnerActor } from "../../src/core/actors.ts";
import { createOrbit } from "../../src/orbit.ts";

// The adapter's `link`, which a test can make refuse (another device, no permission).
const links = vi.hoisted(() => ({ refuse: false, refuseCopy: false, onLink: null as ((created: string) => Promise<void>) | null }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    copyFile: (from: string, to: string, mode?: number) => {
      if (links.refuseCopy) return Promise.reject(Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }));
      return real.copyFile(from, to, mode);
    },
    link: async (existing: string, created: string) => {
      if (links.refuse) throw Object.assign(new Error("EXDEV: cross-device link not permitted"), { code: "EXDEV" });
      await links.onLink?.(created);
      return real.link(existing, created);
    }
  };
});

const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-sqlite-backup-files");
mkdirSync(base, { recursive: true });
const scratch = mkdtempSync(join(base, "run-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});
let made = 0;

const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));

/** A PNG whose last bytes differ per `n`, so each image has bytes of its own. */
function image(n: number): Uint8Array {
  return Uint8Array.from([...PNG, n, n, n]);
}

async function boardWithImages(count: number, options: { retention?: number } = {}) {
  const dataDir = join(scratch, `data-${String(++made)}`);
  let now = new Date("2026-03-01T10:00:00Z");
  const store = await openSqliteStore({ dataDir, backupRetention: options.retention ?? 30, now: () => now });
  const orbit = createOrbit({ store, blobs: store.blobs });
  const client = orbit.client(localOwnerActor());
  await client.boards.create({ name: "Harbor", slug: "harbor" });
  const id = (await client.boards.list()).boards.find((board) => board.slug === "harbor")?.id ?? "";
  const card = await client.tickets.create({ board: "harbor", title: "Relight the lamp" });
  const attachments: { id: string }[] = [];
  for (let n = 1; n <= count; n += 1) {
    attachments.push(await client.attachments.create(card.id, image(n), { mime_type: "image/png", original_name: `lamp-${String(n)}.png` }, { board: "harbor" }));
  }
  await client.artifacts.write(card.id, { filename: "plan.md", content: "# Plan" }, { board: "harbor" });
  return {
    dataDir,
    store,
    client,
    id,
    card: card.id,
    attachments,
    folder: join(dataDir, "boards", "harbor"),
    backups: join(dataDir, "backups", "boards", id),
    day: (iso: string) => {
      now = new Date(iso);
    }
  };
}

/** Every file under `folder` (relative paths), sorted. */
function tree(folder: string, prefix = ""): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? tree(join(folder, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]))
    .sort();
}

const imagesOf = (folder: string): string[] => tree(join(folder, "attachments"));

describe("a board's backup", () => {
  it("carries the board's files, and a later change to an image leaves the copy's bytes as they were", async () => {
    const harbor = await boardWithImages(3);
    const copy = (await harbor.store.backups.board(harbor.id, "daily", { oncePerDay: true })) ?? "";
    expect(copy).toBeTruthy();
    const files = copy.replace(/\.board\.db$/, ".files");
    expect(tree(files), "the copy's files are the board's").toEqual(tree(harbor.folder).filter((path) => !path.startsWith("board.db")));
    expect(imagesOf(files)).toHaveLength(3);
    const manifest = JSON.parse(readFileSync(`${copy}.json`, "utf8")) as { files: { count: number; bytes: number; how: string } };
    expect(manifest.files.count, "files in the copy").toBe(tree(files).length);
    expect(manifest.files.how).toBe("linked");
    expect(manifest.files.bytes).toBe(tree(files).reduce((sum, path) => sum + statSync(join(files, path)).size, 0));

    // The board moves on: one image's bytes replaced under its name, another removed with its card's record.
    const [first, second] = imagesOf(harbor.folder);
    const before = readFileSync(join(files, "attachments", first ?? ""));
    await harbor.store.blobs.put(harbor.id, `attachments/${first ?? ""}`, new Uint8Array([9, 9, 9]));
    await harbor.store.blobs.remove(harbor.id, `attachments/${second ?? ""}`);
    expect(readFileSync(join(harbor.folder, "attachments", first ?? "")).length, "the board's own file changed").toBe(3);
    expect(imagesOf(harbor.folder), "and another is gone from the board").toHaveLength(2);
    expect(readFileSync(join(files, "attachments", first ?? "")), "the copy's bytes").toEqual(before);
    expect(imagesOf(files), "nothing the board dropped since is gone from the copy").toHaveLength(3);
    await harbor.store.close();
  });

  it("is removed by retention with its files folder and manifest, the newest kept whole", async () => {
    const harbor = await boardWithImages(1, { retention: 2 });
    for (const day of ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04"]) {
      harbor.day(`${day}T10:00:00Z`);
      await harbor.store.backups.board(harbor.id, "daily", { oncePerDay: true });
    }
    const names = readdirSync(harbor.backups).sort();
    expect(names.map((name) => name.slice(0, 10))).toEqual(["2026-03-03", "2026-03-03", "2026-03-03", "2026-03-04", "2026-03-04", "2026-03-04"]);
    expect(names.filter((name) => name.endsWith(".files"))).toHaveLength(2);
    expect(imagesOf(join(harbor.backups, names.find((name) => name.startsWith("2026-03-03") && name.endsWith(".files")) ?? ""))).toHaveLength(1);
    await harbor.store.close();
  });

  it("copies the bytes where a link is refused, and says so", async () => {
    const harbor = await boardWithImages(2);
    links.refuse = true;
    try {
      const copy = (await harbor.store.backups.board(harbor.id, "daily")) ?? "";
      const files = copy.replace(/\.board\.db$/, ".files");
      expect(imagesOf(files)).toHaveLength(2);
      for (const path of imagesOf(files)) {
        expect(statSync(join(files, "attachments", path)).nlink, "a copy of its own, not a link").toBe(1);
        expect(readFileSync(join(files, "attachments", path))).toEqual(readFileSync(join(harbor.folder, "attachments", path)));
      }
      expect((JSON.parse(readFileSync(`${copy}.json`, "utf8")) as { files: { how: string } }).files.how).toBe("copied");
    } finally {
      links.refuse = false;
    }
    await harbor.store.close();
  });

  it("is still a database copy when its files can't be kept: logged, nothing thrown", async () => {
    const harbor = await boardWithImages(1);
    const warnings: string[] = [];
    const spy = vi.spyOn(console, "warn").mockImplementation((message: unknown) => {
      warnings.push(String(message));
    });
    // Neither a link nor a copy can be made.
    mkdirSync(harbor.backups, { recursive: true });
    links.refuse = true;
    links.refuseCopy = true;
    try {
      const copy = (await harbor.store.backups.board(harbor.id, "daily")) ?? "";
      expect(copy).toBeTruthy();
      expect(new DatabaseSync(copy, { readOnly: true }).prepare("SELECT title FROM tickets").all().map((row) => row.title)).toEqual(["Relight the lamp"]);
      expect(existsSync(copy.replace(/\.board\.db$/, ".files")), "no half-made folder").toBe(false);
      expect(readdirSync(harbor.backups).filter((name) => name.includes(".partial"))).toEqual([]);
      expect((JSON.parse(readFileSync(`${copy}.json`, "utf8")) as { files: { error?: string } }).files.error).toBeTruthy();
      expect(warnings.join("\n")).toContain("not the board's files");
    } finally {
      links.refuse = false;
      links.refuseCopy = false;
      spy.mockRestore();
    }
    await harbor.store.close();
  });

  it("never holds a card's image record without its bytes, whatever the board does while it is taken", async () => {
    const harbor = await boardWithImages(6);
    const copies: string[] = [];
    // Writes and removes land all through the copies being made.
    const churn = (async () => {
      for (let n = 0; n < 40; n += 1) {
        const made = await harbor.client.attachments.create(harbor.card, image(100 + n), { mime_type: "image/png", original_name: `churn-${String(n)}.png` }, { board: "harbor" });
        if (n % 2 === 0) await harbor.client.attachments.remove(harbor.card, made.id, { board: "harbor" });
      }
    })();
    for (let n = 0; n < 12; n += 1) {
      harbor.day(`2026-04-${String(n + 1).padStart(2, "0")}T10:00:00Z`);
      copies.push((await harbor.store.backups.board(harbor.id, "daily")) ?? "");
    }
    await churn;
    for (const copy of copies) {
      const db = new DatabaseSync(copy, { readOnly: true });
      const paths = db.prepare("SELECT stored_path FROM attachments").all().map((row) => String(row.stored_path));
      db.close();
      const have = new Set(imagesOf(copy.replace(/\.board\.db$/, ".files")));
      expect(
        paths.filter((path) => !have.has(path)),
        `${copy.slice(-40)}: records without bytes`
      ).toEqual([]);
    }
    await harbor.store.close();
  });

  it("holds the board's writes off while it takes the database and the last links, so no record can land beside a file that has just gone", async () => {
    const harbor = await boardWithImages(2);
    const writes: Promise<unknown>[] = [];
    let settled = false;
    let heldOff: boolean | null = null;
    let started = false;
    links.onLink = async (created) => {
      if (!started) {
        // A file arrives after the first pass has listed the folder: the second pass links it.
        started = true;
        await harbor.store.blobs.put(harbor.id, "attachments/late/late.png", image(77));
        return;
      }
      if (created.endsWith("late.png")) {
        writes.push(harbor.client.tickets.create({ board: "harbor", title: "Written during the copy" }).finally(() => {
          settled = true;
        }));
        await new Promise((resolve) => setTimeout(resolve, 300));
        heldOff = !settled;
      }
    };
    try {
      const copy = (await harbor.store.backups.board(harbor.id, "daily")) ?? "";
      expect(imagesOf(copy.replace(/\.board\.db$/, ".files")), "the late file is in the copy").toContain("late/late.png");
    } finally {
      links.onLink = null;
    }
    expect(heldOff, "a write started during the second pass waited for the copy").toBe(true);
    await Promise.all(writes);
    await harbor.store.close();
  });
});
