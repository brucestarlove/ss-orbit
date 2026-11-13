/**
 * Point-in-time copies of the data folder, under `backups/`: SQLite's
 * `VACUUM INTO` writes a whole, consistent copy of a database while it stays
 * in use. Each copy is written under a temporary name and renamed when done,
 * with a small manifest beside it, and only the newest copies are kept.
 *
 *   backups/boards/<board id>/<time>-<reason>-<slug>.board.db
 *   backups/boards/<board id>/<time>-<reason>-<slug>.files/   attachments/ and artifacts/
 *   backups/registry/<time>-<reason>.registry.db
 *
 * A board's files are hard-linked into the copy's folder (a copy of the bytes
 * where a link is refused). Blob writes never change a file in place (each is
 * a new file renamed over the old name, and a remove unlinks), so a link keeps
 * the bytes it saw while the board moves on, and a file that never changes
 * costs no more disk across all its copies.
 *
 * The core writes a file's bytes before the record that names them and
 * removes them after the record is gone. A copy keeps that order by holding
 * SQLite's write lock (taken here with BEGIN IMMEDIATE, so another process is
 * held off too) while it copies the database and takes the last links:
 * - a record in the copy was committed before the lock, so its bytes were
 *   written before the lock and are linked inside it, unless they were
 *   removed, which only happens after the record is gone from the copy;
 * - a remove whose record is still there when the lock is taken can't commit
 *   its record until the lock is let go, so its bytes are still there to link.
 * The bulk of the linking (or copying) happens before the lock, and only what
 * changed since is looked at inside it. An extra file in a copy, one whose
 * record isn't there, is harmless.
 */

import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { copyFile, link, lstat, mkdir, readdir, rm, utimes } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Id } from "../../core/model.ts";
import type { Backups } from "../../store/types.ts";
import { Connection, untilFree } from "./database.ts";

export interface BackupOptions {
  dataDir: string;
  /** Copies kept per board, and for the registry. */
  retention: number;
  busyMs: number;
  now: () => Date;
  /** The board's database and slug, or null for a board this Orbit doesn't have. */
  board: (id: Id) => { dbPath: string; slug: string; name: string } | null;
  /** Told when a copy's files couldn't be kept (its database copy stands); the console by default. */
  warn?: (message: string) => void;
}

/** A name part made of letters, digits, `.`, `_` and `-` only. */
function segment(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "unknown";
}

/** The trees a board keeps beside its database. */
const FILE_TREES = ["attachments", "artifacts"];

const gone = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
};

/** What a files folder holds, for the manifest. */
export interface FilesTally {
  count: number;
  bytes: number;
  how: "linked" | "copied" | "mixed" | "none";
}

/** A file written by a blob put that hasn't been renamed into place yet. */
const inFlight = (name: string): boolean => name.startsWith(".") && name.endsWith(".partial");

async function walk(folder: string, visit: (file: string, relative: string) => Promise<void>, relative = ""): Promise<void> {
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (gone(error)) return;
    throw error;
  }
  for (const entry of entries) {
    const next = relative ? `${relative}/${entry.name}` : entry.name;
    // A symlink is never followed: a board's folder is Orbit's, but a copy must not reach outside it.
    if (entry.isDirectory()) await walk(join(folder, entry.name), visit, next);
    else if (entry.isFile() && !inFlight(entry.name)) await visit(join(folder, entry.name), next);
  }
}

/**
 * Makes `target` hold every file of `source`'s trees: linked, else copied.
 * Safe to run again: a file already there (the same inode, or a copy with the
 * same size and time) is left alone, a changed one is put in again, one that
 * has since left `source` stays (an extra file is harmless).
 */
async function syncFiles(source: string, target: string): Promise<void> {
  await mkdir(target, { recursive: true });
  for (const tree of FILE_TREES) {
    await walk(join(source, tree), async (file, relative) => {
      const destination = join(target, tree, ...relative.split("/"));
      let from;
      try {
        from = await lstat(file);
      } catch (error) {
        if (gone(error)) return;
        throw error;
      }
      const have = await lstat(destination).catch(() => null);
      if (have && ((have.ino === from.ino && have.dev === from.dev) || (have.nlink === 1 && have.size === from.size && Math.floor(have.mtimeMs) === Math.floor(from.mtimeMs)))) return;
      await mkdir(dirname(destination), { recursive: true });
      await rm(destination, { force: true });
      try {
        await link(file, destination);
      } catch (error) {
        if (gone(error)) return;
        // Another device, no permission, a file system without links: keep the bytes by copying.
        try {
          await copyFile(file, destination);
          await utimes(destination, from.atime, from.mtime);
        } catch (copyError) {
          await rm(destination, { force: true });
          if (gone(copyError)) return;
          throw copyError;
        }
      }
    });
  }
}

/** Counts a files folder: files, bytes, and whether they are links or copies. */
async function tallyFiles(target: string): Promise<FilesTally> {
  let count = 0;
  let bytes = 0;
  let linked = 0;
  for (const tree of FILE_TREES) {
    await walk(join(target, tree), async (file) => {
      const found = await lstat(file);
      count += 1;
      bytes += found.size;
      if (found.nlink > 1) linked += 1;
    });
  }
  return { count, bytes, how: count === 0 ? "none" : linked === count ? "linked" : linked === 0 ? "copied" : "mixed" };
}

export function createSqliteBackups(options: BackupOptions): Backups {
  const root = join(options.dataDir, "backups");
  const warn = options.warn ?? ((message: string) => { console.warn(message); });

  /**
   * Holds SQLite's write lock on `source` (every writer, in this process or
   * another, waits for it) until the returned function lets go. Taking it
   * changes nothing: it is rolled back.
   */
  async function holdWrites(source: string): Promise<() => void> {
    const conn = new Connection(source);
    try {
      await untilFree(() => { conn.exec("BEGIN IMMEDIATE"); }, Date.now() + options.busyMs);
    } catch (error) {
      conn.close();
      throw error;
    }
    return () => {
      conn.rollback();
      conn.close();
    };
  }

  /** `filesFrom`: a board's folder, whose attachments and artifacts go beside the database copy. */
  async function copy(source: string, filesFrom: string | null, dir: string, name: string, suffix: string, manifest: Record<string, unknown>, oncePerDay: boolean): Promise<string | null> {
    const when = options.now().toISOString();
    if (oncePerDay && existsSync(dir) && readdirSync(dir).some((file) => file.startsWith(`${when.slice(0, 10)}T`) && file.endsWith(suffix))) return null;
    mkdirSync(dir, { recursive: true });
    const base = `${when.replace(/[:.]/g, "-")}-${name}`;
    const target = join(dir, `${base}${suffix}`);
    const partial = `${target}.partial`;
    const filesTarget = join(dir, `${base}.files`);
    const filesPartial = `${filesTarget}.partial`;
    rmSync(partial, { force: true });
    rmSync(filesPartial, { recursive: true, force: true });

    // Most of the linking (or copying) first, with the board still writing.
    const problem: { error: Error | null } = { error: null };
    if (filesFrom !== null) await syncFiles(filesFrom, filesPartial).catch((error: unknown) => { problem.error = error instanceof Error ? error : new Error(String(error)); });

    // Then the database and what changed since, with writes held off.
    try {
      const release = filesFrom !== null && problem.error === null ? await holdWrites(source) : null;
      try {
        const conn = new Connection(source);
        try {
          await untilFree(() => conn.run("VACUUM INTO ?", [partial]), Date.now() + options.busyMs);
        } finally {
          conn.close();
        }
        if (filesFrom !== null && problem.error === null) await syncFiles(filesFrom, filesPartial).catch((error: unknown) => { problem.error = error instanceof Error ? error : new Error(String(error)); });
      } finally {
        release?.();
      }
    } catch (error) {
      rmSync(filesPartial, { recursive: true, force: true });
      throw error;
    }
    renameSync(partial, target);

    const record: Record<string, unknown> = { ...manifest, created_at: when };
    if (filesFrom !== null) {
      try {
        if (problem.error !== null) throw problem.error;
        const tally = await tallyFiles(filesPartial);
        renameSync(filesPartial, filesTarget);
        record.files = tally;
      } catch (error) {
        problem.error = error instanceof Error ? error : new Error(String(error));
      }
      if (problem.error !== null) {
        rmSync(filesPartial, { recursive: true, force: true });
        const reason = problem.error.message;
        warn(`[orbit] Backup ${base}${suffix} has its database but not the board's files: ${reason}`);
        record.files = { error: "The board's files could not be kept in this copy; see Orbit's log." };
      }
    }
    writeFileSync(`${target}.json`, `${JSON.stringify(record, null, 2)}\n`);
    prune(dir, suffix);
    return target;
  }

  function prune(dir: string, suffix: string): void {
    const copies = readdirSync(dir).filter((file) => file.endsWith(suffix)).sort().reverse();
    for (const stale of copies.slice(options.retention)) {
      rmSync(join(dir, stale), { force: true });
      rmSync(join(dir, `${stale}.json`), { force: true });
      rmSync(join(dir, `${stale.slice(0, -suffix.length)}.files`), { recursive: true, force: true });
    }
  }

  return {
    async board(id, reason, opts = {}) {
      const board = options.board(id);
      if (board === null) return null;
      const manifest = { kind: "board", reason, board_id: id, slug: board.slug, name: board.name };
      return copy(board.dbPath, dirname(board.dbPath), join(root, "boards", segment(id)), `${segment(reason)}-${segment(board.slug)}`, ".board.db", manifest, opts.oncePerDay === true);
    },
    async directory(reason, opts = {}) {
      return copy(join(options.dataDir, "registry.db"), null, join(root, "registry"), segment(reason), ".registry.db", { kind: "registry", reason }, opts.oncePerDay === true);
    }
  };
}
