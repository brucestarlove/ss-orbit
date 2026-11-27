/**
 * Search on one board: open cards whose text, plan, summary, revisions or
 * agent-readable comments match, best first. A query that is a card number
 * (`12`, `#12`) puts that card first.
 */

import type { BoardCtx } from "./context.ts";
import type { Id, Label, Ticket } from "./model.ts";
import { cap, positiveInt, asText } from "./text.ts";
import { Lanes, labelsByTicket } from "./views.ts";
import type { BoardReader } from "../store/types.ts";

export interface SearchInput {
  q?: unknown;
  limit?: unknown;
  mode?: unknown;
  include_full?: unknown;
  fields?: unknown;
  max_chars_per_field?: unknown;
}

export type SearchMode = "ids" | "summary" | "full";

export interface Hit extends Ticket {
  state_name: string;
  state_role: string | null;
  board_slug: string;
  rank: number;
}

function modeOf(input: SearchInput): SearchMode {
  if (input.include_full === true) return "full";
  const mode = asText(input.mode ?? "summary").trim().toLowerCase();
  return mode === "ids" || mode === "full" ? mode : "summary";
}

function fieldsOf(fields: unknown): Set<string> | null {
  if (Array.isArray(fields)) return new Set(fields.map(String));
  if (typeof fields === "string" && fields.trim()) return new Set(fields.split(",").map((field) => field.trim()).filter(Boolean));
  return null;
}

function pick<T extends object>(row: T, fields: Set<string> | null): Partial<T> {
  if (!fields) return row;
  const picked: Partial<T> = {};
  for (const field of fields) if (Object.hasOwn(row, field)) Object.assign(picked, { [field]: row[field as keyof T] });
  return picked;
}

function numberQuery(q: string): number | null {
  const match = /^#?(\d+)$/.exec(q.trim());
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isSafeInteger(number) ? number : null;
}

/**
 * One hit. Which fields it has depends on the mode: `ids` gives ticket_id,
 * id, number and rank; `summary` (the default) adds title, state_name,
 * state_role, type, priority, parent_ticket_id, a snippet and the labels'
 * names; `full` gives the card's own fields, state_name, state_role,
 * board_slug, rank and the labels as records. With `fields`, only those named.
 */
export type SearchHit = Partial<Ticket> & {
  ticket_id?: Id;
  rank?: number;
  state_name?: string;
  state_role?: string | null;
  board_slug?: string;
  snippet?: string;
  labels?: string[] | Label[];
};

export interface SearchAnswer {
  query: string;
  mode: SearchMode;
  results: SearchHit[];
}

/**
 * The board's open cards that match `q`, best first, at most `limit`. With
 * `byNumber`, a query that is a card number puts that card first; with
 * `withLabels`, the labels of the cards found are read in the same snapshot,
 * and so is whatever `also` reads for the cards it is given.
 */
export async function rankedCards(
  c: BoardCtx,
  q: string,
  limit: number,
  options: { byNumber: boolean; withLabels: boolean; also?: (r: BoardReader, top: Hit[]) => Promise<void> }
): Promise<{ hits: Hit[]; labels: Map<Id, Label[]> }> {
  return c.data.read(async (r) => {
    const number = options.byNumber ? numberQuery(q) : null;
    const ranked = new Map<Id, number>();
    if (number !== null) {
      const ticket = await r.tickets.byNumber(number);
      if (ticket && !ticket.archived_at) ranked.set(ticket.id, -1);
    }
    for (const hit of await r.search.query(q, { limit })) if (!ranked.has(hit.ticket_id)) ranked.set(hit.ticket_id, hit.rank);
    const ids = [...ranked.keys()];
    if (!ids.length) return { hits: [] as Hit[], labels: new Map<Id, Label[]>() };
    const [lanes, tickets] = await Promise.all([Lanes.of(r), r.tickets.list({ ids, archived: false })]);
    const found: Hit[] = tickets.map((ticket) => ({ ...ticket, state_name: lanes.nameOf(ticket), state_role: lanes.roleOf(ticket), board_slug: c.board.slug, rank: ranked.get(ticket.id) ?? 0 }));
    found.sort((a, b) => a.rank - b.rank || b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id));
    const top = found.slice(0, limit);
    await options.also?.(r, top);
    return { hits: top, labels: options.withLabels ? await labelsByTicket(r, top.map((hit) => hit.id)) : new Map<Id, Label[]>() };
  });
}

export async function searchTickets(c: BoardCtx, input: SearchInput): Promise<SearchAnswer> {
  const q = asText(input.q ?? "").trim();
  const limit = Math.min(Number(input.limit || 20), 50);
  const mode = modeOf(input);
  const maxChars = positiveInt(input.max_chars_per_field, 0);
  const fields = fieldsOf(input.fields);
  if (!q) return { query: q, mode, results: [] };

  const { hits, labels } = await rankedCards(c, q, limit, { byNumber: true, withLabels: true });

  const results = hits.map((hit): SearchHit => {
    const cardLabels = labels.get(hit.id) ?? [];
    if (mode === "ids") return pick({ ticket_id: hit.id, id: hit.id, number: hit.number, rank: hit.rank }, fields);
    if (mode === "full") {
      const full = { ...hit, labels: cardLabels };
      if (maxChars) for (const key of ["description", "ai_plan", "implementation_summary", "implementation_updates"] as const) full[key] = cap(full[key], maxChars);
      return pick(full, fields);
    }
    return pick({
      ticket_id: hit.id,
      id: hit.id,
      number: hit.number,
      title: hit.title,
      state_name: hit.state_name,
      state_role: hit.state_role,
      type: hit.type,
      priority: hit.priority,
      parent_ticket_id: hit.parent_ticket_id,
      rank: hit.rank,
      snippet: cap(hit.description || hit.ai_plan || hit.implementation_summary || "", maxChars || 240),
      labels: cardLabels.map((label) => label.name)
    }, fields);
  });
  return { query: q, mode, results };
}
