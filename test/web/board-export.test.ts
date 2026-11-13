// @vitest-environment jsdom
// Settings' "Back up all boards" and the browser edition: the ZIP it
// downloads carries each board's images (their bytes), since a backup that
// leaves them out can't bring a board back whole. OrbitApp over the in-process
// client on the memory store, which has no copies of its own.

// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- the build's globals, a script file with nothing to import
/// <reference path="../../web/src/env.d.ts" />
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { openIndexedDbStore } from "../../src/adapters/indexeddb/index.ts";
import { localOwnerActor } from "../../src/core/actors.ts";
import { createOrbit } from "../../src/orbit.ts";
import { backUpAllBoards } from "../../web/src/lib/board-export.ts";
import { OrbitApp } from "../../web/src/orbit/app.ts";

vi.hoisted(() => {
  Object.assign(globalThis, { __ORBIT_EDITION__: "full", __ORBIT_VERSION__: "test" });
});

const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** Orbit over a store: a board with one image, backed up as Settings does; the ZIP's text. */
async function backedUpText(orbit: ReturnType<typeof createOrbit>): Promise<{ name: string; text: string }> {
  const client = orbit.client(localOwnerActor());
  await client.boards.create({ name: "Harbor", slug: "harbor" });
  const card = await client.tickets.create({ board: "harbor", title: "Relight the lamp" });
  await client.attachments.create(card.id, Uint8Array.from(Buffer.from(PNG_BASE64, "base64")), { mime_type: "image/png", original_name: "lamp.png" }, { board: "harbor" });
  const app = new OrbitApp(client);
  await app.load();

  const downloads: { name: string; blob: Blob }[] = [];
  const urls = new Map<string, Blob>();
  URL.createObjectURL = (blob: Blob | MediaSource): string => {
    const url = `blob:test/${String(urls.size)}`;
    urls.set(url, blob as Blob);
    return url;
  };
  URL.revokeObjectURL = (): void => undefined;
  HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement): void {
    downloads.push({ name: this.download, blob: urls.get(this.href) as Blob });
  };

  expect(await backUpAllBoards(app)).toBe(true);
  const [download] = downloads;
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === "string" ? reader.result : "");
    };
    reader.onerror = () => {
      reject(new Error("the ZIP could not be read"));
    };
    reader.readAsText(download?.blob as Blob);
  });
  return { name: download?.name ?? "", text };
}

describe("Back up all boards", () => {
  it("downloads a ZIP whose snapshot carries the image's bytes", async () => {
    const { name, text } = await backedUpText(createOrbit({ store: createMemoryStore(new MemoryData()), blobs: createMemoryBlobStore() }));
    expect(name).toMatch(/^orbit-boards-.*\.with-images\.zip$/);
    expect(text, "the image's bytes, in the snapshot").toContain(PNG_BASE64);
  });

  it("does the same in the browser edition's IndexedDB store, which has no copies of its own", async () => {
    const store = await openIndexedDbStore({ name: "orbit-backup-images" });
    expect(store.backups).toBeNull();
    const { text } = await backedUpText(createOrbit({ store, blobs: store.blobs }));
    expect(text).toContain(PNG_BASE64);
    await store.close();
  });
});
