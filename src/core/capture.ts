/**
 * Quick capture: a person's capture board, and a way to drop a card on it.
 *
 * The capture board is where a card goes when its maker names no board (a
 * quick add from outside the board, such as a taskbar widget in the Suite).
 * No screen of Orbit's sets it yet: `setCaptureBoard` is the way. It is a person's
 * choice, kept in the Orbit's settings as a board id, and has nothing to do
 * with the board an agent's commands default to (`boards use`, ORBIT_BOARD,
 * a repo's orbit.json): choosing one never moves the other.
 */

import { findBoard, isAgent, onBoard } from "./context.ts";
import type { Ctx } from "./context.ts";
import { OrbitError } from "./errors.ts";
import type { RegisteredBoard } from "./model.ts";
import { asText, requiredString } from "./text.ts";
import { createTicket } from "./tickets.ts";
import type { TicketView } from "./views.ts";

/** The settings key holding the capture board's id; empty or missing means none. */
export const CAPTURE_BOARD_KEY = "capture_board";

/** A card dropped on a board: the card, its board's slug and its reference (`<slug>#<n>`). */
export interface CapturedCard {
  ticket: TicketView;
  board: string;
  ref: string;
}

export interface CaptureInput {
  title?: unknown;
  description?: unknown;
  /** A board's id or slug; left out, the capture board. */
  board?: unknown;
}

/** The capture board as answers carry it, or null when there is none. */
export interface CaptureAnswer {
  board: { id: string; slug: string; name: string } | null;
}

const answer = (row: RegisteredBoard | null): CaptureAnswer => ({ board: row ? { id: row.id, slug: row.slug, name: row.name } : null });

/** The capture board's row: null when none is set or its board is gone. */
async function captureRow(c: Ctx): Promise<RegisteredBoard | null> {
  const id = (await c.store.settings.get(CAPTURE_BOARD_KEY)) ?? "";
  return id ? await c.store.boards.get(id) : null;
}

/** The capture board, or none when it is unset or its board is gone. */
export async function getCaptureBoard(c: Ctx): Promise<CaptureAnswer> {
  return answer(await captureRow(c));
}

/**
 * Chooses the capture board (a board's id or slug), or none with `null`.
 * Only a person chooses: an agent is refused before anything is read.
 */
export async function setCaptureBoard(c: Ctx, board: string | null): Promise<CaptureAnswer> {
  if (isAgent(c.actor)) throw new OrbitError("capture_board_person_only", { message: "Only a person chooses the capture board." });
  if (board === null) {
    await c.store.settings.set(CAPTURE_BOARD_KEY, "");
    return answer(null);
  }
  const ident = asText(board);
  const row = ident ? await findBoard(c, ident) : null;
  if (!row) throw new OrbitError("board_not_found");
  await c.store.settings.set(CAPTURE_BOARD_KEY, row.id);
  return answer(row);
}

/** Adds a card to the board named, else the capture board, in that board's default lane. */
export async function addCapturedCard(c: Ctx, input: CaptureInput): Promise<CapturedCard> {
  const title = requiredString(input.title, "title");
  const ident = asText(input.board);
  const row = ident ? await findBoard(c, ident) : await captureRow(c);
  if (!row) {
    if (ident) throw new OrbitError("board_not_found");
    throw new OrbitError("capture_board_not_set", { message: "No capture board is set. Name a board." });
  }
  const create: { title: string; description?: unknown } = { title };
  if (input.description !== undefined && input.description !== null) create.description = input.description;
  const ticket = await createTicket(await onBoard(c, row), create);
  return { ticket, board: row.slug, ref: `${row.slug}#${ticket.number}` };
}
