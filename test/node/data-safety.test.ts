// Data safety on a computer (openLocalOrbit over a data folder): a copy
// before anything is deleted, a copy a day after writes, deleting a board
// removes its files and nothing else, and an export brings a board back
// whole, its images byte for byte; the copy before a delete keeps the board's
// images, and putting it back brings the board home with them; a Trello export's comments are found by
// search once imported.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { localOwnerActor } from "../../src/core/actors.ts";
import { readEnv } from "../../src/node/env.ts";
import { openLocalOrbit } from "../../src/node/local.ts";
import { folderState } from "../support/old-data.ts";

const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-data-safety");
mkdirSync(base, { recursive: true });
const scratch = mkdtempSync(join(base, "run-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});
let made = 0;

async function local(extra: Record<string, string> = {}): Promise<{ dataDir: string; close: () => Promise<void>; client: ReturnType<Awaited<ReturnType<typeof openLocalOrbit>>["orbit"]["client"]> }> {
  const root = join(scratch, `orbit-${String(++made)}`);
  const dataDir = join(root, "data");
  const env = readEnv({ HOME: join(root, "home"), DATA_DIR: dataDir, ORBIT_AUTO_BACKUPS: "0", ...extra });
  const opened = await openLocalOrbit(env);
  return { dataDir, close: () => opened.close(), client: opened.orbit.client(localOwnerActor()) };
}

/** A PNG of one pixel, every byte of it the image's own. */
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));

async function fill(client: Awaited<ReturnType<typeof local>>["client"], slug: string): Promise<{ ticket: string; image: string }> {
  await client.boards.create({ name: slug, slug });
  const card = await client.tickets.create({ board: slug, title: `Relight the ${slug} lamp`, description: "Steps:\n1. glass\n2. wick", labels: ["outdoor"] });
  await client.comments.create(card.id, { body: "The glazier comes on Tuesday." }, { board: slug });
  const image = await client.attachments.create(card.id, PNG, { mime_type: "image/png", original_name: "lamp.png" }, { board: slug });
  return { ticket: card.id, image: image.id };
}

describe("deleting a board", () => {
  it("copies it first, then removes its files and nothing else", async () => {
    const { dataDir, client, close } = await local();
    const harbor = await fill(client, "harbor");
    await fill(client, "side");
    const harborId = (await client.boards.list()).boards.find((board) => board.slug === "harbor")?.id ?? "";
    const sideFolder = join(dataDir, "boards", "side");
    const sideBefore = folderState(sideFolder);
    await client.boards.remove("harbor", { confirm_slug: "harbor" });
    expect(existsSync(join(dataDir, "boards", "harbor")), "its folder: database, images, markdown").toBe(false);
    expect(folderState(sideFolder), "the other board's files").toEqual(sideBefore);
    const copies = readdirSync(join(dataDir, "backups", "boards", harborId));
    expect(copies.some((name) => name.includes("pre-board-delete") && name.endsWith(".board.db")), `a copy from before: ${copies.join(", ")}`).toBe(true);
    expect((await client.boards.list()).boards.map((board) => board.slug)).toEqual(["side"]);
    expect(harbor.ticket).toBeTruthy();
    await close();
  });
});

describe("the copy before a delete", () => {
  it("keeps the board's images after the delete, and putting the copy back brings the board home with them", async () => {
    const { dataDir, client, close } = await local();
    const harbor = await fill(client, "harbor");
    await client.artifacts.write(harbor.ticket, { filename: "plan.md", content: "# Relight\n" }, { board: "harbor" });
    const harborId = (await client.boards.list()).boards.find((board) => board.slug === "harbor")?.id ?? "";
    await client.boards.remove("harbor", { confirm_slug: "harbor" });
    expect(existsSync(join(dataDir, "boards", "harbor")), "the board's own folder is gone").toBe(false);

    const copies = join(dataDir, "backups", "boards", harborId);
    const names = readdirSync(copies);
    const database = names.find((name) => name.includes("pre-board-delete") && name.endsWith(".board.db")) ?? "";
    const files = join(copies, database.replace(/\.board\.db$/, ".files"));
    const image = readdirSync(join(files, "attachments", "tickets", harbor.ticket));
    expect(image, "the image outlives the board").toHaveLength(1);
    expect([...readFileSync(join(files, "attachments", "tickets", harbor.ticket, image[0] ?? ""))], "its bytes").toEqual([...PNG]);
    expect(readFileSync(join(files, "artifacts", "tickets", harbor.ticket, "plan.md"), "utf8")).toBe("# Relight\n");
    await close();

    // The README's way back, with Orbit stopped: the list as it was, the database, the files beside it.
    const registry = readdirSync(join(dataDir, "backups", "registry")).find((name) => name.includes("pre-board-delete")) ?? "";
    for (const stale of ["registry.db", "registry.db-wal", "registry.db-shm"]) rmSync(join(dataDir, stale), { force: true });
    cpSync(join(dataDir, "backups", "registry", registry), join(dataDir, "registry.db"));
    mkdirSync(join(dataDir, "boards", "harbor"), { recursive: true });
    cpSync(join(copies, database), join(dataDir, "boards", "harbor", "board.db"));
    cpSync(files, join(dataDir, "boards", "harbor"), { recursive: true });
    const opened = await openLocalOrbit(readEnv({ HOME: join(dataDir, "..", "home"), DATA_DIR: dataDir, ORBIT_AUTO_BACKUPS: "0" }));
    const back = opened.orbit.client(localOwnerActor());
    const card = (await back.bootstrap({ board: "harbor" })).tickets[0];
    expect(card?.title).toBe("Relight the harbor lamp");
    const attachment = (await back.attachments.list(card?.id ?? "", { board: "harbor" })).attachments[0];
    expect([...(await back.attachments.content(card?.id ?? "", attachment?.id ?? "", { board: "harbor" })).bytes], "the restored image").toEqual([...PNG]);
    await opened.close();
  });
});

describe("a copy a day after writes", () => {
  it("is made a while after the day's first write, and once only", async () => {
    const { dataDir, client, close } = await local({ ORBIT_AUTO_BACKUPS: "1", ORBIT_AUTO_BACKUP_DELAY_MS: "30" });
    await client.boards.create({ name: "Harbor", slug: "harbor" });
    const id = (await client.boards.list()).boards[0]?.id ?? "";
    await client.tickets.create({ board: "harbor", title: "First" });
    const copies = (): string[] => (existsSync(join(dataDir, "backups", "boards", id)) ? readdirSync(join(dataDir, "backups", "boards", id)).filter((name) => name.endsWith(".board.db")) : []);
    const started = Date.now();
    while (copies().length === 0 && Date.now() - started < 3000) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(copies().filter((name) => name.includes("auto-write")), "after the first write").toHaveLength(1);
    await client.tickets.create({ board: "harbor", title: "Second" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(copies().filter((name) => name.includes("auto-write")), "after another write the same day").toHaveLength(1);
    await close();
  });
});

describe("an export", () => {
  it("brings the board back whole as a new board, its image byte for byte", async () => {
    const { client, close } = await local();
    await fill(client, "harbor");
    const exported = await client.boards.export("harbor", { include_attachments: true });
    const result = await client.boards.import({ snapshot: exported, create_new: true, slug: "harbor-copy" });
    expect(result.imported_board_slug).toBe("harbor-copy");
    const copy = await client.bootstrap({ board: "harbor-copy" });
    const card = copy.tickets[0];
    expect(copy.tickets.map((ticket) => [ticket.title, ticket.description])).toEqual([["Relight the harbor lamp", "Steps:\n1. glass\n2. wick"]]);
    expect((card?.labels ?? []).map((label) => label.name)).toEqual(["outdoor"]);
    expect((await client.comments.list(card?.id ?? "", { board: "harbor-copy" })).comments.map((comment) => comment.body)).toEqual(["The glazier comes on Tuesday."]);
    const images = await client.attachments.list(card?.id ?? "", { board: "harbor-copy" });
    const image = images.attachments[0];
    const bytes = await client.attachments.content(card?.id ?? "", image?.id ?? "", { board: "harbor-copy" });
    expect([...bytes.bytes], "the image's bytes").toEqual([...PNG]);
    await close();
  });

  it("drops a Nebula link Orbit wouldn't keep and keeps the card; a good link arrives unchanged", async () => {
    const { client, close } = await local();
    await fill(client, "harbor");
    const exported = await client.boards.export("harbor", { include_attachments: false });
    const [card] = exported.tickets as Record<string, unknown>[];
    if (!card) throw new Error("the export has its card");
    const good = { ...card, id: "card-good", number: 2, nebula_url: "https://nebula.example/p/harbor/plan.md" };
    card.nebula_url = "javascript:alert(document.cookie)";
    const secret = { ...card, id: "card-secret", number: 3, nebula_url: "https://user:hunter2@nebula.example/p/x" };
    exported.tickets = [card, good, secret];
    const result = await client.boards.import({ snapshot: exported, create_new: true, slug: "harbor-copy" });
    const links = (await client.bootstrap({ board: result.imported_board_slug })).tickets.map((ticket) => [ticket.number, ticket.nebula_url]).sort();
    expect(links).toEqual([[1, ""], [2, "https://nebula.example/p/harbor/plan.md"], [3, ""]]);
    await close();
  });

  it("of a Trello board makes a board whose comments search finds", async () => {
    const { client, close } = await local();
    const trello = {
      id: "64b000000000000000000001",
      name: "Lantern Repairs",
      lists: [{ id: "l1", name: "To Do", pos: 1, closed: false }],
      labels: [],
      cards: [{ id: "c1", idShort: 1, name: "Replace the cracked pane", desc: "North tower.", idList: "l1", pos: 1, closed: false, dateLastActivity: "2026-05-01T12:00:00.000Z", idLabels: [] }],
      actions: [{ id: "a1", type: "commentCard", date: "2026-05-01T13:00:00.000Z", data: { text: "The glazier comes on Tuesday.", card: { id: "c1" } }, memberCreator: { fullName: "Pat Keeper" } }]
    };
    const result = await client.boards.import({ snapshot: trello, create_new: true });
    const found = await client.search({ board: result.imported_board_slug }, { q: "glazier" });
    expect(found.results.map((hit) => hit.title)).toEqual(["Replace the cracked pane"]);
    await close();
  });
});
