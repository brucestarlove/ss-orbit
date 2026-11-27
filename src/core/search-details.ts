/**
 * What the search across boards adds for the Suite's shape: each shown card's
 * labels and who changed it last, read inside the board's one snapshot. Kept
 * apart from `search-all.ts` and loaded when asked for, so the browser
 * edition's first load doesn't carry it.
 */

import type { Ctx } from "./context.ts";
import type { Id } from "./model.ts";
import type { Hit } from "./search.ts";
import { eventActor, tagOf } from "./shared.ts";
import type { SharedActor } from "./shared.ts";
import { labelsByTicket } from "./views.ts";
import type { BoardReader } from "../store/types.ts";

export interface CardExtras {
  labels: string[];
  who: SharedActor | null;
}

/** Every event a card's own change writes: the newest one says who last changed it. */
const CARD_EVENTS = [
  "ticket_created",
  "ticket_updated",
  "state_changed",
  "ticket_restored",
  "comment_created",
  "comment_ai_omission_changed",
  "relation_created",
  "relation_deleted",
  "attachment_created",
  "attachment_deleted",
  "review_verdict_created",
  "agent_claimed",
  "checkpoint_requested",
  "agent_completed",
  "ticket_moved_in"
] as const;

/** The labels and last changer of these cards, in the reader's own snapshot. */
export async function readExtras(r: BoardReader, c: Ctx, hits: readonly Hit[]): Promise<Map<Id, CardExtras>> {
  const out = new Map<Id, CardExtras>();
  const ids = hits.map((hit) => hit.id);
  if (!ids.length) return out;
  const [labels, newest] = await Promise.all([labelsByTicket(r, ids), r.events.latest(ids, CARD_EVENTS)]);
  const last = new Map(newest.map((event) => [event.ticket_id, event]));
  for (const id of ids) {
    const event = last.get(id);
    out.set(id, { labels: (labels.get(id) ?? []).map((label) => tagOf(label.name)).filter(Boolean), who: event ? eventActor(event, c.actor) : null });
  }
  return out;
}
