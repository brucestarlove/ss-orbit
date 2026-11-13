// The memory adapter against the storage port's conformance suite. Two stores
// opened over one MemoryData are two processes over one data folder.

import { describe, it } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { registerBlobConformance, registerStoreConformance } from "../../src/store/conformance.ts";

registerStoreConformance({ describe, it }, "memory", () => {
  const data = new MemoryData();
  return { open: () => Promise.resolve(createMemoryStore(data)) };
});

registerBlobConformance({ describe, it }, "memory", () => createMemoryBlobStore());
