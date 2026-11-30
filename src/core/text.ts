/**
 * The small rules every use case shares for what people and agents send:
 * names on one line, slugs, priorities and types read the way the API has
 * always read them, each refusal with its error code.
 */

import { OrbitError } from "./errors.ts";
import type { ErrorCode } from "./errors.ts";
import type { EntryType, LaneRole, Priority, TicketType } from "./model.ts";

/**
 * What a field holds as text: a string as it is, a number or boolean written
 * out, anything else (an object, null, nothing) as "". Input is never
 * stringified as "[object Object]".
 */
export function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value);
  return "";
}

/** A board slug: lowercase letters, digits and single dashes, at most 80 characters. */
export function slugify(value: unknown): string {
  return String(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/** True for a slug slugify leaves as it is. */
export function isSlug(value: unknown): value is string {
  return typeof value === "string" && value !== "" && slugify(value) === value;
}

/** A name as one clean line: line breaks and control characters become spaces. */
export function cleanName(value: unknown): string {
  return asText(value ?? "")
     
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A name an actor gives itself, as one clean line: `cleanName`, with the
 * bidi controls taken out first (U+061C, U+200E, U+200F, U+202A to U+202E,
 * U+2066 to U+2069), which could flip how the name and the text after it
 * read on screen. A person's own text (a card's title, a lane's name) keeps
 * its rules, since a right-to-left writer may need those marks.
 */
export function cleanActorName(value: unknown): string {
  return cleanName(asText(value ?? "").replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ""));
}

/** A string with something in it, trimmed; otherwise `missing_<field>`. */
export function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new OrbitError(`missing_${field}` as ErrorCode);
  return value.trim();
}

/** A lane's name: required, and one clean line. */
export function laneNameOf(value: unknown): string {
  const name = cleanName(requiredString(value, "name"));
  if (!name) throw new OrbitError("missing_name");
  return name;
}

/** 0 to 4, rounded; anything unreadable is med (2). */
export function normalizePriority(value: unknown): Priority {
  const number = Number(value ?? 2);
  if (!Number.isFinite(number)) return 2;
  return Math.max(0, Math.min(4, Math.round(number))) as Priority;
}

const TICKET_TYPES: readonly TicketType[] = ["epic", "feature", "task", "bug"];

export function normalizeTicketType(value: unknown): TicketType {
  const type = asText(value || "task").toLowerCase().trim();
  if (!(TICKET_TYPES as readonly string[]).includes(type)) throw new OrbitError("invalid_ticket_type");
  return type as TicketType;
}

export function normalizeEntryType(value: unknown): EntryType {
  const type = asText(value || "").toLowerCase().trim();
  if (type !== "decision" && type !== "lesson") throw new OrbitError("invalid_project_entry_type");
  return type;
}

const ROLES: readonly LaneRole[] = ["ai_ready", "in_progress", "review", "done"];

/** A lane's role in the agent flow, or null for none. */
export function normalizeStateRole(value: unknown): LaneRole | null {
  if (value === null || value === undefined || value === "") return null;
  const role = asText(value).toLowerCase().trim();
  if (!(ROLES as readonly string[]).includes(role)) throw new OrbitError("invalid_state_role");
  return role as LaneRole;
}

/** `existing`, then a blank line, then `note`; just `existing` when the note is empty. */
export function appendNote(existing: string, note: unknown): string {
  const text = asText(note ?? "").trim();
  if (!text) return existing;
  return [existing.trim(), text].filter(Boolean).join("\n\n");
}

/** At most `max` characters; `max` 0 means no cap. */
export function cap(value: unknown, max: number): string {
  const text = asText(value ?? "");
  return max && text.length > max ? text.slice(0, max) : text;
}

/** A whole number above zero, else `fallback`. */
export function positiveInt(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** A whole number from zero, else `fallback`. */
export function nonNegativeInt(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

/** An optional string field, trimmed; "" when absent. */
export function optionalString(value: unknown): string {
  if (value === undefined || value === null) return "";
  return asText(value).trim();
}

/** A field that is a string when given, else "" (the API's `body.x || ""`). */
export function textOr(value: unknown, fallback = ""): string {
  return typeof value === "string" && value !== "" ? value : value === undefined || value === null || value === "" ? fallback : asText(value);
}
