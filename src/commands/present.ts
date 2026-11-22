/**
 * The command language's answers: compact, line by line, cards as #n, lanes
 * by name, no ids. Pure functions over plain models, so every transport (the
 * CLI, MCP, HTTP) prints the same thing. These formats are a public contract,
 * with size budgets.
 *
 * What people wrote can't pass for Orbit's own words: a title is quoted
 * wherever more of the line follows it; names and labels are folded to one
 * line; multi-line text sits indented under its heading, so every line that
 * starts at the left edge is Orbit's.
 */

import { laneText, oneLine } from "../core/describe.ts";
import type { Priority } from "../core/model.ts";
import { asText } from "../core/text.ts";

export { laneText, oneLine };

/** Orbit stores priority 0 to 4; people and agents see the app's words. */
export const PRIORITY_WORDS: Readonly<Record<number, string>> = Object.freeze({ 0: "maybe", 1: "low", 2: "med", 3: "high", 4: "urgent" });

/** The default priority goes unsaid in a view's card line (one card's facts always say it). */
const QUIET_PRIORITY = 2;

/** The names Orbit stores for a person in the app (it has no accounts), as the app's actor labels know them. */
const PERSON_NAMES = new Set(["local", "local-owner", "owner", "human"]);

/** Who wrote something, for an agent: "a person" for someone in the app, else the agent's name, on one line. */
export function authorText(name: unknown): string {
  const clean = oneLine(name, 40);
  return PERSON_NAMES.has(clean.toLowerCase()) ? "a person" : clean;
}

/** The same, as a token for --json: "person" for someone in the app, else the agent's name. */
export function authorKey(name: unknown): string {
  const clean = oneLine(name, 40);
  return PERSON_NAMES.has(clean.toLowerCase()) ? "person" : clean;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function priorityWord(priority: number): string {
  return PRIORITY_WORDS[priority] ?? PRIORITY_WORDS[QUIET_PRIORITY] ?? "med";
}

/** "3h", "2d": how long ago, or "" under an hour (fresh is the default). */
export function age(iso: string | null | undefined, nowMs = Date.now()): string {
  const then = Date.parse(iso ?? "");
  if (!Number.isFinite(then)) return "";
  const minutes = Math.floor((nowMs - then) / 60_000);
  if (minutes < 60) return "";
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** A title inside a line: quoted, so nothing in it reads as the line's own markers. `max` counts the quoted form. */
export function quoted(title: unknown, max = 120): string {
  const full = oneLine(title, 100_000);
  // Down to one character: a one-letter name or title is itself, not "…".
  for (let cut = Math.min(full.length, max); cut >= 1; cut -= 1) {
    const text = cut < full.length ? `${full.slice(0, cut - 1).trimEnd()}…` : full;
    const out = JSON.stringify(text);
    if (out.length <= max + 2) return out;
  }
  return JSON.stringify("…");
}

/** A label as one bare run: no brackets or commas to close the list early. */
function labelText(label: string): string {
  return oneLine(label, 40).replace(/[[\],]/g, "").trim();
}

export interface CardHolder {
  name: string;
  since: string;
}

/** A card as a view lists it. */
export interface CardLine {
  n: number;
  title: string;
  type: string;
  priority: Priority;
  labels: string[];
  parent: number | null;
  sub: number;
  /** Card numbers on this board; `slug#n` for a card on another board. */
  blockedBy: (number | string)[];
  holder: CardHolder | null;
  comments: number;
}

/** `#3 bug high "Title" [labels] ^#1 (2 sub) blocked by #2 @crea 3h 1c` */
export function cardLine(card: CardLine, { nowMs }: { nowMs?: number } = {}): string {
  const parts = [`#${card.n}`];
  if (card.type === "bug" || card.type === "epic") parts.push(card.type);
  if (card.priority !== QUIET_PRIORITY) parts.push(priorityWord(card.priority));
  parts.push(quoted(card.title));
  if (card.labels.length) parts.push(`[${card.labels.map(labelText).join(",")}]`);
  if (card.parent) parts.push(`^#${card.parent}`);
  if (card.sub) parts.push(`(${card.sub} sub)`);
  if (card.blockedBy.length) parts.push(`blocked by ${card.blockedBy.map((n) => (typeof n === "number" ? `#${n}` : n)).join(",")}`);
  if (card.holder) {
    const since = age(card.holder.since, nowMs);
    parts.push(`@${oneLine(card.holder.name, 40).replace(/\s+/g, "-")}${since ? ` ${since}` : ""}`);
  }
  if (card.comments) parts.push(`${card.comments}c`);
  return parts.join(" ");
}

export interface ViewLane {
  name: string;
  role: string | null;
  closed: boolean;
  cards: (CardLine & { id: string })[];
}

export interface ViewModel {
  slug: string;
  name: string;
  open: number;
  hasRules: boolean;
  journalCount: number;
  lanes: ViewLane[];
}

/** The board: open lanes list their cards (up to `cap` each); closed lanes (Done, Cancelled) show as counts unless `all`. */
export function renderView(model: ViewModel, options: { all?: boolean; lane?: string | null; cap?: number; hint?: (line: string) => string; nowMs?: number; shell?: boolean } = {}): string {
  const { all = false, lane = null, cap = 20, hint = (line: string) => line, nowMs, shell = false } = options;
  const named = model.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") === model.slug ? "" : ` (${quoted(model.name, 60)})`;
  const lines = [`Orbit board "${model.slug}"${named}: ${model.open} open. Cards are #n${shell ? " (in a shell: orbit card 12)" : ""}, med unless marked; lanes by name.`];
  if (model.hasRules || model.journalCount) {
    const what = [model.hasRules ? "board rules" : "", model.journalCount ? plural(model.journalCount, "entry", "entries") : ""].filter(Boolean).join(", ");
    lines.push(`Read first: ${hint("journal")} (${what})`);
  }
  const hidden: string[] = [];
  for (const column of model.lanes) {
    if (lane && column.name !== lane) continue;
    if (column.closed && !all && !lane) {
      hidden.push(`${laneText(column.name)} ${column.cards.length}`);
      continue;
    }
    lines.push(`${laneText(column.name)} (${column.cards.length})`);
    const limit = all || lane ? column.cards.length : cap;
    for (const card of column.cards.slice(0, limit)) lines.push(`  ${cardLine(card, { nowMs })}`);
    if (column.cards.length > limit) lines.push(`  … ${column.cards.length - limit} more (${hint(`view --lane ${JSON.stringify(laneText(column.name))}`)})`);
  }
  if (hidden.length) lines.push(`Hidden: ${hidden.join(", ")} (${hint("view --all")})`);
  return lines.join("\n");
}

function stamp(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso) ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso;
}

export interface CardBrief {
  n: number;
  title: string;
  lane?: string | undefined;
  /** Set for a card on another board than the one in view: its slug. */
  board?: string | undefined;
}

/** A short reference to another card: `#2 "Trello import" (Todo)`. */
export function cardRef(card: CardBrief, { lane = true }: { lane?: boolean } = {}): string {
  return `${card.board ?? ""}#${card.n} ${quoted(card.title, 80)}${lane && card.lane ? ` (${laneText(card.lane)})` : ""}`;
}

const COMMENT_VERBS: Record<string, string> = { checkpoint: "asked", completion: "finished" };

/**
 * Multi-line text, each line indented under its heading. Every way of
 * breaking a line becomes a real line break (and so gets the indent), and
 * other control characters are dropped.
 */
export function block(text: unknown, indent = "  "): string {
  return asText(text ?? "")
    .replace(/\r\n?|[\u0085\u2028\u2029\u000b\u000c]/g, "\n")
     
    .replace(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g, "")
    .trim()
    .split("\n")
    .map((line) => `${indent}${line}`.trimEnd())
    .join("\n");
}

/** `Label: text` when the text is one line, else the label alone with the text indented under it. */
export function labelled(label: string, text: unknown): string {
  const body = block(text, "");
  return body.includes("\n") ? `${label}\n${block(text)}` : `${label} ${body}`;
}

export interface CommentLine {
  author: string;
  kind: string;
  body: string;
  at: string;
}

export function renderComments(comments: CommentLine[], { limit = 20 }: { limit?: number } = {}): string {
  if (!comments.length) return "No comments.";
  const shown = comments.slice(-limit);
  const lines: string[] = [];
  if (comments.length > shown.length) lines.push(`(${comments.length - shown.length} earlier comments not shown)`);
  for (const comment of shown) {
    const verb = COMMENT_VERBS[comment.kind] ? ` ${COMMENT_VERBS[comment.kind] ?? ""}` : "";
    const body = block(comment.body).replace(/^ {2}/, "");
    lines.push(`- ${authorText(comment.author)}${verb} (${stamp(comment.at)}): ${body}`);
  }
  return lines.join("\n");
}

export interface CardModel {
  n: number;
  title: string;
  type: string;
  priority: number;
  lane: string;
  archived: boolean;
  labels: string[];
  author: string;
  holder: { name: string; id: string | null; since: string } | null;
  link: string;
  parent: CardBrief | null;
  children: CardBrief[];
  blockedBy: CardBrief[];
  blocks: CardBrief[];
  related: CardBrief[];
  description: string;
  plan: string;
  summary: string;
  revisions: string;
  nebula: string;
  commentCount: number;
}

/** One card: title, a facts line (type · priority · lane · labels · author · link), its links, then its text. */
export function renderCard(card: CardModel, options: { comments?: CommentLine[] | null; hint?: (line: string) => string; nowMs?: number } = {}): string {
  const { comments = null, hint = (line: string) => line, nowMs } = options;
  // One card always says its priority, med too: unsaid, it read as "no priority".
  const facts = [card.type, priorityWord(card.priority)];
  facts.push(card.archived ? `${laneText(card.lane)}, archived` : laneText(card.lane));
  if (card.labels.length) facts.push(`[${card.labels.map(labelText).join(", ")}]`);
  if (card.author) facts.push(`by ${authorText(card.author)}`);
  if (card.holder) {
    const since = age(card.holder.since, nowMs);
    facts.push(`held by @${oneLine(card.holder.name, 40)}${since ? ` ${since}` : ""}`);
  }
  facts.push(card.link);
  const lines = [`#${card.n} ${oneLine(card.title, 200)}`, facts.join(" · ")];
  if (card.parent) lines.push(`Parent: ${cardRef(card.parent, { lane: false })}`);
  if (card.children.length) lines.push(`Sub-cards: ${card.children.map((child) => cardRef(child)).join("; ")}`);
  if (card.blockedBy.length) lines.push(`Blocked by: ${card.blockedBy.map((other) => cardRef(other)).join("; ")}`);
  if (card.blocks.length) lines.push(`Blocks: ${card.blocks.map((other) => cardRef(other)).join("; ")}`);
  if (card.related.length) lines.push(`Related: ${card.related.map((other) => cardRef(other)).join("; ")}`);
  // A stored link has no spaces or line breaks (src/core/nebula-link.ts); oneLine keeps it so.
  if (card.nebula) lines.push(`Nebula: ${oneLine(card.nebula, 2048)}`);
  for (const [label, text] of [["Description:", card.description], ["Plan:", card.plan], ["Summary:", card.summary], ["Revisions:", card.revisions]] as const) {
    if (!block(text, "")) continue;
    lines.push("", label, block(text));
  }
  lines.push("");
  if (comments) lines.push(renderComments(comments));
  else lines.push(`Comments: ${card.commentCount}${card.commentCount ? ` (${hint(`card #${card.n} --comments`)})` : ""}`);
  return lines.join("\n");
}
