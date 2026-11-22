/**
 * Board templates: the lanes a new board starts with, as data, so the app,
 * the CLI and a host's sign-up all offer one list. A template names its
 * default lane (where new cards land) and says whether AI starts on, so
 * nothing guesses either from a lane's name.
 */

import type { LaneRole } from "./model.ts";

export interface TemplateLane {
  name: string;
  role: LaneRole | null;
}

export interface BoardTemplate {
  id: string;
  name: string;
  description: string;
  lanes: TemplateLane[];
  /** The lane new cards land in; one of `lanes`, by name. */
  default_lane: string;
  /** Whether a board made from it starts with AI on. */
  ai: boolean;
  /** Whether a board a person makes from it becomes their capture board, when none is set. */
  capture?: boolean;
}

/** The one lane of an Empty board, which its person renames at once. */
export const EMPTY_LANE_NAME = "New lane";

export const BOARD_TEMPLATES: readonly BoardTemplate[] = [
  {
    id: "standard",
    name: "Standard",
    description: "Backlog to Done, with lanes for agents' work.",
    lanes: [
      { name: "Backlog", role: null },
      { name: "Todo", role: null },
      { name: "AI Ready", role: "ai_ready" },
      { name: "In Progress", role: "in_progress" },
      { name: "Review", role: "review" },
      { name: "Done", role: "done" },
      { name: "Cancelled", role: null }
    ],
    default_lane: "Todo",
    ai: true
  },
  {
    id: "todo-done",
    name: "To do and Done",
    description: "Two lanes, for a Life, Home or General board where tasks get dumped.",
    lanes: [
      { name: "To do", role: null },
      { name: "Done", role: "done" }
    ],
    default_lane: "To do",
    ai: false,
    capture: true
  },
  {
    id: "empty",
    name: "Empty",
    description: "One lane, for you to name.",
    lanes: [{ name: EMPTY_LANE_NAME, role: null }],
    default_lane: EMPTY_LANE_NAME,
    ai: false
  }
];

export const DEFAULT_TEMPLATE_ID = "standard";

/** The template with this id, if there is one. */
export function templateNamed(id: unknown): BoardTemplate | undefined {
  return typeof id === "string" ? BOARD_TEMPLATES.find((template) => template.id === id.trim().toLowerCase()) : undefined;
}
