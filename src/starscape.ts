// Orbit in Starscape's shared formats: the search answer, for a host that holds Orbit in
// process (`@starlove/orbit/starscape`). The same answer comes over HTTP from
// `GET /api/search/all?format=starscape`. Notifications are made in this shape by the core
// (`client.notifications`), since a bell needs what only the events know.
import { boardColour } from "./core/colour.ts";
import { laneText } from "./core/describe.ts";
import type { CrossBoardHit, SearchAllAnswer } from "./core/search-all.ts";
import { boardHref, boardLink, cardHref, isoTime, pageBase, plain, priorityName, tagOf } from "./core/shared.ts";
import type { SharedHit, SharedPlace, SharedSearchAnswer } from "./core/shared.ts";

export type { NotificationKind, SharedActor, SharedHit, SharedNotification, SharedNotificationList, SharedPlace, SharedSearchAnswer } from "./core/shared.ts";
export { boardColour } from "./core/colour.ts";

/** The most hits the shared shape carries in one answer. */
const MOST_HITS = 50;

function hitOf(hit: CrossBoardHit, place: SharedPlace, slug: string, base: string): SharedHit {
  const lane = laneText(hit.state_name) || "Lane";
  const snippet = plain(hit.snippet, 320);
  const tags = (hit.labels ?? []).map(tagOf).filter(Boolean).slice(0, 12);
  return {
    app: "orbit",
    kind: "card",
    title: plain(hit.title, 200, "Untitled"),
    link: hit.link,
    href: cardHref(base, slug, hit.id),
    place,
    updated: isoTime(hit.updated_at),
    ...(snippet ? { snippet } : {}),
    trail: [lane],
    ...(hit.who ? { who: hit.who } : {}),
    ...(tags.length ? { tags } : {}),
    status: lane,
    done: hit.state_role === "done",
    extra: { number: hit.number, priority: priorityName(hit.priority), type: hit.type }
  };
}

/**
 * Orbit's answer from `searchAllBoards`, in the shared search shape, with hrefs under `base`
 * (where the app's page is mounted: `/`, or `/orbit/` in the Suite). Ask for the answer with
 * `details: true` so each hit carries its labels and who changed it last.
 *
 * A hit opens its card by the card's id. Boards come together, as Orbit's answer has them,
 * and what a board or the limit left out is counted in `more`.
 */
export function toStarscapeSearch(answer: SearchAllAnswer, options: { base: string }): SharedSearchAnswer {
  const base = pageBase(options.base);
  const results: SharedHit[] = [];
  let more = 0;
  for (const board of answer.boards) {
    const place: SharedPlace = { kind: "board", id: board.id, name: plain(board.name, 120, board.slug), color: boardColour(board.id), link: boardLink(board.slug), href: boardHref(base, board.slug) };
    more += board.more;
    for (const hit of board.hits) results.push(hitOf(hit, place, board.slug, base));
  }
  if (results.length > MOST_HITS) {
    more += results.length - MOST_HITS;
    results.length = MOST_HITS;
  }
  const failed = answer.skipped.length;
  return {
    starscape: 1,
    app: "orbit",
    query: plain(answer.query, 200),
    results,
    next: null,
    more,
    gaps: failed ? [{ reason: "failed", count: failed, text: failed === 1 ? "One board could not be searched." : `${failed} boards could not be searched.` }] : []
  };
}
