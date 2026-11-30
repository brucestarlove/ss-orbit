// Served under a base path (`ORBIT_BASE_PATH=/orbit`, `createOrbitApp({ basePath })`), the answers
// Orbit shares with other apps (search with `format=starscape`, the notifications) give addresses
// that start with the prefix, since the Suite's shell opens them as they are; with no base path they
// start with `/`.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { localOwnerActor, namedAgentActor } from "../../src/core/actors.ts";
import { createOrbitApp } from "../../src/http/app.ts";
import { readEnv } from "../../src/node/env.ts";
import { createOrbit } from "../../src/orbit.ts";
import type { Orbit } from "../../src/orbit.ts";

const ORIGIN = "http://127.0.0.1:14401";
let orbit: Orbit;

beforeAll(async () => {
  orbit = createOrbit({ store: createMemoryStore(new MemoryData()), blobs: createMemoryBlobStore() });
  await orbit.client(localOwnerActor()).boards.create({ name: "Harbor", slug: "harbor" });
  // Someone else's card, so the person's notifications have a line.
  await orbit.client(namedAgentActor("crea")).tickets.create({ board: "harbor", title: "Beacon log" });
});

afterAll(async () => {
  await orbit.close();
});

/** Every `href` in an answer, however deep. */
function hrefsIn(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const item of value) hrefsIn(item, out);
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (key === "href" && typeof item === "string") out.push(item);
      else hrefsIn(item, out);
    }
  }
  return out;
}

async function sharedHrefs(basePath: string | undefined, prefix: string): Promise<{ notifications: string[]; search: string[] }> {
  const app = createOrbitApp(orbit, { version: "test", ...(basePath === undefined ? {} : { basePath }) });
  const get = async (path: string): Promise<unknown> => {
    const response = await app.fetch(new Request(`${ORIGIN}${prefix}${path}`));
    const text = await response.text();
    expect(response.status, `${prefix}${path}: ${text}`).toBe(200);
    return JSON.parse(text) as unknown;
  };
  return { notifications: hrefsIn(await get("/api/notifications")), search: hrefsIn(await get("/api/search/all?q=beacon&format=starscape")) };
}

describe("the shared answers' addresses", () => {
  it("start with the base path when Orbit is served under one", async () => {
    for (const basePath of ["/orbit", "/orbit/"]) {
      const { notifications, search } = await sharedHrefs(basePath, "/orbit");
      expect(notifications.length, `${basePath}: notifications`).toBeGreaterThanOrEqual(2);
      expect(search.length, `${basePath}: search`).toBeGreaterThanOrEqual(2);
      for (const href of [...notifications, ...search]) expect(href, basePath).toMatch(/^\/orbit\/#\/b\/harbor(\/t\/[^/]+)?$/);
    }
  });

  it("start with / when there is none, and ORBIT_BASE_PATH reaches the app as the option does", async () => {
    const { notifications, search } = await sharedHrefs(undefined, "");
    expect(notifications.length).toBeGreaterThanOrEqual(2);
    expect(search.length).toBeGreaterThanOrEqual(2);
    for (const href of [...notifications, ...search]) expect(href).toMatch(/^\/#\/b\/harbor(\/t\/[^/]+)?$/);

    const env = readEnv({ HOME: "/nonexistent-home", DATA_DIR: "/nonexistent-data", ORBIT_BASE_PATH: "/orbit" });
    const fromEnv = await sharedHrefs(env.basePath, "/orbit");
    for (const href of [...fromEnv.notifications, ...fromEnv.search]) expect(href).toMatch(/^\/orbit\/#\//);
  });
});
