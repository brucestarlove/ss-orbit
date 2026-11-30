/**
 * The command language: one grammar table (COMMANDS) that the CLI, both MCP
 * tools (`orbit_read`, `orbit_write`) and `POST /api/cmd` all run, and from
 * which help, the MCP tool descriptions and `/llms.txt` are written.
 *
 * Whether a line reads or writes is decided from its parsed words, before it
 * runs, so no option can move a write past `orbit_read`'s check.
 */

import { OrbitError } from "../core/errors.ts";
import type { Actor } from "../core/model.ts";
import { asText } from "../core/text.ts";
import type { CommandInput, CommandReply } from "../client/types.ts";
import { CommandError, fail, noMoreWords, parseArgs, parseCardRef, tokenizeMarked } from "./parse.ts";
import type { Args, FlagKind, Mark } from "./parse.ts";
import { oneLine } from "./present.ts";
import { hint, setsComputerDefault } from "./session.ts";
import type { Session, Transport } from "./session.ts";
import {
  BOARDS_USAGE,
  TEXT_TWICE_MESSAGE,
  agentLines,
  cmdArchive,
  cmdAsk,
  cmdBoards,
  cmdCard,
  cmdChanges,
  cmdEdit,
  cmdFind,
  cmdFinish,
  cmdJournal,
  cmdLink,
  cmdMove,
  cmdNew,
  cmdNote,
  cmdRestore,
  cmdTake,
  cmdUnlink,
  cmdView
} from "./verbs.ts";
import type { Outcome } from "./verbs.ts";

export { createSession, repoBoardFromRequest } from "./session.ts";
export type { RepoChoice, RepoSource, Session, Transport } from "./session.ts";
export { cardLink, parseCardRef, shellSafe, tokenize } from "./parse.ts";
export { agentLines } from "./verbs.ts";

export type Kind = "read" | "write";

export interface Command {
  name: string;
  /** Its line in the MCP tools' descriptions; null to leave it out. */
  brief?: string | null;
  /** Lines for each tool, when the command both reads and writes. */
  briefs?: { read: string; write: string };
  aliases: string[];
  /** Read or write, from the parsed words when it depends on them. */
  kind: Kind | ((positional: string[], session: Session) => Kind);
  /** How a refusal from orbit_read names the command. */
  label?: (positional: string[]) => string;
  /** A refusal from orbit_read that says more than "send it with orbit_write". */
  readOnlyText?: (positional: string[]) => string | null;
  usage: string;
  summary: string;
  /** Takes long text (-m, the text field). */
  text?: boolean;
  flags?: Record<string, FlagKind>;
  run: (session: Session, args: Args) => Promise<Outcome>;
}

/** Where `new` puts a card when no lane is given (createTicket's default lane). */
const NEW_LANE = "With no --lane the card goes to Todo (or the lane a person chose for new cards).";

/** What `help boards` adds: which board a command uses, and how a repo names its own. */
const BOARDS_HELP = {
  cli: [
    "A command uses the board it names, else ORBIT_BOARD, else this repo's orbit.json, else this computer's default (orbit boards use), else the only board.",
    'orbit boards link <board> writes { "board": "<board>" } to the nearest orbit.json in this repo, or a new one at its top; other branches and clones see it once it is committed and reaches the main branch. orbit boards unlink takes it out.'
  ],
  mcp: [
    "A command uses the board it names, else this session's (view <board>), else the repo's orbit.json, else this computer's default, else the only board.",
    "boards link <board> says how a repo names its board in orbit.json; Orbit writes no files from here."
  ]
};

function cmdHelp(session: Pick<Session, "actor" | "transport">, args: Args): Promise<Outcome> {
  const { positional } = args;
  noMoreWords(args, 1, "help [command]");
  const shell = session.transport === "cli";
  const say = (line: string): string => hint(session, line);
  const named = positional[0];
  if (named) {
    const command = BY_NAME.get(named.toLowerCase());
    if (!command) fail(unknownCommand(named));
    const usage = shell ? say(command.usage).replaceAll(` | ${command.name}`, ` | orbit ${command.name}`) : command.usage;
    const lines = [usage, command.summary];
    if (command.aliases.length) lines.push(`Also: ${command.aliases.join(", ")}.`);
    const field = shell ? '-m "..."' : "the text field";
    if (command.name === "new") {
      lines.push(`Every word before the options is the title; the description goes in ${field}.`);
      lines.push(NEW_LANE);
    } else if (command.name === "edit") lines.push(`Text: ${field} replaces the description (or the field flagged).`);
    else if (command.text) lines.push(`Text: ${field} (or the words after the card).`);
    else {
      if (command.name === "boards") lines.push(...BOARDS_HELP[shell ? "cli" : "mcp"]);
      if (command.name === "take") lines.push(`Name the card (${say("take #12")}) to take that one. With no card named it takes the top card in AI Ready at once (highest priority, then oldest; blocked cards and epics wait).`);
      lines.push("Takes no text.");
    }
    return Promise.resolve({ text: lines.join("\n"), data: { command: command.name, usage: command.usage, summary: command.summary, aliases: command.aliases, kind: command.kind } });
  }
  const listed = COMMANDS.filter((c) => c.name !== "boards");
  const lines = [
    // A shell's overview (src/cli/main.ts) puts these above its Start section.
    ...(shell ? [] : [...agentLines(session), ""]),
    "Boards:",
    `  ${say("boards")}: list boards; * marks the one commands use`,
    `  ${say("boards new <name> [--slug s] [--template todo-done|empty]")}: make a board`,
    shell ? `  ${say("boards link <board>")}: this repo's board, named in its orbit.json (commit it)` : "  boards link <board>: how a repo names its board (orbit.json)",
    shell ? `  ${say("boards use <board>")}: the default board for every folder on this computer` : "  boards use <board>: choose one for this session",
    `  With several boards and no default, name one: ${shell ? "orbit view garden, orbit card garden#12" : "view garden (kept for this session), garden#12"}, or --board garden.`,
    "",
    shell ? "Cards are numbers: orbit card 12 (in a shell #12 starts a comment; garden#12 works). Lanes by name." : "Cards are #n (or board#n); lanes by name.",
    "Lanes: Backlog someday, Todo next, AI Ready for an agent, In Progress being worked, Review for a person to check, Done and Cancelled closed.",
    `${say("new")} puts a card in Todo when no --lane is given (or in the lane a person chose for new cards).`,
    "AI Ready holds cards an agent may take: each says its goal and when it's done.",
    "Priorities are words: urgent, high, med, low, maybe (med is the default; view leaves it unsaid).",
    shell ? 'Long text goes in -m "...". Add --json for structured output.' : "Long text goes in the text field. Add --json for structured output.",
    "Read:"
  ];
  for (const command of listed.filter((c) => c.kind === "read")) lines.push(`  ${say(command.usage)}: ${command.summary}`);
  lines.push("Write:");
  for (const command of listed.filter((c) => c.kind !== "read")) lines.push(`  ${say(command.usage)}: ${command.summary}`);
  lines.push(shell ? 'Work loop: orbit take -> work -> orbit finish 12 -m "...". Unclear? orbit ask 12 -m "...", then stop.' : "Work loop: take -> work -> finish #n. Unclear? ask #n, then stop.");
  return Promise.resolve({
    text: lines.join("\n"),
    data: { commands: COMMANDS.map((c) => ({ name: c.name, usage: c.usage, summary: c.summary, kind: typeof c.kind === "string" ? c.kind : "read" })) }
  });
}

/** Edit distance, for "did you mean". */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = row[0] ?? 0;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const next = Math.min((row[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = row[j] ?? 0;
      row[j] = next;
    }
  }
  return row[b.length] ?? 0;
}

function unknownCommand(verb: string): string {
  const word = verb.toLowerCase();
  const best = [...BY_NAME.keys()].map((name) => [name, distance(word, name)] as const).sort((x, y) => x[1] - y[1])[0];
  const guess = best && best[1] <= 2 ? ` Did you mean ${BY_NAME.get(best[0])?.name ?? best[0]}?` : "";
  return `Unknown command "${oneLine(verb, 40)}".${guess} Commands: ${COMMANDS.map((c) => c.name).join(", ")}.`;
}

const LINKS = ["use", "link", "unlink"];

export const COMMANDS: readonly Command[] = [
  { name: "view", brief: "view [board] [--all] [--lane L]", aliases: ["board", "ls", "list"], kind: "read", usage: "view [board] [--all] [--lane L]", summary: "the board: lanes in order, one line per open card", flags: { all: "bool", lane: "value" }, run: cmdView },
  { name: "card", brief: "card #n [--comments]", aliases: ["show", "read", "open"], kind: "read", usage: "card #n [--comments]", summary: "one card: its facts, links and text; --comments for the discussion", flags: { comments: "bool" }, run: cmdCard },
  { name: "journal", brief: "journal (rules, decisions)", aliases: ["rules", "decisions"], kind: "read", usage: "journal [board]", summary: "the board's rules for agents, and its journal of decisions and lessons", run: cmdJournal },
  { name: "find", brief: "find <words>", aliases: ["search"], kind: "read", usage: "find <words>", summary: "cards matching words, one line each", run: cmdFind },
  { name: "changes", brief: "changes [--since 2h]", aliases: ["log", "history"], kind: "read", usage: "changes [--since 2h]", summary: "what happened on the board lately (default: the last 24h)", flags: { since: "value" }, run: cmdChanges },
  {
    name: "boards",
    briefs: { read: "boards; boards use <board>", write: "boards new <name>" },
    aliases: [],
    // A listing reads; so do `use`, `link` and `unlink`, except in a shell on
    // this computer, where `use` saves the default board and `link` writes the
    // repo's orbit.json.
    kind: (positional, session) => {
      const sub = positional[0];
      if (sub === undefined) return "read";
      if (LINKS.includes(sub)) return setsComputerDefault(session) && (sub === "use" || session.repo?.link) ? "write" : "read";
      return "write";
    },
    label: (positional) => (LINKS.includes(positional[0] ?? "") ? `boards ${positional[0] ?? ""}` : "boards new"),
    // Anything but `boards new`, `use`, `link` or `unlink` that isn't a listing is a mistake; say how boards works.
    readOnlyText: (positional) => (["new", ...LINKS].includes(positional[0] ?? "") ? null : `boards takes: ${BOARDS_USAGE}.`),
    usage: BOARDS_USAGE,
    summary: "list boards; create one; choose one (in a terminal, the default for every folder on this computer); link: the repo names its board in orbit.json",
    flags: { slug: "value", "no-ai": "bool", template: "value" },
    run: cmdBoards
  },
  { name: "help", brief: "help [command]", aliases: ["?"], kind: "read", usage: "help [command]", summary: "this list, or one command", run: cmdHelp },
  {
    name: "take",
    brief: "take [#n]",
    aliases: ["claim", "start"],
    kind: "write",
    usage: "take [#n] [--force]",
    summary: "claim a card (with no card named: the next AI Ready card); returns it with the board's rules and next steps",
    flags: { force: "bool", type: "value" },
    run: cmdTake
  },
  {
    name: "move",
    brief: "move #n <lane> [--to board]",
    aliases: ["mv"],
    kind: "write",
    usage: "move #n <lane> | move #n --to <board> [lane]",
    summary: "move a card to a lane, named any way you like; --to moves it (an epic with its sub-cards) to another board, and its old #n leads there",
    flags: { to: "value" },
    run: cmdMove
  },
  {
    name: "new",
    text: true,
    brief: "new <title> [--lane L] [--type bug] [--priority high] [--label a,b] [--parent #n] (text: description)",
    aliases: ["create", "add"],
    kind: "write",
    usage: "new <title> [--lane L] [--type bug] [--priority high] [--label a,b] [--parent #n]",
    summary: "create a card; its description as text",
    flags: { lane: "value", type: "value", priority: "value", label: "list", parent: "value" },
    run: cmdNew
  },
  {
    name: "edit",
    text: true,
    brief: "edit #n [--title T] [--priority P] [--label a,b] [--parent #n] (text: description, or --plan)",
    aliases: ["update", "set"],
    kind: "write",
    usage: "edit #n [--title T] [--priority P] [--label a,b] [--add-label x] [--drop-label x] [--type T] [--parent #n|none] [--nebula URL|none] [--plan|--summary|--revisions]",
    summary: "change a card's fields; text replaces its description (or the field flagged)",
    flags: { title: "value", type: "value", priority: "value", label: "list", "add-label": "list", "drop-label": "list", parent: "value", nebula: "value", plan: "bool", summary: "bool", revisions: "bool" },
    run: cmdEdit
  },
  {
    name: "note",
    text: true,
    brief: "note #n (text); note --decision|--lesson <title> (journal)",
    aliases: ["comment"],
    kind: "write",
    usage: "note #n | note [#n] --decision|--lesson <title>",
    summary: "a comment on a card (text), or a decision or lesson for the board's journal",
    flags: { decision: "bool", lesson: "bool" },
    run: cmdNote
  },
  { name: "ask", text: true, brief: "ask #n", aliases: ["checkpoint"], kind: "write", usage: "ask #n", summary: 'the goal or "done" is unclear: post what\'s missing (text) and hand the card to a person, then stop', run: cmdAsk },
  {
    name: "finish",
    text: true,
    brief: "finish #n [--pr URL]",
    aliases: ["complete"],
    kind: "write",
    usage: "finish #n [--pr URL] [--lane L]",
    summary: "done working: the summary (text) of what changed and how you checked; moves the card to Review",
    flags: { pr: "value", lane: "value" },
    run: cmdFinish
  },
  { name: "link", brief: "link #a blocks|blocked-by|relates #b; unlink #a #b", aliases: [], kind: "write", usage: "link #a blocks|blocked-by|relates #b", summary: "say one card blocks (or relates to) another", run: cmdLink },
  { name: "unlink", brief: null, aliases: [], kind: "write", usage: "unlink #a #b", summary: "remove the links between two cards", run: cmdUnlink },
  { name: "archive", brief: "archive #n; restore #n", aliases: [], kind: "write", usage: "archive #n", summary: "put a card away (restore brings it back)", run: cmdArchive },
  { name: "restore", brief: null, aliases: [], kind: "write", usage: "restore #n", summary: "bring an archived card back", run: cmdRestore }
];

const BY_NAME = new Map<string, Command>();
for (const command of COMMANDS) {
  BY_NAME.set(command.name, command);
  for (const alias of command.aliases) BY_NAME.set(alias, command);
}

/** `help` (or `help <command>`) for an actor and transport, without a data folder: it reads no board. */
export async function helpText(actor: Actor, transport: Transport, words: string[] = []): Promise<{ ok: boolean; text: string }> {
  try {
    const args = parseArgs(words, {}, "help [command]", [], transport === "cli");
    return { ok: true, text: (await cmdHelp({ actor, transport }, args)).text };
  } catch (error) {
    return { ok: false, text: explain(error) };
  }
}

/** A command by name or alias. */
export function commandNamed(word: string): Command | undefined {
  return BY_NAME.get(word.toLowerCase());
}

/** Refusals whose message says the way out (and carries no path), shown as they are: a host's own refusal too. */
const SAYS_WHAT_TO_DO = new Set(["board_file_missing", "board_files_busy", "invalid_board_template", "ticket_moved", "move_same_board", "move_target_required", "move_source_changed", "host_refused"]);

/** What an agent is told when the board lacks a lane its flow needs: the way out is a person's, in Settings. */
const NEEDS_AGENT_LANES = "A person turns AI on in Settings, AI to add the agents' lanes.";
const SAYS_LANE_MISSING: Record<string, string> = {
  missing_in_progress_state: `This board has no In Progress lane. ${NEEDS_AGENT_LANES}`,
  // The command language always names a lane it can find, so no Review lane is what leaves finish without one.
  missing_review_state: `This board has no Review lane. ${NEEDS_AGENT_LANES}`,
  missing_next_state: `This board has no Review lane. ${NEEDS_AGENT_LANES}`
};

/** Core errors are codes (invalid_state); say what they mean. A database's own message is never shown. */
function explain(error: unknown): string {
  if (error instanceof CommandError) return error.message;
  if (error instanceof OrbitError && SAYS_WHAT_TO_DO.has(error.code) && error.message !== error.code) return error.message;
  if (error instanceof OrbitError && SAYS_LANE_MISSING[error.code]) return SAYS_LANE_MISSING[error.code] ?? "";
  if (error instanceof OrbitError) return `Orbit refused: ${error.code.replace(/_/g, " ")}.`;
  return "Orbit refused: internal error.";
}

/**
 * Runs one command line. Never throws for a mistake in the line: that comes
 * back as ok false with a text that says how to put it right.
 */
export async function runCommand(input: CommandInput & { line?: string }, session: Session): Promise<CommandReply> {
  let words: string[];
  let marks: Mark[];
  try {
    if (Array.isArray(input.argv)) {
      // An argv array (a shell, or HTTP) marks its own word boundaries.
      words = input.argv.map((word) => asText(word));
      marks = words.map(() => ({ quoted: false, hadQuote: false }));
    } else {
      const tokens = tokenizeMarked(input.command ?? input.line ?? "");
      words = tokens.map((token) => token.text);
      marks = tokens.map(({ quoted, hadQuote, lost }) => ({ quoted, hadQuote, lost }));
    }
  } catch (error) {
    return { ok: false, text: explain(error), data: null, board: session.board, kind: "read" };
  }
  const [verb = "help", ...rest] = words;
  const command = BY_NAME.get(verb.toLowerCase());
  if (!command) return { ok: false, text: unknownCommand(verb), data: null, board: session.board, kind: "read" };
  const staticKind: Kind = typeof command.kind === "function" ? "write" : command.kind;
  let args: Args;
  try {
    args = parseArgs(rest, command.flags ?? {}, command.usage, marks.slice(1), session.transport === "cli");
  } catch (error) {
    return { ok: false, text: explain(error), data: null, board: session.board, kind: staticKind };
  }
  const kind = typeof command.kind === "function" ? command.kind(args.positional, session) : command.kind;
  if (input.readOnly && kind !== "read") {
    const refusal = command.readOnlyText?.(args.positional);
    return { ok: false, text: refusal ?? `${command.label ? command.label(args.positional) : command.name} changes the board; send it with orbit_write.`, data: null, board: session.board, kind };
  }
  try {
    const text = asText(input.text);
    if (text !== "") {
      if (args.flags.text !== undefined) fail(TEXT_TWICE_MESSAGE);
      args.flags.text = text;
    }
    if (args.flags.text !== undefined && !command.text) {
      const card = parseCardRef(args.positional[0]);
      const keep = card ? ` To keep it, add it as a note: \`${hint(session, `note #${card.n}`)}\` with the text.` : "";
      fail(`${command.name} takes no text.${keep}`);
    }
    const json = Boolean(input.json) || args.flags.json === true;
    const result = await command.run(session, args);
    // Only a write that went through marks its board active; reads change nothing at all.
    if (kind === "write" && result.board) await session.c.store.boards.touch(result.board.board.id, session.c.clock.now());
    return { ok: true, text: json ? JSON.stringify(result.data ?? null) : result.text, data: result.data ?? null, board: session.board, kind };
  } catch (error) {
    return { ok: false, text: explain(error), data: null, board: session.board, kind };
  }
}
