/**
 * Orbit as a library: `createOrbit({ store, blobs })` gives every use case,
 * acting as an actor, through one client (./client/types.ts), and every
 * board's committed changes. It touches nothing but the ports it is given,
 * so the same code runs on a server, in a CLI and in a browser tab.
 */

import { cleanTab, isAgent } from "./core/context.ts";
import type { Clock, Ctx, Deployment, Ids } from "./core/context.ts";
import type { Actor, BoardChange, Id } from "./core/model.ts";
import { createLocalClient } from "./client/local.ts";
import type { RepoSource, Transport } from "./commands/index.ts";
import type { HostServices, OrbitClient } from "./client/types.ts";
import type { BlobStore, OrbitStore } from "./store/types.ts";

export interface OrbitOptions {
  store: OrbitStore;
  blobs: BlobStore;
  /** Default: the system clock. */
  clock?: Clock;
  /** Default: crypto.randomUUID(). */
  ids?: Ids;
  /** Where this Orbit runs, for the person's own app; empty for a host without files. */
  deployment?: Partial<Deployment>;
  /** Called after each change that went through, with its board (a host's automatic backups). */
  changed?: (boardId: Id) => void;
  /** What the computer Orbit runs on can do: the version check, self-update, a folder picker. None by default. */
  host?: HostServices;
}

export interface ClientSession {
  transport?: Transport;
  shared?: boolean;
  board?: string | null;
  repo?: RepoSource | null;
  /**
   * The browser tab this client writes for (8 to 64 letters, digits, `-`
   * and `_`; anything else is dropped). A person's events record it and the
   * changes carry it back as `tab`, so a tab can skip what it wrote itself.
   * Ignored for an agent.
   */
  tab?: string | null;
}

export interface Orbit {
  /** Every use case, acting as `actor`, in this process: the in-process OrbitClient. */
  client(actor: Actor, session?: ClientSession): OrbitClient;
  /** The use cases' context for `actor`, for hosts that call the core directly. */
  context(actor: Actor): Ctx;
  /** One board's committed changes, from any process. Returns the function that stops. */
  watch(boardId: Id, listener: (change: BoardChange) => void): () => void;
  readonly deployment: Deployment;
  readonly host: HostServices;
  close(): Promise<void>;
}

const systemClock: Clock = { now: () => new Date().toISOString() };
const randomIds: Ids = { next: () => crypto.randomUUID() };

export function createOrbit(options: OrbitOptions): Orbit {
  const deployment: Deployment = { app_root: "", data_dir: "", data_dir_default: false, mcp_server_path: "", export_dir: "", older_data: false, ...options.deployment };
  const runtime = {
    store: options.store,
    blobs: options.blobs,
    clock: options.clock ?? systemClock,
    ids: options.ids ?? randomIds,
    deployment,
    changed: options.changed ?? (() => undefined)
  };
  const context = (actor: Actor): Ctx => ({ ...runtime, actor });
  const host = options.host ?? {};

  function watch(boardId: Id, listener: (change: BoardChange) => void): () => void {
    let stop: (() => void) | null = null;
    let stopped = false;
    void options.store.board(boardId).then(
      (data) => {
        if (!stopped) stop = data.watch(listener);
      },
      () => undefined
    );
    return () => {
      stopped = true;
      stop?.();
    };
  }

  return {
    client: (actor, session = {}) => {
      const { tab: given, ...rest } = session;
      const tab = isAgent(actor) ? undefined : cleanTab(given);
      return createLocalClient(tab ? { ...context(actor), tab } : context(actor), { ...rest, watch, host });
    },
    context,
    watch,
    deployment,
    host,
    close: () => options.store.close()
  };
}

export type { ChangesOptions, HostServices, ImageUrl, OrbitClient, StreamState, VersionInfo } from "./client/types.ts";
export type * from "./core/model.ts";
export { OrbitError, isOrbitError } from "./core/errors.ts";
export { localAgentActor, localOwnerActor, namedAgentActor } from "./core/actors.ts";
