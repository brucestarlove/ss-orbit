# Starscape Orbit

*Spin up an Orbit to track the motion of your project.*

**Tell your agent to use Orbit.** Your agent keeps the tickets, plans, and decisions. You get a calm, beautiful board to watch the work move.

Orbit is a local-first kanban board for people and their AI agents. Boards stand alone; a code repository is optional. Each board has its own SQLite database, and Orbit keeps every board together in one data folder on your computer or your own server. Agents work the board through one small command language, the same in a shell, over MCP and over HTTP; you watch it live in the browser.

## Quick start

Say this to your AI agent (Claude Code, Codex, Cursor, Hermes, or any MCP client):

> Install Starscape Orbit and use it to manage this project. Setup: orbit.starscape.app/llms.txt

Or do it yourself:

```bash
npm i -g @starlove/orbit && orbit run -d         # starts Orbit at http://localhost:13701
claude mcp add --scope user orbit --env ORBIT_AGENT_NAME=claude -- orbit mcp   # connect your agent (other apps: Help, Connect your agents)
```

**For AI agents:** full setup steps for every client, including running Orbit on a private server, are at [orbit.starscape.app/llms.txt](https://orbit.starscape.app/llms.txt). Orbit speaks one small command language everywhere: `orbit view`, `orbit take`, `orbit finish 12 -m "..."` in a shell, or the same lines through the `orbit_read` and `orbit_write` MCP tools. `help` lists them all.

![Orbit in dark mode](docs/SS-Orbit-Dark.png)
![Orbit in light mode](docs/SS-Orbit-Light.png)

## Install and run

Requires **Node.js 22.16 or newer**; 24 is recommended. (Orbit searches with SQLite's full-text search, which Node's own SQLite has from 22.16; `orbit` says so on an older Node.) Orbit supports Node 22 until Node's own security support for it ends, on April 30, 2027; the first Orbit release after that needs Node 24. Node from [nodejs.org](https://nodejs.org) or a version manager starts each `orbit` command about three times faster than Ubuntu's `nodejs` package. Install once, then start Orbit **from any directory**:

```bash
npm install -g @starlove/orbit
orbit run
```

Open the URL printed in the terminal (normally `http://localhost:13701`). Choose **Create a board** or **Import a board**. Orbit starts with no boards and makes only the ones you choose.

The server listens on **127.0.0.1** by default. `orbit run -d` keeps it running in the background (its log: `orbit-run.log` in the data folder); `--port <n>` chooses an exact port, otherwise Orbit takes the first free port from 13701. Set `DATA_DIR` to choose where boards live, and give the server, the CLI and every MCP server the same value.

**Coming from Orbit 1.x?** Orbit 2.0 keeps its boards in a new folder, `~/.starscape/orbit`, and doesn't open a 1.x data folder. From any 1.x (1.0 to 1.4) or the 2.0 preview:

1. Stop the old Orbit and its MCP servers, then `npm i -g @starlove/orbit@2`.
2. `orbit migrate` brings every board, card, comment, image and journal entry from `~/.orbit`, boards 1.x kept inside a project included, checks each against the original, and never changes the old folder. Kept your boards somewhere else? `orbit migrate <old folder>`.
3. `orbit run`.
4. Reconnect your agents with `orbit mcp` (Settings, AI). Setups made by 1.x still start until Orbit 3.0.
5. Remove the `SKILL-ORBIT.md` and `AGENTS.md` block 1.x wrote into your projects.

[Updating](docs/UPDATING.md) has the details, and the steps for a git checkout, a server and Docker. [The changelog](CHANGELOG.md) has what's new.

**Orbit 1.x stays.** 1.x's server, CLI and MCP run on Node's built-ins alone. It keeps that promise on its own line (`npm i -g @starlove/orbit@1`), and gets its own update after 2.0. Orbit 2.0 takes four runtime libraries, listed below, each for something 1.x wrote by hand.

### From source

```bash
git clone https://github.com/brucestarlove/ss-orbit.git
cd ss-orbit
pnpm install
npm run build:bundle && npm run build:node     # the web app into dist/full, the server into lib/
node lib/cli/orbit.js run
```

Node 24 also runs the TypeScript directly: `node src/cli/orbit.ts run`. `npm run verify` is the check before a change (types, lint, the tests and the contract fixtures); [contributing](CONTRIBUTING.md) has the rest.

## How it's built

Orbit is one core with several doors, over a storage contract any database can implement.

- **The core** (`src/core/`) holds every rule: boards, cards, lanes, the journal, search, imports and exports. It runs on Node and in a browser alike, and touches storage only through the **storage port** (`src/store/types.ts`), an async interface with a conformance suite every adapter passes.
- **Three adapters** implement the port: SQLite on a computer or server (`node:sqlite`, a database per board), IndexedDB in the browser, and memory for tests and embedding.
- **The command language** (`src/commands/`) is what agents speak: `view`, `take`, `finish #12` and the rest, as short text answers built for models. The CLI, the MCP server and `POST /api/cmd` all run it.
- **The doors:** `orbit run` serves the JSON API and the web app; `orbit mcp` is a stdio MCP server with two tools, `orbit_read` and `orbit_write`; the `orbit` CLI runs commands in a shell. Each works on the data folder directly or, with `ORBIT_MODE=remote`, against a server.
- **The web app** (`web/`) is React with zustand, built by Vite. The full edition talks to `orbit run`; the browser edition at [orbit.starscape.app/app/](https://orbit.starscape.app/app/) runs the whole core in the page over IndexedDB, offline once loaded.

[Architecture](docs/ARCHITECTURE.md) has the map, the contracts and how to write an adapter of your own.

### Runtime libraries

What `npm install` brings, and what each is for:

| Library | For |
| --- | --- |
| [`hono`](https://hono.dev) | The JSON API's routes. The same app answers `orbit run`'s requests and, in the browser edition, the page's own. |
| [`@hono/node-server`](https://github.com/honojs/node-server) | Serves that app on Node's HTTP server for `orbit run`. |
| [`@modelcontextprotocol/server`](https://github.com/modelcontextprotocol/typescript-sdk) | The MCP protocol for `orbit mcp`: the handshake, the tool list and the calls. |
| [`zod`](https://zod.dev) | Checks an imported board's file before anything is written. Loaded only when an import runs. |

React, zustand and the web app's other code are compiled into the bundle Orbit ships (`dist/full`), so they aren't installed at runtime. SQLite is Node's own `node:sqlite`.

## Boards

Make a board in **Board → New**, or let a connected agent run `boards new <name>` (`orbit boards new <name>` in a shell). A board's slug is its stable name. Every board lives in Orbit's data folder, whatever folder you or your agent work in.

Orbit never writes files into your repo. Agents learn Orbit from Orbit itself: the MCP instructions, `help`, and the guide. Put a project's rules for agents in the board's Agent Instructions (**Settings → AI**). Delete a board in **Settings → Data**; Orbit backs it up first.

### Agent use

AI is on by default (**Settings → AI**), where you also write Agent Instructions and copy the setup for your agent's app. Agents work the board through one command language, the same in every client: a shell runs `orbit view`, MCP clients get two tools (`orbit_read`, `orbit_write`) that take the same command lines, and other programs `POST /api/cmd`. Answers are short text built for models: one line per card, cards as `#12`, lanes by name. An agent learns the loop from the server: short instructions on connect, the board's rules and next steps with every card it takes, `help`, and the full guide ([`docs/AGENT_GUIDE.md`](docs/AGENT_GUIDE.md)). Set `ORBIT_AGENT_NAME` so the board shows who did what.

Day to day, move a card to **AI Ready** (the agent's `take` picks it up) or say "work on ticket 12" (`take #12`). The agent checks the card has enough context, asks if it doesn't, and hands finished work back in **Review**.

An agent picks a board by its slug. Starting MCP **makes no board**. With one board, commands use it; with several, name one (`view <board>`, `board#12`), let the repo name it (`orbit boards link <board>` writes a one-line `orbit.json` to commit, so every agent in the repo lands on it), or set a default with `orbit boards use <board>` in a terminal (for every folder on this computer) or `ORBIT_BOARD`. Over MCP, `boards use` chooses a board for that session only. See [MCP setup](docs/MCP_SETUP.md) and [the agent protocol](docs/AGENT_PROTOCOL.md).

## Storage, backup, and moving machines

By default Orbit uses `~/.starscape/orbit` (each Starscape product keeps its own folder under `~/.starscape`), made readable by you alone when Orbit creates it:

```text
DATA_DIR/
  registry.db                         the boards: ids, slugs, and each board's folder
  boards/<slug>/board.db              one SQLite database per board
  boards/<slug>/attachments/          image bytes, beside the database
  boards/<slug>/artifacts/            a card's markdown files (plans, handoffs)
  backups/boards/<board id>/          a copy of a board before it is replaced or deleted, and one a day
                                      after writes; the newest 30 are kept, each made of:
    <time>-<reason>-<slug>.board.db     the database
    <time>-<reason>-<slug>.files/       its attachments/ and artifacts/, beside the database
    <time>-<reason>-<slug>.board.db.json  what it holds
  backups/registry/                   the same for the list of boards
  exports/                            saved exports
```

A board keeps its folder when its slug changes, and a new board whose folder name is taken gets `<slug>-2`. The registry names folders, not full paths, so a whole data folder can move.

To move boards between machines, choose **Board → Export → Include attached images → Export All** to download a ZIP of `.orbit.json` snapshots. **Settings → Data → Version and updates → Back up all boards** downloads the same ZIP, images included. Import the ZIP on the other machine with **Import a board** on an empty install (or Board → Export → Import boards later). A single `.orbit.json` works too. **Matching slugs replace existing boards**, so take a backup before importing into an Orbit that has boards. Snapshots made without images keep the images' names but not their bytes. After importing, check the board and card counts and a few images.

Orbit's own copies hold a board's database and its images and markdown files together, so a deleted or replaced board comes back whole. A copy's files are hard links to the board's files, so an image that never changes takes no more disk in thirty copies than in one; where links aren't possible (another disk, a file system without them) the files are copied, and the copy's `.json` says which (`how`: linked, copied or mixed). The files folder of a copy goes with its database when old copies are cleaned up. If a copy's files couldn't be kept, Orbit logs it and keeps the database copy anyway. These copies sit on the same disk as the boards: they cover a mistake, not a dead disk. Back up the **whole data folder**, `backups/` and the images included, somewhere else too, and copy it with a tool that keeps hard links (`rsync -aH`, `tar`) or accept that each linked image is stored once per copy. If you change the data folder, give it to the server and MCP alike (`DATA_DIR=/path/to/data orbit run` on Unix; `$env:DATA_DIR='C:\path\to\data'; orbit run` in PowerShell).

### Restoring a copy

Restoring is putting a copy back, with Orbit stopped (`orbit run`, and any `orbit mcp` or CLI process):

1. Open `backups/boards/<board id>/` and pick a copy: `<time>-<reason>-<slug>.board.db`, with a `.files/` folder of the same name beside it.
2. Copy the database to the board's folder as `boards/<folder>/board.db` (the folder is the board's own under `boards/`; the slug it was made with, unless that was taken). Delete `board.db-wal` and `board.db-shm` there if they exist.
3. Copy what is inside the `.files/` folder (`attachments/` and `artifacts/`) into the same board folder, beside `board.db`. Copy, don't move: the files in the copy stay as they are.
4. Start Orbit and open the board.

A board that was deleted is also off the list. Orbit copied the list before it deleted the board: put `backups/registry/<time>-pre-board-delete.registry.db` back as `registry.db` (delete `registry.db-wal` and `registry.db-shm`), then do steps 2 and 3 in a new `boards/<folder>/`. That puts the list back as it was then, so first copy the whole data folder, and expect boards made after it to leave the list. To keep them, export them first.

## On a server

Orbit is one Node process and its data folder, so the simplest reliable way to run it on a VPS is as a system service. Linux's service manager, systemd, starts it at boot, restarts it if it stops, keeps its logs, and locks it down nearly as tightly as a container would.

### As a service (recommended)

As root, with Node installed:

```sh
npm install -g @starlove/orbit
useradd --system --home-dir /var/lib/orbit --shell /usr/sbin/nologin orbit
command -v orbit    # the path for ExecStart below
```

Save this as `/etc/systemd/system/orbit.service`, with that path in `ExecStart`:

```ini
[Unit]
Description=Starscape Orbit
After=network-online.target
Wants=network-online.target

[Service]
User=orbit
ExecStart=/usr/local/bin/orbit run --port 13701
Environment=NODE_ENV=production
Environment=DATA_DIR=/var/lib/orbit
StateDirectory=orbit
StateDirectoryMode=0700
Restart=on-failure
RestartSec=5
MemoryMax=512M
# Locked down: a read-only system, no home folders, no new privileges.
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
RestrictNamespaces=yes
RestrictRealtime=yes
LockPersonality=yes
ProtectClock=yes
ProtectHostname=yes
ProtectProc=invisible
CapabilityBoundingSet=
SystemCallArchitectures=native
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
UMask=0077

[Install]
WantedBy=multi-user.target
```

Then run `systemctl enable --now orbit` and check it with `curl http://127.0.0.1:13701/api/health`. Its logs are in `journalctl -u orbit`. Boards live in `/var/lib/orbit`: back up that whole folder.

Orbit listens on 127.0.0.1 only. Reach it through a private tunnel, never a public address: `ssh -N -L 13701:127.0.0.1:13701 you@server`, then open `http://localhost:13701`; or, on a tailnet, `tailscale serve --bg --https=13701 http://127.0.0.1:13701` (never Funnel). Agents on the server talk to it over HTTP: `ORBIT_MODE=remote ORBIT_API_URL=http://127.0.0.1:13701 orbit mcp`, or the same variables for the `orbit` command. An app that takes a remote MCP server connects to `http://127.0.0.1:13701/mcp?agent=<your name>`, which names it on the board ([MCP setup](docs/MCP_SETUP.md) has the rest).

Behind a reverse proxy that serves Orbit under a path and keeps that path in the request (`https://example.com/orbit/...` reaching Orbit as `/orbit/...`), set `ORBIT_BASE_PATH=/orbit`: the app, the API, `/mcp` and `llms.txt` all answer under it, and anything outside it answers 404. A proxy that strips the path needs nothing: the web app finds its API from the page's own address.

To update Orbit, run `npm install -g @starlove/orbit@latest`, then `systemctl restart orbit`. Take Node's security releases as they come, the same way you installed Node, then restart the service.

### Docker (optional)

Orbit ships a `Dockerfile`, and Starscape's own Orbit runs in a locked-down container. From a source checkout, build the web app and the server first, then the image, and publish it only on **127.0.0.1**, with data kept on the host (`/data` in the container):

```bash
npm run build:bundle && npm run build:node && docker build --pull -t orbit .
docker run -d --name orbit --restart unless-stopped -p 127.0.0.1:13701:13701 -e HOST=0.0.0.0 -v ~/orbit-docker-data:/data orbit
```

`HOST=0.0.0.0` lets Docker's port mapping reach the server inside the container; the `127.0.0.1` in `-p` keeps it off your network. Behind a reverse proxy with its own domain, add `-e ORBIT_ALLOWED_HOSTS=orbit.example.com`: Orbit answers only names it knows (IP addresses, `localhost`, full `*.ts.net` names and `HOST`'s), and 421 to the rest, a short tailnet name or a `.local` name included, which go in `ORBIT_ALLOWED_HOSTS` too. Orbit on the host and Orbit in Docker have separate data folders this way; share one only if you understand what two processes on one folder mean for your file system. The image carries its own Node, so rebuild it with `--pull` when Node ships a security release.

### Security

Orbit's HTTP API serves **one trusted person and their agents**; it has no accounts. Keep Orbit's address private, the one agents on other computers use included: Orbit doesn't sign in remote clients, so anyone who reaches it owns your boards. Do **not** put it on a public address, rely on separate SQLite files to keep people apart, or treat a login page in front of it as hosted-service authorization. `HOST=0.0.0.0` deliberately opts into listening on the network; use it only inside a protected network. The API sends no CORS headers and refuses browser requests that come from another site (Fetch Metadata, falling back to `Origin`), so a web page you visit can't read or drive your boards through your browser; that adds to keeping the server private, it doesn't replace it. The app also refuses to be framed by other sites, sends a script policy that runs only its own scripts, and never shows an attachment as a page: images are PNG, JPEG, GIF, WebP or AVIF, and anything else (an SVG a shared board brought) is offered as a download. `orbit run` answers only a browser that reached it by an IP address, `localhost`, a full tailnet name (`*.ts.net`) or the name in `HOST`; any other name goes in `ORBIT_ALLOWED_HOSTS` (comma-separated), or Orbit answers 421: a reverse proxy's own domain, and also a short tailnet name (`http://mybox:13701`), a `.local` name or a name your LAN's DNS gives. That stops a DNS rebinding, where another site's name is pointed at your computer. Agents never see the server's folders, the board's private notes, or comments a person hid from AI. Accounts, board-scoped agent tokens and hosted multi-user Orbit are future work, not part of this setup.

For updates and moving from 1.x, see [updating](docs/UPDATING.md).

## License

AGPL-3.0. See [LICENSE](LICENSE).
