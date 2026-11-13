/** Bytes in memory, by board and path: the reference BlobStore. */

import { OrbitError } from "../../core/errors.ts";
import type { Id } from "../../core/model.ts";
import { checkBlobPath } from "../../store/blob-path.ts";
import type { BlobStore } from "../../store/types.ts";

const yieldTurn = (): Promise<void> => Promise.resolve();

export function createMemoryBlobStore(): BlobStore {
  const boards = new Map<Id, Map<string, Uint8Array>>();
  const of = (boardId: Id): Map<string, Uint8Array> => {
    let blobs = boards.get(boardId);
    if (!blobs) {
      blobs = new Map();
      boards.set(boardId, blobs);
    }
    return blobs;
  };
  return {
    async put(boardId, path, bytes, options = {}) {
      await yieldTurn();
      checkBlobPath(path);
      const blobs = of(boardId);
      if (options.exclusive && blobs.has(path)) throw new OrbitError("blob_exists");
      blobs.set(path, bytes.slice());
    },
    async get(boardId, path) {
      await yieldTurn();
      checkBlobPath(path);
      return boards.get(boardId)?.get(path)?.slice() ?? null;
    },
    async size(boardId, path) {
      await yieldTurn();
      checkBlobPath(path);
      return boards.get(boardId)?.get(path)?.byteLength ?? null;
    },
    async remove(boardId, path) {
      await yieldTurn();
      checkBlobPath(path);
      boards.get(boardId)?.delete(path);
    },
    async removeBoard(boardId) {
      await yieldTurn();
      boards.delete(boardId);
    }
  };
}
