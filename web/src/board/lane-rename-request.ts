// A request for a lane to open its name for editing, made from elsewhere in
// the app: a new Empty board lands with its one lane waiting for a name. A
// tiny store of its own, since the lane may not be on screen yet when the
// request is made.

import { useSyncExternalStore } from "react";

let requested = "";
const listeners = new Set<() => void>();

function announce(): void {
  for (const listener of listeners) listener();
}

/** Asks the lane with this id to open its name for editing as soon as it shows. */
export function requestLaneRename(laneId: string): void {
  requested = laneId;
  announce();
}

export function clearLaneRename(): void {
  if (!requested) return;
  requested = "";
  announce();
}

/** True while a rename was asked for this lane. */
export function useLaneRenameRequested(laneId: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => requested === laneId
  );
}
