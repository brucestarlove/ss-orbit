// A board's links as imports carry them: leniently, so one odd link never
// stops a file. Whatever an export says about its links, the import goes
// ahead with the good ones (http and https, a name and an address within
// bounds, at most 24, each with an id of its own); a file with no `links`
// key (an older Orbit's export) gives a new board none and leaves a replaced
// board's own; a copy of a board brings its links.

import { describe, expect, it } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { localOwnerActor } from "../../src/core/actors.ts";
import type { BoardLink } from "../../src/core/model.ts";
import { createOrbit } from "../../src/orbit.ts";

type Snapshot = Record<string, unknown> & { board: Record<string, unknown> };

const LINKS: BoardLink[] = [
  { id: "docs", name: "Docs", url: "https://example.com/docs" },
  { id: "chart", name: "Chart", url: "http://example.org/chart?week=12" }
];

/** An Orbit in memory with board `harbor` (its links `LINKS`), and the person's client. */
async function orbitWithHarbor(): Promise<{ client: ReturnType<ReturnType<typeof createOrbit>["client"]>; exported: Snapshot }> {
  const orbit = createOrbit({ store: createMemoryStore(new MemoryData()), blobs: createMemoryBlobStore() });
  const client = orbit.client(localOwnerActor());
  await client.boards.create({ name: "Harbor", slug: "harbor" });
  await client.tickets.create({ board: "harbor", title: "Relight the lamp" });
  await client.boards.update("harbor", { links: LINKS });
  const exported = (await client.boards.export("harbor")) as Snapshot;
  return { client, exported };
}

const linksOf = async (client: Awaited<ReturnType<typeof orbitWithHarbor>>["client"], slug: string): Promise<unknown> => ((await client.boards.export(slug)) as Snapshot).board.links;

/** The export with its board's `links` set to `links`, or with no `links` key when it is `undefined`. */
function withLinks(exported: Snapshot, links: unknown): Snapshot {
  const board: Record<string, unknown> = { ...exported.board };
  if (links === undefined) delete board.links;
  else board.links = links;
  return { ...exported, board };
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

describe("an import's links", () => {
  it("from a hostile export: only its good links come, at most 24, each id kept when usable and new otherwise, and the import goes ahead", async () => {
    const { client, exported } = await orbitWithHarbor();
    const good = (n: number, id?: string): Record<string, unknown> => ({ ...(id === undefined ? {} : { id }), name: `Good ${String(n)}`, url: `https://example.com/${String(n)}` });
    const hostile = [
      good(1, "first"),
      { id: "script", name: "Script", url: "javascript:alert(1)" },
      { id: "data", name: "Data", url: "data:text/html,<b>hi</b>" },
      { id: "vb", name: "VB", url: "vbscript:msgbox(1)" },
      { id: "relative", name: "Relative", url: "/admin" },
      { id: "broken", name: "Broken", url: "https://[not-a-host" },
      { id: "long-name", name: "n".repeat(61), url: "https://example.com/long-name" },
      { id: "long-url", name: "Long", url: `https://example.com/${"u".repeat(2000)}` },
      { id: "blank", name: "   ", url: "https://example.com/blank" },
      { id: "number-name", name: 5, url: "https://example.com/five" },
      { id: "no-url", name: "No address" },
      "https://example.com/bare-string",
      42,
      null,
      [good(99, "nested")],
      good(2, "first"),
      good(3, "bad id!"),
      good(4),
      { ...good(5, "tidy"), extra: "<script>" },
      ...Array.from({ length: 25 }, (_, n) => good(n + 6, `more-${String(n + 6)}`))
    ];
    const imported = await client.boards.import({ create_new: true, slug: "hostile", snapshot: withLinks(exported, hostile) });
    expect(imported.imported_board_slug).toBe("hostile");
    const links = (await linksOf(client, "hostile")) as BoardLink[];
    expect(links.map((link) => link.name), "the good links, in order, at most 24").toEqual(Array.from({ length: 24 }, (_, n) => `Good ${String(n + 1)}`));
    expect(links.every((link) => Object.keys(link).sort().join() === "id,name,url"), "nothing but id, name and url").toBe(true);
    expect(links.every((link) => SAFE_ID.test(link.id)), "every id is a short safe one").toBe(true);
    expect(new Set(links.map((link) => link.id)).size, "no two share an id").toBe(24);
    expect(links[0]?.id, "a usable id is kept").toBe("first");
    expect(links.slice(1, 4).map((link) => link.id), "a repeated, bad or missing id is a new one").not.toContain("first");
    expect(links[1]?.id).not.toBe("bad id!");
    expect(links[4]?.id, "the next usable id is kept").toBe("tidy");
    expect((await client.bootstrap({ board: "hostile" })).tickets.map((card) => card.title), "the rest of the file came").toEqual(["Relight the lamp"]);
  });

  it("leave out a link without the slashes after its scheme, beside one that has them, and the import goes ahead", async () => {
    const { client, exported } = await orbitWithHarbor();
    const odd = [
      { id: "whole", name: "Whole", url: "https://example.com/whole" },
      { id: "no-slashes", name: "No slashes", url: "https:example.com/no-slashes" },
      { id: "one-slash", name: "One slash", url: "http:/example.com/one-slash" },
      { id: "bare", name: "Bare host", url: "https://example.com" }
    ];
    await client.boards.import({ create_new: true, slug: "slashes", snapshot: withLinks(exported, odd) });
    const links = (await linksOf(client, "slashes")) as BoardLink[];
    expect(links.map((link) => link.id), "the two with slashes come, in order, and nothing else").toEqual(["whole", "bare"]);
    expect(links.map((link) => link.url)).toEqual(["https://example.com/whole", "https://example.com"]);
  });

  it("that aren't a list read as none, and the import goes ahead", async () => {
    const { client, exported } = await orbitWithHarbor();
    for (const [n, odd] of ["https://example.com/a", { id: "docs", name: "Docs", url: "https://example.com/docs" }, 42, true, "", null].entries()) {
      const slug = `odd-${String(n)}`;
      await client.boards.import({ create_new: true, slug, snapshot: withLinks(exported, odd) });
      expect(await linksOf(client, slug), JSON.stringify(odd)).toBeNull();
    }
  });

  it("are none on a new board from a file without the key, and the board's own on a replace from one", async () => {
    const { client, exported } = await orbitWithHarbor();
    await client.boards.import({ create_new: true, slug: "older", snapshot: withLinks(exported, undefined) });
    expect(await linksOf(client, "older"), "a new board from an older export").toBeNull();
    await client.boards.import({ board: "harbor", replace_existing: true, snapshot: withLinks(exported, undefined) });
    expect(await linksOf(client, "harbor"), "a replace from an older export keeps the board's").toEqual(LINKS);
  });

  it("are the file's on a replace from a file with the key, null included", async () => {
    const { client, exported } = await orbitWithHarbor();
    const theirs = [{ id: "other", name: "Other", url: "https://example.net/other" }];
    await client.boards.import({ board: "harbor", replace_existing: true, snapshot: withLinks(exported, theirs) });
    expect(await linksOf(client, "harbor"), "the file's list").toEqual(theirs);
    await client.boards.import({ board: "harbor", replace_existing: true, snapshot: withLinks(exported, null) });
    expect(await linksOf(client, "harbor"), "the file's null").toBeNull();
  });

  it("come with a copy of the board, ids and all", async () => {
    const { client, exported } = await orbitWithHarbor();
    expect(exported.board.links, "the export carries them").toEqual(LINKS);
    await client.boards.import({ create_new: true, slug: "harbor-copy", snapshot: exported });
    expect(await linksOf(client, "harbor-copy")).toEqual(LINKS);
    expect(await linksOf(client, "harbor"), "the original keeps its own").toEqual(LINKS);
  });
});
