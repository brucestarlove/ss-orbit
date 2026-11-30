// What the command language says about who made a change: `changes --json`
// gives each change `actor_id` and `actor_type` (a name alone can belong to a
// person and an agent at once), and the text answers of `changes`, `card`
// (`show`) and `view` are unchanged by the who keys every event now carries:
// an edit's line names the fields edited and leaves `actor_type`, `actor_id`
// and `tab` out.

import { describe, expect, it } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { localOwnerActor, namedAgentActor } from "../../src/core/actors.ts";
import type { Actor } from "../../src/core/model.ts";
import { createSession, runCommand } from "../../src/commands/index.ts";
import { createOrbit } from "../../src/orbit.ts";

type Change = { by: string; actor_id: string; actor_type: string; type: string; card: number | null; what: string };

const WHO_WORDS = /actor_type|actor_id|\btab\b/;

describe("who in the command language", () => {
  it("changes --json gives each change actor_id and actor_type, and no text answer shows the who keys", async () => {
    const orbit = createOrbit({ store: createMemoryStore(new MemoryData()), blobs: createMemoryBlobStore() });
    const owner = localOwnerActor();
    const ada: Actor = { ...localOwnerActor(), id: "u-ada", name: "Ada" };
    const crea = namedAgentActor("crea");
    const board = await orbit.client(owner).boards.create({ name: "Harbor", slug: "harbor" });
    const card = await orbit.client(ada, { tab: "ada-tab-12345" }).tickets.create({ board: "harbor", title: "Lamp lens" });
    await orbit.client(ada, { tab: "ada-tab-12345" }).tickets.update(card.id, { title: "Lamp lens, north", description: "Polish it." });
    await orbit.client(crea).tickets.update(card.id, { description: "Polish it twice." });
    const data = await orbit.context(owner).store.board(board.id);
    await data.write((w) => w.events.append({ id: "old-local-edit", ticket_id: card.id, actor: "local", type: "ticket_updated", body_json: JSON.stringify({ title: "Lamp lens, north" }), created_at: new Date().toISOString() }));

    // The control: the stored edits carry every who key, so an answer could show them.
    const stored = await data.read((r) => r.events.list({ ticketId: card.id, types: ["ticket_updated"] }));
    expect(stored.length).toBe(3);
    expect(Object.keys(JSON.parse(stored[0]?.body_json ?? "{}") as object)).toEqual(expect.arrayContaining(["actor_type", "actor_id", "tab"]));

    const run = async (actor: Actor, command: string, json = false) => {
      const reply = await runCommand({ command, json }, createSession(orbit.context(actor), { board: "harbor" }));
      expect(reply.ok, `${command}: ${reply.text}`).toBe(true);
      return reply;
    };

    const changes = (await run(crea, "changes harbor", true)).data as { changes: Change[] };
    const edits = changes.changes.filter((change) => change.type === "ticket_updated");
    expect(edits.map(({ by, actor_id, actor_type }) => ({ by, actor_id, actor_type }))).toEqual([
      { by: "Ada", actor_id: "u-ada", actor_type: "human" },
      { by: "crea", actor_id: "crea", actor_type: "agent" },
      { by: "person", actor_id: "local", actor_type: "human" }
    ]);
    for (const change of changes.changes) {
      expect(typeof change.actor_id, change.type).toBe("string");
      expect(["human", "agent"], change.type).toContain(change.actor_type);
      expect(change.what, change.type).not.toMatch(WHO_WORDS);
    }

    for (const actor of [owner, crea]) {
      for (const command of ["changes harbor", "card #1", "show #1", "card #1 --comments", "view harbor", "view harbor --all"]) {
        const reply = await run(actor, command);
        // The word "tab" is checked only where the who keys would land (the change lines), so copy that says it elsewhere is free to.
        expect(reply.text, `${actor.name}: ${command}`).not.toMatch(command.startsWith("changes") ? WHO_WORDS : /actor_type|actor_id/);
        expect(reply.text, `${actor.name}: ${command}`).not.toContain("ada-tab-12345");
      }
    }
    // The edit's own line is in the text answer, with the card, so the check above read it.
    const text = (await run(crea, "changes harbor")).text;
    expect(text.split("\n").filter((line) => line.includes("#1")).length).toBeGreaterThanOrEqual(4);
    await orbit.close();
  });
});
