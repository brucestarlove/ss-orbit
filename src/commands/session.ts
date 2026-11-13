/**
 * One conversation with Orbit: who is asking, through what (a shell, MCP,
 * HTTP), and the board it has chosen, like `cd`. A choice one caller makes
 * never moves another caller's commands: an agent's choice stays in its
 * session, and only a person's shell on the computer itself (`cli`, not
 * `shared`) sets the computer's default board.
 */

import type { Ctx } from "../core/context.ts";
import type { Actor, RegisteredBoard } from "../core/model.ts";
import { isSlug, slugify } from "../core/text.ts";
import { fail, shellSafe } from "./parse.ts";
import { oneLine } from "./present.ts";

export type Transport = "cli" | "mcp" | "http";

/** A repo's orbit.json, as read: the board it names, or why it can't be used. */
export interface RepoChoice {
  board: string | null;
  problem?: "not_file" | "too_big" | "not_json" | "not_slug";
  value?: unknown;
}

/**
 * Where a repo's board comes from: a computer reads orbit.json where the
 * command runs (and a shell there may write it); a remote client sends what
 * it read. Only `read` is needed.
 */
export interface RepoSource {
  read(): RepoChoice;
  /** How the caller's place is said: "this repo", "this folder". */
  place?: string;
  /** Writes or clears `board` in the file (`boards link`, `boards unlink`); only a shell on this computer has it. */
  link?: (sub: "link" | "unlink", slug: string | null) => { ok: boolean; text: string; data: unknown };
}

const ONE_LINE = '{"board": "<slug>"}';

/** Why a repo's orbit.json can't name a board, in one line. */
export function repoProblemText(repo: RepoChoice): string {
  const tail = " Or name a board in the command.";
  switch (repo.problem) {
    case "too_big":
      return `This repo's orbit.json is over 16 KB, so Orbit doesn't read it. It needs only ${ONE_LINE}.${tail}`;
    case "not_json":
      return `This repo's orbit.json isn't a JSON object, so Orbit doesn't read it. It needs only ${ONE_LINE}.${tail}`;
    case "not_slug": {
      const shown = typeof repo.value === "string" ? JSON.stringify(oneLine(repo.value, 60)) : oneLine(JSON.stringify(repo.value), 40);
      const like = slugify(typeof repo.value === "string" ? repo.value : "") || "garden";
      return `This repo's orbit.json names board ${shown}, which isn't a board slug (lowercase letters, digits and dashes, like ${like}).${tail}`;
    }
    case "not_file":
    case undefined:
      return `This repo's orbit.json isn't a plain file, so Orbit doesn't read it. Make it a file holding ${ONE_LINE}.${tail}`;
  }
}

const PROBLEMS = ["not_file", "too_big", "not_json", "not_slug"] as const;

/**
 * A repo's board as a server gets it from a remote client (`repo_board`,
 * `repo_board_problem`), checked again: the request is no more trusted than
 * the file. Null when the client sent none.
 */
export function repoBoardFromRequest(board: unknown, problem: unknown): RepoChoice | null {
  if ((PROBLEMS as readonly unknown[]).includes(problem)) return { board: null, problem: problem as RepoChoice["problem"], value: typeof board === "string" ? board : undefined };
  if (board === undefined || board === null || board === "") return null;
  if (!isSlug(board)) return { board: null, problem: "not_slug", value: board };
  return { board };
}

export interface Session {
  readonly c: Ctx;
  readonly actor: Actor;
  transport: Transport;
  /** The board this session chose (`view <board>`, `ORBIT_BOARD`), as a slug. */
  board: string | null;
  /** True for a command over HTTP to an Orbit others use: it may choose a board for itself, never the default for everyone. */
  readonly shared: boolean;
  readonly repo: RepoSource | null;
}

export function createSession(c: Ctx, options: { transport?: Transport; board?: string | null; shared?: boolean; repo?: RepoSource | null } = {}): Session {
  return { c, actor: c.actor, transport: options.transport ?? "mcp", board: options.board ?? null, shared: Boolean(options.shared), repo: options.repo ?? null };
}

/** True in a shell: usages say `orbit card 12`, since a shell drops a word that starts with #. */
export const inShell = (session: Pick<Session, "transport">): boolean => session.transport === "cli";

/** How a command is written in this transport: `orbit view` in a shell, `view` elsewhere. */
export function hint(session: Pick<Session, "transport">, line: string): string {
  return session.transport === "cli" ? `orbit ${shellSafe(line)}` : line;
}

/**
 * The answer when there is no board: how to make one, and, while an older
 * Orbit's boards wait on this computer, the migration first (with no path: an
 * agent never sees one). A shell on this computer may run it; over MCP or a
 * shared Orbit the agent asks its person, who runs it where Orbit runs.
 */
export function noBoardsText(session: Pick<Session, "transport" | "c" | "shared">): string {
  if (!session.c.deployment.older_data) return `No boards yet. Create one: ${hint(session, "boards new <name>")}`;
  const fresh = `\`${hint(session, "boards new <name>")}\``;
  const run = session.transport === "cli" && !session.shared ? "run `orbit migrate`" : "ask your person to run `orbit migrate` in a terminal";
  return `Boards from an older Orbit are waiting: ${run} to bring them here (it only reads the old files). Or start fresh: ${fresh}.`;
}

/** Only a shell on this computer sets its default board; agents over MCP or HTTP choose for themselves. */
export function setsComputerDefault(session: Session): boolean {
  return session.transport === "cli" && !session.shared;
}

/** Where the caller runs, for "let ... name it". */
export function callerPlace(session: Session): string {
  if (session.repo?.place) return session.repo.place;
  return session.transport === "cli" ? "this repo" : "the repo";
}

export const DEFAULT_BOARD = "default_board";

export async function boardList(session: Session): Promise<string> {
  return (await session.c.store.boards.list()).map((row) => row.slug).join(", ");
}

export async function boardRowFor(session: Session, ident: string): Promise<RegisteredBoard | null> {
  return (await session.c.store.boards.bySlug(ident)) ?? (await session.c.store.boards.get(ident));
}

/** The computer's default board (`boards use` in a shell), when it still exists. */
export async function savedDefault(session: Session): Promise<RegisteredBoard | null> {
  const slug = await session.c.store.settings.get(DEFAULT_BOARD);
  return slug ? session.c.store.boards.bySlug(slug) : null;
}

function repoChoice(session: Session): RepoChoice {
  return session.repo?.read() ?? { board: null };
}

export { repoChoice };

/** This repo's orbit.json names a board this Orbit doesn't have. */
async function missingRepoBoard(session: Session, slug: string): Promise<string> {
  const all = await session.c.store.boards.list();
  const named = `This repo's orbit.json names board ${oneLine(slug, 60)}, which this Orbit doesn't have.`;
  const first = all[0];
  if (!first) return `${named} No boards here yet. Create one: ${hint(session, "boards new <name>")}`;
  // The link names no board: the first one is rarely this repo's.
  const way = session.transport === "cli" ? `Name one (orbit view ${first.slug}) or link one: orbit boards link <board>.` : `Name one (view ${first.slug}) or link one (boards link <board> says how).`;
  return `${named} Boards here: ${await boardList(session)}. ${way}`;
}

/**
 * The board a command uses: the one it names, else the session's, else the
 * repo's orbit.json, else this computer's default, else the only one. A
 * repo file that can't be used, or names a board this Orbit lacks, is
 * refused: never a quiet fall-through to another board.
 */
export async function resolveBoard(session: Session, explicit?: string | null): Promise<RegisteredBoard> {
  const named = explicit || session.board;
  if (named) {
    const row = await boardRowFor(session, named);
    if (!row) fail(`No board "${oneLine(named, 60)}". Boards: ${(await boardList(session)) || "none yet"}.`);
    return row;
  }
  const repo = repoChoice(session);
  if (repo.problem) fail(repoProblemText(repo));
  if (repo.board) return (await session.c.store.boards.bySlug(repo.board)) ?? fail(await missingRepoBoard(session, repo.board));
  const saved = await savedDefault(session);
  if (saved) return saved;
  const all = await session.c.store.boards.list();
  const [first] = all;
  if (all.length === 1 && first) return first;
  if (!first) fail(noBoardsText(session));
  const list = await boardList(session);
  // The link names no board: the first one is rarely this folder's.
  if (session.transport !== "cli") {
    fail(`Which board? ${list}. Name it (view ${first.slug} keeps it for this session, ${first.slug}#12, or --board ${first.slug}), or let ${callerPlace(session)} name it (boards link <board> says how).`);
  }
  fail(`Which board? ${list}. Name it (orbit view ${first.slug}, orbit card ${first.slug}#12, or --board ${first.slug}) or let ${callerPlace(session)} name it: orbit boards link <board>.`);
}
