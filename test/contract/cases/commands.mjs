// The command language through POST /api/cmd: every command and alias, the
// help for each, the read and write split, the word guards, the transports'
// differences, and the answers byte for byte. The CLI and MCP groups run the
// same grammar through their own transports.

import { Group, PERSON, agent } from "../group.mjs";

export const fixtures = ["commands"];

// The grammar today (COMMANDS in the command language): each command and its aliases.
export const GRAMMAR = {
  view: ["board", "ls", "list"],
  card: ["show", "read", "open"],
  journal: ["rules", "decisions"],
  find: ["search"],
  changes: ["log", "history"],
  boards: [],
  help: ["?"],
  take: ["claim", "start"],
  move: ["mv"],
  new: ["create", "add"],
  edit: ["update", "set"],
  note: ["comment"],
  ask: ["checkpoint"],
  finish: ["complete"],
  link: [],
  unlink: [],
  archive: [],
  restore: []
};

export async function run() {
  const g = await new Group("commands").start();
  try {
    await cases(g);
  } finally {
    await g.stop();
  }
  return { commands: g.result() };
}

async function cases(g) {
  const n = g.names;
  const num = (key) => n.cards[key].number;
  const c = async (name, command, { text, board, transport, json, readOnly, as = "crea", argv } = {}) => {
    const body = {};
    if (argv) body.argv = argv;
    else body.command = command;
    if (text !== undefined) body.text = text;
    if (board !== undefined) body.board = board;
    if (transport !== undefined) body.transport = transport;
    if (json !== undefined) body.json = json;
    if (readOnly !== undefined) body.read_only = readOnly;
    return g.http(name, "POST", "/api/cmd", { body, headers: as ? agent(as) : PERSON });
  };

  // Help: the overview per transport, then each command and alias.
  for (const transport of ["mcp", "cli", "http"]) await c(`help (${transport})`, "help", { transport });
  await c("help as data", "help", { json: true, transport: "mcp" });
  await c("help as a person", "help", { as: null });
  for (const [command, aliases] of Object.entries(GRAMMAR)) {
    await c(`help ${command}`, `help ${command}`, { transport: "mcp" });
    for (const alias of aliases) await c(`help ${alias} (alias of ${command})`, `help ${alias}`, { transport: "mcp" });
  }
  await c("help for an unknown word", "help frobnicate", { transport: "mcp" });
  await c("help ? alone", "?", { transport: "mcp" });

  // Which board: none named, on an Orbit with two.
  for (const transport of ["mcp", "cli", "http"]) await c(`view, no board (${transport})`, "view", { transport });
  await c("view, board in the body", "view", { board: "harbor", transport: "mcp" });
  await c("view, unknown board", "view nope", { transport: "mcp" });
  await c("view, unknown board in the body", "view", { board: "nope", transport: "mcp" });

  // Reads, through every alias.
  await c("view harbor", "view harbor", { transport: "mcp" });
  for (const alias of GRAMMAR.view) await c(`${alias} harbor`, `${alias} harbor`, { transport: "mcp" });
  await c("view harbor as a person", "view harbor", { as: null });
  await c("view --all", "view harbor --all", { transport: "mcp" });
  await c("view --lane", "view harbor --lane \"AI Ready\"", { transport: "mcp" });
  await c("view --lane, loose name", "view --lane review harbor", { transport: "mcp" });
  await c("view --lane, unknown", "view harbor --lane Nowhere", { transport: "mcp" });
  await c("view --board", "view --board side", { transport: "mcp" });
  await c("view as data", "view harbor", { json: true, transport: "mcp" });
  await c("view --json", "view harbor --json", { transport: "mcp" });
  await c("view side (AI off)", "view side", { transport: "mcp" });
  await c("view by argv", undefined, { argv: ["view", "harbor"], transport: "cli" });

  await c("card", `card harbor#${num("housing")}`, { transport: "mcp" });
  for (const alias of GRAMMAR.card) await c(`${alias} (card)`, `${alias} harbor#${num("housing")}`, { transport: "mcp" });
  await c("card --comments as an agent", `card harbor#${num("housing")} --comments`, { transport: "mcp" });
  await c("card --comments as a person", `card harbor#${num("housing")} --comments`, { as: null });
  await c("card with tricky text", `card harbor#${num("leak")}`, { transport: "mcp" });
  await c("card with a plan and parent", `card harbor#${num("wiring")}`, { transport: "mcp" });
  await c("card in review with a verdict", `card harbor#${num("survey")}`, { transport: "mcp" });
  await c("card from outside", `card harbor#${num("report")}`, { transport: "mcp" });
  await c("card, archived", `card harbor#${num("old")}`, { transport: "mcp" });
  await c("card by link", `card orbit:card/harbor/${num("housing")}`, { transport: "mcp" });
  await c("card, board in the body", `card #${num("epic")}`, { board: "harbor", transport: "mcp" });
  await c("card, no such card", "card harbor#999", { transport: "mcp" });
  await c("card, no number", "card harbor", { transport: "mcp" });
  await c("card as data", `card harbor#${num("housing")}`, { json: true, transport: "mcp" });

  await c("journal", "journal harbor", { transport: "mcp" });
  for (const alias of GRAMMAR.journal) await c(`${alias} (journal)`, `${alias} harbor`, { transport: "mcp" });
  await c("journal, AI off board", "journal side", { transport: "mcp" });

  await c("find", "find lamp", { board: "harbor", transport: "mcp" });
  await c("search (find)", "search lamp", { board: "harbor", transport: "mcp" });
  await c("find, several words", "find north tower", { board: "harbor", transport: "mcp" });
  await c("find a hidden comment as an agent", "find supplier", { board: "harbor", transport: "mcp" });
  await c("find a hidden comment as a person", "find supplier", { board: "harbor", as: null });
  await c("find, wildcard is literal", "find %", { board: "harbor", transport: "mcp" });
  await c("find, nothing", "find zeppelin", { board: "harbor", transport: "mcp" });
  await c("find, no words", "find", { board: "harbor", transport: "mcp" });

  await c("changes", "changes harbor", { transport: "mcp" });
  for (const alias of GRAMMAR.changes) await c(`${alias} (changes)`, `${alias} harbor`, { transport: "mcp" });
  await c("changes --since", "changes harbor --since 30m", { transport: "mcp" });
  await c("changes --since a date", "changes harbor --since 2020-01-01", { transport: "mcp" });
  await c("changes --since nonsense", "changes harbor --since soon", { transport: "mcp" });

  await c("boards", "boards", { transport: "mcp" });
  await c("boards as data", "boards", { json: true, transport: "mcp" });
  for (const transport of ["mcp", "cli", "http"]) await c(`boards use (${transport})`, "boards use harbor", { transport });
  await c("boards use, unknown", "boards use nope", { transport: "mcp" });
  for (const transport of ["mcp", "cli", "http"]) await c(`boards link (${transport})`, "boards link harbor", { transport });
  await c("boards link as data", "boards link harbor", { transport: "cli", json: true });
  await c("boards unlink", "boards unlink", { transport: "cli" });
  await c("boards, unknown word", "boards frobnicate", { transport: "mcp" });

  // Unknown words and the read and write split.
  await c("unknown command", "frobnicate", { transport: "mcp" });
  await c("near miss", "veiw harbor", { transport: "mcp" });
  await c("empty command", "", { transport: "mcp" });
  await c("only spaces", "   ", { transport: "mcp" });
  for (const command of ["take", `take harbor#${num("housing")}`, `new "Sneaky card"`, "boards new Sneaky", "boards --json new Sneaky", "--json new Sneaky", `move harbor#${num("paint")} Done`, `note harbor#${num("paint")}`, "archive harbor#5", "boards use harbor"]) {
    await c(`read only refuses: ${command}`, command, { readOnly: true, board: "harbor", transport: "mcp", text: command.startsWith("note") ? "x" : undefined });
  }
  await c("read only, boards use in a shell", "boards use harbor", { readOnly: true, transport: "cli" });

  // The word guards: nothing dropped or moved with a success answer.
  await c("guard: extra words", `take harbor#${num("housing")} harbor#${num("paint")}`, { transport: "mcp" });
  await c("guard: extra words on view", "view harbor tower lamps", { transport: "mcp" });
  await c("guard: spaced value then a loose word", "new \"Beacon\" --lane AI Ready", { board: "harbor", transport: "mcp" });
  await c("guard: run split by an option", "new Fix the --priority high beacon", { board: "harbor", transport: "mcp" });
  await c("guard: text on a command without text", `move harbor#${num("paint")} Todo`, { text: "why", transport: "mcp" });
  await c("guard: a quoted word is never an option", "new \"--lane\" --lane Todo", { board: "harbor", transport: "mcp" });
  await c("guard: unknown flag", "view harbor --colour", { transport: "mcp" });
  await c("guard: bad priority", "new \"P\" --priority P1", { board: "harbor", transport: "mcp" });
  await c("guard: mirror order", "new --lane Todo \"Mirror\" extra", { board: "harbor", transport: "mcp" });

  // Writes, through every alias.
  await c("new", "new \"Fix the beacon\" --lane \"AI Ready\" --type bug --priority high --label beacon,night", { board: "harbor", transport: "mcp", text: "It blinks twice.\nThen stops." });
  await c("new with a parent", `new "Swap the bulb" --parent #${num("epic")}`, { board: "harbor", transport: "mcp" });
  await c("create (new)", "create \"Check the batteries\"", { board: "harbor", transport: "mcp" });
  await c("add (new)", "add \"Order spare glass\" --priority maybe", { board: "harbor", transport: "mcp" });
  await c("new as a person", "new \"Person's card\"", { board: "harbor", as: null });
  await c("new as data", "new \"Data card\"", { board: "harbor", transport: "mcp", json: true });
  await c("new, no title", "new", { board: "harbor", transport: "mcp" });
  await c("new, unknown lane", "new \"Lost\" --lane Nowhere", { board: "harbor", transport: "mcp" });
  await c("new on side", "new \"Sew the flag\"", { board: "side", transport: "mcp" });

  await c("edit title", `edit harbor#${num("paint")} --title "Paint the gate"`, { transport: "mcp" });
  await c("edit description", `edit harbor#${num("paint")}`, { transport: "mcp", text: "Use the green paint." });
  await c("update (edit) priority", `update harbor#${num("paint")} --priority urgent`, { transport: "mcp" });
  await c("set (edit) labels", `set harbor#${num("paint")} --label gate,green`, { transport: "mcp" });
  await c("edit add and drop labels", `edit harbor#${num("paint")} --add-label weekend --drop-label green`, { transport: "mcp" });
  await c("edit type", `edit harbor#${num("paint")} --type bug`, { transport: "mcp" });
  await c("edit parent", `edit harbor#${num("paint")} --parent #${num("epic")}`, { transport: "mcp" });
  await c("edit parent none", `edit harbor#${num("paint")} --parent none`, { transport: "mcp" });
  await c("edit Nebula link", `edit harbor#${num("paint")} --nebula https://nebula.starscape.app/app/p/seedproj01/Gate`, { transport: "mcp" });
  await c("edit Nebula link, not Nebula", `edit harbor#${num("paint")} --nebula https://example.com/x`, { transport: "mcp" });
  await c("edit Nebula link none", `edit harbor#${num("paint")} --nebula none`, { transport: "mcp" });
  await c("edit --plan", `edit harbor#${num("paint")} --plan`, { transport: "mcp", text: "1. Sand\n2. Paint" });
  await c("edit --summary", `edit harbor#${num("paint")} --summary`, { transport: "mcp", text: "Sanded and painted." });
  await c("edit --revisions", `edit harbor#${num("paint")} --revisions`, { transport: "mcp", text: "Second coat added." });
  await c("edit, nothing to change", `edit harbor#${num("paint")}`, { transport: "mcp" });
  await c("edit, no card", "edit --title X", { board: "harbor", transport: "mcp" });

  await c("move", `move harbor#${num("paint")} "In Progress"`, { transport: "mcp" });
  await c("mv (move), loose lane", `mv harbor#${num("paint")} review`, { transport: "mcp" });
  await c("move to an unknown lane", `move harbor#${num("paint")} Nowhere`, { transport: "mcp" });
  await c("move, no lane", `move harbor#${num("paint")}`, { transport: "mcp" });

  await c("take next", "take", { board: "harbor", transport: "mcp" });
  await c("take a named card", `take harbor#${num("wiring")}`, { transport: "mcp", as: "mini" });
  await c("take a card someone holds", `take harbor#${num("wiring")}`, { transport: "mcp", as: "lear" });
  await c("take --force", `take harbor#${num("wiring")} --force`, { transport: "mcp", as: "lear" });
  await c("claim (take)", `claim harbor#${num("log")}`, { transport: "mcp" });
  await c("start (take)", "start", { board: "side", transport: "mcp" });
  await c("take, nothing ready", "take", { board: "harbor", transport: "mcp", as: "mini" });

  await c("note", `note harbor#${num("wiring")}`, { transport: "mcp", text: "Traced circuit B." });
  await c("comment (note)", `comment harbor#${num("wiring")}`, { transport: "mcp", text: "Breaker 4 is mislabelled." });
  await c("note, no text", `note harbor#${num("wiring")}`, { transport: "mcp" });
  await c("note --decision", "note --decision \"Keep spare bulbs\"", { board: "harbor", transport: "mcp", text: "Two per tower." });
  await c("note --lesson on a card", `note harbor#${num("wiring")} --lesson "Label breakers first"`, { transport: "mcp" });

  await c("ask", `ask harbor#${num("wiring")}`, { transport: "mcp", as: "lear", text: "Which breaker panel is current?" });
  await c("checkpoint (ask)", `checkpoint harbor#${num("housing")}`, { transport: "mcp", text: "Is the gasket the 40 mm one?" });
  await c("ask, no text", `ask harbor#${num("housing")}`, { transport: "mcp" });

  await c("finish", `finish harbor#${num("log")} --pr https://example.com/pr/1`, { transport: "mcp", text: "Template written; checked it prints." });
  await c("complete (finish) to a lane", `complete harbor#${num("housing")} --lane Done`, { transport: "mcp", text: "Housing replaced." });
  await c("finish, no text", `finish harbor#${num("leak")}`, { transport: "mcp" });

  await c("link blocks", `link harbor#${num("leak")} blocks harbor#${num("survey")}`, { transport: "mcp" });
  await c("link blocked-by", `link harbor#${num("report")} blocked-by harbor#${num("leak")}`, { transport: "mcp" });
  await c("link relates", `link harbor#${num("report")} relates harbor#${num("survey")}`, { transport: "mcp" });
  await c("link, bad word", `link harbor#${num("report")} loves harbor#${num("survey")}`, { transport: "mcp" });
  await c("link across boards", `link harbor#${num("report")} blocks side#${num("flag")}`, { transport: "mcp" });
  await c("link across boards, the waiting card", `card side#${num("flag")}`, { transport: "mcp" });
  await c("link across boards, the other board's view", "view side", { transport: "mcp" });
  await c("link across boards, take refused", `take side#${num("flag")}`, { transport: "mcp" });
  await c("link across boards, again", `link side#${num("flag")} blocked-by harbor#${num("report")}`, { transport: "mcp" });
  await c("unlink across boards", `unlink side#${num("flag")} harbor#${num("report")}`, { transport: "mcp" });
  await c("unlink", `unlink harbor#${num("report")} harbor#${num("survey")}`, { transport: "mcp" });
  await c("unlink, nothing linked", `unlink harbor#${num("report")} harbor#${num("epic")}`, { transport: "mcp" });

  await c("archive", `archive harbor#${num("fog")}`, { transport: "mcp" });
  await c("archive again", `archive harbor#${num("fog")}`, { transport: "mcp" });
  await c("restore", `restore harbor#${num("fog")}`, { transport: "mcp" });
  await c("restore, not archived", `restore harbor#${num("fog")}`, { transport: "mcp" });

  await c("boards new", "boards new \"Lantern Club\"", { transport: "mcp" });
  await c("boards new with slug, no AI", "boards new \"Lantern Two\" --slug lantern-2 --no-ai", { transport: "mcp" });
  await c("boards new, slug taken", "boards new Harbor --slug harbor", { transport: "mcp" });
  await c("boards new as data", "boards new \"Data Board\"", { transport: "mcp", json: true });

  // Where it all landed.
  await c("view harbor after the writes", "view harbor --all", { transport: "mcp" });
  await c("changes after the writes", "changes harbor", { transport: "mcp" });
  await c("journal after the writes", "journal harbor", { transport: "mcp" });
  await c("boards after the writes", "boards", { transport: "mcp" });
}
