# Agent Protocol

The board is intentionally agent-first. Agents should not scrape the UI. They should call the API and ask for narrow context packs.

Most agents want the command language instead: `POST /api/cmd` with `{ "command": "view", "board": "<slug>", "text": "..." }` runs the same commands as the `orbit` CLI and the `orbit_read`/`orbit_write` MCP tools and answers compact text (`{ "ok", "text", "board", "kind" }`, plus `data` with `"json": true`). Name the agent with `x-orbit-actor-type: agent` and `x-orbit-agent-name: <name>`. See [AGENT_GUIDE.md](AGENT_GUIDE.md). The endpoints below are the JSON API for programs that want records.

Never edit a board's SQLite database directly to create or mutate cards. The SQLite file is Orbit's storage detail under `DATA_DIR/boards/<slug>/board.db`; use the HTTP API, the `orbit` CLI or the MCP tools so validation, events, search indexing, backups, and cross-process locking all run.

## Core Flow

1. `POST /api/agent/claim-next`
2. Implement using the returned context pack.
3. Add progress comments with `POST /api/tickets/:id/comments`.
4. If blocked by human judgment, call `POST /api/agent/checkpoint`.
5. When ready for review, call `POST /api/agent/complete`.

### End-to-end example

```http
POST /api/agent/claim-next
Content-Type: application/json

{ "board": "your-board-slug" }
```

The response includes the claimed `ticket` and a `context` pack. After working the ticket:

```http
POST /api/tickets/abc123/comments
Content-Type: application/json

{ "body": "Wired the new endpoint and added a smoke test.", "kind": "agent_note" }
```

```http
POST /api/agent/complete
Content-Type: application/json

{
  "ticket_id": "abc123",
  "summary": "Implemented the new endpoint with input validation and tests.",
  "updates": "Hit a flaky test on Windows; pinned timeouts to 5s.",
  "pr_url": "https://github.com/you/repo/pull/42"
}
```

## Endpoints

### List boards (thin)

```http
GET /api/boards
```

Returns `{ "boards": [ ... ] }` with registry metadata only (`id`, `slug`, `name`, `repo_url`, `default_branch`, `db_path`, `last_active_at`). Does not load tickets or lanes. In the command language: `boards`.

For the web UI’s full default-board snapshot (tickets, states, labels, entries), the SPA calls `GET /api/bootstrap`. Agents should use the command language instead (`boards`, `view`, `journal`, `card`); it has no mirror of bootstrap.

### Claim Next

```http
POST /api/agent/claim-next
Content-Type: application/json

{
  "board": "your-board-slug",
  "type": "feature"
}
```

Returns the first schedulable `AI Ready` ticket. The scheduler skips tickets blocked by unresolved `blocked_by` relations.

By default, `claim-next` skips `epic` cards because they are index/planning cards. To claim an epic for planning, pass `"type": "epic"` or `"include_epics": true`.

The response shape is `{ claimed: true, ticket_id, context }` where `context` is the lightweight read pack (`ticket` with title/description/labels/state and the `board_manual`). Ticket comments are not included in the default claim context; call `GET /api/tickets/:id/comments` (or `card 12 --comments`) when an explicit chat/comment surface needs them. For the lean ticket relationship pack, call `GET /api/tickets/:id/context`. For the historical heavy pack with board manual/journal attached, call `GET /api/tickets/:id/context/full`.

### Read Lightweight Ticket

```http
GET /api/tickets/:id
GET /api/tickets/lookup?board=your-board-slug&number=42
GET /api/tickets/lookup?board=your-board-slug&title=Exact%20Title
```

In the command language: `card 12`.

Returns the lightweight agent read shape: `ticket` with identity, title, description, labels, state/type/priority, plus `board_manual`. Ticket comments, relations, blockers, child cards, and implementation fields are intentionally omitted. Use this for quick orientation and claim context. The `lookup` form is exact by per-board ticket number or exact title; it does not use fuzzy search or comment/implementation indexes.

### Get Lean Ticket Context Pack

```http
GET /api/tickets/:id/context?depth=1
```

Returns:

- Ticket, board identity, state, labels.
- Human-visible card fields: terse AI Plan (`ai_plan`), terse Work Summary (`implementation_summary`), and Revisions (`implementation_updates`); full handoffs/reports live in linked markdown artifact paths. Board Journal decisions/lessons carry the most important code/pattern/project context loaded for every agent on the board.
- Parent epic/story ticket when present.
- Child feature cards when the ticket is an epic/story.
- Related tickets.
- Blockers and blocking tickets.

Project manual/journal (`agent_instructions` and board entries) and ticket comments are intentionally omitted from this default agent context. Human-only `project_notes` are not part of agent context surfaces. Fetch project context and comments explicitly when needed:

```http
GET /api/boards/:board_id/context?include_struck=false
GET /api/tickets/:id/comments
```

In the command language: `journal` and `card 12 --comments`.

### Get Full Ticket Context Pack

```http
GET /api/tickets/:id/context/full?depth=1
```


Returns the historical heavy context shape: everything in the lean ticket context plus the full board row and `board_manual` / journal. Comments are still intentionally omitted; explicit comment/chat consumers should call:

```http
GET /api/tickets/:id/comments
```

In the command language: `card 12 --comments`.

### Get Ticket Relations

```http
GET /api/tickets/:id/relations
```

Returns every link touching the ticket. Each entry has `type`, `direction` (`outgoing` / `incoming`), `source`, and a compact `other_ticket` summary.

- `source: "relation"`: peer rows from the relations table (`relates_to` / `blocks` / `blocked_by`). These have a real `id` and are mutated via `POST /api/relations` and `DELETE /api/relations/:id`.
- `source: "hierarchy"`: read-only synthetic entries surfacing epic ownership: `child_of` pointing at the parent epic, `parent_of` pointing at each child. `id` is `null`. Mutate via `PATCH /api/tickets/:id` setting `parent_ticket_id`; the relations endpoints reject `child_of` / `parent_of` writes (`hierarchy_uses_parent_ticket_id`).

### Get Ticket Blockers

```http
GET /api/tickets/:id/blockers
```

Returns:

```json
{
  "ticket_id": "...",
  "can_start": false,
  "blockers": [
    { "id": "...", "number": 12, "title": "...", "state_name": "In Progress", "state_role": "in_progress" }
  ]
}
```

**Source of truth.** Blocker dependencies are defined exclusively by per-card `blocked_by` (and the inverse `blocks`) rows in the relations table (see `POST /api/tickets/:id/relations`). If a row exists, the blocker is unresolved. Rows are removed two ways: a user deletes the relation manually in the UI, or the *blocking* ticket moves into the Done lane (state role `done`) and the server auto-deletes every relation that named it as a blocker. `can_start` is `false` whenever any `blocked_by` row remains. Agents must not move a `can_start: false` ticket into a started state. The `claim-next` scheduler enforces this automatically.

**Epic expansion.** When a `blocked_by` target is an epic, the epic itself is not treated as a blocker: its open children are. A child counts as "open" while it sits in any lane whose role is not `done` (and isn't archived). Each expanded blocker carries `via_epic_id` pointing at the epic that brought it into the list, so reports can explain the dependency.

### Create / Delete Relation

```http
POST /api/relations
Content-Type: application/json

{
  "source_ticket_id": "...",
  "target_ticket_id": "...",
  "type": "blocked_by"
}
```

```http
DELETE /api/relations/:id
```

Rejected with HTTP 400 if the pair already has a `parent_ticket_id` link in either direction (`relation_redundant_with_parent`) or if source equals target (`relation_self`). Use `parent_ticket_id` for epic ↔ direct-child ownership; use relations only for cross-cutting links.

### Search

```http
GET /api/search?q=auth%20middleware&board=your-board-slug
```

Searches ticket titles, descriptions, and comments.

### Board context (settings + journal)

```http
GET /api/boards/:board_id/context?include_struck=false
```

Returns agent-safe board metadata (`agent_instructions`, repository URL, default branch), `entries` (journal / decisions / lessons), and `deployment` paths. Human-only `project_notes` are intentionally excluded. Use `include_struck=true` to include struck journal rows (default off).

In the command language: `journal [board]`.

### Update Board

```http
PATCH /api/boards/:board_id
Content-Type: application/json

{
  "name": "...",
  "repo_url": "https://github.com/you/repo",
  "default_branch": "main",
  "agent_instructions": "How agents should work here..."
}
```

Each board may carry a `repo_url` and a `default_branch`; they travel with the board through export and import. A board doesn't link to a folder on any machine.

### Add Board Memory Entry

```http
POST /api/boards/:board_id/entries
Content-Type: application/json

{
  "type": "decision",
  "title": "Use journal entries as agent-facing project memory",
  "body": "Record Decisions for UX and architecture choices agents should follow. Record Lessons for mistakes or discoveries distilled as 'do X instead of Y when working with Z.'"
}
```

Allowed entry types:

- `decision`: UX or architecture choices agents should follow instead of defaulting to generic codegen.
- `lesson`: mistakes or discoveries distilled as "do X instead of Y when working with Z."

Entries with `struck_at` set are retained for human review but omitted from board manual/context responses unless the REST client explicitly requests `include_struck=true`.

### Strike Or Restore Board Memory Entry

```http
PATCH /api/board-entries/:entry_id
Content-Type: application/json

{
  "struck": true
}
```

### Delete A Struck Board Memory Entry

```http
DELETE /api/board-entries/:entry_id
```

Deletes the entry for good. It takes the same board hint as the `PATCH` (`?board=<slug>` or `?board_id=<id>`), and finds the entry's board without one. Only a struck entry can go: a live one answers `409 entry_not_struck`. Deleting is the person's call, so an agent gets `403 forbidden` (it can strike the entry instead). Records a `board_entry_deleted` event. Response: `{ "ok": true, "deleted_id": "..." }`.

### Export Board Snapshot

```http
GET /api/boards/:board_id/export?include_attachments=true
```

Returns a JSON snapshot of the board, states, tickets, comments, relations, image attachment metadata, board entries, and relevant event history. Image bytes are excluded by default; pass `include_attachments=true` (or `include_images=true`) to embed present attachment files as base64. Missing attachment files are marked in metadata instead of failing the export. An agent's export leaves out the comments the human hid from AI and says how many (`comments_hidden_from_ai_left_out`); a board can't be replaced from such an export (409 `import_would_delete_hidden_comments`), since that would delete them. A file that carries the field replaces a board only when it is exactly `0`.

### Import Board Snapshot

```http
POST /api/admin/import
Content-Type: application/json

{
  "snapshot": { "...": "export payload" },
  "replace_existing": true
}
```

Replaces the current board with a previously exported snapshot. Export first if you want a rollback point. Replacing a board is the human's call: an agent's request with `replace_existing` is refused (403 `forbidden`). With `"create_new": true` instead, the snapshot becomes a new board, which an agent may do.

### Add Comment

```http
POST /api/tickets/:id/comments
Content-Type: application/json

{
  "body": "Implementation note...",
  "kind": "agent_note"
}
```

Comments are for discussion and event breadcrumbs. Use the dedicated fields below for durable implementation records.

### Ticket Field Contract

```http
PATCH /api/tickets/:id
Content-Type: application/json

{
  "ai_plan": "Next: implement the sync queue, add conflict tests, verify with pnpm test.",
  "plan_artifact_path": "tickets/<ticket-id>/handoff.md",
  "implementation_summary": "Shipped sync queue + conflict tests. pnpm test passed. Risk: mobile offline smoke remains human-owned.",
  "implementation_artifact_path": "tickets/<ticket-id>/report.md",
  "implementation_updates": "Revision: narrowed conflict retry to failed operations only."
}
```

Field intent:

- `ai_plan`: existing AI Plan field. Store a terse visible plan summary for humans. Use `plan_artifact_path` for full markdown/text handoffs or plan docs.
- `plan_artifact_path`: human-editable local/repo-relative or hosted-readable markdown/text path, for example `docs/plan.md` or `./docs/plan.md`. The UI resolves it when opening the artifact; if it cannot resolve, the human can edit the path.
- `implementation_summary`: existing Work Summary field. Store a terse visible result summary for humans. Use `implementation_artifact_path` for full reports/evidence.
- `implementation_artifact_path`: human-editable local/repo-relative or hosted-readable markdown/text path to the full report/evidence artifact, for example `docs/report.md` or `./docs/report.md`.
- `implementation_updates`: Revisions. Use only for terse later changes/corrections after initial implementation. Leave blank for normal first completion; do not store chronology, command logs, run receipts, or durable project lessons here.
- Comments are for compact run receipts, transient breadcrumbs, and discussion.
- Board Journal entries are for durable reusable project decisions/lessons.

Direct `PATCH /api/tickets/:id` updates the fields exactly. For normal completion, prefer `/api/agent/complete`: its `summary` writes Work Summary (`implementation_summary`), `implementation_artifact_path` links the full report, and optional `updates` writes Revisions only when the run is a later correction/change.

### Archive, Restore, and Delete

Removing a card is a two-step contract: archive first (soft-delete), then optionally permanently delete. Restore reverses an archive.

```http
POST /api/tickets/:id/archive
```

Soft-deletes the ticket: sets `archived_at` to the current time and bumps `updated_at`. Archived tickets are filtered out of `GET /api/bootstrap`, `GET /api/search`, `POST /api/agent/claim-next`, `GET /api/tickets/:id/blockers`, `GET /api/tickets/:id/relations`, and child-of-epic listings. Their data, comments, labels, and relations are preserved. Idempotent: archiving an already-archived ticket is a no-op.

```http
POST /api/tickets/:id/restore
```

Clears `archived_at`. The ticket reappears on the kanban in its previous lane (the `state_id` is preserved across archive/restore).

```http
DELETE /api/tickets/:id
```

Permanently removes the ticket. Returns `409 ticket_not_archived` if the ticket is not currently archived. Cascades delete all comments, ticket-label rows, and relations. Events for the ticket are kept but their `ticket_id` is set to `NULL`. Response: `{ "ok": true, "deleted_id": "..." }`.

```http
GET /api/boards/:board_id/archive
```

Returns `{ "tickets": [...] }`: all archived tickets for the board, ordered by `archived_at` descending (most recent first). Each ticket carries the same fields as `bootstrap.tickets`.

The command language doesn't archive, restore or delete cards; a person does that in the app. Always archive when intent is "remove"; only delete when intent is "delete forever and you have already confirmed."

### Create Epic With Feature Cards

Ticket types are `epic`, `feature`, `task`, and `bug`.

In the command language: `new <title>`. Use either for new cards instead of modifying SQLite directly.

Create the epic/story parent first:

```http
POST /api/tickets
Content-Type: application/json

{
  "board_id": "board-id",
  "type": "epic",
  "title": "Build offline-first sync",
  "description": "High-level vision and outcome.",
  "ai_plan": "Feature 1: schema. Feature 2: queue. Feature 3: conflict UI.",
  "labels": ["ai-eligible"]
}
```

Then create feature cards with `parent_ticket_id`:

```http
POST /api/tickets
Content-Type: application/json

{
  "board_id": "board-id",
  "type": "feature",
  "parent_ticket_id": "epic-ticket-id",
  "title": "Feature 1: sync schema",
  "ai_plan": "Implement the local operation log and migration.",
  "labels": ["ai-eligible"]
}
```

### Checkpoint

```http
POST /api/agent/checkpoint
Content-Type: application/json

{
  "ticket_id": "ticket-id",
  "message": "CHECKPOINT: Option A vs B..."
}
```

Moves the ticket to `Review` (same lane as `/api/agent/complete`) and adds a **`checkpoint`** comment with `message`; use it for mid-flight forks; use `complete` when work is done.

### Complete

```http
POST /api/agent/complete
Content-Type: application/json

{
  "ticket_id": "ticket-id",
  "summary": "Implemented the requested change. Tests pass.",
  "updates": "Important implementation notes and lessons.",
  "pr_url": "https://github.com/you/repo/pull/123"
}
```

Moves the ticket to `Review` by default and writes `summary` into Work Summary (`implementation_summary`). If `updates` is present, it is appended to Revisions (`implementation_updates`) without timestamp headings; omit `updates` for normal first completion notes.

## Ticket Writing Contract

Agents perform best when tickets include:

- Clear requirements.
- Acceptance criteria.
- Relations for dependencies, especially `blocked_by`. Use `parent_ticket_id` for epic ownership, not relations.
- Pointers to previous related tickets or comments.

## Two Relationship Models

The board separates structural ownership from cross-cutting links. Treat these as non-overlapping:

- **Hierarchy (`parent_ticket_id`)**: set on the ticket row. Only epics can own children; non-epics carry the parent id. Detach by `PATCH`-ing `parent_ticket_id: null`. The context pack walks this link to surface parent / child cards.
- **Relations table**: typed links between any two tickets with `relates_to`, `blocks`, or `blocked_by`. The server rejects relation rows that mirror a `parent_ticket_id` link or point a ticket at itself, so the two models stay disjoint.

A ticket is workable only when its `can_start` is `true` (no unresolved `blocked_by`). Use `GET /api/tickets/:id/blockers` for a status check, or read the context pack which already embeds blockers and relations.
