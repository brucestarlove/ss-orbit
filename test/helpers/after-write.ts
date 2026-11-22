/**
 * Wraps any OrbitStore so that, once, right after a chosen board's next write
 * has committed, a callback runs: what a second tab or an agent does between
 * two steps of an operation that spans boards. The write's own answer is
 * returned after the callback finishes, so the operation under test only
 * goes on once the callback's change is stored.
 *
 *   const store = afterWrite(sqlite, targetId, () => client.comments.create(...));
 */

import type { OrbitStore } from "../../src/store/types.ts";

type AnyFunction = (...args: unknown[]) => unknown;

const bound = (target: object, property: string | symbol): unknown => {
  const value: unknown = Reflect.get(target, property);
  return typeof value === "function" ? (value as AnyFunction).bind(target) : value;
};

export function afterWrite(store: OrbitStore, boardId: string, then: () => Promise<unknown>): OrbitStore {
  let done = false;
  return new Proxy(store, {
    get(target, property) {
      if (property !== "board") return bound(target, property);
      return async (id: string) => {
        const board = await target.board(id);
        if (id !== boardId) return board;
        return new Proxy(board, {
          get(inner, name) {
            if (name !== "write") return bound(inner, name);
            return async (body: never) => {
              const result = await inner.write(body);
              if (!done) {
                done = true;
                await then();
              }
              return result;
            };
          }
        });
      };
    }
  });
}
