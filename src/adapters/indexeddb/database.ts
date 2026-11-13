/// <reference lib="dom" />
/**
 * The IndexedDB database the adapter keeps one Orbit in, and the one way it
 * talks to it: `transact()`, a transaction whose requests are all made from
 * IndexedDB's own callbacks. An IndexedDB transaction commits by itself as
 * soon as its code waits for anything else, so nothing here awaits inside a
 * transaction; a write's body runs before, against memory (./store.ts).
 *
 * Object stores (schema version 1):
 *
 *   boards    the list of boards, by id, as { n, board }: `n` counts up as
 *             boards are made, for the port's "then by when it was made"
 *   settings  small values, by key
 *   heads     per board: `revision`, raised by every commit, and `seq`, the
 *             last sequence number given to a row
 *   rows      every record of every board, keyed [board id, table, key], as
 *             { t: table, s: sequence, v: record }; the sequence keeps the
 *             order records were written in, which the port's lists follow
 *   blobs     bytes, keyed [board id, path]
 */

import { OrbitError, isOrbitError } from "../../core/errors.ts";
import type { RegisteredBoard } from "../../core/model.ts";

export const SCHEMA_VERSION = 1;

export const BOARDS = "boards";
export const SETTINGS = "settings";
export const HEADS = "heads";
export const ROWS = "rows";
export const BLOBS = "blobs";

/** Per board: what the last commit left. */
export interface Head {
  board_id: string;
  revision: number;
  seq: number;
}

/** A board's listing as stored: `n` is its place in the order boards were made. */
export interface Listed {
  n: number;
  board: RegisteredBoard;
}

/** One record as stored: its table, its sequence number, the record. */
export interface Row {
  t: string;
  s: number;
  v: unknown;
}

export type RowKey = [string, string, string];

/** Every row of a board, or of one of its tables. */
export function rowRange(boardId: string, table?: string): IDBKeyRange {
  return table === undefined ? IDBKeyRange.bound([boardId], [boardId, []]) : IDBKeyRange.bound([boardId, table], [boardId, table, []]);
}

/** Every blob of a board. */
export function blobRange(boardId: string): IDBKeyRange {
  return IDBKeyRange.bound([boardId], [boardId, []]);
}

/** A browser's own failure as the port's: a full disk is `storage_full`, the rest `storage_failed`. */
export function storageError(error: unknown): OrbitError {
  if (isOrbitError(error)) return error;
  const name = error instanceof Error || (typeof DOMException !== "undefined" && error instanceof DOMException) ? error.name : "";
  return new OrbitError(name === "QuotaExceededError" ? "storage_full" : "storage_failed", { cause: error });
}

/** Opens (and on first use makes) the database. A database of a newer schema is refused with `data_from_newer_orbit`. */
export function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(name, SCHEMA_VERSION);
    } catch (error) {
      reject(storageError(error));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      const make = (store: string, options?: IDBObjectStoreParameters): void => {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, options);
      };
      make(BOARDS);
      make(SETTINGS);
      make(HEADS, { keyPath: "board_id" });
      make(ROWS);
      make(BLOBS);
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab is opening a newer schema: let it.
      db.onversionchange = () => {
        db.close();
      };
      resolve(db);
    };
    request.onerror = () => {
      reject(request.error?.name === "VersionError" ? new OrbitError("data_from_newer_orbit", { cause: request.error }) : storageError(request.error));
    };
  });
}

/**
 * Runs `script` as one transaction. The script makes its requests at once
 * and from their callbacks, and returns a function that reads its answer
 * once the transaction has committed. `refuse(error)` aborts it: nothing it
 * wrote remains, and the promise rejects with that error.
 */
export function transact<T>(
  db: IDBDatabase,
  stores: readonly string[],
  mode: IDBTransactionMode,
  script: (tx: IDBTransaction, refuse: (error: OrbitError) => void) => () => T
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(stores, mode);
    } catch (error) {
      reject(storageError(error));
      return;
    }
    let refusal: OrbitError | null = null;
    const refuse = (error: OrbitError): void => {
      if (refusal) return;
      refusal = error;
      try {
        tx.abort();
      } catch {
        // Already finished or aborting.
      }
    };
    let answer: () => T = () => undefined as T;
    tx.oncomplete = () => {
      try {
        resolve(answer());
      } catch (error) {
        reject(storageError(error));
      }
    };
    tx.onabort = () => {
      reject(refusal ?? storageError(tx.error));
    };
    try {
      answer = script(tx, refuse);
    } catch (error) {
      refuse(storageError(error));
    }
  });
}
