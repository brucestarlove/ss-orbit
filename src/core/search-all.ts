/**
 * Search across every board of one Orbit, for people. Each board is searched
 * with its own index (scores from separate indexes don't compare), so the
 * answer is grouped by board: the board in view first, then the others by
 * the time of their newest hit.
 *
 * The answer carries what a shell that merges several apps' searches needs:
 * the app, the place (a board's slug and name), and per hit a title, a
 * snippet, a link and when the card last changed.
 */

import { isAgent, onBoard } from "./context.ts";
import type { Ctx } from "./context.ts";
import { OrbitError, isOrbitError } from "./errors.ts";
import type { Id, RegisteredBoard, Timestamp } from "./model.ts";
import { rankedCards } from "./search.ts";
import type { Hit } from "./search.ts";
import type { CardExtras } from "./search-details.ts";
import type { SharedActor } from "./shared.ts";
import { asText, cap, positiveInt } from "./text.ts";

export interface SearchAllInput {
  q?: unknown;
  /** The board in view, by slug or id: its group comes first. */
  current?: unknown;
  /** How many hits to show for each board (5 when absent, at most 50). */
  per_board?: unknown;
  /** How many hits to show in all (50 when absent, at most 200). */
  limit?: unknown;
  /**
   * `true` adds each shown card's labels and who changed it last, which the
   * Suite's shape carries. They are read in the board's one snapshot, for the
   * cards shown only. Left out, the answer is exactly what it always was. In
   * process only: over HTTP, `?format=starscape` asks for them.
   */
  details?: unknown;
}

export interface CrossBoardHit {
  id: Id;
  number: number;
  title: string;
  state_name: string;
  state_role: string | null;
  type: string;
  priority: number;
  snippet: string;
  updated_at: Timestamp;
  /** The card's link: `orbit:card/<board slug>/<number>`. */
  link: string;
  /** The card's labels, only when `details` was asked. */
  labels?: string[];
  /** Who made the card's newest event; null when it has none; only when `details` was asked. */
  who?: SharedActor | null;
}

export interface BoardHits {
  id: Id;
  slug: string;
  name: string;
  /** The board's hits in its own order, at most the per-board count. */
  hits: CrossBoardHit[];
  /** How many more cards on this board match than are shown. */
  more: number;
  /** True when `more` stops where the board's own search stops: there may be still more. */
  more_capped: boolean;
}

export interface SkippedBoard {
  id: Id;
  slug: string;
  name: string;
  /** An error code, or `unreadable`. Never a path. */
  reason: string;
}

export interface SearchAllAnswer {
  app: "orbit";
  query: string;
  /** The slug of the board in view, when it was named and exists. */
  current: string | null;
  /** The boards with a match, the board in view first. A board with no match is left out. */
  boards: BoardHits[];
  /** Boards that could not be searched; the others still answered. */
  skipped: SkippedBoard[];
  /** How many hits are shown in all. */
  shown: number;
}

/** How many of a board's matches are read, so the rest can be counted. */
const READ_PER_BOARD = 50;
/** Boards searched at once; one slow store never holds the rest. */
const AT_ONCE = 4;

interface Found {
  board: RegisteredBoard;
  hits: Hit[];
  newest: Timestamp;
  extras: Map<Id, CardExtras>;
}

function crossHit(hit: Hit, extra?: CardExtras): CrossBoardHit {
  return {
    id: hit.id,
    number: hit.number,
    title: hit.title,
    state_name: hit.state_name,
    state_role: hit.state_role,
    type: hit.type,
    priority: hit.priority,
    snippet: cap(hit.description || hit.ai_plan || hit.implementation_summary || "", 240),
    updated_at: hit.updated_at,
    link: `orbit:card/${hit.board_slug}/${hit.number}`,
    ...(extra ? { labels: extra.labels, who: extra.who } : {})
  };
}

export async function searchAllBoards(c: Ctx, input: SearchAllInput): Promise<SearchAllAnswer> {
  // First, before anything is read: a search across boards would show an agent boards it should not see.
  if (isAgent(c.actor)) throw new OrbitError("all_boards_search_for_people_only");
  const q = asText(input.q ?? "").trim();
  const perBoard = Math.min(positiveInt(input.per_board, 5), 50);
  const overall = Math.min(positiveInt(input.limit, 50), 200);
  const details = input.details === true;
  const boards = await c.store.boards.list();
  const wanted = asText(input.current ?? "").trim();
  const inView = wanted ? (boards.find((b) => b.id === wanted) ?? boards.find((b) => b.slug === wanted)) : undefined;
  const answer: SearchAllAnswer = { app: "orbit", query: q, current: inView?.slug ?? null, boards: [], skipped: [], shown: 0 };
  if (!q) return answer;

  const found: Found[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let i = next++; i < boards.length; i = next++) {
      const board = boards[i];
      if (!board) return;
      try {
        const ctx = await onBoard(c, board);
        // A card number names one card on one board; across boards it would list a card from each.
        let extras: Found["extras"] = new Map();
        const { hits } = await rankedCards(ctx, q, READ_PER_BOARD, {
          byNumber: board.id === inView?.id,
          withLabels: false,
          // At most `perBoard` of a board's hits can be shown, so only those are read about.
          also: details ? async (r, top) => void (extras = await (await import("./search-details.ts")).readExtras(r, c, top.slice(0, perBoard))) : undefined
        });
        if (hits.length) found.push({ board, hits, extras, newest: hits.reduce((latest, hit) => (hit.updated_at > latest ? hit.updated_at : latest), "") });
      } catch (error) {
        answer.skipped.push({ id: board.id, slug: board.slug, name: board.name, reason: isOrbitError(error) ? error.code : "unreadable" });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, boards.length) }, worker));

  found.sort((a, b) => Number(b.board.id === inView?.id) - Number(a.board.id === inView?.id) || b.newest.localeCompare(a.newest) || a.board.name.localeCompare(b.board.name));
  answer.skipped.sort((a, b) => a.slug.localeCompare(b.slug));
  let room = overall;
  for (const { board, hits, extras } of found) {
    const shown = hits.slice(0, Math.min(perBoard, room));
    room -= shown.length;
    answer.boards.push({
      id: board.id,
      slug: board.slug,
      name: board.name,
      hits: shown.map((hit) => crossHit(hit, extras.get(hit.id))),
      more: hits.length - shown.length,
      more_capped: hits.length >= READ_PER_BOARD
    });
    answer.shown += shown.length;
  }
  return answer;
}
