// Notes For You: the board's notes (project_notes), as a strip in the topbar
// and a popover it opens, where the notes read as text and a click on them (or
// Enter, with focus on them) edits them in place. A drag that selects text in the notes is
// for copying, not editing; a click whose press began outside closes the
// popover; Escape closes it.

import { useRef } from "react";
import { cleanText, renderPreservedText } from "../lib/format.ts";
import { useCurrentBoard, useOrbit, useUi } from "../orbit/context.tsx";
import { EditableTextView, useEditableText } from "../ui/EditableText.tsx";
import { hasSelectionWithin, useOutsideClick } from "../ui/outside.ts";

const NOTE_FALLBACK = "No board notes yet";
const NOTES_PLACEHOLDER = "Add board notes for yourself and your agents…";

function notesSummary(notes: string | undefined): string {
  const text = cleanText(notes ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return text || NOTE_FALLBACK;
}

/** The strip that opens the notes. */
export function NotesStrip() {
  const app = useOrbit();
  const board = useCurrentBoard();
  const open = useUi((s) => s.popover === "notes");
  const summary = notesSummary(board?.project_notes);
  const empty = summary === NOTE_FALLBACK;
  return (
    <button
      id="brandNotesBtn"
      type="button"
      className="topbar-notes brand-notes-strip"
      data-variant="topbar-notes"
      aria-label={`Show board notes: ${summary}`}
      aria-expanded={open}
      aria-controls="brandFocusPopover"
      data-empty={empty ? "true" : "false"}
      data-state={open ? "open" : "closed"}
      onClick={(event) => {
        event.stopPropagation();
        app.ui.setState({ popover: open ? null : "notes" });
      }}
    >
      <span id="brandNotesText" className="topbar-notes__text">
        {empty ? "" : summary}
      </span>
    </button>
  );
}

/** The popover, under the logo. */
export function NotesPopover() {
  const app = useOrbit();
  const open = useUi((s) => s.popover === "notes");
  const root = useRef<HTMLDivElement>(null);
  useOutsideClick((target) => Boolean(target && (root.current?.contains(target) || document.getElementById("brandNotesBtn")?.contains(target))), () => app.closePopover("notes"), open);
  return (
    <div ref={root} id="brandFocusPopover" className="brand-focus-popover" role="dialog" aria-label="Notes For You" hidden={!open}>
      <div className="inline-md-field brand-focus-notes-field">{open ? <NotesBody /> : null}</div>
    </div>
  );
}

function NotesBody() {
  const app = useOrbit();
  const board = useCurrentBoard();
  const notes = board?.project_notes ?? "";
  const field = useEditableText({
    value: notes,
    fieldName: "project_notes",
    multiline: true,
    ariaLabel: "Edit Notes For You",
    onCommit: async (next) => {
      if (!board) return;
      try {
        app.upsertBoard(await app.call(() => app.client.boards.update(board.id, { project_notes: cleanText(next) })));
      } catch {
        // Said in a toast already; the old notes show again.
      }
    }
  });
  const shown = field.edit.shown;
  const has = Boolean(shown.trim());
  return (
    <EditableTextView
      field={field}
      noun="notes"
      name="Notes For You"
      noButton
      has={has}
      fieldName="project_notes"
      lead={<span className="inline-md-field-label notes-for-you-title">Notes For You</span>}
      html={has ? renderPreservedText(shown) : NOTES_PLACEHOLDER}
      bodyClassName={`inline-md-field-body preserved-text-body editable-field settings-notes-body brand-focus-notes-edit${has ? "" : " is-placeholder"}`}
      // A drag that selected text in the notes is for copying them.
      ignoreClick={(event) => hasSelectionWithin(event.currentTarget)}
      wrap={{ id: "brandFocusNotes", className: "brand-focus-notes-body" }}
    />
  );
}
