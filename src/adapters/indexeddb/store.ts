/// <reference lib="dom" />
/**
 * The IndexedDB adapter: Orbit's storage port in a browser, shared by every
 * tab of the origin. `openIndexedDbStore()` gives the store and, as its
 * `blobs`, the blob store of the same database.
 *
 * - **Writes.** An IndexedDB transaction commits by itself once its code
 *   waits for anything else, so a write can't be one. A write takes the
 *   board's exclusive lock (a Web Lock, held across tabs), runs its body
 *   against a copy of the board in memory (the memory adapter's writer, so
 *   its reads see its own changes and the port's checks are the same), then
 *   commits what changed in one readwrite transaction. A body that throws
 *   commits nothing. Card numbers are given under the lock.
 * - **Reads.** A read loads the board in one readonly transaction, which is
 *   one committed state, and runs its body against it. It takes no lock, so
 *   a read never waits for a write. A tab keeps the board it last loaded and
 *   reuses it while the board's revision is unchanged.
 * - **watch().** This tab's commits reach its watchers at once; other tabs'
 *   through a BroadcastChannel, after which the board is read again and the
 *   events past the last one heard are delivered, in order, once.
 * - **Search** filters a board's documents in memory, as the memory adapter
 *   does: a board's documents are few.
 * - **Backups:** none (`backups` is null); people export a board instead.
 */

import { OrbitError } from "../../core/errors.ts";
import { changeOf } from "../../core/model.ts";
import type { Board, BoardChange, Id, RegisteredBoard } from "../../core/model.ts";
import type { BlobStore, BoardDirectory, BoardStore, BoardWriter, OrbitStore } from "../../store/types.ts";
import { byCodePoint, copyBoard, emptyTables, reader, writer } from "../memory/board.ts";
import type { Tables, WriteLog } from "../memory/board.ts";
import { createIndexedDbBlobStore } from "./blobs.ts";
import { BOARDS, HEADS, ROWS, SETTINGS, openDatabase, rowRange, transact } from "./database.ts";
import type { Head, Listed, Row } from "./database.ts";
import { createLocalLocks, webLocks } from "./locks.ts";
import type { Locks } from "./locks.ts";
import { changesOf, cloneTables, eventSeqs, snapshotOf } from "./tables.ts";
import type { Changes, Snapshot } from "./tables.ts";

export interface IndexedDbStoreOptions {
  /** The database's name. Default: `orbit`. */
  name?: string;
  /** Default: the page's `indexedDB`. */
  indexedDB?: IDBFactory;
  /** The locks that serialise a board's writes. Default: the page's Web Locks (`navigator.locks`), else locks within this page. */
  locks?: Locks;
  /** How tabs tell each other about commits. Default: BroadcastChannel; null for none (this tab only). */
  channel?: ((name: string) => BroadcastChannel) | null;
}

export interface IndexedDbStore extends OrbitStore {
  /** The bytes of the same database. */
  readonly blobs: BlobStore;
}

/** What a commit tells the other tabs. */
interface Notice {
  board: Id;
  revision: number;
}

interface Feed {
  listeners: Set<(change: BoardChange) => void>;
  /** The sequence number of the last event delivered; null until the board's state at watch() is known. */
  cursor: number | null;
  /** Deliveries run one after another, in the order they were asked for. */
  chain: Promise<void>;
}

const yieldTurn = (): Promise<void> => Promise.resolve();
/** Listings in the order boards were made. */
const made = (listed: readonly Listed[]): RegisteredBoard[] => [...listed].sort((a, b) => a.n - b.n).map((entry) => entry.board);
/** The directory's order: by name, then by when each was made. */
const directoryOrder = (listed: readonly Listed[]): RegisteredBoard[] => made(listed).sort((a, b) => byCodePoint(a.name, b.name));

export async function openIndexedDbStore(options: IndexedDbStoreOptions = {}): Promise<IndexedDbStore> {
  const name = options.name ?? "orbit";
  const factory = options.indexedDB ?? globalThis.indexedDB;
  const locks = options.locks ?? webLocks() ?? createLocalLocks();
  const db = await openDatabase(factory, name);
  const makeChannel = options.channel === undefined ? (typeof BroadcastChannel === "undefined" ? null : (channelName: string) => new BroadcastChannel(channelName)) : options.channel;
  const channel = makeChannel ? makeChannel(`orbit-indexeddb:${name}`) : null;
  const lockName = (boardId: Id): string => `orbit-indexeddb:${name}:board:${boardId}`;

  /** The board as this tab last saw it. */
  const cache = new Map<Id, Snapshot>();
  const feeds = new Map<Id, Feed>();

  const remember = (boardId: Id, snapshot: Snapshot): void => {
    const known = cache.get(boardId);
    if (!known || known.revision < snapshot.revision) cache.set(boardId, snapshot);
  };

  /**
   * The board's committed state, in one transaction: this tab's copy when
   * the revision matches, else its rows. With `directory`, every listing too.
   */
  function load(boardId: Id, withDirectory = false): Promise<{ snapshot: Snapshot; directory: RegisteredBoard[] }> {
    return transact(db, [BOARDS, HEADS, ROWS], "readonly", (tx, refuse) => {
      let snapshot: Snapshot | null = null;
      let directory: RegisteredBoard[] = [];
      tx.objectStore(BOARDS).get(boardId).onsuccess = (event) => {
        if (!(event.target as IDBRequest<Listed | undefined>).result) refuse(new OrbitError("board_not_found"));
      };
      if (withDirectory) {
        tx.objectStore(BOARDS).getAll().onsuccess = (event) => {
          directory = made((event.target as IDBRequest<Listed[]>).result);
        };
      }
      tx.objectStore(HEADS).get(boardId).onsuccess = (event) => {
        const head = (event.target as IDBRequest<Head | undefined>).result;
        if (!head) {
          refuse(new OrbitError("board_not_found"));
          return;
        }
        const known = cache.get(boardId);
        if (known && known.revision === head.revision) {
          snapshot = known;
          return;
        }
        tx.objectStore(ROWS).getAll(rowRange(boardId)).onsuccess = (rowsEvent) => {
          snapshot = snapshotOf(head.revision, head.seq, (rowsEvent.target as IDBRequest<Row[]>).result);
        };
      };
      return () => {
        if (!snapshot) throw new OrbitError("board_not_found");
        remember(boardId, snapshot);
        return { snapshot, directory };
      };
    });
  }

  /** Writes a write's changes in one transaction, if the board is still where the write found it. */
  function commit(boardId: Id, before: Snapshot, changes: Changes, board: Board | null): Promise<void> {
    return transact(db, [BOARDS, HEADS, ROWS], "readwrite", (tx, refuse) => {
      const boards = tx.objectStore(BOARDS);
      const rows = tx.objectStore(ROWS);
      tx.objectStore(HEADS).get(boardId).onsuccess = (event) => {
        const head = (event.target as IDBRequest<Head | undefined>).result;
        if (!head) {
          refuse(new OrbitError("board_not_found"));
          return;
        }
        // The lock makes this impossible; a page without shared locks would otherwise lose a write.
        if (head.revision !== before.revision) {
          refuse(new OrbitError("storage_busy", { message: "Another tab changed the board during this write." }));
          return;
        }
        const next: Head = { board_id: boardId, revision: changes.after.revision, seq: changes.after.seq };
        tx.objectStore(HEADS).put(next);
        for (const key of changes.deletes) rows.delete(key);
        for (const { key, row } of changes.puts) rows.put(row, key);
      };
      boards.getAll().onsuccess = (event) => {
        const entries = (event.target as IDBRequest<Listed[]>).result;
        const listed = entries.find((candidate) => candidate.board.id === boardId);
        if (!listed) {
          refuse(new OrbitError("board_not_found"));
          return;
        }
        if (!changes.boardChanged || !board) return;
        if (entries.some((other) => other.board.id !== boardId && other.board.slug === board.slug)) {
          refuse(new OrbitError("board_slug_taken"));
          return;
        }
        const entry = listed.board;
        boards.put({ n: listed.n, board: { ...entry, slug: board.slug, name: board.name, repo_url: board.repo_url, default_branch: board.default_branch, updated_at: board.updated_at } } satisfies Listed, boardId);
      };
      return () => undefined;
    });
  }

  /** Runs `body` on a copy of `base`, with the writer closed once it settles, as the memory adapter does. */
  async function runWrite<T>(boardId: Id, base: Tables, slugTaken: (slug: string) => boolean, body: (w: BoardWriter) => Promise<T>): Promise<{ result: T; draft: Tables; log: WriteLog }> {
    const draft = cloneTables(base);
    const log: WriteLog = { events: [] };
    let open = true;
    const guard = async (): Promise<void> => {
      await yieldTurn();
      if (!open) throw new OrbitError("write_closed");
    };
    try {
      const result = await body(writer(boardId, draft, log, { slugTaken }, guard));
      return { result, draft, log };
    } finally {
      open = false;
    }
  }

  /** Hands every event past the feed's cursor to its listeners, once and in order. */
  function deliver(boardId: Id, feed: Feed, snapshot: Snapshot): void {
    if (feed.cursor === null) return;
    for (const { s, event } of eventSeqs(snapshot)) {
      if (s <= feed.cursor) continue;
      feed.cursor = s;
      for (const listener of [...feed.listeners]) {
        const change = changeOf(boardId, event);
        queueMicrotask(() => {
          listener(change);
        });
      }
    }
  }

  function enqueue(boardId: Id, feed: Feed, step: () => Promise<Snapshot | null> | Snapshot | null): void {
    feed.chain = feed.chain
      .then(step)
      .then((snapshot) => {
        if (snapshot && feeds.get(boardId) === feed) deliver(boardId, feed, snapshot);
      })
      .catch(() => undefined);
  }

  const onNotice = (event: MessageEvent<Notice>): void => {
    const { board } = event.data;
    const feed = feeds.get(board);
    if (!feed) return;
    enqueue(board, feed, async () => (await load(board)).snapshot);
  };
  if (channel) channel.onmessage = onNotice;

  function startFeed(boardId: Id): Feed {
    const feed: Feed = { listeners: new Set(), cursor: null, chain: Promise.resolve() };
    // Made now, so it reads the board as it is when watch() is called; later commits are heard.
    const start = transact(db, [HEADS], "readonly", (tx) => {
      let seq = 0;
      tx.objectStore(HEADS).get(boardId).onsuccess = (event) => {
        seq = (event.target as IDBRequest<Head | undefined>).result?.seq ?? 0;
      };
      return () => seq;
    });
    feed.chain = start.then(
      (seq) => {
        feed.cursor = seq;
      },
      () => {
        feed.cursor = 0;
      }
    );
    feeds.set(boardId, feed);
    return feed;
  }

  function boardStore(id: Id): BoardStore {
    return {
      id,
      async read(body) {
        const { snapshot } = await load(id);
        return body(reader(() => snapshot.tables));
      },
      write(body) {
        return locks.request(lockName(id), async () => {
          const { snapshot, directory } = await load(id, true);
          const slugTaken = (slug: string): boolean => directory.some((entry) => entry.slug === slug && entry.id !== id);
          const { result, draft } = await runWrite(id, snapshot.tables, slugTaken, body);
          const changes = changesOf(id, snapshot, draft);
          await commit(id, snapshot, changes, draft.board);
          remember(id, changes.after);
          const feed = feeds.get(id);
          if (feed) enqueue(id, feed, () => changes.after);
          channel?.postMessage({ board: id, revision: changes.after.revision } satisfies Notice);
          return result;
        });
      },
      watch(listener) {
        const feed = feeds.get(id) ?? startFeed(id);
        feed.listeners.add(listener);
        return () => {
          feed.listeners.delete(listener);
          if (feed.listeners.size === 0 && feeds.get(id) === feed) feeds.delete(id);
        };
      }
    };
  }

  const allListed = (): Promise<Listed[]> =>
    transact(db, [BOARDS], "readonly", (tx) => {
      let entries: Listed[] = [];
      tx.objectStore(BOARDS).getAll().onsuccess = (event) => {
        entries = (event.target as IDBRequest<Listed[]>).result;
      };
      return () => entries;
    });
  const allBoards = async (): Promise<RegisteredBoard[]> => made(await allListed());

  const boards: BoardDirectory = {
    async list() {
      return directoryOrder(await allListed());
    },
    async get(id) {
      return (await allBoards()).find((entry) => entry.id === id) ?? null;
    },
    async bySlug(slug) {
      return (await allBoards()).find((entry) => entry.slug === slug) ?? null;
    },
    async latest() {
      let best: RegisteredBoard | null = null;
      for (const entry of await allBoards()) {
        if (best === null || (entry.last_active_at ?? "") >= (best.last_active_at ?? "")) best = entry;
      }
      return best;
    },
    async create(board, seed) {
      const existing = await allBoards();
      const slugTaken = (slug: string): boolean => existing.some((entry) => entry.slug === slug && entry.id !== board.id);
      if (existing.some((entry) => entry.id === board.id)) throw new OrbitError("duplicate_id");
      if (slugTaken(board.slug)) throw new OrbitError("board_slug_taken");
      const base = emptyTables();
      base.board = copyBoard(board);
      const empty: Snapshot = { revision: 0, seq: 0, tables: emptyTables(), seqs: new Map() };
      const { draft } = await runWrite(board.id, base, slugTaken, seed);
      const changes = changesOf(board.id, empty, draft);
      const entry: RegisteredBoard = {
        id: board.id,
        slug: draft.board?.slug ?? board.slug,
        name: draft.board?.name ?? board.name,
        db_path: "",
        repo_url: draft.board?.repo_url ?? board.repo_url,
        default_branch: draft.board?.default_branch ?? board.default_branch,
        last_active_at: board.created_at,
        created_at: board.created_at,
        updated_at: draft.board?.updated_at ?? board.updated_at
      };
      await transact(db, [BOARDS, HEADS, ROWS], "readwrite", (tx, refuse) => {
        const boardsStore = tx.objectStore(BOARDS);
        boardsStore.getAll().onsuccess = (event) => {
          const entries = (event.target as IDBRequest<Listed[]>).result;
          if (entries.some((other) => other.board.id === board.id)) {
            refuse(new OrbitError("duplicate_id"));
            return;
          }
          if (entries.some((other) => other.board.slug === entry.slug)) {
            refuse(new OrbitError("board_slug_taken"));
            return;
          }
          const n = entries.reduce((top, other) => Math.max(top, other.n), 0) + 1;
          boardsStore.add({ n, board: entry } satisfies Listed, board.id);
        };
        tx.objectStore(HEADS).get(board.id).onsuccess = (event) => {
          // Rows left by a board removed with its data kept: the id is taken.
          if ((event.target as IDBRequest<Head | undefined>).result) {
            refuse(new OrbitError("duplicate_id"));
            return;
          }
          tx.objectStore(HEADS).put({ board_id: board.id, revision: changes.after.revision, seq: changes.after.seq } satisfies Head);
          const rows = tx.objectStore(ROWS);
          for (const { key, row } of changes.puts) rows.put(row, key);
        };
        return () => undefined;
      });
      remember(board.id, changes.after);
      return { ...entry };
    },
    touch(id, at) {
      return transact(db, [BOARDS], "readwrite", (tx, refuse) => {
        const store = tx.objectStore(BOARDS);
        store.get(id).onsuccess = (event) => {
          const listed = (event.target as IDBRequest<Listed | undefined>).result;
          if (!listed) {
            refuse(new OrbitError("board_not_found"));
            return;
          }
          store.put({ n: listed.n, board: { ...listed.board, last_active_at: at, updated_at: at } } satisfies Listed, id);
        };
        return () => undefined;
      });
    },
    remove(id, options = {}) {
      return locks.request(lockName(id), async () => {
        await transact(db, [BOARDS, HEADS, ROWS], "readwrite", (tx, refuse) => {
          const store = tx.objectStore(BOARDS);
          store.get(id).onsuccess = (event) => {
            if (!(event.target as IDBRequest<Listed | undefined>).result) {
              refuse(new OrbitError("board_not_found"));
              return;
            }
            store.delete(id);
            if (options.keepData) return;
            tx.objectStore(HEADS).delete(id);
            tx.objectStore(ROWS).delete(rowRange(id));
          };
          return () => undefined;
        });
        cache.delete(id);
        return { removed: options.keepData ? [] : [`IndexedDB ${name}: board ${id}`] };
      });
    }
  };

  const TABLE_OF = { state: "states", ticket: "tickets", entry: "entries", relation: "relations" } as const;

  const store: IndexedDbStore = {
    boards,
    blobs: createIndexedDbBlobStore(db),
    async board(id) {
      if (!(await boards.get(id))) throw new OrbitError("board_not_found");
      return boardStore(id);
    },
    locate(kind, id, hint) {
      return transact(db, [BOARDS, ROWS], "readonly", (tx) => {
        let order: RegisteredBoard[] = [];
        const holds = new Set<Id>();
        tx.objectStore(BOARDS).getAll().onsuccess = (event) => {
          order = directoryOrder((event.target as IDBRequest<Listed[]>).result).sort((a, b) => Number(b.id === hint) - Number(a.id === hint));
          for (const entry of order) {
            tx.objectStore(ROWS).count([entry.id, TABLE_OF[kind], id]).onsuccess = (countEvent) => {
              if ((countEvent.target as IDBRequest<number>).result > 0) holds.add(entry.id);
            };
          }
        };
        return () => order.find((entry) => holds.has(entry.id)) ?? null;
      });
    },
    relationsInto(boardId) {
      return transact(db, [BOARDS, ROWS], "readonly", (tx) => {
        const found = new Map<Id, Row[]>();
        let order: RegisteredBoard[] = [];
        tx.objectStore(BOARDS).getAll().onsuccess = (event) => {
          order = directoryOrder((event.target as IDBRequest<Listed[]>).result);
          for (const entry of order) {
            tx.objectStore(ROWS).getAll(rowRange(entry.id, "crossBoardRelations")).onsuccess = (rowsEvent) => {
              found.set(entry.id, (rowsEvent.target as IDBRequest<Row[]>).result);
            };
          }
        };
        return () =>
          order.flatMap((entry) =>
            (found.get(entry.id) ?? [])
              .map((row) => ({ s: row.s, relation: row.v as Tables["crossBoardRelations"][number] }))
              .sort((a, b) => (a.relation.created_at < b.relation.created_at ? -1 : a.relation.created_at > b.relation.created_at ? 1 : a.s - b.s))
              .filter(({ relation }) => relation.target_board_id === boardId)
              .map(({ relation }) => ({ board_id: entry.id, relation }))
          );
      });
    },
    settings: {
      get(key) {
        return transact(db, [SETTINGS], "readonly", (tx) => {
          let value: string | null = null;
          tx.objectStore(SETTINGS).get(key).onsuccess = (event) => {
            value = ((event.target as IDBRequest<string | undefined>).result ?? null);
          };
          return () => value;
        });
      },
      set(key, value) {
        return transact(db, [SETTINGS], "readwrite", (tx) => {
          tx.objectStore(SETTINGS).put(value, key);
          return () => undefined;
        });
      }
    },
    backups: null,
    async close() {
      await yieldTurn();
      feeds.clear();
      channel?.close();
      db.close();
    }
  };
  return store;
}
