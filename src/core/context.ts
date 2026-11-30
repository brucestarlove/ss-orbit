/**
 * What every use case runs with: the ports (storage, bytes, a clock and ids),
 * who is acting, and, for a use case on one board, that board. The core never
 * reaches for anything else, so the same code runs on a server, in a CLI and
 * in a browser tab.
 */

import { OrbitError } from "./errors.ts";
import type { Actor, Id, RegisteredBoard, Timestamp } from "./model.ts";
import type { BlobStore, BoardStore, OrbitStore } from "../store/types.ts";

export interface Clock {
  now(): Timestamp;
}

export interface Ids {
  next(): Id;
}

/**
 * Where this Orbit runs, for the person's own app (the Settings screen builds
 * its agent-connection command from it). Never shown to an agent. A host that
 * runs no files (the browser edition) leaves the paths empty.
 */
export interface Deployment {
  app_root: string;
  data_dir: string;
  /** True when Orbit uses its default data folder, which an agent's `orbit mcp` finds without being told. */
  data_dir_default: boolean;
  mcp_server_path: string;
  export_dir: string;
  /**
   * True when an older Orbit's boards wait in its default folder for `orbit
   * migrate`, so an empty Orbit can say how to bring them. Its path is never
   * shown to an agent.
   */
  older_data: boolean;
}

export interface Runtime {
  readonly store: OrbitStore;
  readonly blobs: BlobStore;
  readonly clock: Clock;
  readonly ids: Ids;
  readonly deployment: Deployment;
  /** Called after each change that went through, with its board (automatic backups). */
  readonly changed: (boardId: Id) => void;
}

export interface Ctx extends Runtime {
  readonly actor: Actor;
  /**
   * The browser tab a person's write comes from (the web app makes one per
   * page load), recorded on its events so that tab can tell its own changes
   * from everyone else's, the person's other devices included. Never identity
   * and never a permission; an agent's write carries none.
   */
  readonly tab?: string;
}

/**
 * A tab's id as Orbit keeps it: 8 to 64 letters, digits, `-` and `_`.
 * Anything else is dropped as if absent, never refused, since a write must
 * not fail over a hint for the screen.
 */
export function cleanTab(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : undefined;
}

/** A use case on one board: the board as the directory lists it, and its data. */
export interface BoardCtx extends Ctx {
  readonly board: RegisteredBoard;
  readonly data: BoardStore;
}

/** True when an agent is asking: its answers carry no server paths. */
export function isAgent(actor: Actor): boolean {
  return actor.type === "agent";
}

/** The context for one board, as the directory lists it. */
export async function onBoard(c: Ctx, board: RegisteredBoard): Promise<BoardCtx> {
  return { ...c, board, data: await c.store.board(board.id) };
}

/** A board by its id or slug, or null. */
export async function findBoard(c: Ctx, ident: string): Promise<RegisteredBoard | null> {
  return (await c.store.boards.get(ident)) ?? (await c.store.boards.bySlug(ident));
}

/** A board named by id first, then slug; null when neither is given; `board_not_found` when one is given and unknown. */
export async function boardFromHints(c: Ctx, id: string | null | undefined, slug: string | null | undefined): Promise<RegisteredBoard | null> {
  if (id) {
    const row = await c.store.boards.get(id);
    if (!row) throw new OrbitError("board_not_found");
    return row;
  }
  if (slug) {
    const row = await c.store.boards.bySlug(slug);
    if (!row) throw new OrbitError("board_not_found");
    return row;
  }
  return null;
}

/** The board holding a record, looked for on `hint` first; `notFound` when no board has it. */
export async function boardHolding(c: Ctx, kind: "state" | "ticket" | "entry" | "relation", id: string, hint: RegisteredBoard | null, notFound: "state_not_found" | "ticket_not_found" | "board_entry_not_found" | "relation_not_found"): Promise<BoardCtx> {
  const row = await c.store.locate(kind, id, hint?.id);
  if (!row) throw new OrbitError(notFound);
  return onBoard(c, row);
}
