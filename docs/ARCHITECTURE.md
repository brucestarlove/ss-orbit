# Orbit's architecture

Orbit is a kanban board for people and their AI agents. This page is for engineers: how a request
flows, the ports the core depends on, how to write a storage adapter and prove it, and the seams a
host uses to run Orbit inside something larger.

The server, MCP, the CLI and the browser edition run on the shape below: the core over the storage
port (`src/store/types.ts`), with the conformance suite and three adapters, memory, SQLite and
IndexedDB. The web app is React on that same client: over HTTP from `orbit run`, and in the
browser edition through Orbit's own HTTP app, running in the page.

Where the code lives:

| Folder | What it holds | Imports Node? |
| --- | --- | --- |
| `src/core/` | the records, the rules and every use case, over `Ctx` | never (the lint rule) |
| `src/store/` | the port, its conformance suite, shared helpers for adapters | never |
| `src/adapters/` | `memory/`, `sqlite/` and `indexeddb/` | SQLite does |
| `src/commands/` | the command language: grammar table, parser, verbs, answers, MCP tool texts | never |
| `src/client/` | `OrbitClient`: its types, the in-process client, `createHttpClient` | never |
| `src/http/` | `createOrbitApp`, the JSON API and the event stream on Hono | never |
| `src/node/` | what a computer adds: the environment, `orbit.json`, assets, updates, `serve` | yes |
| `src/browser/` | the browser edition: Orbit and its HTTP app in the page, over IndexedDB | never |
| `src/orbit.ts`, `src/mcp-server.ts`, `src/cli/` | `createOrbit`; `orbit mcp`; the `orbit` bin (`orbit.ts`) and the CLI (`main.ts`) | the last two |
| `web/` | the web app: React, zustand and TypeScript, built by Vite (`build.mjs`) into `dist/` | never |
| `public/` | the app's stylesheet, fonts, images and ss-ui's pre-paint script, copied into `dist/` | no |

## In thirty seconds

```text
transports  HTTP (Hono, SSE)   MCP (stdio, HTTP)   CLI   in-page (the browser edition: app.fetch)
                 \                |            |        /
commands    the command language: one grammar table, its parser, its answers
                                   |
core        the rules and use cases, async TypeScript: no SQL, no node:*, no HTTP
                                   |
ports       OrbitStore (records)   BlobStore (bytes)   Clock, Ids
                                   |
adapters    SQLite (node:sqlite)   memory   IndexedDB   yours
```

A request enters through a transport, which works out who is asking (an `Actor`) and calls the
core, directly or through the command language. The core checks the rules (a card's epic is on its
board, the AI Ready lane keeps its name, a hidden comment never reaches an agent) and reads and
writes through the ports. An adapter turns those calls into its database's operations. Errors come
back as `OrbitError`s, which each transport turns into its own form: an HTTP status, an MCP tool
error, a CLI exit code.

The rule that keeps the shape: the core imports nothing from Node, a database or a transport. An
ESLint rule (`coreBoundary` in `eslint.config.mjs`) refuses `node:*`, the adapters, `src/node/`
and every transport (HTTP, the client, the commands, MCP, the CLI) in every file under `src/core/`,
so the same core can run on a server, in a CLI, and in a browser tab.

## The records

`src/core/model.ts` types every record Orbit keeps: boards, lanes (`State`), cards (`Ticket`),
labels, comments, relations, journal entries, review verdicts, images (`Attachment`) and events.
Field names are the ones the JSON API, the export format and the database use (snake_case), so one
name means one field everywhere and nothing maps between layers. Flags are `0 | 1` and JSON
columns stay text, because answers and exports carry them that way. The code says ticket and state
where the screens say card and lane.

### Lanes and board templates

`src/core/states.ts` makes, renames, reorders and deletes lanes. `createState` takes a place: `before`
or `after`, a lane's id or name, and the lanes' positions are made 0 to n-1 in the same write, one
history line (a lane made with no place goes last). `reorderStates` takes every lane's id in the new
order, hidden AI Ready included. `deleteState` refuses a lane with cards, the last lane, and, while AI
is on, AI Ready, In Progress and Review (`agent_lane_needed`), because `take`, `finish` and `ask` need
them. A board's default lane (where new cards land) is a flag on the lane, and deleting the default
passes it to the first lane.

`src/core/templates.ts` holds the board templates as data, so the app, the CLI and a host's sign-up
share one list: `standard` (Backlog to Cancelled with the agents' lanes, AI on), `todo-done` (To do,
the default lane, and Done, AI off) and `empty` (one lane, `New lane`, for its person to rename, AI off).
Each template names its lanes with their roles, its default lane and whether AI starts on.
`boards.create` takes `template` (an id; Standard when absent) or, as before, `states` as `[name, role]`
pairs with an optional third `true` for the default lane (the first lane otherwise); both together are
refused (`invalid_board_template`), and `ai_enabled` still overrides the template. The default lane
comes from the template, never from a lane's name. Turning AI on adds the agents' lanes
(`ensureAgentLanes`): AI Ready after Todo (or after the default lane), In Progress and Review before
the Done lane.

## The storage port

`src/store/types.ts` is everything the core asks of storage:

```ts
interface OrbitStore {
  readonly boards: BoardDirectory;          // list, get, bySlug, latest, create, touch, remove
  board(id: Id): Promise<BoardStore>;       // one board's data
  locate(kind: "state" | "ticket" | "entry" | "relation", id: Id, hint?: Id): Promise<RegisteredBoard | null>;
  relationsInto(boardId: Id): Promise<{ board_id: Id; relation: CrossBoardRelation }[]>;
  readonly settings: Settings;
  readonly backups: Backups | null;         // null where the adapter can't make copies
  close(): Promise<void>;
}

interface BoardStore {
  readonly id: Id;
  read<T>(body: (r: BoardReader) => Promise<T>): Promise<T>;
  write<T>(body: (w: BoardWriter) => Promise<T>): Promise<T>;
  watch(listener: (change: BoardChange) => void): () => void;
}
```

A `BoardReader` has one namespace per kind of record (`r.tickets.list({ archived: false })`,
`r.comments.countByTicket()`, `r.events.after(id, 200)`...). A `BoardWriter` is a reader that can
also change them (`w.tickets.create(...)`, `w.events.append(...)`). Records go in and come out as
plain data; reads that serve a whole board (a board's cards, every label link, comment counts) return
arrays, so a board's snapshot is one `read()` and never a query per card.

### What the port promises

The hard parts of storage are races, and the port owns them, so no adapter can get them wrong
quietly. Each promise below is a case in the conformance suite.

- **A write is all or nothing.** `write(body)` runs `body` as one change. If it throws, nothing it did
  remains: no record, no card number used, no event, no index entry, and the same error is rethrown.
- **Writes to a board run one at a time,** across every store over the same data, in this process
  or another. So a body can read, decide and write without anything changing under it.
- **Card numbers are assigned inside the write.** `w.tickets.create()` numbers a card one past the
  highest number on the board. Twenty cards made at once, through two stores, get twenty different
  numbers. Numbering is the adapter's job because the adapter is where the transaction is.
- **A read sees only committed data, as one state.** A read never sees an open write's changes,
  and a write that commits while a read runs shows in full or not at all.
- **Watchers hear every committed change, from anywhere.** `watch()` delivers each event a write
  commits, once, in order, to every store over the same data: another process, another tab. It
  never delivers an event of a write that failed.
- **The board's own rules of storage are typed refusals.** A repeated id is `duplicate_id`; a lane
  or label named like another is `state_name_taken` or `label_name_taken`; a record naming a card,
  lane or label the board doesn't have is `invalid_reference`. A database's own message never
  reaches an answer.
- **Nothing in storage makes an id or reads a clock.** The core gives every id and time, so the
  same calls make the same records on any adapter.

Two rules for callers: never call `read()` or `write()` of the same board inside a body (use the `r`
or `w` you were given), and never keep `w` past its write (it refuses every call with
`write_closed`).

### Search

The core builds each card's search document (title, description, type, plan and summary, and the
comments agents may read) and hands it to `w.search.index()`. Text that must never be found, a
comment hidden from agents, is never given to the index, so no adapter can leak it. A query's words
are its runs of ASCII letters, digits and `_` (`src/store/search-words.ts`), and a document's words
are its runs of
letters, digits and `_`, so `snake_case` is one word. A query matches open cards whose documents
have, for every word of the query, a word starting with it; a query with no words matches its text
literally, so `%` and `_` are never wildcards. Adapters rank as they like.

Search across boards (`src/core/search-all.ts`, `searchAll(query)` on the client,
`GET /api/search/all?q=&current=&per_board=&limit=`) is for people. It refuses an agent first, before
anything is read, with `all_boards_search_for_people_only` (403): until a board can be hidden from
agents, a search across boards would hand them boards they must not read. Each board is searched with
its own index, four at a time, because scores from separate indexes don't compare. The answer is
grouped by board, the board in view (`current`) first and the rest by their newest hit. Each group
has the board's id, slug and name, its hits (at most `per_board`, 5 by default, and `limit` hits in
all, 50 by default) in the board's own order, and `more`, how many more cards on that board match
(`more_capped` when the board's own search stopped counting at 50). A hit has the card's id, number,
title, lane name and role, type, priority, a snippet, `updated_at` and a `link`
(`orbit:card/<slug>/<number>`); the answer says `app: "orbit"`. A card number as the query finds
that card on the board in view only. A board whose store fails to open is left out and named in
`skipped` with an error code, never a path, and the others still answer.

### Bytes

Images and markdown artifacts are bytes, kept apart from records in a `BlobStore` (`put`, `get`,
`size`, `remove`, `removeBoard`), by board and relative path. The core writes bytes before the record
that names them and removes them after the record is gone, so a failure can leave an unused file,
never a card whose image has no bytes. Paths are checked the same way everywhere
(`src/store/blob-path.ts`). The SQLite adapter's blob store keeps files beside each `board.db`, each
written under a temporary name and renamed into place.

### Cross-board relations

A card can be blocked by a card on another board of the same Orbit. The relation lives on the
blocked card's board (`CrossBoardRelation`: its card, the other board and the other card) and
nothing changes on the other board. Whether it still blocks is read from the other card when asked
(is it done? archived? gone?), so nothing has to clean it up when that card is done: two boards are
two databases, and nothing could update both at once. `OrbitStore.relationsInto(boardId)` finds the
relations pointing at a board, for "this card blocks a card elsewhere".

`src/core/cross-board.ts` makes, reads and removes them. A link is made on the waiting card's board
(`blocks` said from the other side is stored the other way round); a blocker already done, a
second identical link and two cards of one board are refused. What still blocks a card is read once
per other board for a whole answer (`crossBlockers`, never once per card): the other card blocks
until it is in a closed lane, archived or gone, its board included, and an epic blocks through its
open sub-cards, as on one board. The answers carry it as `waiting_on` (the bootstrap, the context
pack, `/blockers`) and `cross_board` (`/relations`); the command language as `board#n` in `view`,
`card` and `take`. A board's live stream says nothing about other boards, so a card that waits shows
the other card's change the next time its board is read.

A board's export carries the board's own links (`cross_board_relations`). They name other boards by
id, so they mean something only in the same Orbit. Other boards' links to its cards live on those
boards, so the export doesn't carry them and no import writes them: a replace leaves them as they
are, and they show again once their card comes back. Replacing a board from its own export brings
back each of its links whose card comes back. An import anywhere else keeps a link only when the
other card exists in this Orbit; the import's result counts what it dropped
(`cross_board_links_dropped`). `relationsInto` skips a board it can't read (its file is gone), as the
reads of other boards do, so one such board never stops another board's card from opening.

### Moving a card to another board

`src/core/move.ts` moves a card, with what belongs to it (an epic with its sub-cards), to another
board of the same Orbit: `moveTicket`, behind `client.tickets.move`, `POST /api/tickets/:id/move`
and `move #12 --to <board> [lane]`; `movePlan` says which lane it would take. Two boards are two
stores, so the target is written first:
bytes (checked by SHA-256), then one write with the cards, their comments, labels, verdicts,
images' records, relations and history (each old event kept as a `moved_history` event, and a
`ticket_moved_in`). Only then does the source's one write turn each card into its forward, and
the source's copied bytes go after it. A failure in between leaves a copy; the move's id (given,
or found from the copy's `ticket_moved_in`) lets a retry bring that copy up to date rather than make
another. A source card that changed during the move is read and copied again.

The forward is the card's own row, its id and number kept, archived and emptied, its description
saying where it went: no stored field changes, and an older Orbit reads it as an archived card. It
is recognised by its `ticket_moved_out` event (`forwardOf` in `src/core/tickets.ts`). `ticketOn`,
which every write to a card goes through, refuses a forward with `ticket_moved` and the new
reference. Reads follow it (`src/core/forwards.ts`, apart so reads don't load the move, which the
client loads when first used): the in-process client's reads by id (`followForward`), the command
language's `card`, the archive (`moved_to`), and cross-board links from other boards
(`readBoards` in `src/core/cross-board.ts` reads the boards a forward names). The move writes only
the two boards it is about.

### A board's links

A board keeps a short list of links for the people who use it (the quick menu's Related Links):
`Board.links`, an array of `{ id, name, url }` in their order, or `null` while it was never changed,
which the app shows as its default list. A new board, Trello's, the first board and the browser
edition's sample board start at `null`. `src/core/links.ts` says what a list may hold: at most 24
links, each a name of 1 to 60 characters and an `http:` or `https:` address of at most 2,000
(trimmed, parsed by `new URL()`, kept as typed), with an id of 1 to 64 of `[A-Za-z0-9_-]`, unique in
the list. It loads only when a list is checked, so the board's first paint never pays for it.

- **Who changes them:** a person, through `boards.update(board, { links })` (`PATCH
  /api/boards/:id`), which replaces the whole list; `links: null` puts the board back to never
  changed. A link without a usable id gets a new one. Anything wrong is refused whole with
  `invalid_board_links` (400), its message naming the link's position and its fault. An agent is
  refused first, before the list is read, with `board_links_person_only` (403), whatever the
  transport, the in-process client included: the links open in people's browsers from their own
  menu, so an agent that read hostile text must not be able to plant one. The change is recorded as
  `board_updated` with `links` among its fields, so other pages hear it on the live stream.
- **Where they are kept:** memory and IndexedDB keep them on the board's record; a record stored
  before boards had links reads as `null`. SQLite keeps them as one JSON value in the board file's
  own `meta` table, under the key `links` (no row while they were never changed), written in the
  same transaction as the rest of the board's change; a value that isn't a JSON list reads as `null`
  and is left where it is, and a read keeps only the links that still pass every check. The `board`
  table, `BOARD_SCHEMA` and `SCHEMA_VERSION` didn't change, on purpose: an older Orbit still opens
  the folder, never touches that row (its replace clears tables, not `meta`; its rename rewrites
  the `board` row alone), and simply doesn't show the links. No version moved in IndexedDB either,
  and an older browser edition's change of a board's settings keeps the field, since its writer
  copies the record whole; its replace of a board from a file builds the record afresh and drops
  them there (the board reads as never changed). A column can take them in the next change of schema.
- **What carries them:** a board's export writes `board.links`. An import as a new board (a
  duplicate is the import of a board's own export) or keeping the board's id takes them cleaned
  leniently: a bad link is dropped and the rest kept, never a reason to refuse the file, and a file
  without the key gives `null`. A replace takes the file's links when it has the key and keeps the
  board's own when it hasn't, since an older Orbit's export says nothing about them. SQLite's daily,
  pre-delete and pre-replace copies are copies of the board's file, so they carry the links.
- **Who reads them:** a person's reads of a board (the bootstrap's board, a board's update answer,
  its export). The board as agents are given it without `project_notes` (`agentBoard`, the board's
  context and manual) is given without `links` too, and no answer of the command language names
  them.

## Writing an adapter

An adapter is a function that returns an `OrbitStore`, and usually a `BlobStore`. The memory adapter
(`src/adapters/memory/`, about 900 lines) is the reference: read it first. Export a function that
opens the store, as `openSqliteStore({ dataDir })` and `createMemoryStore()` do.

1. **Hold a board's records** however your database likes. One database per board (SQLite) and one
   table set for every board (Postgres) both work: the port never says how boards are stored.
2. **Make `write()` a transaction,** and serialise writes to a board across every process that
   opens the same data. Give the body a writer whose reads see its own changes.
3. **Make `read()` a snapshot** of committed data: a read transaction, a snapshot, or a lock that
   writers wait for.
4. **Deliver events after commit** to every store over the same data, by whatever the database
   offers: SQLite's `PRAGMA data_version`, a BroadcastChannel between tabs, Postgres `LISTEN`.
5. **Check what the port names** (repeated ids, names, references) and throw `OrbitError`s with its
   codes. Wrap a driver's own error as `storage_failed`, `storage_busy` or `storage_full`, with the
   original as its `cause`.
6. **Prove it** with the conformance suite.

### The conformance suite

`src/store/conformance.ts` is the behaviour every adapter must show, written once with no test
framework: 43 cases for `OrbitStore` (`storeConformanceCases`), 3 for `BlobStore`
(`blobConformanceCases`). Each case
gets a fresh harness whose `open()` gives a store over the harness's data; calling `open()` again gives
a second store over the same data, the way a second process would see it. That is how the cases
prove that writes are serialised and heard everywhere.

Register the cases with any runner that has `describe` and `it`:

```ts
import { describe, it } from "vitest";
import { registerBlobConformance, registerStoreConformance } from "@starlove/orbit/store/conformance";

// registerStoreConformance(api: TestApi, label: string, factory: StoreHarnessFactory, options?: { skip?: string[] })
// StoreHarness: { open(): Promise<OrbitStore>; dispose?(): Promise<void> }

registerStoreConformance({ describe, it }, "postgres", async () => {
  const schema = await makeScratchSchema();
  return {
    open: () => openPostgresStore({ schema }),
    dispose: () => dropSchema(schema)
  };
});
registerBlobConformance({ describe, it }, "s3", () => openS3BlobStore({ bucket: scratchBucket() }));
```

`runStoreConformance(factory, { skip?, only? })` runs the same cases without a framework and
resolves to a result per case (`ConformanceResult`), for a plain page in a browser or a script.
`test/store/memory.test.ts`, `test/store/sqlite.test.ts` and `test/store/indexeddb.test.ts` (over
`fake-indexeddb`) are the registrations in this repository, and `e2e/store-conformance.spec.mjs`
runs the suite on IndexedDB in real Chromium and WebKit through `runStoreConformance` on a plain
page (Web Locks need a secure context, so the page is served on localhost).

The suite's own strength is checked by mutants: `test/store/mutants-memory.test.ts`,
`mutants-sqlite.test.ts` and `mutants-indexeddb.test.ts` each hold mistakes an adapter could make
(a write lock let go early, a number counted instead of computed, `%` treated as a wildcard), and
each mistake, edited into a copy of the adapter under `.tmp/mutants/`, must be caught by the case
named beside it (`test/store/mutants.ts` is the harness). Writing an adapter of your own, the same
shape works: copy the memory suite's list, point it at your files.

### Testing what happens when storage fails

`test/helpers/faulty-store.ts` wraps any store so a chosen call fails with a chosen error
(`faultyStore(store, faults)`; a fault names the call by its path in the port, or by a test, and may
skip `after` calls and fail `times` of them). The wrapper records every call in `calls`:

```ts
const store = faultyStore(createMemoryStore(), [
  { at: "events.append", error: () => new OrbitError("storage_full") }
]);
```

Every conformance case passes through it unchanged (`test/helpers/faulty-store.test.ts`), so a test
that uses it tests the core, not the wrapper.

### Adapter notes

- **SQLite (`node:sqlite`, `src/adapters/sqlite/`).** `openSqliteStore({ dataDir, busyTimeoutMs?,
  backupRetention?, now?, soleWriter? })` resolves to a `SqliteStore`: the store, with `backups` and, as its
  `blobs`, the blob store of the same folder. The schema is one file, `schema.ts`, to be
  read top to bottom: `registry.db` lists the boards and holds the settings, and each board's
  records are in `boards/<folder>/board.db` (the folder named once, by the slug the board was made
  with), its images and markdown beside it. Every file carries an `application_id` and a
  `user_version`. A folder whose files lack them (Orbit 1.x, and the JavaScript 2.0 before this
  build: the same tables, no version) is refused with `data_needs_migration` before anything in it
  is opened, so its bytes stay as they were until a migration brings it over (below). A file of a
  newer schema is refused with `data_from_newer_orbit`. A board file's `meta` table holds the
  search index's version and the board's links ("A board's links", above).
  - **Writes:** one writer connection per board behind an async queue, and `BEGIN IMMEDIATE`
    between processes. `node:sqlite` is synchronous, so SQLite's busy handler would sleep on the
    server's only thread: `busy_timeout` is 0, and a lock held elsewhere is retried on a timer (1 ms,
    doubling to 50 ms) until a deadline (5 s), then refused with `storage_busy`. The schema's
    constraints make the port's checks (names and numbers unique on a board, foreign keys), and
    their failures map to the port's codes; a database's own message never leaves the adapter.
  - **Reads:** a small pool of read connections per board (WAL), each read one `BEGIN` to `COMMIT`,
    opened when needed and closed after 30 seconds idle. Each statement is prepared once per
    connection.
  - **`watch()`:** a store's own writes reach its watchers as each commits. Other processes' writes
    are found by polling `PRAGMA data_version` every 100 ms, only on boards that have watchers, then
    reading the events appended since the last one heard (an `AUTOINCREMENT` sequence, so it never
    goes back). The server's live stream then hears what MCP and the CLI write. A host that is
    its folder's only writer (one process serving many people's folders) opens the store with
    `soleWriter: true`: no poll and no connection kept for it, since its own commits are all
    there is to hear.
  - **Search:** FTS5 with the `unicode61` tokenizer (`_` a token character, accents folded), each
    query word a prefix and every word required; a query with no words is matched with
    `LIKE ... ESCAPE`. A document's rowid is its card's number. The index's shape has its own
    version in the file, and the index is rebuilt from its own documents only when that changes,
    never at start.
  - **Backups:** `VACUUM INTO` under `backups/`, written under a temporary name and renamed, the
    newest 30 kept. A board's copy has a `.files/` folder beside its database with the board's
    `attachments/` and `artifacts/`, hard-linked (copied where a link is refused; blob writes rename
    over a name and removes unlink, so a link keeps the bytes it saw). The copy holds SQLite's write
    lock (`BEGIN IMMEDIATE` on a second connection, so other processes wait too) while it copies the
    database and takes the last links: the core writes bytes before their record and removes them
    after it, so a record in the copy always has its bytes there.
  - **A board removed by another process** is noticed by its file's device and inode before the next
    read or write: `board_not_found`.
- **IndexedDB (`src/adapters/indexeddb/`).** `openIndexedDbStore({ name?, indexedDB?, locks?,
  channel? })` resolves to an `IndexedDbStore`: the store, with the blob store of the same database
  as its `blobs`. Every tab of an origin opens the same database (default name `orbit`), so tabs are
  what processes are to SQLite. The database (`database.ts`) has five object stores: `boards` (the
  list, each with its place in the order boards were made), `settings`, `heads` (per board, its
  revision and its last sequence number), `rows` (every record of every board, keyed
  `[board, table, key]`, with a sequence number that keeps the order records were written in) and
  `blobs` (`[board, path]`).
  - **Writes:** an IndexedDB transaction commits by itself once its code waits for anything that
    isn't IndexedDB, so a write can't be one. A write takes the board's exclusive lock (`locks`: Web
    Locks by default, which hold across tabs; `createLocalLocks()` holds within one page, for tests),
    loads the board, runs the body against a copy in memory with the memory adapter's writer (so its
    reads see its own changes and every check the port names is the memory adapter's), then
    compares the copy with what it loaded and commits the rows that changed, the board's new
    revision and its listing in one readwrite transaction. A body that throws commits nothing. Card
    numbers are given under the lock. The commit checks the revision it started from, so a page
    whose locks don't reach other tabs fails a write (`storage_busy`) rather than losing one.
  - **Reads:** one readonly transaction loads the board, which is one committed state, and the body
    runs against it, so a read never waits for a write (no lock). A tab keeps the board it loaded
    last and reuses it while the board's revision is unchanged: a read then costs one small
    transaction.
  - **`watch()`:** a tab's own commits reach its watchers as each commits. Other tabs hear of a
    commit through a BroadcastChannel (`channel`; `null` for none), read the board again and deliver
    the events past the last one heard, by sequence number: once each, in order, never a failed
    write's.
  - **Search** filters the board's documents in memory, as the memory adapter does, and lists hits
    by card number: a board's documents are few.
  - **Backups:** none (`backups` is null); a board's export is the copy.
  - A database of a newer schema is refused with `data_from_newer_orbit`. The old browser edition's
    database (`starscape-orbit-preview`, its own schema) is never opened.
- **Memory.** Several stores can share one `MemoryData`, as processes share a folder. Every call
  yields once, so the conformance cases see the interleavings a real database's I/O causes.

## Bringing old data over

Orbit 1.x and the JavaScript 2.0 kept the same tables without a version, in a folder v2 refuses
(by default `~/.orbit`). v2's own default is `~/.starscape/orbit`: each Starscape product keeps its
data in `~/.starscape/<product>`, made for its user alone (0700), so the Suite can find them side by
side. `orbit migrate [<old folder or exports...>] [--to <folder>]` (`src/node/migrate.ts`; with no
source named, `~/.orbit`) brings their boards into this Orbit's data folder or the one `--to` names,
and never writes the old one. While the default folder holds no boards and `~/.orbit/registry.db`
exists (only its presence is checked), `orbit run`, the app's welcome and an agent's "No boards
yet" say how to bring them (`src/node/data-folder.ts`; the agent's line names no path):

1. **Read from copies, inside the source only.** The old registry and each board's file, with their
   journal files, are copied to a temporary folder and opened there, so even SQLite's own files
   beside the old ones stay as they were. A folder may come from someone else, so nothing it says
   picks a path: copies are named by their place in the registry (`boards/<n>/board.db`), a board's
   file is looked for under `boards/<slug>/` only when its slug is one, a registry's `db_path` is
   read only when its real path is inside the folder, and everything read is `lstat`ed first: a
   symlink or anything but a regular file is refused and counted in the report (`refused_files`).
   Each board's tables become an export's shape; its images' bytes and its markdown files come
   along. An export (1.x's, 2.0's, or the old browser preview's own shape) is read the same way. A
   slug that isn't one (a path, a line break) is made one, and the report says so.
2. **Links made relative.** A card's plan or work summary link that is a full path into the old
   board's artifacts keeps its part inside them; one into 1.x's dispatch runs brings that file;
   anything else is left empty, with a line in the report naming the card.
3. **Written as they were.** `importKeepingBoard` (`src/core/snapshots.ts`) writes each board with
   its own id, slug and every record's id, through the same record writer an import uses, and adds
   no event of its own; its images are sniffed as an import's are (an SVG is kept as a download
   only, counted in `images_kept_as_downloads`). The new folder is built beside its name and moved
   into place at the end; a target that someone filled meanwhile is refused, never removed. A target
   that is already Orbit's folder with no board yet (an upgrader ran `orbit run` first) is written
   in place through the store, which a running Orbit shares, and the boards this run made are
   removed again if one fails.
4. **Checked against the source.** Each board is read back through `exportBoard` and compared per
   kind of record: the count, the ids, and a hash of the fields v2 keeps; then its images' and
   markdown files' bytes. The report lists what matched and anything that didn't come.
5. **Once.** A second run finds every board in the folder and changes nothing; the old folder, a
   folder inside or around it (compared by real path, so a link can't hide it), or one holding
   other boards, is refused.

The browser edition does the same for the old preview's database (`starscape-orbit-preview`, the
origin's IndexedDB) once per origin, before it makes its welcome board (`src/browser/old-preview.ts`):
read in one read-only transaction at the version it has, and brought only when a person changed it.

## The site and its Worker

orbit.starscape.app is `node build.mjs --edition=site` (`dist/site`): the landing (`index.html`) at
`/`, the browser edition (`dist/preview`) at `/app/`, `/llms.txt` and the agent guide at
`/guide.md`. It is served by a Cloudflare Worker with static assets only (`wrangler.jsonc`: the
Worker `orbit`, the custom domain, no `workers.dev`, trailing slashes added). Headers and redirects
have one source, `vercel.json`: `scripts/cloudflare-assets.mjs` writes the Worker's `_headers` and
`_redirects` from it into `dist/site` (`npm run build:cloudflare`). `npm run deploy:cloudflare`
builds and deploys (the project's owner runs it, at a release); `npx wrangler deploy --dry-run`
checks the bundle without deploying. Every path gets `nosniff`, `X-Frame-Options: DENY` and
`frame-ancestors 'none'`; `/app/` gets the app page's script policy, written in `vercel.json` as
`{page-policy:/app/index.html}` and filled in from the built page. Cloudflare joins a header two
matching rules set where Vercel took the last, so the translator refuses that, except for a
Content-Security-Policy whose broader rule's directives all appear, the same, in the narrower one
(a browser enforces every policy of a joined header, so the pair means the narrower one).
`headersFor()` applies `_headers` as Cloudflare does; the e2e site server and `serve-site.mjs`
answer with it.

## What a browser is told: headers, names and attachments

Orbit's API has no accounts and trusts its own pages, so what a browser may do with its answers is
part of the design, in four places.

- **The request guard** (`isCrossSiteRequest`, the HTTP app's first middleware): a browser request
  from another site is refused with 403 before any route runs; programs send neither header and
  pass. See "The HTTP app".
- **The names Orbit answers to** (`src/node/host-check.ts`, installed only by `orbit run` in
  `src/node/serve.ts`). After a DNS rebind a hostile page's requests carry its own name in `Host` and
  a matching `Origin`, which the guard can't tell from Orbit's page. So `orbit run` answers only when
  `Host`, and `X-Forwarded-Host` when present, is an IP address (v4 or v6), `localhost` or
  `*.localhost`, a tailnet name (`*.ts.net`), the name `HOST` binds to, or a name in
  `ORBIT_ALLOWED_HOSTS` (comma-separated; a reverse proxy's own domain goes there). Anything else
  gets 421 and one plain line saying to add the name. ss-intake (`127.0.0.1`), agents on the tailnet
  name and a container's healthcheck on its own address need nothing. A host that mounts
  `createOrbitApp` itself brings its own check; the browser edition's in-page app has no `Host`.
- **Every response's headers.** `orbit run` adds `X-Content-Type-Options: nosniff` and
  `Referrer-Policy: same-origin` to every response. The page (and its scripts and styles) carries
  `X-Frame-Options: DENY` and a script policy, one text for both editions in
  `scripts/page-policy.mjs`: `default-src 'self'`, `script-src 'self'` plus the sha256 of each of
  `index.html`'s two inline scripts (computed when the page is built: `build.mjs` writes
  `dist/<edition>/csp.txt`, which `src/node/assets.ts` sends), `style-src 'self' 'unsafe-inline'`,
  `img-src 'self' blob: data:`, `font-src`, `connect-src` and `form-action 'self'`, `object-src` and
  `base-uri 'none'`, `frame-ancestors 'none'`. A `blob:` document the page opens inherits it (checked
  in Chromium and WebKit, `e2e/security.spec.mjs`), but only then: a `blob:` address pasted into a
  tab the page didn't open runs under no policy. So the real defence is that no blob the app makes
  is a page: `objectUrl` (`src/client/object-url.ts`) keeps a type only for an image Orbit shows and
  makes anything else `application/octet-stream`, and the app's other blobs are JSON and ZIP
  downloads. The same spec opens the browser edition's blob of a stranger's SVG in such a tab. zod runs jitless, since its probe for compiled
  parsers calls `new Function`. The site's Worker sends the same (see "The site and its Worker").
- **Attachments.** An attachment is whatever a person or an import put on a card, so it is never a
  page of Orbit's origin. New images are PNG, JPEG, GIF, WebP and AVIF only
  (`src/core/image-types.ts`): an upload of anything else, SVG included, is refused with
  `unsupported_attachment_type`, and its bytes must be the type it says. An import's or a
  migration's images are sniffed the same way (`storedImageType` in `src/core/files.ts`): a raster
  type is stored as its bytes say, anything else (an SVG, unknown bytes, bytes that aren't what they
  claim) is kept as `application/octet-stream`, a download only (`download_only` in its view), and
  the import counts them (`images_kept_as_downloads`). A file stored as SVG by an older build is
  treated the same way. The content route sends every attachment with `nosniff` and
  `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` (an `<img>`
  ignores both, so images still show), and a download with `Content-Disposition: attachment`. In
  the browser, an object URL keeps its type only for an image type Orbit shows; anything else
  becomes an `application/octet-stream` blob (`src/client/object-url.ts`), which a browser downloads
  and never renders, and the app offers it as a file with `download`, never drawn.

Rendered markdown can't take the app down either: quotes nest 32 deep at most (the rest is plain
text), a card's description renders inside an error boundary (`web/src/ui/ErrorBoundary.tsx`), and
the workspace's root has one of its own with a Reload button.

## Errors

`src/core/errors.ts` has `OrbitError`: a `code` and a `kind`. `ERROR_CODES` lists all 119 codes
with their kinds: the ones Orbit's answers use (`invalid_state`, `board_not_found`,
`invalid_relation_type`, `attachment_type_mismatch`, `ticket_moved`...), the 11 the storage port adds
(`duplicate_id`, `ticket_number_taken`, `state_name_taken`, `label_name_taken`,
`invalid_reference`, `invalid_blob_path`, `blob_exists`, `write_closed`, `storage_busy`,
`storage_full`, `storage_failed`), and 2 for data folders a store won't open
(`data_needs_migration`, `data_from_newer_orbit`). The kinds and their HTTP statuses:

| Kind | HTTP | For example |
| --- | ---: | --- |
| `invalid` | 400 | `invalid_state`, `missing_title` |
| `unauthorized` | 401 | `unauthorized` (a host's `resolveActor` found no one) |
| `forbidden` | 403 | `cross_site_request`, `all_boards_search_for_people_only`, `board_links_person_only`, `host_refused` (a host's own rule, such as an allowance used up) |
| `not_found` | 404 | `ticket_not_found`, `board_not_found` |
| `method_not_allowed` | 405 | `method_not_allowed` (HTTP only) |
| `conflict` | 409 | `board_slug_taken`, `state_has_tickets` |
| `too_large` | 413 | `attachment_too_large` |
| `unsupported_type` | 415 | `unsupported_attachment_type` |
| `not_supported` | 501 | `folder_picker_unavailable` |
| `unavailable` | 503 | `storage_busy` |
| `internal` | 500 | `storage_failed` |

`test/core/errors.test.ts` checks every error answer the contract fixtures record against the
table, so a code's status can't move unnoticed. `message` is the code unless a clearer sentence was
given, which is what the command language and MCP show. `host_refused` is for a host that wraps
Orbit's store or blobs with a rule of its own (hosting's board and file allowances): its message is
the host's sentence and says the way out, so every transport shows it as it is, the command
language and MCP included. Anything thrown that isn't an `OrbitError`
is a fault: HTTP answers 500 `internal_error`, and no answer carries a database's own message. A
lane named like another answers 409 `state_name_taken`; a write while another process holds the
board's lock answers 503 `storage_busy` after its deadline.

## Performance: what the port lets an adapter do

The port is shaped so the SQLite adapter answers Orbit's hot paths in a few statements, the same
number for 11 cards or 200. `scripts/bench/statement-counts.mjs` counts what a running server
executes per answer, for any build whose server runs `node:sqlite`; the JavaScript 2.0 preview
that came before this build is the comparison.

| Answer | Board | 2.0 preview | This build |
| --- | --- | ---: | ---: |
| `GET /api/bootstrap` | harbor: 11 cards, every kind of record | 13 | 9 |
| | 200 cards, 40 in epics, 10 blockers | 51 | 9 |
| `view` (`POST /api/cmd`) | harbor | 16 | 10 |
| | 200 cards, 40 in epics, 10 blockers | 249 | 10 |
| Create a card with a new label (`POST /api/tickets`) | either | 16 | 8 |
| Create a card (`new`, `POST /api/cmd`) | either | 13 | 6 |

`scripts/bench/statement-counts.mjs` counts them for any build that runs `node:sqlite` in its server
(`scripts/bench/README.md`). Both columns count executions of prepared
statements; none of this build's sequences runs a statement per card. Two things sit outside them:

- **Reads gain a transaction.** A read through the port is one state, so the adapter wraps it in
  `BEGIN` and `COMMIT` (two `exec` calls, no I/O in WAL mode).
- **A board's first use in a process** opens its files, reads its index's version (one statement)
  and prepares its statements. Opening a store over a folder and answering a 1,000-card board's
  first bootstrap runs the same 11 statements as for a 200-card board: nothing at start grows with
  the cards (`scripts/bench/port-statements.mjs` runs the port's sequences on the adapter alone).

The port calls, in order:

- **Bootstrap:** `boards.list()`, `boards.touch()`; then one read: `r.board.get()`,
  `r.states.list()`, `r.tickets.list({ archived: false })`, `r.labels.list()`,
  `r.ticketLabels.list()`, `r.comments.countByTicket()`, `r.entries.list()`; and
  `r.tickets.list({ ids })` for epics that are archived, only when there are some. Sub-card counts
  come from the open cards already read.
- **View:** `boards.bySlug()`; then one read: `r.board.get()`, `r.states.list()`,
  `r.tickets.list({ archived: false })`, `r.labels.list()`, `r.ticketLabels.list()`,
  `r.comments.countByTicket({ forAgents: true, exceptBody })`, `r.relations.list()`,
  `r.entries.list()`, `r.events.latest(inProgress, workTypes)`; and `r.tickets.list({ ids })` for
  blockers that are archived, only when there are some.
- **Create with a new label:** `boards.bySlug()`; then one write: `w.states.list()`,
  `w.tickets.create()` (one statement: SQLite numbers the card inside its insert),
  `w.labels.list()`, `w.labels.insert()`, `w.ticketLabels.add()`, `w.events.append()`,
  `w.search.index()`. The answer is built from what the write already has.
- **`new`:** the same without the label, then `boards.touch()`.

Where the savings come from:

- **The preview's `view` ran one blocker query per open card and one holder query per card in
  progress** (144 and 29 of the 184 on 200 plain cards). Through the port it reads the board's
  relations once and the newest work event of every card in progress once, and works out blockers
  and holders in memory.
- **Its bootstrap looked up each sub-card's epic one at a time** (40 of the 51). The epics are
  among the open cards already read; archived ones cost one read for all of them.
- **Its create asked for the default lane, checked the lane, looked up the label, read the label
  and the card back, and read the card's comments for the index, each with its own statement.**
  Through the port it reads the lanes and labels once each, `w.tickets.create()` returns the card,
  and a new card has no comments to read.

## Integration seams

Orbit runs alone (`orbit run`, `orbit mcp`, the CLI, the browser edition) and inside other things:
Starscape's hosting, the Suite beside Nebula, whatever comes after. These are its public seams.
Nothing Suite-specific is built.

### The package's exports

One package, `@starlove/orbit`, with subpath exports (`package.json`, `exports`, each with types):

| Import | What it gives | Runs in |
| --- | --- | --- |
| `@starlove/orbit` | `createOrbit`, `Orbit`, `OrbitOptions`, `OrbitClient` and its `HostServices`, `VersionInfo`, `ImageUrl`, `StreamState`, `ChangesOptions`, the records and `BoardChange`, `OrbitError`, `isOrbitError`, the actor helpers (`localOwnerActor`, `localAgentActor`, `namedAgentActor`) | anywhere |
| `@starlove/orbit/store` | the port's types (`OrbitStore`, `BoardStore`, `BlobStore`...) | anywhere |
| `@starlove/orbit/store/conformance` | `registerStoreConformance`, `registerBlobConformance`, `runStoreConformance`, the cases | anywhere |
| `@starlove/orbit/store/memory` | `createMemoryStore`, `createMemoryBlobStore`, `MemoryData` | anywhere |
| `@starlove/orbit/store/sqlite` | `openSqliteStore`, `createSqliteBlobStore`, `SqliteStore` | Node 22.16+ or 24 (SQLite with FTS5) |
| `@starlove/orbit/store/indexeddb` | `openIndexedDbStore`, `IndexedDbStore`, `createIndexedDbBlobStore`, `createLocalLocks`, `webLocks`, `Locks` | browsers |
| `@starlove/orbit/http` | `createOrbitApp`, `OrbitApp`, `OrbitAppOptions` | anywhere `fetch` runs |
| `@starlove/orbit/client` | `createHttpClient`, `HttpClientOptions` | anywhere `fetch` runs |

The `orbit` command is the package's bin.
`/store/sqlite` resolves only under the `node` condition, so a bundler never pulls `node:sqlite`
into a page. `scripts/pack-check.sh` installs the packed tarball and typechecks a consumer against
these exports with no Node types.

### The core as a library

```ts
// @starlove/orbit (src/orbit.ts)
export function createOrbit(options: OrbitOptions): Orbit;

export interface OrbitOptions {
  store: OrbitStore;
  blobs: BlobStore;
  clock?: Clock; // default: the system clock
  ids?: Ids;     // default: crypto.randomUUID()
  /** Where this Orbit runs, for the person's own app (never shown to agents); empty for a host without files. */
  deployment?: Partial<Deployment>;
  /** Called after each change that went through, with its board (a host's automatic backups). */
  changed?: (boardId: Id) => void;
  /** What the computer Orbit runs on can do: the version check, self-update, a folder picker. None by default. */
  host?: HostServices;
}

export interface HostServices {
  version?: (options: { force: boolean }) => Promise<VersionInfo>;
  selfUpdate?: () => Record<string, unknown> | null;   // null: self-update is off
  pickFolder?: () => Promise<Record<string, unknown> & { unsupported?: boolean }>;
}

export interface Clock { now(): Timestamp }
export interface Ids { next(): Id }

export interface Orbit {
  /** Every use case, acting as `actor`, in this process: the in-process OrbitClient. */
  client(actor: Actor, session?: ClientSession): OrbitClient;
  /** The use cases' context for `actor`, for a host that calls the core directly. */
  context(actor: Actor): Ctx;
  /** One board's committed changes, from any process. */
  watch(boardId: Id, listener: (change: BoardChange) => void): () => void;
  readonly deployment: Deployment;
  readonly host: HostServices;
  close(): Promise<void>;
}

export interface ClientSession {
  transport?: "cli" | "mcp" | "http"; // how the command language words its hints
  shared?: boolean;                   // one client serving many callers (the HTTP app)
  board?: string | null;              // the board a command session starts on
  repo?: RepoSource | null;           // the caller's orbit.json
}
```

A host that runs Orbit on a computer wires it the way `src/node/local.ts` does: `openSqliteStore`,
then `createOrbit` over the store and its `blobs` (`orbit run` adds its `HostServices`). The
browser edition wires it the way `src/browser/in-page.ts` does: `openIndexedDbStore`, `createOrbit`
with a `version` that answers the build's own, `createOrbitApp`, and `createHttpClient` over the
app's `fetch` (below).

### One client, in-process or over HTTP

`OrbitClient` (`src/client/types.ts`) is one typed interface with two implementations:
`orbit.client(actor)` calls the core in the same process (`src/client/local.ts`: the CLI, `orbit
mcp` on a computer), and `createHttpClient()` (`src/client/http.ts`) calls an Orbit over `fetch`:
remote agents and `orbit mcp` in remote mode, and later the web app and the Suite once they move
onto it. The browser edition passes its in-page app's `fetch`, so the same client works with or
without a network.

```ts
// @starlove/orbit/client
export function createHttpClient(options: HttpClientOptions): OrbitClient;

export interface HttpClientOptions {
  baseUrl: string;
  fetch?: typeof fetch;               // default: globalThis.fetch
  headers?: Record<string, string>;   // x-orbit-agent-name, or a host's own auth
  board?: string | null;              // the board a command session starts on (ORBIT_BOARD)
  repo?: () => RepoChoice | null;     // the caller's orbit.json, sent with each command
  images?: "route" | "object";        // attachments.url(): the server's address, or an object URL
  reconnect?: { firstMs?: number; maxMs?: number; spread?: number }; // the live stream's backoff: 1 s doubling to 30 s, each wait spread at random (0.5: half to one and a half times)
  staleMs?: number;                   // reconnect after this long without a byte (75 s)
}
```

Its methods mirror the JSON API, one route to one method, and each answer is the route's answer
(the fixtures in `test/contract/` record them). A record named by id takes an optional `Hint`
(`{ board?, board_id? }`): the board to look in first. A part of the interface, as written in
`src/client/types.ts`:

```ts
export interface OrbitClient {
  health(): Promise<{ ok: true }>;
  version(options?: { refresh?: boolean }): Promise<VersionInfo>; // not_found where the host has no check
  update(): Promise<Record<string, unknown>>;                      // not_found where self-update is off
  bootstrap(options?: Hint): Promise<Bootstrap>;
  command(input: CommandInput): Promise<CommandReply>;
  boards: {
    list(): Promise<{ boards: BoardListing[] }>;
    create(input: NewBoardInput): Promise<Board>;
    // update, remove, context, archive, export, import
  };
  tickets: {
    create(input: NewTicketInput & Hint): Promise<TicketView>;
    read(id: Id, hint?: Hint): Promise<ReadTicket>;
    update(id: Id, patch: TicketUpdate, hint?: Hint): Promise<TicketView>;
    history(id: Id, hint?: Hint): Promise<HistoryEntry[]>;
    relations(id: Id, hint?: Hint): Promise<TicketRelations>;
    blockers(id: Id, hint?: Hint): Promise<TicketBlockers>;
    // lookup, archive, restore, remove, context, contextFull, dispatchPacket
  };
  attachments: {
    content(ticketId: Id, attachmentId: Id, hint?: Hint): Promise<{ bytes: Uint8Array; mime_type: string; download_only: boolean; original_name: string }>;
    url(ticketId: Id, attachmentId: Id, hint?: Hint): Promise<ImageUrl>; // { url, release() }
    // list, create, remove
  };
  search(board: Hint, query: SearchInput): Promise<SearchAnswer>;
  searchAll(query: SearchAllInput): Promise<SearchAllAnswer>; // every board, for people; agents are refused
  // sessions, states, comments, artifacts, verdicts, entries, relations, agent
  /** A board's committed changes: watch() in process, the event stream over HTTP (reconnecting by itself). */
  changes(board: Id, listener: (change: BoardChange) => void, options?: { onState?: (state: StreamState) => void; after?: string | null }): () => void;
}
```

Three things the web app needs beyond the routes' answers:

- **Images.** The app shows an image by address, and in the browser edition no server answers one.
  `attachments.url()` gives `{ url, release }`: over HTTP by default the content route's address
  (`release` does nothing); with `images: "object"` (the browser edition, or a server that needs
  headers an `<img>` can't send) and in process, an object URL of the bytes, which `release()`
  revokes. Call it when an image is shown and `release()` when it goes. An attachment Orbit won't
  show (`download_only`) comes as `application/octet-stream`, for a download link.
- **The live stream's state.** `changes()` over HTTP reports `connecting`, then `live`; `down` when
  the stream drops (or goes 75 s without a byte, heartbeats included), while it retries after about
  1 s, doubling to 30 s, each wait drawn at random around its delay so the tabs a restart drops
  come back spread out; `live` again once back. It resumes with `Last-Event-ID`, so the server
  replays what was missed (up to 200 events); `after` starts a stream that way. The web app's full
  edition lets its stream go once its tab has been hidden 5 minutes and, shown again, follows from
  the last change it heard and reads the board once. A board that is gone (404) ends it, `down`. In process it is
  `live` at once.
- **Version and update.** `version()` and `update()` answer from the host given to `createOrbit`
  (`HostServices`): `orbit run`'s check against GitHub and self-update; in the browser edition the
  build's version, with no check and no update.

The types are plain TypeScript. zod checks data where it enters and only there (an import's file,
in `src/core/snapshot-schema.ts`, loaded when an import runs), never on the read path; request
bodies are checked by the core's own rules, the same for every transport. Routes outside the
client act on the computer Orbit runs on, or serve the app itself: `POST /api/system/pick-folder`
(through `HostServices`), `/llms.txt` and the app's files.

### The HTTP app

```ts
// @starlove/orbit/http (src/http/app.ts)
export function createOrbitApp(orbit: Orbit, options?: OrbitAppOptions): OrbitApp;

export interface OrbitAppOptions {
  /** Who a request acts as. Default: the owner, or the agent its headers name; /mcp always an agent. null: no one (401). */
  resolveActor?: (request: Request) => Actor | null | Promise<Actor | null>;
  /** The app's files: a response for a page or asset, or null for none. */
  assets?: (request: Request, pathname: string) => Promise<Response | null>;
  basePath?: string;              // serve everything under a prefix (`/orbit`); default the root
  host?: (request: Request, actor: Actor) => OrbitHost | null | Promise<OrbitHost | null>; // the account menu's links
  mcp?: { guide: () => string | Promise<string>; idleMs?: number; maxSessions?: number; maxSessionsPerActor?: number; version?: string }; // /mcp, off unless given
  version?: string;               // the package's version, for /llms.txt
  log?: (line: string) => void;   // one line per expected refusal (a 4xx) and per fault
  heartbeatMs?: number;           // how often the event stream says it's alive
}

/** A Web-standard handler: Request in, Response out, so any host can mount it. */
export interface OrbitApp {
  fetch: (request: Request) => Promise<Response>;
  close?: () => Promise<void>;    // ends the MCP sessions it keeps and their timer; a host calls it to drop the app
}
```

It is a Hono app inside, but its signature is the Web standard, so `orbit run` (through
`@hono/node-server`, in `src/node/serve.ts`), a Cloudflare Worker, a host's own server and the
browser edition in its page all mount it the same way, and Hono's next major is an internal
change. `resolveActor` is where accounts plug in; Orbit builds none. It runs once per request, on
the request as the host gave it, before any route; it may be async (a session looked up in a
database), and a host that answers `null` for a request with no credential has it refused with 401
`unauthorized` and `WWW-Authenticate: Bearer` on every `/api/*` route but `/api/health`, and on
`/mcp`. Every route that acts reads the actor resolved for its request and nothing else: a route
reached without one answers 401 `unauthorized`, never acting as the owner, so a route added later
outside `/api/` fails closed too. The app's own files never need an actor; a host that wants the page signed in checks before
it calls the app. The request guard is its first
middleware (`isCrossSiteRequest`): a browser request from another site (`Sec-Fetch-Site` other than
same-origin or none, or an `Origin` naming a host other than the request's `Host` or
`X-Forwarded-Host`) is refused with 403 `cross_site_request` before any route runs. Programs send
neither header (ss-intake, agents, `curl`), so they pass. Every `OrbitError` becomes its status and
code in one place, and an error that isn't one answers 500 `internal_error` with no database text.

### Quick capture

A person's capture board is where a card goes when its maker names no board: a taskbar widget in
the Suite later, a vague "add this" from an agent once the command language reads it. **It has no
screen for now:** nobody uses it yet, so the web app neither shows nor sets it, and the quick menu
adds no cards. `src/core/capture.ts` keeps it in the Orbit's settings
(`store.settings`) under the key `capture_board`, holding a board's id; empty means none. It is
separate from the board an agent's commands default to (`boards use`, `ORBIT_BOARD`, a repo's
`orbit.json`, the `default_board` setting): setting one never moves the other, and agents' board
resolution doesn't read it.

```ts
client.capture.get(): Promise<{ board: { id, slug, name } | null }>
client.capture.set(board: string | null): Promise<{ board: ... | null }>  // a board's id or slug
client.capture.add({ title, description?, board? }): Promise<{ ticket: TicketView; board: string; ref: string }>
```

- **Reading** answers none when nothing is set or the board is gone (a deleted board is not looked
  for again, and `deleteBoard` doesn't know about the setting).
- **Setting** is a person's call. An agent is refused first, in the core, before anything is read:
  `capture_board_person_only` (403), over HTTP and through the in-process client alike. One board
  holds it, so choosing a board takes it from the one that had it, and choosing none clears it.
- **A To do and Done board** a person makes (the template `todo-done`, whose `capture` is true) becomes
  the capture board when none is set (`createBoard` in `src/core/boards.ts`). A board an agent makes
  never does, and one already chosen is never replaced.
- **Adding** puts the card on the board named (id or slug), else the capture board, in that board's
  default lane, through `createTicket`. The answer carries the card, its board's slug and its
  reference (`<slug>#<n>`). With no board named and none set it is refused with
  `capture_board_not_set` (400). An agent may add
  (its `new` command is the usual way), which never moves the person's choice. Nothing in the web
  app calls `client.capture.add` now; it stays, with `POST /api/capture`, for a quick add from
  outside.
- **Routes:** `GET /api/capture/board`, `PUT /api/capture/board` (`{ "board": "<slug or id>" }`, or
  `{ "board": null }` for none; a body without the key is refused, so nothing clears by accident) and
  `POST /api/capture` (201).

### The quick menu's sections and links

`web/src/quick-menu/` draws the menu the logo opens; it knows no app (`model.ts`'s adapter gives it
boards, sessions, the links of the board in view and ways to go somewhere). A board row says what is
happening on the board (an agent waiting or working, else when it was last active), never where the
board is kept: Settings, Data says that. Its sections are `sessions`, `pinned`, `recent` and
`nebula`, shown as Sessions, Pinned Boards, Recent Boards and Related Links. **A section's id is a
stored name, not its title:** `nebula` began as one fixed Nebula row and every saved arrangement
already names it, so the id stays and the words changed. `TITLES` in `model.ts` holds the words.

- **The config** is one JSON document in the browser's storage (`starscape.quickMenu.config`,
  version 1, `config.ts`), which holds only the arrangement and the pins. `config.ts` states the
  rules every reader keeps: unknown fields and entries stay where they stand, additive changes stay
  version 1, and a newer version is shown as defaults and never written. A `links` list an earlier
  build stored there stays where it stands, unread. `sections: null` means the default: Sessions in
  column 1, Pinned Boards then Recent Boards in column 2, Related Links in column 3.
- **The earlier default** (Pinned and Nebula in column 2, Recent in column 3) is shown as today's
  default when a stored arrangement is exactly that: its four ids in that order, those columns, all
  visible, no other field on an entry and no other entry. Nothing is rewritten until the person
  changes the arrangement. Every other stored arrangement is theirs and shows as it did, and a
  section it lacks takes its place from the earlier default.
- **Recent Boards** lists every board that isn't pinned (`viewOf` in `state.ts`): last active first,
  then boards never opened, by name. The columns scroll and the title bar stays. Between 640 and 999 px
  the third column goes under the first; on a phone each column is a tab, named for its first
  section, or Boards when it holds both board sections.
- **Related Links are the board's** ("A board's links", above), so every device and every person on
  that Orbit sees them. They reach the menu as the adapter's `links` (`{ items, save }`), built in
  `QuickMenu.tsx` from the board in view: `items` is `board.links`, or the one default link while
  that is `null` (Notes in Nebula, at the adapter's Nebula address, `https://nebula.starscape.app/app`;
  an ordinary link a person can rename, repoint or remove), or `null` with no board in view, when the
  section says to open one. `save(next)` replaces the whole list through `boards.update` and shows the
  board the server answered with (`app.upsertBoard`); it rejects with the server's words. Another
  page's change arrives as the board's update on the live stream, as its notes do. `links.ts` (no
  DOM, no app imports) holds the checks the editor makes before sending (`cleanLink`: trimmed,
  `https://` added when there is no scheme, `http` and `https` only, the same limits as the core's)
  and what a row shows. A link's mark comes from its address's host alone (`markOf`): Nebula's glyph
  for any address on the Nebula host, the name of a known site (`data-brand` on its row, so its icon
  can drop in from ss-ui's brand marks), else a planet dot in the colour `boardColour` gives that
  host. No request is ever made to a link's site.
- **Where links are edited:** in Edit, the pencil on the Related Links item opens a card per link
  (`LinkEditor.tsx`), keyed by the board in view; with no board in view the pencil is off. Each
  change is a request: they are sent one after another, each applied to the list the one before it
  left, so a removal and its Undo, or two quick saves, are never lost or reordered. A card's Save
  says it is working while its save is on its way and takes no second press; a refusal keeps what
  was typed and says why under the card. A change from another page redraws the other cards and
  leaves a card with a draft or focus alone; if that card's link was removed there, the card stays
  and says so, and its Save puts the link back.
- **Focus:** the menu's focus trap (`dom.ts`, `focusables`) walks links, buttons and the fields that
  can be typed in (the links' editor, the notes), so Tab and Shift+Tab never leave the menu.

### The Suite's shapes

The Suite (Starscape's shell, which holds the apps in frames, with one search and one bell) asks every
app for search hits and notifications in shared shapes (its `contracts/`). Orbit answers in them
itself, since only Orbit knows its routes, where its page is mounted and its boards' colours. Both
answers are for a person: an agent is refused first, in the core, before anything is read, because
both span every board.

**Search.** `GET /api/search/all?format=starscape` and, for a host that holds Orbit in process,
`toStarscapeSearch(answer, { base })` from `@starlove/orbit/starscape` map the answer of
`searchAllBoards` to the shared shape. Ask the core for `details: true` so each shown card carries its
labels and who changed it last; both are read in the board's one snapshot, for the shown cards only.

- A hit's `href` is `<base>#/b/<slug>/t/<card id>` and its `link` is `orbit:card/<slug>/<number>`: the
  route takes the card's id, since a number can name another card once a card moves away. A board's
  `place` carries the board's id, its derived colour (`src/core/colour.ts`, the same one the quick
  menu shows), `orbit:board/<slug>` and `<base>#/b/<slug>`.
- `tags` are the card's labels, `who` comes from the card's newest event, `extra.priority` is the word
  (`maybe`, `low`, `med`, `high`, `urgent`), and `done` is true for a card in a lane with the `done`
  role (Cancelled has no role, so it is not done). `glyph`, `project` and `ranges` stay absent.
- A moved card is one hit, on the board it lives on now: its forward is archived and search skips it.
- The shape holds 1 to 50 hits, 20 when `limit` is absent; what a board or the limit left out is counted
  in `more`, and boards that could not be searched are one `failed` gap.
- Without `format` the route answers exactly what it always did. An unknown format is 400.
- `base` is the app's own page address: `/` here, in the route's `pageAddress`. A host that mounts
  Orbit under a path sets that one value from its base path. `pageBase` refuses a base that could name
  another site (`//host`, a scheme, a space, a query).

**Notifications.** `src/core/notifications.ts` lists what someone else did on any board in the last 30
days, newest first, from each board's events (one snapshot per board, four boards at a time); nothing
is stored but one position per person.

```ts
client.notifications.list({ limit?, next?, base? }): Promise<{ starscape: 1, app: "orbit", items, next, cursor, unread, waiting }>
client.notifications.seen({ cursor }): Promise<{ starscape: 1, app: "orbit", cursor, unread, waiting }>
```

- Kinds: `card.ask` (from `checkpoint_requested`), `card.review` (`agent_completed` into a lane with the
  `review` role), `card.finished` (someone else moved a card into a `done` lane), `card.added`,
  `card.comment` and `card.moved` (`ticket_moved_in`). Lane changes send nothing else. "Someone else"
  is any actor that isn't the person asking, so a person is never told about their own actions.
- One actor's comments on one card fold into one line with `count` while each comes within ten minutes of
  the one before; the line keeps the id of the first.
- `waiting` is set on an ask or a review, and cleared by the answer, never by seeing it: an ask waits
  until its card leaves the lane the ask put it in or the person comments after it; a review waits
  until a verdict is given or its card leaves the lane. Only a card's newest ask or review can wait.
- **Seen** is one position per person in the settings, under `notifications_seen:<actor id>`: the newest
  event time across the boards, the event id breaking ties (`<time>_<event id>`, opaque to readers).
  `list` returns the newest position as `cursor`; `seen` takes it, moves the held position only
  forward, and refuses a value that isn't a position or lies in the future. A line is `read` when it
  sits at or before the position. `unread` and `waiting` count the whole window, not the page.
- A line about a card since deleted, or about the forward a move leaves, is left out, since it opens
  nothing. A lane renamed since an event leaves its old name unmatched: an event records a lane by name.
- `next` is the position of the last line given; handing it back gives older lines. The limit is 20,
  at most 100.
- **Routes:** `GET /api/notifications?limit&next` and `POST /api/notifications/seen` with
  `{ "cursor": "<a list's cursor>" }`. Over HTTP `base` is the route's `pageAddress`; in process a host
  passes it to `list`.
- **Errors:** `notifications_for_people_only` (403), `invalid_notification_cursor` (400).
- The browser edition has both calls through its in-process client; its screen shows no bell (below).

**The bell** (`web/src/bell/`) is the person's view of that list, the control after the board menu in the top bar.
- **Where:** a computer's or a host's Orbit, opened directly. Not in the browser edition, where nobody
  else writes: `Topbar.tsx` renders it only when `__ORBIT_EDITION__` is `"full"`, so that build drops
  it whole. Not in another page's frame (`window.parent !== window`): the Suite's own bell lists
  Orbit's lines with every other app's, reading the same seen position.
- **The badge** counts the lines that wait on the person (gold, capped at "9+"); with none waiting
  and some unread it shows the cards' purple unread dot; otherwise nothing. The button's name says
  both counts exactly. Gold means "waiting on you" across the app (the quick menu's Sessions too).
- **When it reads:** `list({ limit: 1 })` for the counts once the board has painted, one second after
  each read of the board the live stream causes (a burst is one read, one request at a time), when
  the tab is shown again and when the panel opens; never on a timer, since a list reads every
  board's recent events. A change on the board in view shows within about a second and a half; one
  on another board shows when the bell opens, the board changes or the tab comes back.
- **The panel** loads on first open: a flyout on a desktop, a sheet over the page on a phone (placed
  in the body, since the top bar's blur would hold a fixed sheet inside the bar). Waiting lines
  first (paging back until it holds as many as `waiting` counts), then new, then earlier. Opening it
  calls `seen` with the list's cursor; lines new at opening keep their look while it stays open.

### Under a path: `basePath`

`basePath: "/orbit"` serves the whole app under that prefix: `/orbit/api/...`, `/orbit/mcp`,
`/orbit/llms.txt` (whose suggested commands name the prefix) and the page at `/orbit/`. The bare
prefix answers 308 to its folder, and anything outside it 404. The web app finds its API from the
page itself (`pageBase` in `web/src/clients/http.ts`: the page's folder), and its files are
relative (Vite's `base: "./"`), so the same build works at the root, under a host's prefix, and
behind a reverse proxy that strips a path. `orbit run` takes `ORBIT_BASE_PATH` for a proxy that
keeps the path; its `/app` alias (older links) covers the API as well as the files.

### The host's links: `host`

A host with accounts passes `host(request, actor)`, answering an `OrbitHost`
(`src/core/bootstrap.ts`): who is signed in (`account.name`, `account.detail`), and its own account
page, upgrade, help and sign-out (a form posted with the host's fields, its CSRF token). The
bootstrap carries it as `host`, for a person only, never for an agent, and the web app shows it as
the account menu (`web/src/account/AccountMenu.tsx`) at the end of the top bar. Without it there is
no menu: on a computer and in the browser edition nothing changes.

### MCP over HTTP: `/mcp`

With `mcp: { guide }` the app answers MCP's Streamable HTTP at `/mcp` (`src/mcp/http.ts`): the same
server as `orbit mcp` over stdio (`src/mcp/server.ts`, so the tools, the instructions and every
answer are the contract fixtures'), JSON answers, one MCP session per connection. A session holds
the command session (`boards use`), as one `orbit mcp` process does, and starts on the board
`/mcp?board=<slug>` names. It belongs to the actor that opened it: a request naming it acts as that
actor only when its own credential resolves to the same one, and anyone else is told 404 (the spec's
"start a new session"). A session keeps the actor it opened with (its client is built at
`initialize`), so a host that narrows an actor's rights closes that actor's sessions. Sessions idle
30 minutes are closed, checked every minute whether or not requests come in. Past
`maxSessionsPerActor` (20) an actor's own least recently used session closes, so one actor's
sessions never push out another's; past `maxSessions` (200, over everyone) the least recently used
goes first, as a backstop. Without a host's `resolveActor` (`orbit run`), a request to `/mcp` is
always an agent, named by `x-orbit-agent-name`, else `/mcp?agent=<name>`, else "agent": an MCP
client sends no `x-orbit-*` headers, and served as the person its hold, notes and questions would
read as theirs. The cross-site guard covers `/mcp` too. `orbit run` turns it on; the browser edition
doesn't. An agent outside the computer can also use `orbit mcp` or the CLI in remote mode with
`ORBIT_API_TOKEN`, sent as `Authorization: Bearer`, for a host with accounts. With a token set they
refuse a plain `http:` `ORBIT_API_URL` unless it is this computer (127.0.0.1, `::1`, `localhost`) or
a tailnet (`*.ts.net`, `100.64.0.0/10`), and they never follow a redirect: the answer names the
address it pointed to (`remoteUrlProblem` and `remoteFetch` in `src/node/env.ts`). The web app's
client is unchanged. A tailnet address is private only while Tailscale is connected (`100.64.0.0/10`
is also carriers' shared address space, and a `ts.net` name resolves through whatever DNS answers),
so a server reached over the internet takes its `https:` address (`tailscale serve`).

### Changes, typed

`BoardChange` (in `src/core/model.ts`) is what `BoardStore.watch()`, `Orbit.watch()`,
`OrbitClient.changes()` and the event stream (`GET /api/events/stream`) all deliver:

```ts
interface BoardChange {
  id: Id;                      // the event's id; replay after it with Last-Event-ID
  type: OrbitEvent["type"];    // ticket_created, state_changed, agent_claimed, ...
  ticket_id: Id | null;
  board_id: Id;
  actor: string;               // the actor's name
  actor_id: string;            // who, by id and type: what tells two actors with one name apart
  actor_type: "human" | "agent";
  tab?: string;                // the browser tab a person's write came from, when it sent one
  data: Record<string, unknown>;
  timestamp: Timestamp;
}
```

**Who made an event.** `record()` (`src/core/history.ts`), which every write's event goes through,
puts `actor_type` and `actor_id` in the event's body beside what the write records, the actor's
own values winning over any a caller set. The body is free-form JSON, so nothing migrates: an
older event without them reads through `eventWho` (`src/core/model.ts`), as a person when it is by
`local`, by the person asking (matched by name, all it has) or a person's comment, and as an agent
otherwise, its name standing for its id. `BoardChange` reads them the same way, so the stream
answers for old events too, and `changes --json` gives each change both. The text answers don't
change: an edit's list of fields leaves the who keys out (`WHO_KEYS`).

**The tab's id.** The web app makes one random id per page load (`web/src/lib/tab.ts`, 32 hex
characters from `crypto.getRandomValues`, which works outside a secure context) and sends it as
`x-orbit-tab` on every request, the browser edition's in-page client included, since its tabs share
one IndexedDB. A host that makes an in-process client passes it as `orbit.client(actor, { tab })`.
Only 8 to 64 letters, digits, `-` and `_` are kept (`cleanTab`); anything else is dropped as if
absent, never refused. A person's events record it as `tab`, an agent's never do, and the change
carries it back, so a tab can tell its own writes from everyone else's, the person's other tabs
and devices included. It is no identity and decides nothing: notifications, search's
`format=starscape` answer and every text answer leave it out. A custom header on a same-origin
request needs no preflight, and the cross-site guard refuses a foreign page before it is read.

**An agent never takes the person's identity.** An agent's name or id from `/mcp?agent=`,
`x-orbit-agent-name`, `x-orbit-actor-name`, `x-orbit-actor-id` or `ORBIT_AGENT_NAME` is cleaned
first (`cleanActorName`: `cleanName`'s one line, with the bidi controls U+061C, U+200E, U+200F,
U+202A to U+202E and U+2066 to U+2069 removed), then one that would pass for the person (`local`,
`local-owner`, `owner`, `human`, `person`, `a person`, in any case) gets `agent` in front: the name
`local` becomes `agent local` and its id `agent-local`. Every other agent keeps its id, so its
sessions and stored events still match. "Someone else" (notifications) is decided by the event's
type and id, never by name, so on a host where a person and an agent shares a name, the agent is
still someone else. The web app's unread dot follows the glow instead: any change this tab didn't
make leaves one, the person's own from another tab or device included.

**Changes that glow.** When a change arrives that this tab didn't make (its `tab` isn't this tab's
id: the person's other tab or device, another person, an agent), the web app lights what shows it
once. `OrbitApp.glow` (`web/src/orbit/app.ts`) makes the decision: a change that touches a card as
its person sees it (the unread dot's list, less a comment's AI omission), not within 2 s of the
stream opening (a first load, a board switch, a reconnect's replay of up to 200 events) or of the
tab coming back, glows on its card and, when that card is open, on the parts the change names
(`title`, `description`, `priority`, `type` from an edit's fields, the lane for a move, `comment`
for a new comment). It hands them to `web/src/board/glow.ts`, which loads on demand, and the glow
goes on after the board's read that the same change caused has landed: an attribute React doesn't
own (`data-glow`), so the redraw keeps it and a card moved to another lane glows in its new place.
A part of the open card glows once its new value shows (the drawer reads after the board), and a
new comment is a row (`.comment[data-comment-id]`) that wasn't there when the change arrived. Only
what is on screen glows (inside the window and every box around it that clips), at most twelve at
once; a card off screen keeps only its unread dot. The look is at the end of `public/styles.css`:
a halo and one sweep of the arc ring over 1.5 s, still for two seconds under reduced motion, none
under `data-shot`. The glow touches no text, so a half-typed comment or edit never loses a
character to it. The browser edition glows a change from its other tabs the same way.

### The board view

`OrbitBoardView({ client })` (`web/src/OrbitBoardView.tsx`) is Orbit's whole workspace for one
`OrbitClient`, so the Suite can mount it beside Nebula's workspace. Inside, `OrbitApp`
(`web/src/orbit/app.ts`) feeds a zustand board store from `bootstrap()` and `changes()` (a burst of
changes is one read; unchanged cards and lanes keep their objects, so a component redraws only for
what changed) and keeps the UI's own state (the address, popovers) in a second store. The two
editions differ only in the client the entry opens (`web/src/clients/`, picked by `vite.config.ts`).

The lanes are edited on the board itself (`web/src/board/`). A lane's header (`LaneHeader.tsx`) holds
its name, which a click edits in place, the new-card button and a menu (`LaneMenu.tsx`: add a lane to
either side, make default, move, delete); each item that a rule refuses shows its reason, and the
rules are in `lane-rules.ts`, shared with Settings, Lanes. The header is also the handle a lane is
dragged by (`useLaneDrag.ts`): pointer events, not the browser's drag and drop, so a card's drag and
the board's pan never meet it, and a touch press is left to the board's scrolling. Every change goes
through `lane-actions.ts` to the same `states` routes Settings uses (a move is one `reorderStates` of
every lane, hidden AI Ready included). A name being typed (`LaneNameInput.tsx`) keeps its draft in the
field, so a live change redraws around it. The menu, the name field, a lane named in place and the
New board form load when first used, which keeps the browser edition's first load within its budget.

### The top bar, and the board's notes in the quick menu

The top bar (`web/src/topbar/Topbar.tsx`) draws, from the left: the logo (the quick menu), then the
search, New Card, the board menu, the bell (the full edition only, never in a frame), Settings, Help
(its question mark alone, named Help for a screen reader) and, where a host gives one, the account
menu. From 801 px up the search is the one control that gives way: it is 33rem wide at most (528 px,
twice ss-ui's size) and narrows before any other control leaves the window, since every other
control keeps its size (`topbar-ctl-shrink`, `.topbar-menu`). At 800 px and under the `.controls`
box dissolves (`display: contents`) and the bar wraps: the logo, the search, then New Card and the
board menu on the left of one row and the bell (or Settings, where there is no bell), Settings and
Help on its right (an auto margin on the first of them). The theme button is in the quick menu's
title bar (`quick-menu/ThemeButton.tsx`), not here.

N opens New Card: `useNewCardKey` (`topbar/new-card-key.ts`, called by `Topbar`, so the shortcut is
live before the menu ever loads) calls `app.openCreate("")` for a bare N while nothing is being typed
and no Help, card menu, dialog or lightbox is in front. A quick menu that is open gives way, since one
popover is open at a time. `aria-keyshortcuts="n"` is on the New Card button.

The quick menu knows no app, so the board's notes reach it as a slot of the adapter: `headRow`, a
`ReactNode` the menu draws under its title bar in every layout and never remounts. Orbit fills it
with `quick-menu/BoardNotes.tsx` (a chunk that loads with the menu, with a stand-in holding its
height) when a board is in view, and with nothing otherwise. Closed, the notes are one line cut off
with an ellipsis; a click, Enter or Space opens the line as a text field exactly as tall as its text
(`field-sizing: content` where a browser has it, a measure of `scrollHeight` where it doesn't), which
scrolls inside past 40% of the window. A blur or Cmd/Ctrl+Enter saves (`boards.update` with
`project_notes`, shown at once), Escape cancels the edit and not the menu (the field is the card's
`data-layer` while it is open, which the menu's own Escape asks to give way first), and the menu
closing saves what was typed. The draft is seeded when the edit starts, so a change made elsewhere
never overwrites it. Settings, Notes edits the same field.

### Settings, Data: where a board is kept

"Board name" (`web/src/settings/DataTab.tsx`) says under its field where the board is kept: "Kept in
this browser." in the browser edition, "Kept on this computer." for an Orbit reached at `localhost`
or a loopback address, else "Kept on" and the server's name (`location.hostname`, drawn as text).
This is the one place the app says it; the quick menu's board rows don't. In a Settings row
(`.sheet-inline-form`) a field's `<label>` loses ss-ui's label margin, and a button beside a field
starts one label line down (`--sheet-label-size` and `--sheet-label-line` on `.settings-sheet`) and
stretches, so it shares the field's top edge and height; a row too narrow for both (a container
query on the row) puts the button under the field, at the left.

### In a frame, and links from other apps

**A card's address carries its id:** `<page>#/b/<slug>/t/<card id>`, the route `cardHref` writes
for the Suite's answers. An id is never reused, so a kept address opens that card or says it is
gone, never another card. Copy link (the card's menu and the open card's header,
`web/src/card/copy-link.ts`) copies it under the page's own path (`pagePath()` in
`web/src/lib/routes.ts`). Where the Clipboard API is missing (plain http) or refused (a frame's
permissions), `web/src/lib/copy.ts` falls back to the copy command. Opening an address
(`CardDetail.tsx`) reads the card by its id on any board:

- a moved card's forward opens the card where it lives now, and the address is rewritten to it;
- a card on another board than the address names opens on its own board's address;
- an id this Orbit doesn't have opens no drawer: a small dialog over the board says "Card not
  found", and the address is replaced with the board's, so Back doesn't open it again.

Only the card the address names may rewrite the address, since a drawer sliding shut still shows
the last card. A board's short name never changes and Orbit keeps no list of earlier names, so
`orbit:board/<slug>`, `orbit:card/<slug>/<n>` and `board#n` stay readable references. Opening one
reads the number on its board (`tickets.lookup`), follows a move, and then opens the card by its id.

**The card's menu from the keyboard.** `Card.tsx` opens it at the card on the menu key, Shift+F10
and Shift+Enter, because WebKit sends no `contextmenu` for the first two and a Mac has neither.
Every card's description names Shift+Enter.

**In another page's frame** (the Suite's shell) Orbit speaks Starscape's shared messages (ss-suite
`contracts/`, section 5).

- **Loading.** `OrbitApp.start()` imports `web/src/frame/bridge.ts` only when
  `window.parent !== window`, so it is never part of the first load. `build.mjs` warms it at idle
  like every other chunk, so the browser edition still has it once offline (the offline test in
  `e2e/browser-edition`).
- **The rule.** It sends only to `window.parent`, with its own origin as the target, and only when
  the parent shares that origin (`location.ancestorOrigins`, else a guarded read). It acts only on
  messages whose `source` is the parent, whose `origin` is its own and which carry `starscape: 1`.
  Anything else is ignored without a word, and Orbit itself still refuses every frame
  (`X-Frame-Options: DENY`, `frame-ancestors 'none'`): a host relaxes that for its own address.
- **What Orbit sends:**
  - `ready` (`app: "orbit"`, `version`), once, after the first board read;
  - `title` (the board's name, or `<card title> · <board name>`, or `Settings · <board name>`);
  - `location` (`href`, the page's path and route, and the `link` of the card or board), each
    once the board the address names is read;
  - `shortcut` for a key the host kept;
  - `open { url }` for a card's Nebula link, in place of a new tab: the whole address the person
    stored (`href` in the Suite's messages is a path on the host's server); `link` joins it once a
    card can hold a `nebula:` link;
  - `sign-in`.
- **What it hears:**
  - `hello.shortcuts` (each list replaces the last; a key with no Ctrl, Cmd or Alt typed into a
    field stays text);
  - `visibility`;
  - `navigate` by `link` (as above) or by `href`, which must be on Orbit's own origin and page
    path. `javascript:`, another path and another origin are refused.
- **Visibility.** `OrbitApp.setHostVisible(visible)` records the host's word, since a hidden frame
  still calls its document visible (`shownByHost` reads it). Shown again, the board is read once
  more, so what changed meanwhile shows.
- **Signed out.** The full edition's client reports every answer to `web/src/frame/session.ts`. A
  401 in a frame shows "Your session ended." with Sign in again, which sends `sign-in`; the app
  keeps the refusals' own toasts quiet until a request answers again.

## Where things are

| Path | What |
| --- | --- |
| `src/core/model.ts` | the records and `BoardChange` |
| `src/core/errors.ts` | `OrbitError`, its codes and kinds |
| `src/store/types.ts` | the storage port |
| `src/store/conformance.ts` | the conformance suite |
| `src/store/search-words.ts`, `src/store/blob-path.ts` | the port's search and path rules, shared by every adapter |
| `src/adapters/memory/` | the memory adapter |
| `src/adapters/sqlite/` | the SQLite adapter; `schema.ts` is its schema |
| `src/client/types.ts` | `OrbitClient` and its inputs and answers |
| `src/http/app.ts` | `createOrbitApp`: the routes, the guard, the event stream |
| `src/commands/index.ts` | the command language's grammar table (`COMMANDS`), help and runner |
| `src/adapters/indexeddb/` | the IndexedDB adapter; `database.ts` is its schema |
| `src/browser/in-page.ts` | the browser edition: Orbit, its HTTP app and a client, in the page |
| `src/browser/old-preview.ts` | the old browser preview's board, brought into the browser edition once |
| `src/core/search-all.ts` | search across every board, for people |
| `src/core/cross-board.ts` | links between cards on different boards, and what still blocks |
| `src/core/move.ts` | moving a card to another board |
| `src/core/forwards.ts` | following a moved card's forward on reads, and the archive's `moved_to` |
| `src/core/links.ts` | what a board's links may hold: the strict check for a person's change, the lenient one for imports |
| `src/node/migrate.ts` | `orbit migrate`: an older Orbit's folder or exports into a new folder |
| `src/node/host-check.ts`, `src/node/serve.ts` | the names `orbit run` answers to (421 otherwise), and the headers it adds to every response |
| `src/core/image-types.ts`, `src/client/object-url.ts` | the image types Orbit shows; anything else is a download, an object URL included |
| `scripts/page-policy.mjs` | the app page's script policy, its inline scripts by hash, for both editions |
| `wrangler.jsonc`, `scripts/cloudflare-assets.mjs` | the site's Cloudflare Worker, and its headers and redirects from `vercel.json` |
| `test/store/` | the conformance suite on the memory, SQLite and IndexedDB adapters, and each adapter's mutants |
| `test/adapters/` | what each adapter promises beyond the suite: locks, processes, backups, folders, old data |
| `test/commands/safety.test.ts` | the command language's safety promises, on memory and on SQLite |
| `test/http/`, `test/node/`, `test/cli/`, `test/browser/`, `test/web/` | each area's own promises: agents' answers, the migration, data safety, the data folder, the old preview, the renderer |
| `test/fixtures/old-data/` | data folders and exports the real 1.4.1 and 2.0 made, for the migration's suite |
| `e2e/` | the web app in Chromium and WebKit, the browser edition offline and in two tabs, the first-load budgets, a stranger's SVG in both editions (`security.spec.mjs`) |
| `test/helpers/faulty-store.ts` | the fault wrapper |
| `test/core/errors.test.ts` | every recorded error answer keeps its code and status |
| `test/contract/` | what Orbit answers, recorded from a real Orbit: a change shows there first |
| `scripts/bench/statement-counts.mjs` | statements per answer, for any build that runs `node:sqlite` in its server |
| `scripts/bench/port-statements.mjs` | statements and times of the port's call sequences on the SQLite adapter |
