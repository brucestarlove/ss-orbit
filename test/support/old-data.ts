// Data folders and exports the real old builds made, for the tests that bring
// them over: test/fixtures/old-data/<build>/ (README.md there says how they
// were made). The files name the folder they were made in as
// /srv/old-orbit/<build>; placeOldOrbit() copies them into a scratch folder
// and rewrites that prefix to the copy's own place, as if the old build had
// run there.

import { copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type OldBuild = "1.0.7" | "1.4.1" | "2.0";

export const FIXTURES = resolve(import.meta.dirname, "..", "fixtures", "old-data");

export interface PlacedOrbit {
  root: string;
  /** The old build's DATA_DIR. */
  data: string;
  /** Its own exports of each board: harbor with and without images, side without. */
  exports: { harborImages: string; harbor: string; side: string };
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]));
}

/**
 * Rewrites each `from` to its `to`, in order, in every text column of every table but the search
 * index's. With `crashed`, the rewrite is left in the database's WAL, as an
 * old server that stopped without a checkpoint leaves it: the file is copied
 * with its -wal and -shm while the connection is open, and the copy kept.
 */
function relocateDatabase(path: string, moves: [string, string][], crashed: boolean): void {
  const db = new DatabaseSync(path);
  let open = true;
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE '%VIRTUAL%' AND name NOT LIKE '%_fts_%'").all();
    for (const { name } of tables) {
      for (const { name: column } of db.prepare(`PRAGMA table_info("${String(name)}")`).all()) {
        for (const [from, to] of moves) db.prepare(`UPDATE "${String(name)}" SET "${String(column)}" = replace("${String(column)}", ?, ?) WHERE typeof("${String(column)}") = 'text' AND instr("${String(column)}", ?) > 0`).run(from, to, from);
      }
    }
    if (crashed) {
      for (const suffix of ["", "-wal", "-shm"]) copyFileSync(path + suffix, `${path}.crash${suffix}`);
      db.close();
      open = false;
      for (const suffix of ["", "-wal", "-shm"]) renameSync(`${path}.crash${suffix}`, path + suffix);
    } else {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    }
  } finally {
    if (open) db.close();
  }
}

/**
 * The old build's folder and exports, copied to `root` as if made there.
 * With `crashed`, each database's last change is still in its WAL. With
 * `data`, the old build's data folder is there instead of `<root>/data`
 * (an old Orbit's default, `~/.orbit`, in a scratch HOME).
 */
export function placeOldOrbit(build: OldBuild, root: string, options: { crashed?: boolean; data?: string } = {}): PlacedOrbit {
  const from = `/srv/old-orbit/${build}`;
  const data = options.data ?? join(root, "data");
  cpSync(join(FIXTURES, build), root, { recursive: true });
  if (options.data) {
    mkdirSync(dirname(data), { recursive: true });
    renameSync(join(root, "data"), data);
  }
  const moves: [string, string][] = [[`${from}/data`, data], [from, root]];
  for (const path of [...files(root), ...(options.data ? files(data) : [])]) {
    if (path.endsWith(".db")) relocateDatabase(path, moves, options.crashed === true);
    else if (path.endsWith(".json")) writeFileSync(path, moves.reduce((text, [a, b]) => text.replaceAll(a, b), readFileSync(path, "utf8")));
  }
  return {
    root,
    data,
    exports: { harborImages: join(root, "exports", "harbor.export-images.json"), harbor: join(root, "exports", "harbor.export.json"), side: join(root, "exports", "side.export.json") }
  };
}

/** Every file under `dir` with its bytes and modification time, by its path inside `dir`. */
export function folderState(dir: string): Record<string, { bytes: string; mtimeMs: number }> {
  const state: Record<string, { bytes: string; mtimeMs: number }> = {};
  for (const path of files(dir)) {
    state[path.slice(dir.length + 1)] = { bytes: readFileSync(path).toString("base64"), mtimeMs: statSync(path).mtimeMs };
  }
  return state;
}
