// The browser edition: Orbit's own core in this page, over IndexedDB.

import { openBrowserOrbit } from "../../../src/browser/in-page.ts";
import type { OrbitClient } from "../../../src/client/types.ts";
import { version } from "../config.ts";
import { tabId } from "../lib/tab.ts";

export async function openClient(): Promise<OrbitClient> {
  return (await openBrowserOrbit({ version, tab: tabId })).client;
}
