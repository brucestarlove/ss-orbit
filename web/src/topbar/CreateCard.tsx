// New Card: a compact panel at the top right (apart from the drawer), opened
// from the topbar, a lane's + or its "Add a card". Before any board there's
// nowhere for a card to go, so it says so and offers to make one.

import { useEffect, useRef, useState } from "react";
import type { SyntheticEvent } from "react";
import { useBoard, useOrbit, useUi, useVisibleStates } from "../orbit/context.tsx";
import { indentOnTab } from "../lib/text-editing.ts";
import { CloseIcon } from "../ui/icons.tsx";
import { ParentEpicField } from "./ParentEpicField.tsx";

export function CreateCard() {
  const app = useOrbit();
  const open = useUi((s) => s.popover === "create");
  const laneId = useUi((s) => s.createLaneId);
  // Kept in the page while it slides out.
  const [mounted, setMounted] = useState(false);
  const [shown, setShown] = useState(false);
  if (open && !mounted) setMounted(true);
  const visible = open && shown;

  useEffect(() => {
    if (open) {
      const frame = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(frame);
    }
    const timer = setTimeout(() => {
      setShown(false);
      setMounted(false);
    }, 220);
    return () => clearTimeout(timer);
  }, [open]);

  // New Card and the drawer don't show together.
  useEffect(() => {
    if (open && app.ui.getState().route.view !== "board") void app.closeDrawer().then(() => app.openCreate(app.ui.getState().createLaneId));
  }, [app, open]);

  const close = (): void => app.closePopover("create");
  return (
    <>
      <div id="createFlyoutBackdrop" className={`create-flyout-backdrop${visible ? " is-visible" : ""}`} hidden={!mounted} aria-hidden="true" onClick={close} />
      <div id="createFlyout" className={`create-flyout${visible ? " is-open" : ""}`} hidden={!mounted} role="dialog" aria-label="New card">
        <div id="createFlyoutInner" className="create-flyout-inner">
          {mounted ? <CreateCardBody key={laneId} laneId={laneId} onClose={close} /> : null}
        </div>
      </div>
    </>
  );
}

function CreateCardBody({ laneId, onClose }: { laneId: string; onClose: () => void }) {
  const app = useOrbit();
  const hasBoard = useBoard((s) => Boolean(s.data?.boards.length && s.boardId));
  const head = (
    <div className="create-flyout-head">
      <h2>New card</h2>
      <button type="button" className="create-flyout-close ghost" id="createFlyoutClose" aria-label="Close" onClick={onClose}>
        <CloseIcon />
      </button>
    </div>
  );
  if (!hasBoard) {
    return (
      <>
        {head}
        <div className="create-flyout-form">
          <p className="create-flyout-empty">Cards live on a board, and there isn’t one yet. Make a board first.</p>
          <button
            type="button"
            id="createFlyoutMakeBoard"
            ref={(el) => {
              if (el) requestAnimationFrame(() => el.focus());
            }}
            onClick={(event) => {
              event.stopPropagation();
              app.openBoardMenu("new");
            }}
          >
            Create a board
          </button>
        </div>
      </>
    );
  }
  return (
    <>
      {head}
      <CreateForm laneId={laneId} />
    </>
  );
}

function CreateForm({ laneId }: { laneId: string }) {
  const app = useOrbit();
  const states = useVisibleStates();
  const fallback = states.find((s) => s.is_default) ?? states[0];
  const [stateId, setStateId] = useState(laneId && states.some((s) => s.id === laneId) ? laneId : (fallback?.id ?? ""));
  const [description, setDescription] = useState("");
  const [type, setType] = useState("task");
  const [parentId, setParentId] = useState("");
  const title = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // A frame can come late (a busy page, a tab not in front). Someone already typing in another
    // field keeps their place: pulling focus back would put their next words in the title.
    const frame = requestAnimationFrame(() => {
      const field = title.current;
      if (field && !field.form?.contains(document.activeElement)) field.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const submit = async (event: SyntheticEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string): string => {
      const value = data.get(name);
      return typeof value === "string" ? value : "";
    };
    const labels = text("labels")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    const created = await app.call(() =>
      app.client.tickets.create({
        board_id: app.board.getState().boardId,
        title: text("title"),
        description,
        type,
        parent_ticket_id: type === "epic" ? null : parentId || null,
        state_id: stateId,
        priority: Number(text("priority")),
        labels
      })
    );
    app.closePopover("create");
    app.upsertTicket(created);
    await app.openTicket(created.id);
  };

  return (
    <form id="createTicketForm" className="create-flyout-form" onSubmit={(event) => void submit(event).catch(() => undefined)}>
      <input ref={title} id="createTicketTitle" name="title" type="text" placeholder="Title: what is this card?" autoComplete="off" required />
      <textarea id="createTicketDescription" name="description" placeholder="Description (optional)" value={description} onChange={(event) => setDescription(event.currentTarget.value)} onKeyDown={(event) => indentOnTab(event, setDescription)} />
      <div className="control-grid">
        <label className="control-field">
          <span className="control-field-label">LANE</span>
          <select id="createTicketState" name="state" aria-label="Lane" value={stateId} onChange={(event) => setStateId(event.currentTarget.value)}>
            {states.map((state) => (
              <option key={state.id} value={state.id}>
                {state.name}
              </option>
            ))}
          </select>
        </label>
        <label className="control-field">
          <span className="control-field-label">TYPE</span>
          <select
            id="createTicketType"
            name="type"
           
            aria-label="Ticket type"
            value={type}
            onChange={(event) => {
              setType(event.currentTarget.value);
              if (event.currentTarget.value === "epic") setParentId("");
            }}
          >
            <option value="epic">Epic</option>
            <option value="feature">Feature</option>
            <option value="task">Task</option>
            <option value="bug">Bug</option>
          </select>
        </label>
        <label className="control-field">
          <span className="control-field-label">PRIORITY</span>
          <select id="createTicketPriority" name="priority" aria-label="Priority" defaultValue="2">
            <option value="4">URGENT</option>
            <option value="3">HIGH</option>
            <option value="2">MED</option>
            <option value="1">LOW</option>
            <option value="0">MAYBE</option>
          </select>
        </label>
      </div>
      {/* An epic can't have a parent: the field goes, and with it any pick. */}
      {type === "epic" ? null : <ParentEpicField onPick={setParentId} />}
      <input id="createTicketLabels" name="labels" type="text" placeholder="Labels (comma-separated)" />
      <button type="submit">Create card</button>
    </form>
  );
}
