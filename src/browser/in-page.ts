/// <reference lib="dom" />
/**
 * The browser edition: Orbit's own core in the page, over IndexedDB, with
 * no server. `openBrowserOrbit()` opens the store, Orbit and its HTTP app,
 * and gives a `fetch` that answers the JSON API in the page (app.fetch) and
 * an OrbitClient over it. The web app sends its requests there as it would
 * to `orbit run`; the event stream works the same way, through app.fetch.
 *
 * What a browser can't do stays off: agents (MCP), the folder picker,
 * self-update. The version is the build's, with no check for a newer one.
 */

import { openIndexedDbStore } from "../adapters/indexeddb/index.ts";
import { createLocalLocks, webLocks } from "../adapters/indexeddb/locks.ts";
import { createHttpClient } from "../client/http.ts";
import type { OrbitClient, VersionInfo } from "../client/types.ts";
import { createOrbitApp } from "../http/app.ts";
import type { OrbitApp } from "../http/app.ts";
import { createOrbit } from "../orbit.ts";
import type { Orbit } from "../orbit.ts";
import { bringOldPreview } from "./old-preview.ts";
import { seedPreviewBoard } from "./preview-board.ts";

export interface BrowserOrbit {
  orbit: Orbit;
  app: OrbitApp;
  /** The JSON API, answered in this page. */
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  /** The OrbitClient over that fetch: images as object URLs, changes through the event stream. */
  client: OrbitClient;
  close(): Promise<void>;
}

export interface BrowserOrbitOptions {
  /** The build's version, for Help and /api/version. */
  version: string;
  /** The IndexedDB database. Default: `orbit`. */
  name?: string;
  /** Make the welcome board when there are no boards. Default: true. */
  seed?: boolean;
  /** This tab's id, sent with each request as the server's web app sends it: tabs of one browser share the boards, and each tells its own writes from the others'. */
  tab?: string;
}

export async function openBrowserOrbit(options: BrowserOrbitOptions): Promise<BrowserOrbit> {
  const locks = webLocks() ?? createLocalLocks();
  const store = await openIndexedDbStore({ locks, ...(options.name ? { name: options.name } : {}) });
  const version: VersionInfo = {
    current: options.version,
    deployMode: "browser",
    selfUpdate: false,
    repoUrl: "",
    changesUrl: "",
    enabled: false,
    latest: null,
    updateAvailable: false,
    error: null,
    checkedAt: null
  };
  const orbit = createOrbit({ store, blobs: store.blobs, host: { version: () => Promise.resolve(version) } });
  const app = createOrbitApp(orbit, { version: options.version });
  if (options.seed !== false) {
    // The old preview's board first (once per origin), so a person who used it finds it instead of a welcome board.
    await locks.request("orbit-browser-edition:seed", async () => {
      await bringOldPreview(orbit).catch(() => null);
    });
    await seedPreviewBoard(orbit, locks);
  }
  const inPage = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => app.fetch(new Request(input, init));
  const client = createHttpClient({ baseUrl: location.origin, fetch: inPage, images: "object", tab: options.tab });
  return { orbit, app, fetch: inPage, client, close: () => orbit.close() };
}
