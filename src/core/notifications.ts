/**
 * Notifications in the Suite's shared shape: what someone else did on any
 * board, newest first, for the person asking. Derived from each board's
 * events; nothing but one position per person is stored.
 *
 * What is listed, from the events Orbit already records:
 * - card.ask: an agent asked (`checkpoint_requested`). Waiting until the card
 *   leaves the lane the ask put it in, or the person comments after it.
 * - card.review: an agent handed work to a Review lane (`agent_completed`).
 *   Waiting until a verdict is given or the card leaves that lane.
 * - card.finished: someone else moved a card into a lane with the done role.
 * - card.added: someone else made a card.
 * - card.comment: someone else commented. One actor's comments on one card,
 *   each within ten minutes of the one before, are one line with a count.
 * - card.moved: a card arrived from another board (`ticket_moved_in`).
 * Lane changes send nothing else. "Someone else" is any actor but the person
 * asking, told apart by type and id (never by name), so a person's own
 * actions are never listed to them and an agent named like them still is.
 *
 * Seen is one position per person in the Orbit's settings: the newest event
 * time across the boards, the event id breaking ties (each board has its own
 * log, and a time is the one order they share). It never moves backwards, and
 * a line is read when it sits at or before the position. Waiting is separate:
 * seeing a line never clears it, answering the thing does.
 *
 * Only people ask: the list spans every board, so an agent is refused first.
 */

import { boardColour } from "./colour.ts";
import { isAgent, onBoard } from "./context.ts";
import type { Ctx } from "./context.ts";
import { laneText, oneLine } from "./describe.ts";
import { OrbitError } from "./errors.ts";
import { eventWho, parseData } from "./model.ts";
import type { Id, OrbitEvent, RegisteredBoard, State, Ticket } from "./model.ts";
import { boardHref, boardLink, cardHref, cardLink, eventActor, pageBase, plain } from "./shared.ts";
import type { NotificationKind, SharedNotification, SharedNotificationList, SharedPlace } from "./shared.ts";
import { positiveInt } from "./text.ts";
import { MOVED_HISTORY, MOVED_IN, MOVED_OUT } from "./tickets.ts";

/** The settings key prefix; the person's actor id follows. The value is a position. */
export const SEEN_KEY_PREFIX = "notifications_seen:";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** How far back the list reaches; older lines are no longer listed or counted. */
export const WINDOW_DAYS = 30;
/** One actor's comments on a card fold while each comes within this of the one before. */
export const FOLD_MS = 10 * MINUTE;
const DEFAULT_ITEMS = 20;
const MOST_ITEMS = 100;
/** Boards read at once; one slow store never holds the rest. */
const AT_ONCE = 4;
/** The events that put a card in a lane, or hand it on. The newest of a card's decides whether an ask or a review still waits. */
const LANE_EVENTS = new Set(["state_changed", "agent_claimed", "checkpoint_requested", "agent_completed", MOVED_IN]);
const SOURCES = new Set(["checkpoint_requested", "agent_completed", "state_changed", "ticket_created", "comment_created", MOVED_IN]);

export interface NotificationsInput {
  /** How many lines to give: 20 when absent, at most 100. */
  limit?: unknown;
  /** The last answer's `next`: the lines older than it. */
  next?: unknown;
  /**
   * Where the app's page is mounted (`/`, or `/orbit/` in the Suite): the
   * addresses in the answer start here. Over HTTP the server's own address is
   * used and this is not read.
   */
  base?: unknown;
}

export interface SeenInput {
  /** A list's `cursor`. */
  cursor?: unknown;
}

/** What `seen` answers: the position now held, and the counts after it. */
export interface SeenAnswer {
  starscape: 1;
  app: "orbit";
  cursor: string | null;
  unread: number;
  waiting: number;
}

const MILLISECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** A time as `toISOString` writes it, so times compare as strings; most already are, and skip the parse. */
const normal = (time: string): string => {
  if (MILLISECONDS.test(time)) return time;
  const ms = Date.parse(time);
  return Number.isNaN(ms) ? "1970-01-01T00:00:00.000Z" : new Date(ms).toISOString();
};
/** A position: the time, then the event id. Strings compare as positions do. */
const position = (event: Pick<OrbitEvent, "created_at" | "id">): string => `${normal(event.created_at)}_${event.id}`;
const POSITION = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z_.{1,200}$/;

function dataOf(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** A cursor someone handed back, checked: a position, and not in the future. */
function parseCursor(value: unknown, nowMs: number): string {
  const given = typeof value === "string" ? value : "";
  const time = Date.parse(given.slice(0, 24));
  if (!POSITION.test(given) || Number.isNaN(time) || time > nowMs + MINUTE) {
    throw new OrbitError("invalid_notification_cursor", { message: "Give the cursor a list returned." });
  }
  return given;
}

/**
 * True when the person asking made the event, by its recorded type and id (an
 * older event without them by the asker's name, all it has). Never by name
 * alone: an agent named like the person is still someone else.
 */
function byAsker(c: Ctx, event: OrbitEvent): boolean {
  const who = eventWho(event, parseData(event.body_json), c.actor);
  return who.type === c.actor.type && who.id === c.actor.id;
}

/** What one board's snapshot gives. */
interface BoardRead {
  board: RegisteredBoard;
  events: OrbitEvent[];
  lanes: State[];
  tickets: Map<Id, Ticket>;
  /** When each card's verdicts were given. */
  verdicts: Map<Id, string[]>;
  /** The question of each ask, by event id. */
  questions: Map<Id, string>;
}

async function readBoard(c: Ctx, board: RegisteredBoard, sinceIso: string): Promise<BoardRead | null> {
  const ctx = await onBoard(c, board);
  return ctx.data.read(async (r) => {
    const events = (await r.events.list({ since: sinceIso })).filter((event) => event.type !== MOVED_HISTORY);
    if (!events.length) return null;
    const others = events.filter((event) => !byAsker(c, event) && SOURCES.has(event.type) && event.ticket_id);
    const wanted = [...new Set(others.map((event) => event.ticket_id as Id))];
    const [lanes, list] = await Promise.all([r.states.list(), wanted.length ? r.tickets.list({ ids: wanted }) : Promise.resolve([] as Ticket[])]);
    const verdicts = new Map<Id, string[]>();
    if (others.some((event) => event.type === "agent_completed")) {
      for (const verdict of await r.verdicts.list()) verdicts.set(verdict.ticket_id, [...(verdicts.get(verdict.ticket_id) ?? []), verdict.created_at]);
    }
    const questions = new Map<Id, string>();
    const comments = new Map<Id, Awaited<ReturnType<typeof r.comments.list>>>();
    for (const event of others) {
      if (event.type !== "checkpoint_requested" || !event.ticket_id) continue;
      if (!comments.has(event.ticket_id)) comments.set(event.ticket_id, await r.comments.list(event.ticket_id));
      const asked = (comments.get(event.ticket_id) ?? []).filter((comment) => comment.kind === "checkpoint" && comment.author === event.actor && comment.created_at <= event.created_at);
      questions.set(event.id, asked[asked.length - 1]?.body ?? "");
    }
    return { board, events, lanes, tickets: new Map(list.map((ticket) => [ticket.id, ticket])), verdicts, questions };
  });
}

/**
 * One line, cheap to hold: the counts need only its position and whether it
 * waits, so the line itself is built for the page that is sent and no other.
 */
interface Line {
  position: string;
  waiting: boolean;
  build: (read: boolean) => SharedNotification;
}

const quoted = (value: string, room: number): string => (room > 8 ? oneLine(value, room) : "");

function textOf(kind: NotificationKind, who: string, title: string, extra: { question?: string; waiting?: boolean; count?: number; lane?: string; board?: string; from?: string }): string {
  const name = oneLine(who, 40) || "Someone";
  const card = oneLine(title, 70);
  switch (kind) {
    case "card.ask": {
      const head = `${name} ${extra.waiting ? "asks" : "asked"} about ${card}`;
      const q = quoted(extra.question ?? "", 238 - head.length);
      return q ? `${head}: ${q}` : head;
    }
    case "card.review":
      return extra.waiting ? `${name} finished ${card} and it waits for your review` : `${name} finished ${card} for review`;
    case "card.finished":
      return `${name} moved ${card} to ${oneLine(extra.lane ?? "Done", 40)}`;
    case "card.added":
      return `${name} added ${card} to ${oneLine(extra.board ?? "a board", 60)}`;
    case "card.comment":
      return extra.count && extra.count > 1 ? `${name} commented on ${card} ${extra.count} times` : `${name} commented on ${card}`;
    case "card.moved":
      return `${name} moved ${card} here from ${oneLine(extra.from ?? "another board", 60)}`;
  }
}

/** One board's lines from what its snapshot gave. */
function linesOf(c: Ctx, read: BoardRead, base: string, boards: ReadonlyMap<Id, RegisteredBoard>): Line[] {
  const { board, events, lanes, tickets } = read;
  const laneName = new Map(lanes.map((lane) => [lane.id, lane.name]));
  const roleOf = new Map(lanes.map((lane) => [lane.name, lane.role]));
  const place: SharedPlace = { kind: "board", id: board.id, name: plain(board.name, 120, board.slug), color: boardColour(board.id), link: boardLink(board.slug), href: boardHref(base, board.slug) };

  // Where each card stands in the log: its newest lane event, and the person's comments.
  const lastLane = new Map<Id, number>();
  const answered = new Map<Id, number>();
  const forwards = new Set<Id>();
  events.forEach((event, index) => {
    if (!event.ticket_id) return;
    if (LANE_EVENTS.has(event.type)) lastLane.set(event.ticket_id, index);
    if (event.type === "comment_created" && byAsker(c, event)) answered.set(event.ticket_id, index);
    if (event.type === MOVED_OUT) forwards.add(event.ticket_id);
  });

  const lines: Line[] = [];
  const make = (event: OrbitEvent, ticket: Ticket, kind: NotificationKind, extra: Parameters<typeof textOf>[3], at: OrbitEvent = event): void => {
    const waiting = extra.waiting === true;
    lines.push({
      position: position(at),
      waiting,
      build: (read) => {
        const lane = laneText(laneName.get(ticket.state_id) ?? "");
        const who = eventActor(event, c.actor);
        const title = plain(ticket.title, 200, "Untitled");
        return {
          id: event.id,
          app: "orbit",
          kind,
          title,
          text: textOf(kind, who.name, title, { ...extra, board: place.name }),
          time: normal(at.created_at),
          read,
          link: cardLink(board.slug, ticket.number),
          href: cardHref(base, board.slug, ticket.id),
          who,
          place,
          trail: lane ? [lane] : [],
          ...(extra.count && extra.count > 1 ? { count: extra.count } : {}),
          ...(waiting ? { waiting: true as const } : {}),
          extra: { number: ticket.number }
        };
      }
    });
  };

  const folds = new Map<string, { first: OrbitEvent; last: OrbitEvent; count: number; ticket: Ticket }>();
  events.forEach((event, index) => {
    if (!event.ticket_id || !SOURCES.has(event.type) || byAsker(c, event)) return;
    const ticket = tickets.get(event.ticket_id);
    // A card since deleted opens nothing; a forward's story is told on the board its card went to.
    if (!ticket || forwards.has(ticket.id)) return;
    const body = dataOf(event.body_json);
    const here = laneName.get(ticket.state_id) ?? "";
    // Event types are free text (an import may bring others), and only these six matter here.
    const type: string = event.type;
    switch (type) {
      case "checkpoint_requested": {
        const to = text(body.to) || text(body.state);
        const waiting = lastLane.get(ticket.id) === index && here === to && (answered.get(ticket.id) ?? -1) < index;
        make(event, ticket, "card.ask", { question: read.questions.get(event.id) ?? "", waiting });
        break;
      }
      case "agent_completed": {
        const to = text(body.to) || text(body.next_state);
        const role = roleOf.get(to);
        if (role === "done") make(event, ticket, "card.finished", { lane: to });
        else if (role === "review") {
          const judged = (read.verdicts.get(ticket.id) ?? []).some((time) => time >= event.created_at);
          make(event, ticket, "card.review", { waiting: lastLane.get(ticket.id) === index && here === to && !judged });
        }
        break;
      }
      case "state_changed": {
        const to = text(body.to);
        if (roleOf.get(to) === "done" && roleOf.get(text(body.from)) !== "done") make(event, ticket, "card.finished", { lane: to });
        break;
      }
      case "ticket_created":
        make(event, ticket, "card.added", {});
        break;
      case "ticket_moved_in": {
        const from = boards.get(text(body.from_board_id));
        make(event, ticket, "card.moved", { from: from?.name ?? text(body.from_board) });
        break;
      }
      case "comment_created": {
        const who = eventActor(event, c.actor);
        const key = `${ticket.id}\n${who.type}\n${who.id}`;
        const open = folds.get(key);
        if (open && Date.parse(event.created_at) - Date.parse(open.last.created_at) <= FOLD_MS) {
          open.last = event;
          open.count += 1;
        } else {
          if (open) make(open.first, open.ticket, "card.comment", { count: open.count }, open.last);
          folds.set(key, { first: event, last: event, count: 1, ticket });
        }
        break;
      }
    }
  });
  // A line keeps the id of the first comment it folded, so it keeps its place in a bell as it grows.
  for (const open of folds.values()) make(open.first, open.ticket, "card.comment", { count: open.count }, open.last);
  return lines;
}

interface Everything {
  lines: Line[];
  cursor: string | null;
  seen: string | null;
}

async function gather(c: Ctx, base: string): Promise<Everything> {
  const nowMs = Date.parse(c.clock.now());
  const sinceIso = new Date(nowMs - WINDOW_DAYS * DAY).toISOString();
  const held = (await c.store.settings.get(`${SEEN_KEY_PREFIX}${c.actor.id}`)) ?? "";
  const seen = POSITION.test(held) ? held : null;
  const rows = await c.store.boards.list();
  const byId = new Map(rows.map((row) => [row.id, row]));
  const lines: Line[] = [];
  let cursor: string | null = null;
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let i = next++; i < rows.length; i = next++) {
      const row = rows[i];
      if (!row) return;
      try {
        const read = await readBoard(c, row, sinceIso);
        if (!read) continue;
        for (const event of read.events) {
          const at = position(event);
          if (cursor === null || at > cursor) cursor = at;
        }
        for (const line of linesOf(c, read, base, byId)) lines.push(line);
      } catch {
        // One unreadable board never hides the others' lines.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, rows.length) }, worker));
  lines.sort((a, b) => (a.position < b.position ? 1 : a.position > b.position ? -1 : 0));
  return { lines, cursor, seen };
}

const isRead = (line: Line, seen: string | null): boolean => seen !== null && line.position <= seen;

const countsOf = (lines: readonly Line[], seen: string | null): { unread: number; waiting: number } => ({
  unread: lines.filter((line) => !isRead(line, seen)).length,
  waiting: lines.filter((line) => line.waiting).length
});

/** What happened on every board since the window began, newest first, for the person asking. */
export async function listNotifications(c: Ctx, input: NotificationsInput = {}): Promise<SharedNotificationList> {
  // First, before anything is read: the list spans every board, the board hidden from agents' reads included.
  if (isAgent(c.actor)) throw new OrbitError("notifications_for_people_only", { message: "Only a person reads the notification list." });
  const base = pageBase(typeof input.base === "string" && input.base ? input.base : "/");
  const limit = Math.min(positiveInt(input.limit, DEFAULT_ITEMS), MOST_ITEMS);
  const after = input.next === undefined || input.next === null || input.next === "" ? null : parseCursor(input.next, Date.parse(c.clock.now()));
  const { lines, cursor, seen } = await gather(c, base);
  const older = after === null ? lines : lines.filter((line) => line.position < after);
  const page = older.slice(0, limit);
  const last = page[page.length - 1];
  return {
    starscape: 1,
    app: "orbit",
    items: page.map((line) => line.build(isRead(line, seen))),
    next: older.length > page.length && last ? last.position : null,
    cursor,
    ...countsOf(lines, seen)
  };
}

/**
 * Marks everything up to a list's `cursor` as seen. The position held only
 * moves forward: a cursor at or before it changes nothing.
 */
export async function markNotificationsSeen(c: Ctx, input: SeenInput = {}): Promise<SeenAnswer> {
  if (isAgent(c.actor)) throw new OrbitError("notifications_for_people_only", { message: "Only a person reads the notification list." });
  const given = parseCursor(input.cursor, Date.parse(c.clock.now()));
  const key = `${SEEN_KEY_PREFIX}${c.actor.id}`;
  const held = (await c.store.settings.get(key)) ?? "";
  if (!POSITION.test(held) || given > held) await c.store.settings.set(key, given);
  const { lines, seen } = await gather(c, "/");
  return { starscape: 1, app: "orbit", cursor: seen, ...countsOf(lines, seen) };
}
