/**
 * A repo names its board in a committed orbit.json: { "board": "<slug>" }.
 * Orbit reads it only when a command names no board, and records no folder:
 * the `orbit` CLI and `orbit mcp` read the file where they run (or where
 * `--cwd` says) and hand the board on, to their own session or, in remote
 * mode, to POST /api/cmd as `repo_board`.
 *
 * Which file counts: the nearest orbit.json up from where the agent runs,
 * stopping at the repo's top (the folder holding .git, a folder or a
 * worktree's file). Outside a repo, only the current folder's. Nothing above
 * the repo's top or above $HOME ever applies.
 *
 * A cloned repo's file is untrusted. It only names a board and grants nothing:
 * only a regular file of at most 16 KB is read, a board must be a slug, and
 * writing never follows a symlink (a temporary file is renamed into place).
 */

import { randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import type { Stats } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { RepoChoice, RepoSource } from "../commands/index.ts";
import { oneLine } from "../commands/present.ts";
import { isSlug } from "../core/text.ts";

export const REPO_FILE = "orbit.json";
export const REPO_FILE_MAX_BYTES = 16 * 1024;

type Problem = "symlink" | "not_file" | "too_big" | "not_json";

class RepoFileProblem extends Error {
  readonly problem: Problem;
  constructor(problem: Problem) {
    super(problem);
    this.problem = problem;
  }
}

function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

const homeDir = (): string => resolve(process.env.HOME ?? homedir());

/** The repo's top: the nearest folder at or above `start` holding .git, never above $HOME. Null outside a repo. */
export function repoTop(start: string): string | null {
  const home = homeDir();
  let dir = resolve(start);
  for (;;) {
    const git = lstatOrNull(join(dir, ".git"));
    if (git && (git.isDirectory() || git.isFile())) return dir;
    const parent = dirname(dir);
    if (dir === home || parent === dir) return null;
    dir = parent;
  }
}

/** The orbit.json that applies at `start`: where it is (or where link would make it), whether it exists, and whether it's in a repo. */
export function findRepoFile(start: string): { path: string; exists: boolean; inRepo: boolean } {
  const from = resolve(start);
  const top = repoTop(from);
  if (!top) {
    const path = join(from, REPO_FILE);
    return { path, exists: Boolean(lstatOrNull(path)), inRepo: false };
  }
  for (let dir = from; ; dir = dirname(dir)) {
    const path = join(dir, REPO_FILE);
    if (lstatOrNull(path)) return { path, exists: true, inRepo: true };
    if (dir === top || dirname(dir) === dir) break;
  }
  return { path: join(top, REPO_FILE), exists: false, inRepo: true };
}

type FileData = Record<string, unknown>;

/** The file's JSON object, read safely: a regular file, at most 16 KB, never through a symlink. */
function readObject(path: string): { data: FileData; mode: number } | null {
  const stat = lstatOrNull(path);
  if (!stat) return null;
  if (stat.isSymbolicLink()) throw new RepoFileProblem("symlink");
  if (!stat.isFile()) throw new RepoFileProblem("not_file");
  if (stat.size > REPO_FILE_MAX_BYTES) throw new RepoFileProblem("too_big");
  // O_NOFOLLOW: a file swapped for a link after the lstat isn't followed.
  // O_NONBLOCK: a file swapped for a pipe doesn't hang the command.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let text: string;
  let mode: number;
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile()) throw new RepoFileProblem("not_file");
    if (opened.size > REPO_FILE_MAX_BYTES) throw new RepoFileProblem("too_big");
    mode = opened.mode & 0o777;
    const buffer = Buffer.alloc(REPO_FILE_MAX_BYTES + 1);
    let length = 0;
    for (let n = 1; length < buffer.length && n > 0; length += n) n = readSync(fd, buffer, length, buffer.length - length, null);
    if (length > REPO_FILE_MAX_BYTES) throw new RepoFileProblem("too_big");
    text = buffer.subarray(0, length).toString("utf8");
  } finally {
    closeSync(fd);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new RepoFileProblem("not_json");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new RepoFileProblem("not_json");
  return { data: data as FileData, mode };
}

/** The board the repo at `start` names, or why its file can't be used. */
export function readRepoBoard(start: string): RepoChoice {
  try {
    const found = findRepoFile(start);
    const read = found.exists ? readObject(found.path) : null;
    const value = read?.data.board;
    if (value === undefined || value === null) return { board: null };
    if (!isSlug(value)) return { board: null, problem: "not_slug", value };
    return { board: value };
  } catch (error) {
    if (error instanceof RepoFileProblem) return { board: null, problem: error.problem === "symlink" ? "not_file" : error.problem };
    return { board: null, problem: "not_file" };
  }
}

/** What a remote client sends for a repo's board: the fields of POST /api/cmd. */
export function repoBoardFields(repo: RepoChoice): { repo_board?: string; repo_board_problem?: string } {
  const fields: { repo_board?: string; repo_board_problem?: string } = {};
  if (repo.board) fields.repo_board = repo.board;
  if (repo.problem) fields.repo_board_problem = repo.problem;
  if (repo.problem === "not_slug" && typeof repo.value === "string") fields.repo_board = repo.value;
  return fields;
}

/** A refusal for a file Orbit won't write. */
function writeProblemText(problem: Problem): string {
  switch (problem) {
    case "symlink":
      return "This repo's orbit.json is a symlink, so Orbit won't write through it. Replace it with a plain file, then link again.";
    case "too_big":
      return "This repo's orbit.json is over 16 KB, so Orbit won't overwrite it. Fix or remove it, then link again.";
    case "not_json":
      return "This repo's orbit.json isn't a JSON object, so Orbit won't overwrite it. Fix or remove it, then link again.";
    case "not_file":
      return "This repo's orbit.json isn't a plain file, so Orbit won't write it. Remove it, then link again.";
  }
}

/** The file's text: one line when it holds only the board, else two-space JSON. */
function fileText(data: FileData): string {
  const keys = Object.keys(data);
  if (keys.length === 1 && keys[0] === "board") return `{ "board": ${JSON.stringify(data.board)} }\n`;
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** Writes through a new file renamed into place, so no link or shared inode is ever written through. */
function writeReplacing(path: string, text: string, mode = 0o644): void {
  const temporary = join(dirname(path), `.${REPO_FILE}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(temporary, text, { flag: "wx", mode });
    renameSync(temporary, path);
  } catch (error) {
    try {
      unlinkSync(temporary);
    } catch {
      // Never made.
    }
    throw error;
  }
}

type ForWrite = { found: ReturnType<typeof findRepoFile>; data: FileData; mode: number | undefined; refused?: undefined } | { found: ReturnType<typeof findRepoFile>; refused: string };

function readForWrite(start: string): ForWrite {
  const found = findRepoFile(start);
  try {
    const read = found.exists ? readObject(found.path) : null;
    return { found, data: read?.data ?? {}, mode: read?.mode };
  } catch (error) {
    if (error instanceof RepoFileProblem) return { found, refused: writeProblemText(error.problem) };
    throw error;
  }
}

export interface LinkResult {
  ok: boolean;
  text: string;
  data: unknown;
}

/** Makes the repo at `start` name board `slug`, keeping every other field. */
export function linkRepoBoard(start: string, slug: string): LinkResult {
  const read = readForWrite(start);
  if (read.refused !== undefined) return { ok: false, text: read.refused, data: null };
  const { found, data, mode } = read;
  const previous = typeof data.board === "string" ? data.board : null;
  const whose = found.inRepo ? "This repo's" : "This folder's";
  // What happens, not an order: take's rule (a branch, local commits, never push or merge) still holds.
  const commit = found.inRepo ? "Other branches and clones see it once it is committed and reaches the main branch." : "It isn't in a git repo, so it counts in this folder only.";
  const result = { board: slug, linked: true, previous };
  if (previous === slug) return { ok: true, text: `${whose} orbit.json already names board ${slug}. ${commit}`, data: result };
  writeReplacing(found.path, fileText({ ...data, board: slug }), mode);
  const was = previous ? ` (it named ${oneLine(previous, 60)})` : "";
  return { ok: true, text: `${whose} orbit.json names board ${slug} now${was}, so commands here use it when they name none. ${commit}`, data: result };
}

/** Takes `board` out of the repo's orbit.json, and the file with it when nothing else is left. */
export function unlinkRepoBoard(start: string): LinkResult {
  const read = readForWrite(start);
  if (read.refused !== undefined) return { ok: false, text: read.refused, data: null };
  const { found, data, mode } = read;
  const whose = found.inRepo ? "This repo's" : "This folder's";
  const commit = found.inRepo ? " Commit the change." : "";
  if (!found.exists || data.board === undefined) return { ok: true, text: `${whose} orbit.json names no board, so there's nothing to unlink.`, data: { board: null, linked: false } };
  const { board, ...rest } = data;
  const named = typeof board === "string" ? oneLine(board, 60) : "";
  if (!Object.keys(rest).length) {
    unlinkSync(found.path);
    return { ok: true, text: `${whose} orbit.json named board ${named}; Orbit removed the file, since nothing else was in it.${commit}`, data: { board: null, linked: false, previous: board, removed: true } };
  }
  writeReplacing(found.path, fileText(rest), mode);
  return { ok: true, text: `${whose} orbit.json names no board now (it named ${named}); its other fields stay.${commit}`, data: { board: null, linked: false, previous: board, removed: false } };
}

/** `boards link <board>` or `boards unlink`, from a shell's words: which, or null. */
export function repoLinkWords(argv: readonly string[]): "link" | "unlink" | null {
  const words = argv.filter((word) => !word.startsWith("-"));
  if (words[0] !== "boards") return null;
  return words[1] === "link" || words[1] === "unlink" ? words[1] : null;
}

/** The repo source for a command run where `dir` is: reads the file there, and (for a shell) writes it. */
export function repoSourceAt(dir: string, options: { writes?: boolean } = {}): RepoSource {
  // "this repo" in a git repo, else "this folder", for "let ... name it".
  const source: RepoSource = { read: () => readRepoBoard(dir), place: repoTop(dir) ? "this repo" : "this folder" };
  if (options.writes) source.link = (sub, slug) => (sub === "link" ? linkRepoBoard(dir, slug ?? "") : unlinkRepoBoard(dir));
  return source;
}
