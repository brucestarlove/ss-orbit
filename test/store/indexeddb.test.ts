// The IndexedDB adapter against the storage port's conformance suite, over
// fake-indexeddb. Each case gets a database of its own; the suite's second
// open() is a second store over the same database, as a second tab would
// have, sharing its locks (as tabs share Web Locks) and talking to it over a
// BroadcastChannel.

import "fake-indexeddb/auto";
import { describe, it } from "vitest";
import { createLocalLocks, openIndexedDbStore } from "../../src/adapters/indexeddb/index.ts";
import type { IndexedDbStore } from "../../src/adapters/indexeddb/index.ts";
import { registerBlobConformance, registerStoreConformance } from "../../src/store/conformance.ts";

let databases = 0;
const blobStores: IndexedDbStore[] = [];

registerStoreConformance({ describe, it }, "indexeddb", () => {
  const name = `orbit-conformance-${++databases}`;
  const locks = createLocalLocks();
  return {
    open: () => openIndexedDbStore({ name, locks }),
    dispose: () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = () => { resolve(); };
        request.onerror = () => { resolve(); };
        request.onblocked = () => { resolve(); };
      })
  };
});

registerBlobConformance({ describe, it }, "indexeddb", async () => {
  const store = await openIndexedDbStore({ name: `orbit-blobs-${++databases}`, channel: null });
  blobStores.push(store);
  return store.blobs;
});
