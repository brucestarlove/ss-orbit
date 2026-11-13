# Updating Orbit

Your boards live in the data folder (`DATA_DIR`: `~/.starscape/orbit` by default, `/var/lib/orbit`
for the service in the README, `/data` in Docker), **outside** the app, so installing a new version never
touches them. Back them up first anyway: **Settings → Data → Version and updates → Back up all
boards** downloads one ZIP of every board with its images, and so does the board menu's **Export →
Include attached images → Export All**. Without that box ticked the ZIP keeps the images' names but
not their bytes.

---

## From 1.x, or the 2.0 preview, to 2.0

Orbit 2.0 is a rebuild: a new core over a storage contract, a database layout of its own, and an
agent surface of one command language. It doesn't open an older Orbit's data folder. Pointed at
one, `orbit run`, `orbit mcp` and the CLI stop with one message and exit, and change nothing in it.
2.0 keeps its boards in a folder of its own, `~/.starscape/orbit` (`~/.orbit` was 1.x's and the
2.0 preview's), and `orbit migrate` brings the old boards over into it; the old folder is only read.

### The steps

These steps work from any 1.x release (1.0 to 1.4) and from the 2.0 preview, for a global npm
install. A git checkout, a server and Docker follow below.

1. **Update:** stop the old Orbit and every MCP server or `orbit` command using its folder, then
   install 2.0:

   ```sh
   npm i -g @starlove/orbit@2
   ```

2. **Bring your boards:**

   ```sh
   orbit migrate
   ```

   - It reads your old folder, `~/.orbit`, and never changes it.
   - It brings every board, card, comment, image and journal entry, keeps every card's number, and
     checks each one against the original before it says it's done.
   - Boards a 1.x kept inside a project (`.orbit/`) come too, and the report names the project each
     board was used for.
   - Kept your boards somewhere else? Name the folder: `orbit migrate <old folder>`.

   It prints each board with what came and anything that couldn't. Running it again changes
   nothing. Until you run it, `orbit run`, the app's welcome and agents' first answer say your old
   boards are waiting. If you made a board in 2.0 first, the old boards join it, unless one has the
   same name or id: then nothing changes, and `orbit migrate` names each such board with its cards
   on both sides and what to run.
3. **Start Orbit:** `orbit run`. Open the board and look: the cards, a few images, a plan or two.
   If you had set `DATA_DIR` to `~/.orbit` (in your shell's profile, a service, or an agent's MCP
   entry), take it out: 2.0 finds `~/.starscape/orbit` by itself, and agents' `orbit mcp` does too.
4. **Reconnect your agents** the 2.0 way: `orbit mcp` (Settings, AI shows the setup for your app).
   Setups made by 1.x still start, whether `orbit init` or Settings made them, until Orbit 3.0.
   ("What changed for agents" below has the details.)
5. **Tidy your projects:** 1.x wrote `SKILL-ORBIT.md` and an Orbit block in `AGENTS.md` into the
   projects it set up. Remove them, and give your agent the one sentence from Settings, AI instead.

The old folder stays exactly as it was; delete it when you're sure. To stay on 1.x instead:
`npm i -g @starlove/orbit@1`.

### A git checkout

A checkout of 1.x, as 1.x's README set it up (`pnpm link --global`), updates in place. Run the
steps above with these in place of step 1's install:

```sh
git pull
pnpm install
npm run build:bundle && npm run build:node   # the web app into dist/full, the server into lib/
pnpm link --global                           # again: 2.0's bin is lib/cli/orbit.js
```

### A server (systemd)

An Orbit run as a service has its boards in its `DATA_DIR`. Bring them into a new folder, then point
the service at it. For the service in the README (`/var/lib/orbit`, user `orbit`), as root:

```sh
systemctl stop orbit
npm install -g @starlove/orbit@2
install -d -o orbit -g orbit -m 0700 /var/lib/orbit-2
sudo -u orbit -H orbit migrate /var/lib/orbit --to /var/lib/orbit-2
```

Then, in `/etc/systemd/system/orbit.service`, set `Environment=DATA_DIR=/var/lib/orbit-2` and
`StateDirectory=orbit-2`, and run `systemctl daemon-reload && systemctl start orbit`. Agents on the
server that start their own `orbit mcp` need `DATA_DIR=/var/lib/orbit-2` too; those that use
`ORBIT_MODE=remote` need nothing.

### Docker

1.x's `orbit docker` kept its boards under the project's `.orbit/docker-data`. Bring them over on the
host, into the folder the 2.0 container will use:

```sh
orbit migrate <repo>/.orbit/docker-data --to ~/orbit-docker-data
```

Then build and start 2.0's image as the README's Docker section says, with `-v
~/orbit-docker-data:/data`. A board the report says it couldn't find (its registry named a path
inside the old container) comes over from its export: export it from the old Orbit and run
`orbit migrate <export> --to <new folder>`.

**Another folder.** An old Orbit that kept its boards somewhere else (a server's `DATA_DIR`) takes
the folder's name: `orbit migrate <old folder>` brings them into `~/.starscape/orbit` while it holds
no board yet. Into a new folder you choose, take the long form: `orbit migrate <old folder> --to
<new folder>`. The new folder must be new, empty or Orbit's own with no board yet, and can't be
inside the old one. Then point Orbit at it everywhere it runs: the server (`DATA_DIR=<new folder> orbit run`, or
`Environment=DATA_DIR=...` in a service), your shell (`export DATA_DIR=<new folder>` in your
profile), and each agent's MCP entry (an `env` of `DATA_DIR=<the full path>`; Settings → AI gives
the snippet with it once the server runs on that folder).

What comes along: every board with its id, slug and settings, every card with its number, lanes,
labels, comments (hidden ones stay hidden), relations, review verdicts, the journal, the history,
images byte for byte, and each card's markdown files. Each board is checked against the old one
before the migration says it's done.

What the report may say:

- **A card's file link pointing outside Orbit's folder** (a plan in a repo, say) is left empty, with
  a line naming the card: 2.0 reads only files it holds. Links into a board's own files, and 1.x's
  `dispatch-runs` files, come along.
- **A 1.x board's project folder** isn't kept: 2.0 boards have none. A repo names its board instead,
  in a one-line `orbit.json` you commit:

  ```sh
  orbit boards link <board>
  git add orbit.json && git commit -m "Name this repo's Orbit board"
  ```

  Every agent working in that repo then lands on that board.
- **A 1.x board kept in a repo** (its registry names `<repo>/.orbit/board.db`, or, for a repo's later
  boards in 1.0, `<repo>/.orbit/boards/<slug>/board.db`) comes along with its images and markdown
  files from that `.orbit` folder, which is only read; the report says where it came from.
- **A board whose file is gone** from the old folder is named and skipped; the rest come. To bring
  it, export it from the old Orbit (`npx @starlove/orbit@1`, or the 2.0 you had) and name the export
  beside the folder: `orbit migrate ~/.orbit harbor.orbit.json`.
- **An image kept as a file to download** (an SVG, or a file whose bytes aren't the image type it
  claims): 2.0 shows PNG, JPEG, GIF, WebP and AVIF images only, since an SVG can carry script. The
  file comes along byte for byte, and the card offers it as a download.
- **A file Orbit won't read** is named with the reason it found and the way to bring it, and
  counted: a board file, image or markdown file that is itself a symlink; an image whose path
  leaves its board's attachments; a `-wal` or `-shm` that isn't a plain file; a board file the
  registry names outside the old folder that isn't a `.orbit/board.db`, or can't be reached. A
  board's folder reached through a symlink is read only when its real path is inside the old
  folder or is a `.orbit` folder (the report names that path), and its images and markdown files
  must be inside that folder. A slug
  that isn't one is made one, and said.

You can also migrate from exports: `orbit migrate harbor.orbit.json side.orbit.json` takes
snapshots made by 1.x or 2.0 (with images or without; without, the cards keep the images' names
only), and the old browser preview's own export.

### What changed for people

- **Images** are PNG, JPEG, GIF, WebP and AVIF. 2.0 no longer takes SVG (nor BMP): an SVG can carry
  script, and a board someone sends you could carry one. An SVG an import or the migration brings,
  or one already stored, is kept as a file the card offers to download, never shown.
- **The names Orbit answers to.** `orbit run` answers a browser that reached it by an IP address,
  `localhost` (or `*.localhost`), a full tailnet name (`*.ts.net`) or the name `HOST` names. Any
  other name goes in `ORBIT_ALLOWED_HOSTS` (comma-separated), or Orbit answers 421 with a line
  saying so: a reverse proxy's own domain (Caddy, nginx), and also a short tailnet name (MagicDNS's
  `mybox`, as in `http://mybox:13701`), a `.local` name (`mybox.local`) or a name your LAN's DNS
  gives:

  ```sh
  ORBIT_ALLOWED_HOSTS=orbit.example.com,mybox,mybox.local orbit run
  ```

  This is what stops a DNS rebinding: a page of another site, its name pointed at your computer,
  would otherwise look to Orbit like its own page.

### What changed for agents

- **Two MCP tools.** Agents get `orbit_read` and `orbit_write`, each taking one command line (`view`,
  `take`, `finish #12`). 1.4's per-operation `board_*` tools are gone. An agent reconnects as it is;
  the server teaches it the rest. A server 1.x's `orbit init` added (`node .../src/cli/orbit.js mcp
  --cwd <repo>`) still starts, as 2.0's `orbit mcp`. Re-add it as `orbit mcp` when convenient, once for
  your user: `claude mcp add --scope user orbit --env ORBIT_AGENT_NAME=claude -- orbit mcp` in Claude
  Code (other apps: in the app, Help, then Connect your agents), then remove the old one. A server
  copied from 1.x's Settings, AI (`node .../src/mcp-server.js`, the project in `PROJECT_ROOT`)
  starts the same way, as `orbit mcp` for that project. Both old paths keep working until Orbit 3.0.
- **The repo files 1.x wrote.** Delete `SKILL-ORBIT.md` and the `AGENTS.md` section 1.x wrote (between
  `<!--ORBIT-->` and `<!--/ORBIT-->`): they teach the old tools. In their place, one sentence in
  `AGENTS.md` (or `CLAUDE.md`), with your board's slug:

  ```text
  Use Orbit for this project's tasks, on the board <board>: run orbit help to learn it,
  and name the board in commands (orbit view <board>, <board>#12) unless the repo's
  orbit.json names it.
  ```

- **Commands that went:** `orbit init` and `orbit reset` (boards live in Orbit, not in a repo: make
  one with `orbit boards new <name>` or in the app), `orbit dispatch` (agents take cards themselves
  with `orbit take`) and `orbit docker` (build the `Dockerfile`; see the README). Each answers with
  its replacement in one line.
- **`orbit boards use <board>`** in a terminal saves this computer's default board, for every folder;
  1.x kept it for one command. Over MCP it still chooses a board for that session only.

### The browser preview

The old browser preview's board (at orbit.starscape.app before 2.0) comes into the new browser
edition by itself, once, if you changed it; the old copy stays in your browser untouched. If you never
changed it, the new edition starts with its own welcome board.

### Node

Orbit 2.0 needs Node 22.16 or newer, and 24 is recommended: its search is SQLite's full-text search,
which Node's own SQLite has from 22.16 (not 23). `orbit` says so on an older Node. Node 22's security
support ends on April 30, 2027, and the first Orbit release after that needs Node 24. Take Node's
security releases as they come (nodejs.org lists them), then restart Orbit.

---

## Updating 2.0

Orbit checks GitHub for a newer version and shows it in the app: a dot on the **Settings** button, a
one-time toast on load, and a **Version and updates** section at the top of **Settings → Data** with the
current version, **Check now**, **Back up all boards**, and the commands for your install.

### Global npm install

```sh
npm install -g @starlove/orbit@latest
# then restart Orbit: systemctl restart orbit, for the service in the README
```

### A git checkout

```sh
git pull
pnpm install
npm run build:bundle && npm run build:node   # the web app into dist/full, the server into lib/
# then restart Orbit (your service, or node lib/cli/orbit.js run)
```

`orbit run` serves the built `dist/full`, so a `git pull` alone shows no new screens.

### Docker

No image is published to a registry yet, so update by rebuilding from source. `--pull` brings the
image's Node up to date too:

```sh
git pull
npm run build:bundle && npm run build:node
docker build --pull -t orbit .
docker rm -f orbit        # then start it again with the README's `docker run`
```

Your boards persist in the `/data` volume across the rebuild.

---

## One-click self-update (opt-in, advanced)

If you run Orbit from a git checkout **under a process supervisor that restarts it**, you can turn on
an **Update now** button that pulls, rebuilds and restarts for you.

Set `ORBIT_SELF_UPDATE=1` in the server's environment. The button then appears in the Version &
Updates card whenever an update is available and calls `POST /api/update`, which runs
[`scripts/update.sh`](../scripts/update.sh). Without the flag the route answers `404` and the button
stays hidden.

The script pulls, reinstalls, builds the web app and the server, writes a log to
`DATA_DIR/update.log`, then asks the server process to exit so the supervisor restarts it on the new
build. **It only works if something restarts the process**; otherwise Orbit stops and you start it
yourself.

It needs a git checkout the service can write to, so the locked-down service in the README doesn't
allow it as is. To use it, keep the checkout outside `/home` (say `/opt/orbit`, owned by the `orbit`
user) and change the README's unit:

```ini
WorkingDirectory=/opt/orbit
ExecStart=/usr/bin/node lib/cli/orbit.js run --port 13701
Environment=ORBIT_SELF_UPDATE=1
ReadWritePaths=/opt/orbit
Restart=always
```

`Restart=always` is what turns the script's exit into a clean restart on the updated code.

---

## Configuration

| Env var | Default | Purpose |
| --- | --- | --- |
| `ORBIT_UPDATE_CHECK` | on | Set `0` to turn the update check off. |
| `ORBIT_UPDATE_TTL` | `60` | Minutes the server keeps GitHub's answer. |
| `ORBIT_UPDATE_BRANCH` | `master` | The branch whose `package.json` version is read. |
| `ORBIT_GITHUB_TOKEN` | none | An optional token, for a private fork or a higher rate limit. |
| `ORBIT_SELF_UPDATE` | off | Set `1` to turn on `POST /api/update` (the person's own app only; an agent is refused). |
| `ORBIT_ALLOWED_HOSTS` | none | Names `orbit run` answers to beside IP addresses, `localhost`, `*.ts.net` and `HOST`'s: a reverse proxy's domain, a short tailnet name, a `.local` or LAN name. Comma-separated. |

The server asks GitHub's contents API (not the raw CDN), so the answer isn't cached upstream; how
fresh it is follows `ORBIT_UPDATE_TTL`, and **Check now** skips it (`/api/version?refresh=1`).
