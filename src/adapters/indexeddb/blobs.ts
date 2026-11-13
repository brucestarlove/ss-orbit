/// <reference lib="dom" />
/** Bytes in IndexedDB, by board and path, in the Orbit's own database. */

import { OrbitError } from "../../core/errors.ts";
import { checkBlobPath } from "../../store/blob-path.ts";
import type { BlobStore } from "../../store/types.ts";
import { BLOBS, blobRange, transact } from "./database.ts";

export function createIndexedDbBlobStore(db: IDBDatabase): BlobStore {
  const get = async (boardId: string, path: string): Promise<Uint8Array | null> => {
    checkBlobPath(path);
    return transact(db, [BLOBS], "readonly", (tx) => {
      let bytes: Uint8Array | null = null;
      tx.objectStore(BLOBS).get([boardId, path]).onsuccess = (event) => {
        bytes = (event.target as IDBRequest<Uint8Array | undefined>).result ?? null;
      };
      return () => bytes;
    });
  };
  return {
    get,
    async put(boardId, path, bytes, options = {}) {
      checkBlobPath(path);
      const copy = bytes.slice();
      return transact(db, [BLOBS], "readwrite", (tx, refuse) => {
        const store = tx.objectStore(BLOBS);
        if (!options.exclusive) {
          store.put(copy, [boardId, path]);
          return () => undefined;
        }
        store.count([boardId, path]).onsuccess = (event) => {
          if ((event.target as IDBRequest<number>).result > 0) refuse(new OrbitError("blob_exists"));
          else store.put(copy, [boardId, path]);
        };
        return () => undefined;
      });
    },
    async size(boardId, path) {
      return (await get(boardId, path))?.byteLength ?? null;
    },
    async remove(boardId, path) {
      checkBlobPath(path);
      return transact(db, [BLOBS], "readwrite", (tx) => {
        tx.objectStore(BLOBS).delete([boardId, path]);
        return () => undefined;
      });
    },
    removeBoard(boardId) {
      return transact(db, [BLOBS], "readwrite", (tx) => {
        tx.objectStore(BLOBS).delete(blobRange(boardId));
        return () => undefined;
      });
    }
  };
}
