// Moving a card to another board: a small dialog, opened from the card's
// menu (Move to, Another board…) and from the open card's header. The board
// is a typeahead over the other boards, its matches listed in the dialog; the
// lane is preset to the one like the card's lane there (the same role, then
// the same name, then the board's default lane) and can be changed. After the
// move a toast names the card's new place, with Open. It loads when first
// opened (./move-store.ts holds what opens it), so the board's first load
// doesn't carry it.

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, SyntheticEvent } from "react";
import { useShallow } from "zustand/shallow";
import type { MoveAnswer, MovePlan } from "../../../src/core/move.ts";
import type { OrbitApp } from "../orbit/app.ts";
import { useBoard, useOrbit, useTicket } from "../orbit/context.tsx";
import { Dropdown } from "../ui/Dropdown.tsx";
import { errorMessage, toast } from "../ui/toast.ts";

interface Target {
  id: string;
  slug: string;
  name: string;
}

const matches = (board: Target, query: string): boolean => !query || board.name.toLowerCase().includes(query) || board.slug.toLowerCase().includes(query);

/** Moves the card; says where it went, with Open. False when it was refused (the refusal is said in a toast). */
async function moveNow(app: OrbitApp, ticketId: string, board: Target, laneId: string): Promise<boolean> {
  let moved: MoveAnswer;
  try {
    moved = await app.call(() => app.client.tickets.move(ticketId, laneId ? { to: board.id, state_id: laneId } : { to: board.id }, app.hint()));
  } catch {
    return false;
  }
  const subs = moved.cards.length - 1;
  const open = (): void => void app.navigate({ boardId: moved.to.board_id, boardSlug: moved.to.board_slug, view: "ticket", ticketId: moved.to.ticket_id });
  toast.success(`Moved to ${moved.to.board_slug}#${moved.to.number}, ${moved.to.state_name}${subs ? `, with ${subs} sub-card${subs === 1 ? "" : "s"}` : ""}`, { duration: 8000, action: { label: "Open", onClick: open } });
  const route = app.ui.getState().route;
  // The card's drawer here would follow it to its new board; the person stays where they were.
  if (route.view === "ticket" && route.ticketId === ticketId) await app.navigate({ view: "board" });
  await app.load().catch(() => undefined);
  return true;
}

export function MoveDialog({ ticketId, onClosed }: { ticketId: string; onClosed: () => void }) {
  const app = useOrbit();
  const ticket = useTicket(ticketId);
  const boards: Target[] = useBoard(useShallow((s) => (s.data?.boards ?? []).filter((b) => b.id !== s.boardId)));
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  const only = boards.length === 1 ? (boards[0] ?? null) : null;
  const [query, setQuery] = useState(only?.name ?? "");
  const [active, setActive] = useState(-1);
  const [target, setTarget] = useState<Target | null>(only);
  const [plan, setPlan] = useState<MovePlan | null>(null);
  const [laneId, setLaneId] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    el.showModal();
    el.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!target) return;
    let live = true;
    app.client.tickets.movePlan(ticketId, target.id, app.hint()).then(
      (next) => {
        if (!live) return;
        setPlan(next);
        setLaneId(next.state_id);
      },
      (error: unknown) => {
        if (live) toast.error(errorMessage(error));
      }
    );
    return () => {
      live = false;
    };
  }, [app, ticketId, target]);

  const typed = query.trim().toLowerCase();
  const shown = target && query === target.name ? boards : boards.filter((b) => matches(b, typed));
  const current = active < shown.length ? active : -1;

  const choose = (board: Target): void => {
    setQuery(board.name);
    setActive(-1);
    if (board.id === target?.id) return;
    setTarget(board);
    setPlan(null);
    setLaneId("");
  };

  const keyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!shown.length) return;
      const next = current + (event.key === "ArrowDown" ? 1 : -1);
      setActive(((next % shown.length) + shown.length) % shown.length);
      return;
    }
    const row = current >= 0 ? shown[current] : undefined;
    // A highlighted board takes Enter; with none, Enter moves the card.
    if (event.key === "Enter" && row && row.id !== target?.id) {
      event.preventDefault();
      choose(row);
    }
  };

  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const board = target ?? boards.find((b) => b.name.toLowerCase() === typed || b.slug.toLowerCase() === typed) ?? (shown.length === 1 ? shown[0] : undefined);
    if (!board) {
      toast.error("Choose the board to move the card to.");
      return;
    }
    setBusy(true);
    void moveNow(app, ticketId, board, plan && board.id === target?.id ? laneId : "").then((moved) => {
      setBusy(false);
      if (moved) dialog.current?.close();
    });
  };

  const subs = plan ? plan.cards - 1 : 0;
  const number = ticket ? `#${ticket.number}` : "this card";
  return (
    <dialog
      ref={dialog}
      id="moveCardDialog"
      className="orbit-dialog move-dialog"
      aria-labelledby="moveCardTitle"
      onClose={onClosed}
      onPointerDown={(event) => {
        pressedOutside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // The dialog element itself is the backdrop; a press that began inside (selecting text) never closes it.
        const outside = pressedOutside.current && event.target === event.currentTarget;
        pressedOutside.current = false;
        if (outside) event.currentTarget.close();
      }}
    >
      <form className="move-dialog-form" onSubmit={submit}>
        <h2 id="moveCardTitle" className="move-dialog-title">
          Move to another board
        </h2>
        {ticket ? (
          <p className="move-dialog-card">
            <span className="ticket-number">{number}</span> {ticket.title}
          </p>
        ) : null}
        <label className="move-dialog-label" htmlFor="moveCardBoard">
          Board
        </label>
        <input
          id="moveCardBoard"
          className="move-dialog-input"
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="moveCardBoards"
          aria-activedescendant={current >= 0 ? `moveCardBoard-${shown[current]?.id ?? ""}` : undefined}
          autoComplete="off"
          placeholder="Find a board"
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setActive(-1);
          }}
          onKeyDown={keyDown}
        />
        <ul id="moveCardBoards" className="move-dialog-boards" role="listbox" aria-label="Boards">
          {shown.length ? (
            shown.map((board, i) => (
              <li
                key={board.id}
                id={`moveCardBoard-${board.id}`}
                className={`move-dialog-board${i === current ? " is-active" : ""}${board.id === target?.id ? " arc-ring" : ""}`}
                role="option"
                aria-selected={board.id === target?.id}
                // A press, not a click, so the field keeps focus.
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(board);
                }}
              >
                <span className="move-dialog-board-name">{board.name}</span>
                <span className="move-dialog-board-slug">{board.slug}</span>
              </li>
            ))
          ) : (
            <li className="move-dialog-board is-empty">No board matches</li>
          )}
        </ul>
        {/* The lane field is not a native control, so the label sends a click to it. */}
        <label className="move-dialog-label" id="moveCardLaneLabel" onClick={() => dialog.current?.querySelector<HTMLElement>("#moveCardLane")?.focus()}>
          Lane
        </label>
        <Dropdown
          id="moveCardLane"
          labelledBy="moveCardLaneLabel"
          options={plan ? plan.lanes.map((lane) => ({ value: lane.id, label: lane.name })) : []}
          value={laneId}
          disabled={!plan}
          placeholder={target ? "Loading lanes…" : "Choose a board first"}
          onChange={setLaneId}
        />
        <p className="move-dialog-note">
          {subs ? `Its ${subs === 1 ? "sub-card moves" : `${subs} sub-cards move`} with it. ` : ""}
          It gets a new number there, and links to {number} lead to it.
        </p>
        <footer className="move-dialog-actions">
          <button type="button" data-variant="ghost" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" data-variant="primary" disabled={busy || (!target && !typed)}>
            {busy ? "Moving…" : "Move"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
