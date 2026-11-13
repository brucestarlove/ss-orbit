/// <reference lib="dom" />
/**
 * The exclusive locks the IndexedDB adapter serialises a board's writes with.
 * In a browser they are Web Locks (`navigator.locks`), which hold across every
 * tab of the origin. `createLocalLocks()` is the same promise inside one
 * JavaScript realm, for tests and for a page that has no Web Locks.
 */

export interface Locks {
  /** Runs `body` once no other holder of `name` is running, and resolves with what it returns. */
  request<T>(name: string, body: () => Promise<T>): Promise<T>;
}

/** The browser's Web Locks, or null where there are none. */
export function webLocks(): Locks | null {
  const manager = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (!manager) return null;
  return {
    request: <T>(name: string, body: () => Promise<T>) => manager.request(name, () => body()) as Promise<T>
  };
}

/** Locks held in this realm only: first come, first served, per name. */
export function createLocalLocks(): Locks {
  const tails = new Map<string, Promise<void>>();
  return {
    async request(name, body) {
      const previous = tails.get(name) ?? Promise.resolve();
      let release = (): void => undefined;
      const done = new Promise<void>((resolve) => {
        release = resolve;
      });
      const tail = previous.then(() => done);
      tails.set(name, tail);
      await previous;
      try {
        return await body();
      } finally {
        release();
        if (tails.get(name) === tail) tails.delete(name);
      }
    }
  };
}
