/**
 * Review verdicts: a reviewer's PASS, BLOCK or QUESTION on a card, with its
 * findings and the commands it ran as structured lists, so tools read them
 * instead of parsing comments.
 */

import type { BoardCtx } from "./context.ts";
import { OrbitError } from "./errors.ts";
import type { ErrorCode } from "./errors.ts";
import { record, touchTicket } from "./history.ts";
import type { Id, ReviewVerdict, Verdict } from "./model.ts";
import { optionalString, requiredString } from "./text.ts";
import { ticketOn } from "./tickets.ts";

const VERDICTS: readonly Verdict[] = ["PASS", "BLOCK", "QUESTION"];
const LISTS = ["blocking_findings", "optional_findings", "evidence_commands"] as const;

/** A verdict as answers show it: its lists parsed, under their names without `_json`. */
export type VerdictView = Omit<ReviewVerdict, "blocking_findings_json" | "optional_findings_json" | "evidence_commands_json"> & Record<(typeof LISTS)[number], unknown[]>;

function viewOf(row: ReviewVerdict): VerdictView {
  const { blocking_findings_json, optional_findings_json, evidence_commands_json, ...rest } = row;
  const parse = (json: string): unknown[] => JSON.parse(json || "[]") as unknown[];
  return {
    ...rest,
    blocking_findings: parse(blocking_findings_json),
    optional_findings: parse(optional_findings_json),
    evidence_commands: parse(evidence_commands_json),
    supersedes_prior_review_id: rest.supersedes_prior_review_id || null
  };
}

function list(value: unknown, field: string): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new OrbitError(`invalid_${field}` as ErrorCode);
  return value;
}

export interface NewVerdictInput {
  verdict?: unknown;
  blocking_findings?: unknown;
  optional_findings?: unknown;
  evidence_commands?: unknown;
  reviewer_profile?: unknown;
  reviewer_session_id?: unknown;
  reviewed_commit_sha?: unknown;
  dispatch_run_id?: unknown;
  supersedes_prior_review_id?: unknown;
}

export async function createVerdict(c: BoardCtx, ticketId: Id, input: NewVerdictInput): Promise<VerdictView> {
  const made = await c.data.write(async (w) => {
    const ticket = await ticketOn(w, ticketId);
    const verdict = requiredString(input.verdict, "verdict").toUpperCase();
    if (!(VERDICTS as readonly string[]).includes(verdict)) throw new OrbitError("invalid_review_verdict");
    const [blocking, optional, evidence] = LISTS.map((field) => list(input[field], field));
    const supersedes = optionalString(input.supersedes_prior_review_id) || null;
    if (supersedes) {
      const prior = await w.verdicts.get(supersedes);
      if (!prior) throw new OrbitError("invalid_supersedes_prior_review_id");
      if (prior.ticket_id !== ticket.id) throw new OrbitError("superseded_review_ticket_mismatch");
    }
    const at = c.clock.now();
    const row: ReviewVerdict = {
      id: c.ids.next(),
      ticket_id: ticket.id,
      verdict: verdict as Verdict,
      blocking_findings_json: JSON.stringify(blocking),
      optional_findings_json: JSON.stringify(optional),
      evidence_commands_json: JSON.stringify(evidence),
      reviewer_profile: optionalString(input.reviewer_profile),
      reviewer_session_id: optionalString(input.reviewer_session_id),
      reviewed_commit_sha: optionalString(input.reviewed_commit_sha),
      dispatch_run_id: optionalString(input.dispatch_run_id),
      supersedes_prior_review_id: supersedes,
      created_by: c.actor.name,
      created_at: at
    };
    await w.verdicts.insert(row);
    await w.tickets.update(ticket.id, { updated_at: at });
    await record(w, c, "review_verdict_created", ticket.id, {
      review_id: row.id,
      verdict,
      supersedes_prior_review_id: supersedes,
      reviewed_commit_sha: row.reviewed_commit_sha,
      dispatch_run_id: row.dispatch_run_id,
      actor_type: c.actor.type,
      actor_id: c.actor.id
    });
    await touchTicket(w, ticket.parent_ticket_id, at);
    return row;
  });
  c.changed(c.board.id);
  return viewOf(made);
}

export async function getVerdict(c: BoardCtx, reviewId: Id): Promise<VerdictView> {
  const row = await c.data.read((r) => r.verdicts.get(reviewId));
  if (!row) throw new OrbitError("review_verdict_not_found");
  return viewOf(row);
}

/** A card's verdicts, newest first; 50 unless `limit` says (at most 200). */
export async function listVerdicts(c: BoardCtx, ticketId: Id, options: { limit?: unknown } = {}): Promise<VerdictView[]> {
  const n = Number(options.limit ?? 50);
  const limit = !Number.isInteger(n) || n <= 0 ? 50 : Math.min(n, 200);
  return c.data.read(async (r) => {
    await ticketOn(r, ticketId);
    return (await r.verdicts.list(ticketId)).reverse().slice(0, limit).map(viewOf);
  });
}
