# Contract fixtures

What Orbit answers, recorded from a real Orbit, so any change to an answer shows. A change made on
purpose is re-recorded (`--update`) and said in its commit; one that shows up unasked is a bug.

## Run

```sh
npm run test:contract                      # every group, each twice
node test/contract/run.mjs http mcp        # some groups
node test/contract/run.mjs --once          # one run per group (no determinism check)
node test/contract/run.mjs --update        # rewrite the fixtures, once both runs agree
TEST_ORBIT_CMD="node /path/to/orbit/lib/cli/orbit.js" npm run test:contract   # judge another build
```

Set `TEST_SCRATCH` to a folder for the scratch data (default: the system temp folder). Each group
uses a port from 13790 to 13799.

## How it works

- **Black box.** Nothing here imports Orbit's source. Each group starts the `orbit` bin that
  `TEST_ORBIT_CMD` names (`test/support/orbit-under-test.mjs`; default: this checkout's built
  `lib/cli/orbit.js`, which `npm run test:contract` builds first), with its own scratch `HOME` and `DATA_DIR`, and talks to it only as a
  program: `orbit run` over HTTP, `orbit mcp` over stdio, the bin's output and exit codes.
- **The seed** (`seed.mjs`) builds two synthetic boards through the API and the command language:
  every card type and priority, lanes with roles and a custom one, labels, an epic with children, a
  blocker and a relation, a person's, an agent's and a hidden comment, journal entries (one struck),
  a review verdict, an image, a markdown artifact, an archived card, a card filed by an outside
  service, and agents' sessions. Nothing in it comes from anyone's real boards.
- **The groups** (`cases/`): `http` (every route, its errors, the cross-site guard, `/llms.txt`, the
  event stream, the static files' types), `commands` (every command and alias through
  `POST /api/cmd`, the help for each, the read and write split, the word guards, each transport),
  `mcp` (the tool list in the server's key order, the guide, a session through `orbit_read` and
  `orbit_write`, remote mode) and `cli` (help, version, removed commands, local and remote
  board commands, stdin text, the default board, `orbit.json`, the `orbit run` banners and `-d`).
- **Normalised in one place** (`normalise.mjs`): ids become `<id:N>` in order of first appearance,
  times `<time>`, `<when>` and `<date>`, the server's port `<port>`, the package version
  `<version>`, process ids `<pid:N>`, and the scratch and package folders `<data>`, `<home>`,
  `<work>`, `<scratch>` and `<app>`. JSON keys are sorted (the shapes are the contract, not the
  order a server writes keys in), except in MCP answers, whose order is what a model reads. Long
  text is kept as `{ "lines": [...] }` so a diff reads line by line.
- **Deterministic.** Each group runs twice on fresh data and both runs must match before anything
  is compared or written. Every request waits 3 ms first, because Orbit orders cards by their last
  change to the millisecond, and two writes in one millisecond could list either way. A card and
  its epic still share a stamp by design (a child's change touches its parent in the same write),
  and Orbit breaks that tie by the cards' random ids, so within a run of equal stamps a list of
  cards is put in card-number order before it is compared. Every other order is Orbit's own.

## Two fixture files with a different rule

`fixtures/mcp-protocol.json` holds what the MCP SDK may answer its own way: the handshake's
protocol version, capabilities and server info, JSON-RPC errors (unknown method, unknown tool,
unknown resource), `ping`, and what a Content-Length framed message gets (stdio carries one message
per line). The handshake follows the SDK, so a change there is expected with an SDK update, and
said with its reason when it's re-recorded. The
MCP instructions, the tools and every answer stay in `fixtures/mcp.json`, byte for byte.

## Answers that change with how Orbit is installed

A run against a packed install (`npm pack`, installed into a prefix, `TEST_ORBIT_CMD` pointing at
its `lib/cli/orbit.js`) is expected to differ from these fixtures only where the install's layout
shows:

- `GET /api/version` reports `deployMode`: `source` in a checkout, `dist` in an install.
- `deployment.mcp_server_path` (board context, agent context packs) names the MCP server's file
  under `<app>`. A checkout and an install both run `lib/`, so it reads `<app>/lib/mcp-server.js` in
  each; a build that moves or renames the file changes it, and that change is reported, not
  hidden.

## Not covered here, and why

- `POST /api/system/pick-folder` opens a folder picker on the server's desktop: the person's answer
  depends on the host (zenity, kdialog), so no fixture can hold it. An agent's refusal (403) is
  recorded.
- `POST /api/update` with `ORBIT_SELF_UPDATE=1` pulls and restarts: only its hidden 404 is here.
- The web app's screens: the Playwright suite in `e2e/`.
