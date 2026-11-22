// The New board form: a name, a slug, and the template the board starts from
// (Standard, To do and Done, or Empty), each with a small picture of its lanes.
// An Empty board opens its one lane's name for editing when it lands.

import type { SyntheticEvent } from "react";
import { BOARD_TEMPLATES, DEFAULT_TEMPLATE_ID } from "../../../src/core/templates.ts";
import type { BoardTemplate } from "../../../src/core/templates.ts";
import { requestLaneRename } from "../board/lane-rename-request.ts";
import { features } from "../config.ts";
import { useOrbit } from "../orbit/context.tsx";
import { toast } from "../ui/toast.ts";

/** A small picture of a template's lanes: one block per lane, the agents' lanes in violet. */
function TemplatePicture({ template }: { template: BoardTemplate }) {
  return (
    <span className="template-pic" aria-hidden="true">
      {template.lanes.filter((lane) => features.ai || lane.role !== "ai_ready").map((lane) => (
        <span key={lane.name} className={`template-pic-lane${lane.role === "ai_ready" ? " is-agents" : ""}${lane.name === template.default_lane ? " is-default" : ""}`}>
          <span className="template-pic-card" />
          <span className="template-pic-card is-short" />
        </span>
      ))}
    </span>
  );
}

export function NewBoardForm() {
  const app = useOrbit();
  const submit = async (event: SyntheticEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = data.get("name");
    const slug = data.get("slug");
    const chosen = data.get("template");
    const template = BOARD_TEMPLATES.find((t) => t.id === chosen)?.id ?? DEFAULT_TEMPLATE_ID;
    const created = await app.call(() =>
      app.client.boards.create({
        name: typeof name === "string" ? name : "",
        ...(typeof slug === "string" && slug.trim() ? { slug: slug.trim() } : {}),
        template,
        // The browser edition has no agents, so its boards start without the agent lanes.
        ...(features.ai ? {} : { ai_enabled: false })
      })
    );
    app.closePopover("board-menu");
    // Land on the new board: its lanes are ready, and Settings is a click away.
    app.board.setState({ boardId: created.id, boardSlug: created.slug });
    await app.load();
    // An Empty board's one lane is named by its person, so it opens for that.
    if (template === "empty") {
      const lane = app.board.getState().data?.states.find((state) => state.board_id === created.id);
      if (lane) requestLaneRename(lane.id);
    }
    await app.navigate({ boardId: created.id, boardSlug: created.slug, view: "board" });
    toast.success("Board created");
  };
  return (
    <div className="menu-flyout-section">
      <h3 className="menu-flyout-heading">New Board</h3>
      <form id="createBoardForm" className="menu-flyout-form" onSubmit={(event) => void submit(event).catch(() => undefined)}>
        <input name="name" type="text" required placeholder="Board name" aria-label="Board name" autoComplete="off" ref={(el) => el?.focus()} />
        <input name="slug" type="text" placeholder="Slug (optional)" aria-label="Slug (optional)" autoComplete="off" />
        <fieldset className="template-choices">
          <legend>Start with</legend>
          {BOARD_TEMPLATES.map((template) => (
            <label key={template.id} className="template-choice">
              <input type="radio" name="template" value={template.id} defaultChecked={template.id === DEFAULT_TEMPLATE_ID} className="template-radio" />
              <TemplatePicture template={template} />
              <span className="template-text">
                <span className="template-name">{template.name}</span>
                <span className="template-about">{template.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <button type="submit">Create board</button>
      </form>
    </div>
  );
}
