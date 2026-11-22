/**
 * The board a newcomer finds in the browser edition: lanes, a few cards
 * that show the way around, and a note. Made once, through the core, by
 * whichever tab gets there first.
 */

import { localOwnerActor } from "../core/actors.ts";
import type { Locks } from "../adapters/indexeddb/locks.ts";
import type { Orbit } from "../orbit.ts";

const LANES: [string, string | null, boolean?][] = [
  ["Backlog", null],
  ["Todo", null, true],
  ["In Progress", "in_progress"],
  ["Review", "review"],
  ["Done", "done"],
  ["Cancelled", null]
];

export async function seedPreviewBoard(orbit: Orbit, locks: Locks): Promise<void> {
  const client = orbit.client({ ...localOwnerActor(), id: "system", name: "system" });
  await locks.request("orbit-browser-edition:seed", async () => {
    if ((await client.boards.list()).boards.length) return;
    const board = await client.boards.create({ name: "Preview Board", slug: "preview", ai_enabled: false, states: LANES });
    await client.boards.update(board.slug, {
      project_notes:
        "This preview lives entirely in your browser (IndexedDB). Use it to try the flow; export the snapshot from Settings → Data when you want to move to a real Orbit install.",
      agent_instructions:
        "Preview edition has no agent or MCP integration. Install the full Orbit app with npm i -g @starlove/orbit, then run orbit run and create or import a board."
    });
    const hint = { board_id: board.id };
    const lanes = (await client.bootstrap(hint)).states;
    const lane = (name: string): string | undefined => lanes.find((state) => state.name === name)?.id;
    const epic = await client.tickets.create({
      ...hint,
      title: "Try the preview kanban",
      description: "This onboarding card is for the in-browser preview. Drag it across lanes, edit fields, add comments: it all stays in this browser only.",
      type: "epic",
      ai_plan: "1. Drag this card to In Progress.\n2. Add a comment.\n3. Export the snapshot from Settings → Data.",
      state_id: lane("Todo"),
      priority: 4,
      labels: ["onboarding", "needs-decomposition"]
    });
    await client.tickets.create({
      ...hint,
      title: "Edit a card and watch it persist",
      description: "Click into a card, change its title, refresh: your edit survives because it lives in IndexedDB.",
      type: "feature",
      parent_ticket_id: epic.id,
      state_id: lane("Todo"),
      priority: 3,
      labels: ["onboarding"]
    });
    await client.tickets.create({
      ...hint,
      title: "Move me to In Progress",
      description: "Drag this card to the In Progress lane, then to Review.",
      type: "task",
      parent_ticket_id: epic.id,
      state_id: lane("Backlog"),
      priority: 2,
      labels: ["onboarding"]
    });
    await client.tickets.create({
      ...hint,
      title: "Export your snapshot when ready",
      description: "Settings → Data → Export downloads a JSON snapshot you can import into a real Orbit install.",
      type: "task",
      state_id: lane("Backlog"),
      priority: 1,
      labels: ["onboarding"]
    });
    await client.comments.create(epic.id, { body: "Welcome to the Orbit preview. Everything lives in your browser.", kind: "note" }, hint);
  });
}
