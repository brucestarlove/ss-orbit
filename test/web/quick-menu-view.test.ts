// What the quick menu shows from its state (web/src/quick-menu/state.ts,
// viewOf): the boards it lists and in what order, the columns it draws at each
// width and the phone tab in view. No React and no DOM.

import { describe, expect, it } from "vitest";
import { togglePin } from "../../web/src/quick-menu/config.ts";
import type { ConfigDoc, Section } from "../../web/src/quick-menu/config.ts";
import type { Layout, MenuBoard, MenuSession } from "../../web/src/quick-menu/model.ts";
import { initialState, viewOf } from "../../web/src/quick-menu/state.ts";
import type { Here, MenuState } from "../../web/src/quick-menu/state.ts";

const HERE: Here = { app: "orbit", place: "this-computer" };

const board = (slug: string, lastActiveAt: string | null, name = slug): MenuBoard => ({ id: `id-${slug}`, slug, name, lastActiveAt, colour: "#888" });

function state(patch: Partial<MenuState> = {}): MenuState {
  return { ...initialState(null), ...patch };
}

const pinned = (doc: ConfigDoc, ...slugs: string[]): ConfigDoc => slugs.reduce((d, board) => togglePin(d, { ...HERE, board }), doc);
const slugs = (boards: MenuBoard[]): string[] => boards.map((b) => b.slug);

describe("Recent Boards", () => {
  it("holds every board that isn't pinned, last active first, then boards never opened by name", () => {
    const boards = [
      board("never-b", null, "Bravo"),
      board("old", "2026-01-01T00:00:00.000Z"),
      board("pinned-one", "2026-06-01T00:00:00.000Z"),
      board("never-a", null, "Alpha"),
      board("newest", "2026-05-01T00:00:00.000Z"),
      board("middle", "2026-03-01T00:00:00.000Z"),
      board("garbled", "not a date", "Charlie")
    ];
    const view = viewOf(state({ boards, doc: pinned(state().doc, "pinned-one") }), "three", HERE);
    expect(slugs(view.recentBoards)).toEqual(["newest", "middle", "old", "never-a", "never-b", "garbled"]);
    expect(slugs(view.pinnedBoards)).toEqual(["pinned-one"]);
    expect(view.isPinned(boards[2] as MenuBoard)).toBe(true);
    expect(view.isPinned(boards[0] as MenuBoard)).toBe(false);
  });

  it("is not cut short: a long list of boards is all there", () => {
    const boards = Array.from({ length: 40 }, (_, i) => board(`b${String(i).padStart(2, "0")}`, new Date(Date.UTC(2026, 0, 1 + i)).toISOString()));
    const view = viewOf(state({ boards }), "two", HERE);
    expect(view.recentBoards).toHaveLength(40);
    expect(view.recentBoards[0]?.slug).toBe("b39");
  });

  it("boards active at the same moment fall back to their names, and the list is the same however the boards came", () => {
    const at = "2026-04-04T00:00:00.000Z";
    const boards = [board("z", at, "Zed"), board("a", at, "Ada"), board("m", at, "Mia")];
    expect(slugs(viewOf(state({ boards }), "two", HERE).recentBoards)).toEqual(["a", "m", "z"]);
    expect(slugs(viewOf(state({ boards: [...boards].reverse() }), "two", HERE).recentBoards)).toEqual(["a", "m", "z"]);
  });

  it("doesn't reorder the boards it was given", () => {
    const boards = [board("b", "2026-01-01T00:00:00.000Z"), board("a", "2026-02-01T00:00:00.000Z")];
    viewOf(state({ boards }), "two", HERE);
    expect(slugs(boards)).toEqual(["b", "a"]);
  });
});

describe("Pinned Boards", () => {
  it("lists this app and place's pins in pin order, leaving out a pin whose board is gone and another app's pins", () => {
    const boards = [board("a", null), board("b", null), board("c", null)];
    let doc = pinned(state().doc, "c", "gone", "a");
    doc = togglePin(doc, { app: "nebula", place: "cloud", board: "b" });
    const view = viewOf(state({ boards, doc }), "three", HERE);
    expect(slugs(view.pinnedBoards)).toEqual(["c", "a"]);
    expect(slugs(view.recentBoards), "a board pinned elsewhere is still this place's recent one").toEqual(["b"]);
  });
});

describe("the columns", () => {
  const ids = (columns: string[][]): string[][] => columns;

  it("the default is three columns on a wide window, and the same on a phone, where each is a tab", () => {
    for (const layout of ["three", "phone"] as Layout[]) {
      const view = viewOf(state(), layout, HERE);
      expect(ids(view.columns)).toEqual([["sessions"], ["pinned", "recent"], ["nebula"]]);
      expect(ids(view.displayColumns), layout).toEqual(ids(view.columns));
    }
    expect(viewOf(state(), "phone", HERE).mode).toBe("phone");
    expect(viewOf(state(), "three", HERE).mode).toBe("wide");
    expect(viewOf(state(), "two", HERE).mode).toBe("wide");
  });

  it("between 640 and 999 px the third column goes under the first", () => {
    const view = viewOf(state(), "two", HERE);
    expect(ids(view.columns), "the arrangement itself is unchanged").toEqual([["sessions"], ["pinned", "recent"], ["nebula"]]);
    expect(ids(view.displayColumns)).toEqual([["sessions", "nebula"], ["pinned", "recent"]]);
  });

  it("two columns on a mid-size window are left as they are, and a hidden section leaves the columns", () => {
    const sections = (doc: ConfigDoc, change: (list: Section[]) => Section[]): ConfigDoc => ({ ...doc, sections: change(viewOf(state({ doc }), "three", HERE).sections) });
    const hidden = sections(state().doc, (list) => list.map((s) => (s.id === "nebula" ? { ...s, visible: false } : s)));
    const view = viewOf(state({ doc: hidden }), "two", HERE);
    expect(ids(view.displayColumns)).toEqual([["sessions"], ["pinned", "recent"]]);
    expect(view.sections.find((s) => s.id === "nebula")?.visible, "hidden, still in the arrangement").toBe(false);
  });

  it("a phone's tab holding both board sections is one tab, and a tab past the last column shows the first", () => {
    const view = viewOf(state({ tab: 1 }), "phone", HERE);
    expect(view.tab).toBe(1);
    expect(ids(view.columns)[view.tab]).toEqual(["pinned", "recent"]);

    const hiddenBoards = { ...state().doc, sections: viewOf(state(), "three", HERE).sections.map((s) => (s.id === "recent" || s.id === "pinned" ? { ...s, visible: false } : s)) };
    const fewer = viewOf(state({ doc: hiddenBoards, tab: 2 }), "phone", HERE);
    expect(fewer.columns).toHaveLength(2);
    expect(fewer.tab, "tab 2 no longer exists").toBe(0);
  });
});

describe("sessions", () => {
  const session = (id: string, boardSlug: string, stateWord: MenuSession["state"]): MenuSession => ({
    id,
    board: { id: `id-${boardSlug}`, slug: boardSlug, name: boardSlug },
    agent: "Scout",
    unnamed: false,
    state: stateWord,
    reason: null,
    what: "",
    detail: "",
    card: null,
    at: "2026-01-01T00:00:00.000Z"
  });

  it("a dismissed session is hidden and counted, unless it now waits on the person and didn't when it was dismissed", () => {
    const sessions = [session("s1", "a", "working"), session("s2", "a", "working"), session("s3", "b", "waiting")];
    const dismissed = [{ id: "s1", state: "working" }, { id: "s2", state: "working" }, { id: "s3", state: "working" }];
    const view = viewOf(state({ sessions, dismissed }), "three", HERE);
    expect(view.shownSessions.map((s) => s.id), "the one that now waits comes back").toEqual(["s3"]);
    expect(view.hiddenCount).toBe(2);
    expect(view.waitingCount).toBe(1);
  });

  it("a board's activity puts an agent waiting before one working, and finished sessions say nothing", () => {
    const boards = [board("a", null), board("b", null), board("c", null)];
    const sessions = [session("w1", "a", "working"), session("w2", "a", "waiting"), session("f", "b", "finished")];
    const view = viewOf(state({ boards, sessions }), "three", HERE);
    expect(view.activity(boards[0] as MenuBoard)?.state).toBe("waiting");
    expect(view.activity(boards[1] as MenuBoard), "finished").toBeNull();
    expect(view.activity(boards[2] as MenuBoard), "nothing on it").toBeNull();
  });
});
