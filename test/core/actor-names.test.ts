// An agent's name or id, from a header, `?agent=` or ORBIT_AGENT_NAME, loses
// control characters and the bidi controls before Orbit checks it against the
// person's names: a bidi mark can flip how the name and the words after it
// read on screen, and one hidden inside `local` would otherwise pass for the
// person. A person's own text (a card's title, a lane's name) keeps its marks,
// since a right-to-left writer may need them.

import { describe, expect, it } from "vitest";
import { createMemoryBlobStore, createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { actorFromHeaders, localOwnerActor, namedAgentActor } from "../../src/core/actors.ts";
import { cleanActorName } from "../../src/core/text.ts";
import { readEnv } from "../../src/node/env.ts";
import { createOrbit } from "../../src/orbit.ts";

/** Every bidi control the rule names, one by one. */
const BIDI = ["\u061c", "\u200e", "\u200f", "\u202a", "\u202b", "\u202c", "\u202d", "\u202e", "\u2066", "\u2067", "\u2068", "\u2069"];
/** A sample of control characters: C0, DEL, C1, and the line and paragraph separators. */
const CONTROLS = ["\u0000", "\u0007", "\t", "\n", "\r", "\u001b", "\u007f", "\u0085", "\u009f", "\u2028", "\u2029"];
const ANY_CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

const fromHeaders = (headers: Record<string, string>) => actorFromHeaders((name) => headers[name]);

describe("an agent's name", () => {
  it("loses each bidi control, wherever it sits", () => {
    for (const mark of BIDI) {
      const code = mark.codePointAt(0)?.toString(16);
      expect(cleanActorName(`Night${mark} watch`), code).toBe("Night watch");
      expect(namedAgentActor(`${mark}claude${mark}`).name, code).toBe("claude");
      expect(fromHeaders({ "x-orbit-agent-name": `cla${mark}ude` }).name, code).toBe("claude");
    }
  });

  it("turns each control character into a space, so the name stays one line", () => {
    for (const control of CONTROLS) {
      const code = control.codePointAt(0)?.toString(16);
      const actor = namedAgentActor(`Night${control}watch`);
      expect(actor.name, code).toBe("Night watch");
      expect(actor.id, code).toBe("night-watch");
      expect(fromHeaders({ "x-orbit-agent-name": `Night${control}watch` }).name, code).toBe("Night watch");
    }
  });

  it("is cleaned before the person's names are checked: lo\\u200ecal and the like are an agent's", () => {
    for (const mark of BIDI) {
      const hidden = `lo${mark}cal`;
      const code = mark.codePointAt(0)?.toString(16);
      expect(namedAgentActor(hidden), code).toMatchObject({ name: "agent local", id: "agent-local", type: "agent" });
      expect(fromHeaders({ "x-orbit-agent-name": hidden }), code).toMatchObject({ name: "agent local", id: "agent-local", type: "agent" });
      expect(fromHeaders({ "x-orbit-actor-type": "agent", "x-orbit-actor-id": hidden }).id, code).toBe("agent-local");
      expect(fromHeaders({ "x-orbit-agent-name": "crea", "x-orbit-actor-name": `\u202eowner` }).name, code).toBe("agent owner");
    }
    // ORBIT_AGENT_NAME reaches the same function through the environment.
    const env = readEnv({ HOME: "/nonexistent-home", DATA_DIR: "/nonexistent-data", ORBIT_AGENT_NAME: "lo\u2066cal" });
    expect(namedAgentActor(env.agentName)).toMatchObject({ name: "agent local", id: "agent-local" });
    // A clean ordinary name is the control: kept as it is.
    expect(namedAgentActor("claude")).toMatchObject({ name: "claude", id: "claude" });
  });

  it("is stored clean on the events an agent writes, while a card's title and a lane's name keep their marks", async () => {
    const orbit = createOrbit({ store: createMemoryStore(new MemoryData()), blobs: createMemoryBlobStore() });
    const person = orbit.client(localOwnerActor());
    const board = await person.boards.create({ name: "Marks", slug: "marks" });
    const title = "\u05e9\u05dc\u05d5\u05dd \u200fabc";
    const lane = "\u05e2\u05d1\u05e8\u05d9\u05ea\u200f lane";
    const state = await person.states.create("marks", { name: lane });
    expect(state.name, "a lane's name keeps its bidi mark").toBe(lane);
    const agent = orbit.client(fromHeaders({ "x-orbit-agent-name": "\u202ecrea\u2069" }));
    const card = await agent.tickets.create({ board: "marks", title });
    expect(card.title, "a card's title keeps its bidi mark").toBe(title);
    const data = await orbit.context(localOwnerActor()).store.board(board.id);
    const events = await data.read((r) => r.events.list({ ticketId: card.id }));
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      expect(event.actor).toBe("crea");
      expect(event.actor).not.toMatch(ANY_CONTROL);
      expect(JSON.parse(event.body_json)).toMatchObject({ actor_id: "crea", actor_type: "agent" });
    }
    await orbit.close();
  });
});
