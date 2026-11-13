/**
 * Reading a command line: shell-like words, then options and the other words,
 * with the guards that keep every word where its writer meant it. A command
 * has a shape (a few fixed words, then at most one free run); extra words, a
 * run split by an option, or an unquoted value that may have spaces followed
 * by loose words are refused, never dropped or moved.
 */

import { oneLine } from "./present.ts";

/** A command's problem, said so the next call can be right. */
export class CommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommandError";
  }
}

export function fail(message: string): never {
  throw new CommandError(message);
}

/** A command line as a shell takes it: `card #n` -> `card 12`, `link #a ... #b` -> `link 12 ... 13`. */
export function shellSafe(line: string): string {
  const refs: Record<string, string> = { n: "12", a: "12", b: "13" };
  return line.replace(/(^|[\s([|`])#(n|a|b|\d+)\b/g, (_, before: string, ref: string) => `${before}${refs[ref] ?? ref}`);
}

/** How a usage is written where the command came from: `orbit card 12` in a shell. */
export function usageText(shell: boolean, usage: string): string {
  return shell ? `orbit ${shellSafe(usage)}` : usage;
}

/** A word and how it was written. */
export interface Mark {
  /** It starts with a quote, so it is a word, never an option. */
  quoted: boolean;
  /** Some part of it was quoted, so its end was marked by hand. */
  hadQuote: boolean;
  /** The tokenizer ate a character the writer likely meant (a quote inside a word, `C:\new`). */
  lost?: boolean;
}

/** Shell-like words: whitespace splits, quotes group, backslash escapes. */
export function tokenizeMarked(line: string): { text: string; quoted: boolean; hadQuote: boolean; lost: boolean }[] {
  const tokens: { text: string; quoted: boolean; hadQuote: boolean; lost: boolean }[] = [];
  let word = "";
  let quote: string | null = null;
  let started = false;
  let quoted = false;
  let hadQuote = false;
  let lost = false;
  const push = (): void => {
    tokens.push({ text: word, quoted, hadQuote, lost: lost || (hadQuote && !quoted) });
  };
  for (let i = 0; i < line.length; i += 1) {
    const ch = line.charAt(i);
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"' && i + 1 < line.length) word += line.charAt(++i);
      else word += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (!started) quoted = true;
      quote = ch;
      hadQuote = true;
      started = true;
    } else if (ch === "\\" && i + 1 < line.length) {
      const next = line.charAt(++i);
      if (!/["'\\\s]/.test(next)) lost = true;
      word += next;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) push();
      word = "";
      started = false;
      quoted = false;
      hadQuote = false;
      lost = false;
    } else {
      word += ch;
      started = true;
    }
  }
  if (quote) fail(`Unclosed ${quote} quote in: ${oneLine(line, 120)}`);
  if (started) push();
  return tokens;
}

export function tokenize(line: string): string[] {
  return tokenizeMarked(line).map((token) => token.text);
}

export type FlagKind = "value" | "bool" | "text" | "list";

/** Options every command takes. */
const GLOBAL_FLAGS: Record<string, FlagKind> = { board: "value", json: "bool", m: "text", message: "text", text: "text" };

/** Options whose values often have spaces. Unquoted and followed by more words, Orbit can't tell where the value ends, so it asks. */
const SPACED_VALUES: Record<string, string> = {
  lane: '--lane "AI Ready"',
  label: '--label "ui, backend"',
  "add-label": '--add-label "needs review"',
  "drop-label": '--drop-label "needs review"',
  title: '--title "Fix login bug"',
  m: '-m "..."',
  message: '--message "..."',
  text: '--text "..."',
  since: "--since 2h"
};

export const TEXT_TWICE = "Text given twice: as -m/--text (or the text field) and as words on the line. Send it once: quote it, or put it all in text.";

export type FlagValue = string | boolean | string[];

/** A word that wasn't an option, and where it sat: its run (an option ends a run), its place, and the option just before it. */
export interface Place {
  run: number;
  index: number;
  after: { word: string; value?: string; end: number } | null;
  lost: boolean;
  quoted: boolean;
}

export interface Args {
  flags: Record<string, FlagValue | undefined>;
  positional: string[];
  at: Place[];
  words: string[];
  /** Whether usages are written for a shell. */
  shell: boolean;
}

/** The value of an option as a string, when it is one. */
export function flagString(args: Args, name: string): string | undefined {
  const value = args.flags[name];
  return typeof value === "string" ? value : undefined;
}

export function flagList(args: Args, name: string): string[] | undefined {
  const value = args.flags[name];
  return Array.isArray(value) ? value : undefined;
}

export function flagOn(args: Args, name: string): boolean {
  return args.flags[name] === true;
}

/** Options and the other words. */
export function parseArgs(words: string[], spec: Record<string, FlagKind>, usage: string, marks: Mark[], shell: boolean): Args {
  const flags: Args["flags"] = {};
  const positional: string[] = [];
  const at: Place[] = [];
  let run = 0;
  let lastFlag: Place["after"] = null;
  const allowed: Record<string, FlagKind> = { ...GLOBAL_FLAGS, ...spec };
  const optionAt = (j: number): boolean => {
    const word = words[j];
    return word !== undefined && !marks[j]?.quoted && !/^-\d/.test(word) && /^--?[a-z][a-z-]*(=.*)?$/i.test(word);
  };
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i] ?? "";
    const match = /^--?([a-z][a-z-]*)(?:=(.*))?$/i.exec(word);
    if (!match || /^-\d/.test(word) || marks[i]?.quoted) {
      positional.push(word);
      at.push({ run, index: i, after: lastFlag, lost: Boolean(marks[i]?.lost), quoted: Boolean(marks[i]?.quoted) });
      continue;
    }
    run += 1;
    const name = (match[1] ?? "").toLowerCase();
    const kind = allowed[name];
    if (!kind) {
      const names = Object.keys(spec).map((flag) => `--${flag}`);
      fail(`Unknown option ${word}. Usage: ${usageText(shell, usage)}${names.length ? ` (options: ${names.join(", ")})` : ""}`);
    }
    const inlineValue = match[2];
    const flagWord = inlineValue !== undefined ? word.slice(0, word.indexOf("=")) : word;
    if (kind === "bool") {
      flags[name] = inlineValue === undefined ? true : !/^(0|false|no)$/i.test(inlineValue);
      lastFlag = { word: flagWord, end: i };
      continue;
    }
    if (inlineValue === undefined && optionAt(i + 1)) fail(`${flagWord} needs a value. Usage: ${usageText(shell, usage)}`);
    const value = inlineValue ?? words[++i];
    if (value === undefined) fail(`${flagWord} needs a value. Usage: ${usageText(shell, usage)}`);
    if (kind === "value" && !value.trim()) fail(name === "title" ? "A card needs a title." : `${flagWord} needs a value. Usage: ${usageText(shell, usage)}`);
    lastFlag = { word: flagWord, value, end: i };
    // The value's end is clear when it was quoted, has a space (an argv word), is a whole time, or the next word was quoted.
    const marked = Boolean(marks[i]?.hadQuote) || /\s/.test(value) || (name === "since" && /^\d+\s*(m|min|h|d|w)$/i.test(value)) || Boolean(marks[i + 1]?.quoted) || /\s/.test(words[i + 1] ?? "");
    const example = SPACED_VALUES[name];
    if (example && !marked && i + 1 < words.length && !optionAt(i + 1)) {
      let j = i + 1;
      const loose: string[] = [];
      while (j < words.length && !optionAt(j)) loose.push(words[j++] ?? "");
      const shown = example.replace(/^--?[a-z-]+/, flagWord);
      const how = name === "since" ? `Write the time as one word (${shown})` : `Quote a value with spaces (${shown})`;
      fail(`"${oneLine(loose.join(" "), 80)}" follows ${flagWord} ${oneLine(value, 40)}, so Orbit can't tell where its value ends. ${how}, or put options after the other words.`);
    }
    if (kind === "list") {
      const before = flags[name];
      flags[name] = [...(Array.isArray(before) ? before : []), ...value.split(",").map((v) => v.trim()).filter(Boolean)];
    } else if (kind === "text") {
      if (flags.text !== undefined) fail(TEXT_TWICE);
      flags.text = value;
    } else {
      flags[name] = value;
    }
  }
  return { flags, positional, at, words, shell };
}

/** Words past the first `max` are refused, never dropped. */
export function noMoreWords(args: Args, max: number, usage: string, help = ""): void {
  if (args.positional.length <= max) return;
  const extra = args.positional.slice(max).join(" ");
  const first = args.at[max];
  const flag = first?.after;
  const tail = help ? ` ${help}` : "";
  if (first && flag?.value !== undefined && first.index === flag.end + 1) {
    const run = args.positional.slice(max).filter((_, i) => args.at[max + i]?.run === first.run).join(" ");
    fail(`"${oneLine(extra, 80)}" follows ${flag.word} ${oneLine(flag.value, 40)}. If they belong to it, quote it: ${flag.word} ${JSON.stringify(oneLine(`${flag.value} ${run}`, 120))}.${tail}`);
  }
  fail(`Unexpected words "${oneLine(extra, 80)}". Usage: ${usageText(args.shell, usage)}${tail}`);
}

/** The words from `from` on, as one run: an option in the middle means they weren't meant as one. */
export function freeWords(args: Args, from: number, what: string): string[] {
  const at = args.at.slice(from);
  // A quoted word groups only when it is the whole run; inside longer words its quotes would vanish.
  if (at.some((place) => place.lost || (place.quoted && at.length > 1))) {
    const how = what === "text" ? 'Send the text as text (-m "..." in a shell)' : `Quote the whole ${what}`;
    fail(`Quotes or backslashes in the ${what} would be lost. ${how}, so every character is kept.`);
  }
  const first = at[0];
  const split = at.find((place) => place.run !== first?.run);
  if (first && split) {
    const last = at[at.length - 1] ?? first;
    const span = args.words.slice(first.index, last.index + 1).join(" ");
    const flag = split.after;
    const shown = flag ? `${flag.word}${flag.value !== undefined ? ` ${oneLine(flag.value, 40)}` : ""}` : "an option";
    fail(`Words on both sides of ${shown}. If they're all the ${what}, quote it: ${JSON.stringify(oneLine(span, 160))}. Otherwise put options after the ${what}.`);
  }
  return args.positional.slice(from);
}

/** A card reference: `#12`, `12`, `board#12`, or the link Nebula and the Suite use, `orbit:card/<board>/<n>` (also inside `[[...|label]]`). */
export function parseCardRef(word: string | undefined): { board: string | null; n: number } | null {
  const text = (word ?? "").trim().replace(/^\[\[/, "").replace(/(\|[^\]]*)?\]\]$/, "");
  let match = /^orbit:card\/([^/\s]+)\/#?(\d+)$/i.exec(text);
  if (match) return { board: match[1] ?? null, n: Number(match[2]) };
  match = /^(?:([a-z0-9][a-z0-9._-]*)#|#)?(\d+)$/i.exec(text);
  if (match) return { board: match[1] ?? null, n: Number(match[2]) };
  return null;
}

/** The link that names a card everywhere: `orbit:card/<board>/<n>`. */
export function cardLink(slug: string, n: number): string {
  return `orbit:card/${slug}/${n}`;
}
