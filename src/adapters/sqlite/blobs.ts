/**
 * Bytes beside each board's database: `boards/<folder>/attachments/...` and
 * `boards/<folder>/artifacts/...`, the port's paths taken as they are. Each
 * file is written under a temporary name and renamed into place, so a crash
 * leaves the old bytes or the new ones, never half a file.
 */

import { randomUUID } from "node:crypto";
import { link, mkdir, open, readFile, rename, rm, rmdir, stat, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { OrbitError } from "../../core/errors.ts";
import type { Id } from "../../core/model.ts";
import { checkBlobPath } from "../../store/blob-path.ts";
import type { BlobStore } from "../../store/types.ts";

const missing = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "EISDIR" || code === "ENOTDIR";
};

/**
 * A blob store over board folders. `folderOf` gives a board's folder, or null
 * for a board this Orbit doesn't have: nothing can be stored for it, and
 * nothing is there to read or remove.
 */
export function createSqliteBlobStore(folderOf: (boardId: Id) => string | null): BlobStore {
  const fileOf = (boardId: Id, path: string): string | null => {
    checkBlobPath(path);
    const folder = folderOf(boardId);
    return folder === null ? null : join(folder, ...path.split("/"));
  };

  return {
    async put(boardId, path, bytes, options = {}) {
      const file = fileOf(boardId, path);
      if (file === null) throw new OrbitError("board_not_found");
      await mkdir(dirname(file), { recursive: true });
      const temporary = join(dirname(file), `.${basename(file)}.${randomUUID()}.partial`);
      try {
        const handle = await open(temporary, "wx");
        try {
          await handle.writeFile(bytes);
          await handle.sync();
        } finally {
          await handle.close();
        }
        if (options.exclusive) {
          // A hard link fails when the name is taken, so two exclusive puts can't both win.
          await link(temporary, file).catch((error: unknown) => {
            throw (error as NodeJS.ErrnoException).code === "EEXIST" ? new OrbitError("blob_exists") : error;
          });
        } else {
          await rename(temporary, file);
        }
      } catch (error) {
        throw error instanceof OrbitError ? error : new OrbitError("storage_failed", { cause: error });
      } finally {
        await rm(temporary, { force: true });
      }
    },

    async get(boardId, path) {
      const file = fileOf(boardId, path);
      if (file === null) return null;
      try {
        return new Uint8Array(await readFile(file));
      } catch (error) {
        if (missing(error)) return null;
        throw new OrbitError("storage_failed", { cause: error });
      }
    },

    async size(boardId, path) {
      const file = fileOf(boardId, path);
      if (file === null) return null;
      try {
        const found = await stat(file);
        return found.isFile() ? found.size : null;
      } catch (error) {
        if (missing(error)) return null;
        throw new OrbitError("storage_failed", { cause: error });
      }
    },

    async remove(boardId, path) {
      const file = fileOf(boardId, path);
      if (file === null) return;
      await unlink(file).catch((error: unknown) => {
        if (!missing(error)) throw new OrbitError("storage_failed", { cause: error });
      });
    },

    async removeBoard(boardId) {
      const folder = folderOf(boardId);
      if (folder === null) return;
      for (const kind of ["attachments", "artifacts"]) await rm(join(folder, kind), { recursive: true, force: true });
      // The folder goes too once nothing else is in it (its database is the store's to delete).
      await rmdir(folder).catch(() => undefined);
    },

    location(boardId, path) {
      return fileOf(boardId, path) ?? "";
    }
  };
}
