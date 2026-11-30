// Orbit's row under the quick menu's title bar: the notes of the board in view
// (project_notes). Closed, they are one line cut off with an ellipsis; a click, or
// Enter or Space on it, opens the line in place as a text field exactly as tall as its
// text (one line when empty, growing and shrinking as it is typed in, scrolling inside
// past 40% of the window). A blur or Cmd/Ctrl+Enter saves, Escape cancels the edit and
// leaves the menu open, and the line closes again showing what was saved.
//
// It is drawn by the menu but kept by Orbit: the menu never remounts it. What is typed
// is a draft seeded when the edit starts, so an agent's change to the notes never
// overwrites it. It is saved when the menu closes too (a press outside blurs it first).
// Settings, Notes edits the same field.

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import { cleanText } from "../lib/format.ts";
import { useCurrentBoard, useOrbit, useUi } from "../orbit/context.tsx";
import { hasSelectionWithin } from "../ui/outside.ts";

const PLACEHOLDER = "Add notes for yourself. Agents can't see them.";
const NAME = "Notes For You";

/** Where the browser can't size a text field to its text (`field-sizing: content`), the row measures it. */
const SIZES_ITSELF = typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");

/** The notes as one line: lines joined by a space, so a long note is one short sentence. */
function oneLine(notes: string): string {
  return cleanText(notes)
    .slice(0, 600)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
}

/** Sizes the field to its text, where the browser doesn't. */
function fit(field: HTMLTextAreaElement): void {
  if (SIZES_ITSELF) return;
  field.style.height = "0";
  field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
}

function NotesIcon() {
  return (
    <svg className="qm-i qm-notes-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 6h16" />
      <path d="M4 12h16" />
      <path d="M4 18h9" />
    </svg>
  );
}

export default function BoardNotes() {
  const app = useOrbit();
  const board = useCurrentBoard();
  const menuOpen = useUi((s) => s.popover === "quick-menu");
  const stored = board?.project_notes ?? "";
  /** The draft while the field is open; null while the line is closed. */
  const [draft, setDraft] = useState<string | null>(null);
  /** What was saved, shown from the moment it is saved until the server answers. */
  const [saving, setSaving] = useState<string | null>(null);
  const initial = useRef("");
  const done = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const editing = draft !== null;

  const boardId = board?.id;
  const shown = saving ?? stored;

  function open(): void {
    if (editing) return;
    done.current = false;
    initial.current = shown;
    refocus.current = false;
    setDraft(shown);
  }

  const close = (): void => {
    done.current = true;
    setDraft(null);
  };

  const commit = (): void => {
    if (draft === null || done.current || !boardId) return;
    const next = draft;
    close();
    if (next === initial.current) return;
    setSaving(next);
    const settle = (): void => setSaving(null);
    app
      .call(() => app.client.boards.update(boardId, { project_notes: cleanText(next) }))
      .then((updated) => {
        app.upsertBoard(updated);
        settle();
      }, settle);
  };

  const cancel = (): void => {
    if (done.current) return;
    refocus.current = true;
    close();
  };

  // The menu's Escape asks a layer inside it to give way before the menu does.
  const dismiss = useEffectEvent(() => cancel());
  const leave = useEffectEvent(() => commit());
  useEffect(() => {
    const el = layer.current;
    if (!editing || !el) return;
    const onDismiss = (): void => dismiss();
    el.addEventListener("qm-dismiss", onDismiss);
    return () => el.removeEventListener("qm-dismiss", onDismiss);
  }, [editing]);

  // Some surfaces aren't focusable, so a press on them doesn't blur the field in every browser.
  useEffect(() => {
    if (!editing) return;
    const down = (event: PointerEvent): void => {
      const el = field.current;
      if (el && event.target instanceof Node && !el.contains(event.target)) el.blur();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [editing]);

  // The menu closed some other way: what was typed is saved, not lost.
  useEffect(() => {
    if (!menuOpen) leave();
  }, [menuOpen]);

  // The field takes focus when it opens, with the caret at the end; the line takes it back after
  // Escape. In the commit itself, so no frame (or key) goes by with focus nowhere.
  useLayoutEffect(() => {
    const el = field.current;
    if (editing && el) {
      el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
      fit(el);
    } else if (!editing && refocus.current) {
      refocus.current = false;
      line.current?.focus({ preventScroll: true });
    }
  }, [editing]);

  useEffect(() => {
    if (!editing || SIZES_ITSELF) return;
    const refit = (): void => {
      if (field.current) fit(field.current);
    };
    addEventListener("resize", refit);
    return () => removeEventListener("resize", refit);
  }, [editing]);

  if (!board) return null;

  const onLineKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    event.stopPropagation();
    open();
  };

  const onLineClick = (event: MouseEvent<HTMLDivElement>): void => {
    // A drag that selected text is for copying it.
    if (hasSelectionWithin(event.currentTarget)) return;
    open();
  };

  const onFieldKey = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      refocus.current = true;
      commit();
    }
  };

  const text = oneLine(shown);
  return (
    <div className="qm-notes">
      <div ref={layer} className="qm-notes-field" data-layer={editing ? "" : undefined}>
        <NotesIcon />
        {editing ? (
          <textarea
            ref={field}
            className="qm-notes-input"
            rows={1}
            value={draft}
            placeholder={PLACEHOLDER}
            aria-label={`Edit ${NAME}`}
            data-editing-field="project_notes"
            onChange={(event) => {
              setDraft(event.currentTarget.value);
              fit(event.currentTarget);
            }}
            onBlur={commit}
            onKeyDown={onFieldKey}
          />
        ) : (
          <div ref={line} className={text ? "qm-notes-line" : "qm-notes-line is-placeholder"} role="group" aria-label={`${NAME}, press Enter to edit`} tabIndex={0} title="Click to edit" onClick={onLineClick} onKeyDown={onLineKey}>
            {text || PLACEHOLDER}
          </div>
        )}
      </div>
    </div>
  );
}
