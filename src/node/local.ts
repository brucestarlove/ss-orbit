/**
 * Orbit on this computer: the SQLite store in the data folder, the
 * deployment the person's own app shows, and a backup a while after the
 * first write of each day. Every entry point that runs Orbit in-process opens it here.
 */

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openSqliteStore } from "../adapters/sqlite/index.ts";
import type { Id } from "../core/model.ts";
import { createOrbit } from "../orbit.ts";
import type { Orbit } from "../orbit.ts";
import { makeDefaultDataDir, olderDataWaiting } from "./data-folder.ts";
import type { OrbitEnv } from "./env.ts";

import { PACKAGE_ROOT } from "./package.ts";
import type { HostServices } from "../client/types.ts";

export { PACKAGE_ROOT, packageVersion } from "./package.ts";

/** The MCP server's file beside the CLI (src/ in a checkout, lib/ in an install); the app builds its connect command from it. */
export const MCP_SERVER_PATH = fileURLToPath(new URL("../mcp-server.js", import.meta.url));

/** Where the app's files are: dist/full, which an install ships and a checkout builds (`node build.mjs`). */
export function publicDir(): string {
  return join(PACKAGE_ROOT, "dist", "full");
}

export interface LocalOrbit {
  orbit: Orbit;
  /** Waits for nothing: pending backups are dropped, then the store is closed. */
  close(): Promise<void>;
}

/** Opens the data folder (refusing one of older data with `data_needs_migration`) and Orbit over it. */
export async function openLocalOrbit(env: OrbitEnv, options: { host?: HostServices } = {}): Promise<LocalOrbit> {
  makeDefaultDataDir(env);
  const store = await openSqliteStore({ dataDir: env.dataDir, backupRetention: env.backups.retention });
  const timers = new Map<Id, ReturnType<typeof setTimeout>>();
  const changed = (boardId: Id): void => {
    if (!env.backups.enabled) return;
    const pending = timers.get(boardId);
    if (pending) clearTimeout(pending);
    const timer = setTimeout(() => {
      timers.delete(boardId);
      void (async () => {
        try {
          await store.backups.board(boardId, "auto-write", { oncePerDay: true });
          await store.backups.directory("auto-write", { oncePerDay: true });
        } catch (error) {
          console.warn(`[orbit] Automatic write backup failed for board ${boardId}: ${error instanceof Error ? error.message : String(error)}`);
        }
      })();
    }, env.backups.delayMs);
    timer.unref();
    timers.set(boardId, timer);
  };
  const orbit = createOrbit({
    store,
    blobs: store.blobs,
    changed,
    ...(options.host ? { host: options.host } : {}),
    deployment: { app_root: PACKAGE_ROOT, data_dir: env.dataDir, data_dir_default: env.dataDirIsDefault, mcp_server_path: MCP_SERVER_PATH, export_dir: join(env.dataDir, "exports"), older_data: olderDataWaiting(env) }
  });
  return {
    orbit,
    async close() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      await store.close();
    }
  };
}
