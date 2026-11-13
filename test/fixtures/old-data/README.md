# Data the old builds made

Fixtures for the tests that bring an older Orbit's boards over (`test/node/migrate.test.ts`, the
data-folder refusals in `test/adapters/sqlite.test.ts`). Every board here is synthetic: none of it
came from anyone's real boards.

- `1.4.1/data/`: the `DATA_DIR` of the published `@starlove/orbit@1.4.1` (`npm pack`, installed in
  a scratch prefix), filled through its own API by `test/contract/seed.mjs` (two boards, `harbor`
  and `side`, with every kind of record), then by a script that added a card whose plan link is a
  full path into the board's artifacts and whose work summary link is a full path into 1.x's
  `dispatch-runs`, a card linking a file outside the folder, a card with a relative link, and a
  second image. 1.4.1 also made a board for the folder it ran in (`work`, its project folder
  `1.4.1/work/`).
- `2.0/data/`: the same through the JavaScript 2.0 (the `v2.0-js` tag), which has no `work` board.
- `1.0.7/`: the published `@starlove/orbit@1.0.7`, set up as its README says (`orbit init` in a
  git repo, then `orbit serve`), filled through its own API: the repo's board `recipe-box` (five
  cards, a comment, a journal decision) in `repo/.orbit/board.db`, and a second board for the same
  repo, `garden-notes` (one card), which 1.0 keeps in `repo/.orbit/boards/garden-notes/board.db`.
  `data/` is its `~/.orbit`, which holds only the registry. 1.0 has no images.
- `<build>/exports/`: each build's own export of `harbor` with images and without, and of `side`.
- `old-preview.export.json`: the old browser preview's own export (`orbit.board.snapshot/v1`) of
  its welcome board, a card of its own added.

The folders were made under a scratch path, which was then rewritten to `/srv/old-orbit/<build>`
in every text column of every table (the search index left as it was) and in the exports, and the
registries vacuumed so no old path is left in their free pages. `test/support/old-data.ts`
(`placeOldOrbit`) copies a build's files into a test's scratch folder and rewrites that prefix to
the copy's own place. The `-wal` and `-shm` files weren't kept: each database was checkpointed
first, so its file holds everything.
