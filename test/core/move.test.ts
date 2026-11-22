// Moving a card to another board writes two stores, one after the other, so
// it is the one feature where a mistake loses someone's work or hands an
// agent a comment it must not see. Each test is a way that could happen. They
// run on the core twice, over the memory store and over the SQLite adapter on
// a data folder (the IndexedDB adapter shares the memory adapter's writer):
//
// - a card moves with all it holds, and its board keeps only a forward;
// - an epic moves with its sub-cards, their parent links held;
// - a moved card's number is never given to a new card;
// - a failure between the two boards' writes loses nothing and a retry
//   ends with one copy;
// - a card changed while it moves is copied again, never lost;
// - the old reference reads the moved card, and no write through it applies;
// - an agent never reads a comment hidden from agents on the moved card.

import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { openSqliteStore } from "../../src/adapters/sqlite/index.ts";
import { localOwnerActor, namedAgentActor } from "../../src/core/actors.ts";
import { ARTIFACTS } from "../../src/core/card-paths.ts";
import type { Clock } from "../../src/core/context.ts";
import { MOVED_OUT } from "../../src/core/tickets.ts";
import type { OrbitClient } from "../../src/client/types.ts";
import { createOrbit } from "../../src/orbit.ts";
import type { BlobStore, OrbitStore } from "../../src/store/types.ts";
import { afterWrite } from "../helpers/after-write.ts";
import { faultyStore } from "../helpers/faulty-store.ts";

type Row = Record<string, unknown>;
type Hint = { board_id: string };

const SECRET = "HIDDEN-FROM-AI the door code is 4242";

// Set by each adapter's describe block below, before its tests run.
let store: OrbitStore;
let blobs: BlobStore;
let owner: OrbitClient;
let agent: OrbitClient;
/** One clock for every Orbit of a run, a minute apart per call, so comments and moves have times that differ and only grow. */
let tick = 0;
const clock: Clock = { now: () => new Date(Date.UTC(2026, 10, 1, 9, 0, 0) + tick++ * 60_000).toISOString() };

const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** A real PNG of made-up pixels: the same seed gives the same bytes, another seed other bytes. */
function png(seed: number): Uint8Array {
  const size = 8;
  const chunk = (type: string, data: Buffer): Buffer => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y += 1) for (let i = 0; i < size * 3; i += 1) raw[y * (size * 3 + 1) + 1 + i] = (seed * 37 + y * 11 + i * 17) & 255;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

interface Pair {
  src: { id: string; slug: string };
  dst: { id: string; slug: string };
  from: Hint;
  to: Hint;
}

let count = 0;
/** Two boards of their own: the target already holds a card and a label of its own, so numbers and labels differ between them. */
async function pair(): Promise<Pair> {
  count += 1;
  const src = await owner.boards.create({ name: `Home ${count}`, slug: `home-${count}` });
  const dst = await owner.boards.create({ name: `Life ${count}`, slug: `life-${count}` });
  await owner.tickets.create({ board_id: dst.id, title: "Water plants", labels: ["errand"] });
  await owner.tickets.create({ board_id: dst.id, title: "Call mum" });
  return { src: { id: src.id, slug: src.slug }, dst: { id: dst.id, slug: dst.slug }, from: { board_id: src.id }, to: { board_id: dst.id } };
}

const exportOf = async (board: string): Promise<Row> => owner.boards.export(board, { include_attachments: true });
const rows = (exported: Row, key: string): Row[] => (exported[key] as Row[] | undefined) ?? [];

const FIELDS = ["title", "description", "type", "priority", "ai_plan", "implementation_summary", "implementation_updates", "nebula_url", "created_by", "created_at", "archived_at"];

interface Rich {
  id: string;
  number: number;
  images: { name: string; bytes: Uint8Array }[];
  plan: string;
}

/** A card with three comments (one hidden from AI, one by an agent), two labels, two images and a plan file. */
async function richCard(p: Pair, title: string): Promise<Rich> {
  const card = await owner.tickets.create({
    board_id: p.src.id,
    title,
    description: `About ${title}.\n\nSecond paragraph.`,
    type: "feature",
    priority: 3,
    labels: ["errand", "weekend"],
    ai_plan: "1. go\n2. buy",
    implementation_summary: "nothing yet",
    implementation_updates: "made",
    nebula_url: "https://nebula.starscape.app/f/notes"
  });
  await owner.comments.create(card.id, { body: "Visible to agents.", author: "Jo" }, p.from);
  const hidden = await owner.comments.create(card.id, { body: SECRET, author: "Jo" }, p.from);
  await owner.comments.update(card.id, hidden.id, { omitted_for_ai: true }, p.from);
  await agent.comments.create(card.id, { body: "Agent's note." }, p.from);
  const images = [1, 2].map((seed) => ({ name: `pic-${seed}.png`, bytes: png(seed + count * 10) }));
  for (const image of images) await owner.attachments.create(card.id, image.bytes, { mime_type: "image/png", original_name: image.name }, p.from);
  const content = `# Plan for ${title}\n\nSteps.`;
  const written = await owner.artifacts.write(card.id, { filename: "plan.md", content }, p.from);
  await owner.tickets.update(card.id, { plan_artifact_path: written.path }, p.from);
  return { id: card.id, number: card.number, images, plan: content };
}

/** Whether the card on this board is a forward: archived, with the event its move left. */
async function isForward(boardId: string, ticketId: string): Promise<boolean> {
  const board = await store.board(boardId);
  return board.read(async (r) => {
    const ticket = await r.tickets.get(ticketId);
    return Boolean(ticket?.archived_at) && (await r.events.list({ ticketId, types: [MOVED_OUT] })).length > 0;
  });
}

/** The stored row and comments of a card, to see that nothing touched it. */
async function snapshotOf(boardId: string, ticketId: string): Promise<unknown> {
  const board = await store.board(boardId);
  return board.read(async (r) => ({ ticket: await r.tickets.get(ticketId), comments: await r.comments.list(ticketId), events: await r.events.list({ ticketId }) }));
}

const titled = (exported: Row, title: string): Row[] => rows(exported, "tickets").filter((t) => t.title === title);

function suite(): void {
  it("a card moves with all it holds, and its board keeps a forward only", async () => {
    const p = await pair();
    const card = await richCard(p, "Buy paint");
    const original = await storedOf(p.src.id, card.id);
    const before = await exportOf(p.src.slug);
    const targetLabels = rows(await exportOf(p.dst.slug), "labels");
    const errand = targetLabels.find((l) => l.name === "errand");

    const moved = await owner.tickets.move(card.id, { to: p.dst.slug }, p.from);
    const after = await exportOf(p.dst.slug);
    const copy = rows(after, "tickets").find((t) => t.id === moved.to.ticket_id);
    const was = rows(before, "tickets").find((t) => t.id === card.id);
    expect(copy && was, "both cards are in their exports").toBeTruthy();
    for (const field of FIELDS) expect(copy?.[field], field).toEqual(was?.[field]);
    expect(copy?.plan_artifact_path).toBe(String(was?.plan_artifact_path).replace(card.id, moved.to.ticket_id));
    expect(moved.to.number).toBe(3);

    // Comments: author, kind, body, hidden flag and time, each as it was.
    const commentsOf = (exported: Row, id: string): Row[] => rows(exported, "comments").filter((k) => k.ticket_id === id).map((k) => ({ author: k.author, kind: k.kind, body: k.body, omitted_for_ai: k.omitted_for_ai, created_at: k.created_at }));
    const comments = commentsOf(after, moved.to.ticket_id);
    expect(comments).toHaveLength(3);
    expect(comments).toEqual(commentsOf(before, card.id));
    expect(comments.find((k) => k.body === SECRET)?.omitted_for_ai).toBeTruthy();
    expect(comments.map((k) => k.author).sort()).toEqual(["Jo", "Jo", "crea"]);

    // Labels by name: the target's own "errand" is the one the card wears, and "weekend" was made.
    const labelsOf = (t: Row | undefined): string[] => ((t?.labels as Row[] | undefined) ?? []).map((l) => String(l.name)).sort();
    expect(labelsOf(copy)).toEqual(["errand", "weekend"]);
    const labelRows = rows(after, "labels");
    expect(labelRows.filter((l) => l.name === "errand")).toHaveLength(1);
    expect(((copy?.labels as Row[]).find((l) => l.name === "errand") as Row).id).toBe(errand?.id);
    expect(labelRows.filter((l) => l.name === "weekend")).toHaveLength(1);

    // Images: the bytes read back from the target hash as the bytes that went in.
    const listed = (await owner.attachments.list(moved.to.ticket_id, p.to)).attachments;
    expect(listed.map((a) => a.original_name).sort()).toEqual(card.images.map((i) => i.name).sort());
    for (const image of card.images) {
      const attachment = listed.find((a) => a.original_name === image.name);
      expect(attachment, image.name).toBeTruthy();
      const content = await owner.attachments.content(moved.to.ticket_id, attachment?.id ?? "", p.to);
      expect(sha(content.bytes), image.name).toBe(sha(image.bytes));
      expect(attachment?.sha256, image.name).toBe(sha(image.bytes));
    }

    // The plan file reads the same on the target.
    const plan = await owner.artifacts.read(moved.to.ticket_id, String(copy?.plan_artifact_path), p.to);
    expect(plan.content).toBe(card.plan);

    // The source keeps a forward only: archived, emptied, its images and files removed.
    expect(await isForward(p.src.id, card.id), "the source card is a forward").toBe(true);
    const left = await exportOf(p.src.slug);
    const forward = rows(left, "tickets").find((t) => t.id === card.id);
    expect(forward?.archived_at).toBeTruthy();
    expect(forward?.number).toBe(card.number);
    for (const field of ["ai_plan", "implementation_summary", "implementation_updates", "nebula_url", "plan_artifact_path"]) expect(forward?.[field], field).toBeFalsy();
    expect((forward?.labels as unknown[] | undefined) ?? []).toHaveLength(0);
    expect(rows(left, "comments").filter((k) => k.ticket_id === card.id)).toHaveLength(0);
    expect(rows(left, "attachments").filter((a) => a.ticket_id === card.id)).toHaveLength(0);
    for (const image of original.images) expect(await blobs.get(p.src.id, `attachments/${image.stored_path}`), image.stored_path).toBeNull();
    expect(await blobs.get(p.src.id, ARTIFACTS + original.plan)).toBeNull();
  });

  it("an epic moves with its sub-cards, archived ones too, and their parent links hold", async () => {
    const p = await pair();
    const epic = await owner.tickets.create({ board_id: p.src.id, title: "Spring clean", type: "epic" });
    const kids = [];
    for (const title of ["Windows", "Garage", "Attic"]) kids.push(await owner.tickets.create({ board_id: p.src.id, title, parent_ticket_id: epic.id }));
    const done = await owner.tickets.create({ board_id: p.src.id, title: "Gutters", parent_ticket_id: epic.id });
    await owner.tickets.archive(done.id, p.from);
    const other = await owner.tickets.create({ board_id: p.src.id, title: "Other epic", type: "epic" });
    const stays = await owner.tickets.create({ board_id: p.src.id, title: "Stays behind", parent_ticket_id: other.id });

    const moved = await owner.tickets.move(epic.id, { to: p.dst.slug }, p.from);
    expect(moved.cards).toHaveLength(5);
    const there = await exportOf(p.dst.slug);
    const newEpic = rows(there, "tickets").find((t) => t.id === moved.to.ticket_id);
    expect(newEpic?.type).toBe("epic");
    const children = rows(there, "tickets").filter((t) => t.parent_ticket_id === moved.to.ticket_id);
    expect(children.map((t) => t.title).sort()).toEqual(["Attic", "Garage", "Gutters", "Windows"]);
    expect(children.find((t) => t.title === "Gutters")?.archived_at, "an archived sub-card stays archived").toBeTruthy();
    expect(children.find((t) => t.title === "Windows")?.archived_at).toBeFalsy();
    // None of them names a card of the source board as its parent.
    const ids = new Set(rows(there, "tickets").map((t) => t.id));
    for (const child of children) expect(ids.has(child.parent_ticket_id), String(child.title)).toBe(true);

    for (const card of [epic, ...kids, done]) expect(await isForward(p.src.id, card.id), card.title).toBe(true);
    // Another epic's sub-card is no part of it.
    expect(await isForward(p.src.id, stays.id)).toBe(false);
    expect(titled(await exportOf(p.dst.slug), "Stays behind")).toHaveLength(0);
  });

  it("a moved card's number is never given to a new card", async () => {
    const p = await pair();
    for (const title of ["One", "Two"]) await owner.tickets.create({ board_id: p.src.id, title });
    const top = await owner.tickets.create({ board_id: p.src.id, title: "Top card" });
    expect(top.number).toBe(3);
    await owner.tickets.move(top.id, { to: p.dst.slug }, p.from);
    const next = await owner.tickets.create({ board_id: p.src.id, title: "After the top" });
    expect(next.number).toBe(top.number + 1);
    const numbers = rows(await exportOf(p.src.slug), "tickets").map((t) => t.number as number);
    expect(new Set(numbers).size, "every number once").toBe(numbers.length);
    expect(numbers).toContain(top.number);
  });

  it("a failure between the two boards' writes leaves a copy and an untouched card, and a retry ends with one copy and a forward", async () => {
    const p = await pair();
    const card = await owner.tickets.create({ board_id: p.src.id, title: "Fix fence", description: "posts", labels: ["garden"] });
    await owner.comments.create(card.id, { body: "wood is in the shed" }, p.from);
    const untouched = await snapshotOf(p.src.id, card.id);
    const targetBefore = rows(await exportOf(p.dst.slug), "tickets").length;

    // The first write on a board is the target's; the second is the source's, which fails once.
    const faulty = faultyStore(store, [{ at: "board.write", after: 1, times: 1, error: () => new Error("the process died here") }]);
    const flaky = createOrbit({ store: faulty, blobs, clock }).client(localOwnerActor());
    const input = { to: p.dst.slug, move_id: "move-4" };
    await expect(flaky.tickets.move(card.id, input, p.from)).rejects.toThrow("the process died here");

    const mid = await exportOf(p.dst.slug);
    expect(rows(mid, "tickets").length, "one copy on the target").toBe(targetBefore + 1);
    const copy = titled(mid, "Fix fence");
    expect(copy).toHaveLength(1);
    expect(rows(mid, "comments").filter((k) => k.ticket_id === copy[0]?.id)).toHaveLength(1);
    expect(await snapshotOf(p.src.id, card.id), "the source card is as it was").toEqual(untouched);
    expect(await isForward(p.src.id, card.id), "the source card is not a forward yet").toBe(false);

    const retry = await flaky.tickets.move(card.id, input, p.from);
    expect(retry.to.ticket_id, "the retry finishes the copy it found").toBe(copy[0]?.id);
    const done = await exportOf(p.dst.slug);
    expect(titled(done, "Fix fence"), "one copy after the retry").toHaveLength(1);
    expect(rows(done, "comments").filter((k) => k.ticket_id === copy[0]?.id)).toHaveLength(1);
    expect(await isForward(p.src.id, card.id), "the retry made the forward").toBe(true);

    const third = await flaky.tickets.move(card.id, input, p.from);
    expect(third.to.ticket_id).toBe(copy[0]?.id);
    expect(third.to.number).toBe(retry.to.number);
    expect(titled(await exportOf(p.dst.slug), "Fix fence"), "a third call makes no copy").toHaveLength(1);
  });

  it("a card changed while it moves is copied again, never lost", async () => {
    const p = await pair();
    const card = await owner.tickets.create({ board_id: p.src.id, title: "Sort the post" });
    await owner.comments.create(card.id, { body: "first" }, p.from);
    // Right after the target is written, someone comments on the source card.
    const racing = createOrbit({ store: afterWrite(store, p.dst.id, () => owner.comments.create(card.id, { body: "written mid-move" }, p.from)), blobs, clock }).client(localOwnerActor());
    const moved = await racing.tickets.move(card.id, { to: p.dst.slug }, p.from);

    const there = await exportOf(p.dst.slug);
    expect(titled(there, "Sort the post"), "one copy").toHaveLength(1);
    const bodies = rows(there, "comments").filter((k) => k.ticket_id === moved.to.ticket_id).map((k) => k.body);
    expect(bodies.sort()).toEqual(["first", "written mid-move"]);
    expect(await isForward(p.src.id, card.id), "the source card is a forward").toBe(true);
  });

  it("the old reference reads the moved card, and a write through it is refused with the new reference and applied nowhere", async () => {
    const p = await pair();
    const card = await richCard(p, "Buy paint");
    const moved = await owner.tickets.move(card.id, { to: p.dst.slug }, p.from);
    const now = `${p.dst.slug}#${moved.to.number}`;

    // Reads: the command language by number and by link, the client by the old id.
    for (const line of [`card ${p.src.slug}#${card.number}`, `card orbit:card/${p.src.slug}/${card.number}`]) {
      const reply = await owner.command({ command: line });
      expect(reply.ok, `${line}: ${reply.text}`).toBe(true);
      expect(reply.text, line).toContain(now);
      expect(reply.text, line).toContain("Buy paint");
    }
    const read = await owner.tickets.read(card.id, p.from);
    expect(read.ticket.number).toBe(moved.to.number);
    expect(read.ticket.title).toBe("Buy paint");
    const context = await owner.tickets.context(card.id, {}, p.from);
    expect(context.moved_from).toMatchObject({ board_slug: p.src.slug, number: card.number });
    expect(context.ticket).toMatchObject({ board_slug: p.dst.slug, number: moved.to.number });

    // Writes: refused naming the new reference, and nothing changes on either board.
    const target = await snapshotOf(p.dst.id, moved.to.ticket_id);
    const forward = await snapshotOf(p.src.id, card.id);
    const attempts: [string, () => Promise<unknown>][] = [
      ["update", () => owner.tickets.update(card.id, { title: "Changed" }, p.from)],
      ["comment", () => owner.comments.create(card.id, { body: "too late" }, p.from)],
      ["archive", () => owner.tickets.archive(card.id, p.from)],
      ["image", () => owner.attachments.create(card.id, png(99), { mime_type: "image/png", original_name: "late.png" }, p.from)]
    ];
    for (const [name, attempt] of attempts) {
      const error: unknown = await attempt().then(
        () => null,
        (e: unknown) => e
      );
      expect(error, `${name} is refused`).toMatchObject({ code: "ticket_moved" });
      expect((error as Error).message, `${name} names the new reference`).toContain(now);
    }
    for (const line of [`note ${p.src.slug}#${card.number} hello`, `edit ${p.src.slug}#${card.number} --title Changed`]) {
      const reply = await owner.command({ command: line });
      expect(reply.ok, line).toBe(false);
      expect(reply.text, line).toContain(now);
    }
    expect(await snapshotOf(p.dst.id, moved.to.ticket_id), "the moved card is as it was").toEqual(target);
    expect(await snapshotOf(p.src.id, card.id), "the forward is as it was").toEqual(forward);
  });

  it("an agent never reads the comment hidden from agents on a moved card, by its new or its old reference, and a person still does", async () => {
    const p = await pair();
    const card = await richCard(p, "Fix gate");
    // An agent may move a card: it is the one that moves this.
    const moved = await agent.tickets.move(card.id, { to: p.dst.slug }, p.from);
    const reads: [string, string][] = [];
    for (const ref of [`${p.dst.slug}#${moved.to.number}`, `${p.src.slug}#${card.number}`]) {
      const reply = await agent.command({ command: `card ${ref} --comments` });
      expect(reply.ok, ref).toBe(true);
      reads.push([`card ${ref}`, reply.text]);
    }
    const byNew = await agent.comments.list(moved.to.ticket_id, p.to);
    const byOld = await agent.comments.list(card.id, p.from);
    reads.push(["comments by the new id", JSON.stringify(byNew)], ["comments by the old id", JSON.stringify(byOld)]);
    reads.push(["context by the old id", JSON.stringify(await agent.tickets.context(card.id, {}, p.from))]);
    for (const [what, text] of reads) {
      expect(text, what).not.toContain("4242");
      expect(text, what).not.toContain("HIDDEN-FROM-AI");
    }
    // What was not hidden is still read.
    expect(JSON.stringify(byNew)).toContain("Visible to agents.");
    expect(JSON.stringify(byOld)).toContain("Visible to agents.");
    expect(reads[0]?.[1]).toContain("Visible to agents.");
    // The person sees it where the card is now, and through the old reference.
    expect(JSON.stringify(await owner.comments.list(moved.to.ticket_id, p.to))).toContain("4242");
    expect(JSON.stringify(await owner.comments.list(card.id, p.from))).toContain("4242");
  });
}

/** Where a card's image bytes and plan file are stored, read from its board: the paths that must be empty once it has moved. */
async function storedOf(boardId: string, ticketId: string): Promise<{ images: { stored_path: string }[]; plan: string }> {
  const data = await store.board(boardId);
  return data.read(async (r) => ({ images: await r.attachments.list(ticketId), plan: (await r.tickets.get(ticketId))?.plan_artifact_path ?? "" }));
}

function ready(): void {
  owner = createOrbit({ store, blobs, clock }).client(localOwnerActor());
  agent = createOrbit({ store, blobs, clock }).client({ ...namedAgentActor("crea"), id: "crea", name: "crea" });
}

describe("on the memory adapter", () => {
  beforeAll(() => {
    store = createMemoryStore(new MemoryData());
    blobs = createMemoryBlobStore();
    ready();
  });
  suite();
});

describe("on the SQLite adapter, over a data folder", () => {
  const base = join(process.env.TEST_SCRATCH ?? tmpdir(), "orbit-move");
  let dataDir = "";
  beforeAll(async () => {
    mkdirSync(base, { recursive: true });
    dataDir = mkdtempSync(join(base, "data-"));
    const sqlite = await openSqliteStore({ dataDir });
    store = sqlite;
    blobs = sqlite.blobs;
    ready();
  });
  afterAll(async () => {
    await store.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  suite();
});
