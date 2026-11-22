// What a lane may do, as the board's rules say it: shared by the lane header's
// menu and Settings, Lanes, so both refuse the same things for the same reasons.

import type { State } from "../../../src/core/model.ts";

/** The lanes agents work through: kept while AI is on, since take, finish and ask need them. */
const AGENT_LANE_ROLES = new Set(["ai_ready", "in_progress", "review"]);

/** True for a lane that must stay while AI is on. */
export function isAgentLane(lane: Pick<State, "role">): boolean {
  return lane.role !== null && AGENT_LANE_ROLES.has(lane.role);
}

/**
 * Why a lane can't be deleted, or null when it can: it has cards (they'd be
 * orphaned), it's the board's last lane, agents need it while AI is on, or
 * it's where new cards land (a board keeps exactly one such lane).
 */
export function deleteBlock(lane: State, cardCount: number, laneCount: number, aiEnabled: boolean): string | null {
  if (cardCount > 0) return `It holds ${cardCount} card${cardCount === 1 ? "" : "s"}`;
  if (laneCount <= 1) return "It is the board's only lane";
  if (aiEnabled && isAgentLane(lane)) return "Agents need it while AI is on";
  if (lane.is_default) return "New cards land here. Pick another lane for them first";
  return null;
}

/** Why a lane keeps its name, or null: the AI Ready lane, which agents take work from by name, while AI is on. */
export function renameBlock(lane: Pick<State, "role" | "name">, aiEnabled: boolean): string | null {
  return aiEnabled && (lane.role === "ai_ready" || lane.name === "AI Ready") ? "AI Ready keeps its name while AI is on, because agents take cards from it by name" : null;
}
