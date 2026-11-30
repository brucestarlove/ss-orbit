# MCP setup

The easiest path is to ask your agent: "Install Starscape Orbit and use it to manage this project. Setup: orbit.starscape.app/llms.txt". [`llms.txt`](../llms.txt) has the registration command or config for each client.

To do it by hand, use **Settings → AI** in the web app: say whether your agent has a shell or is an app that uses MCP, choose the app, then copy its setup (some apps also get an "Add to" link that does it in one step). The config tells the client how to start Orbit's MCP helper (`orbit mcp`). It does **not** copy board data or markdown files into the agent.

1. Start Orbit with `orbit run` and create/import a board in the browser (or let the agent run `boards new <name>`). No repository is required.
2. Copy the generated command or config in Settings → AI into your app (Claude Code, Codex, Cursor, VS Code, Claude Desktop, Hermes Agent, OpenCode and about thirty more are listed, each with where its setup goes), or use the generic shape for another MCP app; restart that app.
3. The agent gets two tools, `orbit_read` and `orbit_write`, each taking one command line (`view`, `take`, `finish #12`; long text in `text`). It learns the workflow from the server: `initialize` returns short instructions, `take` returns the card with the board's rules and next steps, `help` lists every command, and the `orbit://guide` resource holds the full guide ([`AGENT_GUIDE.md`](AGENT_GUIDE.md)). Set `ORBIT_AGENT_NAME` in the client's environment so the board shows who did what.
4. Agents with a shell need no MCP at all: the same commands run as `orbit view`, `orbit take`, `orbit finish 12 -m "..."`.

A desktop app that can't see your shell's `PATH` can start the server by full paths: the command is `node` (the output of `command -v node`), and the arguments are `["<output of npm root -g>/@starlove/orbit/lib/cli/orbit.js", "mcp"]`. The snippet in Settings → AI says the same for your install.

## Apps that connect to an MCP address (`/mcp`)

`orbit run` also answers MCP over HTTP at `/mcp` (MCP's Streamable HTTP), for an app that takes a server's address instead of a command to start. It is the same server as `orbit mcp`: the same two tools, instructions and answers.

- **The address:** `http://127.0.0.1:13701/mcp?agent=<name>` on the computer Orbit runs on, or the server's private address from another computer (its `https:` address under `tailscale serve`, for example).
- **Who it is:** a request to `/mcp` is always an agent. `?agent=<name>` names it on the board (an app that can set headers may send `x-orbit-agent-name` instead); with neither, it shows as "agent". Give each app its own name so the board says who did what.
- **Which board:** add `&board=<slug>` to start on one board; `view <board>` and `board#12` work as they do everywhere.
- **Where it reaches:** the app connects from wherever it runs. A desktop app or an agent on your computer or tailnet reaches a private Orbit; a web chat app (ChatGPT or Claude on the web, Le Chat) connects from its maker's servers, which a private Orbit never lets in. Don't put Orbit on a public address to make that work: Orbit has no accounts, so anyone who reaches it owns your boards.

## Local board selection

Local MCP and the web runtime must use the **same `DATA_DIR`** (default `~/.starscape/orbit`). Board databases live in `DATA_DIR/boards/<slug>/board.db` with attachments beside them, not in a code repo. The directory an agent starts in never chooses or creates a board. If there is exactly one local board, that board is the session fallback. For multiple boards, `view <board>` chooses one for the session, `--board <slug>` or `board#12` names one per command, `ORBIT_BOARD` sets one per agent, and `boards use <board>` sets the default for every folder and agent on this computer.

Orbit writes no files into a repo. A project's rules for agents belong in the board's Agent Instructions (Settings → AI), which `take` and `journal` hand to every agent.

## Remote mode and privacy

Set `ORBIT_MODE=remote`, `ORBIT_API_URL=<private server origin>`, and preferably `ORBIT_BOARD=<slug>` for a remote MCP client or the `orbit` CLI. Both send the same commands to the server's `POST /api/cmd` instead of opening local SQLite, and refuse to start without `ORBIT_API_URL`. This does **not** add authentication: the current Orbit HTTP server is single-trust-domain and must be reachable only through an operator-controlled private access boundary. Never point remote MCP at a public multi-user instance without a real per-board authorization layer. `ORBIT_API_TOKEN` is for an Orbit run by a host with accounts (Starscape's hosted Suite): remote mode sends it as `Authorization: Bearer <token>`, and a computer's own `orbit run` needs none. With it set, Orbit sends it only to an `https:` address, or over plain `http:` to this computer or a tailnet address, which stays private only while Tailscale is connected: use the server's `https:` address (`tailscale serve`) when you can.

The MCP process can hold SQLite handles open (especially on Windows). Stop Orbit and restart the AI client before moving or deleting a board. AI clients may send ticket context to their own providers when instructed; connect only clients you trust.
