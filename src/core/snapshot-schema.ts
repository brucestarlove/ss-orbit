/**
 * What an import may carry, checked with zod. Its own module so zod loads
 * only when an import runs: the commands people run most never pay for it.
 */

import { z } from "zod";
import type { BoardLink } from "./model.ts";
import { EXPORT_FORMAT } from "./snapshots.ts";

import { lenientLinks } from "./links.ts";

// No compiled parsers: zod's probe for them runs `new Function`, which the
// app page's script policy refuses (and reports) in the browser edition.
// Imports are rare, so the interpreted parse costs nothing anyone sees.
z.config({ jitless: true });

// What an import may carry. Records are loose (an older export has more
// fields, a hand-made one fewer); what Orbit needs to keep a record is checked.
// zod 4 treats a bare z.unknown() key as required, so every key Orbit fills
// in by itself when it's missing is marked optional.

const text = z.string().nullish().transform((value) => value ?? "");
const maybeText = z.string().nullish().transform((value) => value || null);
const flag = z.union([z.number(), z.boolean()]).nullish().transform((value) => (value ? 1 : 0));
const id = z.string().min(1);

export const BoardIn = z.looseObject({ slug: text, name: text, repo_url: text, default_branch: text, project_notes: text, agent_instructions: text, ai_enabled: z.unknown().optional(), created_at: maybeText, updated_at: maybeText });
const StateIn = z.looseObject({ id, name: z.unknown().optional(), position: z.number(), is_default: flag, role: maybeText, created_at: maybeText });
const LabelIn = z.looseObject({ id, name: z.string(), color: maybeText, created_at: maybeText });
const TicketIn = z.looseObject({
  id,
  number: z.number().int(),
  title: z.string(),
  description: text,
  type: maybeText,
  parent_ticket_id: maybeText,
  ai_plan: text,
  plan_artifact_path: text,
  implementation_summary: text,
  implementation_artifact_path: text,
  implementation_updates: text,
  nebula_url: z.unknown().optional(),
  state_id: id,
  priority: z.unknown().optional(),
  created_by: maybeText,
  created_at: maybeText,
  updated_at: maybeText,
  archived_at: maybeText,
  labels: z.array(z.looseObject({ id })).nullish()
});
const CommentIn = z.looseObject({ id, ticket_id: id, author: maybeText, kind: maybeText, body: text, omitted_for_ai: flag, created_at: maybeText });
const VerdictIn = z.looseObject({
  id,
  ticket_id: id,
  verdict: z.enum(["PASS", "BLOCK", "QUESTION"]),
  blocking_findings_json: maybeText,
  optional_findings_json: maybeText,
  evidence_commands_json: maybeText,
  reviewer_profile: text,
  reviewer_session_id: text,
  reviewed_commit_sha: text,
  dispatch_run_id: text,
  supersedes_prior_review_id: maybeText,
  created_by: maybeText,
  created_at: maybeText
});
const RelationIn = z.looseObject({ id, source_ticket_id: id, target_ticket_id: id, type: maybeText, created_at: maybeText });
const EntryIn = z.looseObject({ id, type: z.unknown().optional(), title: z.unknown().optional(), body: text, ticket_id: maybeText, created_by: maybeText, created_at: maybeText, updated_at: maybeText, struck_at: maybeText });
const EventIn = z.looseObject({ id, ticket_id: maybeText, actor: maybeText, type: maybeText, body_json: maybeText, created_at: maybeText });
const list = <T extends z.ZodType>(item: T) => z.array(item).nullish().transform((value) => value ?? []);

export const SnapshotIn = z.looseObject({
  format: z.literal(EXPORT_FORMAT),
  source_format: z.string().optional(),
  imported_counts: z.record(z.string(), z.number()).optional(),
  board: z.unknown(),
  states: list(StateIn),
  labels: list(LabelIn),
  tickets: list(TicketIn),
  comments: list(CommentIn),
  review_verdicts: list(VerdictIn),
  relations: list(RelationIn),
  // Checked one by one where they're kept (snapshots.ts), so one odd link never stops a board.
  cross_board_relations: list(z.record(z.string(), z.unknown())),
  // An agent's export says how many comments hidden from AI it left out. Read as sent, never coerced:
  // a replace from a file that has the key goes ahead only when it is exactly 0 (importReplacing).
  comments_hidden_from_ai_left_out: z.unknown().optional(),
  attachments: list(z.record(z.string(), z.unknown())),
  board_entries: list(EntryIn),
  events: list(EventIn)
});

/** `board.links` is cleaned once read (`boardOf`): absent when the file has no `links` key, as an older Orbit's export doesn't. */
export type Snapshot = z.infer<typeof SnapshotIn> & { board: z.infer<typeof BoardIn> & { links?: BoardLink[] | null } };

/**
 * An export's board, checked, its links cleaned leniently (a bad link
 * dropped, never the file refused) and left absent when the file has no key.
 * Here, not in snapshots.ts, so it loads with the import and never with the
 * board's first paint.
 */
export function boardOf(raw: unknown, newId: () => string): Snapshot["board"] | null {
  const board = BoardIn.safeParse(raw);
  if (!board.success) return null;
  const { links, ...rest } = board.data;
  return Object.hasOwn(board.data, "links") ? { ...rest, links: lenientLinks(links, newId) } : rest;
}

