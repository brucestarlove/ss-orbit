// Quick menu: the New card row. A title field, a chip naming the board the
// card goes to, and Add. Enter adds, clears the field and keeps it focused for
// the next card; the toast says the card's reference and offers to open it.
//
// Cards go to the person's capture board, else the board in view. The chip
// opens a board picker (in the page's flow, so the card never clips it), which
// also makes the chosen board the capture board, or stops it being one. The
// choice made in the picker lasts for one visit; the capture board lasts.
//
// The row sits above the sections and is no part of the saved arrangement, so
// Edit and the stored config don't know it.

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, SyntheticEvent } from "react";
import { useOutsideClick } from "../ui/outside.ts";
import { Icon } from "./icons.tsx";
import { useMenu } from "./menu-context.ts";
import type { MenuBoard, QuickMenuCapture } from "./model.ts";
import { QM, cssVars } from "./parts.tsx";

/** A refusal in its own sentence; a bare code ("board_not_found") says nothing to a person. */
function sayError(error: unknown): string {
  return error instanceof Error && error.message.includes(" ") ? error.message : "Could not add the card.";
}

interface PickerProps {
  boards: MenuBoard[];
  chosenId: string;
  captureId: string | null;
  id: string;
  chip: () => HTMLElement | null;
  onPick: (board: MenuBoard) => void;
  onUse: () => void;
  /** Closes the picker; `refocus` puts focus back on its chip (Escape), and is off for a press elsewhere. */
  onClose: (refocus: boolean) => void;
}

function BoardPicker({ boards, chosenId, captureId, id, chip, onPick, onUse, onClose }: PickerProps) {
  const layer = useRef<HTMLDivElement>(null);
  const dismiss = useEffectEvent(() => onClose(true));
  useOutsideClick((target) => Boolean(target && (layer.current?.contains(target) || chip()?.contains(target))), () => onClose(false));
  useEffect(() => {
    const el = layer.current;
    if (!el) return;
    el.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
    const onDismiss = (): void => dismiss();
    el.addEventListener("qm-dismiss", onDismiss);
    return () => el.removeEventListener("qm-dismiss", onDismiss);
  }, []);

  function onKey(e: ReactKeyboardEvent<HTMLDivElement>): void {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const options = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
    const at = options.indexOf(document.activeElement as HTMLElement);
    const last = options.length - 1;
    const next = e.key === "Home" ? 0 : e.key === "End" ? last : e.key === "ArrowDown" ? Math.min(last, at + 1) : Math.max(0, at - 1);
    e.preventDefault();
    options[next]?.focus({ preventScroll: true });
    options[next]?.scrollIntoView({ block: "nearest" });
  }

  const isCapture = chosenId === captureId;
  return (
    <div ref={layer} id={id} className="qm-pick" role="group" aria-label="Choose a board" data-layer="">
      <div className="qm-pick-list" role="listbox" aria-label="Boards" onKeyDown={onKey}>
        {boards.map((b) => (
          <button {...QM} key={b.id} role="option" className="qm-pick-opt" data-fk={`pick-${b.id}`} aria-selected={b.id === chosenId} tabIndex={b.id === chosenId ? 0 : -1} onClick={() => onPick(b)}>
            <span className="qm-planet qm-planet--sm" aria-hidden="true" style={cssVars({ "--c": b.colour })} />
            <span className="qm-pick-name">{b.name}</span>
            <span className="qm-pick-tag" hidden={b.id !== captureId}>
              Capture
            </span>
            <span className="qm-pick-check" hidden={b.id !== chosenId}>
              <Icon name="check" />
            </span>
          </button>
        ))}
      </div>
      <button {...QM} className="qm-text-btn qm-pick-use" data-fk="pick-use" onClick={onUse}>
        {isCapture ? "Stop using as my capture board" : "Use as my capture board"}
      </button>
    </div>
  );
}

export function NewCard({ capture }: { capture: QuickMenuCapture }) {
  const { s, view, adapter, open, cardId, actions } = useMenu();
  const [title, setTitle] = useState("");
  const [captureId, setCaptureId] = useState<string | null>(null);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  const input = useRef<HTMLInputElement>(null);
  const chipRef = useRef<HTMLButtonElement>(null);

  // Each visit starts from the capture board; a half-typed title stays.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setChosenId(null);
      setPicking(false);
    }
  }
  const load = useEffectEvent(() => {
    capture.getBoard().then(setCaptureId, () => undefined);
  });
  useEffect(() => {
    if (open) load();
  }, [open]);

  const known = (id: string | null): MenuBoard | undefined => (id ? view.boardById(id) : undefined);
  const target = known(chosenId) ?? known(captureId) ?? known(adapter.currentBoardId) ?? s.boards[0];
  const isCapture = Boolean(target && target.id === captureId);
  const noBoards = s.loaded && s.boards.length === 0;
  const pickId = `${cardId}-pick`;

  function submit(e: SyntheticEvent): void {
    e.preventDefault();
    const text = title.trim();
    if (!text || !target) return;
    setTitle("");
    input.current?.focus({ preventScroll: true });
    capture.add(text, target.id).then(
      (card) => actions.said(`Added ${card.ref}`, card),
      (error: unknown) => {
        setTitle((now) => now || text);
        actions.said(sayError(error));
      }
    );
  }

  function closePicker(refocus: boolean): void {
    setPicking(false);
    if (refocus) chipRef.current?.focus({ preventScroll: true });
  }

  function pick(board: MenuBoard): void {
    setChosenId(board.id);
    setPicking(false);
    input.current?.focus({ preventScroll: true });
  }

  function use(): void {
    if (!target) return;
    const clearing = isCapture;
    const board = target;
    capture.setBoard(clearing ? null : board.id).then(
      () => {
        setCaptureId(clearing ? null : board.id);
        actions.said(clearing ? "Capture board cleared." : `${board.name} is now your capture board.`);
      },
      (error: unknown) => actions.said(sayError(error))
    );
    setPicking(false);
    input.current?.focus({ preventScroll: true });
  }

  return (
    <div className="qm-new" role="group" aria-label="New card" hidden={s.editing}>
      <form className="qm-new-form" onSubmit={submit}>
        <span className="qm-new-field">
          <Icon name="plus" />
          <input
            ref={input}
            className="qm-new-title"
            type="text"
            value={title}
            data-fk="new-title"
            aria-label="New card title"
            placeholder={noBoards ? "Make a board to add cards" : "New card"}
            disabled={noBoards}
            maxLength={500}
            autoComplete="off"
            enterKeyHint="done"
            onChange={(e) => setTitle(e.target.value)}
          />
        </span>
        <button
          {...QM}
          ref={chipRef}
          className="qm-new-chip"
          data-fk="new-board"
          aria-label={target ? `Card goes to ${target.name}${isCapture ? ", your capture board" : ""}. Choose a board` : "Choose a board"}
          aria-haspopup="listbox"
          aria-expanded={picking}
          aria-controls={picking ? pickId : undefined}
          disabled={!target}
          onClick={() => setPicking((now) => !now)}
        >
          <span className="qm-planet qm-planet--sm" aria-hidden="true" hidden={!target} style={cssVars({ "--c": target?.colour || "transparent" })} />
          <span className="qm-new-board">{target?.name ?? "No board"}</span>
          <span className="qm-new-tag" hidden={!isCapture}>
            Capture
          </span>
          <Icon name="caret" />
        </button>
        <button {...QM} type="submit" className="qm-text-btn qm-new-add" data-fk="new-add" disabled={!title.trim() || !target}>
          Add
        </button>
      </form>
      {picking && target ? <BoardPicker boards={s.boards} chosenId={target.id} captureId={captureId} id={pickId} chip={() => chipRef.current} onPick={pick} onUse={use} onClose={closePicker} /> : null}
    </div>
  );
}
