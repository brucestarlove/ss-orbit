/// <reference lib="dom" />
/**
 * The board of the old browser preview (1.x and 2.0 before its rebuild kept
 * it in this origin's `starscape-orbit-preview` database), brought into the
 * browser edition once, so a person who tried Orbit here finds their board.
 * Its database is opened at the version it has and read in one read-only
 * transaction, so it stays as it was. A board nobody changed (the preview's
 * own welcome board, as it was made) isn't brought: the new edition has its
 * own. Whatever happens, it is decided once per origin.
 */

import { localOwnerActor } from "../core/actors.ts";
import { OLD_PREVIEW_FORMAT, fromOldPreview, importKeepingBoard } from "../core/snapshots.ts";
import type { Orbit } from "../orbit.ts";

export const OLD_PREVIEW_DB = "starscape-orbit-preview";
const DONE = "old_preview";
const STORES = ["boards", "states", "labels", "tickets", "ticket_labels", "comments", "relations", "board_entries", "events"] as const;

type Row = Record<string, unknown>;

/** The old database's stores, read whole; null when this origin has none. */
async function readOldPreview(): Promise<Record<string, Row[]> | null> {
  if (typeof indexedDB === "undefined" || typeof indexedDB.databases !== "function") return null;
  // Opening a database that isn't there would make it: look first.
  if (!(await indexedDB.databases()).some((db) => db.name === OLD_PREVIEW_DB)) return null;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(OLD_PREVIEW_DB);
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error("The old preview's database didn't open."));
    };
  });
  try {
    const names = STORES.filter((name) => db.objectStoreNames.contains(name));
    if (!names.length) return null;
    const tx = db.transaction(names, "readonly");
    const read = await Promise.all(
      names.map(
        (name) =>
          new Promise<[string, Row[]]>((resolve, reject) => {
            const request = tx.objectStore(name).getAll();
            request.onsuccess = () => {
              resolve([name, request.result as Row[]]);
            };
            request.onerror = () => {
              reject(request.error ?? new Error(`The old preview's ${name} didn't read.`));
            };
          })
      )
    );
    return Object.fromEntries(read);
  } finally {
    db.close();
  }
}

/** True when a person changed the board after the preview made it: any record newer than the board. */
function changedByAPerson(stores: Record<string, Row[]>, board: Row): boolean {
  const made = typeof board.created_at === "string" ? board.created_at : "";
  if ((stores.events ?? []).length) return true;
  return STORES.some((name) => (stores[name] ?? []).some((row) => [row.created_at, row.updated_at, row.struck_at, row.archived_at].some((at) => typeof at === "string" && at > made)));
}

/** Brings the old preview's board over, once per origin; says what it did (or null when it was decided before). */
export async function bringOldPreview(orbit: Orbit): Promise<string | null> {
  const c = orbit.context(localOwnerActor());
  if (await c.store.settings.get(DONE)) return null;
  const stores = await readOldPreview().catch(() => null);
  const board = stores?.boards?.[0];
  let outcome = "none";
  if (stores && board && changedByAPerson(stores, board)) {
    let slug = typeof board.slug === "string" && board.slug ? board.slug : "preview";
    for (let i = 2; await c.store.boards.bySlug(slug); i += 1) slug = `${typeof board.slug === "string" && board.slug ? board.slug : "preview"}-${i}`;
    const id = typeof board.id === "string" && board.id && !(await c.store.boards.get(board.id)) ? board.id : c.ids.next();
    await importKeepingBoard(c, fromOldPreview({ schema: OLD_PREVIEW_FORMAT, board, ...stores }), { id, slug });
    outcome = `brought:${slug}`;
  } else if (stores && board) {
    outcome = "unchanged";
  }
  await c.store.settings.set(DONE, JSON.stringify({ outcome, at: c.clock.now() }));
  return outcome;
}
