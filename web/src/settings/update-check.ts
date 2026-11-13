// Whether a newer Orbit is out. Once at start the app asks its Orbit
// (client.version()); if so, the Settings button shows a dot and a toast says
// so, once per version. Settings > Data's "Version & Updates" card reads the
// same answer and asks again with Check now.
//
// A host with no version check (the browser edition) refuses with not_found,
// and any other failure is swallowed too: the check is best effort.

import { useSyncExternalStore } from "react";
import type { VersionInfo } from "../../../src/client/types.ts";
import type { OrbitApp } from "../orbit/app.ts";
import { toast } from "../ui/toast.ts";

const TOAST_SEEN_KEY = "orbit:updateToastSeen";

let info: VersionInfo | null = null;
const listeners = new Set<() => void>();
const checked = new WeakSet<OrbitApp>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = (): VersionInfo | null => info;

/** Asks for the version (`force` checks again now). A failure keeps the last answer and returns null. */
export async function fetchVersionInfo(app: OrbitApp, { force = false }: { force?: boolean } = {}): Promise<VersionInfo | null> {
  try {
    const next = await app.client.version(force ? { refresh: true } : undefined);
    info = next;
    for (const listener of listeners) listener();
    return next;
  } catch {
    return null;
  }
}

function seen(): string | null {
  try {
    return localStorage.getItem(TOAST_SEEN_KEY);
  } catch {
    return null;
  }
}

function markSeen(version: string): void {
  try {
    localStorage.setItem(TOAST_SEEN_KEY, version);
  } catch {
    // Blocked storage: the toast may come again next visit.
  }
}

/** Checks once, after the board is up, whether a newer Orbit is out (best effort). */
export function checkForUpdate(app: OrbitApp): void {
  if (checked.has(app)) return;
  checked.add(app);
  void fetchVersionInfo(app).then((answer) => {
    if (!answer?.updateAvailable || !answer.latest) return;
    if (seen() === answer.latest) return;
    markSeen(answer.latest);
    // The toast's button opens Settings > Data, where the steps to update are.
    toast.info(`Orbit v${answer.latest} is available →`, {
      duration: 8000,
      action: { label: "Open Settings", onClick: () => void app.openSettings("data") }
    });
  });
}

/** The last version answer, or null before one came (or where there is none). */
export function useVersionInfo(): VersionInfo | null {
  return useSyncExternalStore(subscribe, snapshot);
}

/** Whether a newer Orbit is out, for the dot on Settings. */
export function useUpdateAvailable(): boolean {
  return Boolean(useVersionInfo()?.updateAvailable);
}
