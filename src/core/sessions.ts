/**
 * Agents' sessions on every board, for the quick menu (`GET /api/sessions`).
 * Not part of the command language, so agents
 * pay nothing for them.
 *
 * A session is one agent's run of writes on one board with no gap over 30
 * minutes; its id is `board id:agent:first event id`, so dismissing it hides
 * that run and not the agent. Its state comes from its last write:
 * - waiting: an ask, or a finish into a review lane, while the card still sits
 *   in the lane it moved to;
 * - working: any other write in the last 5 minutes;
 * - finished: anything else. A session shows until 2 hours after its last write.
 * A person's writes (actor `local`) are never sessions; an agent that never
 * said its name writes as `agent`. Events are read from each board, so writes
 * from MCP and the CLI in other processes count.
 */

import type { Ctx } from "./context.ts";
import { describeEvent } from "./describe.ts";
import { OrbitError } from "./errors.ts";
import type { AgentSession, Id, OrbitEvent, RegisteredBoard, State, Ticket } from "./model.ts";
import { asText } from "./text.ts";

const MINUTE = 60_000;
export const GAP_MS = 30 * MINUTE;
export const WORKING_MS = 5 * MINUTE;
export const SHOW_MS = 120 * MINUTE;
/** How far before the window a run is read back, so a long run keeps its first id. */
const LOOKBACK_MS = 24 * 60 * MINUTE;
const MAX_WINDOW_MS = 24 * 60 * MINUTE;
const PERSON = "local";
const UNNAMED = "agent";
const ORDER = { waiting: 0, working: 1, finished: 2 } as const;

/** "30m" or "2h" (at most 24h) in milliseconds; the default is 2 hours. */
export function parseWindow(value: unknown): number {
  if (value === undefined || value === null || value === "") return SHOW_MS;
  const match = /^(\d{1,4})(m|h)$/.exec(asText(value).trim());
  const ms = match ? Number(match[1]) * (match[2] === "h" ? 60 * MINUTE : MINUTE) : NaN;
  if (!(ms > 0 && ms <= MAX_WINDOW_MS)) throw new OrbitError("invalid_since", { message: "since takes a time like 30m or 2h, up to 24h." });
  return ms;
}

/** An event with its card's number, title and current lane, and an ask's question. */
export interface SessionEvent extends OrbitEvent {
  number: number | null;
  title: string | null;
  card_lane: string | null;
  question: string | null;
}

function bodyOf(json: string): Record<string, unknown> {
  try {
    const body: unknown = JSON.parse(json || "{}");
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function stateOf(last: SessionEvent, roles: Map<string, State["role"]>, nowMs: number): [AgentSession["state"], AgentSession["reason"]] {
  const body = bodyOf(last.body_json);
  const to = typeof body.to === "string" ? body.to : "";
  const stillThere = Boolean(to) && last.card_lane === to;
  if (last.type === "checkpoint_requested") return stillThere ? ["waiting", "ask"] : ["finished", null];
  if (last.type === "agent_completed") return stillThere && roles.get(to) === "review" ? ["waiting", "review"] : ["finished", null];
  return nowMs - Date.parse(last.created_at) <= WORKING_MS ? ["working", null] : ["finished", null];
}

/** The sessions on one board from its events, oldest first; runs whose last write is before `sinceMs` are left out. */
export function sessionsFromEvents(events: readonly SessionEvent[], options: { board: Pick<RegisteredBoard, "id" | "slug" | "name">; lanes?: Pick<State, "name" | "role">[]; nowMs: number; sinceMs: number }): AgentSession[] {
  const { board, nowMs, sinceMs } = options;
  const roles = new Map((options.lanes ?? []).map((lane) => [lane.name, lane.role]));
  const open = new Map<string, { actor: string; events: SessionEvent[]; lastMs: number }>();
  const runs: { actor: string; events: SessionEvent[]; lastMs: number }[] = [];
  for (const event of events) {
    if (!event.actor || event.actor === PERSON) continue;
    const time = Date.parse(event.created_at);
    const run = open.get(event.actor);
    if (run && time - run.lastMs <= GAP_MS) {
      run.events.push(event);
      run.lastMs = time;
    } else {
      if (run) runs.push(run);
      open.set(event.actor, { actor: event.actor, events: [event], lastMs: time });
    }
  }
  runs.push(...open.values());

  const sessions: AgentSession[] = [];
  for (const { actor, events: list, lastMs } of runs) {
    const first = list[0];
    const last = list[list.length - 1];
    if (!first || !last || lastMs < sinceMs) continue;
    const [state, reason] = stateOf(last, roles, nowMs);
    const withCard = [...list].reverse().find((event) => event.number !== null);
    const card = withCard?.ticket_id && withCard.number !== null ? { id: withCard.ticket_id, number: withCard.number, title: withCard.title ?? "" } : null;
    sessions.push({
      id: `${board.id}:${actor}:${first.id}`,
      board: { id: board.id, slug: board.slug, name: board.name },
      agent: actor,
      unnamed: actor === UNNAMED,
      state,
      reason,
      what: describeEvent(last),
      detail: reason === "ask" ? (last.question ?? "") : (card?.title ?? ""),
      card,
      started_at: first.created_at,
      at: last.created_at,
      writes: list.length
    });
  }
  return sortSessions(sessions);
}

function sortSessions(sessions: AgentSession[]): AgentSession[] {
  return sessions.sort((a, b) => ORDER[a.state] - ORDER[b.state] || Date.parse(b.at) - Date.parse(a.at));
}

/** Every board's sessions whose last write is within `since` (default 2h), with the window's start. */
export async function listSessions(c: Ctx, options: { since?: unknown } = {}): Promise<{ since: string; sessions: AgentSession[] }> {
  const windowMs = parseWindow(options.since);
  const nowMs = Date.parse(c.clock.now());
  const sinceMs = nowMs - windowMs;
  const from = new Date(sinceMs - LOOKBACK_MS).toISOString();
  const all: AgentSession[] = [];
  for (const row of await c.store.boards.list()) {
    try {
      const data = await c.store.board(row.id);
      const { events, lanes } = await data.read(async (r) => {
        // A moved card's history from its earlier board was written there, not here.
        const raw = (await r.events.list({ since: from })).filter((event) => event.actor !== PERSON && event.type !== "moved_history");
        if (!raw.length) return { events: [] as SessionEvent[], lanes: [] as State[] };
        const ids = [...new Set(raw.map((event) => event.ticket_id).filter((id): id is Id => id !== null))];
        const [states, tickets] = await Promise.all([r.states.list(), ids.length ? r.tickets.list({ ids }) : Promise.resolve([] as Ticket[])]);
        const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
        const laneName = new Map(states.map((state) => [state.id, state.name]));
        const questions = new Map<string, string>();
        for (const event of raw) {
          if (event.type !== "checkpoint_requested" || !event.ticket_id) continue;
          const key = `${event.ticket_id}\n${event.actor}`;
          if (questions.has(key)) continue;
          const asked = (await r.comments.list(event.ticket_id)).filter((comment) => comment.author === event.actor && comment.kind === "checkpoint");
          questions.set(key, asked[asked.length - 1]?.body ?? "");
        }
        const events = raw.map((event): SessionEvent => {
          const ticket = event.ticket_id ? byId.get(event.ticket_id) : undefined;
          return {
            ...event,
            number: ticket?.number ?? null,
            title: ticket?.title ?? null,
            card_lane: ticket ? (laneName.get(ticket.state_id) ?? null) : null,
            question: event.type === "checkpoint_requested" && event.ticket_id ? (questions.get(`${event.ticket_id}\n${event.actor}`) ?? null) : null
          };
        });
        return { events, lanes: states };
      });
      if (events.length) all.push(...sessionsFromEvents(events, { board: row, lanes, nowMs, sinceMs }));
    } catch {
      // One unreadable board never hides the others' sessions.
    }
  }
  return { since: new Date(sinceMs).toISOString(), sessions: sortSessions(all) };
}
