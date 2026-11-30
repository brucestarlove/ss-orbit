/**
 * The SQLite adapter: Orbit's storage port on `node:sqlite`, over a data
 * folder.
 *
 *   registry.db                        the list of boards and the settings
 *   boards/<folder>/board.db           one board's records
 *   boards/<folder>/attachments/...    its images (the blob store)
 *   boards/<folder>/artifacts/...      its markdown
 *   backups/                           copies (VACUUM INTO), with each board's files linked beside them
 *
 * The schema is ./schema.ts. A folder whose files lack v2's version (Orbit
 * 1.x, or 2.0 before its rebuild) is refused untouched, with
 * `data_needs_migration`. Several stores, in one process or several, can open
 * one folder at once: SQLite's locks keep their writes one at a time, and
 * each hears the others' changes.
 */

import { existsSync, mkdirSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { OrbitError, isOrbitError } from "../../core/errors.ts";
import type { Board, CrossBoardRelation, Id, RegisteredBoard } from "../../core/model.ts";
import type { Backups, BlobStore, BoardDirectory, BoardStore, OrbitStore, Settings } from "../../store/types.ts";
import { createSqliteBackups } from "./backups.ts";
import { createSqliteBlobStore } from "./blobs.ts";
import { BoardFiles } from "./board.ts";
import type { BoardHost, Follow } from "./board.ts";
import { checkFile, Connection, createFile, untilFree } from "./database.ts";
import { Lock } from "./lock.ts";
import type { Row } from "./database.ts";
import { CROSS, toRecord } from "./records.ts";
import { BOARD_SCHEMA, REGISTRY_SCHEMA } from "./schema.ts";

export interface SqliteStoreOptions {
  /** The data folder. Made when missing. */
  dataDir: string;
  /** How long a write waits for a lock another process holds, in ms, before refusing with `storage_busy`. Default 5000. */
  busyTimeoutMs?: number;
  /**
   * This store is the only writer of the folder (a host that serves it from one process): watchers
   * hear its own writes as each commits, and nothing polls for another process's. Default false.
   */
  soleWriter?: boolean;
  /** Copies kept per board and for the registry. Default 30. */
  backupRetention?: number;
  /** The clock backups are named by and counted against (once per day, UTC). Records never read it. */
  now?: () => Date;
}

/** An OrbitStore over a data folder, with the blob store for the same folder. */
export interface SqliteStore extends OrbitStore {
  readonly backups: Backups;
  /** The bytes beside each board's database. */
  readonly blobs: BlobStore;
}

const LISTING = "id, slug, name, folder, repo_url, default_branch, last_active_at, created_at, updated_at";
const REGISTRY = {
  list: `SELECT ${LISTING} FROM boards ORDER BY name, seq`,
  get: `SELECT ${LISTING} FROM boards WHERE id = ?`,
  bySlug: `SELECT ${LISTING} FROM boards WHERE slug = ?`,
  latest: `SELECT ${LISTING} FROM boards ORDER BY last_active_at DESC, seq DESC LIMIT 1`,
  slugTaken: "SELECT 1 AS taken FROM boards WHERE slug = ? AND id <> ?",
  folderTaken: "SELECT 1 AS taken FROM boards WHERE folder = ?",
  insert: `INSERT INTO boards (${LISTING}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  touch: "UPDATE boards SET last_active_at = ?, updated_at = ? WHERE id = ?",
  follow: "UPDATE boards SET slug = ?, name = ?, repo_url = ?, default_branch = ?, updated_at = ? WHERE id = ?",
  remove: "DELETE FROM boards WHERE id = ? RETURNING folder",
  setting: "SELECT value FROM settings WHERE key = ?",
  setSetting: "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value"
} as const;

const TABLE_OF = { state: "states", ticket: "tickets", entry: "board_entries", relation: "relations" } as const;

/** A board's folder name, from the slug it was made with: letters, digits, `.`, `_` and `-`. */
function folderName(slug: string): string {
  const name = slug.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "").slice(0, 80);
  return name || "board";
}

/**
 * Opens a store over `dataDir`, making the folder and its registry when
 * they're missing. Rejects with `data_needs_migration` for a folder of older
 * data, which it leaves as it was.
 */
export function openSqliteStore(options: SqliteStoreOptions): Promise<SqliteStore> {
  return new Promise((resolve) => {
    resolve(open(options));
  });
}

function open(options: SqliteStoreOptions): SqliteStore {
  const { dataDir } = options;
  const busyMs = options.busyTimeoutMs ?? 5000;
  const registryPath = join(dataDir, "registry.db");
  const boardsDir = join(dataDir, "boards");
  // Checked before anything is made, so a folder of older data is left exactly as it was.
  if (!checkFile(registryPath)) {
    mkdirSync(dataDir, { recursive: true });
    createFile(registryPath, REGISTRY_SCHEMA);
    checkFile(registryPath);
  }
  mkdirSync(boardsDir, { recursive: true });

  const regWriter = new Connection(registryPath);
  const regReader = new Connection(registryPath, { queryOnly: true });
  const registryLock = new Lock();
  /** Each board's folder, once seen; kept after a board is removed, so its blobs can still be removed. */
  const folders = new Map<Id, string>();
  const opened = new Map<Id, Promise<BoardFiles>>();
  let closed = false;

  const deadline = (): number => Date.now() + busyMs;
  const live = (): void => {
    if (closed) throw new OrbitError("storage_failed", { message: "This store is closed." });
  };

  const listing = (row: Row): RegisteredBoard => {
    const folder = String(row.folder);
    folders.set(String(row.id), folder);
    return {
      id: String(row.id),
      slug: String(row.slug),
      name: String(row.name),
      db_path: join(boardsDir, folder, "board.db"),
      repo_url: String(row.repo_url),
      default_branch: String(row.default_branch),
      last_active_at: row.last_active_at === null ? null : String(row.last_active_at),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at)
    };
  };
  const find = (sql: string, key: string): RegisteredBoard | null => {
    live();
    const row = regReader.get(sql, [key]);
    return row ? listing(row) : null;
  };
  const listed = (): RegisteredBoard[] => {
    live();
    return regReader.all(REGISTRY.list).map(listing);
  };
  /** A registry write on its own, in turn with the others. */
  const registryWrite = <T>(attempt: () => T): Promise<T> => registryLock.run(() => untilFree(attempt, deadline()));

  const host: BoardHost = {
    busyMs,
    soleWriter: options.soleWriter ?? false,
    slugTaken: (slug, exceptId) => regReader.get(REGISTRY.slugTaken, [slug, exceptId]) !== undefined,
    async follow(board: Board): Promise<Follow> {
      const release = await registryLock.acquire();
      try {
        await untilFree(() => {
          regWriter.exec("BEGIN IMMEDIATE");
        }, deadline());
        try {
          regWriter.run(REGISTRY.follow, [board.slug, board.name, board.repo_url, board.default_branch, board.updated_at, board.id]);
        } catch (error) {
          regWriter.rollback();
          throw error;
        }
      } catch (error) {
        release();
        throw error;
      }
      return {
        commit() {
          try {
            regWriter.exec("COMMIT");
          } finally {
            release();
          }
        },
        rollback() {
          regWriter.rollback();
          release();
        }
      };
    }
  };

  /** The board's open files: opened once per store, and again after the board was made anew. */
  async function filesOf(entry: RegisteredBoard): Promise<BoardFiles> {
    const pending = opened.get(entry.id);
    if (pending) {
      const files = await pending.catch(() => null);
      if (files?.isLive()) return files;
      if (opened.get(entry.id) === pending) opened.delete(entry.id);
    }
    const opening = BoardFiles.open(host, entry.id, entry.db_path, entry.slug);
    opened.set(entry.id, opening);
    try {
      return await opening;
    } catch (error) {
      if (opened.get(entry.id) === opening) opened.delete(entry.id);
      throw error;
    }
  }

  const boardStores = new WeakMap<BoardFiles, BoardStore>();
  const storeOf = (files: BoardFiles): BoardStore => {
    let store = boardStores.get(files);
    if (!store) {
      store = files.store();
      boardStores.set(files, store);
    }
    return store;
  };

  /** A folder no board uses and nothing is in. */
  function freeFolder(slug: string): string {
    const base = folderName(slug);
    for (let n = 1; ; n += 1) {
      const name = n === 1 ? base : `${base}-${String(n)}`;
      if (regWriter.get(REGISTRY.folderTaken, [name])) continue;
      const path = join(boardsDir, name);
      if (existsSync(path) && readdirSync(path).length > 0) continue;
      return name;
    }
  }

  const boards: BoardDirectory = {
    list: () => Promise.resolve(listed()),
    get: (id) => Promise.resolve(find(REGISTRY.get, id)),
    bySlug: (slug) => Promise.resolve(find(REGISTRY.bySlug, slug)),
    latest() {
      live();
      const row = regReader.get(REGISTRY.latest);
      return Promise.resolve(row ? listing(row) : null);
    },

    create(board, seed) {
      return registryLock.run(async () => {
        live();
        await untilFree(() => {
          regWriter.exec("BEGIN IMMEDIATE");
        }, deadline());
        let folderPath: string | null = null;
        let files: BoardFiles | null = null;
        try {
          if (regWriter.get(REGISTRY.get, [board.id])) throw new OrbitError("duplicate_id");
          if (regWriter.get(REGISTRY.bySlug, [board.slug])) throw new OrbitError("board_slug_taken");
          const folder = freeFolder(board.slug);
          folderPath = join(boardsDir, folder);
          mkdirSync(folderPath, { recursive: true });
          const dbPath = join(folderPath, "board.db");
          createFile(dbPath, BOARD_SCHEMA);
          files = await BoardFiles.open(host, board.id, dbPath, board.slug);
          const made = await files.seed(board, seed);
          regWriter.run(REGISTRY.insert, [made.id, made.slug, made.name, folder, made.repo_url, made.default_branch, board.created_at, made.created_at, made.updated_at]);
          regWriter.exec("COMMIT");
          opened.set(board.id, Promise.resolve(files));
          const entry = regReader.get(REGISTRY.get, [board.id]);
          if (!entry) throw new OrbitError("storage_failed");
          return listing(entry);
        } catch (error) {
          regWriter.rollback();
          files?.markRemoved();
          if (folderPath) rmSync(folderPath, { recursive: true, force: true });
          throw error;
        }
      });
    },

    async touch(id, at) {
      live();
      const { changes } = await registryWrite(() => regWriter.run(REGISTRY.touch, [at, at, id]));
      if (changes === 0) throw new OrbitError("board_not_found");
    },

    async remove(id, options = {}) {
      live();
      const entry = find(REGISTRY.get, id);
      if (!entry) throw new OrbitError("board_not_found");
      const files = await opened.get(id)?.catch(() => null);
      const unlist = async (): Promise<{ removed: string[] }> => {
        const removed: string[] = [];
        if (!options.keepData) {
          // The files go before the board leaves the list: a delete stopped by a
          // file another program holds leaves the board listed, to be deleted again.
          // This store lets go of them first, since an open handle keeps a file on Windows.
          files?.markRemoved();
          opened.delete(id);
          try {
            for (const suffix of ["", "-wal", "-shm", "-journal"]) {
              const path = `${entry.db_path}${suffix}`;
              if (!existsSync(path)) continue;
              rmSync(path, REMOVE_FILE);
              removed.push(path);
            }
          } catch (error) {
            throw filesBusy(error, entry.slug);
          }
        }
        const row = await registryWrite(() => regWriter.get(REGISTRY.remove, [id]));
        if (!row) throw new OrbitError("board_not_found");
        if (options.keepData) {
          files?.markRemoved();
          opened.delete(id);
          return { removed };
        }
        try {
          rmdirSync(join(boardsDir, String(row.folder)));
        } catch {
          // Its images and markdown are still there: the blob store's to remove.
        }
        return { removed };
      };
      return files ? files.exclusive(unlist) : unlist();
    }
  };

  const settings: Settings = {
    get(key) {
      live();
      const row = regReader.get(REGISTRY.setting, [key]);
      return Promise.resolve(row ? String(row.value) : null);
    },
    async set(key, value) {
      live();
      await registryWrite(() => regWriter.run(REGISTRY.setSetting, [key, value]));
    }
  };

  /** A board's folder: what this store has seen, else the registry's; null for a board it never had. */
  const folderOf = (boardId: Id): string | null => {
    if (!folders.has(boardId)) find(REGISTRY.get, boardId);
    const folder = folders.get(boardId);
    return folder === undefined ? null : join(boardsDir, folder);
  };

  return {
    boards,
    settings,
    blobs: createSqliteBlobStore(folderOf),
    backups: createSqliteBackups({
      dataDir,
      retention: options.backupRetention ?? 30,
      busyMs,
      now: options.now ?? (() => new Date()),
      board(id) {
        const entry = find(REGISTRY.get, id);
        return entry ? { dbPath: entry.db_path, slug: entry.slug, name: entry.name } : null;
      }
    }),

    async board(id) {
      live();
      const pending = opened.get(id);
      const known = pending ? await pending.catch(() => null) : null;
      if (known?.isLive()) return storeOf(known);
      const entry = find(REGISTRY.get, id);
      if (!entry) throw new OrbitError("board_not_found");
      return storeOf(await filesOf(entry));
    },

    async locate(kind, id, hint) {
      live();
      const order = listed().sort((a, b) => Number(b.id === hint) - Number(a.id === hint));
      for (const entry of order) {
        const files = await filesOf(entry);
        if (files.query(`SELECT 1 AS here FROM ${TABLE_OF[kind]} WHERE id = ? LIMIT 1`, [id]).length > 0) return entry;
      }
      return null;
    },

    async relationsInto(boardId) {
      live();
      const found: { board_id: Id; relation: CrossBoardRelation }[] = [];
      for (const entry of listed()) {
        // A board whose file is gone (or won't open) links to nothing, as cross-board reads treat it: one such board never stops every other card's drawer.
        const files = await filesOf(entry).catch((error: unknown) => {
          if (isOrbitError(error)) return null;
          throw error;
        });
        if (!files) continue;
        for (const row of files.query(`${CROSS.select} WHERE target_board_id = ? ORDER BY created_at, seq`, [boardId])) {
          found.push({ board_id: entry.id, relation: toRecord(CROSS, row, entry.id) });
        }
      }
      return found;
    },

    async close() {
      if (closed) return;
      closed = true;
      for (const pending of opened.values()) {
        const files = await pending.catch(() => null);
        await files?.close();
      }
      opened.clear();
      await registryLock.run(() => {
        regWriter.close();
        regReader.close();
        return Promise.resolve();
      });
    }
  };
}

/** Windows refuses to remove a file another program has open, often only for a moment. */
const REMOVE_FILE = process.platform === "win32" ? { force: true, maxRetries: 10, retryDelay: 100 } : { force: true };

/** A file another program holds becomes `board_files_busy`, which says what to do; anything else is a storage fault. */
function filesBusy(error: unknown, slug: string): OrbitError {
  const code = (error as { code?: unknown } | null)?.code;
  if (code !== "EBUSY" && code !== "EPERM" && code !== "ENOTEMPTY") return new OrbitError("storage_failed", { cause: error });
  return new OrbitError("board_files_busy", {
    message: `Orbit couldn't remove the files of board "${slug}": another program has them open. On Windows that is usually an Orbit server, an MCP helper, an AI app, an editor or a terminal. Close it, then delete the board again from Settings.`,
    cause: error
  });
}
