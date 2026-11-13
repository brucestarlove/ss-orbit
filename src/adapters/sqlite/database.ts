/**
 * Connections to Orbit's SQLite files, and the rules every statement runs
 * under: SQLite never waits on the server's thread (busy_timeout 0, retried
 * here on a timer), a database's own error never reaches an answer (each is
 * mapped to the port's codes), and a file without v2's version is never
 * opened for writing.
 */

import { randomUUID } from "node:crypto";
import { closeSync, linkSync, openSync, readSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue, SQLOutputValue, StatementSync } from "node:sqlite";
import { isOrbitError, OrbitError } from "../../core/errors.ts";
import type { ErrorCode } from "../../core/errors.ts";
import { APPLICATION_ID, SCHEMA_VERSION } from "./schema.ts";

export type Row = Record<string, SQLOutputValue>;
export type Params = readonly SQLInputValue[];

/**
 * The port's code for each UNIQUE constraint in the schema, as SQLite names
 * it ("UNIQUE constraint failed: states.name"). A repeated record id is
 * `duplicate_id` everywhere.
 */
const UNIQUE_CODES: Record<string, ErrorCode> = {
  "boards.slug": "board_slug_taken",
  "states.name": "state_name_taken",
  "labels.name": "label_name_taken",
  "tickets.number": "ticket_number_taken",
  "relations.source_ticket_id, relations.target_ticket_id, relations.type": "relation_exists",
  "cross_board_relations.source_ticket_id, cross_board_relations.target_board_id, cross_board_relations.target_ticket_id, cross_board_relations.type": "relation_exists"
};

/** What a statement's failure means, where the schema alone can't say (a lane still holding cards). */
export interface Meaning {
  /** The code for a foreign key failure; `invalid_reference` by default. */
  foreignKey?: ErrorCode;
}

const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;
const SQLITE_FULL = 13;
const SQLITE_CONSTRAINT_FOREIGNKEY = 787;
const SQLITE_CONSTRAINT_PRIMARYKEY = 1555;
const SQLITE_CONSTRAINT_UNIQUE = 2067;

/** SQLite's code from its message, for a Node whose errors don't carry `errcode`. */
function codeFromMessage(error: unknown): number | undefined {
  const message = error instanceof Error ? error.message : "";
  if (/database (table )?is locked|database is busy/.test(message)) return SQLITE_BUSY;
  if (message.includes("database or disk is full")) return SQLITE_FULL;
  if (message.includes("FOREIGN KEY constraint failed")) return SQLITE_CONSTRAINT_FOREIGNKEY;
  if (message.startsWith("UNIQUE constraint failed")) return SQLITE_CONSTRAINT_UNIQUE;
  return undefined;
}

/** An OrbitError for anything a statement throws, the original kept as its cause. */
export function storageError(error: unknown, meaning: Meaning = {}): OrbitError {
  if (isOrbitError(error)) return error;
  const code = (error as { errcode?: unknown } | null)?.errcode ?? codeFromMessage(error);
  if (typeof code !== "number") return new OrbitError("storage_failed", { cause: error });
  const primary = code & 0xff;
  if (primary === SQLITE_BUSY || primary === SQLITE_LOCKED) return new OrbitError("storage_busy", { cause: error });
  if (primary === SQLITE_FULL) return new OrbitError("storage_full", { cause: error });
  if (code === SQLITE_CONSTRAINT_FOREIGNKEY) return new OrbitError(meaning.foreignKey ?? "invalid_reference", { cause: error });
  if (code === SQLITE_CONSTRAINT_UNIQUE || code === SQLITE_CONSTRAINT_PRIMARYKEY) {
    const columns = (error as Error).message.replace(/^UNIQUE constraint failed: /, "");
    const known = UNIQUE_CODES[columns] ?? (/^\w+\.id$/.test(columns) ? "duplicate_id" : undefined);
    if (known) return new OrbitError(known, { cause: error });
  }
  return new OrbitError("storage_failed", { cause: error });
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs `attempt` until it isn't refused as busy, waiting on a timer between
 * tries (1 ms, doubling to 50 ms), so the thread stays free for everything
 * else. After `deadline` (a Date.now() value) the refusal stands: `storage_busy`.
 */
export async function untilFree<T>(attempt: () => T, deadline: number): Promise<T> {
  let delay = 1;
  for (;;) {
    try {
      return attempt();
    } catch (error) {
      const mapped = storageError(error);
      if (mapped.code !== "storage_busy" || Date.now() + delay > deadline) throw mapped;
      await sleep(delay);
      delay = Math.min(delay * 2, 50);
    }
  }
}

/** One connection to one file, with each statement prepared once. */
export class Connection {
  readonly path: string;
  private readonly db: DatabaseSync;
  private readonly prepared = new Map<string, StatementSync>();
  private closed = false;

  constructor(path: string, options: { queryOnly?: boolean } = {}) {
    this.path = path;
    try {
      this.db = new DatabaseSync(path);
    } catch (error) {
      throw storageError(error);
    }
    try {
      this.db.exec(`PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 0; PRAGMA synchronous = NORMAL;${options.queryOnly ? " PRAGMA query_only = ON;" : ""}`);
    } catch (error) {
      this.db.close();
      throw storageError(error);
    }
  }

  exec(sql: string): void {
    try {
      this.db.exec(sql);
    } catch (error) {
      throw storageError(error);
    }
  }

  private statement(sql: string): StatementSync {
    let statement = this.prepared.get(sql);
    if (!statement) {
      statement = this.db.prepare(sql);
      this.prepared.set(sql, statement);
    }
    return statement;
  }

  run(sql: string, params: Params = [], meaning?: Meaning): { changes: number; lastInsertRowid: number } {
    try {
      const result = this.statement(sql).run(...params);
      return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
    } catch (error) {
      throw storageError(error, meaning);
    }
  }

  get(sql: string, params: Params = [], meaning?: Meaning): Row | undefined {
    try {
      return this.statement(sql).get(...params);
    } catch (error) {
      throw storageError(error, meaning);
    }
  }

  all(sql: string, params: Params = []): Row[] {
    try {
      return this.statement(sql).all(...params);
    } catch (error) {
      throw storageError(error);
    }
  }

  /**
   * Ends a transaction left open by a failure; quiet if there is none (SQLite
   * may have ended it with the failure). It asks SQLite by trying, which
   * reads the same on every Node.
   */
  rollback(): void {
    if (this.closed) return;
    try {
      this.db.exec("ROLLBACK");
    } catch {
      // No transaction was open.
    }
  }

  /** Ends a read's transaction. */
  finishRead(): void {
    if (this.closed) return;
    try {
      this.db.exec("COMMIT");
    } catch {
      this.rollback();
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.prepared.clear();
    this.db.close();
  }
}

// The files themselves

/** The header fields that say whose file it is (SQLite's file format: offsets 60 and 68, big-endian). */
function readHeader(path: string): { sqlite: boolean; userVersion: number; applicationId: number } | null {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new OrbitError("storage_failed", { cause: error });
  }
  try {
    const header = Buffer.alloc(100);
    const length = readSync(fd, header, 0, 100, 0);
    const sqlite = length === 100 && header.toString("latin1", 0, 16) === "SQLite format 3\0";
    return { sqlite, userVersion: sqlite ? header.readInt32BE(60) : 0, applicationId: sqlite ? header.readInt32BE(68) : 0 };
  } finally {
    closeSync(fd);
  }
}

const OLDER_DATA = "This data folder holds boards from an older Orbit (1.x, or 2.0 before its rebuild), which this Orbit doesn't open. Nothing in it was changed. Keep it as it is: ";

/**
 * The way out for a folder of older data. The older Orbit's own default,
 * ~/.orbit (os.homedir() reads HOME, as Orbit does), takes the short form,
 * which reads it into this Orbit's default folder.
 */
function migrationNeeded(path: string): string {
  const older = join(homedir(), ".orbit");
  if (resolve(path).startsWith(older + sep)) return `${OLDER_DATA}with DATA_DIR unset, \`orbit migrate\` brings its boards into ~/.starscape/orbit, the folder this Orbit uses, and orbit run then opens them.`;
  return `${OLDER_DATA}\`orbit migrate <this folder> --to <a new folder>\` brings its boards into a new folder, and DATA_DIR then points there.`;
}

const NEWER_ORBIT = "This data folder was written by a newer Orbit. Nothing in it was changed. Update Orbit to open it.";

/**
 * Whether the file at `path` is one this build may open: true when it is v2's
 * at this schema version, false when there is no file. Anything else is
 * refused without being opened, so its bytes stay as they are: a file of 1.x
 * or the first 2.0 (no version) with `data_needs_migration`, a newer
 * schema's with `data_from_newer_orbit`.
 */
export function checkFile(path: string): boolean {
  const header = readHeader(path);
  if (header === null) return false;
  if (!header.sqlite) throw new OrbitError("storage_failed", { message: `${basename(path)} in this data folder isn't a database.` });
  if (header.applicationId !== APPLICATION_ID || header.userVersion < 1) throw new OrbitError("data_needs_migration", { message: migrationNeeded(path) });
  if (header.userVersion > SCHEMA_VERSION) throw new OrbitError("data_from_newer_orbit", { message: NEWER_ORBIT });
  // v2 has one schema version so far; a later one upgrades older v2 files here instead.
  if (header.userVersion < SCHEMA_VERSION) throw new OrbitError("data_needs_migration", { message: migrationNeeded(path) });
  return true;
}

/**
 * Makes a database at `path` with `schema`, all at once: it is built under a
 * temporary name and linked into place, so no other process ever sees a file
 * without its version, and when two make the same file at once one wins and
 * the other's attempt is discarded. True when this call made it.
 */
export function createFile(path: string, schema: string): boolean {
  const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}.creating`);
  try {
    const db = new DatabaseSync(temporary);
    try {
      db.exec(`PRAGMA application_id = ${String(APPLICATION_ID)}; PRAGMA user_version = ${String(SCHEMA_VERSION)}; PRAGMA journal_mode = WAL;`);
      db.exec(`BEGIN; ${schema} COMMIT;`);
    } finally {
      db.close();
    }
    try {
      linkSync(temporary, path);
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") return false;
      if (code !== "EPERM" && code !== "ENOTSUP" && code !== "EXDEV") throw error;
      // A file system without hard links: a rename, checked first.
      if (readHeader(path) !== null) return false;
      renameSync(temporary, path);
      return true;
    }
  } catch (error) {
    throw storageError(error);
  } finally {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${temporary}${suffix}`, { force: true });
  }
}
