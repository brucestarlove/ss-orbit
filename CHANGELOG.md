# Changelog

## 2.0.0 (2026-11-14)

Orbit 2.0 is a new Orbit, rebuilt from the ground up. It is faster for you and cheaper for your agents. It is calmer to look at, and safer to run. Your boards come with you in one command.

### Highlights

- **One home for your boards.** Orbit 2.0 keeps every board in `~/.starscape/orbit`, the first of the Starscape apps to live under `~/.starscape/`.
- **Coming from 1.x?** One command brings your boards over: `orbit migrate`. It only reads your old files and checks every card when it's done. See "Coming from Orbit 1.x" below.
- **Agents speak one small language.** Two MCP tools (`orbit_read` and `orbit_write`), the `orbit` command in a terminal, and `POST /api/cmd` all take the same short commands: `orbit view`, `orbit take`, `orbit finish 12 -m "..."`.
  - An agent connected to Orbit spends about 600 tokens before it does anything, where 1.4's 27 tools cost about 6,200.
  - Answers are a line per card.
- **Live, for everyone.** When an agent moves a card, the board you're looking at now moves with it, whether the agent used MCP, the terminal or the web.
- **Faster.**
  - Changes appear on the board in about a tenth of a second.
  - An agent's view of a 1,000-card board takes about 11 ms.
  - The MCP server starts in under half a second.
  - A first visit downloads 34 KB of fonts instead of 1.8 MB.
- **Connect your agents in a few clicks.** Settings, AI lists 36 agent apps, where 1.4 listed six: Claude Code, Codex, ChatGPT desktop, Cursor, VS Code with Copilot, Claude Desktop, OpenClaw, Hermes Agent, OpenCode and more.
  - Each app gets the setup its maker documents. Cursor, Kiro, LM Studio, TRAE and Visual Studio get an "Add to" button.
  - Agents that have a shell need no setup at all: tell them one sentence.
- **A repo can name its board.** Run `orbit boards link <board>` in a project and commit the small `orbit.json` it writes. Agents working there then use that board unless they name another.
- **The browser edition grew up.** orbit.starscape.app/app now runs the same Orbit as the app on your computer: several boards, live between your tabs, and it works offline once loaded.
- **Calmer to look at.**
  - Mona Sans everywhere by default; every other font is still in Appearance.
  - Settings is one flat page per tab.
  - The AI tab leads with a single switch: AI on this board.
  - Every section of a card folds away, and stays folded on every card until you open it again.
  - A card's description is its own editor: click it and write.
- **The Journal can forget.** Your board's decisions and lessons, which agents read as its memory. Strike an entry to take it out of their context, as before. New: strike it, then Delete, to remove it for good.

### Coming from Orbit 1.x

These steps work from any 1.x release (1.0 to 1.4) and from the 2.0 preview.

1. **Update:** stop the old Orbit and its MCP servers, then `npm i -g @starlove/orbit@2`
2. **Bring your boards:** `orbit migrate`
   - It reads your old folder, `~/.orbit`, and never changes it.
   - It brings every board, card, comment, image and journal entry, keeps every card's number, and checks each one against the original.
   - Boards a 1.x kept inside a project (`.orbit/`) come too, and the report names the project each board was used for.
   - Kept your boards somewhere else? Name the folder: `orbit migrate <old folder>`.
3. **Start Orbit:** `orbit run`
4. **Reconnect your agents** the 2.0 way: `orbit mcp` (Settings, AI shows the setup for your app). Setups made by 1.x still start, whether `orbit init` or Settings made them, until Orbit 3.0.
5. **Tidy your projects:** 1.x wrote `SKILL-ORBIT.md` and an Orbit block in `AGENTS.md` into the projects it set up. Remove them, and give your agent the one sentence from Settings, AI instead.

The full guide, including servers and Docker, is in [`docs/UPDATING.md`](docs/UPDATING.md).

**Staying on 1.x?** It keeps its promise of no outside runtime libraries in its server, CLI and MCP: `npm i -g @starlove/orbit@1`.

### What changed, and what's gone

- **Orbit 2.0 uses a few well-known libraries:** Hono, zod and the official MCP SDK. 1.x keeps to Node's built-ins on its own line.
- **Node 22.16 or a later 22, or Node 24 and newer** (24 recommended). Orbit's search needs SQLite's full-text search, which Node has from 22.16 (not in 23).
- **Removed commands:** `orbit init`, `orbit reset`, `orbit dispatch` and `orbit docker`. Each one now says what replaced it.
- **Repo files gone:** Orbit no longer writes `SKILL-ORBIT.md` or other files into your repos.
- **MCP tools replaced:** 1.4's 27 `board_*` tools are replaced by the two tools above.
- **2.0 doesn't open 1.x data in place.** It says so, changes nothing, and points you to `orbit migrate`.
- **Images:** PNG, JPEG, GIF, WebP and AVIF show on cards. SVG and BMP files are kept as downloads.

### Safer

Three rounds of security review went into 2.0:
- Files you attach are served so they can never run as a page.
- Orbit answers only the addresses it serves, so a hostile web page can't reach it through your browser.
- A strict content policy guards the app.
- `orbit migrate` reads only your old boards' own folders, and follows no link out of them.
- Agents can't replace or delete boards, delete journal entries, or update Orbit; those stay your call.

Running Orbit behind your own domain? List it in `ORBIT_ALLOWED_HOSTS`.

### Your data

- Every board is its own SQLite file.
- Orbit copies each board, with its images and files, once a day when it changes, and before it is replaced or deleted, keeping the newest 30 copies.
- Your boards stay on your computer unless you put Orbit on a server yourself. The one thing Orbit asks the internet is whether a newer version is out.

## 1.0.0 (2026-05-19)

Orbit 1.0 is the first Orbit: a kanban board that you and your agents share, kept in one SQLite file beside the code it tracks.

### Highlights

- **A board in your repo.** `orbit init` makes the board in the project's `.orbit` folder, writes `SKILL-ORBIT.md` and adds a pointer to it in `AGENTS.md`, so agents know how to use the board. `orbit init --example` adds cards to learn on.
- **One small service.** `orbit serve` opens your boards at `http://localhost:3337`, and `orbit docker` runs the same app in a container. A board made in another repo joins the board picker without a restart.
- **Built for agents.** Turn on **Enable AI** in Settings, AI, and Orbit adds the AI Ready, In Progress and Review lanes.
  - Agents connect over MCP. Settings gives the setup for Claude Code, Cursor, Codex, OpenCode, OpenClaw and other MCP apps.
  - An agent claims the next ready card and reads its context, skipping blocked cards.
  - When it's done, it completes the card with a summary, which moves it to Review. When it needs you, it stops at a checkpoint with a question.
- **Your project's memory.** Agent instructions that every agent reads first, and a Journal of the board's decisions and lessons.
- **Cards with shape.** Epics, features, tasks and bugs. An epic holds its cards, and a card can block another.
- **No outside runtime libraries.** The server, CLI and MCP use only Node's built-ins, `node:sqlite` among them. Node 22 or newer.
- **Take a board with you.** Settings, Repository exports a board as a `.orbit.json` snapshot, which another Orbit imports. The browser preview at orbit.starscape.app opens one too.

Orbit 1.0 was published under the MIT License. Orbit has been AGPL-3.0 since 1.0.5. On npm, the first version is 1.0.1, published the same night.
