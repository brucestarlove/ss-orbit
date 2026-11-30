// @vitest-environment jsdom
// The bell's reads of the notification list (web/src/bell/): which pages the
// panel asks for until it holds every waiting line, and when the counts are
// read again (after the board is read, when the tab is shown, one request at a
// time, and never on a timer: the list reads every board's recent events, and a
// host serving many people relies on it being read only then).

// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- the build's globals, a script file with nothing to import
/// <reference path="../../web/src/env.d.ts" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import type { StoreApi } from "zustand/vanilla";
import type { SharedNotification, SharedNotificationList } from "../../src/core/shared.ts";
import type { OrbitApp } from "../../web/src/orbit/app.ts";

vi.hoisted(() => {
  Object.assign(globalThis, { __ORBIT_EDITION__: "full", __ORBIT_VERSION__: "test" });
});

// The components, loaded by path: this project's own typecheck has no JSX (web/tsconfig.json checks it).
const BELL = "../../web/src/bell/Bell.tsx";
const PANEL = "../../web/src/bell/BellPanel.tsx";
interface Counts {
  unread: number;
  waiting: number;
}
const { watchCounts } = (await import(BELL)) as { watchCounts: (app: OrbitApp, set: (counts: Counts) => void) => () => void };
const { readList } = (await import(PANEL)) as { readList: (app: OrbitApp) => Promise<SharedNotificationList> };

type ListArgs = { limit?: number; next?: string | null };

const line = (id: string, waiting = false): SharedNotification => ({ id, waiting }) as unknown as SharedNotification;

/** A page of the list: lines, where the next page starts (null for the last) and the counts the whole list has. */
const page = (ids: string[], next: string | null, counts: Partial<SharedNotificationList> = {}, waitingIds: string[] = []): SharedNotificationList =>
  ({ items: ids.map((id) => line(id, waitingIds.includes(id))), next, unread: 0, waiting: 0, cursor: null, ...counts }) as unknown as SharedNotificationList;

const ids = (list: SharedNotificationList): string[] => list.items.map((item) => item.id);
const nums = (prefix: string, count: number): string[] => Array.from({ length: count }, (_, i) => `${prefix}${i}`);

describe("readList: the panel holds every waiting line", () => {
  function appServing(pages: Record<string, SharedNotificationList>): { app: OrbitApp; asked: ListArgs[] } {
    const asked: ListArgs[] = [];
    const list = vi.fn((args: ListArgs) => {
      asked.push(args);
      const found = pages[args.next ?? "first"];
      return found ? Promise.resolve(found) : Promise.reject(new Error(`no page ${args.next}`));
    });
    return { app: { client: { notifications: { list } } } as unknown as OrbitApp, asked };
  }

  it("a waiting line on the third page is paged in, and the lines keep their order", async () => {
    const { app, asked } = appServing({
      first: page(nums("a", 30), "p2", { waiting: 2, unread: 7, cursor: "cur" }, []),
      p2: page(nums("b", 100), "p3", {}, ["b5"]),
      p3: page(["c0", "c1"], null, {}, ["c1"])
    });
    const list = await readList(app);
    expect(asked.map((a) => a.next ?? null), "the pages, in turn").toEqual([null, "p2", "p3"]);
    expect(list.items.filter((item) => (item as { waiting?: boolean }).waiting).map((item) => item.id)).toEqual(["b5", "c1"]);
    expect(ids(list).slice(0, 3)).toEqual(["a0", "a1", "a2"]);
    expect(list.items).toHaveLength(132);
    expect(list.next, "the last page ended the list").toBeNull();
    expect(list.waiting, "the counts are the list's own").toBe(2);
    expect(list.unread).toBe(7);
    expect(list.cursor).toBe("cur");
  });

  it("stops paging once every waiting line the counts name is in hand, and says where the rest starts", async () => {
    const { app, asked } = appServing({
      first: page(nums("a", 30), "p2", { waiting: 1 }, ["a3"]),
      p2: page(nums("b", 100), null)
    });
    const list = await readList(app);
    expect(asked, "one request").toHaveLength(1);
    expect(list.next).toBe("p2");
    expect(list.items).toHaveLength(30);
  });

  it("asks once when nothing is waiting, however long the list is", async () => {
    const { app, asked } = appServing({ first: page(nums("a", 30), "p2", { waiting: 0 }), p2: page(nums("b", 100), null) });
    await readList(app);
    expect(asked).toHaveLength(1);
  });

  it("stops at 200 lines even if the counts name more waiting lines than it found", async () => {
    const { app, asked } = appServing({
      first: page(nums("a", 30), "p2", { waiting: 50 }),
      p2: page(nums("b", 100), "p3"),
      p3: page(nums("c", 100), "p4"),
      p4: page(nums("d", 100), null)
    });
    const list = await readList(app);
    expect(asked.map((a) => a.next ?? null)).toEqual([null, "p2", "p3"]);
    expect(list.items).toHaveLength(230);
    expect(list.next, "the page it didn't read").toBe("p4");
  });

  it("stops where the list ends when waiting lines the counts name can't be found", async () => {
    const { app, asked } = appServing({ first: page(["a0"], null, { waiting: 3 }) });
    const list = await readList(app);
    expect(asked).toHaveLength(1);
    expect(ids(list)).toEqual(["a0"]);
  });

  it("an older page that fails fails the read, so the panel says so instead of showing a list without the waiting line", async () => {
    const { app } = appServing({ first: page(nums("a", 30), "gone", { waiting: 1 }) });
    await expect(readList(app)).rejects.toThrow();
  });
});

describe("watchCounts: when the bell's counts are read", () => {
  let hidden = false;
  beforeEach(() => {
    vi.useFakeTimers();
    hidden = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(document, "hidden");
  });

  type Board = StoreApi<{ data: object | null; stream: string }>;

  /** An app whose notification list answers as `answer` says (or waits for the test to resolve it) and whose board is a store the test changes. */
  function bellApp(answer: (n: number) => Promise<Counts> = (n) => Promise.resolve({ unread: n, waiting: 0 })): { app: OrbitApp; calls: ListArgs[]; reads: () => number; board: Board; readBoard: () => void } {
    const calls: ListArgs[] = [];
    const list = vi.fn((args: ListArgs) => {
      calls.push(args);
      return answer(calls.length);
    });
    const board: Board = createStore(() => ({ data: {}, stream: "live" }));
    const app = { client: { notifications: { list } }, board } as unknown as OrbitApp;
    return { app, calls, reads: () => calls.length, board, readBoard: () => { board.setState({ data: {} }); } };
  }

  it("reads at once, with a request for one line, and says the counts", async () => {
    const { app, calls } = bellApp(() => Promise.resolve({ unread: 4, waiting: 2 }));
    const set = vi.fn();
    const stop = watchCounts(app, set);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([{ limit: 1 }]);
    expect(set).toHaveBeenCalledWith({ unread: 4, waiting: 2 });
    stop();
  });

  it("a burst of reads of the board is one read of the counts, after the burst has settled", async () => {
    const { app, reads, readBoard } = bellApp();
    const stop = watchCounts(app, vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    expect(reads()).toBe(1);

    for (let i = 0; i < 6; i++) {
      readBoard();
      await vi.advanceTimersByTimeAsync(400);
    }
    expect(reads(), "nothing while the burst goes on").toBe(1);
    await vi.advanceTimersByTimeAsync(1100);
    expect(reads(), "one for the burst").toBe(2);
    stop();
  });

  it("never reads on a timer: a quiet board for an hour adds no read, and a read of the board after it does", async () => {
    const { app, reads, readBoard } = bellApp();
    const stop = watchCounts(app, vi.fn());
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(reads()).toBe(1);
    readBoard();
    await vi.advanceTimersByTimeAsync(1100);
    expect(reads(), "control: the same wait after a change reads").toBe(2);
    stop();
  });

  it("a change to the board's other state (the stream's) is not a read of the board", async () => {
    const { app, reads, board, readBoard } = bellApp();
    const stop = watchCounts(app, vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    board.setState({ stream: "down" });
    await vi.advanceTimersByTimeAsync(3000);
    expect(reads()).toBe(1);
    readBoard();
    await vi.advanceTimersByTimeAsync(1100);
    expect(reads(), "control").toBe(2);
    stop();
  });

  it("one request at a time: a change heard while a read is out waits for it, and then makes one more", async () => {
    let release: (counts: Counts) => void = () => undefined;
    let inFlight = 0;
    let most = 0;
    const { app, reads, readBoard } = bellApp(
      () =>
        new Promise((resolve) => {
          inFlight += 1;
          most = Math.max(most, inFlight);
          release = (counts) => {
            inFlight -= 1;
            resolve(counts);
          };
        })
    );
    const set = vi.fn();
    const stop = watchCounts(app, set);
    await vi.advanceTimersByTimeAsync(0);
    expect(reads()).toBe(1);

    readBoard();
    await vi.advanceTimersByTimeAsync(1100);
    expect(reads(), "the first is still out: no second request").toBe(1);

    release({ unread: 1, waiting: 0 });
    await vi.advanceTimersByTimeAsync(1100);
    expect(reads(), "then one more").toBe(2);
    release({ unread: 2, waiting: 1 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(reads(), "and no more after it").toBe(2);
    expect(most).toBe(1);
    expect(set).toHaveBeenLastCalledWith({ unread: 2, waiting: 1 });
    stop();
  });

  it("reads when the tab is shown again, not when it is hidden", async () => {
    const { app, reads } = bellApp();
    const stop = watchCounts(app, vi.fn());
    await vi.advanceTimersByTimeAsync(0);

    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(3000);
    expect(reads(), "hidden").toBe(1);

    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(1100);
    expect(reads(), "shown").toBe(2);
    stop();
  });

  it("a read that fails leaves the last counts and the next change reads again", async () => {
    let n = 0;
    const { app, reads, readBoard } = bellApp(() => {
      n += 1;
      return n === 2 ? Promise.reject(new Error("down")) : Promise.resolve({ unread: n, waiting: 0 });
    });
    const set = vi.fn();
    const stop = watchCounts(app, set);
    await vi.advanceTimersByTimeAsync(0);
    expect(set).toHaveBeenCalledTimes(1);
    readBoard();
    await vi.advanceTimersByTimeAsync(1100);
    expect(reads()).toBe(2);
    expect(set, "the failed read said nothing").toHaveBeenCalledTimes(1);
    readBoard();
    await vi.advanceTimersByTimeAsync(1100);
    expect(set).toHaveBeenCalledTimes(2);
    expect(set).toHaveBeenLastCalledWith({ unread: 3, waiting: 0 });
    stop();
  });

  it("once stopped it reads nothing and says nothing, even for an answer still on its way", async () => {
    let release: (counts: Counts) => void = () => undefined;
    const { app, reads, readBoard } = bellApp(() => new Promise((resolve) => (release = resolve)));
    const set = vi.fn();
    const stop = watchCounts(app, set);
    await vi.advanceTimersByTimeAsync(0);
    readBoard();
    stop();
    release({ unread: 9, waiting: 9 });
    await vi.advanceTimersByTimeAsync(0);
    expect(set).not.toHaveBeenCalled();
    readBoard();
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(reads()).toBe(1);
  });
});
