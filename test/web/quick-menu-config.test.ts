// The quick menu's saved arrangement (starscape.quickMenu.config), which every
// app on the Suite reads and writes: the earlier default shows as today's and
// is left as stored; any other arrangement shows as it was saved; what this app
// doesn't understand (sections, fields) is kept when it writes back.
// web/src/quick-menu/config.ts, over a storage stub: no browser.

import { describe, expect, it, vi } from "vitest";
import { CONFIG_KEY, defaultSections, readConfig, sectionsOf, togglePin, updateConfig, withSections } from "../../web/src/quick-menu/config.ts";
import type { ConfigDoc, ConfigStorage } from "../../web/src/quick-menu/config.ts";

/** A storage holding `stored` under the config's key; `setItem` is watched. */
function storageWith(stored: unknown): { storage: NonNullable<ConfigStorage>; setItem: ReturnType<typeof vi.fn>; text: () => string | null } {
  const map = new Map<string, string>();
  if (stored !== undefined) map.set(CONFIG_KEY, JSON.stringify(stored));
  const setItem = vi.fn((key: string, value: string) => void map.set(key, value));
  return { storage: { getItem: (key: string) => map.get(key) ?? null, setItem }, setItem, text: () => map.get(CONFIG_KEY) ?? null };
}

const stored = (sections: unknown): Record<string, unknown> => ({ version: 1, updatedAt: "2026-01-01T00:00:00.000Z", style: "columns", sections, pins: [] });

/** The arrangement before the boards moved to one column, as an earlier build saved it whole. */
const earlier = (): Record<string, unknown>[] => [
  { id: "sessions", visible: true, column: 1 },
  { id: "pinned", visible: true, column: 2 },
  { id: "nebula", visible: true, column: 2 },
  { id: "recent", visible: true, column: 3 }
];

const shown = (doc: ConfigDoc): string[] => sectionsOf(doc).map((s) => `${s.id}:${s.column}${s.visible ? "" : ":hidden"}`);

describe("a stored arrangement that is exactly the earlier default", () => {
  it("shows as today's default, and reading it writes nothing", () => {
    const { storage, setItem, text } = storageWith(stored(earlier()));
    const before = text();
    const { doc, writable } = readConfig(storage);
    expect(writable).toBe(true);
    expect(sectionsOf(doc)).toEqual(defaultSections());
    expect(shown(doc), "the default's columns, not the earlier ones").toEqual(["sessions:1", "pinned:2", "recent:2", "nebula:3"]);
    expect(setItem).not.toHaveBeenCalled();
    expect(text()).toBe(before);
  });

  it("is not rewritten by a change that leaves the arrangement alone (a pin), and is the person's own once they move a section", () => {
    const { storage, text } = storageWith(stored(earlier()));
    updateConfig(storage, (doc) => togglePin(doc, { app: "orbit", place: "p", board: "harbor" }));
    expect((JSON.parse(text() ?? "{}") as { sections: unknown }).sections, "the pin's save leaves the sections as they were stored").toEqual(earlier());

    const moved = updateConfig(storage, (doc) => withSections(doc, sectionsOf(doc).reverse()));
    expect(moved.ok).toBe(true);
    const saved = JSON.parse(text() ?? "{}") as { sections: { id: string }[] };
    expect(saved.sections.map((s) => s.id), "what they changed is what is stored").toEqual(["nebula", "recent", "pinned", "sessions"]);
    expect(shown(readConfig(storage).doc), "and it shows as they left it").toEqual(["nebula:3", "recent:2", "pinned:2", "sessions:1"]);
  });

  it.each([
    ["with an extra field on one entry", (list: Record<string, unknown>[]) => list.map((e, i) => (i === 1 ? { ...e, note: "kept" } : e)), ["sessions:1", "pinned:2", "nebula:2", "recent:3"]],
    ["with one section hidden", (list: Record<string, unknown>[]) => list.map((e, i) => (i === 2 ? { ...e, visible: false } : e)), ["sessions:1", "pinned:2", "nebula:2:hidden", "recent:3"]],
    ["with the sections in another order", (list: Record<string, unknown>[]) => [list[0], list[3], list[1], list[2]] as Record<string, unknown>[], ["sessions:1", "recent:3", "pinned:2", "nebula:2"]],
    ["with one section in another column", (list: Record<string, unknown>[]) => list.map((e, i) => (i === 3 ? { ...e, column: 2 } : e)), ["sessions:1", "pinned:2", "nebula:2", "recent:2"]],
    ["with an entry another app added", (list: Record<string, unknown>[]) => [...list, { id: "other-app-section", visible: true, column: 1 }], ["sessions:1", "pinned:2", "nebula:2", "recent:3"]]
  ])("any other stored arrangement shows as it was saved: the earlier default %s", (_name, change, want) => {
    const { doc } = readConfig(storageWith(stored(change(earlier()))).storage);
    expect(shown(doc)).toEqual(want);
  });
});

describe("unknown sections and fields", () => {
  const custom = (): Record<string, unknown> => ({
    ...stored([
      { id: "other-app-section", visible: true, column: 2, colour: "teal" },
      { id: "pinned", visible: true, column: 2, future: { deep: [1, 2] } },
      { id: "sessions", visible: false, column: 1, future: "kept too" }
    ]),
    somethingNew: { by: "another app" }
  });

  it("sectionsOf shows only the known ones, as copies that carry their unknown fields", () => {
    const { doc } = readConfig(storageWith(custom()).storage);
    const got = sectionsOf(doc);
    expect(got.map((s) => s.id)).toEqual(["pinned", "sessions", "nebula", "recent"]);
    expect(got[0]?.future).toEqual({ deep: [1, 2] });
    expect(got[1]?.future).toBe("kept too");
    expect(got[1]?.visible).toBe(false);
    const stored = doc.sections?.[1] as Record<string, unknown>;
    expect(got[0], "a copy, so a move can't edit the stored list in place").not.toBe(stored);
  });

  it("a section the stored arrangement lacks takes the earlier default's column, after the ones it has", () => {
    const { doc } = readConfig(storageWith(custom()).storage);
    expect(shown(doc)).toEqual(["pinned:2", "sessions:1:hidden", "nebula:2", "recent:3"]);
  });

  it("a repeated section, an entry that is no object and a column that is no column are made safe, not shown twice", () => {
    const messy = stored([{ id: "recent", visible: true, column: 9 }, "nonsense", null, { id: "recent", visible: true, column: 1 }, { id: "sessions", column: 1 }]);
    const { doc } = readConfig(storageWith(messy).storage);
    expect(shown(doc)).toEqual(["recent:3", "sessions:1", "pinned:2", "nebula:2"]);
  });

  it("withSections puts the shown sections in their new order, keeps unknown entries in their slots and every unknown field, and saves them through updateConfig", () => {
    const { storage, text } = storageWith(custom());
    const result = updateConfig(storage, (doc) => withSections(doc, sectionsOf(doc).reverse()), "2026-02-02T00:00:00.000Z");
    expect(result.ok).toBe(true);
    const saved = JSON.parse(text() ?? "{}") as { sections: Record<string, unknown>[]; somethingNew: unknown; updatedAt: string };
    expect(saved.somethingNew, "an unknown top-level field").toEqual({ by: "another app" });
    expect(saved.sections[0], "the other app's section still stands first, untouched").toEqual({ id: "other-app-section", visible: true, column: 2, colour: "teal" });
    expect(saved.sections.map((s) => s.id)).toEqual(["other-app-section", "recent", "nebula", "sessions", "pinned"]);
    expect(saved.sections.find((s) => s.id === "pinned")?.future, "an unknown field on a known section").toEqual({ deep: [1, 2] });
    expect(saved.sections.find((s) => s.id === "sessions")?.future).toBe("kept too");
    expect(saved.updatedAt).toBe("2026-02-02T00:00:00.000Z");
  });

  it("a pin keeps the unknown top-level fields and every pin that isn't this app's", () => {
    const base: Record<string, unknown> = { ...custom(), pins: [{ app: "nebula", place: "cloud", board: "elsewhere" }] };
    const { storage, text } = storageWith(base);
    updateConfig(storage, (doc) => togglePin(doc, { app: "orbit", place: "p", board: "harbor" }));
    const saved = JSON.parse(text() ?? "{}") as { pins: unknown[]; somethingNew: unknown; sections: unknown[] };
    expect(saved.pins).toEqual([{ app: "nebula", place: "cloud", board: "elsewhere" }, { app: "orbit", place: "p", board: "harbor" }]);
    expect(saved.somethingNew).toEqual({ by: "another app" });
    expect(saved.sections).toEqual(base.sections);
  });

  it("a copy from a newer version shows the defaults and is never written over", () => {
    const newer = { ...custom(), version: 2 };
    const { storage, setItem, text } = storageWith(newer);
    const before = text();
    const { doc, writable } = readConfig(storage);
    expect(writable).toBe(false);
    expect(sectionsOf(doc)).toEqual(defaultSections());
    const result = updateConfig(storage, (d) => togglePin(d, { app: "orbit", place: "p", board: "harbor" }));
    expect(result.ok).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
    expect(text()).toBe(before);
  });
});
