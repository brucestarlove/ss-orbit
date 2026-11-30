/**
 * One board's database, as one store opens it: the BoardStore of the port.
 *
 * - Writes go one at a time through an in-process queue, and between
 *   processes through SQLite's write lock (`BEGIN IMMEDIATE`), taken with
 *   busy_timeout 0 and retried on a timer, so a lock held elsewhere never
 *   stops the thread. A body's reads see its own writes; a body that throws
 *   rolls everything back, events and index included.
 * - Reads run on a small pool of connections, each read one transaction, so
 *   it sees one committed state (WAL lets reads and a write run side by side).
 *   Connections open when needed and close after a while idle.
 * - Watchers hear this store's writes as each commits, and other processes'
 *   writes by polling `PRAGMA data_version`, then reading the events appended
 *   after the last one heard.
 */

import { statSync } from "node:fs";
import { OrbitError } from "../../core/errors.ts";
import { changeOf } from "../../core/model.ts";
import type { Board, BoardChange, Id, OrbitEvent } from "../../core/model.ts";
import type { BoardStore, BoardWriter } from "../../store/types.ts";
import { checkFile, Connection, untilFree } from "./database.ts";
import type { Params, Row } from "./database.ts";
import { Lock } from "./lock.ts";
import { BOARD, EVENT, noWait, reader, toRecord, valuesOf, writeLinks, writer } from "./records.ts";
import type { WriteLog } from "./records.ts";
import { SEARCH_INDEX_VERSION, SEARCH_TABLE } from "./schema.ts";

/** How long other processes' writes take to reach a watcher, at most. */
const POLL_MS = 100;
/** Read connections kept open between reads, and how long they stay open unused. */
const IDLE_READERS = 4;
const IDLE_MS = 30_000;

/** The registry's side of a board's write: its listing brought in line, committed with the write. */
export interface Follow {
  commit(): void;
  rollback(): void;
}

/** What a board needs from the store that opened it. */
export interface BoardHost {
  /** How long a write waits for a lock held elsewhere, in ms. */
  readonly busyMs: number;
  /** No other process writes the folder, so watchers need no poll. */
  readonly soleWriter: boolean;
  /** Whether a board other than `exceptId` has the slug. */
  slugTaken(slug: string, exceptId: Id): boolean;
  /** Starts updating the board's listing from its record; refuses a slug another board has. */
  follow(board: Board): Promise<Follow>;
}

/**
 * Which file a path names now (its device and inode), so a board another
 * process deleted, or deleted and made again, is noticed before the next read
 * or write. Times aren't used: where a file system has no birth time, the one
 * reported changes with every checkpoint.
 */
function identity(path: string): string | null {
  const stat = statSync(path, { throwIfNoEntry: false });
  return stat ? `${String(stat.dev)}:${String(stat.ino)}` : null;
}

type Listener = (change: BoardChange) => void;

/**
 * The watchers of one board, and the connection that polls for other
 * processes' writes. A store that is its folder's only writer keeps neither
 * the connection nor the poll: its own commits are all there is to hear.
 */
class Watching {
  readonly listeners = new Set<Listener>();
  private readonly files: BoardFiles;
  private readonly conn: Connection | null;
  private readonly timer: NodeJS.Timeout | null;
  private lastSeq: number;
  private dataVersion = 0;

  constructor(files: BoardFiles, poll: boolean) {
    this.files = files;
    const conn = new Connection(files.dbPath, { queryOnly: true });
    this.lastSeq = Number(conn.get("SELECT coalesce(max(seq), 0) AS seq FROM events")?.seq ?? 0);
    if (!poll) {
      conn.close();
      this.conn = null;
      this.timer = null;
      return;
    }
    this.conn = conn;
    this.dataVersion = this.version(conn);
    this.timer = setInterval(() => {
      this.poll(conn);
    }, POLL_MS);
    this.timer.unref();
  }

  private version(conn: Connection): number {
    return Number(conn.get("PRAGMA data_version")?.data_version ?? 0);
  }

  private poll(conn: Connection): void {
    if (!this.files.isLive()) return;
    try {
      const version = this.version(conn);
      if (version === this.dataVersion) return;
      this.dataVersion = version;
      this.catchUp(conn);
    } catch {
      // Busy or briefly unreadable: the next poll tries again.
    }
  }

  /** This store's write just committed these events: hand them over, or read what came first if another process wrote in between. */
  committed(events: WriteLog["events"], c: Connection): void {
    const first = events[0];
    if (!first) return;
    if (first.seq === this.lastSeq + 1) {
      for (const { seq, event } of events) this.deliver(seq, event);
    } else {
      this.catchUp(c);
    }
  }

  private catchUp(c: Connection): void {
    for (const row of c.all(`SELECT seq, ${EVENT.columns.join(", ")} FROM events WHERE seq > ? ORDER BY seq`, [this.lastSeq])) {
      this.deliver(Number(row.seq), toRecord(EVENT, row, this.files.id));
    }
  }

  private deliver(seq: number, event: OrbitEvent): void {
    if (seq <= this.lastSeq) return;
    this.lastSeq = seq;
    for (const listener of [...this.listeners]) {
      queueMicrotask(() => {
        listener(changeOf(this.files.id, event));
      });
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.conn?.close();
  }
}

/** One board's database files, opened by one store. */
export class BoardFiles {
  readonly id: Id;
  readonly dbPath: string;
  private readonly host: BoardHost;
  private readonly writerConn: Connection;
  private readonly lock = new Lock();
  private readonly idle: Connection[] = [];
  private idleTimer: NodeJS.Timeout | null = null;
  private watching: Watching | null = null;
  private fileIdentity: string | null;
  private removed = false;
  private closed = false;

  private constructor(host: BoardHost, id: Id, dbPath: string) {
    this.host = host;
    this.id = id;
    this.dbPath = dbPath;
    this.fileIdentity = identity(dbPath);
    this.writerConn = new Connection(dbPath);
  }

  /** Opens a board's database: refused untouched unless it is v2's, its index rebuilt once if its shape changed. */
  static async open(host: BoardHost, id: Id, dbPath: string, slug: string): Promise<BoardFiles> {
    // The message names the board and the way out, never the path: agents read it too.
    if (!checkFile(dbPath)) {
      throw new OrbitError("board_file_missing", {
        message: `Board "${slug}" has lost its database file. Restore the newest copy in the data folder's backups folder (the README's "Storage, backup, and moving machines" says how: its database, and the contents of its .files folder beside it), or delete the board in Settings.`
      });
    }
    const files = new BoardFiles(host, id, dbPath);
    try {
      const version = files.writerConn.get("SELECT value FROM meta WHERE key = 'search_index_version'")?.value;
      if (String(version) !== String(SEARCH_INDEX_VERSION)) await files.rebuildIndex();
    } catch (error) {
      files.writerConn.close();
      throw error;
    }
    return files;
  }

  /** The documents stay; the table they live in is made again in its current shape. */
  private rebuildIndex(): Promise<void> {
    return this.lock.run(async () => {
      const c = this.writerConn;
      await untilFree(() => {
        c.exec("BEGIN IMMEDIATE");
      }, Date.now() + this.host.busyMs);
      try {
        const documents = c.all("SELECT rowid, title, description, type, details, comments FROM search");
        c.exec(`DROP TABLE search; ${SEARCH_TABLE}`);
        for (const d of documents) {
          c.run("INSERT INTO search (rowid, title, description, type, details, comments) VALUES (?, ?, ?, ?, ?, ?)", [d.rowid ?? null, d.title ?? "", d.description ?? "", d.type ?? "", d.details ?? "", d.comments ?? ""]);
        }
        c.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('search_index_version', ?)", [String(SEARCH_INDEX_VERSION)]);
        c.exec("COMMIT");
      } catch (error) {
        c.rollback();
        throw error;
      }
    });
  }

  /** False once the board is removed, here or by another process (its file gone or made again). */
  isLive(): boolean {
    if (this.closed || this.removed) return false;
    if (identity(this.dbPath) !== this.fileIdentity) this.removed = true;
    return !this.removed;
  }

  private live(): void {
    if (this.closed) throw new OrbitError("storage_failed", { message: "This store is closed." });
    if (!this.isLive()) throw new OrbitError("board_not_found");
  }

  /** Async, so a board that's gone answers as a rejected read, as every other failure does. */
  async read<T>(body: (r: ReturnType<typeof reader>) => Promise<T>): Promise<T> {
    this.live();
    const c = this.idle.pop() ?? new Connection(this.dbPath, { queryOnly: true });
    c.exec("BEGIN");
    const done = (): void => {
      c.finishRead();
      this.release(c);
    };
    let result: Promise<T>;
    try {
      result = body(reader({ c, boardId: this.id, before: noWait }));
    } catch (error) {
      done();
      throw error;
    }
    return result.finally(done);
  }

  /** One statement on a read connection, for the store's own lookups across boards. */
  query(sql: string, params: Params): Row[] {
    this.live();
    const c = this.idle.pop() ?? new Connection(this.dbPath, { queryOnly: true });
    try {
      return c.all(sql, params);
    } finally {
      this.release(c);
    }
  }

  private release(c: Connection): void {
    if (this.closed || this.removed || this.idle.length >= IDLE_READERS) {
      c.close();
      return;
    }
    this.idle.push(c);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      for (const idle of this.idle.splice(0)) idle.close();
    }, IDLE_MS);
    this.idleTimer.unref();
  }

  write<T>(body: (w: BoardWriter) => Promise<T>): Promise<T> {
    return this.lock.run(() => this.transact(body, null));
  }

  /** The board's first write: its own record, then what `seed` writes. Its listing is the store's to make. */
  seed(board: Board, body: (w: BoardWriter) => Promise<void>): Promise<Board> {
    return this.lock.run(async () => {
      let made = board;
      await this.transact(async (w) => {
        await body(w);
        made = await w.board.get();
      }, board);
      return made;
    });
  }

  /** One transaction: the body, the listing when the board's record changed, the commit, then the watchers. */
  private async transact<T>(body: (w: BoardWriter) => Promise<T>, first: Board | null): Promise<T> {
    this.live();
    const c = this.writerConn;
    await untilFree(() => {
      c.exec("BEGIN IMMEDIATE");
    }, Date.now() + this.host.busyMs);
    const log: WriteLog = { events: [], board: null };
    let open = true;
    const before = async (): Promise<void> => {
      await Promise.resolve();
      if (!open) throw new OrbitError("write_closed");
    };
    let follow: Follow | null = null;
    try {
      if (first) {
        c.run(BOARD.insert, valuesOf(BOARD.columns, first));
        if (first.links !== null) writeLinks(c, first.links);
      }
      const checks = { slugTaken: (slug: string) => this.host.slugTaken(slug, this.id) };
      let result: T;
      try {
        result = await body(writer({ c, boardId: this.id, before }, log, checks));
      } finally {
        open = false;
      }
      if (log.board && !first) follow = await this.host.follow(log.board);
      c.exec("COMMIT");
      follow?.commit();
      if (log.events.length > 0) this.watching?.committed(log.events, c);
      return result;
    } catch (error) {
      c.rollback();
      follow?.rollback();
      throw error;
    }
  }

  watch(listener: Listener): () => void {
    this.live();
    this.watching ??= new Watching(this, !this.host.soleWriter);
    const watching = this.watching;
    watching.listeners.add(listener);
    return () => {
      watching.listeners.delete(listener);
      if (watching.listeners.size === 0 && this.watching === watching) {
        watching.stop();
        this.watching = null;
      }
    };
  }

  /** Runs `body` once this store's writes to the board are done, holding off new ones. */
  exclusive<T>(body: () => Promise<T>): Promise<T> {
    return this.lock.run(body);
  }

  /** Lets go of the files after the board is gone; every later call answers board_not_found. */
  markRemoved(): void {
    this.removed = true;
    this.shut();
  }

  /** Lets go of the files once this store's writes are done. */
  close(): Promise<void> {
    return this.lock.run(() => {
      this.closed = true;
      this.shut();
      return Promise.resolve();
    });
  }

  private shut(): void {
    this.watching?.stop();
    this.watching = null;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    for (const idle of this.idle.splice(0)) idle.close();
    this.writerConn.close();
  }

  /** The port's view of this board. */
  store(): BoardStore {
    return {
      id: this.id,
      read: (body) => this.read(body),
      write: (body) => this.write(body),
      watch: (listener) => this.watch(listener)
    };
  }
}
