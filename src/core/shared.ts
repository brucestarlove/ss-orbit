/**
 * Starscape's shared formats, as Orbit answers them: the shapes of a search
 * hit and a notification (types only), the addresses that open a card or a
 * board, and the small clean-ups every answer in these shapes needs. Orbit
 * makes every address itself, since only it knows its routes and where its
 * page is mounted; a reader of the answer never builds one.
 *
 * Every field is one lower-case word, a card is named by its id in a route
 * (never its number: a number can name another card once a card moves away),
 * and every word a person typed is plain text on one line.
 */

import { oneLine } from "./describe.ts";
import type { Id, OrbitEvent } from "./model.ts";

/** Who did something. */
export interface SharedActor {
  type: "human" | "agent";
  id: string;
  name: string;
}

/** Where a thing lives: here, a board. */
export interface SharedPlace {
  kind: "board";
  /** The board's id. */
  id: Id;
  name: string;
  /** `#rrggbb`, lower case. */
  color: string;
  /** `orbit:board/<slug>` */
  link: string;
  href: string;
}

/** One card a search found. */
export interface SharedHit {
  app: "orbit";
  kind: "card";
  title: string;
  link: string;
  href: string;
  place: SharedPlace;
  updated: string;
  snippet?: string;
  trail: string[];
  who?: SharedActor;
  tags?: string[];
  status: string;
  done: boolean;
  extra: { number: number; priority: string; type: string };
}

export interface SharedSearchAnswer {
  starscape: 1;
  app: "orbit";
  query: string;
  results: SharedHit[];
  next: null;
  /** Matches left out: past each board's few, past the limit. */
  more: number;
  gaps: { reason: "failed"; count: number; text: string }[];
}

export type NotificationKind = "card.ask" | "card.review" | "card.finished" | "card.added" | "card.comment" | "card.moved";

export interface SharedNotification {
  id: string;
  app: "orbit";
  kind: NotificationKind;
  title: string;
  text: string;
  time: string;
  read: boolean;
  link: string;
  href: string;
  who: SharedActor;
  place: SharedPlace;
  trail: string[];
  /** How many comments a folded line stands for. */
  count?: number;
  /** Only present, and true, while the line still waits on the person. */
  waiting?: true;
  extra: { number: number };
}

export interface SharedNotificationList {
  starscape: 1;
  app: "orbit";
  items: SharedNotification[];
  /** Hand it back for older lines; null at the end. */
  next: string | null;
  /** The newest position across the boards, what `seen` takes; null when nothing has happened. */
  cursor: string | null;
  unread: number;
  waiting: number;
}

/** Priorities as words, as every answer says them. */
export const PRIORITY_NAMES: Readonly<Record<number, string>> = Object.freeze({ 0: "maybe", 1: "low", 2: "med", 3: "high", 4: "urgent" });

export function priorityName(priority: number): string {
  return PRIORITY_NAMES[priority] ?? "med";
}

/**
 * Where the app's page is mounted, as a path with one leading and one
 * trailing `/` (`/`, `/orbit/`). Anything that could name another site is
 * refused: an address in an answer must stay on this server.
 */
export function pageBase(base: string): string {
  const given = base.trim();
  if (!given.startsWith("/") || given.startsWith("//") || /[\s\\\u0000-\u001f\u007f]|[?#]/.test(given)) {
    throw new TypeError("base must be a path on this server, such as / or /orbit/");
  }
  return `${given.replace(/\/+$/, "")}/`;
}

const part = (value: string | number): string => encodeURIComponent(String(value));

/** `orbit:board/<slug>` */
export const boardLink = (slug: string): string => `orbit:board/${part(slug)}`;
/** `orbit:card/<slug>/<number>` */
export const cardLink = (slug: string, number: number): string => `orbit:card/${part(slug)}/${part(number)}`;
/** Where a board opens: `<base>#/b/<slug>`. */
export const boardHref = (base: string, slug: string): string => `${pageBase(base)}#/b/${part(slug)}`;
/** Where a card opens: `<base>#/b/<slug>/t/<card id>`. The id, never the number. */
export const cardHref = (base: string, slug: string, ticketId: Id): string => `${boardHref(base, slug)}/t/${part(ticketId)}`;

/** A word a person typed, as plain text on one line within `max` characters. */
export function plain(value: unknown, max: number, fallback = ""): string {
  return oneLine(value, max) || fallback;
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** A time as ISO in UTC (an import may have brought another form); the epoch when it is no time at all. */
export function isoTime(value: string): string {
  if (ISO.test(value) && !Number.isNaN(Date.parse(value))) return value;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? "1970-01-01T00:00:00.000Z" : new Date(ms).toISOString();
}

/** A label as a tag: no leading `#`, one line, at most 40 characters; empty when nothing is left. */
export function tagOf(name: string): string {
  return oneLine(name.replace(/^#+/, ""), 40);
}

function dataOf(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Who made an event. A write records only the actor's name, and some also
 * their type and id. The person asking is human; so is `local`, Orbit's own
 * owner. Anyone else is an agent unless the event says otherwise: an agent is
 * always marked as one.
 */
export function eventActor(event: Pick<OrbitEvent, "actor" | "type" | "body_json">, asker?: { id: string; name: string }): SharedActor {
  const body = dataOf(event.body_json);
  const isAsker = asker !== undefined && event.actor === asker.name;
  let type: SharedActor["type"] = "agent";
  if (body.actor_type === "human" || body.actor_type === "agent") type = body.actor_type;
  else if (isAsker || event.actor === "local" || (event.type === "comment_created" && body.kind === "human_comment")) type = "human";
  const id = typeof body.actor_id === "string" && body.actor_id ? body.actor_id : isAsker ? asker.id : event.actor;
  return { type, id: plain(id, 200, "unknown"), name: plain(event.actor, 120, "unknown") };
}
