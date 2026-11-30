// The fault wrapper is invisible until it fails: the whole storage contract
// holds through it, and a fault fails exactly the call it names.

import { describe, expect, it } from "vitest";
import { createMemoryStore, MemoryData } from "../../src/adapters/memory/index.ts";
import { OrbitError } from "../../src/core/errors.ts";
import { registerStoreConformance } from "../../src/store/conformance.ts";
import { faultyStore } from "./faulty-store.ts";

registerStoreConformance({ describe, it }, "memory through the fault wrapper", () => {
  const data = new MemoryData();
  return { open: () => Promise.resolve(faultyStore(createMemoryStore(data))) };
});

const board = {
  id: "b1",
  slug: "harbor",
  name: "Harbor",
  repo_url: "",
  default_branch: "main",
  project_notes: "",
  agent_instructions: "",
  ai_enabled: 1 as const,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  links: null
};
const lane = { id: "s1", board_id: "b1", name: "Todo", position: 0, is_default: 1 as const, role: null, created_at: board.created_at };
const card = (id: string) => ({
  id,
  board_id: "b1",
  title: id,
  description: "",
  type: "task" as const,
  parent_ticket_id: null,
  ai_plan: "",
  plan_artifact_path: "",
  implementation_summary: "",
  implementation_artifact_path: "",
  implementation_updates: "",
  nebula_url: "",
  state_id: "s1",
  priority: 2 as const,
  created_by: "local",
  created_at: board.created_at,
  updated_at: board.created_at,
  archived_at: null
});

describe("faultyStore", () => {
  it("fails the chosen call inside a write, which then leaves the board as it was", async () => {
    const full = new OrbitError("storage_full");
    const store = faultyStore(createMemoryStore(), [{ at: "tickets.create", after: 1, times: 1, error: () => full }]);
    await store.boards.create(board, (w) => w.states.insert(lane));
    const harbor = await store.board("b1");

    await harbor.write((w) => w.tickets.create(card("t1")));
    await expect(harbor.write(async (w) => {
      await w.tickets.update("t1", { title: "renamed" });
      return w.tickets.create(card("t2"));
    })).rejects.toBe(full);
    await harbor.write((w) => w.tickets.create(card("t3")));

    const cards = await harbor.read((r) => r.tickets.list());
    expect(cards.map((ticket) => [ticket.id, ticket.number, ticket.title])).toEqual([["t1", 1, "t1"], ["t3", 2, "t3"]]);
    expect(store.calls.filter((call) => call.path === "tickets.create").map((call) => call.inWrite)).toEqual([true, true, true]);
  });

  it("fails a store's own calls, before they reach the adapter", async () => {
    const busy = new OrbitError("storage_busy");
    const store = faultyStore(createMemoryStore(), [{ at: "board.write", error: () => busy }]);
    await store.boards.create(board, (w) => w.states.insert(lane));
    const harbor = await store.board("b1");
    let ran = false;
    await expect(harbor.write(() => {
      ran = true;
      return Promise.resolve();
    })).rejects.toBe(busy);
    expect(ran).toBe(false);
    expect(await harbor.read((r) => r.states.list())).toEqual([lane]);
  });
});
