/**
 * Wraps any OrbitStore so a chosen call fails with a chosen error: storage
 * busy, the disk full, a conflict. Tests of the core and the transports use it
 * to cause the failures a real database rarely shows on demand, and to see
 * what Orbit answers then.
 *
 *   const store = faultyStore(createMemoryStore(), [
 *     { at: "events.append", error: () => new OrbitError("storage_full") }
 *   ]);
 *
 * A call's path is the method's name under its owner, as the port names it:
 * `board`, `boards.create`, `board.write`, `tickets.create`,
 * `events.append`... Calls made inside a write have `inWrite` set. Every call
 * that passes through is recorded in `calls`, in order.
 */

import type { OrbitStore } from "../../src/store/types.ts";

export interface Call {
  path: string;
  args: readonly unknown[];
  inWrite: boolean;
}

export interface Fault {
  /** The call's path, or a test of the call. */
  at: string | ((call: Call) => boolean);
  error: () => Error;
  /** Skip this many matching calls first. */
  after?: number;
  /** Fail this many matching calls, then let them through (default: every one). */
  times?: number;
}

export type FaultyStore = OrbitStore & { readonly calls: Call[] };

type AnyFunction = (...args: unknown[]) => unknown;

const isObject = (value: unknown): value is Record<PropertyKey, unknown> => typeof value === "object" && value !== null;

export function faultyStore(store: OrbitStore, faults: readonly Fault[] = []): FaultyStore {
  const calls: Call[] = [];
  const seen = faults.map(() => 0);

  function failure(call: Call): Error | null {
    for (const [index, fault] of faults.entries()) {
      const matches = typeof fault.at === "string" ? fault.at === call.path : fault.at(call);
      if (!matches) continue;
      const count = (seen[index] ?? 0) + 1;
      seen[index] = count;
      const skip = fault.after ?? 0;
      if (count > skip && (fault.times === undefined || count <= skip + fault.times)) return fault.error();
    }
    return null;
  }

  /** The body of a read, a write or a board's first write, given wrapped access. */
  function wrapBody(body: unknown, inWrite: boolean): unknown {
    if (typeof body !== "function") return body;
    return (access: unknown) => (body as AnyFunction)(wrap(access, "", inWrite));
  }

  function wrap<T>(target: T, prefix: string, inWrite: boolean): T {
    if (!isObject(target)) return target;
    return new Proxy(target, {
      get(object, property, receiver) {
        const value: unknown = Reflect.get(object, property, receiver);
        if (typeof property === "symbol") return value;
        const path = `${prefix}${property}`;
        if (typeof value === "function") {
          return (...args: unknown[]) => {
            const call: Call = { path, args, inWrite };
            calls.push(call);
            const error = failure(call);
            if (error) return Promise.reject(error);
            const writes = path === "board.write" || path === "boards.create";
            const passed = path === "board.read" || path === "board.write" ? [wrapBody(args[0], writes), ...args.slice(1)]
              : path === "boards.create" ? [args[0], wrapBody(args[1], true), ...args.slice(2)]
              : args;
            const result: unknown = (value as AnyFunction).apply(object, passed);
            // A board's store answers calls named board.read, board.write and board.watch.
            if (path === "board" && result instanceof Promise) return result.then((board: unknown) => wrap(board, "board.", false));
            return result;
          };
        }
        if (isObject(value)) return wrap(value, `${path}.`, inWrite);
        return value;
      }
    });
  }

  const wrapped = wrap(store, "", false);
  return Object.assign(Object.create(wrapped) as OrbitStore, { calls });
}
