// The JSON API, route by route, on the seeded board: every route's answer,
// its status and its error codes, the cross-site guard, /llms.txt, the event
// stream and the static files' types.

import { Group, PERSON, agent, answerOf } from "../group.mjs";
import { SEED_PNG } from "../seed.mjs";

export const fixtures = ["http"];

export async function run() {
  const g = await new Group("http").start();
  try {
    await cases(g);
  } finally {
    await g.stop();
  }
  return { http: g.result() };
}

async function cases(g) {
  const n = g.names;
  const card = (key) => n.cards[key].id;
  const ticket = (key, sub = "") => `/api/tickets/${card(key)}${sub ? `/${sub}` : ""}`;

  // Service routes.
  await g.http("health", "GET", "/api/health");
  await g.http("version, update check off", "GET", "/api/version");
  await g.http("self-update is hidden unless switched on", "POST", "/api/update", { body: {} });
  await g.http("unknown api route", "GET", "/api/nothing-here");
  await g.http("folder picker refused to an agent", "POST", "/api/system/pick-folder", { body: {}, headers: agent("crea") });

  // Boards.
  await g.http("bootstrap, no board named", "GET", "/api/bootstrap");
  await g.http("bootstrap by slug", "GET", "/api/bootstrap?board=harbor");
  await g.http("bootstrap by id", "GET", `/api/bootstrap?board_id=${n.boards.side.id}`);
  await g.http("bootstrap, unknown slug", "GET", "/api/bootstrap?board=nope");
  await g.http("bootstrap as an agent", "GET", "/api/bootstrap?board=harbor", { headers: agent("crea") });
  await g.http("board list", "GET", "/api/boards");
  await g.http("agents' sessions", "GET", "/api/sessions");
  await g.http("agents' sessions, last hour", "GET", "/api/sessions?since=1h");
  await g.http("agents' sessions, bad window", "GET", "/api/sessions?since=soon");
  await g.http("board context", "GET", "/api/boards/harbor/context");
  await g.http("board context with struck entries", "GET", "/api/boards/harbor/context?include_struck=true");
  await g.http("board context by id", "GET", `/api/boards/${n.boards.side.id}/context`);
  await g.http("board archive", "GET", "/api/boards/harbor/archive");
  await g.http("board export", "GET", "/api/boards/harbor/export");
  const exported = await g.http("board export with attachments", "GET", "/api/boards/harbor/export?include_attachments=true");
  await g.http("board, unknown", "GET", "/api/boards/nope/context");
  await g.http("board, unknown sub-route", "GET", "/api/boards/harbor/nothing");
  await g.http("create board", "POST", "/api/boards", { body: { name: "Night Shift" } });
  await g.http("create board as an agent", "POST", "/api/boards", { body: { name: "Agent Garden", slug: "agent-garden" }, headers: agent("crea") });
  await g.http("create board, slug taken", "POST", "/api/boards", { body: { name: "Harbor Again", slug: "harbor" } });
  await g.http("create board, no name", "POST", "/api/boards", { body: {} });
  await g.http("create board, 1.x folder ignored", "POST", "/api/boards", { body: { name: "Old Repo", repo_path: "/tmp/old-repo", system_path: "/tmp/old-repo" } });
  await g.http("create board, invalid JSON", "POST", "/api/boards", { raw: "{not json" });
  await g.http("update board", "PATCH", "/api/boards/night-shift", { body: { name: "Night Shift Crew", project_notes: "Overnight checks.", agent_instructions: "Log every lamp.", ai_enabled: false } });
  await g.http("update board, empty name", "PATCH", "/api/boards/night-shift", { body: { name: "  " } });
  await g.http("update board, AI back on adds agent lanes", "PATCH", "/api/boards/night-shift", { body: { ai_enabled: true } });
  await g.http("journal entry", "POST", "/api/boards/harbor/entries", { body: { type: "lesson", title: "Grease the hinges", body: "Every spring." } });
  await g.http("journal entry, bad type", "POST", "/api/boards/harbor/entries", { body: { type: "rule", title: "Nope" } });
  const lane = await g.http("new lane", "POST", "/api/boards/night-shift/states", { body: { name: "Waiting" } });
  await g.http("new lane with a role", "POST", "/api/boards/night-shift/states", { body: { name: "Shipped", role: "done" } });
  await g.http("new lane, no name", "POST", "/api/boards/night-shift/states", { body: {} });
  const nightLanes = (await (await fetch(`${g.base}/api/bootstrap?board=night-shift`)).json()).states.map((state) => state.id);
  await g.http("reorder lanes", "PATCH", "/api/boards/night-shift/states", { body: { state_ids: [...nightLanes].reverse() } });
  await g.http("reorder lanes, wrong set", "PATCH", "/api/boards/night-shift/states", { body: { state_ids: [nightLanes[0]] } });
  await g.http("rename lane", "PATCH", `/api/states/${lane.body.id}`, { body: { name: "Waiting On Parts" } });
  await g.http("lane, wrong method", "GET", `/api/states/${lane.body.id}`);
  await g.http("lane, unknown", "PATCH", "/api/states/00000000-0000-4000-8000-000000000000", { body: { name: "x" } });
  await g.http("delete lane", "DELETE", `/api/states/${lane.body.id}`);
  await g.http("delete lane with cards", "DELETE", `/api/states/${n.lanes.Todo}`);
  await g.http("strike entry back", "PATCH", `/api/board-entries/${n.entries.struck}`, { body: { struck: false } });
  await g.http("entry, unknown", "PATCH", "/api/board-entries/00000000-0000-4000-8000-000000000000", { body: { struck: true } });
  const doomed = await g.http("journal entry to delete", "POST", "/api/boards/harbor/entries", { body: { type: "lesson", title: "Paint the rails blue", body: "It flaked by June." } });
  await g.http("delete entry, not struck", "DELETE", `/api/board-entries/${doomed.body.id}?board=harbor`);
  await g.http("strike entry to delete", "PATCH", `/api/board-entries/${doomed.body.id}`, { body: { struck: true } });
  await g.http("delete entry as an agent", "DELETE", `/api/board-entries/${doomed.body.id}`, { headers: agent("crea") });
  await g.http("delete struck entry", "DELETE", `/api/board-entries/${doomed.body.id}?board=harbor`);
  await g.http("delete entry, unknown", "DELETE", "/api/board-entries/00000000-0000-4000-8000-000000000000");

  // Cards.
  const made = await g.http("create card", "POST", "/api/tickets", { body: { board: "harbor", title: "Oil the lens gears", description: "Light oil only.", type: "task", priority: 3, labels: ["lens"] } });
  await g.http("create card as an agent", "POST", "/api/tickets", { body: { board_id: n.boards.harbor.id, title: "Agent's card" }, headers: agent("crea") });
  await g.http("create card in a lane", "POST", "/api/tickets", { body: { board: "harbor", title: "Inbox card", state_id: n.lanes.Inbox } });
  await g.http("create card with a parent", "POST", "/api/tickets", { body: { board: "harbor", title: "Child of the epic", parent_ticket_id: card("epic") } });
  await g.http("create card, board in query", "POST", "/api/tickets?board=side", { body: { title: "Side card" } });
  await g.http("create card, no board", "POST", "/api/tickets", { body: { title: "Lost" } });
  await g.http("create card, unknown board", "POST", "/api/tickets", { body: { board: "nope", title: "Lost" } });
  await g.http("create card, no title", "POST", "/api/tickets", { body: { board: "harbor" } });
  await g.http("create card, bad lane", "POST", "/api/tickets", { body: { board: "harbor", title: "x", state_id: "00000000-0000-4000-8000-000000000000" } });
  await g.http("create card, bad type", "POST", "/api/tickets", { body: { board: "harbor", title: "x", type: "story" } });
  await g.http("create card, board and id disagree", "POST", "/api/tickets", { body: { board: "harbor", board_id: n.boards.side.id, title: "x" } });
  await g.http("create card, bad Nebula link", "POST", "/api/tickets", { body: { board: "harbor", title: "x", nebula_url: "https://example.com/x" } });
  await g.http("lookup by number", "GET", `/api/tickets/lookup?board=harbor&number=${n.cards.housing.number}`);
  await g.http("lookup by title", "GET", "/api/tickets/lookup?board=harbor&title=Paint%20the%20railings");
  await g.http("lookup, no board", "GET", "/api/tickets/lookup?number=1");
  await g.http("lookup, no such card", "GET", "/api/tickets/lookup?board=harbor&number=999");
  await g.http("read card", "GET", ticket("housing"));
  await g.http("read card with a board hint", "GET", `${ticket("housing")}?board=harbor`);
  await g.http("read card as an agent", "GET", ticket("housing"), { headers: agent("crea") });
  await g.http("read card, unknown", "GET", "/api/tickets/00000000-0000-4000-8000-000000000000");
  await g.http("read card, unknown sub-route", "GET", ticket("housing", "nothing"));
  await g.http("card context", "GET", ticket("housing", "context"));
  await g.http("card context, depth 2, trimmed", "GET", `${ticket("housing", "context")}?depth=2&max_chars_per_field=40&comment_limit=1`);
  await g.http("card context, full", "GET", ticket("housing", "context/full"));
  await g.http("card context, full, with parent and related", "GET", `${ticket("housing", "context/full")}?include_parent_full=true&include_related_full=true`);
  await g.http("card context as an agent", "GET", ticket("housing", "context"), { headers: agent("crea") });
  await g.http("dispatch packet", "GET", ticket("housing", "dispatch-packet"));
  await g.http("agent dispatch packet", "GET", ticket("housing", "agent-dispatch-packet"), { headers: agent("crea") });
  await g.http("card history", "GET", ticket("agentmade", "history"));
  await g.http("card relations", "GET", ticket("housing", "relations"));
  await g.http("card blockers", "GET", ticket("housing", "blockers"));
  await g.http("card comments", "GET", ticket("housing", "comments"));
  await g.http("card comments as an agent", "GET", ticket("housing", "comments"), { headers: agent("crea") });
  await g.http("update card", "PATCH", ticket("paint"), { body: { title: "Paint the iron railings", priority: 1, labels: ["paint", "iron"], description: "Two coats." } });
  await g.http("update card, move lane", "PATCH", ticket("paint"), { body: { state_id: n.lanes.Todo } });
  await g.http("update card, promote to epic", "PATCH", ticket("wiring"), { body: { type: "epic" } });
  await g.http("update card, nothing to change", "PATCH", ticket("paint"), { body: {} });
  await g.http("update card, bad lane", "PATCH", ticket("paint"), { body: { state_id: "00000000-0000-4000-8000-000000000000" } });
  await g.http("update card, empty title", "PATCH", ticket("paint"), { body: { title: "" } });
  await g.http("update card, Nebula link", "PATCH", ticket("paint"), { body: { nebula_url: "https://nebula.starscape.app/app/p/seedproj01/Paint" } });
  await g.http("update card, Nebula link removed", "PATCH", ticket("paint"), { body: { nebula_url: "" } });
  // A card's markdown links never hold this machine's folders: a full path into the board's
  // artifacts is kept relative to them, and one elsewhere in the data folder is refused.
  await g.http("update card, plan link as a full path into the artifacts", "PATCH", ticket("paint"), { body: { plan_artifact_path: `${g.box.data}/boards/harbor/artifacts/tickets/${card("paint")}/plan.md` } });
  await g.http("update card, plan link elsewhere in the data folder", "PATCH", ticket("paint"), { body: { implementation_artifact_path: `${g.box.data}/dispatch-runs/run-1/handoff.md` } });
  await g.http("update card, plan link cleared", "PATCH", ticket("paint"), { body: { plan_artifact_path: "" } });
  await g.http("finish the blocker unblocks", "PATCH", ticket("wiring"), { body: { state_id: n.lanes.Done } });
  await g.http("blockers after", "GET", ticket("housing", "blockers"));
  await g.http("archive card", "POST", ticket("paint", "archive"));
  await g.http("archive card again", "POST", ticket("paint", "archive"));
  await g.http("restore card", "POST", ticket("paint", "restore"));
  await g.http("delete card, not archived", "DELETE", `/api/tickets/${made.body.id}`);
  await g.http("archive before delete", "POST", `/api/tickets/${made.body.id}/archive`);
  await g.http("delete card", "DELETE", `/api/tickets/${made.body.id}`);
  await g.http("delete card again", "DELETE", `/api/tickets/${made.body.id}`);

  // Comments.
  const comment = await g.http("comment", "POST", ticket("leak", "comments"), { body: { body: "Sealant ordered." } });
  await g.http("comment as an agent", "POST", ticket("leak", "comments"), { body: { body: "Checked the seal." }, headers: agent("crea") });
  await g.http("comment, empty", "POST", ticket("leak", "comments"), { body: { body: "" } });
  await g.http("hide comment from agents", "PATCH", ticket("leak", `comments/${comment.body.id}`), { body: { omitted_for_ai: true } });
  await g.http("hide comment, no flag", "PATCH", ticket("leak", `comments/${comment.body.id}`), { body: {} });
  await g.http("hide comment, unknown", "PATCH", ticket("leak", "comments/00000000-0000-4000-8000-000000000000"), { body: { omitted_for_ai: true } });

  // Review verdicts.
  await g.http("review verdicts", "GET", ticket("survey", "review-verdicts"));
  await g.http("review verdicts, limit", "GET", `${ticket("survey", "review-verdicts")}?limit=1`);
  const verdict = await g.http("review verdict", "POST", ticket("survey", "review-verdicts"), {
    body: { verdict: "pass", reviewer_profile: "secu", supersedes_prior_review_id: n.verdicts.first, evidence_commands: ["pier --walk --all"] },
    headers: agent("secu")
  });
  await g.http("review verdict, bad verdict", "POST", ticket("survey", "review-verdicts"), { body: { verdict: "maybe" } });
  await g.http("review verdict, bad findings", "POST", ticket("survey", "review-verdicts"), { body: { verdict: "BLOCK", blocking_findings: "one" } });
  await g.http("review verdict by id", "GET", `/api/review-verdicts/${verdict.body.id}?board=harbor`);
  await g.http("review verdict by id, no board", "GET", `/api/review-verdicts/${verdict.body.id}`);
  await g.http("review verdict, unknown", "GET", "/api/review-verdicts/00000000-0000-4000-8000-000000000000?board=harbor");

  // Attachments and markdown artifacts.
  await g.http("attachments", "GET", ticket("leak", "attachments"));
  const image = await g.http("attach an image", "POST", ticket("leak", "attachments"), { raw: SEED_PNG, headers: { "content-type": "image/png", "x-file-name": "roof-2.png" } });
  await g.http("attach, name in query", "POST", `${ticket("leak", "attachments")}?filename=query.png`, { raw: SEED_PNG, headers: { "content-type": "image/png" } });
  await g.http("attach, not an image", "POST", ticket("leak", "attachments"), { raw: Buffer.from("hello"), headers: { "content-type": "text/plain", "x-file-name": "note.txt" } });
  await g.http("attach, bytes not the type", "POST", ticket("leak", "attachments"), { raw: Buffer.from("not a png"), headers: { "content-type": "image/png", "x-file-name": "fake.png" } });
  await g.http("attachment bytes", "GET", ticket("leak", `attachments/${n.attachments.photo}/content`));
  await g.http("attachment bytes, unknown", "GET", ticket("leak", "attachments/00000000-0000-4000-8000-000000000000/content"));
  await g.http("delete attachment", "DELETE", ticket("leak", `attachments/${image.body.id}`));
  await g.http("markdown artifact", "GET", `${ticket("survey", "artifacts/markdown")}?path=${encodeURIComponent(`tickets/${card("survey")}/pier-notes.md`)}`);
  await g.http("markdown artifact, outside", "GET", `${ticket("survey", "artifacts/markdown")}?path=../../registry.db`);
  await g.http("store markdown artifact", "POST", ticket("survey", "artifacts/markdown"), { body: { filename: "plan.md", content: "# Plan\n\n- one" } });
  await g.http("store markdown artifact, odd name", "POST", ticket("survey", "artifacts/markdown"), { body: { filename: "../escape.md", content: "x" } });

  // Relations.
  const relation = await g.http("relate cards", "POST", "/api/relations", { body: { source_ticket_id: card("leak"), target_ticket_id: card("survey"), type: "blocked_by" } });
  await g.http("relate, board named", "POST", "/api/relations", { body: { board: "harbor", source_ticket_id: card("survey"), target_ticket_id: card("report"), type: "relates_to" } });
  await g.http("relate, bad type", "POST", "/api/relations", { body: { source_ticket_id: card("leak"), target_ticket_id: card("survey"), type: "loves" } });
  await g.http("relate, to itself", "POST", "/api/relations", { body: { source_ticket_id: card("leak"), target_ticket_id: card("leak"), type: "relates_to" } });
  await g.http("relate, across boards", "POST", "/api/relations", { body: { source_ticket_id: card("leak"), target_ticket_id: card("flag"), type: "relates_to" } });
  await g.http("relate, unknown card", "POST", "/api/relations", { body: { source_ticket_id: "00000000-0000-4000-8000-000000000000", target_ticket_id: card("leak"), type: "relates_to" } });
  await g.http("relate, nothing named", "POST", "/api/relations", { body: { type: "relates_to" } });
  await g.http("unrelate", "DELETE", `/api/relations/${relation.body.id}`);
  await g.http("unrelate, unknown", "DELETE", "/api/relations/00000000-0000-4000-8000-000000000000");

  // Search: what matches, and what an agent never finds.
  await g.http("search", "GET", "/api/search?board=harbor&q=lamp");
  await g.http("search, full", "GET", "/api/search?board=harbor&q=lamp&mode=full&limit=2");
  await g.http("search, fields", "GET", "/api/search?board=harbor&q=housing&fields=title,number&max_chars_per_field=20");
  await g.http("search, include_full", "GET", "/api/search?board=harbor&q=gasket&include_full=true");
  await g.http("search a hidden comment as a person", "GET", "/api/search?board=harbor&q=supplier");
  await g.http("search a hidden comment as an agent", "GET", "/api/search?board=harbor&q=supplier", { headers: agent("crea") });
  await g.http("search, wildcard is literal", "GET", "/api/search?board=harbor&q=%25", { headers: agent("crea") });
  await g.http("search, no board", "GET", "/api/search?q=lamp");
  await g.http("search, empty", "GET", "/api/search?board=harbor&q=");

  // The agent loop over HTTP.
  await g.http("claim next", "POST", "/api/agent/claim-next", { body: { board: "harbor" }, headers: agent("crea") });
  await g.http("claim next, nothing left", "POST", "/api/agent/claim-next", { body: { board: "side" }, headers: agent("crea") });
  await g.http("claim next, no board", "POST", "/api/agent/claim-next", { body: {}, headers: agent("crea") });
  await g.http("claim by number", "POST", "/api/agent/claim", { body: { board: "harbor", number: n.cards.report.number }, headers: agent("mini") });
  await g.http("claim by id", "POST", "/api/agent/claim", { body: { ticket_id: card("survey") }, headers: agent("mini") });
  await g.http("claim, no board", "POST", "/api/agent/claim", { body: { number: 1 }, headers: agent("mini") });
  await g.http("checkpoint", "POST", "/api/agent/checkpoint", { body: { ticket_id: card("report"), message: "Which tower flickers?" }, headers: agent("mini") });
  await g.http("checkpoint, no message", "POST", "/api/agent/checkpoint", { body: { ticket_id: card("report") }, headers: agent("mini") });
  await g.http("checkpoint, no card", "POST", "/api/agent/checkpoint", { body: { board: "harbor" }, headers: agent("mini") });
  await g.http("complete", "POST", "/api/agent/complete", { body: { ticket_id: card("survey"), summary: "Listed plank 7.", pr_url: "https://example.com/pr/7" }, headers: agent("mini") });
  await g.http("complete, unknown card", "POST", "/api/agent/complete", { body: { ticket_id: "00000000-0000-4000-8000-000000000000" }, headers: agent("mini") });

  // Import: as a new board, and replacing one.
  await g.http("import as a new board", "POST", "/api/admin/import", { body: { create_new: true, snapshot: exported.body } });
  await g.http("import, not an export", "POST", "/api/admin/import", { body: { create_new: true, snapshot: { format: "trello" } } });
  await g.http("import, replace without saying so", "POST", "/api/admin/import", { body: { board: "side", snapshot: exported.body } });
  await g.http("import, replace", "POST", "/api/admin/import", { body: { board: "side", replace_existing: true, snapshot: exported.body } });
  await g.http("import, no board", "POST", "/api/admin/import", { body: { snapshot: exported.body } });
  await g.http("board list after imports", "GET", "/api/boards");

  // A Trello board export, through Settings > Data's two doors: as a new board, and replacing one.
  await g.http("import a Trello export as a new board", "POST", "/api/admin/import", { body: { create_new: true, snapshot: TRELLO_EXPORT } });
  await g.http("import a Trello export, replace", "POST", "/api/admin/import", { body: { board: "side", replace_existing: true, snapshot: TRELLO_EXPORT } });
  await g.http("a Trello board, viewed", "POST", "/api/cmd", { body: { command: "view side" } });

  // Deleting a board.
  await g.http("delete board, no confirmation", "DELETE", "/api/boards/night-shift", { body: {} });
  await g.http("delete board", "DELETE", "/api/boards/night-shift", { body: { confirm_slug: "night-shift" } });
  await g.http("deleted board is gone", "GET", "/api/boards/night-shift/context");

  // The cross-site guard and preflight.
  await g.http("cross-site origin refused", "GET", "/api/boards", { headers: { origin: "https://evil.example" } });
  await g.http("cross-site fetch metadata refused", "POST", "/api/tickets", { body: { board: "harbor", title: "x" }, headers: { ...PERSON, "sec-fetch-site": "cross-site" } });
  await g.http("same-site fetch metadata refused", "GET", "/api/boards", { headers: { "sec-fetch-site": "same-site" } });
  await g.http("same-origin allowed", "GET", "/api/health", { headers: { origin: g.base, "sec-fetch-site": "same-origin" } });
  await g.http("preflight", "OPTIONS", "/api/tickets");

  // Agent onboarding text and static files.
  await g.http("llms.txt", "GET", "/llms.txt");
  // A name Orbit wasn't told to answer to is refused (421, DNS rebinding); a tailnet name is answered, and /llms.txt names it.
  await g.http("llms.txt, forwarded host", "GET", "/llms.txt", { headers: { "x-forwarded-host": "orbit.example.org", "x-forwarded-proto": "https" } });
  await g.http("llms.txt, forwarded tailnet host", "GET", "/llms.txt", { headers: { "x-forwarded-host": "orbit.example.ts.net", "x-forwarded-proto": "https" } });
  await g.http("llms.txt, forwarded host with shell text", "GET", "/llms.txt", { headers: { "x-forwarded-host": "evil.example;rm -rf ~" } });
  await staticType(g, "app page", "/");
  await staticType(g, "app page, deep link", "/b/harbor");
  await stylesheet(g);
  await staticType(g, "missing file", "/no-such-file.png");

  // The event stream: opens with a comment, then carries a write.
  await stream(g);
}

/** A small Trello board export, made up: three lists, a closed card, labels, a checklist and a comment. */
const TRELLO_EXPORT = {
  id: "64b000000000000000000001",
  name: "Lantern Repairs",
  desc: "Notes kept on the Trello board",
  labelNames: { red: "Urgent", green: "Outdoor" },
  lists: [
    { id: "64b000010000000000000001", name: "To Do", pos: 1, closed: false },
    { id: "64b000020000000000000002", name: "Doing", pos: 2, closed: false },
    { id: "64b000030000000000000003", name: "Done", pos: 3, closed: false }
  ],
  labels: [
    { id: "64b000040000000000000004", name: "", color: "red" },
    { id: "64b000050000000000000005", name: "Outdoor", color: "green" }
  ],
  checklists: [
    {
      id: "64b000060000000000000006",
      idCard: "64b000070000000000000007",
      name: "Steps",
      checkItems: [
        { id: "64b000080000000000000008", name: "Order glass", state: "complete", pos: 1 },
        { id: "64b000090000000000000009", name: "Fit the frame", state: "incomplete", pos: 2 }
      ]
    }
  ],
  cards: [
    { id: "64b000070000000000000007", idShort: 12, name: "Replace the cracked pane", desc: "North tower lantern.", idList: "64b000010000000000000001", pos: 1, closed: false, dateLastActivity: "2026-05-01T12:00:00.000Z", labels: [{ id: "64b000040000000000000004", name: "", color: "red" }], idLabels: ["64b000040000000000000004"], attachments: [{ name: "Drawing", url: "https://example.com/drawing" }] },
    { id: "64b0000a000000000000000a", idShort: 13, name: "Paint the railings", desc: "Finished last spring.", idList: "64b000030000000000000003", pos: 2, closed: true, dateLastActivity: "2026-05-02T12:00:00.000Z", labels: [{ id: "64b000050000000000000005", name: "Outdoor", color: "green" }], idLabels: ["64b000050000000000000005"] }
  ],
  actions: [
    { id: "64b0000b000000000000000b", type: "commentCard", date: "2026-05-01T13:00:00.000Z", data: { text: "The glazier comes on Tuesday.", card: { id: "64b000070000000000000007" } }, memberCreator: { fullName: "Pat Keeper", username: "pat" } }
  ]
};

/** Static files: the type and status are the contract; the bytes are the build's. */
async function staticType(g, name, path) {
  const response = await fetch(`${g.base}${path}`);
  const answer = await answerOf(response);
  g.keep({ name: `static: ${name}`, request: { method: "GET", path }, status: answer.status, headers: { "content-type": answer.headers["content-type"] } });
}

/** The stylesheet the app page names: styles.css in a checkout, a hashed name in a build. */
async function stylesheet(g) {
  const html = await (await fetch(`${g.base}/`)).text();
  const href = (html.match(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/) || html.match(/href="([^"]+\.css)"/) || [])[1];
  const response = await fetch(new URL(href || "/styles.css", `${g.base}/`));
  const answer = await answerOf(response);
  g.keep({ name: "static: the stylesheet the page names", request: { method: "GET", path: "<the page's stylesheet>" }, status: answer.status, headers: { "content-type": answer.headers["content-type"] } });
}

async function stream(g) {
  const harbor = g.names.boards.harbor.id;
  const controller = new AbortController();
  const response = await fetch(`${g.base}/api/events/stream?board_id=${harbor}`, { signal: controller.signal });
  const reader = response.body.getReader();
  let text = "";
  const readUntil = async (pattern, ms = 5000) => {
    const end = Date.now() + ms;
    while (!pattern.test(text) && Date.now() < end) {
      const chunk = await Promise.race([reader.read(), new Promise((r) => setTimeout(() => r({ timeout: true }), end - Date.now()))]);
      if (chunk.timeout || chunk.done) break;
      text += new TextDecoder().decode(chunk.value);
    }
  };
  await readUntil(/^:ok\n\n/);
  const opened = text;
  text = "";
  await fetch(`${g.base}/api/tickets`, { method: "POST", headers: PERSON, body: JSON.stringify({ board: "harbor", title: "Streamed card" }) });
  await readUntil(/\n\n/);
  controller.abort();
  await reader.cancel().catch(() => {});
  g.keep({
    name: "event stream: opens, then a write arrives",
    request: { method: "GET", path: `/api/events/stream?board_id=${harbor}` },
    status: response.status,
    headers: { "content-type": response.headers.get("content-type"), "cache-control": response.headers.get("cache-control") },
    opened,
    first_event: parseEvents(text)
  });
  const missing = await fetch(`${g.base}/api/events/stream?board_id=00000000-0000-4000-8000-000000000000`);
  g.keep({ name: "event stream, unknown board", request: { method: "GET", path: "/api/events/stream?board_id=<unknown>" }, ...(await answerOf(missing)) });
}

function parseEvents(text) {
  return text.split("\n\n").filter(Boolean).map((block) => {
    const event = {};
    for (const line of block.split("\n")) {
      const at = line.indexOf(":");
      if (at <= 0) continue;
      const key = line.slice(0, at);
      const value = line.slice(at + 1).replace(/^ /, "");
      if (key === "data") {
        try {
          event.data = JSON.parse(value);
        } catch {
          event.data = value;
        }
      } else event[key] = value;
    }
    return event;
  });
}
