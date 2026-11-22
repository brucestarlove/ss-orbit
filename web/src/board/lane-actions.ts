// What the lane controls on the board do to the board's lanes: add one in
// place, choose where new cards land, move or delete one. Each is one request
// and a read of the board after it, and a refusal is said in a toast by
// `app.call`, as everywhere in the app.

import type { State } from "../../../src/core/model.ts";
import type { OrbitApp } from "../orbit/app.ts";
import { currentBoardOf } from "../orbit/context.tsx";
import { isAiReadyState } from "../orbit/stores.ts";

/** Every lane of the current board in order, the hidden AI Ready lane too. */
function allLanes(app: OrbitApp): State[] {
  const { data, boardId } = app.board.getState();
  return (data?.states ?? []).filter((state) => state.board_id === boardId).sort((a, b) => a.position - b.position);
}

function boardIdOf(app: OrbitApp): string {
  return currentBoardOf(app.board.getState())?.id ?? "";
}

/**
 * The ids of every lane in the order that puts `laneId` before the lane at
 * index `slot` of the lanes shown (the end when `slot` is how many there are).
 * A lane the board hides (AI Ready with AI off) stays behind the shown lane
 * it follows, so it moves with that lane and keeps its place otherwise.
 */
export function orderWithMove(all: State[], hiddenIds: ReadonlySet<string>, laneId: string, slot: number): string[] {
  const lead: State[] = [];
  const groups: State[][] = [];
  for (const lane of all) {
    if (!hiddenIds.has(lane.id)) groups.push([lane]);
    else (groups.at(-1) ?? lead).push(lane);
  }
  const from = groups.findIndex((group) => group[0]?.id === laneId);
  const moved = groups[from];
  if (!moved) return all.map((lane) => lane.id);
  groups.splice(from, 1);
  groups.splice(slot > from ? slot - 1 : slot, 0, moved);
  return [...lead, ...groups.flat()].map((lane) => lane.id);
}

/** The lanes the board shows, in order. */
export function shownLanes(app: OrbitApp): State[] {
  const board = currentBoardOf(app.board.getState());
  const all = allLanes(app);
  return board?.ai_enabled !== 0 ? all : all.filter((lane) => !isAiReadyState(lane));
}

/** Puts a lane before the shown lane at `slot`, as one write. Nothing is sent when the order is the same. */
export async function moveLane(app: OrbitApp, laneId: string, slot: number): Promise<void> {
  const all = allLanes(app);
  const shown = shownLanes(app);
  const hidden = new Set(all.filter((lane) => !shown.includes(lane)).map((lane) => lane.id));
  const order = orderWithMove(all, hidden, laneId, slot);
  if (order.join() === all.map((lane) => lane.id).join()) return;
  await app.call(() => app.client.states.reorder(boardIdOf(app), { state_ids: order }));
  await app.load();
}

/** Adds a lane before or after another, or at the end. */
export async function addLane(app: OrbitApp, name: string, place?: { before?: string; after?: string }): Promise<void> {
  await app.call(() => app.client.states.create(boardIdOf(app), { name, ...place }));
  await app.load();
}

/** Makes a lane where new cards land. */
export async function makeDefaultLane(app: OrbitApp, lane: State): Promise<void> {
  await app.call(() => app.client.states.update(lane.id, { is_default: true }, app.hint()));
  await app.load();
}

export async function renameLane(app: OrbitApp, lane: State, name: string): Promise<void> {
  await app.call(() => app.client.states.update(lane.id, { name }, app.hint()));
  await app.load();
}

export async function removeLane(app: OrbitApp, lane: State): Promise<void> {
  await app.call(() => app.client.states.remove(lane.id, app.hint()));
  await app.load();
}
