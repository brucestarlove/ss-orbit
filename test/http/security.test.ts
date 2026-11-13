// What a security review found, each pinned where it was found, on a real
// install (the SQLite adapter on a data folder) through the
// JSON API, as a browser or an agent reaches it:
//
// - An attachment never runs in Orbit's origin. Its content comes with
//   nosniff and a sandboxing policy; new images are raster types only (an SVG
//   is refused); an import's images are sniffed, and an SVG or a file that
//   isn't what it says is kept as a download only, as is one already stored
//   as SVG.
// - A board's export carries its own cross-board links; replacing
//   a board from its own export brings them back and writes nothing onto
//   other boards; an import elsewhere keeps a link only when both cards are
//   there, and says how many it dropped.
// - One board's missing file never stops another board's card from
//   listing its relations.
// - An agent's export leaves out comments hidden from AI and says
//   how many; a replace from such an export is refused, and an agent can't
//   replace a board at all. A file that has the marker replaces a board only
//   when it is exactly the number 0. The core refuses an agent's replace,
//   whatever the transport.
// - An agent can't delete a board, through the JSON API or a host's
//   in-process client; the person still can.
// - An imported label keeps its colour only when it is #rgb or #rrggbb.
// - An agent can't start a self-update.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localOwnerActor, namedAgentActor } from "../../src/core/actors.ts";
import { findBoard, onBoard } from "../../src/core/context.ts";
import { importReplacing } from "../../src/core/snapshots.ts";
import { createOrbitApp } from "../../src/http/app.ts";
import type { OrbitApp } from "../../src/http/app.ts";
import { readEnv } from "../../src/node/env.ts";
import { openLocalOrbit } from "../../src/node/local.ts";
import type { LocalOrbit } from "../../src/node/local.ts";

type Row = Record<string, unknown>;

const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-security");
mkdirSync(base, { recursive: true });
const root = mkdtempSync(join(base, "run-"));
let local: LocalOrbit;
let app: OrbitApp;
let updates = 0;

const AGENT = { "x-orbit-actor-type": "agent", "x-orbit-agent-name": "crea" };

async function call(method: string, path: string, options: { body?: unknown; raw?: { bytes: Uint8Array; type: string; name?: string }; headers?: Record<string, string> } = {}): Promise<{ status: number; headers: Headers; text: string; json: Row }> {
  const headers: Record<string, string> = { ...options.headers };
  let body: BodyInit | undefined;
  if (options.raw) {
    headers["content-type"] = options.raw.type;
    if (options.raw.name) headers["x-file-name"] = options.raw.name;
    body = options.raw.bytes as Uint8Array<ArrayBuffer>;
  } else if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const response = await app.fetch(new Request(`http://127.0.0.1:13701${path}`, { method, headers, ...(body === undefined ? {} : { body }) }));
  const text = await response.text();
  let json: Row = {};
  try {
    json = JSON.parse(text) as Row;
  } catch {
    // An attachment's bytes.
  }
  return { status: response.status, headers: response.headers, text, json };
}

/** A PNG of one pixel. */
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
/** A script SVG: it makes a board through the API when it runs as a page. */
const SVG = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><script><![CDATA[fetch('/api/boards',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'pwned-by-svg'})})]]></script><rect width="200" height="100" fill="#4af"/></svg>`
);

const TID = "11111111-2222-4333-8444-555555555555";
const SID = "99999999-2222-4333-8444-555555555555";

/** A board's export as a stranger would send one: a card whose image is `bytes`, declared as `mime`. */
function strangerExport(slug: string, images: { id: string; name: string; mime: string; bytes: Uint8Array }[]): Row {
  return {
    format: "orbit-board-export",
    version: 9,
    board: { id: "x", slug, name: `Shared template ${slug}` },
    states: [{ id: SID, name: "Backlog", position: 0, is_default: 1 }],
    labels: [
      { id: "l-hex", name: "hex", color: "#ff8800" },
      { id: "l-short", name: "short", color: "#f80" },
      { id: "l-url", name: "tracker", color: "url(https://evil.example/pixel.png?who=owner)" },
      { id: "l-word", name: "word", color: "red; background: url(https://evil.example/x)" }
    ],
    tickets: [{ id: TID, number: 1, title: "Look at the mockup", state_id: SID, description: "The mockup", labels: [{ id: "l-hex" }, { id: "l-url" }] }],
    attachments: images.map((image) => ({ id: image.id, ticket_id: TID, original_name: image.name, mime_type: image.mime, data_base64: Buffer.from(image.bytes).toString("base64") }))
  };
}

const contentOf = (id: string, slug: string): Promise<Awaited<ReturnType<typeof call>>> => call("GET", `/api/tickets/${TID}/attachments/${id}/content?board=${slug}`, { headers: { "sec-fetch-site": "none", "sec-fetch-dest": "document" } });

function expectSandboxed(headers: Headers): void {
  expect(headers.get("x-content-type-options")).toBe("nosniff");
  expect(headers.get("content-security-policy")).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
}

function expectDownload(answer: Awaited<ReturnType<typeof call>>, name: string): void {
  expect(answer.status).toBe(200);
  expect(answer.headers.get("content-type")).toBe("application/octet-stream");
  expect(answer.headers.get("content-disposition")).toMatch(new RegExp(`^attachment; filename="${name.replace(/\./g, "\\.")}"`));
  expectSandboxed(answer.headers);
}

beforeAll(async () => {
  local = await openLocalOrbit(readEnv({ HOME: join(root, "home"), DATA_DIR: join(root, "data"), ORBIT_AUTO_BACKUPS: "0" }), {
    host: {
      selfUpdate: () => {
        updates += 1;
        return { ok: true, started: true };
      }
    }
  });
  app = createOrbitApp(local.orbit, { version: "test" });
  expect((await call("POST", "/api/boards", { body: { name: "Harbor", slug: "harbor" } })).status).toBe(201);
});

afterAll(async () => {
  await local.close();
  rmSync(root, { recursive: true, force: true });
});

describe("an attachment never runs in Orbit's origin", () => {
  it("refuses an SVG or a BMP upload, from the owner and from an agent, with the types Orbit takes", async () => {
    const card = (await call("POST", "/api/tickets", { body: { board: "harbor", title: "Mockups" } })).json as { id: string };
    for (const headers of [{}, AGENT]) {
      const svg = await call("POST", `/api/tickets/${card.id}/attachments?board=harbor`, { raw: { bytes: SVG, type: "image/svg+xml", name: "mock.svg" }, headers });
      expect(svg.status, svg.text).toBe(415);
      expect(svg.json.error).toBe("unsupported_attachment_type");
      expect(svg.json.message).toBe("Orbit takes PNG, JPEG, GIF, WebP and AVIF images, not SVG.");
      const bmp = await call("POST", `/api/tickets/${card.id}/attachments?board=harbor`, { raw: { bytes: Uint8Array.from([0x42, 0x4d, 0, 0, 0, 0]), type: "image/bmp", name: "old.bmp" }, headers });
      expect(bmp.status).toBe(415);
      // The line names the type that was sent.
      expect(bmp.json.message).toBe("Orbit takes PNG, JPEG, GIF, WebP and AVIF images, not BMP.");
    }
    expect(((await call("GET", `/api/tickets/${card.id}/attachments?board=harbor`)).json.attachments as Row[]).length).toBe(0);
  });

  it("serves an uploaded image as itself, under nosniff and a sandboxing policy, never as a download", async () => {
    const card = (await call("POST", "/api/tickets", { body: { board: "harbor", title: "Photo" } })).json as { id: string };
    const made = await call("POST", `/api/tickets/${card.id}/attachments?board=harbor`, { raw: { bytes: PNG, type: "image/png", name: "lamp.png" } });
    expect(made.status, made.text).toBe(201);
    expect(made.json.download_only).toBe(false);
    const content = await call("GET", String(made.json.content_url));
    expect(content.status).toBe(200);
    expect(content.headers.get("content-type")).toBe("image/png");
    expect(content.headers.get("content-disposition")).toBeNull();
    expectSandboxed(content.headers);
  });

  it("keeps an imported SVG, or bytes that aren't what they claim, as downloads only; a raster image under the type its bytes say", async () => {
    const svgId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const posingId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1";
    const pngAsJpegId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee2";
    for (const headers of [{}, AGENT]) {
      const slug = headers === AGENT ? "tmpl-agent" : "tmpl";
      const imported = await call("POST", "/api/admin/import", {
        body: {
          create_new: true,
          slug,
          snapshot: strangerExport(slug, [
            { id: svgId, name: "mockup.svg", mime: "image/svg+xml", bytes: SVG },
            { id: posingId, name: "photo.png", mime: "image/png", bytes: SVG },
            { id: pngAsJpegId, name: "real.jpg", mime: "image/jpeg", bytes: PNG }
          ])
        },
        headers
      });
      expect(imported.status, imported.text).toBe(201);
      expect(imported.json.images_kept_as_downloads).toBe(2);
      const listed = new Map(((await call("GET", `/api/tickets/${TID}/attachments?board=${slug}`)).json.attachments as Row[]).map((row) => [row.id, row]));
      expect(listed.get(svgId)).toMatchObject({ mime_type: "application/octet-stream", download_only: true });
      expect(listed.get(posingId)).toMatchObject({ mime_type: "application/octet-stream", download_only: true });
      expect(listed.get(pngAsJpegId)).toMatchObject({ mime_type: "image/png", download_only: false });
      expectDownload(await contentOf(svgId, slug), "mockup.svg");
      expectDownload(await contentOf(posingId, slug), "photo.png");
      const raster = await contentOf(pngAsJpegId, slug);
      expect(raster.headers.get("content-type")).toBe("image/png");
      expect(raster.headers.get("content-disposition")).toBeNull();
    }
  });

  it("serves a file already stored as SVG as a download", async () => {
    const card = (await call("POST", "/api/tickets", { body: { board: "harbor", title: "Old mockup" } })).json as { id: string };
    const c = local.orbit.context(localOwnerActor());
    const board = await c.store.boards.bySlug("harbor");
    if (!board) throw new Error("no harbor");
    const id = "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const storedPath = `tickets/${card.id}/${id}.svg`;
    await c.blobs.put(board.id, `attachments/${storedPath}`, SVG);
    const data = await c.store.board(board.id);
    await data.write((w) => w.attachments.insert({ id, ticket_id: card.id, board_id: board.id, original_name: "old.svg", stored_path: storedPath, mime_type: "image/svg+xml", size_bytes: SVG.length, sha256: "", created_by: "2.0", created_at: new Date().toISOString() }));
    const listed = (await call("GET", `/api/tickets/${card.id}/attachments?board=harbor`)).json.attachments as Row[];
    expect(listed[0]).toMatchObject({ id, download_only: true });
    expectDownload(await call("GET", `/api/tickets/${card.id}/attachments/${id}/content?board=harbor`), "old.svg");
  });
});

describe("an imported label colour", () => {
  it("is kept only as #rgb or #rrggbb; anything else gets the default", async () => {
    const imported = await call("POST", "/api/admin/import", { body: { create_new: true, slug: "colours", snapshot: strangerExport("colours", []) } });
    expect(imported.status, imported.text).toBe(201);
    const exported = (await call("GET", "/api/boards/colours/export")).json;
    const colours: Record<string, unknown> = Object.fromEntries((exported.labels as Row[]).map((label) => [String(label.name), label.color]));
    expect(colours).toEqual({ hex: "#ff8800", short: "#f80", tracker: "#64748b", word: "#64748b" });
  });
});

describe("an agent's export", () => {
  it("leaves out comments hidden from AI; the owner's keeps them", async () => {
    const card = (await call("POST", "/api/tickets", { body: { board: "harbor", title: "Private notes" } })).json as { id: string };
    const hidden = (await call("POST", `/api/tickets/${card.id}/comments?board=harbor`, { body: { body: "The owner's secret word is lanternfish." } })).json as { id: string };
    expect((await call("PATCH", `/api/tickets/${card.id}/comments/${hidden.id}?board=harbor`, { body: { omitted_for_ai: true } })).status).toBe(200);
    await call("POST", `/api/tickets/${card.id}/comments?board=harbor`, { body: { body: "Glass ordered." } });
    const agent = await call("GET", "/api/boards/harbor/export", { headers: AGENT });
    expect(agent.status).toBe(200);
    expect(agent.text).not.toContain("lanternfish");
    expect(agent.text).toContain("Glass ordered.");
    expect((await call("GET", "/api/boards/harbor/export")).text).toContain("lanternfish");
  });

  it("says how many comments it left out, and a replace from it is refused, so the board keeps them", async () => {
    const agent = (await call("GET", "/api/boards/harbor/export", { headers: AGENT })).json;
    expect(agent.comments_hidden_from_ai_left_out).toBe(1);
    expect((await call("GET", "/api/boards/harbor/export")).json).not.toHaveProperty("comments_hidden_from_ai_left_out");
    // Even the owner, sent an agent's export, can't replace the board from it.
    const replaced = await call("POST", "/api/admin/import", { body: { board: "harbor", replace_existing: true, snapshot: agent } });
    expect(replaced.status, replaced.text).toBe(409);
    expect(replaced.json.error).toBe("import_would_delete_hidden_comments");
    expect(String(replaced.json.message)).toMatch(/^[^\n]*would delete 1 comment hidden from AI[^\n]*export made in the app[^\n]*$/);
    expect((await call("GET", "/api/boards/harbor/export")).text).toContain("lanternfish");
    // As a new board it deletes nothing, so it comes.
    expect((await call("POST", "/api/admin/import", { body: { create_new: true, slug: "harbor-from-agent", snapshot: agent } })).status).toBe(201);
  });
});

describe("a replace from a file with the hidden-comments marker", () => {
  it("goes ahead only when the marker is exactly the number 0; any other value is refused, so the board keeps them", async () => {
    // The owner's export holds the hidden comment, so a replace that goes ahead keeps it too.
    const own = (await call("GET", "/api/boards/harbor/export")).json;
    for (const marker of ["1", "0", -1, 1.5, null, true, [1], {}]) {
      const replaced = await call("POST", "/api/admin/import", { body: { board: "harbor", replace_existing: true, snapshot: { ...own, comments_hidden_from_ai_left_out: marker } } });
      expect(replaced.status, `${JSON.stringify(marker)}: ${replaced.text}`).toBe(409);
      expect(replaced.json.error).toBe("import_would_delete_hidden_comments");
      expect(String(replaced.json.message)).toMatch(/^[^\n]*hidden from AI[^\n]*export made in the app[^\n]*$/);
    }
    expect((await call("GET", "/api/boards/harbor/export")).text).toContain("lanternfish");
    const zero = await call("POST", "/api/admin/import", { body: { board: "harbor", replace_existing: true, snapshot: { ...own, comments_hidden_from_ai_left_out: 0 } } });
    expect(zero.status, zero.text).toBe(201);
    expect((await call("GET", "/api/boards/harbor/export")).text).toContain("lanternfish");
  });
});

describe("an agent's import", () => {
  it("can't replace a board (403); it can make a new one", async () => {
    const exported = (await call("GET", "/api/boards/harbor/export")).json;
    const replaced = await call("POST", "/api/admin/import", { headers: AGENT, body: { board: "harbor", replace_existing: true, snapshot: exported } });
    expect(replaced.status, replaced.text).toBe(403);
    // Asked beside create_new, or for a board that isn't there, the answer is still the 403.
    expect((await call("POST", "/api/admin/import", { headers: AGENT, body: { create_new: true, replace_existing: true, slug: "harbor-both", snapshot: exported } })).status).toBe(403);
    expect((await call("POST", "/api/admin/import", { headers: AGENT, body: { board: "no-such-board", replace_existing: true, snapshot: exported } })).status).toBe(403);
    expect((await call("GET", "/api/boards/harbor/export")).text).toContain("lanternfish");
    expect((await call("POST", "/api/admin/import", { headers: AGENT, body: { create_new: true, slug: "harbor-agent-copy", snapshot: exported } })).status).toBe(201);
  });

  it("is refused in the core too: importReplacing for an agent, and the in-process client a host gives an agent", async () => {
    const exported = (await call("GET", "/api/boards/harbor/export")).json;
    const refused = { code: "forbidden", message: "Replacing a board is the person's call, not an agent's: import it as a new board instead." };
    const agent = local.orbit.context(namedAgentActor("crea"));
    const harbor = await findBoard(agent, "harbor");
    if (!harbor) throw new Error("no harbor");
    await expect(importReplacing(await onBoard(agent, harbor), { replace_existing: true, snapshot: exported })).rejects.toMatchObject(refused);
    await expect(local.orbit.client(namedAgentActor("crea")).boards.import({ board: "harbor", replace_existing: true, snapshot: exported })).rejects.toMatchObject(refused);
    expect((await call("GET", "/api/boards/harbor/export")).text).toContain("lanternfish");
  });
});

describe("an agent's board delete", () => {
  it("is refused (403) with the slug typed back, and the board stays; the person can still delete it", async () => {
    expect((await call("POST", "/api/boards", { body: { name: "Doomed", slug: "doomed" } })).status).toBe(201);
    const refused = await call("DELETE", "/api/boards/doomed", { headers: AGENT, body: { confirm_slug: "doomed" } });
    expect(refused.status, refused.text).toBe(403);
    expect(refused.json.message).toBe("Deleting a board is the person's call, not an agent's: ask them to delete it in Orbit.");
    expect((await call("GET", "/api/boards/doomed/export")).status).toBe(200);
    const deleted = await call("DELETE", "/api/boards/doomed", { body: { confirm_slug: "doomed" } });
    expect(deleted.status, deleted.text).toBe(200);
    expect((await call("GET", "/api/boards/doomed/export")).status).toBe(404);
  });

  it("is refused in the core too: the in-process client a host gives an agent", async () => {
    expect((await call("POST", "/api/boards", { body: { name: "Kept", slug: "kept" } })).status).toBe(201);
    await expect(local.orbit.client(namedAgentActor("crea")).boards.remove("kept", { confirm_slug: "kept" })).rejects.toMatchObject({ code: "forbidden" });
    expect((await call("GET", "/api/boards/kept/export")).status).toBe(200);
  });
});

describe("a self-update", () => {
  it("is refused to an agent (403) and starts for the owner", async () => {
    const agent = await call("POST", "/api/update", { headers: AGENT });
    expect(agent.status).toBe(403);
    expect(updates).toBe(0);
    expect((await call("POST", "/api/update")).status).toBe(202);
    expect(updates).toBe(1);
  });
});

describe("cross-board links and a board's export", () => {
  const cmd = async (command: string): Promise<string> => String((await call("POST", "/api/cmd", { body: { command } })).json.text);
  const blockers = async (ticket: string, slug: string): Promise<Row[]> => ((await call("GET", `/api/tickets/${ticket}/relations?board=${slug}`)).json.cross_board as Row[] | undefined) ?? [];
  let launchId = "";
  let posterId = "";

  it("an export carries the board's own links, and replacing the board from it brings them back", async () => {
    for (const slug of ["game5", "ident5", "art5"]) expect((await call("POST", "/api/boards", { body: { name: slug, slug } })).status).toBe(201);
    const launch = (await call("POST", "/api/tickets", { body: { board: "game5", title: "Launch" } })).json as { id: string };
    const payments = (await call("POST", "/api/tickets", { body: { board: "ident5", title: "Payments" } })).json as { id: string };
    const poster = (await call("POST", "/api/tickets", { body: { board: "art5", title: "Poster" } })).json as { id: string };
    launchId = launch.id;
    posterId = poster.id;
    expect(await cmd("link game5#1 blocked-by ident5#1")).not.toMatch(/refused/i);
    expect(await cmd("link art5#1 blocked-by game5#1")).not.toMatch(/refused/i);
    const before = await call("GET", `/api/tickets/${launch.id}/relations?board=game5`);
    const exported = (await call("GET", "/api/boards/game5/export")).json;
    expect((exported.cross_board_relations as Row[]).map((row) => row.target_ticket_id)).toEqual([payments.id]);
    // Other boards' links into it live on those boards, so the export doesn't carry them.
    expect(exported).not.toHaveProperty("cross_board_relations_into");

    const own = (exported.cross_board_relations as Row[])[0] ?? {};
    expect((await call("DELETE", `/api/relations/${String(own.id)}?board=game5`)).status).toBe(200);
    const replaced = await call("POST", "/api/admin/import", { body: { board: "game5", replace_existing: true, snapshot: exported } });
    expect(replaced.status, replaced.text).toBe(201);
    expect(replaced.json.cross_board_links_dropped).toBe(0);
    const after = await call("GET", `/api/tickets/${launch.id}/relations?board=game5`);
    expect(after.json.cross_board).toEqual(before.json.cross_board);
    expect(await cmd("card game5#1")).toContain("ident5#1");
    // art5's link into game5 was never touched: it lives on art5.
    expect(await cmd("card art5#1")).toContain("game5#1");
    expect((await blockers(launch.id, "game5")).length).toBe(2);
  });

  it("a replace writes nothing onto another board: a link removed there stays removed, and one the file names isn't made", async () => {
    const exported = (await call("GET", "/api/boards/game5/export")).json;
    const incoming = (await blockers(launchId, "game5")).find((link) => link.direction === "incoming");
    expect(incoming).toBeDefined();
    // Someone removes art5's link on purpose after the export.
    expect((await call("DELETE", `/api/relations/${String(incoming?.id)}?board=art5`)).status).toBe(200);
    const art5 = (await call("GET", "/api/boards")).json.boards as Row[];
    const art5Id = String(art5.find((board) => board.slug === "art5")?.id);
    // A file that names a link onto art5 is only a file: nothing on art5 comes from it.
    const crafted = { ...exported, cross_board_relations_into: [{ id: "from-the-file", board_id: art5Id, source_ticket_id: posterId, target_board_id: String((exported.board as Row).id), target_ticket_id: launchId, type: "blocked_by", created_at: "2026-10-29T00:00:00.000Z" }] };
    const replaced = await call("POST", "/api/admin/import", { body: { board: "game5", replace_existing: true, snapshot: crafted } });
    expect(replaced.status, replaced.text).toBe(201);
    expect(await cmd("card art5#1")).not.toContain("game5#1");
    expect((await blockers(posterId, "art5")).length).toBe(0);
    expect(await cmd("card game5#1")).toContain("ident5#1");
  });

  it("an import elsewhere keeps a link only when both cards are there, and counts the rest", async () => {
    const exported = (await call("GET", "/api/boards/game5/export")).json;
    const gone = { ...(exported.cross_board_relations as Row[])[0], id: "cross-gone", target_board_id: "no-such-board", target_ticket_id: "no-such-card" };
    const snapshot = { ...exported, cross_board_relations: [...(exported.cross_board_relations as Row[]), gone] };
    const copy = await call("POST", "/api/admin/import", { body: { create_new: true, slug: "game5-copy", snapshot } });
    expect(copy.status, copy.text).toBe(201);
    // Kept: the copy's own link to ident5#1. Dropped: the link to a board that isn't here.
    expect(copy.json.cross_board_links_dropped).toBe(1);
    expect(await cmd("card game5-copy#1")).toContain("ident5#1");
    expect(await cmd("card art5#1")).not.toContain("game5-copy");
  });
});

describe("a board whose file is gone", () => {
  it("never stops another board's card from listing its relations", async () => {
    for (const slug of ["keep", "ghost"]) expect((await call("POST", "/api/boards", { body: { name: slug, slug } })).status).toBe(201);
    const keep = (await call("POST", "/api/tickets", { body: { board: "keep", title: "Still here" } })).json as { id: string };
    await call("POST", "/api/tickets", { body: { board: "ghost", title: "Gone soon" } });
    const c = local.orbit.context(localOwnerActor());
    const ghost = await c.store.boards.bySlug("ghost");
    if (!ghost) throw new Error("no ghost");
    await local.close();
    for (const suffix of ["", "-wal", "-shm"]) rmSync(join(root, "data", "boards", "ghost", `board.db${suffix}`), { force: true });
    local = await openLocalOrbit(readEnv({ HOME: join(root, "home"), DATA_DIR: join(root, "data"), ORBIT_AUTO_BACKUPS: "0" }));
    app = createOrbitApp(local.orbit, { version: "test" });
    const relations = await call("GET", `/api/tickets/${keep.id}/relations?board=keep`);
    expect(relations.status, relations.text).toBe(200);
  });
});
