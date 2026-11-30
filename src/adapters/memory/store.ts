/**
 * The memory adapter: Orbit's storage port over plain objects. It is the
 * reference the conformance suite is written against, the fast store for the
 * core's own tests, and the smallest example of an adapter.
 *
 * Several stores can share one MemoryData, as several processes share a data
 * folder: each write is serialised across all of them, and each hears the
 * others' changes. A write works on a copy of the board's tables and swaps it
 * in when the body returns, so a read always holds one committed state.
 */

import { OrbitError } from "../../core/errors.ts";
import { changeOf } from "../../core/model.ts";
import type { BoardChange, Id, RegisteredBoard } from "../../core/model.ts";
import type { BoardDirectory, BoardStore, BoardWriter, OrbitStore } from "../../store/types.ts";
import { byCodePoint, copyBoard, emptyTables, reader, writer } from "./board.ts";
import type { Tables, WriteLog } from "./board.ts";

const yieldTurn = (): Promise<void> => Promise.resolve();

/** Everything one Orbit keeps, shared by every memory store opened over it. */
export class MemoryData {
  /** In the order boards were registered. */
  directory: RegisteredBoard[] = [];
  readonly settings = new Map<string, string>();
  /** Each board's committed tables. A write replaces them whole and never changes them in place. */
  readonly tables = new Map<Id, Tables>();
  private readonly tails = new Map<string, Promise<void>>();
  private readonly listeners = new Map<Id, Set<(change: BoardChange) => void>>();

  /** Runs `body` once every earlier body with the same key has finished. */
  async exclusive<T>(key: string, body: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let release = (): void => undefined;
    const done = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => done);
    this.tails.set(key, tail);
    await previous;
    try {
      return await body();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }

  listen(boardId: Id, listener: (change: BoardChange) => void): () => void {
    let set = this.listeners.get(boardId);
    if (!set) {
      set = new Set();
      this.listeners.set(boardId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  /** Tells every listener on the board, after the write that made them has committed. */
  announce(boardId: Id, log: WriteLog): void {
    const listeners = [...(this.listeners.get(boardId) ?? [])];
    for (const event of log.events) {
      const change = changeOf(boardId, event);
      for (const listener of listeners) {
        queueMicrotask(() => {
          listener(structuredClone(change));
        });
      }
    }
  }

  entry(id: Id): RegisteredBoard | undefined {
    return this.directory.find((entry) => entry.id === id);
  }

  slugTaken(slug: string, exceptId: Id): boolean {
    return this.directory.some((entry) => entry.slug === slug && entry.id !== exceptId);
  }

  /** Swaps in a write's tables and, when the write changed the board's record, brings its listing in line (as SQLite does). */
  commit(boardId: Id, draft: Tables): void {
    const board = draft.board;
    if (board && this.slugTaken(board.slug, boardId)) throw new OrbitError("board_slug_taken");
    const before = this.tables.get(boardId)?.board;
    this.tables.set(boardId, draft);
    if (!board || JSON.stringify(before) === JSON.stringify(board)) return;
    this.directory = this.directory.map((entry) =>
      entry.id === boardId
        ? { ...entry, slug: board.slug, name: board.name, repo_url: board.repo_url, default_branch: board.default_branch, updated_at: board.updated_at }
        : entry
    );
  }
}

/** One write on a board's draft, with the writer closed once it settles. */
async function runWrite<T>(data: MemoryData, boardId: Id, base: Tables, body: (w: BoardWriter) => Promise<T>): Promise<{ result: T; draft: Tables; log: WriteLog }> {
  const draft = structuredClone(base);
  const log: WriteLog = { events: [] };
  let open = true;
  const guard = async (): Promise<void> => {
    await yieldTurn();
    if (!open) throw new OrbitError("write_closed");
  };
  try {
    const result = await body(writer(boardId, draft, log, { slugTaken: (slug) => data.slugTaken(slug, boardId) }, guard));
    return { result, draft, log };
  } finally {
    open = false;
  }
}

function boardStore(data: MemoryData, id: Id): BoardStore {
  const committed = (): Tables => {
    const tables = data.entry(id) ? data.tables.get(id) : undefined;
    if (!tables) throw new OrbitError("board_not_found");
    return tables;
  };
  return {
    id,
    async read(body) {
      await yieldTurn();
      const snapshot = committed();
      return body(reader(() => snapshot));
    },
    write(body) {
      return data.exclusive(`board:${id}`, async () => {
        const { result, draft, log } = await runWrite(data, id, committed(), body);
        data.commit(id, draft);
        data.announce(id, log);
        return result;
      });
    },
    watch(listener) {
      return data.listen(id, listener);
    }
  };
}

function directory(data: MemoryData): BoardDirectory {
  const listed = (id: Id): RegisteredBoard => {
    const entry = data.entry(id);
    if (!entry) throw new OrbitError("board_not_found");
    return entry;
  };
  return {
    async list() {
      await yieldTurn();
      return [...data.directory].sort((a, b) => byCodePoint(a.name, b.name)).map((entry) => ({ ...entry }));
    },
    async get(id) {
      await yieldTurn();
      const entry = data.entry(id);
      return entry ? { ...entry } : null;
    },
    async bySlug(slug) {
      await yieldTurn();
      const entry = data.directory.find((candidate) => candidate.slug === slug);
      return entry ? { ...entry } : null;
    },
    async latest() {
      await yieldTurn();
      let best: RegisteredBoard | null = null;
      for (const entry of data.directory) {
        if (best === null || (entry.last_active_at ?? "") >= (best.last_active_at ?? "")) best = entry;
      }
      return best ? { ...best } : null;
    },
    create(board, seed) {
      return data.exclusive("directory", async () => {
        if (data.entry(board.id) || data.tables.has(board.id)) throw new OrbitError("duplicate_id");
        if (data.slugTaken(board.slug, board.id)) throw new OrbitError("board_slug_taken");
        const base = emptyTables();
        base.board = copyBoard(board);
        const { draft, log } = await runWrite(data, board.id, base, seed);
        const entry: RegisteredBoard = {
          id: board.id,
          slug: board.slug,
          name: board.name,
          db_path: "",
          repo_url: board.repo_url,
          default_branch: board.default_branch,
          last_active_at: board.created_at,
          created_at: board.created_at,
          updated_at: board.updated_at
        };
        data.directory = [...data.directory, entry];
        try {
          data.commit(board.id, draft);
        } catch (error) {
          data.directory = data.directory.filter((other) => other.id !== board.id);
          throw error;
        }
        data.announce(board.id, log);
        return { ...listed(board.id) };
      });
    },
    async touch(id, at) {
      await yieldTurn();
      listed(id);
      data.directory = data.directory.map((entry) => (entry.id === id ? { ...entry, last_active_at: at, updated_at: at } : entry));
    },
    remove(id, options = {}) {
      return data.exclusive("directory", () =>
        data.exclusive(`board:${id}`, async () => {
          await yieldTurn();
          listed(id);
          data.directory = data.directory.filter((entry) => entry.id !== id);
          if (options.keepData) return { removed: [] };
          data.tables.delete(id);
          return { removed: [`memory:${id}`] };
        })
      );
    }
  };
}

/** A store over `data`; pass the same MemoryData to two stores to have two views of one Orbit. */
export function createMemoryStore(data: MemoryData = new MemoryData()): OrbitStore {
  const boards = directory(data);
  return {
    boards,
    async board(id) {
      await yieldTurn();
      if (!data.entry(id)) throw new OrbitError("board_not_found");
      return boardStore(data, id);
    },
    async locate(kind, id, hint) {
      await yieldTurn();
      const holds = (tables: Tables): boolean => {
        switch (kind) {
          case "state":
            return tables.states.some((state) => state.id === id);
          case "ticket":
            return tables.tickets.some((ticket) => ticket.id === id);
          case "entry":
            return tables.entries.some((entry) => entry.id === id);
          case "relation":
            return tables.relations.some((relation) => relation.id === id);
        }
      };
      const order = [...data.directory].sort((a, b) => byCodePoint(a.name, b.name)).sort((a, b) => Number(b.id === hint) - Number(a.id === hint));
      const found = order.find((entry) => {
        const tables = data.tables.get(entry.id);
        return tables !== undefined && holds(tables);
      });
      return found ? { ...found } : null;
    },
    async relationsInto(boardId) {
      await yieldTurn();
      return [...data.directory].sort((a, b) => byCodePoint(a.name, b.name)).flatMap((entry) =>
        [...(data.tables.get(entry.id)?.crossBoardRelations ?? [])]
          .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))
          .filter((relation) => relation.target_board_id === boardId)
          .map((relation) => ({ board_id: entry.id, relation: { ...relation } }))
      );
    },
    settings: {
      async get(key) {
        await yieldTurn();
        return data.settings.get(key) ?? null;
      },
      async set(key, value) {
        await yieldTurn();
        data.settings.set(key, value);
      }
    },
    backups: null,
    async close() {
      await yieldTurn();
    }
  };
}
