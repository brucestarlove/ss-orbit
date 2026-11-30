/**
 * Orbit's errors. Each carries a code, the same codes Orbit's answers have
 * always used (`invalid_state`, `board_not_found`...), and a kind that says
 * what went wrong in words any transport understands. The core and the storage
 * adapters throw them; each transport maps the kind to its own form: an HTTP
 * status (`HTTP_STATUS` below), an MCP tool error, a CLI exit code.
 *
 * `message` is what people and agents read. It is the code itself unless a
 * clearer sentence was given, which is what Orbit's answers and the command
 * language ("Orbit refused: invalid state.") already show.
 */

export type ErrorKind =
  /** The request is malformed or names something that can't be used. */
  | "invalid"
  /** No one is signed in where an account is needed (hosts with accounts). */
  | "unauthorized"
  /** The actor may not do this. */
  | "forbidden"
  | "not_found"
  /** The address exists, but not for this method (HTTP only). */
  | "method_not_allowed"
  /** The request collides with what is there now. */
  | "conflict"
  | "too_large"
  | "unsupported_type"
  /** This Orbit can't do it here (a feature of another host). */
  | "not_supported"
  /** Storage is busy or out of room; the same request may work later. */
  | "unavailable"
  /** A fault in Orbit or its storage. The message never carries a database's words. */
  | "internal";

/** Every code Orbit raises, with its kind. */
export const ERROR_CODES = {
  // Boards
  board_not_found: "not_found",
  board_id_required: "invalid",
  board_id_mismatch: "invalid",
  board_slug_taken: "conflict",
  board_slug_confirmation_required: "invalid",
  board_has_no_states: "invalid",
  board_files_busy: "conflict",
  board_file_missing: "conflict",
  unsafe_board_db_path: "conflict",
  missing_name: "invalid",

  // Lanes
  state_not_found: "not_found",
  invalid_state: "invalid",
  invalid_state_order: "invalid",
  invalid_state_role: "invalid",
  state_has_tickets: "conflict",
  cannot_delete_last_state: "conflict",
  cannot_rename_ai_ready_lane: "conflict",
  ai_ready_lane_must_be_named_ai_ready: "conflict",
  missing_in_progress_state: "invalid",
  missing_review_state: "invalid",
  missing_next_state: "invalid",

  // Lanes in place, and board templates
  invalid_state_place: "invalid",
  agent_lane_needed: "conflict",
  invalid_board_template: "invalid",

  // Cards
  ticket_not_found: "not_found",
  missing_title: "invalid",
  invalid_ticket_type: "invalid",
  invalid_number: "invalid",
  invalid_nebula_url: "invalid",
  ticket_id_or_number_or_title_required: "invalid",
  missing_ticket_id: "invalid",
  ticket_not_archived: "conflict",
  invalid_parent_ticket: "invalid",
  epic_cannot_have_parent: "invalid",
  ticket_cannot_parent_itself: "invalid",
  ticket_parent_cycle: "invalid",
  missing_label: "invalid",

  // Moving a card to another board
  ticket_moved: "conflict",
  move_target_required: "invalid",
  move_same_board: "invalid",
  move_source_changed: "conflict",

  // Comments
  comment_not_found: "not_found",
  missing_body: "invalid",
  omitted_for_ai_required: "invalid",

  // Relations
  relation_not_found: "not_found",
  relation_exists: "conflict",
  relation_self: "invalid",
  relation_redundant_with_parent: "invalid",
  hierarchy_uses_parent_ticket_id: "invalid",
  blocker_target_already_done: "invalid",
  blocker_source_already_done: "invalid",
  invalid_relation_type: "invalid",
  missing_source_ticket_id: "invalid",
  missing_target_ticket_id: "invalid",

  // Journal
  board_entry_not_found: "not_found",
  invalid_project_entry_type: "invalid",
  missing_entry_title: "invalid",
  entry_not_struck: "conflict",

  // Agents
  forbidden: "forbidden",
  unauthorized: "unauthorized",
  /** A host's own rule refused it (an allowance used up); the message is the host's and says the way out. */
  host_refused: "forbidden",
  missing_message: "invalid",
  missing_summary: "invalid",
  invalid_since: "invalid",

  // Search across boards
  all_boards_search_for_people_only: "forbidden",

  // Review verdicts
  review_verdict_not_found: "not_found",
  missing_verdict: "invalid",
  invalid_review_verdict: "invalid",
  invalid_blocking_findings: "invalid",
  invalid_optional_findings: "invalid",
  invalid_evidence_commands: "invalid",
  invalid_supersedes_prior_review_id: "invalid",
  superseded_review_ticket_mismatch: "invalid",

  // Images
  attachment_not_found: "not_found",
  attachment_file_missing: "not_found",
  empty_attachment: "invalid",
  invalid_attachment_path: "invalid",
  attachment_too_large: "too_large",
  unsupported_attachment_type: "unsupported_type",
  attachment_type_mismatch: "unsupported_type",

  // Markdown artifacts
  artifact_not_found: "not_found",
  artifact_path_required: "invalid",
  artifact_path_outside_allowed_roots: "invalid",
  artifact_root_unavailable: "invalid",
  artifact_not_file: "invalid",
  artifact_too_large: "too_large",
  unsupported_artifact_type: "unsupported_type",

  // Import and export
  invalid_import_snapshot: "invalid",
  snapshot_missing_board: "invalid",
  import_requires_empty_board_or_replace_existing: "conflict",
  import_would_delete_hidden_comments: "conflict",

  // Quick capture
  capture_board_person_only: "forbidden",
  capture_board_not_set: "invalid",

  // Notifications
  notifications_for_people_only: "forbidden",
  invalid_notification_cursor: "invalid",

  // A board's links
  invalid_board_links: "invalid",
  board_links_person_only: "forbidden",

  // Requests (raised by the HTTP transport)
  not_found: "not_found",
  method_not_allowed: "method_not_allowed",
  invalid_json: "invalid",
  invalid_body: "invalid",
  payload_too_large: "too_large",
  cross_site_request: "forbidden",
  folder_picker_unavailable: "not_supported",

  // Storage (raised by adapters; see docs/ARCHITECTURE.md)
  duplicate_id: "conflict",
  ticket_number_taken: "conflict",
  state_name_taken: "conflict",
  label_name_taken: "conflict",
  invalid_reference: "invalid",
  invalid_blob_path: "invalid",
  blob_exists: "conflict",
  write_closed: "internal",
  storage_busy: "unavailable",
  storage_full: "unavailable",
  storage_failed: "internal",

  // Data folders (raised when a store opens; see docs/ARCHITECTURE.md, "Adapter notes")
  data_needs_migration: "unavailable",
  data_from_newer_orbit: "unavailable",
  // `orbit migrate`: a source it can't read, or a folder it won't write into
  migration_source_unreadable: "invalid",
  migration_target_in_use: "conflict"
} as const satisfies Record<string, ErrorKind>;

export type ErrorCode = keyof typeof ERROR_CODES;

/** The HTTP status each kind answers with: the statuses Orbit's API has always used for these codes. */
export const HTTP_STATUS = {
  invalid: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  too_large: 413,
  unsupported_type: 415,
  not_supported: 501,
  unavailable: 503,
  internal: 500
} as const satisfies Record<ErrorKind, number>;

export class OrbitError extends Error {
  readonly code: ErrorCode;
  readonly kind: ErrorKind;

  constructor(code: ErrorCode, options: { message?: string; cause?: unknown } = {}) {
    super(options.message ?? code, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "OrbitError";
    this.code = code;
    this.kind = ERROR_CODES[code];
  }
}

/** True for an OrbitError, from this copy of Orbit or another (a host may bundle its own). */
export function isOrbitError(value: unknown): value is OrbitError {
  return value instanceof OrbitError || (value instanceof Error && value.name === "OrbitError" && typeof (value as { code?: unknown }).code === "string" && typeof (value as { kind?: unknown }).kind === "string");
}
