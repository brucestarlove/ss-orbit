# The bench

Orbit's bench and the tools beside it measure any build as a black box: they run Orbit only as a
program, through `test/support/orbit-under-test.mjs`, so `TEST_ORBIT_CMD="node <path>/orbit.js"`
points them at another build (by default this checkout's `lib/cli/orbit.js`).

- `bench.mjs`: the server, the CLI and MCP's cold starts, memory, the browser's paint and live
  updates, and the first load's size. `npm run bench`.
- `cold-starts.mjs`: cold starts of several builds, interleaved, the way to judge one build against
  another.
- `statement-counts.mjs`: the SQLite statements a running server executes per answer.
- `port-statements.mjs`: the statements and times of the storage port's call sequences on the SQLite
  adapter, in one process.
- `trace-sqlite.mjs`: the statement tracer the last two share.

## Run

Run on a quiet host, never beside a Playwright run or a build. The browser parts need the web build
(`dist/full`, and `dist/site` for the site edition).

```sh
TEST_ORBIT_CMD="node /path/to/orbit/cli.js" TEST_SITE_DIR=/path/to/dist/site \
  node scripts/bench/bench.mjs --out .tmp/bench/<name> --label "<what this is>"
node scripts/bench/bench.mjs --quick                  # a smoke run, few repeats
node scripts/bench/bench.mjs --only cli,mcp           # some parts: server, cli, mcp, browser, size
```

Separate runs drift with the host by a few percent, which is as much as two builds of the same code
differ. To judge one build against another, run them interleaved:

```sh
node scripts/bench/cold-starts.mjs --out .tmp/bench/<name> \
  "before=node /path/to/before/lib/cli/orbit.js" \
  "after=node /path/to/after/lib/cli/orbit.js"
```

Each `.md` a run writes names the host, the Node version and the commit, and the load before and
after. The `.json` beside it has every round.

## What each number is

Every number is the median of repeated runs, with the spread (min to max across the runs).

- **Server** (an `orbit run` on boards of 200 and 1,000 synthetic cards): `GET /api/bootstrap`
  (p50, p95 and bytes), `POST /api/cmd` with `view` and `find`, creating cards one after another
  (p50, p95) and 20 at once (total), and a write until its event arrives on the stream. Five rounds
  of 40 requests after five to warm up.
- **Memory:** the server's resident memory once seeded and after the load; `orbit mcp`'s after a
  short session (initialize, the tool list and 19 calls). Read from `/proc/<pid>/status`.
- **Cold starts:** wall time from spawn to exit of `orbit view` (200 cards), `orbit help` and
  `orbit -v`, and from spawn to the first answer of `orbit mcp` (its `initialize`), 20 runs each
  after two to warm the disk cache.
- **Browser** (Chromium, 1280 wide): navigation start until the 200th card's text is painted, and
  an agent's write until its title is painted in an open board.
- **First-load JS and CSS:** what a first visit loads, raw and gzipped (zlib level 9): the full
  edition (`orbit run`), and the site edition's landing (`/`) and app (`/app/`).
