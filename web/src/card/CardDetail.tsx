// A card's drawer: its title and lane, type and priority in the header, then
// its description and Nebula link, and its panels (labels, family, images,
// AI record, history, comments). The header copies the card's link, moves it
// to another board and archives it. The card is read by its id, wherever it
// is: a moved card opens where it lives now, and an id that names no card
// here says so rather than showing another.
//
// The drawer reads the card's context, history, comments and images when it
// opens and again whenever the board changes (a live update, or a write made
// here). What someone is typing (a comment, an inline edit, a field) lives in
// its own component's state, so a fresh read never touches it; elements keep
// their keys, so focus stays where it was.

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import { showLane } from "../board/show-lane.ts";
import { DrawerShell } from "../drawer/Drawer.tsx";
import { canonicalTicketType, cleanText, formatDateDetail, priorityKeyFor, priorityLabel, stateClassFor, ticketLabel, typeLabelLong } from "../lib/format.ts";
import { markRead } from "../lib/unread.ts";
import { selectableStates, useBoard, useBoardStates, useCurrentBoard, useOrbit, useTicket } from "../orbit/context.tsx";
import { useInlineEdit } from "../ui/InlineEdit.tsx";
import { isOrbitError } from "../../../src/core/errors.ts";
import { toast } from "../ui/toast.ts";
import { AiRecordPanel } from "./AiRecordPanel.tsx";
import { AttachmentsPanel } from "./AttachmentsPanel.tsx";
import { copyCardLink } from "./copy-link.ts";
import { newerTicket, readDetail } from "./detail.ts";
import type { CardActions, CardTicket, Detail, TicketUpdate } from "./detail.ts";
import { EpicChildrenPanel, ParentEpicPanel, RelatedPanel } from "./FamilyPanels.tsx";
import { LabelsPanel } from "./LabelsPanel.tsx";
import { followMovedCard } from "./moved.ts";
import { openMoveDialog, useHasOtherBoard } from "./move-store.ts";
import { NebulaLink } from "./NebulaLink.tsx";
import { CommentsPanel, StatusHistoryPanel } from "./RecordPanels.tsx";

export function CardDetail({ ticketId }: { ticketId: string }) {
  const app = useOrbit();
  const data = useBoard((s) => s.data);
  const fromBoard = useTicket(ticketId);
  const [detail, setDetail] = useState<Detail | null>(null);
  // Bumped to read the drawer's parts again after a write that doesn't change the card itself.
  const [reads, setReads] = useState(0);
  const loaded = useRef(false);
  // On a phone the board rests on one lane: opening a card, or moving it here, brings its lane into view.
  const laneId = fromBoard?.state_id;
  useEffect(() => showLane(laneId ?? ""), [laneId]);

  useEffect(() => {
    // The board comes first: until it's read, there's no board to ask about the card.
    if (!data) return;
    let current = true;
    readDetail(app, ticketId).then(
      (next) => {
        if (!current) return;
        // The drawer keeps showing a card while it slides shut: only the card the address names may move the address.
        const route = app.ui.getState().route;
        const named = route.view === "ticket" && route.ticketId === ticketId;
        // A card that moved to another board opens where it is now, once saying where it was.
        if (named && next.movedFrom && next.ticket.id !== ticketId) {
          void followMovedCard(app, next.ticket, next.movedFrom);
          return;
        }
        // A card is found by its id wherever it is: an address naming another board shows the card's own.
        if (named && next.ticket.board_id !== app.board.getState().boardId) {
          void app.navigate({ boardId: next.ticket.board_id, boardSlug: next.ticket.board_slug, view: "ticket", ticketId: next.ticket.id }, { replace: true });
          return;
        }
        loaded.current = true;
        setDetail(next);
        // Open is read: the card's unread mark goes, on the board too.
        markRead(next.ticket.board_id, next.ticket.id, next.ticket.updated_at);
      },
      (error: unknown) => {
        if (!current) return;
        // A card's id is never reused, so a card that isn't there is said to be missing, never swapped for
        // another: a small dialog over the board says so, and the address goes back to the board (replaced,
        // so Back doesn't open it again).
        if (!loaded.current && isOrbitError(error) && error.code === "ticket_not_found") {
          app.ui.setState({ missingCard: true });
          void app.navigate({ view: "board" }, { replace: true });
          return;
        }
        app.sayRefusal(error);
        // A card that can't be read at all closes; a failed re-read keeps what's shown.
        if (!loaded.current) void app.closeDrawer();
      }
    );
    return () => {
      current = false;
    };
  }, [app, ticketId, data, reads]);

  const ticket = newerTicket(fromBoard, detail?.ticket);
  const otherBoard = useHasOtherBoard();

  const actions: CardActions = {
    patch: async (body: TicketUpdate) => {
      try {
        const view = await app.call(() => app.client.tickets.update(ticketId, body, app.hint()));
        // The board shows the change at once, and that reads the drawer again; an archived card isn't on the board.
        if (view.archived_at) setReads((n) => n + 1);
        else app.upsertTicket(view);
        return true;
      } catch {
        return false;
      }
    },
    refresh: () => setReads((n) => n + 1)
  };

  const archive = async (): Promise<void> => {
    const title = fromBoard?.title || ticket?.title || "card";
    try {
      await app.call(() => app.client.tickets.archive(ticketId, app.hint()));
    } catch {
      return;
    }
    toast.removed(`Archived: ${title}`);
    await app.load().catch(() => undefined);
    await app.navigate({ view: "board" });
  };

  return (
    <DrawerShell
      titleBlock={
        ticket ? (
          <>
            <CardTitle ticket={ticket} patch={actions.patch} />
            <div className="drawer-subtitle">
              <span className="ticket-number">{ticketLabel(ticket)}</span>{" "}
              <CardMeta ticket={ticket} patch={actions.patch} />
            </div>
          </>
        ) : null
      }
      onArchive={() => void archive()}
      onMove={otherBoard ? () => openMoveDialog(app, ticketId) : undefined}
      onCopyLink={ticket ? () => copyCardLink(ticket) : undefined}
    >
      {ticket && detail ? <CardBody ticket={ticket} detail={detail} actions={actions} /> : null}
    </DrawerShell>
  );
}

/** The title, edited in place on a click, Enter or Space. */
function CardTitle({ ticket, patch }: { ticket: CardTicket; patch: CardActions["patch"] }) {
  const edit = useInlineEdit({
    value: ticket.title || "",
    fieldName: "title",
    multiline: false,
    ariaLabel: "Edit ticket title",
    emptyMessage: "Title cannot be empty",
    onCommit: async (next) => {
      await patch({ title: next });
    }
  });
  if (edit.editor) return edit.editor;
  const title = edit.shown;
  if (!title.trim()) return null;
  return (
    <h2
      className="drawer-title drawer-title-text editable-field"
      data-edit-field="title"
      role="button"
      tabIndex={0}
      title="Click or press Enter to edit ticket title"
      aria-label="Edit ticket title"
      onClick={edit.start}
      onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        edit.start(event);
      }}
    >
      {title}
    </h2>
  );
}

// The type menu runs from the biggest to the smallest: Epic, Feature, Task, Bug.
const TYPES = ["epic", "feature", "task", "bug"] as const;
const PRIORITIES = [4, 3, 2, 1, 0] as const;

/** The lane, type and priority menus under the title. */
function CardMeta({ ticket, patch }: { ticket: CardTicket; patch: CardActions["patch"] }) {
  const board = useCurrentBoard();
  const lanes = selectableStates(useBoardStates(), board, ticket.state_id);
  // A choice shows at once while it saves; the card's own value takes over once it's saved or refused.
  const [stateChoice, setStateChoice] = useState<string | null>(null);
  const [typeChoice, setTypeChoice] = useState<string | null>(null);
  const [priorityChoice, setPriorityChoice] = useState<string | null>(null);
  const choose = (show: (value: string | null) => void, value: string, body: TicketUpdate): void => {
    show(value);
    void patch(body).then(() => show(null));
  };
  const stateId = stateChoice ?? ticket.state_id;
  const type = canonicalTicketType(typeChoice ?? ticket.type);
  const priority = Number(priorityChoice ?? ticket.priority);
  return (
    <div className="detail-meta-badge-row" aria-label="Ticket metadata controls">
      <select
        className="detail-meta-badge detail-state-badge meta-select"
        data-variant={stateClassFor(lanes.find((s) => s.id === stateId))}
        data-meta-field="state_id"
        aria-label="Ticket state"
        value={stateId}
        onChange={(event) => choose(setStateChoice, event.currentTarget.value, { state_id: event.currentTarget.value })}
      >
        {lanes.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <select
        className={`detail-meta-badge detail-type-badge type-pill-${type} meta-select`}
        data-meta-field="type"
        aria-label="Ticket type"
        value={type}
        onChange={(event) => choose(setTypeChoice, event.currentTarget.value, { type: event.currentTarget.value })}
      >
        {TYPES.map((value) => (
          <option key={value} value={value}>
            {typeLabelLong(value)}
          </option>
        ))}
      </select>
      <select
        className="detail-meta-badge detail-priority-badge meta-select"
        data-variant={priorityKeyFor(priority)}
        data-meta-field="priority"
        aria-label="Ticket priority"
        value={String(priority)}
        onChange={(event) => choose(setPriorityChoice, event.currentTarget.value, { priority: Number(event.currentTarget.value) })}
      >
        {PRIORITIES.map((p) => (
          <option key={p} value={String(p)}>
            {priorityLabel(p)}
          </option>
        ))}
      </select>
    </div>
  );
}

/** The description, the Nebula link, and the panels. */
function CardBody({ ticket, detail, actions }: { ticket: CardTicket; detail: Detail; actions: CardActions }) {
  const board = useCurrentBoard();
  const isEpic = canonicalTicketType(ticket.type) === "epic";
  const aiEnabled = board?.ai_enabled !== 0;
  return (
    <>
      <div className="detail-head">
        <Description ticket={ticket} patch={actions.patch} />
        <NebulaLink nebulaUrl={ticket.nebula_url || ""} patch={actions.patch} />
      </div>

      <div className="settings-stack detail-section-stack">
        <LabelsPanel ticket={ticket} patch={actions.patch} />
        {isEpic ? <EpicChildrenPanel ticket={ticket} cards={detail.children} refresh={actions.refresh} /> : null}
        <AttachmentsPanel ticketId={ticket.id} attachments={detail.attachments} refresh={actions.refresh} />
        {isEpic ? null : <ParentEpicPanel ticket={ticket} parent={detail.parent} refresh={actions.refresh} />}
        <RelatedPanel ticket={ticket} relations={detail.relations} crossBoard={detail.crossBoard} refresh={actions.refresh} />
        {aiEnabled ? <AiRecordPanel ticket={ticket} patch={actions.patch} /> : null}
        <StatusHistoryPanel history={detail.history} />
        <CommentsPanel ticketId={ticket.id} comments={detail.comments} aiEnabled={aiEnabled} refresh={actions.refresh} />
      </div>
    </>
  );
}

/**
 * When the card last changed, then its description: plain text a screen
 * reader reads as it is, edited in place from a click or Enter on the box
 * (Cmd or Ctrl+Enter saves, Escape cancels). Leaving the editor from the
 * keyboard puts focus back on the box.
 */
function Description({ ticket, patch }: { ticket: CardTicket; patch: CardActions["patch"] }) {
  const body = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const edit = useInlineEdit({
    value: ticket.description,
    fieldName: "description",
    multiline: true,
    ariaLabel: "Edit ticket description",
    onCommit: async (next) => {
      await patch({ description: cleanText(next) });
    },
    onEditingChange: (editing) => {
      // Escape or Cmd+Enter leave with focus still in the editor; a blur has already moved it.
      if (!editing) refocus.current = document.activeElement?.getAttribute("data-editing-field") === "description";
    }
  });
  useEffect(() => {
    if (edit.editing || !refocus.current) return;
    refocus.current = false;
    body.current?.focus({ preventScroll: true });
  }, [edit.editing]);
  const description = edit.shown;
  return (
    <>
      <div className={edit.editing ? "detail-description-bar is-editing" : "detail-description-bar"}>
        <p className="detail-updated" title="Last saved change">
          Updated {formatDateDetail(ticket.updated_at)}
        </p>
      </div>
      {edit.editor ?? (
        <div
          ref={body}
          className={description ? "description preserved-text-body editable-field detail-description-body" : "description editable-field detail-description-body is-placeholder"}
          data-edit-field="description"
          tabIndex={0}
          role="button"
          aria-label="Edit ticket description"
          title="Click to edit"
          onClick={(event: MouseEvent<HTMLElement>) => {
            event.preventDefault();
            edit.start(event);
          }}
          onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            edit.start(event);
          }}
        >
          {description ? cleanText(description) : "Add a description"}
        </div>
      )}
    </>
  );
}
