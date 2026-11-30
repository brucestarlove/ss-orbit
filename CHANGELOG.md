# Changelog

## 2.0.6 (2026-12-01)

Orbit 2.0.6 tells you when something needs you and shows you what changed. A bell counts what waits on you, a change from an agent or another tab glows on its card, and a new top bar and quick menu put search, New Card and each board's links within reach. The board swipes a lane at a time on a phone. Apps that host Orbit get MCP over HTTP at `/mcp`, a base path, an API token and a home address. Update every Orbit you run. Orbit 2.0.5 was never published on its own, so coming from 2.0.4, read its section below too: it closes a hole in how Orbit refuses requests from other websites.

### Highlights

- **A bell for what waits on you.** The top bar's bell counts what needs you: an agent's question, a card held for review. The count is gold. With nothing waiting and something new, the bell shows the purple unread dot instead. Opening the bell lists what's waiting first, then what's new, and marks it seen.
  - Orbit reads the counts again when you open the bell, when you come back to the tab and after the live updates for the board you're on. It never checks on a timer, so the other boards catch up when you open the bell.
  - The bell is in Orbit run on a computer or server. It isn't in the browser edition or inside another page's frame.
- **Changes glow.** A change you didn't make in this tab (an agent's, another tab's, your phone's) glows once on its card. In an open card, the part that changed glows. Nothing glows on first load or when Orbit catches up after a lost connection, and at most a dozen cards glow at once. With reduced motion on, the glow is a still teal ring that stays for two seconds.
- **The unread dot follows the glow.** A card changed by something other than this tab gets the purple unread dot. That includes your own change from another tab or device. An edit's message now names the fields it changed.
- **Lanes swipe on phones.** On a screen 640 px wide or less, the board moves one lane at a time and each lane stops in place, with a sliver of the next lane showing so you know there's more. Tablets and desktops keep the lane widths they had.
- **A new top bar.** Left to right: search, **New Card**, the board menu, the bell, **Settings** and Help, which is a question mark. From 801 px wide it fits on one row, and only the search box gives way. Press **N** when you aren't typing in a field to open **New Card**.
- **A new quick menu.**
  - The theme button sits left of **Edit**, with a **Suite** link before it. The link opens Starscape's Suite at suite.starscape.app in a new tab, in every edition. On a phone it is a star alone, and a long board name takes two lines at most.
  - The board's notes are one line under the title bar. Click it to open the notes where they are and type. The notes are for you: no agent command shows them, and **Settings → Notes** says Notes where it said Reminders.
  - The sections are **Sessions**, **Pinned Boards**, **Recent Boards** (every board you haven't pinned) and **Related Links**. Board rows no longer say where the board is kept: **Settings → Data** does, under **Board name**.
  - The **New card** row and **Use as my capture board** are gone. **New Card** in the top bar, and **N**, add a card. Nothing in the app sets a capture board for now.
- **Related Links belong to the board.** Everyone who opens the board sees the same links, on every device. The default link is Notes in Nebula.
  - To change them, choose **Edit** in the quick menu, then the pencil on **Related Links**. Each saved link has **Up** and **Down** arrows, left of its X, that move it in the list. A board holds up to 24 links, and only `http` and `https` addresses work. An address without the slashes after its scheme (`https:example.com`) is refused.
  - Known sites wear their own mark beside the link: GitHub, X and others. Orbit reads the site from the address alone and asks no one for anything. Other links keep the planet.
  - Only a person can change a board's links. An agent that tries is refused (`board_links_person_only`, 403), and no agent command shows the links.
- **Cards say it from their side.** In a card's related cards, each one reads **blocks**, **blocked by** or **relates to**, as seen from the card you have open. It used to say "blocks to" and "blocks from".
- **Title changes in Status History.** Renaming a card adds a row, "Title: old title → new title", with who and when. Renames made before 2.0.6 show too.
- **Open full only where there is something to open.** **Open full handoff** and **Open full report** show only on a card that has that link. A web link, a file in Nebula for example, opens in a new tab. A file kept with the board opens in the left drawer. The prompt that asked you to type a local path is gone: it never named anything Orbit could open.
- **Opaque drawers and dialogs.** Drawers and dialogs are solid, not see-through.

### For apps that host Orbit

These are for an app that embeds Orbit or serves it to people with accounts, such as Starscape's Suite. Orbit still has no accounts of its own: whoever reaches an `orbit run` address owns its boards, so keep it on a private address.

- **MCP over HTTP at `/mcp`.** `orbit run` answers MCP's Streamable HTTP, for an app that takes a server's address instead of a command to start. It is the same server as `orbit mcp`: the same two tools, instructions and answers.
  - A request to `/mcp` is always an agent. `?agent=<name>` names it on the board (a client that can set headers may send `x-orbit-agent-name`); with neither, it shows as "agent". `&board=<slug>` starts it on one board.
  - When Orbit holds too many sessions, it closes the one used longest ago first.
  - Web chat apps (ChatGPT or Claude on the web, Le Chat) connect from their makers' servers, which a private Orbit never lets in. Don't put Orbit on a public address to make them work.
- **`ORBIT_BASE_PATH`.** Behind a reverse proxy that serves Orbit under a path and keeps that path in the request (`https://example.com/orbit/...` reaching Orbit as `/orbit/...`), set `ORBIT_BASE_PATH=/orbit`. The app, the API, `/mcp` and `llms.txt` all answer under it, and anything outside it answers 404. The addresses in notifications and in the shared search answer start with the path. A proxy that strips the path needs nothing: the web app finds its API from the page's own address.
- **`ORBIT_API_TOKEN`.** For an Orbit run by a host with accounts. With `ORBIT_MODE=remote`, the `orbit` command and `orbit mcp` send it as `Authorization: Bearer <token>`. A computer's own `orbit run` needs none. Orbit sends it only to an `https:` address, or over plain `http:` to this computer or a tailnet address. A tailnet stays private only while Tailscale is connected, so use the server's `https:` address (`tailscale serve`) when you can.
- **`OrbitHost.home_url`.** The host's home page, such as the Suite's. Where the host gives it, the quick menu's **Suite** link goes there in this tab. In another page's frame, Orbit asks the page that frames it to go there and opens no tab. Without it, the link opens suite.starscape.app in a new tab.
- **Who made each change.** Every event Orbit records now carries `actor_id` and `actor_type` (`human` or `agent`), so two actors with one name stay apart. A person's change also carries the id of the browser tab it came from, which the web app sends as `x-orbit-tab`. Orbit keeps it only when it is 8 to 64 letters, digits, `_` or `-`, and never for an agent.
  - The live stream, its replay and `changes --json` give each change both. The text answers agents read don't change.
  - An older event without them reads as a person when it was by `local`, and as an agent otherwise.
  - An agent can't take the person's place: an agent named `local`, `owner` and the like shows as `agent local`, and control and direction-changing characters are taken out of an agent's name.

### Your data

- Related Links are stored with the board, in the board's own file. The storage format didn't change: Orbit 2.0.5 opens, edits and renames a board that has links, and keeps them. It doesn't show them.
  - A board export carries the links. Importing a board as a new board takes them and drops a bad link without refusing the file. Replacing a board takes the file's links, or keeps the board's own when the file has none, as an older export does.
  - Orbit's own copies of a board (daily, before a delete, before a replace) carry them.
  - The browser edition of an older Orbit drops the links when it replaces a board from a file.
- To update, back up first with **Settings → Data → Version and updates → Back up all boards**, then run `npm install -g @starlove/orbit@latest` and restart Orbit. The full guide is in [`docs/UPDATING.md`](docs/UPDATING.md).

### Fixed

- In Safari, Tab keeps focus inside the quick menu. Safari's Tab passes over buttons and links by default, which let focus slip out of the menu.
- Text in the quick menu, the first-run screen, Settings and code blocks can be selected in Safari.
- In the links editor, an arrow that goes grey after you press it hands focus to the next arrow, not to the pencil.
- **New Card** no longer pulls a description's first words into the title when its window opens late.

## 2.0.5 (2026-11-29)

Orbit 2.0.5 closes one hole in how Orbit refuses requests from other websites. Update every Orbit you run with `orbit run`, on your own computer or on a server.

### Security

- **A website you visit in Firefox can no longer write to your Orbit.** Orbit refuses requests that other websites make through your browser, since it has no accounts and whoever reaches it is its owner. In Firefox, a page could get past that check by writing part of the address in its encoded form (`/%61pi/` for `/api/`): it could add cards and replace a board, though it could never read one. Orbit now checks the address the request actually reaches. Safari and Chrome weren't affected. Every 2.0 release before this one has the hole.
  - Orbit keeps a copy of a board from before each replace, in the data folder under `backups/boards/`, so a replaced board can be brought back.

## 2.0.4 (2026-11-28)

Orbit 2.0.4 makes a card's link last and gives the whole app one look. A link to a card opens it wherever it has gone since. Every menu, list and dropdown looks and behaves the same way, and Orbit learns to work inside Starscape's Suite. Orbit 2.0.3 was never published on its own, so 2.0.4 carries its work too: coming from 2.0.0, read both sections.

### Highlights

- **Copy link.** A card's menu has **Copy link**, and so does the open card's header. The link opens that card wherever it is now:
  - moved to another lane or another board, it opens where it lives, and the address follows it;
  - deleted, or from another Orbit, a small **Card not found** box opens over the board, with **Back to the board**. A link never opens a different card.
  - Where the browser won't let a page use the clipboard (plain `http`, or a frame that isn't allowed to), Orbit copies another way and still says it copied.
- **One look for every control.**
  - Every dropdown is the browser's own, styled like the rest of Orbit: one arrow, set in from the edge. In Chrome 135 and later and Safari 27, the open list matches too. That includes the move dialog's **Lane** field, which in 2.0.3 was Orbit's own dropdown.
  - Menus and lists share one row style. In the card menu, **Move to**, **Priority** and **Type** mark the current choice with a check and a tint. In the move dialog, the board you pick wears the animated ring.
  - Plain buttons have the app's rounded corners instead of pill ends.
  - **Remove from epic**, **Remove relation**, **Remove label** and Help's **Close** are small outlined round buttons.
  - Every type and priority pill reads at a contrast of 4.5:1 or more, in both themes, the same on cards and in menus.
  - A message's close button sits inside the message, and the text never runs under it.
- **Long lanes.** A lane's cards scroll under its header, so its name, count and buttons stay clear and readable.
- **The card menu from the keyboard,** in every browser: focus a card and press **Shift+F10**, the menu key, or **Shift+Enter** (a Mac has neither of the first two). Each card's description says so to a screen reader.
- **Reduced motion.** With reduced motion on, Orbit turns transitions off instead of speeding them up, so a menu opened from the keyboard shows at once.

### For apps that host Orbit

These serve Starscape's Suite and any app that embeds Orbit. They use the Suite's shared formats.

- **Search across boards in the shared shape:** `GET /api/search/all?format=starscape`. A host that runs Orbit in its own process gets the same answer from `toStarscapeSearch` in `@starlove/orbit/starscape`.
- **Notifications:**
  - `GET /api/notifications` lists the last 30 days of what others did on your boards: an agent asking you something, a card held for review, a card finished, added, commented on or moved to another board.
  - `POST /api/notifications/seen` keeps how far you have read, for each person.
  - They are for people only: agents are refused with `notifications_for_people_only` (403). A malformed position is refused with `invalid_notification_cursor` (400).
  - Orbit's own bell for them comes in a later release.
- **In a frame:**
  - In another page's frame, Orbit talks to that page with Starscape's shared messages, and only when the page shares Orbit's origin.
  - It tells the page when it's ready, its title and where it is. It hands over the keys the page keeps, opens a card's Nebula link through the page, and asks the page to sign you in again.
  - It follows the page's word on where to go and on whether it's being shown.
  - Orbit on its own still refuses to be framed. A host relaxes that for its own address only.
  - None of it is in the first load, and outside a frame it does nothing.

### Your data

- How Orbit stores boards didn't change. The one new thing it keeps is how far each person has read their notifications, among Orbit's own settings. Orbit 2.0.0 and 2.0.3 read data made by 2.0.4.
- To update, back up first with **Settings → Data → Version and updates → Back up all boards**, then run `npm install -g @starlove/orbit@latest` and restart Orbit. The full guide is in [`docs/UPDATING.md`](docs/UPDATING.md).

## 2.0.3 (2026-11-22)

Orbit 2.0.3 helps when you keep more than one board. You can search all of them at once, move a card from one board to another, shape your lanes right on the board, start a Life or Home board from a template, and capture a card with one key. Your 2.0 boards open as they are.

### Highlights

- **Search across boards.** The chip in the top bar's search box switches between **This board** and **All boards**. With **All boards**, results are grouped by board, the board you're on first. It's for people: agents can't search across boards.
- **Move a card to another board,** with its epic's sub-cards if it has them.
  - Open the card's menu, choose **Move to**, then **Another board…**. The open card's header has a move button too (**Move to another board**).
  - Pick the board and, if you like, the **Lane**, then **Move**. Orbit suggests the lane with the same role, then the same name, then the board's default.
  - The card's comments, labels, images, plan files and history go with it. It gets a new number on its new board.
  - Its old reference still opens it, and Orbit says where it went. Changing the card through the old reference is refused, with the new reference in the answer.
  - In **Settings → Card Archive**, the card's old place reads "moved to" its new one, with a link.
- **Lanes on the board.**
  - Click a lane's name to rename it where it is. AI Ready keeps its name while AI is on, because agents take cards from it by name.
  - Each lane header has a menu: **Add lane to the left**, **Add lane to the right**, **Make default**, **Move left**, **Move right** and **Delete**. An item Orbit can't do is greyed out and says why, such as "It holds 3 cards".
  - Drag a header to reorder, or use **Add lane** at the board's right end.
- **Board templates in New Board.** Under **Start with**, choose:
  - **Standard**: Backlog to Done, with the lanes for your agents' work, as before.
  - **To do and Done**: two lanes, for a Life, Home or General board where tasks get dumped. It becomes your capture board when you don't have one.
  - **Empty**: one lane, with its name open for you to type.
  - **To do and Done** and **Empty** start with AI off. **Settings → AI** says what turning it on adds: the AI Ready, In Progress and Review lanes.
- **Quick capture.** The quick menu has a **New card** row: type a title, pick a board, **Add**. Press `n` when you aren't typing in a field to open it with the title ready. The row starts on your capture board, tagged **Capture**; **Use as my capture board** and **Stop using as my capture board** change it. It's your choice alone: agents can't change it.

### For agents

- **`move #12 --to <board> [lane]`** moves a card, and an epic's sub-cards, to another board. In a shell it's `orbit move 12 --to life`. Name the lane after the card, or leave it out and Orbit picks by role, then name, then the board's default. (`--to` names the target; `--board` still names the board a command reads.) Agents may move cards.
  - The answer names the new reference: `#12 -> life#14 (Todo).`, with `, with 2 sub-cards` when an epic moved. With `--json` it also gives the new `link` (`orbit:card/life/14`), a `move_id` and each card's old and new number.
  - `move_same_board` (400) and `move_target_required` (400) say the card is already there or no board was named; the command language says it in a sentence. `move_source_changed` (409) means the card kept changing while it moved. Its copy is on the new board, so run the move again to finish.
- **The old reference.** `card garden#12` still answers the moved card, and its first line says `garden#12 moved to life#14.` Every other command that names `garden#12` is refused with `garden#12 moved to life#14; use life#14.` Over the JSON API that is `ticket_moved` (409), for archive, restore and delete too.
- **`orbit boards new <name> --template todo-done|empty`** makes a board from a template. `standard` is the default. An unknown name is refused with `invalid_board_template` (400) and the list of templates.
- **On a board without the agents' lanes** (a To do and Done or Empty board), `take` and `finish` say `This board has no In Progress lane. A person turns AI on in Settings, AI to add the agents' lanes.` (or no Review lane).
- **Refusals, by name:**
  - `all_boards_search_for_people_only` (403): an agent can't search across boards. `find` still searches the board you name.
  - `capture_board_person_only` (403): an agent can't choose the capture board. It can still add a card to a board it names.
  - `agent_lane_needed` (409): AI Ready, In Progress and Review can't be deleted while AI is on, by anyone.

### What changed

- The move dialog's **Lane** field is Orbit's own dropdown, not the browser's list. The board you pick has the animated ring, and **Move** looks like the app's other main buttons.
- The card menu shows **Priority** and **Type** as their coloured pills: maybe, low, med, high and urgent; epic, feature, task and bug.
- Your board notes, in **Notes For You**, edit where they are: open them, click the notes and type. There's no Edit button, in the top bar or in **Settings → Notes**. **Settings → AI → Agent instructions** works the same way.
- A board or card whose name is a single character shows that character in agents' answers, not "…".
- Saved text shows at once, without waiting for the server: board notes, agent instructions, and a card's title, description and AI fields.
- A card's labels on the board read as you typed them, as the open card shows them, instead of in capitals.
- A message's close button is a small X inside its right edge, and it closes the message when you click it.
- While AI is off, you can delete the In Progress and Review lanes.

### Safer

- A move writes the new board first and clears the old place only after. If something stops it between the two, you have a copy and lose nothing. Run the move again and it finishes without making a second copy.
- A card that changes while it moves is copied again, so a comment written at that moment isn't lost.
- Card numbers are never reused. A moved card's old number stays taken.
- A comment you hid from agents stays hidden from them on the moved card, by its new reference or its old one.
- Agents can't search across boards or choose your capture board; both stay your call.
- Ten new tests guard the move's safety and these refusals.

### Your data

- Nothing about how Orbit stores boards changed, so Orbit 2.0.0 reads data made by 2.0.3. In 2.0.0, a card you moved shows in its old board as an archived card whose description says where it went. Leave it archived: restoring it in 2.0.0 brings back a second, empty copy.
- Your capture board is saved with Orbit's own settings, not inside a board.
- To update, back up first with **Settings → Data → Version and updates → Back up all boards**, then run `npm install -g @starlove/orbit@latest` and restart Orbit. The same section shows your version and has **Check now**. The full guide is in [`docs/UPDATING.md`](docs/UPDATING.md).

Orbit 2.0.1 and 2.0.2 were never published. Their work is in 2.0.3, so coming from 2.0.0 you get all of it at once.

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
