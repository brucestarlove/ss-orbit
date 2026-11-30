/**
 * Orbit's own words for what people wrote and what happened: text folded to
 * one safe line, and an event said as a short phrase ("took #14"). Shared by
 * the command language's answers and the quick menu's sessions.
 */

import { asText } from "./text.ts";
import { WHO_KEYS } from "./model.ts";

/**
 * Text as one safe line: control characters and line breaks become spaces,
 * so a title can never forge a lane header or another card's line.
 */
export function oneLine(value: unknown, max = 160): string {
  const clean = asText(value ?? "")
     
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** A lane's name as shown: one line (a board made before lane names were cleaned may hold anything). */
export function laneText(name: unknown): string {
  return oneLine(name, 60);
}

const FIELD_WORDS: Record<string, string> = {
  parent_ticket_id: "parent",
  ai_plan: "plan",
  implementation_summary: "summary",
  implementation_updates: "revisions",
  state_id: "lane",
  plan_artifact_path: "plan link",
  implementation_artifact_path: "summary link",
  nebula_url: "Nebula link"
};

/** An event with its card's number and title, as `changes` and the sessions read it. */
export interface EventLine {
  type: string;
  body_json: string;
  number?: number | null;
  title?: string | null;
}

/** One event in words: "took #14", "asked about #8 (In Progress -> Review)". */
export function describeEvent(event: EventLine): string {
  const n = event.number ? `#${event.number}` : "a card";
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(event.body_json || "{}");
    if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
  } catch {
    body = {};
  }
  const from = body.from;
  const to = body.to;
  const path = from && to ? ` (${laneText(from)} -> ${laneText(to)})` : to ? ` (-> ${laneText(to)})` : "";
  switch (event.type) {
    case "ticket_created":
      return `created ${n} ${oneLine(body.title || event.title || "", 80)}`.trimEnd();
    case "agent_claimed":
      if (body.took_over_from) return `took over ${n} from @${oneLine(body.took_over_from, 40)}`;
      return from && from === to ? `took ${n}` : `took ${n}${path}`;
    case "state_changed":
      return `moved ${n}${path}`;
    case "agent_completed":
      return `finished ${n}${path}`;
    case "checkpoint_requested":
      return `asked about ${n}${path}`;
    case "comment_created":
      return `noted on ${n}`;
    case "ticket_updated":
      return `edited ${n} (${Object.keys(body).filter((key) => !WHO_KEYS.includes(key)).map((key) => FIELD_WORDS[key] ?? key).join(", ") || "fields"})`;
    case "ticket_archived":
      return `archived ${n}`;
    case "ticket_restored":
      return `restored ${n}`;
    case "ticket_deleted":
      return `deleted ${oneLine(body.title || "a card", 80)}`;
    case "relation_created":
      if (typeof body.target_board === "string" && typeof body.target_number === "number") return `linked ${n} to ${body.target_board}#${body.target_number} (${asText(body.type ?? "").replace(/_/g, " ")})`;
      return `linked ${n} (${asText(body.type ?? "").replace(/_/g, " ")})`;
    case "relation_deleted":
      return `unlinked ${n}`;
    case "board_entry_created":
      return `wrote a ${typeof body.type === "string" && body.type ? body.type : "journal entry"} in the journal`;
    // A card moved between boards: one line on each board, and its history from before.
    case "ticket_moved_out":
      return `moved ${n} to ${laneText(body.to)}`;
    case "ticket_moved_in":
      return `moved ${n} here from ${laneText(body.from)}${typeof body.left_epic === "number" ? `, out of epic #${body.left_epic}` : ""}`;
    case "moved_history":
      return `${describeEvent({ ...event, type: asText(body.type), body_json: JSON.stringify(body.body ?? {}) })} (on ${laneText(body.board)})`;
    default:
      return `${event.type.replace(/_/g, " ")}${event.number ? ` ${n}` : ""}`;
  }
}
