// A person's change of a board's links is checked whole (`strictLinks`, run
// by `updateBoard`): any fault refuses the whole list with
// invalid_board_links and stores nothing; a list that passes is kept as sent,
// trimmed, its usable ids kept and a new id made for each link without one.
// Each limit is tried at the limit (accepted) and one past it (refused).

import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { localOwnerActor } from "../../src/core/actors.ts";
import type { BoardLink } from "../../src/core/model.ts";
import { createOrbit } from "../../src/orbit.ts";

type Client = ReturnType<ReturnType<typeof createOrbit>["client"]>;

const LINKS: BoardLink[] = [
  { id: "docs", name: "Docs", url: "https://example.com/docs" },
  { id: "chart", name: "Chart", url: "http://example.org/chart" }
];
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

let client: Client;

beforeEach(async () => {
  client = createOrbit({ store: createMemoryStore(new MemoryData()), blobs: createMemoryBlobStore() }).client(localOwnerActor());
  await client.boards.create({ name: "Harbor", slug: "harbor" });
  await client.boards.update("harbor", { links: LINKS });
});

const board = async (): Promise<{ links: unknown; updated_at: unknown; name: unknown }> => (await client.boards.export("harbor")).board as { links: unknown; updated_at: unknown; name: unknown };
const link = (n: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({ id: `l${String(n)}`, name: `Link ${String(n)}`, url: `https://example.com/${String(n)}`, ...over });
const many = (count: number): Record<string, unknown>[] => Array.from({ length: count }, (_, n) => link(n + 1));
/** An address of exactly `length` characters. */
const addressOf = (length: number): string => `https://example.com/${"a".repeat(length - "https://example.com/".length)}`;

describe("a person's change of a board's links", () => {
  const refusals: [string, unknown][] = [
    ["25 links", many(25)],
    ["a name of 61 characters", [link(1, { name: "n".repeat(61) })]],
    ["a name of spaces", [link(1, { name: "   " })]],
    ["no name", [{ id: "x", url: "https://example.com/" }]],
    ["a name that isn't text", [link(1, { name: 7 })]],
    ["no address", [{ id: "x", name: "Docs" }]],
    ["a javascript: address", [link(1, { url: "javascript:alert(1)" })]],
    ["a data: address", [link(1, { url: "data:text/html,hi" })]],
    ["an ftp: address", [link(1, { url: "ftp://example.com/file" })]],
    ["a mailto: address", [link(1, { url: "mailto:someone@example.com" })]],
    ["a relative address", [link(1, { url: "/admin" })]],
    ["an address without a scheme", [link(1, { url: "example.com/docs" })]],
    ["an address without the slashes after https:", [link(1, { url: "https:example.com" })]],
    ["an address with one slash after http:", [link(1, { url: "http:/example.com" })]],
    ["an address of 2,001 characters", [link(1, { url: addressOf(2001) })]],
    ["a repeated id", [link(1, { id: "same" }), link(2, { id: "same" })]],
    ["a link that isn't an object", ["https://example.com/"]],
    ["a null link", [null]],
    ["a list inside the list", [[link(1)]]],
    ["text for the list", "https://example.com/"],
    ["an object for the list", { 0: link(1) }],
    ["a number for the list", 3]
  ];

  it.each(refusals)("refuses %s whole with invalid_board_links, and stores nothing", async (_, links) => {
    const before = await board();
    await expect(client.boards.update("harbor", { links, name: "Renamed" })).rejects.toMatchObject({ code: "invalid_board_links" });
    expect(await board(), "the board as it was, its name too").toEqual(before);
    expect(before.links).toEqual(LINKS);
  });

  it("keeps a bare host address with its slashes, where the same host without them is refused", async () => {
    const saved = await client.boards.update("harbor", { links: [{ id: "bare", name: "Bare", url: "https://example.com" }] });
    expect(saved.links?.map((kept) => kept.id)).toEqual(["bare"]);
    expect((await board()).links, "stored as sent").toEqual([{ id: "bare", name: "Bare", url: "https://example.com" }]);
    await expect(client.boards.update("harbor", { links: [{ id: "bare", name: "Bare", url: "https:example.com" }] })).rejects.toMatchObject({ code: "invalid_board_links" });
    expect((await board()).links, "the refused list stored nothing").toEqual([{ id: "bare", name: "Bare", url: "https://example.com" }]);
  });

  it("takes each limit at the limit: 24 links, a name of 60, an address of 2,000, http and https", async () => {
    const atLimits = [
      ...many(21),
      link(22, { name: "n".repeat(60) }),
      link(23, { url: addressOf(2000) }),
      link(24, { url: "http://example.org/plain" })
    ];
    const saved = await client.boards.update("harbor", { links: atLimits });
    expect(saved.links).toEqual(atLimits);
    expect((await board()).links).toEqual(atLimits);
  });

  it("keeps names and addresses trimmed, usable ids as sent, and makes a new id for a missing or unusable one", async () => {
    const saved = await client.boards.update("harbor", {
      links: [
        { id: "kept", name: `  ${"n".repeat(60)}  `, url: "  https://example.com/kept  " },
        { name: "No id", url: "https://example.com/none" },
        { id: "not safe!", name: "Bad id", url: "https://example.com/bad" },
        { id: "", name: "Empty id", url: "https://example.com/empty" },
        { id: 5, name: "Number id", url: "https://example.com/number" }
      ]
    });
    const links = saved.links ?? [];
    expect(links.map(({ name, url }) => ({ name, url }))).toEqual([
      { name: "n".repeat(60), url: "https://example.com/kept" },
      { name: "No id", url: "https://example.com/none" },
      { name: "Bad id", url: "https://example.com/bad" },
      { name: "Empty id", url: "https://example.com/empty" },
      { name: "Number id", url: "https://example.com/number" }
    ]);
    expect(links[0]?.id, "a usable id is kept").toBe("kept");
    expect(links.slice(1).every((made) => SAFE_ID.test(made.id) && made.id !== "not safe!"), "made ids are short and safe").toBe(true);
    expect(new Set(links.map((made) => made.id)).size, "every id its own").toBe(5);
    expect((await board()).links).toEqual(links);
  });

  it("null puts the board back to never changed, and [] keeps an empty list", async () => {
    expect((await client.boards.update("harbor", { links: [] })).links).toEqual([]);
    expect((await board()).links).toEqual([]);
    expect((await client.boards.update("harbor", { links: null })).links).toBeNull();
    expect((await board()).links).toBeNull();
  });
});
