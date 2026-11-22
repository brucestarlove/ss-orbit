// Text people read, and edit in place: a click on the text opens the editor in
// its place. With a button, the text is plain content a screen reader reads as
// it is (no tab stop, no role), and a small button beside it, "Edit <noun>"
// ("Add <noun>" while there is none), opens the editor too. Without one (the
// board's notes), the text itself is the tab stop, a named group whose words
// still read as text, and Enter or Space edits it. Leaving the editor from the
// keyboard (Escape, or Cmd or Ctrl+Enter) puts focus back on the button, or
// the text; a blur leaves it where it went. The card's description follows
// the same pattern.

import { useEffect, useRef } from "react";
import type { MouseEvent, ReactNode, RefObject } from "react";
import { useInlineEdit } from "./InlineEdit.tsx";
import type { InlineEditOptions } from "./InlineEdit.tsx";

export interface EditableText {
  edit: ReturnType<typeof useInlineEdit>;
  button: RefObject<HTMLButtonElement | null>;
  body: RefObject<HTMLDivElement | null>;
}

/** useInlineEdit, with focus going back to the Edit button when the editor is left from the keyboard. */
export function useEditableText(options: InlineEditOptions): EditableText {
  const button = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const { onEditingChange, fieldName } = options;
  const edit = useInlineEdit({
    ...options,
    onEditingChange: (editing) => {
      // Escape or Cmd+Enter leave with focus still in the editor; a blur has already moved it.
      if (!editing) refocus.current = document.activeElement?.getAttribute("data-editing-field") === fieldName;
      onEditingChange?.(editing);
    }
  });
  useEffect(() => {
    if (edit.editing || !refocus.current) return;
    refocus.current = false;
    (button.current ?? body.current)?.focus({ preventScroll: true });
  }, [edit.editing]);
  return { edit, button, body };
}

export interface EditableTextViewProps {
  field: EditableText;
  /** What the button edits, in lower case: "notes", "agent instructions". */
  noun: string;
  has: boolean;
  fieldName: string;
  /** The text as sanitised HTML (renderPreservedText, or an escaped placeholder). */
  html: string;
  bodyClassName: string;
  /** Shown at the start of the button's row: the field's label or its explanation. */
  lead?: ReactNode;
  /** A click on the text that shouldn't edit (a drag that selected text to copy it). */
  ignoreClick?: (event: MouseEvent<HTMLDivElement>) => boolean;
  /** A box around the text and its editor (a scrolling area). */
  wrap?: { id?: string; className: string };
  /** Leaves out the Edit button; the text is then the tab stop, named by `name`. */
  noButton?: boolean;
  /** The text's name when it is the tab stop: "Notes For You". */
  name?: string;
}

export function EditableTextView({ field, noun, has, fieldName, html, bodyClassName, lead, ignoreClick, wrap, noButton, name }: EditableTextViewProps) {
  const { edit, button, body } = field;
  const withButton = !noButton;
  const text = edit.editor ?? (
    <div
      ref={body}
      className={bodyClassName}
      data-edit-field={fieldName}
      title="Click to edit"
      role={withButton ? undefined : "group"}
      aria-label={withButton ? undefined : `${name ?? noun}, press Enter to edit`}
      tabIndex={withButton ? undefined : 0}
      onKeyDown={
        withButton
          ? undefined
          : (event) => {
              // Keys inside the text (a link in it) are theirs.
              if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
              event.preventDefault();
              event.stopPropagation();
              edit.start(event);
            }
      }
      onClick={(event) => {
        event.stopPropagation();
        if (ignoreClick?.(event)) return;
        edit.start(event);
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
  return (
    <>
      <div className={edit.editing ? "editable-text-bar is-editing" : "editable-text-bar"}>
        {lead}
        {withButton ? (
          <button
            ref={button}
            type="button"
            className="detail-action-btn editable-text-edit"
            data-variant="ghost"
            onClick={(event) => {
              event.stopPropagation();
              edit.start(event, body.current);
            }}
          >
            {has ? `Edit ${noun}` : `Add ${noun}`}
          </button>
        ) : null}
      </div>
      {wrap ? (
        <div id={wrap.id} className={wrap.className}>
          {text}
        </div>
      ) : (
        text
      )}
    </>
  );
}
