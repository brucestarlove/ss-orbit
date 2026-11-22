/**
 * Lanes: making, renaming, reordering and deleting them. A lane's role ties it
 * to the agent flow; the AI Ready lane keeps its name, since agents take work
 * from it by name.
 */

import type { BoardCtx } from "./context.ts";
import { OrbitError } from "./errors.ts";
import { record } from "./history.ts";
import type { Id, State } from "./model.ts";
import { laneNameOf, normalizeStateRole } from "./text.ts";
import type { BoardWriter, StatePatch } from "../store/types.ts";

const AI_READY = "AI Ready";
const AGENT_ROLES: ReadonlySet<State["role"]> = new Set(["ai_ready", "in_progress", "review"]);

/** Takes a role from whichever other lane holds it: at most one lane per board plays each role. */
async function freeRole(w: BoardWriter, role: State["role"], except: Id | null): Promise<void> {
  if (!role) return;
  for (const state of await w.states.list()) {
    if (state.role === role && state.id !== except) await w.states.update(state.id, { role: null });
  }
}

/** The board's lanes in the order they show: by position, ties by when each was written. */
function inOrder(states: State[]): State[] {
  return states.map((state, index) => ({ state, index })).sort((a, b) => a.state.position - b.state.position || a.index - b.index).map((entry) => entry.state);
}

/** A lane named by id or by name. */
function laneNamed(states: State[], which: unknown): State {
  const text = typeof which === "string" ? which.trim() : "";
  const found = text ? (states.find((s) => s.id === text) ?? states.find((s) => s.name === text)) : undefined;
  if (!found) throw new OrbitError("state_not_found");
  return found;
}

/**
 * Makes a lane: at the end, or in place with `before` or `after` (a lane's id
 * or name). The lanes' positions are made 0 to n-1 in the same write, which
 * is one history line.
 */
export async function createState(c: BoardCtx, input: { name?: unknown; role?: unknown; before?: unknown; after?: unknown }): Promise<State> {
  const placed = input.before !== undefined && input.before !== null;
  const afterGiven = input.after !== undefined && input.after !== null;
  if (placed && afterGiven) throw new OrbitError("invalid_state_place", { message: "Give a lane to go before or one to go after, not both." });
  const role = input.role !== undefined ? normalizeStateRole(input.role) : null;
  let name: string;
  if (role === "ai_ready") {
    if (input.name && input.name !== AI_READY) throw new OrbitError("ai_ready_lane_must_be_named_ai_ready");
    name = AI_READY;
  } else {
    name = laneNameOf(input.name);
  }
  const state = await c.data.write(async (w) => {
    await freeRole(w, role, null);
    const states = inOrder(await w.states.list());
    let at = states.length;
    if (placed || afterGiven) {
      const anchor = laneNamed(states, placed ? input.before : input.after);
      at = states.indexOf(anchor) + (placed ? 0 : 1);
    }
    const made: State = { id: c.ids.next(), board_id: c.board.id, name, position: at, is_default: 0, role, created_at: c.clock.now() };
    await w.states.insert(made);
    for (const [position, lane] of states.entries()) {
      const next = position >= at ? position + 1 : position;
      if (lane.position !== next) await w.states.update(lane.id, { position: next });
    }
    await record(w, c, "state_created", null, { board_id: c.board.id, state_id: made.id, name, role });
    return made;
  });
  c.changed(c.board.id);
  return state;
}

export async function updateState(c: BoardCtx, stateId: Id, input: { name?: unknown; is_default?: unknown; role?: unknown }): Promise<State> {
  const state = await c.data.write(async (w) => {
    const before = await w.states.get(stateId);
    if (!before) throw new OrbitError("state_not_found");
    const patch: StatePatch = {};
    if (input.name !== undefined) {
      const name = laneNameOf(input.name);
      if (before.role === "ai_ready" && name !== AI_READY) throw new OrbitError("cannot_rename_ai_ready_lane");
      patch.name = name;
    }
    if (input.is_default !== undefined) {
      const isDefault = input.is_default ? 1 : 0;
      if (isDefault) {
        for (const other of await w.states.list()) {
          if (other.is_default) await w.states.update(other.id, { is_default: 0 });
        }
      }
      patch.is_default = isDefault;
    }
    if (input.role !== undefined) {
      const role = normalizeStateRole(input.role);
      await freeRole(w, role, stateId);
      if (role === "ai_ready") {
        const finalName = input.name !== undefined ? laneNameOf(input.name) : before.name;
        if (finalName !== AI_READY) {
          if (input.name !== undefined) throw new OrbitError("ai_ready_lane_must_be_named_ai_ready");
          patch.name = AI_READY;
        }
      }
      patch.role = role;
    }
    if (!Object.keys(patch).length) return before;
    const after = await w.states.update(stateId, patch);
    await record(w, c, "state_updated", null, { board_id: c.board.id, state_id: stateId, fields: Object.keys(input) });
    return after;
  });
  c.changed(c.board.id);
  return state;
}

/** Puts the lanes in this order; every lane of the board, each once. */
export async function reorderStates(c: BoardCtx, input: { state_ids?: unknown }): Promise<State[]> {
  const ids = Array.isArray(input.state_ids) ? input.state_ids.map(String) : [];
  const states = await c.data.write(async (w) => {
    const existing = (await w.states.list()).map((state) => state.id);
    if (ids.length !== existing.length || !existing.every((id) => ids.includes(id))) throw new OrbitError("invalid_state_order");
    for (const [position, id] of ids.entries()) await w.states.update(id, { position });
    await record(w, c, "states_reordered", null, { board_id: c.board.id, state_ids: ids });
    return w.states.list();
  });
  c.changed(c.board.id);
  return states;
}

/** Deletes an empty lane; the board keeps at least one, and a default. */
export async function deleteState(c: BoardCtx, stateId: Id): Promise<{ ok: true; deleted_state_id: Id }> {
  const answer = await c.data.write(async (w) => {
    const states = await w.states.list();
    const state = states.find((s) => s.id === stateId);
    if (!state) throw new OrbitError("state_not_found");
    if ((await w.tickets.list({ state: stateId })).length) throw new OrbitError("state_has_tickets");
    if (states.length <= 1) throw new OrbitError("cannot_delete_last_state");
    // The agents' lanes stay while AI is on: take, finish and ask need them.
    if (state.role && AGENT_ROLES.has(state.role) && (await w.board.get()).ai_enabled) throw new OrbitError("agent_lane_needed", { message: "Agents need AI Ready, In Progress and Review while AI is on. Turn AI off in Settings, AI, to delete this lane." });
    await w.states.remove(stateId);
    const rest = states.filter((s) => s.id !== stateId);
    for (const [position, s] of rest.entries()) {
      if (s.position !== position) await w.states.update(s.id, { position });
    }
    const first = rest[0];
    if (state.is_default && first) await w.states.update(first.id, { is_default: 1 });
    await record(w, c, "state_deleted", null, { board_id: c.board.id, state_id: stateId, name: state.name });
    return { ok: true as const, deleted_state_id: stateId };
  });
  c.changed(c.board.id);
  return answer;
}
